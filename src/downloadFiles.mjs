import filter from 'lodash-es/filter.js'
import map from 'lodash-es/map.js'
import size from 'lodash-es/size.js'
import uniq from 'lodash-es/uniq.js'
import isfun from 'wsemi/src/isfun.mjs'
import isestr from 'wsemi/src/isestr.mjs'
import delay from 'wsemi/src/delay.mjs'
import getTrace from 'wsemi/src/getTrace.mjs'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import getErrorMessage from 'wsemi/src/getErrorMessage.mjs'
import getDiagSecrets from 'wsemi/src/getDiagSecrets.mjs'
import maskDiagText from 'wsemi/src/maskDiagText.mjs'
import maskDiagErr from 'wsemi/src/maskDiagErr.mjs'
import chkPath from 'wsemi/src/chkPath.mjs'
import fsDeleteFile from 'wsemi/src/fsDeleteFile.mjs'
import fsCleanFolder from 'wsemi/src/fsCleanFolder.mjs'
import fsTreeFolder from 'wsemi/src/fsTreeFolder.mjs'
import fsGetAbsPath from 'wsemi/src/fsGetAbsPath.mjs'
import chkFsResult from 'wsemi/src/chkFsResult.mjs'
import WFtp from 'w-ftp/src/WFtp.mjs'
import chkServerName from './chkServerName.mjs'
import genCallSrLog from './genCallSrLog.mjs'
import readSrLog from './readSrLog.mjs'
import readSt from './readSt.mjs'
import holdTemp from './holdTemp.mjs'
import readIsFile from './readIsFile.mjs'
import toRealUp from './toRealUp.mjs'
import chkFolderPlace from './chkFolderPlace.mjs'


/**
 * 由FTP或SFTP下載檔案至本機暫存資料夾fdDwStorageTemp，並回傳所下載之檔案清單與下載失敗之檔案清單
 *
 * 下載前會先清空fdDwStorageTemp，僅下載st.fdIni內第1層之檔案，且強制複寫本機數據
 *
 * 一次列舉內完全相同之名稱(含FTP列表解析修剪首尾空白後相同者)只下載一次，failed與整輪失敗訊息之檔數亦以不重複之名稱計，重複之項數記於srLog.info(msg為'duplicate names in the listing are downloaded once')
 *
 * 逐檔下載，各檔由w-ftp(1.0.75以上)先寫入下載暫存區，傳輸完成且本機大小等於遠端大小後才移至fdDwStorageTemp，故fdDwStorageTemp內不會有傳輸中途之殘檔；
 * 某檔下載失敗(含下載中途連線中斷、逾時)時，先quit斷開連線，再重新連線(以ls驗證連線可用)後重試該檔，最多重試opt.retry次，每次重試前等待opt.retryInterval；
 * 重試用盡仍失敗之檔不視為整輪失敗，僅不納入files且不留殘檔(fdDwStorageTemp內只會有完整下載之檔案)，其餘檔案照常下載，失敗之檔列於failed與srLog.error
 *
 * 伺服器回報之檔名會成為本機檔名，下載任何檔前逐一檢查，不合者不下載、不寫入任何檔，列入failed(name、rpath為空字串，不回顯該名稱，attempts為0，msg為固定訊息)與srLog.error，其餘檔案照常下載：
 * 名稱須為單一名稱(非空字串、非'.'與'..'、不含'/'、反斜線與NUL)，不含冒號、< > " | ? *與控制字元(0x01～0x1F)，尾端不為點或空白，且不為保留裝置名(CON、PRN、AUX、NUL、COM0～COM9、LPT0～LPT9、CONIN$、CONOUT$等，加副檔名者亦同)，各平台同一規則(以wsemi之isFileName判定)，
 * 組出之本機路徑並須嚴格位於fdDwStorageTemp內(以wsemi之isPathInside判定)(以上訊息為'invalid name from the server: must be a file name that can be saved inside fdDwStorageTemp')；
 * Windows另拒僅大小寫不同而落在同一本機檔之各檔(訊息為'invalid names from the server: must not differ only in letter case')；FTP之列表解析會先修剪名稱首尾之空白，故FTP下載取修剪後之名稱
 *
 * 下列情形視為整輪失敗，reject並清空fdDwStorageTemp，不回傳空清單當成功：連線建立失敗、列舉檔案(ls)失敗、重新連線失敗(最多嘗試1+retry次)、有檔案須下載而全部皆失敗(reject之錯誤物件另帶failed)、失敗後殘檔無法刪除(含一直讀不到其狀態而無法確認已不存在，訊息'can not remove the residue of a failed file')、起手清空fdDwStorageTemp失敗(含讀不到其狀態或無法列舉；訊息'can not clean the folder fdDwStorageTemp'，系統錯誤碼設於code)
 *
 * 因失敗之檔不在files內，使用端若以鏡像方式同步(files內沒有即視為已刪除)，須自行處理failed內之檔案(例如沿用前次檔案)，否則失敗之檔會被視為已刪除
 *
 * 同一行程內另一個進行中之下載(含WDwdataFtp之預設下載函數，佔用至其該輪結束)使用相同或互相包含之fdDwStorageTemp(依實際位置判定)者，於清空前reject固定訊息'invalid fdDwStorageTemp: must not overlap the folder of a download in progress'；不同行程之間無從得知，須各給一個資料夾
 *
 * 注意：本版回傳型態由陣列改為物件{ files, failed }；傳輸單一檔案之時限opt.timeFile預設100000ms(SFTP自w-ftp 1.0.75起亦受此時限約束，大檔須自行給較大值)；
 * FTP伺服器不支援SIZE指令時w-ftp無法核對完整性而拒絕下載，各檔皆會失敗
 *
 * @param {Object} st 輸入設定FTP連線資訊物件，須為一般物件，於呼叫當下讀取各鍵一次，其後(含重新連線)只用所讀之值；非一般物件即reject固定訊息'invalid st: must be a readable object'，fdIni給了須為字串，其餘各鍵由w-ftp檢測(hostname、username、password須為非空字串)，無效即reject固定訊息(如'invalid st.hostname: must be a non-empty string'，不含輸入值)，皆先於清空fdDwStorageTemp與連線
 * @param {String} [st.transportation='FTP'] 輸入傳輸協定字串，可選'FTP'、'SFTP'，預設'FTP'
 * @param {String} st.hostname 輸入hostname字串，必給且須為非空字串，無效即於清空fdDwStorageTemp與連線前reject
 * @param {Integer} [st.port=21|22] 輸入port正整數，當transportation='FTP'預設21，當transportation='SFTP'預設22
 * @param {String} st.username 輸入帳號字串，必給且須為非空字串，無效即於清空fdDwStorageTemp與連線前reject
 * @param {String} st.password 輸入密碼字串，必給且須為非空字串，無效即於清空fdDwStorageTemp與連線前reject
 * @param {String} [st.fdIni='./'] 輸入同步資料夾字串，預設'./'，空字串視為目前資料夾，undefined與null視為未給，其他非字串者reject固定訊息'invalid st.fdIni: must be a string'，先於清空fdDwStorageTemp與連線
 * @param {String} [st.fdDownloadTemp] 輸入w-ftp下載暫存區資料夾字串(w-ftp先寫入暫存檔，傳完才移至目標)，經st原樣轉交WFtp，未給時用w-ftp之預設'./_wftpDownloadTemp'；依實際位置(跟進junction與符號連結、8.3短名、\\?\前綴；尚不存在者依最長之既存上層推算)不得為fdDwStorageTemp或其內(暫存檔會被當成下載成果，且下載前之清空會刪掉進行中之檔)，否則reject固定訊息'invalid st.fdDownloadTemp: must be outside of fdDwStorageTemp'且不清空、不下載(可包含fdDwStorageTemp，如為其上層)；兩者之一之實際位置無從判定(懸空連結、無權限)亦reject固定訊息'invalid st.fdDownloadTemp: must be a path whose real location can be read'或'invalid fdDwStorageTemp: must be a path whose real location can be read'；屬寫入目標，給了而無效(非原始字串、空字串、純空白、含NUL字元)即reject固定訊息'invalid st.fdDownloadTemp: must be a non-empty string'、'invalid st.fdDownloadTemp: must be a non-blank string'(純空白)、'invalid st.fdDownloadTemp: must not contain a blank path segment'(路徑之任一段為純空白，如'a/ /b')或'invalid st.fdDownloadTemp: must not contain a NUL character'(不含輸入值，不改用預設)，於Windows路徑有一段不能建立(含< > : " | ? *或控制字元、以點或空白結尾、為保留裝置名如con)者亦reject'invalid st.fdDownloadTemp: must not contain a …'，先於連線、清空fdDwStorageTemp與下載，undefined與null視為未給；相對路徑(含預設值)於呼叫當下依工作目錄定案，其後改變工作目錄不影響下載
 * @param {String} fdDwStorageTemp 輸入最新下載檔案存放資料夾字串，下載前會被清空，須為非空白字串且不含NUL字元，否則reject固定訊息'invalid fdDwStorageTemp: must be a non-empty string'、'invalid fdDwStorageTemp: must be a non-blank string'(純空白)、'invalid fdDwStorageTemp: must not contain a blank path segment'(路徑之任一段為純空白)或'invalid fdDwStorageTemp: must not contain a NUL character'(不含輸入值)，於Windows路徑有一段不能建立(同st.fdDownloadTemp)者亦reject'invalid fdDwStorageTemp: must not contain a …'，先於連線、清空與下載；相對路徑於呼叫當下依工作目錄定案，其後改變工作目錄不影響下載
 * @param {Object} [opt={}] 輸入設定物件，須為一般物件(原型為Object.prototype或null)且只讀其自有屬性，非一般物件(陣列、函數、類別實例等)時各鍵視為未給；各鍵非預期之輸入(含讀取拋錯)視為未給改用預設，預設{}
 * @param {Object} [opt.srLog=null] 輸入事件紀錄物件，需提供函數info與error，各接收一紀錄物件，未提供時各自以空函數替代不進行紀錄，預設null；各函數於呼叫當下讀取一次，讀取拋錯者視為未提供；紀錄函數同步拋錯或回傳之Promise被reject者接住，不影響下載(不等待其完成)，並於console輸出固定訊息'srLog.info failed'或'srLog.error failed'(不含原錯誤)
 * @param {Integer} [opt.retry=2] 輸入各檔下載失敗後最多重試次數之非負整數，0代表不重試，預設2(各檔最多下載1+2次)
 * @param {Integer} [opt.retryInterval=2000] 輸入重試前等待毫秒數之非負整數，預設2000
 * @param {Integer} [opt.timeFile=100000] 輸入w-ftp各操作之時限毫秒數之正整數，經WFtp之timeLimit傳給w-ftp，其中下載為每檔自傳輸開始起計(另有查詢遠端檔案資訊、列舉、連線、quit等操作各自計時，非單次嘗試之總和)，逾時視為該次失敗，預設100000(100s)
 * @param {Integer} [opt.timeRound=0] 輸入整輪逐檔下載之時限毫秒數之非負整數，0代表不限制，預設0；自列舉完成起算，逾時後不再下載(含重新連線期間逾時而連線成功者)、重試與重新連線，重試前(含重新連線之各次嘗試間)之等待至多等到逾時時刻，尚未下載完成之檔案皆列於failed(尚未開始下載者attempts為0，逾時當下正在重試之檔為已嘗試次數且msg尾帶timeRound exceeded)，整輪可能超過逾時時刻至多一次檔案之嘗試(含quit與重新連線，各操作各自受timeFile約束)
 * @param {Function} [opt.onTrace=null] 輸入觀察回調函數，供測試與診斷以事件同步，收到凍結之事件物件{ type, ... }，回調之拋錯與rejection皆忽略，預設null；type為'ls'({ num }，須下載之檔案數，不含名稱被拒者)、'reject'({ num }，有名稱被拒之檔時於'ls'之後通知其數量，不含名稱)、'attempt'({ name, attempt }，開始第attempt次下載)、'done'({ name, attempt }，該檔下載完成)、'fail'({ name, attempt, msg }，該次下載失敗)、'retry'({ name, attempt }，等待retryInterval後即將進行第attempt次下載，即第attempt-1次重試)、'reconnect'({ ok, attempt, msg }，重新連線之各次結果，ok為false時msg為錯誤訊息)、'giveup'({ name, attempts, msg }，該檔重試用盡或整輪逾時而放棄)、'expired'({ num }，整輪逾時而未下載之檔案數)
 * @param {Boolean} [opt.debug=false] 輸入是否於opt出現非預期輸入時輸出警告布林值，須恰為true才生效，警告為固定詞彙(不含輸入值)，同一鍵同一行程只警告一次，預設false
 * @param {Function} [opt.funLog=null] 輸入警告之出口函數，格式為(msg, { fn, reason, key })=>{}，其中fn為警告來源之標籤'w-dwdata-ftp downloadFiles'(由WDwdataFtp轉入時為其呼叫downloadFiles之標籤，非WDwdataFtp之標籤)，僅opt.debug為true時使用，未給則以console.warn輸出，預設null
 * @returns {Promise} 回傳Promise，resolve回傳物件{ files, failed }，files為完整下載之檔案陣列，各元素為物件{ name, path }(檔名與其於fdDwStorageTemp內之路徑)，failed為下載失敗之檔案陣列，各元素為內含name、rpath、attempts、msg之物件(全部成功時為空陣列；名稱被拒者name與rpath為空字串、排於其後)；reject回傳錯誤，錯誤訊息已遮罩帳密
 * @example
 *
 * import downloadFiles from './src/downloadFiles.mjs'
 *
 * let st = {
 *     'transportation': 'FTP',
 *     'hostname': '{hostname}',
 *     'port': 21,
 *     'username': '{username}',
 *     'password': '{password}',
 *     'fdIni': './'
 * }
 *
 * let opt = {
 *     srLog: {
 *         info: (msg) => {
 *             console.log('info', msg)
 *         },
 *         error: (msg) => {
 *             console.log('error', msg)
 *         },
 *     },
 * }
 *
 * try {
 *     let { files, failed } = await downloadFiles(st, `./_dwStorageTemp`, opt)
 *     // console.log('files', files)
 *     // console.log('failed', failed)
 * }
 * catch (err) {
 *     console.log(err)
 * }
 * // info { event: 'ftp.conn', msg: 'start...' }
 * // info { event: 'ftp.conn', msg: 'done' }
 * // info { event: 'ftp.ls', length: 2, msg: 'done' }
 * // info { event: 'ftp.syncToLocal', msg: 'start...' }
 * // ...
 *
 */
let downloadFiles = async(st, fdDwStorageTemp, opt = {}) => {
    let { files, failed, release } = await downloadFilesCore(st, fdDwStorageTemp, opt)
    release()
    return { files, failed }
}


//downloadFilesCore, downloadFiles之本體, 供WDwdataFtp使用: 另回傳namesRejected(名稱被拒之伺服器回報名稱), 只可與本機既有檔名比對, 不可用以組路徑, 亦不對外交出;
//與release(釋放對fdDwStorageTemp之佔用, 見holdTemp), 呼叫端不再讀寫該夾時須呼叫; reject者已自行釋放
//useShowLog, 紀錄函數失敗時是否於console輸出固定訊息, WDwdataFtp轉入其opt.useShowLog; downloadFiles無此設定故一律輸出
//rStRead, WDwdataFtp建構時已讀取並檢測之st(readSt之回傳), 給了即沿用而不再重讀st(所用即所檢測); downloadFiles未給(null)
//extIndex, WDwdataFtp為各檔另存索引檔(hash檔)所接之副檔名: 檔名接上後超過單一名稱上限者不下載而列入failed, 其餘檔案照常; downloadFiles不存索引檔故未給(空字串)
let downloadFilesCore = async(st, fdDwStorageTemp, opt = {}, useShowLog = true, rStRead = null, extIndex = '') => {
    let errTemp = null
    let isFail = false

    //rSt, 於呼叫當下將st取成快照並檢測(單一擁有者readSt), 其後只用快照, 不再讀呼叫端之st
    let rSt = rStRead !== null ? rStRead : readSt(st)

    //rd, opt非預期之輸入視為未給改用預設, opt.debug為true時警告(dspec輸入參數之檢測機制K3), 一律經wsemi getOptReader(取值、檢測、警告之單一擁有者)
    let rd = getOptReader('w-dwdata-ftp downloadFiles', opt)

    //srLog, 讀取拋錯(存取器)視為未給; 其各函數於此各讀一次成快照(readSrLog)
    let srLog = readSrLog(rd.read('srLog'))

    //srLogInfo, srLogError, 呼叫使用端紀錄函數(同步拋錯與reject皆接住, 見genCallSrLog)
    let srLogInfo = genCallSrLog(srLog, 'info', useShowLog)
    let srLogError = genCallSrLog(srLog, 'error', useShowLog)

    //整數類執行參數一律經rd.int(wsemi 1.9.91起: iseint判定、數字字串轉為數值、無效或讀取拋錯取預設, debug時警告之預設值描述為String(預設值))

    //retry, 各檔下載失敗後最多重試次數
    let retry = rd.int('retry', 2, { use: 'count' }, 'a non-negative integer')

    //retryInterval, 重試前等待毫秒數
    let retryInterval = rd.int('retryInterval', 2000, { use: 'timer' }, 'a non-negative integer of milliseconds')

    //timeFile, 各檔單次下載之時限毫秒數, 傳給w-ftp之timeLimit
    let timeFile = rd.int('timeFile', 100 * 1000, { use: 'timer', min: 1 }, 'a positive integer of milliseconds')

    //timeRound, 整輪逐檔下載之時限毫秒數, 0代表不限制
    let timeRound = rd.int('timeRound', 0, { use: 'timer' }, 'a non-negative integer of milliseconds')

    //trace, 觀察回調, 未給時為null, 不組事件物件
    let trace = getTrace({ onTrace: rd('onTrace', null, isfun, 'a function', 'null') })

    //check, fdDwStorageTemp(必要參數, 下載前清空)為寫入目標: 無效(非原始字串、空字串、純空白、路徑中有一段為純空白、含NUL、於Windows有一段不能建立)即拒絕(固定訊息、不回顯值), 先於清空與下載, 不改用預設; 純空白者經路徑解析為工作目錄下名稱為空白之資料夾, 不拒即被清空
    let msgOut = chkPath(fdDwStorageTemp, 'fdDwStorageTemp', { nonBlank: true, winName: true })
    if (msgOut !== '') {
        throw new Error(msgOut)
    }

    //檢測後轉為呼叫當下之絕對路徑(R-WT-05), 先於任何等待, 其後只用該值, 不受工作目錄之改變影響
    fdDwStorageTemp = fsGetAbsPath(fdDwStorageTemp)

    //check, st無效即拒絕, 先於清空與連線
    if (rSt.msg !== '') {
        throw new Error(rSt.msg)
    }
    let stUse = rSt.st

    //st.fdDownloadTemp為w-ftp之下載暫存區(經st轉交WFtp, 未給時w-ftp用'./_wftpDownloadTemp'), 不得為fdDwStorageTemp或其內, 否則暫存檔(.part)會被當成下載成果, 且下載前之清空會刪掉進行中之檔;
    //依實際位置判定(跟進junction與符號連結、8.3短名, 單一實作chkFolderPlace), 任一實際位置無從判定亦拒絕; 必須參數之非預期輸入報錯, 訊息不回顯值
    let msgTemp = chkFolderPlace.chkDownloadTemp(stUse.fdDownloadTemp, fdDwStorageTemp)
    if (msgTemp !== '') {
        throw new Error(msgTemp)
    }

    //fdOutFtp, fdTempFtp, 交w-ftp之下載目標資料夾與下載暫存區: w-ftp對兩者先依字面消去'..', 故先換成實際位置(toRealUp, R-WT-07), 否則所下載之檔不在本函數清空、列舉之資料夾內
    let fdOutFtp = toRealUp(fdDwStorageTemp)
    let fdTempFtp = toRealUp(stUse.fdDownloadTemp)

    //secrets, 帳密, 外來錯誤文字(後端、驅動之錯誤原文)經遮罩後才輸出(dspec診斷輸出與遮罩D1、D3)
    let secrets = getDiagSecrets({ username: stUse.username, password: stUse.password })

    //maskLog, 供srLog與onTrace之診斷輸出, 遮罩帳密與單獨帳號
    let maskLog = (err) => {
        return maskDiagText(getErrorMessage(err), secrets)
    }

    //maskOut, 供對外回傳(failed與reject之訊息), 只遮憑證
    let maskOut = (err) => {
        return maskDiagText(getErrorMessage(err), secrets.reject)
    }

    //release, 佔用fdDwStorageTemp至本次下載結束: 本行程內另一個進行中之下載使用相同或互相包含之資料夾者於此拋固定訊息, 不清空(單一擁有者holdTemp);
    //全部檢測之後、清空之前取得, 其後凡失敗皆經reject釋放, 成功者由呼叫端釋放
    let release = holdTemp(fdDwStorageTemp)

    //namesRejected, 名稱被拒之伺服器回報名稱
    let namesRejected = []

    //core
    let core = async() => {

        //清空fdDwStorageTemp, 清空失敗(前輪檔案仍在)須視為整輪失敗, 否則前輪檔案會被當成本輪下載成果交出
        chkFsResult(fsCleanFolder(fdDwStorageTemp), `can not clean the folder fdDwStorageTemp`)

        //newFtp, 以檢測通過之快照建立連線物件(fdDownloadTemp未給時已代入w-ftp之預設), 使w-ftp所用即所檢測
        let newFtp = () => {
            return WFtp({
                ...stUse,
                fdDownloadTemp: fdTempFtp,
                timeLimit: timeFile,
            })
        }

        //fdList, ls之對象: st.fdIni為空字串時視為目前資料夾'.'(w-ftp 1.0.111起ls之空字串reject; 下載路徑之fdRemote本即以'.'代之), 其餘原樣交w-ftp
        let fdList = stUse.fdIni === '' ? '.' : stUse.fdIni

        //tEnd, 整輪逐檔下載之截止時間, 列舉完成之當下設定; null代表不限制
        let tEnd = null
        let isExpired = () => {
            return tEnd !== null && Date.now() >= tEnd
        }

        //waitRetry, 各次重試(含重新連線之各次嘗試)前之等待, 不越過截止時間; 回傳是否可續行, false代表整輪已逾時(剩餘時間不足重試間隔者等到截止時間即為逾時; 等待後再檢查一次, 等待可能比預定久)
        let waitRetry = async() => {
            let msLeft = tEnd === null ? Infinity : Math.max(tEnd - Date.now(), 0)
            await delay(Math.min(retryInterval, msLeft))
            return retryInterval < msLeft && !isExpired()
        }

        //ftp, 為null代表須重新連線
        let ftp = newFtp()
        // console.log('ftp', ftp)

        //quitFtp, 重新連線前先quit舊連線, 斷線後quit多半亦會失敗或逾時, 失敗僅紀錄不影響流程
        let quitFtp = async() => {
            let ftpOld = ftp
            ftp = null
            if (ftpOld === null) {
                return
            }
            await ftpOld.quit()
                .catch((err) => {
                    srLogError({ event: 'ftp.reconnect', msg: `quit: ${maskLog(err)}` })
                })
        }

        //reconnect, 重新建立連線並以ls驗證連線可用(FTP之conn不實際連線), 連線本身最多嘗試1+retry次, 皆失敗則往上拋(視為整輪失敗); 回傳是否已連線, false代表各次嘗試之間整輪逾時而不再連線
        let reconnect = async() => {
            srLogInfo({ event: 'ftp.reconnect', msg: 'start...' })
            let errConn = null
            for (let i = 0; i <= retry; i++) {
                if (i > 0 && !await waitRetry()) {
                    return false
                }
                ftp = newFtp()
                try {
                    await ftp.conn()
                    await ftp.ls(fdList)
                    srLogInfo({ event: 'ftp.reconnect', msg: 'done' })
                    if (trace) {
                        trace('reconnect', { ok: true, attempt: i + 1, msg: '' })
                    }
                    return true
                }
                catch (err) {
                    errConn = err
                    srLogError({ event: 'ftp.reconnect', attempt: i + 1, msg: maskLog(err) })
                    if (trace) {
                        trace('reconnect', { ok: false, attempt: i + 1, msg: maskLog(err) })
                    }
                    await quitFtp()
                }
            }
            throw errConn
        }

        //isResidueLeft, 殘檔是否仍在: 讀不到狀態者無從確認已不存在, 視為仍在(由removeResidue重試)
        let isResidueLeft = (fp) => {
            try {
                return readIsFile(fp)
            }
            catch (err) {
                return true
            }
        }

        //removeResidue, w-ftp(1.0.75以上)失敗時不會於目標留下殘檔, 此為不依賴其保證之防護: 失敗後須確認該檔不存在, 不可把可能不完整之檔留在資料夾; Windows下刪除中之檔案可能短暫占用故重試, 刪不掉(含一直讀不到狀態)視為整輪失敗
        let removeResidue = async(fp) => {
            for (let i = 0; i < 20; i++) {
                if (!isResidueLeft(fp)) {
                    return
                }
                fsDeleteFile(fp)
                if (!isResidueLeft(fp)) {
                    return
                }
                await delay(50)
            }
            throw new Error(`can not remove the residue of a failed file`)
        }

        //syncFiles
        let syncFiles = async () => {

            //ls
            // let fps = await ftp.ls('.')
            let fps = await ftp.ls(fdList)
            // console.log('ftp.ls', fps[0], fps.length)

            //tEnd, 自列舉完成起算, 須先於其後之紀錄(使用端函數)與名稱檢查, 其耗時計入時限
            if (timeRound > 0) {
                tEnd = Date.now() + timeRound
            }

            srLogInfo({ event: 'ftp.ls', length: fps.length, msg: 'done' })

            //items, 僅下載第1層之檔案
            let fdRemote = isestr(stUse.fdIni) ? stUse.fdIni : '.'
            let items = filter(fps, (v) => {
                return !v.isFolder
            })
            // console.log('items', size(items))

            //namesListed, 一次列舉內完全相同之名稱(含FTP列表解析修剪首尾空白後相同者)指向同一遠端路徑與本機路徑, 只取一次,
            //否則同一本機路徑下載兩次, 後次失敗時清除殘檔會刪掉前次已成功之檔
            let namesListed = uniq(map(items, 'name'))

            //names, 伺服器回報之名稱用於本機路徑前檢查(單一擁有者chkServerName), 不合者不下載、不寫入任何檔, 列入failed且不回顯名稱
            let { items: targets, invalid, clash } = chkServerName.splitNames(fdOutFtp, namesListed)
            namesRejected = [...invalid, ...clash]
            if (trace) {
                trace('ls', { num: size(targets) })
                if (size(namesRejected) > 0) {
                    trace('reject', { num: size(namesRejected) })
                }
            }

            //syncToLocal, 沿用逐檔進度之事件名稱與訊息(使用端以此濾除進度紀錄)
            srLogInfo({ event: 'ftp.syncToLocal', msg: 'start...' })

            //重複列舉之名稱, 紀錄數量
            if (size(items) > size(namesListed)) {
                srLogInfo({ event: 'ftp.syncToLocal', length: size(items) - size(namesListed), msg: 'duplicate names in the listing are downloaded once' })
            }

            //rejected, 紀錄數量與固定訊息
            let rejected = [[invalid, chkServerName.msgName], [clash, chkServerName.msgCase]]
            for (let [names, msg] of rejected) {
                if (size(names) > 0) {
                    srLogError({ event: 'ftp.syncToLocal', length: size(names), msg })
                }
            }

            //cb
            let cb = (p) => {
                // console.log('ftp.syncToLocal p', p.name, p.progress)
                srLogInfo({ event: 'ftp.syncToLocal', name: p.name, progress: p.progress, msg: 'running...' })
            }

            //downloadOne, 單一檔案之逐次嘗試, fpLocal須為splitNames核對通過之路徑, 回傳{ ok, attempts, msg, msgLog }, 重新連線失敗或殘檔刪不掉時往上拋
            let downloadOne = async(name, rpath, fpLocal) => {
                let attempt = 0
                let msgPrev = '' //前次失敗之原因, 尚未嘗試者為空字串
                let msgPrevLog = ''

                //getExpired, 整輪逾時而不再嘗試本檔之結果
                let getExpired = () => {
                    let add = (msg) => filter([msg, 'timeRound exceeded'], isestr).join(', ')
                    return { ok: false, attempts: attempt, msg: add(msgPrev), msgLog: add(msgPrevLog) }
                }

                while (true) {

                    //重新連線, 失敗後連線已quit, 須重新連線才能繼續; 連線期間到期者不再下載(所得連線由core之finally關閉)
                    if (ftp === null && (!await reconnect() || isExpired())) {
                        return getExpired()
                    }

                    attempt++
                    if (trace) {
                        trace('attempt', { name, attempt })
                    }

                    try {
                        await ftp.download(rpath, fpLocal, cb)
                        if (trace) {
                            trace('done', { name, attempt })
                        }
                        return { ok: true, attempts: attempt, msg: '', msgLog: '' }
                    }
                    catch (err) {
                        msgPrev = maskOut(err)
                        msgPrevLog = maskLog(err)
                        srLogError({ event: 'ftp.download', name, attempt, msg: msgPrevLog })
                        if (trace) {
                            trace('fail', { name, attempt, msg: msgPrevLog })
                        }

                        //斷線後連線多半已不可用, 先quit舊連線(終止可能仍在進行之傳輸), 再確認殘檔不存在
                        await quitFtp()
                        await removeResidue(fpLocal)

                        //重試用盡
                        if (attempt > retry) {
                            return { ok: false, attempts: attempt, msg: msgPrev, msgLog: msgPrevLog }
                        }

                        //重試前等待, 整輪逾時即不再重試
                        if (!await waitRetry()) {
                            return getExpired()
                        }
                        srLogInfo({ event: 'ftp.download', name, attempt: attempt + 1, msg: 'retry...' })
                        if (trace) {
                            trace('retry', { name, attempt: attempt + 1 })
                        }
                    }
                }
            }

            //逐檔下載, 失敗之檔不阻擋其餘檔案
            let n = 0
            let rows = []
            let failed = []
            for (let i = 0; i < size(targets); i++) {
                let { name, fp } = targets[i]
                let rpath = `${String(fdRemote).replace(/\/+$/, '')}/${name}` //去除資料夾尾端之斜線避免連續斜線

                //整輪逾時, 本檔與其後檔案皆不再下載, 視為失敗
                if (isExpired()) {
                    for (let j = i; j < size(targets); j++) {
                        let nameJ = targets[j].name
                        failed.push({ name: nameJ, rpath: `${String(fdRemote).replace(/\/+$/, '')}/${nameJ}`, attempts: 0, msg: `timeRound exceeded` })
                    }
                    srLogError({ event: 'ftp.syncToLocal', length: size(targets) - i, msg: `timeRound exceeded` })
                    if (trace) {
                        trace('expired', { num: size(targets) - i })
                    }
                    break
                }

                //索引檔名過長之檔, 不下載而逕列失敗: 名稱不變則每次皆同, 不重試; 名稱本身即過長者照舊由下載失敗呈現
                if (extIndex !== '' && chkServerName.isNameFit(name) && !chkServerName.isNameFit(`${name}${extIndex}`)) {
                    failed.push({ name, rpath, attempts: 0, msg: chkServerName.msgIndex })
                    srLogError({ event: 'ftp.download', name, attempts: 0, msg: `give up: ${chkServerName.msgIndex}` })
                    if (trace) {
                        trace('giveup', { name, attempts: 0, msg: chkServerName.msgIndex })
                    }
                    continue
                }

                //downloadOne
                let r = await downloadOne(name, rpath, fp)

                //save
                if (r.ok) {
                    n++
                    rows.push({ path: rpath, reason: 'no local file' })
                }
                else {
                    failed.push({ name, rpath, attempts: r.attempts, msg: r.msg })
                    srLogError({ event: 'ftp.download', name, attempts: r.attempts, msg: `give up: ${r.msgLog}` })
                    if (trace) {
                        trace('giveup', { name, attempts: r.attempts, msg: r.msgLog })
                    }
                }

            }

            //名稱被拒之檔列入failed(排於下載失敗者之後), name與rpath為空字串
            for (let [names, msg] of rejected) {
                for (let i = 0; i < size(names); i++) {
                    failed.push({ name: '', rpath: '', attempts: 0, msg })
                }
            }

            //check, 有檔案須下載而全部失敗(含名稱皆被拒), 視為整輪失敗, 不交出空清單當成功
            if (size(namesListed) > 0 && n === 0) {
                let err = new Error(`all ${size(namesListed)} files failed to download: ${failed[0].msg}`)
                err.failed = failed
                throw err
            }

            // console.log('ftp.syncToLocal r', r)
            srLogInfo({ event: 'ftp.syncToLocal', result: { num: n, files: rows, failed: failed.map((v) => v.name) }, msg: 'done' })

            return failed
        }

        //failed
        let failed = []

        try {

            //conn
            srLogInfo({ event: 'ftp.conn', msg: 'start...' })
            await ftp.conn()
            srLogInfo({ event: 'ftp.conn', msg: 'done' })

            //syncFiles
            srLogInfo({ event: 'syncFiles', msg: 'start...' })
            failed = await syncFiles()
                .then((r) => {
                    srLogInfo({ event: 'syncFiles', msg: 'done' })
                    return r
                })
                .catch((err) => { //須catch以紀錄錯誤, 但須再往上拋: 列舉失敗、重新連線失敗或全部檔案皆失敗代表本輪下載不完整或無法使用, 不可當成功交出; 往上拋後經finally執行quit, 再由core外層之catch接住並以reject回傳, 不會造成程序中止
                    // console.log(err)
                    srLogError({ event: 'syncFiles', msg: maskLog(err) })
                    throw err
                })

        }
        finally {
            //quit, 凡conn過即須執行至quit, w-ftp(1.0.17+)之quit會硬關閉socket, 否則FTP停滯時socket殘留致行程無法退出
            //重新連線失敗或逐檔失敗後ftp為null(已quit), 不再重複quit

            //quit, 須catch, quit為收尾清理, 逾時路徑socket已被硬關閉, 失敗不應作廢已下載檔案
            if (ftp !== null) {
                await ftp.quit()
                    .then((r) => {
                        // console.log('ftp.quit', r)
                        //r為w-ftp回傳之固定值'ok'(FTP與SFTP同, w-ftp 1.0.113起), 不含伺服器回覆文字
                        srLogInfo({ event: 'ftp.quit', result: r, msg: 'done' })
                    })
                    .catch((err) => {
                        // console.log(err)
                        srLogError({ event: 'ftp.quit', msg: maskLog(err) })
                    })
            }

        }

        return failed
    }

    //core
    let failedDw = []
    srLogInfo({ event: 'core', msg: 'start...' })
    await core()
        .then((r) => {
            failedDw = r
            srLogInfo({ event: 'core', msg: 'done' })
        })
        .catch((err) => { //須再catch, 避免無法連線SFTP時中止程序
            // console.log(err)
            srLogError({ event: 'core', msg: maskLog(err) })
            errTemp = err
            isFail = true //以旗標判定, 被以null或undefined reject時亦視為失敗
        })

    //cleanTemp, 本輪整輪失敗時清空fdDwStorageTemp, 使殘檔與其餘已下載之檔案皆不留存, 呼叫端即使不處理reject亦不會讀到不完整之下載, 清空失敗僅紀錄不取代原錯誤
    let cleanTemp = () => {
        let r = fsCleanFolder(fdDwStorageTemp)
        if (r.error) {
            srLogError({ event: 'cleanTemp', msg: maskLog(r.error) })
        }
    }

    //reject, 清空並釋放fdDwStorageTemp; 外來錯誤(後端、驅動之錯誤原文)經maskDiagErr遮罩憑證後才往上拋, 無須遮罩者回原物件
    let reject = (err) => {
        cleanTemp()
        release()
        return Promise.reject(maskDiagErr(err, secrets))
    }

    //check
    if (isFail) {
        return reject(errTemp)
    }

    //files, 完整下載之檔案, 各項為{ name, path }
    let files = []
    try {
        srLogInfo({ event: 'getVfps', msg: 'start...' })
        files = fsTreeFolder(fdDwStorageTemp, { levelLimit: 1 })
        files = filter(files, (v) => {
            return !v.isFolder //僅使用檔案
        })
        files = map(files, (v) => {
            return { name: v.name, path: v.path }
        })
        srLogInfo({ event: 'getVfps', length: files.length, msg: 'done' })
    }
    catch (err) {
        // console.log(err)
        srLogError({ event: 'getVfps', msg: maskLog(err) })
        errTemp = err
        isFail = true
    }
    // console.log('files', files)

    //check
    if (isFail) {
        return reject(errTemp)
    }

    return { files, failed: failedDw, namesRejected, release }
}


export { downloadFilesCore }
export default downloadFiles
