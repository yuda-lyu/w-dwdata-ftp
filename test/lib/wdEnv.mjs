import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import { mock } from 'node:test'
import w from 'wsemi'
import WDwdataFtp from '../../src/WDwdataFtp.mjs'
import fakeSftpServer from './fakeSftpServer.mjs'
import fakeFtpServer from './fakeFtpServer.mjs'


//wdEnv, WDwdataFtp與downloadFiles測試共用之沙盒環境(假伺服器port給0, 資料夾皆在沙盒內)


let kpServer = {
    SFTP: fakeSftpServer,
    FTP: fakeFtpServer,
}


//md5Str
let md5Str = (s) => {
    return crypto.createHash('md5').update(Buffer.from(s, 'utf8')).digest('hex')
}


//setup, 建立沙盒fdSbx下之各資料夾與假伺服器, files為伺服器根目錄之實體檔([名稱, 內容]陣列), fds取代個別資料夾之路徑(須在沙盒內), 回傳{ fds, srv, st, clean, setFiles }
let setup = async(fdSbx, o = {}) => {
    let transportation = o.transportation || 'SFTP'

    //fds
    let fds = {
        fdSrv: `${fdSbx}/srv`,
        fdDwStorageTemp: `${fdSbx}/dwStorageTemp`,
        fdTagRemove: `${fdSbx}/tagRemove`,
        fdDwStorage: `${fdSbx}/dwStorage`,
        fdDwAttime: `${fdSbx}/dwAttime`,
        fdDwCurrent: `${fdSbx}/dwCurrent`,
        fdResult: `${fdSbx}/result`,
        fdTaskCpActualSrc: `${fdSbx}/taskCpActualSrc`,
        fdTaskCpSrc: `${fdSbx}/taskCpSrc`,
        fdWtemp: `${fdSbx}/wftp`,
        ...o.fds,
    }
    w.fsDeleteFolder(fdSbx)
    Object.values(fds).forEach((fd) => {
        fs.mkdirSync(fd, { recursive: true })
    })

    //setFiles, 以files取代伺服器根目錄之實體檔
    let setFiles = (files) => {
        w.fsCleanFolder(fds.fdSrv)
        files.forEach(([name, content]) => {
            fs.writeFileSync(`${fds.fdSrv}/${name}`, content, 'utf8')
        })
    }
    setFiles(o.files || [])

    //srv, st
    let srv = await kpServer[transportation]({ fdRoot: fds.fdSrv, username: 'u1', password: 'p1', virtual: [] })
    let st = { transportation, hostname: '127.0.0.1', port: srv.port, username: 'u1', password: 'p1', fdIni: '.', fdDownloadTemp: fds.fdWtemp }

    //clean
    let isCleaned = false
    let clean = async() => {
        if (isCleaned) {
            return
        }
        isCleaned = true
        await srv.close()
        w.fsDeleteFolder(fdSbx)
    }

    return { fdSbx, fds, srv, st, clean, setFiles }
}


//run, 執行一輪WDwdataFtp至end事件, 回傳本輪結果res、srLog之info與error紀錄、非info之change事件evs(只取event、id與msg)與evsAll(除type外之全部欄位, 供驗code)
//onInfo為srLog.info之同步回調(供以事件同步地於指定階段注入故障)
let run = async(env, opt = {}, onInfo = null) => {
    let pm = w.genPm()
    let infos = []
    let errors = []
    let evs = []
    let evsAll = []
    let ev = await WDwdataFtp(env.st, {
        ...env.fds,
        useShowLog: false,
        retry: 0,
        retryInterval: 10,
        srLog: {
            info: (v) => {
                if (v.msg === 'running...') {
                    return
                }
                infos.push(v)
                if (onInfo !== null) {
                    onInfo(v)
                }
            },
            warn: () => {},
            error: (v) => {
                errors.push(v)
            },
        },
        ...opt,
    })
    ev.on('change', (msg) => {
        if (msg.type === 'error') {
            evs.push({ event: msg.event, ...(msg.id !== undefined ? { id: msg.id } : {}), msg: msg.msg })
            let { type, ...o } = msg
            evsAll.push(o)
        }
    })
    ev.on('end', (res) => pm.resolve(res))
    let res = await pm
    return { res, infos, errors, evs, evsAll }
}


//resOf, 本輪結果之預期內容; compare為比對所得之筆數: 新增、變更、刪除各為本案所列成功與失敗項之合計, same為未變更之筆數(由各案明給);
//未完成比對而取消之輪compare為null, 'no difference'為比對完成後之取消, 仍有筆數
let resOf = ({ add = [], modify = [], remove = [], failed = [], msgCancel = '', same = 0 } = {}) => {
    let num = (mode, ids) => ids.length + failed.filter((v) => v.mode === mode).length
    let compare = null
    if (msgCancel === '' || msgCancel === 'no difference') {
        compare = { numRemove: num('remove', remove), numAdd: num('add', add), numModify: num('modify', modify), numSame: same }
    }
    return { success: { add, modify, remove }, failed, msgCancel, compare }
}


//failedOf, 本輪結果failed內一項之預期內容
let failedOf = (mode, id) => {
    let event = { add: 'proc-add-callfun-add', modify: 'proc-diff-callfun-modify', remove: 'proc-remove-callfun-remove' }[mode]
    let msg = { add: 'funAdd failed', modify: 'funModify failed', remove: 'funRemove failed' }[mode]
    return { id, mode, event, msg }
}


//sortRes, 本輪結果之各清單排序, 比對不依處理順序
let sortRes = (res) => {
    return {
        success: {
            add: [...res.success.add].sort(),
            modify: [...res.success.modify].sort(),
            remove: [...res.success.remove].sort(),
        },
        failed: res.failed,
        msgCancel: res.msgCancel,
        compare: res.compare,
    }
}


//readFiles, 資料夾內全部檔案之[相對路徑, 內容]陣列(以陣列表示, 名稱__proto__等亦可比對); 資料夾內之檔名大小寫依磁碟原樣
let readFiles = (fd) => {
    return fs.readdirSync(fd, { recursive: true })
        .map((v) => v.split(path.sep).join('/'))
        .filter((rel) => fs.statSync(`${fd}/${rel}`).isFile())
        .sort()
        .map((rel) => [rel, fs.readFileSync(`${fd}/${rel}`, 'utf8')])
}


//readCurrent, fdDwCurrent或fdDwAttime內各hash檔之[檔名, 內容物件之id]陣列
let readIds = (fd) => {
    return readFiles(fd).map(([rel, j]) => [rel, JSON.parse(j).id])
}


//mockFs, 令fs[name]於第1個引數為路徑fp時拋出代碼code之錯誤(訊息帶路徑, 同Node原生錯誤), 其餘委託原函數; times為拋錯次數上限, skip為先照常執行之次數(供只令指定之某次失敗)
//wsemi之檔案函數與本套件皆於呼叫時自fs預設匯出物件取方法, 故替身對兩者皆生效; 呼叫端須於測試結束時restore
let mockFs = (name, fp, code, times = Infinity, skip = 0) => {
    let ori = fs[name]
    let num = 0
    let hit = 0
    let m = mock.method(fs, name, function(...args) {
        if (hit < times && typeof args[0] === 'string' && path.resolve(args[0]) === path.resolve(fp) && ++num > skip) {
            hit++
            let err = new Error(`${code}: mock failure, ${name} '${args[0]}'`)
            err.code = code
            throw err
        }
        return ori.apply(this, args)
    })
    return { restore: () => m.mock.restore(), hit: () => hit }
}


export { md5Str, setup, run, resOf, failedOf, sortRes, readFiles, readIds, mockFs }
