import path from 'path'
import fsRealPath from 'wsemi/src/fsRealPath.mjs'


//toRealUp, 絕對路徑fp自起首至最後一個'..'為止之部分換成實際位置, 其後各段照寫法接上(最末段為連結者不跟進, 仍指該連結本身), 供交給先依字面消去'..'之函數(w-ftp對本機路徑與下載暫存區以path.resolve定案, R-WT-07):
//Windows以外之系統由左而右解析, '..'之前為目錄連結者由連結所指處往上, 先依字面消去會指到他處; 尚不存在之段依字面退回(建立資料夾時會一併補建該段)
//Windows(系統本即以字面消去'..')、不含'..'者與取不到實際位置者(由資料夾之檢查回報)原樣交回
//p為路徑模組, realPath為取實際位置之函數, 皆只供測試指定
let toRealUp = (fp, p = path, realPath = fsRealPath) => {
    let segs = fp.split('/')
    let n = segs.lastIndexOf('..') + 1
    if (p.sep === '\\' || n === 0) {
        return fp
    }
    let real = realPath(segs.slice(0, n).join('/'))
    return real === null ? fp : p.join(real, ...segs.slice(n))
}


export default toRealUp
