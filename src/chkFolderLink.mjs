import fsGetEntryKind from 'wsemi/src/fsGetEntryKind.mjs'
import chkFsResult from 'wsemi/src/chkFsResult.mjs'


//chkFolderLink, 工作資料夾fd(須為絕對路徑, R-WT-05)本身為連結(符號連結、junction, 含掛載點型)者拋固定訊息, 種類判不出者亦拋固定訊息(系統錯誤碼設於code); 上層為連結者照收, 不存在者照收(R-WT-06; 作法同w-dwdata-builder)
//useSelfPath, 判定該寫法所指之項目本身: 以分隔字元或'.'段結尾者系統會跟進最末之連結, 上層含'..'者以其實際位置判定
//name為訊息所稱之鍵名
let chkFolderLink = (fd, name) => {
    if (chkFsResult(fsGetEntryKind(fd, { useSelfPath: true }), `invalid ${name}: can not be created or used as a folder`) === 'link') {
        throw new Error(`invalid ${name}: must not be a symbolic link or junction`)
    }
}


export default chkFolderLink
