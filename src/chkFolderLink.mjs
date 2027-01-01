import path from 'path'
import fsGetEntryKind from 'wsemi/src/fsGetEntryKind.mjs'
import fsRealPath from 'wsemi/src/fsRealPath.mjs'
import chkFsResult from 'wsemi/src/chkFsResult.mjs'


//getSelfPath, 絕對路徑fd所指之項目本身之路徑: 去除結尾之分隔字元與'.'段, 使所判定者為該項目而非連結所指之資料夾(Windows以外之lstat於連結加結尾分隔字元時跟進連結); 只剩根者維持根
//Windows以path.resolve(系統本即以字面消去..)
//其他平台之上層含..者取上層之實際位置(realPath): 其前為目錄連結者由連結之目標往上, 其前尚不存在者以字面退回(建立資料夾時會一併補建該段); 取不到實際位置者維持原字串, 由取種類者回報
let getSelfPath = (fd, p, realPath = fsRealPath) => {
    if (p.sep === '\\') {
        return p.resolve(fd)
    }
    let segs = fd.split('/')
    while (segs.length > 1 && ['', '.'].includes(segs[segs.length - 1])) {
        segs.pop()
    }
    let up = segs.slice(0, -1)
    let real = up.includes('..') ? realPath(up.join('/')) : null
    if (real !== null) {
        return p.join(real, segs[segs.length - 1])
    }
    return segs.join('/') || '/'
}


//chkFolderLink, 工作資料夾fd(須為絕對路徑, 見toAbsPath)本身為連結(符號連結、junction, 含掛載點型)者拋固定訊息, 種類判不出者亦拋固定訊息(系統錯誤碼設於code); 上層為連結者照收, 不存在者照收(R-WT-06; 作法同w-dwdata-builder)
//name為訊息所稱之鍵名; p為路徑模組, 只供測試指定平台
let chkFolderLink = (fd, name, p = path) => {
    if (chkFsResult(fsGetEntryKind(getSelfPath(fd, p)), `invalid ${name}: can not be created or used as a folder`) === 'link') {
        throw new Error(`invalid ${name}: must not be a symbolic link or junction`)
    }
}


export { getSelfPath }
export default chkFolderLink
