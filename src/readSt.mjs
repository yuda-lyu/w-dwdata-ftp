import getErrorMessage from 'wsemi/src/getErrorMessage.mjs'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import isstr from 'wsemi/src/isstr.mjs'
import WFtp from 'w-ftp/src/WFtp.mjs'
import readDownloadTemp from './readDownloadTemp.mjs'


//readSt, 連線設定st之快照與檢測之單一擁有者(規則R-DL-14), 供downloadFilesCore與WDwdataFtp入口(建立資料夾前)使用:
//於呼叫當下將st之自有可列舉鍵各讀一次成快照, 其後(含重新連線)只用快照; 全部檢測不連線、不建夾, 呼叫端須先檢測通過才清空或建立資料夾
//st須為一般物件(dspec輸入參數之檢測機制O1、V4), fdDownloadTemp之檢測交readDownloadTemp, fdIni於本模組檢測, 其餘各鍵(transportation、hostname、username、password、hostFingerprint)由w-ftp檢測:
//WFtp於建構時即全部檢測而尚未連線, 故建構一次而不使用, 不另寫一份判準; 其訊息以opt稱該參數, 改稱st(V19: 訊息之名稱為本套件之參數名)
//回傳{ msg, st }: msg為''代表有效, st為快照(fdDownloadTemp已代入預設); 否則msg為固定訊息(不含輸入值), st為null
let readSt = (st) => {

    //rd, st為巢狀設定物件, 訊息以st稱之
    let rd = getOptReader('w-dwdata-ftp', st, { name: 'st', nested: true })
    if (rd.opt !== 'object') {
        return { msg: `invalid st: must be a readable object`, st: null }
    }
    let stRead = rd.rest() //讀取拋錯之鍵為取用時才拋固定訊息之存取器

    //fdDownloadTemp
    let rTemp = readDownloadTemp(stRead)
    if (rTemp.msg !== '') {
        return { msg: rTemp.msg, st: null }
    }

    try {
        let stSnap = { ...stRead, fdDownloadTemp: rTemp.fd } //展開即取用各鍵, 有讀取拋錯者於此拋錯
        WFtp(stSnap)

        //fdIni, WFtp不認識此鍵(其為本套件交ls之資料夾), 於此檢測: 未給(undefined、null)與字串(含空字串)有效, 皆由downloadFilesCore代為目前資料夾或原樣使用
        let { fdIni } = stSnap
        if (fdIni !== undefined && fdIni !== null && !isstr(fdIni)) {
            return { msg: `invalid st.fdIni: must be a string`, st: null }
        }

        return { msg: '', st: stSnap }
    }
    catch (err) {
        return { msg: getErrorMessage(err).replace(/\bopt(?=[.:])/g, 'st'), st: null }
    }
}


export default readSt
