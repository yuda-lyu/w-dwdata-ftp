//本模組為「依實際位置判定資料夾之間關係」之單一擁有者(規則R-WD-09、R-DL-07), 供WDwdataFtp(八個工作資料夾互不重疊、st.fdDownloadTemp之位置)、downloadFiles(st.fdDownloadTemp之位置)與holdTemp(進行中之下載目標資料夾互不重疊, R-DL-15)共用:
//實際位置交wsemi之fsIsPathOverlap與isPathInside({ real: true })(兩者同一判定口徑: 跟進junction與符號連結、8.3短名、\\?\前綴, 尚不存在者以最長之既存上層推算, Windows不分大小寫);
//判不出(懸空連結、無權限等)一律回固定訊息, 不得當成沒有重疊; wsemi所拋之訊息(invalid ps、invalid opt.real)不外流; 固定訊息不含路徑
import fs from 'fs'
import path from 'path'
import fsIsPathOverlap from 'wsemi/src/fsIsPathOverlap.mjs'
import isPathInside from 'wsemi/src/isPathInside.mjs'


//msgUnreadable, 路徑name之實際位置無從判定時之固定訊息
let msgUnreadable = (name) => `invalid ${name}: must be a path whose real location can be read`


//isReadable, fp之實際位置能否判定: 只給一個元素時fsIsPathOverlap仍取其實際位置, 取不到即拋錯
let isReadable = (fp) => {
    try {
        fsIsPathOverlap([fp])
        return true
    }
    catch (err) {
        return false
    }
}


//chkWorkingFolders, 各工作資料夾fds須互不相同且互不包含; 回傳''代表通過, 否則為固定訊息
let chkWorkingFolders = (fds) => {
    let isOverlap = false
    try {
        isOverlap = fsIsPathOverlap(fds)
    }
    catch (err) {
        return `invalid working folders: they must be paths whose real location can be read`
    }
    return isOverlap ? `invalid working folders: they must not be the same or contain one another` : ''
}


//chkDownloadTemp, w-ftp之下載暫存區fdTemp不得為fdDwStorageTemp或其內, 亦不得為fdsWork任一或其內(fdTemp包含工作資料夾者照收: w-ftp只寫入與移除自己命名格式之暫存檔);
//回傳''代表通過, 否則為固定訊息; 兩者之一之實際位置無從判定者回該路徑之固定訊息
let chkDownloadTemp = (fdTemp, fdDwStorageTemp, fdsWork = []) => {
    if (!isReadable(fdDwStorageTemp)) {
        return msgUnreadable('fdDwStorageTemp')
    }
    if (!isReadable(fdTemp)) {
        return msgUnreadable('st.fdDownloadTemp')
    }
    let isWithin = (fdBase) => isPathInside(fdBase, fdTemp, { includeSelf: true, real: true, fs, path })
    try {
        if (isWithin(fdDwStorageTemp)) {
            return `invalid st.fdDownloadTemp: must be outside of fdDwStorageTemp`
        }
        if (fdsWork.some(isWithin)) {
            return `invalid st.fdDownloadTemp: must be outside of the working folders`
        }
    }
    catch (err) {
        return msgUnreadable('st.fdDownloadTemp')
    }
    return ''
}


//chkInUse, 下載目標資料夾fd與進行中之各下載目標資料夾fds須互不相同且互不包含(fds彼此不比較); 回傳''代表通過, 否則為固定訊息; 判不出者視為重疊
let chkInUse = (fd, fds) => {
    let isOverlap = fds.some((v) => {
        try {
            return fsIsPathOverlap([fd, v])
        }
        catch (err) {
            return true
        }
    })
    return isOverlap ? `invalid fdDwStorageTemp: must not overlap the folder of a download in progress` : ''
}


let chkFolderPlace = {
    chkWorkingFolders,
    chkDownloadTemp,
    chkInUse,
}


export default chkFolderPlace
