import path from 'path'
import chkFolderPlace from './chkFolderPlace.mjs'


//holds, 本行程(同一份模組)內使用中之下載目標資料夾, 各元素為{ fd }(絕對路徑)
let holds = new Set()


//holdTemp, 佔用下載目標資料夾fd(fdDwStorageTemp)之單一擁有者(規則R-DL-15): 下載前會清空該夾, 故另一個使用中者與其相同或互相包含(依實際位置)時拋固定訊息, 不佔用;
//否則登記並回傳釋放函數(可重複呼叫). 判定與登記同步完成, 呼叫端須於清空之前呼叫, 並於不再讀寫該夾時釋放
let holdTemp = (fd) => {
    let msg = chkFolderPlace.chkInUse(fd, [...holds].map((v) => v.fd))
    if (msg !== '') {
        throw new Error(msg)
    }
    let hold = { fd: path.resolve(fd) } //轉絕對路徑, 其後工作目錄改變亦指向同一處
    holds.add(hold)
    return () => {
        holds.delete(hold)
    }
}


export default holdTemp
