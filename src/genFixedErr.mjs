import get from 'lodash-es/get.js'
import isestr from 'wsemi/src/isestr.mjs'
import genErr from 'wsemi/src/genErr.mjs'


//genFixedErr, 直接以fs操作而失敗時所拋之錯誤(規則R-FSE-02): 訊息只為固定訊息msg(原生錯誤之訊息帶路徑, 不外露), 原錯誤err之code為非空字串者(如'EPERM')設於code, 沒有者不設; 與chkFsResult對wsemi檔案函數之作法一致
let genFixedErr = (msg, err) => {
    let code = get(err, 'code')
    return isestr(code) ? genErr(code, msg) : new Error(msg)
}


export default genFixedErr
