import get from 'lodash-es/get.js'
import chkPath from 'wsemi/src/chkPath.mjs'
import fsGetAbsPath from 'wsemi/src/fsGetAbsPath.mjs'


//fdTempDefault, w-ftp之下載暫存區預設, 同w-ftp之預設
let fdTempDefault = './_wftpDownloadTemp'


//readDownloadTemp, 讀取st.fdDownloadTemp之單一擁有者(w-ftp寫入下載暫存檔之資料夾, 屬寫入目標, dspec輸入參數之檢測機制K3「寫入或刪除目標之路徑opt比照」):
//未給(undefined、null)用w-ftp之預設'./_wftpDownloadTemp', 給了而無效(非原始字串、空字串、純空白、路徑中有一段為純空白、含NUL、於Windows有一段不能建立、讀取拋錯)不改用預設, 回傳固定訊息(V19, 不含輸入值與原錯誤); 判定交wsemi之chkPath, 只讀一次
//回傳{ msg, fd }: msg為''代表有效, fd為檢測通過之路徑, 已轉為呼叫當下之絕對路徑(R-WT-05; 重新連線時另建WFtp, 其時工作目錄可能已改變; 呼叫端須以此值轉交w-ftp, 不得再讀st); 供downloadFilesCore(使用處)與WDwdataFtp入口(建立資料夾前之預檢)使用
let readDownloadTemp = (st) => {
    let v
    try {
        v = get(st, 'fdDownloadTemp')
    }
    catch (err) {
        return { msg: `invalid st.fdDownloadTemp: must be a non-empty string`, fd: '' }
    }
    if (v === undefined || v === null) {
        return { msg: '', fd: fsGetAbsPath(fdTempDefault) }
    }
    let msg = chkPath(v, 'st.fdDownloadTemp', { nonBlank: true, winName: true })
    return { msg, fd: msg === '' ? fsGetAbsPath(v) : '' }
}


export default readDownloadTemp
