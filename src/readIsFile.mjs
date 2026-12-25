import get from 'lodash-es/get.js'
import fsGetEntryKind from 'wsemi/src/fsGetEntryKind.mjs'
import chkFsResult from 'wsemi/src/chkFsResult.mjs'


//msgState, 路徑之狀態讀不到時之固定訊息(不帶路徑; 系統錯誤碼設於拋出錯誤之code)
let msgState = `can not read the state of a file`


//readKind, 路徑fp目前之種類(不跟進連結), 回傳{ success: 種類 }或{ error }, 種類為'none'(不存在)、'file'、'folder'、'link'、'other'; 讀不到狀態(無權限、被占用等)為{ error }, 不歸入任何種類;
//例外: 名稱或路徑超過檔案系統上限(ENAMETOOLONG)為'none': 這樣的檔不可能存在於本機, 重試亦不會改變; 名稱來自伺服器清單, 當成讀不到會使一個名稱擋住每一輪之其餘檔案
let readKind = (fp) => {
    let r = fsGetEntryKind(fp)
    if (get(r, 'error.code') === 'ENAMETOOLONG') {
        return { success: 'none' }
    }
    return r
}


//readIsFile, 路徑fp是否為檔案(一般檔案本身, 不跟進連結), 為「以有無檔案決定刪除、覆寫、改名或沿用前次檔案」之單一擁有者(規則R-FSE-06):
//不存在(含名稱超過檔案系統上限)與檔案以外之種類(資料夾、連結、其他特殊項目)回false; 讀不到狀態(無權限、被占用等)者拋固定訊息, 不得當成不存在
//不用wsemi之fsIsFile: 其對任何取狀態之錯誤皆回false, 分不出不存在與讀不到, 既有檔會因一次讀不到而被當成沒有, 其後即被刪除或覆寫
let readIsFile = (fp) => {
    return chkFsResult(readKind(fp), msgState) === 'file'
}


export { readKind }
export default readIsFile
