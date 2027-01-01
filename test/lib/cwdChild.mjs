import fs from 'fs'
import downloadFiles from '../../src/downloadFiles.mjs'
import WDwdataFtp from '../../src/WDwdataFtp.mjs'
import fakeSftpServer from './fakeSftpServer.mjs'


//cwdChild, test/unit-cwd.test.mjs之子行程: 於甲夾呼叫後立即切換工作目錄到乙夾, 待該輪(或該次下載)結束後以一行JSON輸出於stdout
//工作目錄為整個行程共用, 故不於測試行程內切換; 假伺服器port給0, 其根目錄為絕對路徑
//引數為JSON: { fn, fdA, fdB, fdSrv, st, fdDwStorageTemp, opt }, fn為'WDwdataFtp'、'downloadFiles'或'downloadFilesFail'(列舉失敗而整輪失敗), st為連線設定內另給之鍵, fdDwStorageTemp為downloadFiles之第2參數
let sc = JSON.parse(process.argv[2])

//mod.txt第1次下載時斷線, 使該檔於重新連線後才下載完成
let srv = await fakeSftpServer({ fdRoot: sc.fdSrv, username: 'u1', password: 'p1', breakOn: 'mod.txt', breakAtBytes: 0, breakTimes: 1, failLs: sc.fn === 'downloadFilesFail' })
let st = { transportation: 'SFTP', hostname: '127.0.0.1', port: srv.port, username: 'u1', password: 'p1', fdIni: '.', ...sc.st }

let numReconnect = 0
let errors = []
let opt = {
    ...sc.opt,
    retry: 1,
    retryInterval: 10,
    onTrace: (ev) => {
        numReconnect += ev.type === 'reconnect' && ev.ok ? 1 : 0
    },
    srLog: {
        info: () => {},
        warn: () => {},
        error: (v) => {
            if (v.event.startsWith('proc-') || v.event === 'move-files-to-storage') {
                errors.push(v)
            }
        },
    },
}

process.chdir(sc.fdA)
let pm = sc.fn === 'WDwdataFtp' ? WDwdataFtp(st, { ...opt, useShowLog: false }) : downloadFiles(st, sc.fdDwStorageTemp, opt)
process.chdir(sc.fdB) //呼叫後立即切換, 先於套件之任何等待

let result = await pm.catch((err) => ({ rejected: true, msg: err.message }))
if (sc.fn === 'WDwdataFtp') {
    let ev = result
    result = await new Promise((resolve) => {
        ev.on('end', resolve)
    })
}
await srv.close()
fs.writeSync(1, `\nRESULT ${JSON.stringify({ result, errors, numReconnect })}\n`)
process.exit(0)
