import fs from 'fs'
import path from 'path'
import { execFileSync } from 'child_process'


//mountLink, Windows之掛載點型目錄連結(junction指向磁碟區GUID路徑者, lstat回報為資料夾而非連結)之測試夾具; 非系統管理員亦可建立


//mkMountLink, 於fpLink建立指向資料夾fdTar之掛載點型目錄連結; 本機做不出該型態(非Windows、查不到磁碟區GUID、lstat回報不同)時回false(呼叫端略過該案)
//指向處與連結須位於不同上層資料夾(同一上層內之指向wsemi不判為連結)
let mkMountLink = (fpLink, fdTar) => {
    if (process.platform !== 'win32') {
        return false
    }
    let abs = path.resolve(fdTar)
    let root = path.parse(abs).root
    let guid = ''
    try {
        guid = execFileSync('mountvol', [root, '/L'], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
    }
    catch (err) {
        return false
    }
    if (!guid.startsWith(`\\\\?\\Volume{`)) {
        return false
    }
    try {
        fs.symlinkSync(`${guid}${abs.slice(root.length)}`, path.resolve(fpLink), 'junction')
        let st = fs.lstatSync(fpLink)
        if (!st.isSymbolicLink() && st.isDirectory() && fs.realpathSync.native(fpLink) === fs.realpathSync.native(abs)) {
            return true
        }
        rmMountLink(fpLink)
    }
    catch (err) {
        rmMountLink(fpLink)
    }
    return false
}


//rmMountLink, 只移除連結本身(非遞迴之rmdir, 不進入指向處), 不存在者略過
let rmMountLink = (fpLink) => {
    try {
        let st = fs.lstatSync(fpLink)
        if (st.isSymbolicLink() || st.isDirectory()) {
            fs.rmdirSync(fpLink)
        }
    }
    catch (err) {
        if (err.code !== 'ENOENT') {
            throw err
        }
    }
}


export { mkMountLink, rmMountLink }
