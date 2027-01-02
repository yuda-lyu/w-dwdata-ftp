import path from 'path'
import fs from 'fs'
import get from 'lodash-es/get.js'
import size from 'lodash-es/size.js'
import each from 'lodash-es/each.js'
import map from 'lodash-es/map.js'
import filter from 'lodash-es/filter.js'
import isbol from 'wsemi/src/isbol.mjs'
import isestr from 'wsemi/src/isestr.mjs'
import isfun from 'wsemi/src/isfun.mjs'
import pmSeries from 'wsemi/src/pmSeries.mjs'
import delay from 'wsemi/src/delay.mjs'
import getErrorMessage from 'wsemi/src/getErrorMessage.mjs'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import getDiagSecrets from 'wsemi/src/getDiagSecrets.mjs'
import maskDiagText from 'wsemi/src/maskDiagText.mjs'
import fsIsFolder from 'wsemi/src/fsIsFolder.mjs'
import fsCopyFile from 'wsemi/src/fsCopyFile.mjs'
import fsRenameFileSafe from 'wsemi/src/fsRenameFileSafe.mjs'
import fsDeleteFile from 'wsemi/src/fsDeleteFile.mjs'
import fsDeleteFolder from 'wsemi/src/fsDeleteFolder.mjs'
import fsCleanFolder from 'wsemi/src/fsCleanFolder.mjs'
import fsCreateFolder from 'wsemi/src/fsCreateFolder.mjs'
import fsWriteText from 'wsemi/src/fsWriteText.mjs'
import fsSyncFolder from 'wsemi/src/fsSyncFolder.mjs'
import fsTreeFolder from 'wsemi/src/fsTreeFolder.mjs'
import fsTreeFolderWithHash from 'wsemi/src/fsTreeFolderWithHash.mjs'
import fsGetFileBasicHash from 'wsemi/src/fsGetFileBasicHash.mjs'
import fsGetAbsPath from 'wsemi/src/fsGetAbsPath.mjs'
import genTmpFilePath from 'wsemi/src/genTmpFilePath.mjs'
import chkFsResult from 'wsemi/src/chkFsResult.mjs'
import foldFileName from 'wsemi/src/foldFileName.mjs'
import WDwdataBuilder from 'w-dwdata-builder/src/WDwdataBuilder.mjs'
import { downloadFilesCore } from './downloadFiles.mjs'
import readSt from './readSt.mjs'
import readSrLog from './readSrLog.mjs'
import readIsFile, { readKind } from './readIsFile.mjs'
import chkFolderLink from './chkFolderLink.mjs'
import chkFolderPlace from './chkFolderPlace.mjs'
import chkServerName from './chkServerName.mjs'
import genCallSrLog from './genCallSrLog.mjs'


/**
 * 基於檔案之下載FTP數據與任務建構器
 *
 * 執行階段最新hash數據放置於fdDwAttime，結束前只把本輪處理成功之項更新至fdDwCurrent(全部成功時為完全同步；處理失敗或未處理之項維持前次內容、下輪重試；本輪取消時不更新)，見w-dwdata-builder
 *
 * 執行階段最新數據放置於fdDwStorageTemp，前次數據放置於fdDwStorage，下載完成之輪於結束前會將fdDwStorageTemp內未變更與已處理成功之檔案搬入fdDwStorage(全量模式為鏡像同步，增量模式為複製)，再清空fdDwStorageTemp；本輪取消(結果之msgCancel有值，例如取得既有數據或比對階段錯誤、'no difference')時不搬移，fdDwStorage維持前次內容，僅清空fdDwStorageTemp
 *
 * 預設之funDownload、funAdd、funModify、funRemove之檔案操作(建立、清空、複製、寫入、改名、刪除資料夾或檔案)失敗時拋出錯誤(本套件之固定訊息如'can not delete the result folder'，不帶路徑；系統錯誤碼如'EPERM'設於錯誤之code，事件物件之error事件與srLog.error之proc-*、move-files-to-storage紀錄於錯誤帶code時另有code欄，本輪結果failed之各項只有訊息)：
 * funAdd、funModify、funRemove失敗者該項列為失敗、下輪重試；funDownload失敗(含清空fdDwAttime或寫入其內hash檔失敗)取消本輪；結束時清空fdDwStorageTemp失敗僅記錄於srLog.error之move-files-to-storage。以有無檔案決定沿用、改用本機檔名、還原或補回時，讀不到該檔之狀態(如無權限、被占用)不當成不存在，拋'can not read the state of a file'：下載階段取消本輪，搬移階段記錄於move-files-to-storage且不同步fdDwStorage，既有檔皆不變、下輪再處理；檔名超過檔案系統上限者不可能存在於本機，視為不存在；檔名接上索引檔之副檔名(.json)後過長者不下載而列為下載失敗，其餘檔案照常。預設funRemove刪除結果夾、清空fdDwAttime與fdDwStorageTemp、移除fdDwStorageTemp內之檔案，讀不到該項目之狀態者視為失敗，不當成已刪除。
 * 建構時建立各工作資料夾(已為資料夾者不動；指向資料夾之連結照收，fdDwAttime與fdDwCurrent除外)，建不起來或該位置不是資料夾者reject固定訊息'invalid <鍵>: can not be created or used as a folder'(不帶路徑，系統錯誤碼設於code)，不下載；此前已建立之資料夾保留。建構之後才不可用者，於該輪由上述檢查或讀取失敗現形
 *
 * 預設之funAdd與funModify先寫新結果、後移除舊檔：下載檔先複製為`fdResult/<id>`內之暫存檔，再改名取代`<id>`(目標被占用或唯讀時重試3次)，成功後才移除該資料夾內其他項目(連結只移除本身)；
 * 寫入(含中途)失敗時既有結果不變；移除其他項目失敗時新結果已寫入而該項仍列失敗(下輪比對仍有差異時重做)；`fdResult/<id>`為連結資料夾，或`<id>/<id>`位置為資料夾者，該項失敗
 *
 * 主鍵值(檔名)用於組本機路徑前檢查(wsemi之isFileName與isPathInside)：字串化後須非空、非'.'與'..'、不含'/'、反斜線、NUL、冒號、< > " | ? *與控制字元(0x01～0x1F)，尾端不為點或空白，且不為保留裝置名(CON、NUL、COM1等，含加副檔名者)，各平台同一規則，且組出之路徑嚴格位於該資料夾內；
 * 不合者預設funAdd、funModify、funRemove拋固定訊息使該項列失敗，其他項照常；例外：主鍵值不是非空字串或有限數字(如''、null、undefined、NaN)者，於比對階段取消該輪，不列入failed(w-data-scheduler之行為，msgCancel為'error at proc-compare')；儲存與暫存資料夾之既有檔照原名操作(非Windows含反斜線之舊檔名亦可)，但不跳出該資料夾；預設funRemove於非Windows另收其餘現已不能新建之名稱(如'a:b'、'x.'、'nul.txt')，以刪除舊版寫入之結果夾
 *
 * 檔名僅大小寫不同於前輪者(不分大小寫之檔案系統如Windows，是否同一本機檔由檔案系統認定)：增量模式沿用本機既有檔名為id(下載檔一併改名，被占用時重試，仍失敗則取消本輪；srLog.info記keep-local-name)，故只於內容變更時處理；
 * 全量模式視為舊名刪除與新名新增，下載失敗者以原名沿用前次檔案(視為未變更)，funAdd失敗者不以舊名檔當新名之前次檔案，funRemove失敗者fdDwStorage保留原名舊檔且本輪不存新名檔(下輪兩者一併再處理；於再處理前伺服器移除該檔或改回原名時，不會再以新名呼叫funRemove)
 *
 * 下載階段：逐檔下載，某檔失敗時重新連線後重試(opt.retry)，重試用盡之檔不視為整輪失敗，僅不納入本輪新下載檔案(全量模式沿用fdDwStorage內前次檔案，視為未變更，不會被當成已刪除；讀不到有無前次檔案者取消該輪)；連線、ls失敗或全部檔案皆失敗則取消該輪，詳見downloadFiles
 *
 * 伺服器回報之名稱不能原樣存為本機檔名者(判準見downloadFiles)不下載、不寫入任何檔；全量模式下fdDwStorage第1層若有指向同一本機檔之前次檔案(Windows檔名不分大小寫，其他平台須完全相同)，同樣沿用之(視為未變更)。Windows上fdDwStorage內既有而名稱為保留裝置名或尾端為點或空白之檔(舊版寫入)不能複製進fdDwStorageTemp：全量模式下須沿用、還原或補回此類檔時留在原處不動，不取消該輪，其他檔照常；伺服器不再列出者，預設funRemove使該項每輪列失敗並保留該檔，須自行刪除該檔與fdResult內之同名資料夾。非Windows上此類檔(含名稱有冒號、< > " | ? *或控制字元者)：伺服器仍列出者於全量模式照舊沿用而不再下載其變更，不再列出者照常刪除
 *
 * 主階段(funAdd、funModify、funRemove)逐項處理，某項拋錯或reject不中止本輪，其餘項照常處理(w-data-scheduler 1.0.77起)。是否處理成功以排程器交來之本輪結果success為準(與w-dwdata-builder更新fdDwCurrent一致)：未列於success之新增/變更檔不會搬入fdDwStorage，未列於success之刪除檔不會自fdDwStorage移除，含處理失敗者，以及函數成功而其後排程器之任務狀態更新失敗者(列於failed，msg為'failed to update task state')；下輪比對仍有差異而再處理，故為至少一次語意，funAdd、funModify、funRemove須可重複執行
 *
 * @param {Object} st 輸入設定FTP連線資訊物件，使用預設下載函數時須為一般物件，於呼叫當下讀取各鍵一次並檢測，無效即於建立任一資料夾前reject固定訊息(如'invalid st: must be a readable object'、'invalid st.hostname: must be a non-empty string')，詳見downloadFiles；自給opt.funDownload時不使用不檢測
 * @param {String} [st.transportation='FTP'] 輸入傳輸協定字串，可選'FTP'、'SFTP'，預設'FTP'
 * @param {String} st.hostname 輸入hostname字串，使用預設下載函數時必給且須為非空字串，無效即於建立任一資料夾前reject；自給opt.funDownload時不使用亦不檢測
 * @param {Integer} [st.port=21|22] 輸入port正整數，當transportation='FTP'預設21，當transportation='SFTP'預設22
 * @param {String} st.username 輸入帳號字串，使用預設下載函數時必給且須為非空字串，無效即於建立任一資料夾前reject；自給opt.funDownload時不檢測，只用於遮罩錯誤紀錄
 * @param {String} st.password 輸入密碼字串，使用預設下載函數時必給且須為非空字串，無效即於建立任一資料夾前reject；自給opt.funDownload時不檢測，只用於遮罩錯誤紀錄
 * @param {String} [st.fdIni='./'] 輸入同步資料夾字串，預設'./'，空字串視為目前資料夾，undefined與null視為未給；使用預設下載函數時其他非字串者於建立任一資料夾前reject固定訊息'invalid st.fdIni: must be a string'
 * @param {String} [st.fdDownloadTemp] 輸入w-ftp下載暫存區資料夾字串，經st原樣轉交downloadFiles，詳見downloadFiles；使用預設下載函數時屬寫入目標，於建立任一資料夾前檢查，不合即reject固定訊息(不含路徑)：給了而無效(非原始字串、空字串、純空白、含NUL字元)為'invalid st.fdDownloadTemp: must be a non-empty string'、'invalid st.fdDownloadTemp: must be a non-blank string'(純空白)、'invalid st.fdDownloadTemp: must not contain a blank path segment'(路徑之任一段為純空白)或'invalid st.fdDownloadTemp: must not contain a NUL character'，於Windows路徑有一段不能建立者(同opt之資料夾鍵)為'invalid st.fdDownloadTemp: must not contain a …'；依實際位置(跟進junction與符號連結、8.3短名、\\?\前綴)為opt.fdDwStorageTemp或其內者為'invalid st.fdDownloadTemp: must be outside of fdDwStorageTemp'，為其餘7個工作資料夾之任一或其內者為'invalid st.fdDownloadTemp: must be outside of the working folders'，實際位置無從判定(懸空連結、無權限)者為'invalid st.fdDownloadTemp: must be a path whose real location can be read'；可包含工作資料夾(如為其共同之上層)。undefined與null視為未給(用w-ftp之預設'./_wftpDownloadTemp'，同受上述檢查)。自給opt.funDownload時不讀不檢查
 * @param {Object} [opt={}] 輸入設定物件，須為一般物件(原型為Object.prototype或null)且只讀其自有屬性，非一般物件(陣列、函數、類別實例等)時各鍵視為未給；各鍵非預期之輸入(含讀取拋錯)視為未給改用預設；例外為影響刪除任務之timeToleranceRemove(見該鍵)與決定寫入、清空或刪除目標之8個資料夾鍵(fdTagRemove、fdDwStorageTemp、fdDwStorage、fdDwAttime、fdDwCurrent、fdResult、fdTaskCpActualSrc、fdTaskCpSrc)：給了而無效(非原始字串、空字串、純空白、含NUL字元、讀取拋錯)即reject固定訊息'invalid opt.<鍵>: must be a non-empty string'、'invalid opt.<鍵>: must be a non-blank string'(純空白)、'invalid opt.<鍵>: must not contain a blank path segment'(路徑之任一段為純空白，如'a/ /b')或'invalid opt.<鍵>: must not contain a NUL character'(不含輸入值，不改用預設)，於Windows路徑有一段不能建立(含< > : " | ? *或控制字元、以點或空白結尾、為保留裝置名如con)者亦reject'invalid opt.<鍵>: must not contain a …'，opt本身給了而非一般物件或不可讀(已撤銷之Proxy)亦reject'invalid opt: must be a readable object'，皆先於建立任何資料夾與寫入、清空；undefined與null視為未給改用預設。8個工作資料夾(含未給而取預設者)另須依實際位置(跟進junction與符號連結、8.3短名、\\?\前綴；尚不存在者依最長之既存上層推算)互不相同且互不包含，否則於建立任一資料夾前reject固定訊息'invalid working folders: they must not be the same or contain one another'，任一夾之實際位置無從判定(懸空連結、無權限)者reject固定訊息'invalid working folders: they must be paths whose real location can be read'(皆不含路徑)；fdDwAttime與fdDwCurrent本身不得為符號連結或junction，否則於建立任一資料夾前reject固定訊息'invalid <鍵>: must not be a symbolic link or junction'(判定對象為作業系統依該路徑實際到達之項目，路徑以分隔字元結尾者亦同)，其上層可為連結。8個工作資料夾與st.fdDownloadTemp之相對路徑(含預設值)於呼叫當下依工作目錄定案為絕對路徑，其後改變工作目錄不影響各階段，預設{}
 * @param {Boolean} [opt.useExpandOnOldFiles=false] 輸入來源檔案是否僅為增量檔案布林值，預設false
 * @param {String} [opt.fdTagRemove='./_tagRemove'] 輸入暫存標記為刪除數據資料夾字串，寫入目標(給了而無效即拒絕，見opt)，預設'./_tagRemove'
 * @param {String} [opt.fdDwStorageTemp='./_dwStorageTemp'] 輸入最新下載檔案存放資料夾字串，寫入目標(給了而無效即拒絕，見opt)，預設'./_dwStorageTemp'
 * @param {String} [opt.fdDwStorage='./_dwStorage'] 輸入合併儲存檔案資料夾字串，寫入目標(給了而無效即拒絕，見opt)，預設'./_dwStorage'
 * @param {String} [opt.fdDwAttime='./_dwAttime'] 輸入當前下載供比對hash用之數據資料夾字串，寫入目標(給了而無效即拒絕，見opt)，預設'./_dwAttime'
 * @param {String} [opt.fdDwCurrent='./_dwCurrent'] 輸入已下載供比對hash用之數據資料夾字串，寫入目標(給了而無效即拒絕，見opt)，預設'./_dwCurrent'
 * @param {String} [opt.fdResult=`./_result`] 輸入已下載數據所連動生成數據資料夾字串，寫入目標(給了而無效即拒絕，見opt)，預設`./_result`
 * @param {String} [opt.fdTaskCpActualSrc='./_taskCpActualSrc'] 輸入任務狀態之來源端完整資料夾字串，寫入目標(給了而無效即拒絕，見opt)，預設'./_taskCpActualSrc'
 * @param {String} [opt.fdTaskCpSrc='./_taskCpSrc'] 輸入任務狀態之來源端資料夾字串，寫入目標(給了而無效即拒絕，見opt)，預設'./_taskCpSrc'
 * @param {Function} [opt.funDownload=null] 輸入取得最新下載檔案hash之函數，回傳資料陣列，未給予時以downloadFiles下載至fdDwStorageTemp並寫出各檔hash至fdDwAttime，預設null
 * @param {Function} [opt.funGetCurrent=null] 輸入取得已下載檔案hash之函數，回傳資料陣列，未給予時取fdDwStorage第1層之檔案hash，預設null
 * @param {Function} [opt.funAdd=null] 輸入當有新資料時，需要連動處理之函數，須可重複執行，未給予時自fdDwStorageTemp複製`<id>`至`fdResult/<id>`(先寫新檔後移除該資料夾內其他項目，見上方說明)，預設null
 * @param {Function} [opt.funModify=null] 輸入當有資料需更新時，需要連動處理之函數，須可重複執行，未給予時同funAdd之預設處理，預設null
 * @param {Function} [opt.funRemove=null] 輸入當有資料需刪除時，需要連動處理之函數，須可重複執行，未給予時刪除`fdResult/<id>`資料夾(不存在視為已刪除；存在而非實體資料夾者，如檔案、符號連結、目錄連結(含目標已不存在者與Windows掛載點型)，或無法確認者，該項失敗，不刪除亦不跟隨連結)，預設null
 * @param {Function} [opt.funAfterStart=null] 輸入偵測程序剛開始啟動時，需要處理之函數，預設null
 * @param {Function} [opt.funBeforeEnd=null] 輸入偵測程序要結束前，需要處理之函數，不論前面各階段有無錯誤皆呼叫(例外：w-dwdata-builder更新fdDwCurrent失敗時；以及任務紀錄夾fdTaskCpActualSrc或fdTaskCpSrc與另一進行中之輪相同而取消之輪，該輪不呼叫任何使用端函數，只由end事件交出結果)，呼叫時fdDwStorage之搬移已執行完畢(本輪取消時不搬移；搬移或清空fdDwStorageTemp失敗僅記錄於srLog.error之move-files-to-storage)，接收本輪結果物件{ success: { add, modify, remove }, failed, msgCancel, compare }(由w-data-scheduler產生，經w-dwdata-builder轉交)：success各陣列為處理成功之id(檔名)，failed各項為{ id, mode, event, msg }，msgCancel為本輪取消訊息(例如下載或比對階段錯誤、'no difference')，否則為空字串，compare為比對所得之筆數{ numRemove, numAdd, numModify, numSame }，本輪未完成比對者為null；可為async函數或回傳thenable，等待其完成，預設null
 * @param {Integer} [opt.retry=2] 輸入各檔下載失敗後最多重試次數之非負整數，每次重試前會先重新連線，0代表不重試，預設2，詳見downloadFiles
 * @param {Integer} [opt.retryInterval=2000] 輸入重試前等待毫秒數之非負整數，預設2000，詳見downloadFiles
 * @param {Integer} [opt.timeFile=100000] 輸入w-ftp各操作之時限毫秒數之正整數，連線、列舉、查詢遠端檔案資訊、傳輸單一檔案與quit各自計時，非單次嘗試之總和，FTP與SFTP皆適用，大檔須自行給較大值，預設100000，詳見downloadFiles
 * @param {Integer} [opt.timeRound=0] 輸入整輪逐檔下載之時限毫秒數之非負整數，0代表不限制，預設0，詳見downloadFiles
 * @param {Function} [opt.onTrace=null] 輸入觀察回調函數，轉交downloadFiles，供測試與診斷以事件同步，事件種類見downloadFiles，預設null
 * @param {Boolean} [opt.debug=false] 輸入是否於opt出現非預期輸入時輸出警告布林值，須恰為true才生效，警告為固定詞彙(不含輸入值)，同一鍵同一行程只警告一次，並轉交downloadFiles，預設false
 * @param {Function} [opt.funLog=null] 輸入警告之出口函數，格式為(msg, { fn, reason, key })=>{}，其中fn為警告來源之標籤'w-dwdata-ftp WDwdataFtp'(轉交給downloadFiles之鍵retry、retryInterval、timeFile、timeRound、onTrace，值無效者由其警告，標籤為'w-dwdata-ftp downloadFiles'，讀取拋錯者由WDwdataFtp警告)，僅opt.debug為true時使用，未給則以console.warn輸出，預設null
 * @param {Integer} [opt.timeToleranceRemove=0] 輸入刪除任務之防抖時長，單位ms，須為0至Number.MAX_SAFE_INTEGER之整數(亦收數字字串，檢測通過即轉為數值)，0代表不使用；只延後移除排程器之觸發任務紀錄(fdTaskCpSrc)，不延後刪除本身：偵測到缺漏之當輪即呼叫funRemove(預設者刪除`fdResult/<id>`)，全量模式下fdDwStorage亦於該輪移除該檔，故來源短暫缺漏時結果仍會被刪，刪除須延後確認者不適用(見w-data-scheduler之README〈不適用〉)；給了而無效(Infinity、超出安全整數、十六進位字串、負數、小數、非數字、讀取拋錯等)即於建立資料夾前reject固定訊息'invalid opt.timeToleranceRemove: must be a non-negative safe integer'(不含輸入值，不改用預設)，undefined與null視為未給，預設0
 * @param {Object} [opt.srLog=null] 輸入事件紀錄物件，需提供函數info、warn與error，各接收一紀錄物件，供下載FTP檔案與偵測數據變更時紀錄各階段事件，未提供時不進行紀錄，其中warn用於本輪有逐項處理失敗項(事件fail-items-stage-main)與成功項找不到數據檔(事件move-data-to-current)時之紀錄，預設null；各函數於呼叫當下讀取一次，讀取拋錯者視為未提供；下載FTP檔案與搬移檔案階段之紀錄函數同步拋錯或回傳之Promise被reject者接住，不影響本輪(不等待其完成)，偵測數據變更階段之呼叫由w-data-scheduler處理(1.0.79以上同樣接住)
 * @param {Boolean} [opt.useShowLog=true] 輸入是否於偵測數據變更過程將錯誤與取消訊息輸出至console布林值，下載FTP檔案與搬移檔案階段僅於紀錄函數失敗時輸出固定訊息(如'srLog.info failed')，其錯誤往上拋出後亦受此設定影響，預設true
 * @returns {Object} 回傳事件物件，可呼叫函數on監聽change與end事件，end事件之監聽函數接收本輪結果物件(內容同opt.funBeforeEnd所接收者)
 * @example
 *
 * import w from 'wsemi'
 * import WDwdataFtp from './src/WDwdataFtp.mjs'
 *
 * let st = {
 *     'transportation': 'FTP',
 *     'hostname': '{hostname}',
 *     'port': 21,
 *     'username': '{username}',
 *     'password': '{password}',
 *     'fdIni': './'
 * }
 * // console.log('st', st)
 *
 * //fdTagRemove
 * let fdTagRemove = `./_tagRemove`
 * w.fsCleanFolder(fdTagRemove)
 *
 * //fdDwStorageTemp
 * let fdDwStorageTemp = `./_dwStorageTemp`
 * w.fsCleanFolder(fdDwStorageTemp)
 *
 * //fdDwStorage
 * let fdDwStorage = `./_dwStorage`
 * w.fsCleanFolder(fdDwStorage)
 *
 * //fdDwAttime
 * let fdDwAttime = `./_dwAttime`
 * w.fsCleanFolder(fdDwAttime)
 *
 * //fdDwCurrent
 * let fdDwCurrent = `./_dwCurrent`
 * w.fsCleanFolder(fdDwCurrent)
 *
 * //fdResult
 * let fdResult = `./_result`
 * w.fsCleanFolder(fdResult)
 *
 * //fdTaskCpActualSrc
 * let fdTaskCpActualSrc = `./_taskCpActualSrc`
 * w.fsCleanFolder(fdTaskCpActualSrc)
 *
 * //fdTaskCpSrc
 * let fdTaskCpSrc = `./_taskCpSrc`
 * w.fsCleanFolder(fdTaskCpSrc)
 *
 * let opt = {
 *     useExpandOnOldFiles: false, //true, false
 *     fdTagRemove,
 *     fdDwStorageTemp,
 *     fdDwStorage,
 *     fdDwAttime,
 *     fdDwCurrent,
 *     fdResult,
 *     fdTaskCpActualSrc,
 *     fdTaskCpSrc,
 *     // funDownload,
 *     // funGetCurrent,
 *     // funRemove,
 *     // funAdd,
 *     // funModify,
 * }
 * try {
 *     let ev = await WDwdataFtp(st, opt)
 *     ev.on('change', (msg) => {
 *         delete msg.type
 *         console.log('change', msg)
 *     })
 * }
 * catch (err) {
 *     console.log(err)
 * }
 * // change { event: 'start', msg: 'running...' }
 * // change { event: 'proc-callfun-afterStart', msg: 'start...' }
 * // change { event: 'proc-callfun-afterStart', msg: 'done' }
 * // change { event: 'proc-callfun-download', msg: 'start...' }
 * // change { event: 'proc-callfun-download', num: 2, msg: 'done' }
 * // change { event: 'proc-callfun-getCurrent', msg: 'start...' }
 * // change { event: 'proc-callfun-getCurrent', num: 0, msg: 'done' }
 * // change { event: 'proc-compare', msg: 'start...' }
 * // change { event: 'proc-compare', numRemove: 0, numAdd: 2, numModify: 0, numSame: 0, msg: 'done' }
 * // change { event: 'proc-add-callfun-add', id: 'test1.txt', msg: 'start...' }
 * // change { event: 'proc-add-callfun-add', id: 'test1.txt', msg: 'done' }
 * // change { event: 'proc-add-callfun-add', id: 'test2.txt', msg: 'start...' }
 * // change { event: 'proc-add-callfun-add', id: 'test2.txt', msg: 'done' }
 * // ...
 *
 */
let WDwdataFtp = async(st, opt = {}) => {

    //rd, opt非預期之輸入視為未給改用預設, opt.debug為true時警告(dspec輸入參數之檢測機制K3), 一律經wsemi getOptReader(取值、檢測、警告之單一擁有者)
    let rd = getOptReader('w-dwdata-ftp WDwdataFtp', opt)

    //useExpandOnOldFiles
    let useExpandOnOldFiles = rd('useExpandOnOldFiles', false, isbol, 'a boolean', 'false')

    //rdFd, 資料夾鍵一律為寫入、清空或刪除之目標(dspec輸入參數之檢測機制K3「寫入或刪除目標之路徑opt比照」): 未給(undefined、null)取預設,
    //給了而無效(非原始字串、空字串、純空白、路徑中有一段為純空白、含NUL、讀取拋錯)即拋固定訊息(V19, 不回顯值, 不改用預設), opt本身給了而非一般物件或不可讀亦拋錯(其可能含這些鍵, 視為未給將靜默退回預設夾);
    //判定交wsemi之rd.strictPath, 與chkPath同一實作; 帶winName, 名稱不能建立者(判定同wsemi之建立資料夾函數)一併拒絕; 須帶nonBlank, 純空白者經路徑解析為工作目錄下名稱為空白之資料夾, 不拒即被建立、寫入或清空;
    //8個資料夾鍵須全數讀取檢測完成, 才建立任一資料夾(其後之建夾、清空、寫入皆用檢測通過之值);
    //檢測後轉為呼叫當下之絕對路徑(R-WT-05), 其後各預設函數(由建構器於等待之後呼叫)只用該值, 不受工作目錄之改變影響
    let rdFd = (key, def) => {
        return fsGetAbsPath(rd.strictPath(key, def, { nonBlank: true, winName: true }))
    }

    //fdTagRemove, 暫存標記為刪除數據資料夾(w-data-scheduler寫入與刪除標記檔)
    let fdTagRemove = rdFd('fdTagRemove', `./_tagRemove`)

    //fdDwStorageTemp, 最新下載檔案存放資料夾(下載前與結束後清空)
    let fdDwStorageTemp = rdFd('fdDwStorageTemp', `./_dwStorageTemp`)

    //fdDwStorage, 合併儲存檔案資料夾(搬入檔案, 全量模式為鏡像同步)
    let fdDwStorage = rdFd('fdDwStorage', `./_dwStorage`)

    //fdDwAttime(清空並寫入hash檔)
    let fdDwAttime = rdFd('fdDwAttime', `./_dwAttime`)

    //fdDwCurrent(w-dwdata-builder同步與寫刪hash檔)
    let fdDwCurrent = rdFd('fdDwCurrent', `./_dwCurrent`)

    //fdResult(寫入與刪除`<id>`資料夾)
    let fdResult = rdFd('fdResult', `./_result`)

    //fdTaskCpActualSrc(w-data-scheduler寫入任務狀態)
    let fdTaskCpActualSrc = rdFd('fdTaskCpActualSrc', `./_taskCpActualSrc`)

    //fdTaskCpSrc(w-data-scheduler寫入任務狀態)
    let fdTaskCpSrc = rdFd('fdTaskCpSrc', './_taskCpSrc')

    //funDownload
    let funDownload = rd('funDownload', null, isfun, 'a function', 'the built-in function')

    //funGetCurrent
    let funGetCurrent = rd('funGetCurrent', null, isfun, 'a function', 'the built-in function')

    //funAdd
    let funAdd = rd('funAdd', null, isfun, 'a function', 'the built-in function')

    //funModify
    let funModify = rd('funModify', null, isfun, 'a function', 'the built-in function')

    //funRemove
    let funRemove = rd('funRemove', null, isfun, 'a function', 'the built-in function')

    //funAfterStart, 原樣交w-dwdata-builder(其判斷有無並等待其完成)
    let funAfterStart = rd('funAfterStart', null, isfun, 'a function', 'null')

    //funBeforeEndCall
    let funBeforeEndCall = rd('funBeforeEnd', null, isfun, 'a function', 'null')

    //timeToleranceRemove, 刪除任務之防抖時長, 只延後移除排程器之觸發任務紀錄(fdTaskCpSrc), funRemove仍於偵測到缺漏之當輪呼叫; 影響刪除任務, 屬K3例外: 給了而無效即拋固定訊息(V19, 不回顯值, 不改用預設), 先於建立資料夾;
    //無效值若視為未給(0)即靜默關閉防抖(觸發任務紀錄於當輪即移除), 違預設拒絕與衝突收嚴; undefined、null視為未給取0(不使用防抖)
    //判準同iseint之{ use: 'safe', min: 0 }(0至Number.MAX_SAFE_INTEGER之整數或其數字字串; 防抖時長於排程器僅作時間差之比較, 不作計時器, 故不取用途'timer'之上限), 有效者轉為數值(-0為0)
    //wsemi之rd.int遇無效取預設而不拋錯, 故用rd.strictInt(讀取拋錯、opt非一般物件亦拋錯)
    let timeToleranceRemove = rd.strictInt('timeToleranceRemove', 0, { use: 'safe', min: 0 }, 'a non-negative safe integer')

    //rdFw, 讀取轉傳給downloadFiles之鍵: 值不於此檢測(由下游檢測、警告與給予預設值), 讀取拋錯者於此警告並視為未給(下游所得為undefined故不重複警告)
    let rdFw = (key, desc, defDesc) => {
        return rd(key, undefined, () => true, desc, defDesc)
    }

    //optDw, 下載FTP檔案之重試、時限、觀察回調與警告設定, 傳給downloadFiles; 種類與預設值之描述同downloadFiles, 僅用於警告
    let optDw = {
        retry: rdFw('retry', 'a non-negative integer', '2'),
        retryInterval: rdFw('retryInterval', 'a non-negative integer of milliseconds', '2000'),
        timeFile: rdFw('timeFile', 'a positive integer of milliseconds', '100000'),
        timeRound: rdFw('timeRound', 'a non-negative integer of milliseconds', '0'),
        onTrace: rdFw('onTrace', 'a function', 'null'),
        debug: rd.debug,
        funLog: rd.funLog,
    }

    //srLog, 讀取拋錯(存取器)視為未給; 其各函數於此各讀一次成快照(readSrLog), 本套件與w-dwdata-builder皆用快照, 先於建立任何資料夾
    let srLog = readSrLog(rd.read('srLog'))

    //useShowLog
    let useShowLog = rd('useShowLog', true, isbol, 'a boolean', 'true')

    //八個工作資料夾須互不相同且互不包含(含未給而取預設者), 依實際位置判定(R-WD-09): 重疊時清空、鏡像同步與刪除結果會刪掉另一夾之資料而該輪仍回報成功;
    //全部選項讀取檢測之後、建立任一資料夾之前, 不過即拋固定訊息
    let fdsWork = [fdTagRemove, fdDwStorageTemp, fdDwStorage, fdDwAttime, fdDwCurrent, fdResult, fdTaskCpActualSrc, fdTaskCpSrc]
    let msgWork = chkFolderPlace.chkWorkingFolders(fdsWork)
    if (msgWork !== '') {
        throw new Error(msgWork)
    }

    //rSt, 預設下載函數所用之st, 於呼叫當下取成快照並檢測(單一擁有者readSt), 無效即於建立資料夾前拒絕, 原樣交downloadFilesCore使用(所用即所檢測, 不再重讀st); 自給funDownload時不使用故不檢測;
    //st.fdDownloadTemp(w-ftp寫入下載暫存檔之資料夾, 屬寫入目標)依實際位置為任一工作資料夾或其內者亦拒絕
    let rSt = null
    if (!isfun(funDownload)) {
        rSt = readSt(st)
        let msgSt = rSt.msg !== '' ? rSt.msg : chkFolderPlace.chkDownloadTemp(rSt.st.fdDownloadTemp, fdDwStorageTemp, fdsWork)
        if (msgSt !== '') {
            throw new Error(msgSt)
        }
    }

    //fdDwAttime、fdDwCurrent本身為連結者拒絕(R-WT-06; w-dwdata-builder亦拒, 惟其時各工作資料夾已建立), 先於建立任何資料夾
    each({ fdDwAttime, fdDwCurrent }, (fd, name) => {
        chkFolderLink(fd, name)
    })

    //secrets, 帳密, 外來錯誤文字(檔案系統、後端之錯誤原文)經遮罩後才輸出(dspec診斷輸出與遮罩D1); 自給funDownload時st不檢測, 讀取拋錯者不影響本輪, 改由getDiagSecrets標記為無法使用(取用者全部遮蔽)
    let secrets = null
    try {
        secrets = getDiagSecrets(rSt !== null ? rSt.st : { username: get(st, 'username'), password: get(st, 'password') })
    }
    catch (err) {
        secrets = getDiagSecrets(st)
    }

    //建立資料夾(已為資料夾或指向資料夾之連結者不動), 須於上述全部資料夾鍵、timeToleranceRemove、資料夾之關係、st與連結皆檢測通過之後; 建不起來或不是資料夾者拋固定訊息(不帶路徑, 系統錯誤碼設於code; R-FSE-03), 格式同w-dwdata-builder
    //其餘4個(fdDwAttime、fdDwCurrent、fdTaskCpActualSrc、fdTaskCpSrc)由w-dwdata-builder建立與檢查, 於此不重複
    each({ fdDwStorageTemp, fdDwStorage, fdResult }, (fd, name) => {
        if (fsIsFolder(fd, { followLink: true })) {
            return
        }
        let { error } = fsCreateFolder(fd)
        if (error) {
            chkFsResult({ error: { code: get(error, 'code') } }, `invalid ${name}: can not be created or used as a folder`) //必拋錯, 只取錯誤碼, 免帶出wsemi之說明字串(reason)
        }
    })

    //srLogInfo, srLogError, 本套件直接呼叫使用端紀錄函數(同步拋錯與reject皆接住, 見genCallSrLog); 偵測數據變更階段由w-data-scheduler呼叫
    let srLogInfo = genCallSrLog(srLog, 'info', useShowLog)
    let srLogError = genCallSrLog(srLog, 'error', useShowLog)

    //getFilesHash
    let getFilesHash = async(vfps) => {

        //ltdtHash
        let ltdtHash = await pmSeries(vfps, async(v) => {
            let id = v.name //用檔名做id
            let hash = await fsGetFileBasicHash(v.path, { type: 'md5' })
            return {
                id,
                hash,
            }
        })

        return ltdtHash
    }

    //treeFolderAndGetFilesHash
    let treeFolderAndGetFilesHash = async (fd) => {

        //vfps, forFolder為false時仍會列出子資料夾(hash為空字串), 須濾除, 否則會被當成一個檔案之主鍵
        let vfps = await fsTreeFolderWithHash(fd, { levelLimit: 1, type: 'md5', forFile: true, forFolder: false })
        vfps = filter(vfps, (v) => {
            return !v.isFolder
        })

        //ltdtHash
        let ltdtHash = map(vfps, (v) => {
            let id = v.name //用檔名做id
            let hash = v.hash
            return {
                id,
                hash,
            }
        })

        return ltdtHash
    }

    //cvLtdtToKp, 以id(轉字串)為鍵之Map; 檔名可為任意字串, 不用物件(名稱__proto__不能成為物件之自有鍵), 亦不用lodash之has(以路徑解析鍵名, 含點之檔名如log.1會被誤判為log之索引)
    let cvLtdtToKp = (ltdt) => {
        let kp = new Map()
        each(ltdt, (v) => {
            kp.set(String(v.id), v.hash)
        })
        return kp
    }

    //mergeLtdt
    let mergeLtdt = (ltdtNew, ltdtOld) => {
        let kp = cvLtdtToKp(ltdtOld)
        for (let [id, hash] of cvLtdtToKp(ltdtNew)) {
            kp.set(id, hash)
        }
        return Array.from(kp, ([id, hash]) => {
            return {
                id,
                hash,
            }
        })
    }

    //getFpItem, getFpItemPrev, getFpLocal, 本套件凡以主鍵值或檔名組本機路徑皆經此三者(單一擁有者chkServerName), 不合者回null:
    //getFpItem用於要新建之結果夾、其來源檔與索引檔(嚴, 各平台同一規則), getFpItemPrev用於要刪除之既有結果夾(依平台), getFpLocal用於儲存與暫存資料夾之既有檔(非Windows容許含反斜線之舊檔名)
    let getFpItem = chkServerName.getFpItem
    let getFpItemPrev = chkServerName.getFpItemPrev
    let getFpLocal = chkServerName.getFpLocal

    //joinIn, 組資料夾內已知名稱(列舉所得、本套件所取之暫存檔名, 或已由上列三者核對者)之路徑, 寫法與上列三者同(R-SN-03)
    let joinIn = chkServerName.joinIn

    //extIndex, 索引檔(hash檔)之副檔名, fdDwAttime與fdDwCurrent內各項為<主鍵值>.json(w-dwdata-builder之約定)
    let extIndex = '.json'

    //msgKey, 主鍵值不能作為資料夾內單一項目名稱時, 逐項函數拋出之固定訊息(不回顯主鍵值)
    let msgKey = `invalid primary key: must be a single file name inside the folder`

    //getNameLocal, fdDwStorage內name所指檔案之實際檔名(Windows不分大小寫, 僅大小寫不同之名稱指向同一檔), 無此檔(或name不能作為單一檔名)回name, 讀不到該檔之狀態者拋錯(readIsFile)
    //由檔案系統解析而不自行比對大小寫(NTFS之比對與字串轉小寫不盡相同, 如K與U+212A轉小寫相同而為兩個檔)
    let getNameLocal = (name) => {
        let fp = getFpLocal(fdDwStorage, name)
        if (fp === null || !readIsFile(fp)) {
            return name
        }
        try {
            return path.basename(fs.realpathSync.native(fp))
        }
        catch (err) {
            return chkFsResult({ error: err }, `can not resolve a file name in fdDwStorage`) //必拋固定訊息, 原生錯誤帶路徑
        }
    }

    //useLocalNames, 增量模式用: fdDwStorage內已有指向同一本機檔但名稱不同之檔(伺服器跨輪僅改大小寫)時, 新下載檔改用本機既有檔名(fdDwStorageTemp內之檔一併改名, 使其檔名即id),
    //否則合併清單內同一本機檔出現兩個id, fdDwStorage之檔名不隨之改變, 其後每輪重複判為新增
    let useLocalNames = (vfps) => {
        let num = 0
        let vfpsNew = map(vfps, (v) => {
            let name = getNameLocal(v.name)
            let fp = getFpLocal(fdDwStorageTemp, name)
            if (name === v.name || fp === null) {
                return v
            }
            //經暫名分兩段改名: 兩名於不分大小寫之檔案系統為同一檔, wsemi之fsRenameFileSafe對同一檔拒收, 不能一次改到位; 兩段各有占用類錯誤之重試(防毒、同步軟體短暫占用剛下載之檔);
            //暫名不取自檔名(接近檔名長度上限時加尾碼會超過上限); 任一段失敗即以固定訊息取消本輪(不帶路徑), 留下之檔於下輪下載前隨fdDwStorageTemp清空;
            //第2段須帶overwrite: 目標名可能已是另一個下載檔, 如伺服器同時列出長名與其8.3短名之檔(LongFileName.txt與LONGFI~1.TXT), 而fdDwStorage內兩名皆指向同一長名檔時, 短名之下載檔須改用已被長名下載檔占用之名稱; 不帶則每輪皆於此取消
            let fpMid = genTmpFilePath('tmp', { fd: fdDwStorageTemp, prefix: '_rename-' })
            let msg = `can not rename the downloaded file to the local name`
            chkFsResult(fsRenameFileSafe(v.path, fpMid), msg)
            chkFsResult(fsRenameFileSafe(fpMid, fp, { overwrite: true }), msg)
            num++
            return { ...v, name, path: fp }
        })
        if (num > 0) {
            srLogInfo({ event: 'keep-local-name', num, msg: 'done' })
        }
        return vfpsNew
    }

    //vfpsDw
    let vfpsDw = []

    //releaseTemp, 釋放預設下載函數對fdDwStorageTemp之佔用, 下載所得於結束前才搬移故佔用至本輪結束(end事件)
    let releaseTemp = () => {}

    //namesStay, 全量模式用: fdDwStorage內須保留而名稱不能新建之檔(Windows之保留裝置名與尾端點或空白者), 不複製進fdDwStorageTemp而留在原處, 結束前之鏡像不得刪除(mirrorToStorage)
    let namesStay = new Set()

    //keepPrev, 使fdDwStorage內之檔fpPrev(名稱name)於結束前之鏡像後仍在: 複製進fdDwStorageTemp, 名稱不能新建者改以其本機實際檔名(id之大小寫可能不同)記於namesStay
    let keepPrev = (name, fpPrev, fpTemp, msg) => {
        if (!chkServerName.isCreatable(name)) {
            namesStay.add(getNameLocal(name))
            return
        }
        chkFsResult(fsCopyFile(fpPrev, fpTemp), msg)
    }

    //mirrorToStorage, 全量模式: 將fdDwStorageTemp完全同步至fdDwStorage, namesStay內之檔不動
    let mirrorToStorage = async() => {

        //fsSyncFolder刪除來源沒有之項目且不能指定保留者, 僅於沒有須留在原處之檔時使用
        if (namesStay.size === 0) {
            await fsSyncFolder(fdDwStorageTemp, fdDwStorage)
            return
        }

        //同fsSyncFolder: 先刪除多出之項目, 再寫入內容不同之檔(兩資料夾皆只用第1層之檔案)
        let kpTemp = cvLtdtToKp(await treeFolderAndGetFilesHash(fdDwStorageTemp))
        let kpStorage = cvLtdtToKp(await treeFolderAndGetFilesHash(fdDwStorage))
        each(fsTreeFolder(fdDwStorage, { levelLimit: 1 }), (v) => {
            if (!v.isFolder && (kpTemp.has(v.name) || namesStay.has(v.name))) {
                return
            }
            chkFsResult(v.isFolder ? fsDeleteFolder(v.path) : fsDeleteFile(v.path), `can not remove an item in fdDwStorage`)
        })
        for (let [name, hash] of kpTemp) {
            if (kpStorage.get(name) !== hash) {
                chkFsResult(fsCopyFile(joinIn(fdDwStorageTemp, name), joinIn(fdDwStorage, name)), `can not copy a downloaded file to fdDwStorage`)
            }
        }

    }

    //funDownloadDef
    let funDownloadDef = async() => {

        //rDw, 下載所得, files為完整下載之新增檔案清單(檔案放置於fdDwStorageTemp內), failed為重試用盡仍失敗與名稱被拒(name為空字串)之檔案清單, namesRejected為名稱被拒之伺服器回報名稱
        let rDw = await downloadFilesCore(st, fdDwStorageTemp, {
            srLog,
            ...optDw,
        }, useShowLog, rSt, extIndex)
        releaseTemp = rDw.release

        //vfps, 本輪新增檔案清單, 須下載與計算hash皆完成才設為vfpsDw(結束前搬移之依據), 中途失敗者不得搬入
        let vfps = rDw.files
        // console.log('vfps', vfps[0], size(vfps))

        //keep, 全量模式下清單內沒有之檔案會被視為已刪除(比對後連動刪除fdResult內數據, 並自fdDwStorage鏡像移除),
        //故重試用盡仍失敗之檔案若fdDwStorage內有前次檔案, 複製進fdDwStorageTemp沿用(內容與fdDwStorage相同, 視為未變更), 無前次檔案者(新檔案)則僅不納入;
        //增量模式下fdDwStorage為累積存放不會被刪除, 不須沿用; 讀不到前次檔案之狀態者不知其有無, 拋錯取消本輪(readIsFile), 不得當成無前次檔案
        if (!useExpandOnOldFiles && size(rDw.failed) > 0) {
            each(rDw.failed, (v) => {
                let name = getNameLocal(v.name) //伺服器僅改大小寫而下載失敗時, 以本機原名沿用方為未變更; 名稱被拒者name為空字串, 於下方處理
                let fpPrev = getFpLocal(fdDwStorage, name)
                let fpTemp = getFpLocal(fdDwStorageTemp, name)
                if (fpPrev === null || fpTemp === null) {
                    return
                }
                if (readIsFile(fpPrev)) {
                    keepPrev(name, fpPrev, fpTemp, `can not keep the previous file in fdDwStorageTemp`)
                    srLogInfo({ event: 'keep-previous-file', name, msg: 'done' })
                }
            })
            //名稱被拒者, 僅沿用fdDwStorage第1層內指向同一本機檔之前次檔案(判定見chkServerName.namesKeep); 組路徑所用之名稱取自本機列舉, 伺服器回報之名稱只用於比對, 紀錄不含名稱
            let vfpsPrev = filter(fsTreeFolder(fdDwStorage, { levelLimit: 1 }), (v) => {
                return !v.isFolder
            })
            let namesKeep = new Set(chkServerName.namesKeep(map(vfpsPrev, 'name'), rDw.namesRejected))
            each(vfpsPrev, (v) => {
                let fpTemp = getFpLocal(fdDwStorageTemp, v.name)
                if (!namesKeep.has(v.name) || fpTemp === null) {
                    return
                }
                keepPrev(v.name, v.path, fpTemp, `can not keep the previous file in fdDwStorageTemp`)
            })
            if (namesKeep.size > 0) {
                srLogInfo({ event: 'keep-previous-file', num: namesKeep.size, msg: 'done' })
            }
            vfps = filter(fsTreeFolder(fdDwStorageTemp, { levelLimit: 1 }), (v) => {
                return !v.isFolder //僅使用檔案
            })
        }

        //check, 無檔案須報錯, 底層會中止與計算hash與計算檔案hash差異
        if (size(vfps) === 0) {
            throw new Error(`no files`)
        }

        //增量模式, 新下載檔改用fdDwStorage內指向同一本機檔之既有檔名
        if (useExpandOnOldFiles) {
            vfps = useLocalNames(vfps)
        }

        //ltdtHashNewTemp, 計算新增檔案hash值
        let ltdtHashNewTemp = await getFilesHash(vfps)

        //ltdtHashNew
        let ltdtHashNew = []
        if (useExpandOnOldFiles) {

            //ltdtHashOld, 數據來源為fdDwStorage, 為舊hash清單
            let ltdtHashOld = await treeFolderAndGetFilesHash(fdDwStorage)

            //最新合併後檔案hash值清單
            ltdtHashNew = mergeLtdt(ltdtHashNewTemp, ltdtHashOld)

        }
        else {

            //留在fdDwStorage原處之前次檔案, 以其現有內容計算hash併入清單, 否則會被視為已刪除
            let ltdtHashStay = await getFilesHash(map([...namesStay], (name) => {
                return { name, path: getFpLocal(fdDwStorage, name) }
            }))

            //當前下載檔案(與留在原處者)為全部檔案, 各檔案計算hash值皆須為新hash
            ltdtHashNew = [...ltdtHashNewTemp, ...ltdtHashStay]

        }
        // console.log('ltdtHashNew', ltdtHashNew)

        //清空fdDwAttime, 清空失敗(舊hash檔仍在, 全部成功時會隨fdDwAttime完全同步進fdDwCurrent)取消本輪
        chkFsResult(fsCleanFolder(fdDwAttime), `can not clean the folder fdDwAttime`)

        //儲存新hash檔案至fdDwAttime
        each(ltdtHashNew, (v) => {

            //fp
            let fp = getFpItem(fdDwAttime, v.id, extIndex) //v.id雖為檔名但視為id使用, fdDwAttime與fdDwCurrent內檔案皆為對應hash檔案

            //check, 不能作為單一檔名之id不寫檔: 有變更者由逐項函數列failed, 無變更者(fdDwStorage內既有而現已不能新建之名稱)不影響本輪
            if (fp === null) {
                return
            }

            //check, 索引檔名過長者寫不出來故不寫, 不得取消本輪: 伺服器之此類檔已於下載階段列失敗, 至此者為fdDwStorage內既有之檔(沿用前次或增量模式之累積)
            if (!chkServerName.isNameFit(`${v.id}${extIndex}`)) {
                return
            }

            //fsWriteText, 寫檔失敗取消本輪
            chkFsResult(fsWriteText(fp, JSON.stringify(v)), `can not write a hash file to fdDwAttime`)

        })

        //vfpsDw, 為下載所得新增檔案清單, 檔案放置於fdDwStorageTemp內
        vfpsDw = vfps

        return ltdtHashNew
    }
    if (!isfun(funDownload)) {
        funDownload = funDownloadDef
    }

    //funGetCurrentDef
    let funGetCurrentDef = async() => {

        //ltdtHashOld, 數據來源為fdDwStorage, 為舊hash清單
        let ltdtHashOld = await treeFolderAndGetFilesHash(fdDwStorage)

        return ltdtHashOld
    }
    if (!isfun(funGetCurrent)) {
        funGetCurrent = funGetCurrentDef
    }

    //isResultFolder, 判斷預設funRemove之刪除目標: 實體資料夾回傳true, 沒有任何項目(含名稱超過檔案系統上限而不可能存在者)回傳false,
    //有其他項目(檔案、符號連結、目錄連結(含目標已不存在者與掛載點型)、具名管道等)或讀不到狀態時拋固定訊息(後者有系統錯誤碼者設於code)
    //以readKind一次取得種類(不跟隨連結; 不用wsemi之fsExists與fsIsFolder: 二者讀不到狀態時亦回false, 分不出不存在與讀不到)
    let isResultFolder = (fp) => {
        let kind = chkFsResult(readKind(fp), `can not check the result folder`)
        if (kind === 'none') {
            return false
        }
        if (kind !== 'folder') {
            throw new Error(`invalid fd: must be a folder or not exist`) //同wsemi資料夾函數之訊息
        }
        return true
    }

    //funRemoveDef
    let funRemoveDef = async(v) => {

        let fd = getFpItemPrev(fdResult, v.id)
        if (fd === null) {
            throw new Error(msgKey)
        }
        if (isResultFolder(fd)) {

            chkFsResult(fsDeleteFolder(fd), `can not delete the result folder`)

        }

    }
    if (!isfun(funRemove)) {
        funRemove = funRemoveDef
    }

    //setWritable, 唯讀之既有檔設為可寫(Windows不能以改名取代唯讀檔), 只改屬性不改內容
    let setWritable = (fp) => {
        try {
            let st = fs.lstatSync(fp)
            if (st.isFile() && (st.mode & 0o200) === 0) {
                fs.chmodSync(fp, st.mode | 0o200)
            }
        }
        catch (err) {
            //目標不存在或改不了屬性時維持原狀, 由其後之改名決定成敗
        }
    }

    //renameReplace, 以改名取代目標檔; 來源或目標暫時被占用(Windows之防毒、同步軟體或讀取中)或目標唯讀時重試3次(間隔50、100、150ms, 同wsemi之fsWriteTextAtomic), 仍失敗以固定訊息拋出(原生錯誤帶路徑), 不退回直接覆寫
    let renameReplace = async(fpSrc, fpTar) => {
        for (let n = 0; n <= 3; n++) {
            try {
                fs.renameSync(fpSrc, fpTar)
                return
            }
            catch (err) {
                if (n === 3 || !['EPERM', 'EBUSY', 'EACCES'].includes(err.code)) {
                    chkFsResult({ error: err }, `can not replace the result file`) //必拋錯
                }
            }
            setWritable(fpTar)
            await delay(50 * (n + 1))
        }
    }

    //removeOthers, 移除資料夾fd內除檔案name以外之項目(連結只移除本身不跟隨);
    //列舉名稱不同而為同一檔者(不分大小寫之檔案系統上列舉名稱與name大小寫不同、短檔名別名)不移除: 以檔案系統之識別(dev、ino)認定, 檔案系統不提供ino者改以不分大小寫之名稱認定
    let removeOthers = (fd, name) => {
        try {
            let stKeep = fs.lstatSync(joinIn(fd, name), { bigint: true })
            for (let entry of fs.readdirSync(fd)) {
                if (entry === name) {
                    continue
                }
                let fp = joinIn(fd, entry)
                let st = fs.lstatSync(fp, { bigint: true })
                let isSame = stKeep.ino ? (st.ino === stKeep.ino && st.dev === stKeep.dev) : foldFileName(entry) === foldFileName(name)
                if (isSame) {
                    continue
                }
                if (fsIsFolder(fp)) { //實體資料夾才遞迴移除
                    fs.rmSync(fp, { recursive: true, force: true })
                }
                else if (st.isDirectory()) { //lstat回報為資料夾而fsIsFolder判否者(Windows之掛載點型目錄連結): 只移除該項目本身, 不進入指向處
                    fs.rmdirSync(fp)
                }
                else {
                    fs.unlinkSync(fp)
                }
            }
        }
        catch (err) {
            chkFsResult({ error: err }, `can not remove other items in the result folder`) //必拋固定訊息, 原生錯誤帶路徑
        }
    }

    //writeResult, funAdd與funModify之預設處理: 新結果先複製為結果夾內之暫存檔, 再改名取代同名舊檔, 成功後才移除結果夾內其他項目;
    //寫入(含中途)失敗時既有結果不變(暫存檔清除); 移除其他項目失敗時新結果已寫入而該項仍失敗, 下輪重做
    let writeResult = async(v) => {

        let id = String(v.id)
        let fd = getFpItem(fdResult, id)
        let fpStorage = getFpItem(fdDwStorageTemp, id) //fdDwStorageTemp為新下載檔案, 使用v.id為實際檔案名稱
        if (fd === null || fpStorage === null) {
            throw new Error(msgKey)
        }
        if (!fsIsFolder(fd)) { //結果夾為連結(junction、符號連結、掛載點型)時建立失敗, 該項失敗
            chkFsResult(fsCreateFolder(fd), `can not create the result folder`)
        }

        //暫存檔名不取自id(id接近檔名長度上限時加尾碼會超過上限)
        let fpTemp = joinIn(fd, `_result-${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.tmp`)
        try {
            chkFsResult(fsCopyFile(fpStorage, fpTemp), `can not copy the downloaded file to the result folder`)
            await renameReplace(fpTemp, joinIn(fd, id))
        }
        catch (err) {
            fsDeleteFile(fpTemp) //清除暫存檔, 清除失敗不取代原錯誤(下輪寫入成功時一併移除)
            throw err
        }

        removeOthers(fd, id)

    }

    //funAddDef
    let funAddDef = async(v) => {
        await writeResult(v)
    }
    if (!isfun(funAdd)) {
        funAdd = funAddDef
    }

    //funModifyDef
    let funModifyDef = async(v) => {
        await writeResult(v)
    }
    if (!isfun(funModify)) {
        funModify = funModifyDef
    }

    //kpHashNew, kpHashCur, 本輪下載所得與funGetCurrent所得之檔案hash, 以id為鍵, 供結束前判斷哪些檔案為新增或變更
    let kpHashNew = new Map()
    let kpHashCur = new Map()
    let funDownloadOri = funDownload
    funDownload = async() => {
        let r = await funDownloadOri()
        kpHashNew = cvLtdtToKp(r)
        return r
    }
    let funGetCurrentOri = funGetCurrent
    funGetCurrent = async() => {
        let r = await funGetCurrentOri()
        kpHashCur = cvLtdtToKp(r)
        return r
    }

    //funBeforeEndNec, 依排程器交來之本輪結果res搬移fdDwStorageTemp內檔案至fdDwStorage
    let funBeforeEndNec = async(res) => {

        try {
            srLogInfo({ event: 'move-files-to-storage', msg: 'start...' })

            //check, 無檔案須報錯, 底層會中止與計算hash與計算檔案hash差異
            if (size(vfpsDw) === 0) {
                throw new Error(`no files`)
            }

            //check, 本輪取消(msgCancel有值, 例如取得既有數據或比對錯誤、'no difference')時不搬移, fdDwStorage維持前次內容(同w-dwdata-builder之fdDwCurrent)
            if (get(res, 'msgCancel') !== '') {
                let rCleanCancel = fsCleanFolder(fdDwStorageTemp)
                srLogInfo({ event: 'move-files-to-storage', msg: 'round canceled, files are not moved' })
                chkFsResult(rCleanCancel, `can not clean the folder fdDwStorageTemp`)
                return
            }

            //toIds, 主鍵值轉為id集合, 一律轉字串(同cvLtdtToKp之鍵): 排程器交來之結果保留主鍵值原型別(如自給funGetCurrent所給之有限數字)
            let toIds = (vs) => {
                return new Set(map(vs, (v) => String(v)))
            }

            //idsAddOk, idsRemoveOk, 本輪結果列為處理成功之新增/變更與刪除之檔案id, 未列於success者一律視為未處理成功(含函數成功而其後排程器任務狀態更新失敗者)
            let idsAddOk = toIds([...res.success.add, ...res.success.modify])
            let idsRemoveOk = toIds(res.success.remove)

            //idsAddFail, 本輪結果列為處理失敗之新增/變更檔案id, 自給funGetCurrent之項帶hash以外之欄位時, 排程器亦將hash相同者判為變更, 故不能僅以hash判斷
            let idsAddFail = toIds(res.failed.filter((v) => v.mode !== 'remove').map((v) => v.id))

            //idsPending, 新增或變更(與比對基準之hash不同, 或列於failed)而未處理成功之檔案id,
            //不得搬入fdDwStorage, 否則下輪比對為無差異而永遠不再處理
            let idsPending = new Set()
            for (let [id, hash] of kpHashNew) {
                let isChanged = !kpHashCur.has(id) || kpHashCur.get(id) !== hash || idsAddFail.has(id)
                if (isChanged && !idsAddOk.has(id)) {
                    idsPending.add(id)
                }
            }

            //idsPendingRemove, 全量模式下比對基準有而本輪下載無(將被鏡像刪除)且刪除任務未處理成功之檔案id, 須保留於fdDwStorage使下輪再處理刪除
            let idsPendingRemove = new Set()
            if (!useExpandOnOldFiles) {
                for (let id of kpHashCur.keys()) {
                    if (!kpHashNew.has(id) && !idsRemoveOk.has(id)) {
                        idsPendingRemove.add(id)
                    }
                }
            }
            if (size(idsPending) > 0 || size(idsPendingRemove) > 0) {
                srLogInfo({ event: 'move-files-to-storage', num: size(idsPending), numRemove: size(idsPendingRemove), msg: 'unprocessed files are not moved' })
            }

            //useExpandOnOldFiles
            if (useExpandOnOldFiles) {
                //增量模式, 僅將新下載檔案儲存至fdDwStorage

                //複製fdDwStorageTemp內新下載檔案至合併儲存資料夾fdDwStorage, 未處理成功者不複製
                each(vfpsDw, (v) => {

                    //check
                    if (idsPending.has(v.name)) {
                        return
                    }

                    //fsCopyFile
                    let fpSrc = v.path
                    let fpTar = getFpLocal(fdDwStorage, v.name)
                    if (fpTar === null) {
                        return
                    }
                    chkFsResult(fsCopyFile(fpSrc, fpTar), `can not copy a downloaded file to fdDwStorage`)

                })

            }
            else {
                //全量模式, 將新下載檔案視為全部檔案並儲存至fdDwStorage

                //未處理成功之新增/變更檔, 於fdDwStorageTemp內還原為fdDwStorage內之前次檔案(無前次檔案者移除), 使其後之鏡像同步不變更之;
                //比對基準沒有該id(新增)而本機僅有大小寫不同之檔者(Windows不分大小寫), 該檔屬另一id, 不當作前次檔案, 否則下輪比對為無差異而永遠不再處理;
                //還原與其後之補回遇讀不到狀態之檔皆拋錯(readIsFile), 不執行鏡像同步: 當成無前次檔案即由鏡像同步刪除之
                each([...idsPending], (id) => {
                    let fpPrev = getFpLocal(fdDwStorage, id)
                    let fpTemp = getFpLocal(fdDwStorageTemp, id)
                    if (fpPrev === null || fpTemp === null) {
                        return
                    }
                    if (readIsFile(fpPrev) && (kpHashCur.has(id) || getNameLocal(id) === id)) {
                        keepPrev(id, fpPrev, fpTemp, `can not restore a file in fdDwStorageTemp`)
                        return
                    }
                    chkFsResult(fsDeleteFile(fpTemp), `can not restore a file in fdDwStorageTemp`) //未確實移除者會隨鏡像同步進fdDwStorage, 下輪比對為無差異而永遠不再處理
                })

                //未處理成功之刪除檔, 自fdDwStorage補回fdDwStorageTemp, 使其後之鏡像同步不刪除之
                each([...idsPendingRemove], (id) => {
                    let fpPrev = getFpLocal(fdDwStorage, id)
                    let fpTemp = getFpLocal(fdDwStorageTemp, id)
                    if (fpPrev === null || fpTemp === null) { //id可能來自自給funGetCurrent, 不能作為單一檔名者不操作任何檔
                        return
                    }
                    if (readIsFile(fpPrev)) {
                        //fdDwStorageTemp內僅大小寫不同之新檔與本檔為同一本機檔(Windows), 先移除使補回之檔保有原名; 該新檔本輪不搬入, 下輪刪除與新增一併再處理
                        if (readIsFile(fpTemp)) {
                            chkFsResult(fsDeleteFile(fpTemp), `can not restore a file in fdDwStorageTemp`)
                        }
                        keepPrev(id, fpPrev, fpTemp, `can not restore a file in fdDwStorageTemp`)
                    }
                })

                //mirrorToStorage, 將fdDwStorageTemp完全同步至fdDwStorage(留在原處者除外)
                await mirrorToStorage()

            }

            //清空fdDwStorageTemp, 清空失敗僅紀錄(檔案已搬入, 下輪下載前會再清空且檢查)
            chkFsResult(fsCleanFolder(fdDwStorageTemp), `can not clean the folder fdDwStorageTemp`)

            srLogInfo({ event: 'move-files-to-storage', msg: 'done' })
        }
        catch (err) {
            let code = get(err, 'code') //chkFsResult之固定訊息不含系統錯誤碼, 碼在code
            srLogError({ event: 'move-files-to-storage', msg: maskDiagText(getErrorMessage(err), secrets), ...(isestr(code) ? { code } : {}) })
        }

    }

    let funBeforeEnd = async(res) => {

        await funBeforeEndNec(res)

        if (isfun(funBeforeEndCall)) {
            await funBeforeEndCall(res) //res為w-dwdata-builder交來之本輪結果{ success, failed, msgCancel, compare }, 原樣轉傳; 回傳Promise或thenable者等待其完成
        }

    }

    let optBdr = {
        fdTagRemove,
        fdDwAttime,
        fdDwCurrent,
        fdTaskCpActualSrc,
        fdTaskCpSrc,
        srLog,
        useShowLog,
        funDownload,
        funGetCurrent,
        funRemove,
        funAdd,
        funModify,
        funAfterStart,
        funBeforeEnd,
        timeToleranceRemove,
    }
    let ev = await WDwdataBuilder(optBdr)

    //本輪結束即釋放, 先於使用端之監聽函數登記, 故其內可再起下一輪
    ev.on('end', () => {
        releaseTemp()
    })

    return ev
}


export default WDwdataFtp
