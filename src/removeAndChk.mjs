import fs from 'fs'
import get from 'lodash-es/get.js'
import isestr from 'wsemi/src/isestr.mjs'
import fsDeleteFile from 'wsemi/src/fsDeleteFile.mjs'
import fsDeleteFolder from 'wsemi/src/fsDeleteFolder.mjs'
import fsCleanFolder from 'wsemi/src/fsCleanFolder.mjs'
import getDiagBriefErr from 'wsemi/src/getDiagBriefErr.mjs'
import { readKind } from './readIsFile.mjs'


//kpRemove, 各方式所用之wsemi函數: 刪除檔案、刪除資料夾、清空資料夾內全部項目(資料夾不存在時建立)
let kpRemove = {
    file: fsDeleteFile,
    folder: fsDeleteFolder,
    items: fsCleanFolder,
}


//removeAndChk, 刪除(或清空)並確認結果之單一擁有者(規則R-FSE-06): how為'file'、'folder'、'items'(清空資料夾fp), 回傳結果物件{ success }或{ error }, 呼叫端以chkFsResult配該站點之固定訊息檢查;
//wsemi之刪除類函數於讀不到標的狀態時可能當成不存在而回報成功(1.9.127), 該項目仍在而呼叫端以為已刪除, 故不只看回傳: 刪除者其後須確認為不存在, 清空者須列舉為空;
//確認不成(讀不到狀態、列舉失敗)或仍有項目者皆為{ error }, 前者帶系統錯誤碼; 不重試, 由下一輪再處理
let removeAndChk = (how, fp) => {

    //remove
    let r = kpRemove[how](fp)
    if (r.error) {
        //wsemi於讀不到標的狀態時可能只回不帶錯誤碼之字串(1.9.127), 補取一次狀態使錯誤帶碼
        let rk = isestr(get(r, 'error.code')) ? r : readKind(fp)
        return rk.error ? rk : r
    }

    //清空者, 列舉確認已無項目; 原生錯誤帶路徑, 改為固定詞彙加錯誤碼
    if (how === 'items') {
        try {
            return fs.readdirSync(fp).length === 0 ? r : { error: 'items still exist in the folder' }
        }
        catch (err) {
            return { error: getDiagBriefErr(err, { format: 'error' }) }
        }
    }

    //刪除者, 確認已不存在
    let rk = readKind(fp)
    if (rk.error) {
        return rk
    }
    return rk.success === 'none' ? r : { error: 'the item still exists' }
}


export default removeAndChk
