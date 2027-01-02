//本模組為外來名稱(伺服器回報之檔名, 以及作為本機路徑一段之主鍵值)用於本機路徑前之檢查(單一擁有者, 規則R-SN-01～R-SN-03、R-SN-05、R-PK-01);
//單一名稱、落點之判定與不分大小寫之比對鍵用wsemi之isFileName、isPathInside與foldFileName, 本模組只持有本套件之組合與比對規則:
//  要新建之名稱(伺服器檔名、主鍵值; 主鍵值先字串化)以isNewName判定, 各平台同一規則(dspec輸入參數之檢測機制S4: 不隨執行環境改變): 非空字串、非'.'與'..'、不含'/'、反斜線與NUL、
//  冒號、< > " | ? *、控制字元、尾端之點與空白、保留裝置名(含加副檔名者); Windows上僅大小寫不同之兩檔由splitNames拒之;
//  既有之項目依平台判定(舊版寫入之此類檔須能認出與刪除): 儲存與暫存資料夾內之檔用isLocalName、namesKeep、isCreatable(能否以該名稱再寫一份), 待刪除之結果夾用getFpItemPrev;
//  組出之本機路徑另以isPathInside核對須嚴格位於目標資料夾內; 拒絕訊息為固定詞彙, 不回顯名稱
//反斜線於非Windows亦拒(isFileName之基本規則): 下載後處理名稱之各層不保證把它當一般字元
import path from 'path'
import isstr from 'wsemi/src/isstr.mjs'
import isFileName from 'wsemi/src/isFileName.mjs'
import isPathInside from 'wsemi/src/isPathInside.mjs'
import foldFileName from 'wsemi/src/foldFileName.mjs'


//msgName, 名稱無法原樣存為目標資料夾內之單一檔案時之固定訊息
let msgName = `invalid name from the server: must be a file name that can be saved inside fdDwStorageTemp`


//msgCase, 本機不分大小寫而兩個遠端檔案落在同一本機路徑時之固定訊息
let msgCase = `invalid names from the server: must not differ only in letter case`


//isStrictInside, fp是否嚴格位於fdBase之內(不含fdBase本身): 判定交wsemi之isPathInside(只比路徑文字, 依實際位置之判定見chkFolderPlace); 其對含NUL字元之路徑一律回false,
//而本函數只回答路徑字串之包含關係, 故NUL先以U+FFFD代之(本套件之呼叫端於此之前已拒絕含NUL之名稱與資料夾)
let isStrictInside = (fdBase, fp, pm = path) => {
    let sub = (s) => s.split('\u{0000}').join('\u{FFFD}')
    return isPathInside(sub(fdBase), sub(fp), { path: pm })
}


//msgIndex, 名稱本身可存但加上索引檔副檔名後過長時之固定訊息(僅WDwdataFtp用, 規則R-SN-06)
let msgIndex = `invalid name from the server: must be short enough to add the extension of its hash file`


//isNameFit, 名稱是否在檔案系統單一名稱之長度上限內: Windows為255個UTF-16字碼單位, 其他平台為255位元組(UTF-8);
//以長度判定而不以試寫之錯誤碼判定: Windows對過長之單一名稱回報ENOENT, 與資料夾不存在者分不出
let isNameFit = (name, platform = process.platform) => {
    let n = platform === 'win32' ? name.length : Buffer.byteLength(name, 'utf8')
    return n <= 255
}


//isNewName, 名稱能否用於新建檔案或資料夾: 平台固定為win32並採嚴格模式, 故各平台同一規則
let isNewName = (name) => {
    return isFileName(name, { platform: 'win32', win32Strict: true })
}


//joinIn, 組資料夾fd(絕對路徑)內單一名稱name之路徑, 本套件組此類路徑之單一寫法(R-SN-03): Windows以外之fd含'..'者以其原寫法接上名稱, 不以path.resolve、path.join組:
//'..'之前為目錄連結者, 系統由連結所指處往上, 先依字面消去會指到另一個資料夾; 其餘以path.resolve
let joinIn = (fd, name, pm = path) => {
    if (pm.sep === '/' && fd.split('/').includes('..')) {
        return `${fd}/${name}`
    }
    return pm.resolve(fd, name)
}


//splitNames, 分類伺服器回報之檔名, 供下載前判定: items為可下載者{ name, fp }(fp為核對通過之本機絕對路徑, 下載與清除殘檔即使用此值),
//  invalid為無法原樣存於fd內之名稱, clash為Windows上僅大小寫不同而落在同一本機檔之各名稱(全部不下載, 完全相同之重複列舉不算); 各陣列保留原順序
let splitNames = (fd, names, platform = process.platform, pm = path) => {

    //items, invalid
    let items = []
    let invalid = []
    for (let name of names) {
        if (!isstr(name) || !isNewName(name)) { //伺服器名稱須為字串(isFileName另收數字)
            invalid.push(name)
            continue
        }
        let fp = getFpInside(fd, name, pm)
        if (fp === null) { //落點須在fd之內(名稱檢查之外再核對組出之路徑)
            invalid.push(name)
            continue
        }
        items.push({ name, fp })
    }

    //clash, 本機不分大小寫(win32)時, 同一比對鍵(foldFileName, 各名稱已為字串)有兩個以上不同名稱者
    let clash = []
    if (platform === 'win32') {
        let first = new Map()
        let bad = new Set()
        for (let v of items) {
            let k = foldFileName(v.name)
            if (!first.has(k)) {
                first.set(k, v.name)
            }
            else if (first.get(k) !== v.name) {
                bad.add(k)
            }
        }
        clash = items.filter((v) => bad.has(foldFileName(v.name))).map((v) => v.name)
        items = items.filter((v) => !bad.has(foldFileName(v.name)))
    }

    return { items, invalid, clash }
}


//namesKeep, 供沿用前次檔案: 自本機列舉之檔名namesLocal取出與任一被拒名稱namesRejected指向同一本機檔者(Windows不分大小寫, 其他平台須完全相同);
//  回傳值皆取自namesLocal; 不能作為單一檔名之本機檔名(含反斜線者)不取
let namesKeep = (namesLocal, namesRejected, platform = process.platform) => {
    let key = (s) => (platform === 'win32' ? foldFileName(s) : s)
    let kp = new Set(namesRejected.filter((s) => typeof s === 'string').map(key))
    return namesLocal.filter((s) => isFileName(s, { platform }) && kp.has(key(s)))
}


//isCreatable, 名稱能否於本機新建(規則R-PK-01): Windows之尾端點或空白與保留裝置名不能(wsemi 1.9.128起其寫檔與建夾函數拒收), 其他平台不限;
//  用於儲存與暫存資料夾內之既有檔: 為false者可讀取與刪除, 不能複製進另一資料夾
let isCreatable = (name, platform = process.platform) => {
    return platform !== 'win32' || isFileName(name, { platform, win32Strict: true })
}


//isLocalName, 儲存與暫存資料夾內之檔能否照該名稱操作(沿用、搬移、還原, 規則R-PK-01): Windows以isFileName判定(不設win32Strict, 尾端點或空白與保留裝置名之既有檔亦收);
//其他平台之反斜線為合法檔名字元(既有舊檔可能含之), 僅不得為空、'.'、'..'或含'/'、NUL; isFileName於各平台皆拒反斜線, 無法表達此規則, 故此分支保留自有判定
let isLocalName = (name, platform = process.platform) => {
    if (platform === 'win32') {
        return isstr(name) && isFileName(name, { platform })
    }
    return isstr(name) && name !== '' && name !== '.' && name !== '..' && name.indexOf('/') < 0 && name.indexOf('\0') < 0
}


//getFpInside, 組資料夾fd內之路徑(joinIn), 嚴格位於fd內(isStrictInside)者回該路徑, 否則null
let getFpInside = (fd, fn, pm) => {
    let fp = joinIn(fd, fn, pm)
    return isStrictInside(fd, fp, pm) ? fp : null
}


//getFpItem, 以主鍵值組資料夾fd內之路徑, 供新建: 字串化後須通過isNewName(檢查對象為主鍵值本身, ext為其後所接之副檔名);
//回傳核對通過之絕對路徑, 否則null
let getFpItem = (fd, id, ext = '', pm = path) => {
    let name = String(id)
    return isNewName(name) ? getFpInside(fd, `${name}${ext}`, pm) : null
}


//getFpItemPrev, 以主鍵值組資料夾fd內既有項目之路徑, 供刪除: 判準依平台, 舊版於非Windows以現已不能新建之名稱(如'a:b')寫入者須能刪除, 否則該項每輪皆刪除失敗; Windows與getFpItem同
let getFpItemPrev = (fd, id, platform = process.platform, pm = path) => {
    let name = String(id)
    return isFileName(name, { platform, win32Strict: true }) ? getFpInside(fd, name, pm) : null
}


//getFpLocal, 以儲存或暫存資料夾內之檔名(含主鍵值)組路徑: 字串化後須通過isLocalName; 回傳核對通過之絕對路徑, 否則null
let getFpLocal = (fd, id, platform = process.platform, pm = path) => {
    let name = String(id)
    return isLocalName(name, platform) ? getFpInside(fd, name, pm) : null
}


let chkServerName = {
    msgName,
    msgCase,
    msgIndex,
    isNameFit,
    isStrictInside,
    joinIn,
    splitNames,
    namesKeep,
    isCreatable,
    isLocalName,
    getFpItem,
    getFpItemPrev,
    getFpLocal,
}


export default chkServerName
