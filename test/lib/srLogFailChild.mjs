import w from 'wsemi'
import downloadFiles from '../../src/downloadFiles.mjs'
import WDwdataFtp from '../../src/WDwdataFtp.mjs'
import { setup, readFiles } from './wdEnv.mjs'


//srLogFailChild, test/unit-srLogFail.test.mjs之子行程: 以指定形態之紀錄函數跑一次downloadFiles或一輪WDwdataFtp(假伺服器, port給0), 觀察結果以一行JSON輸出於stdout
//以子行程隔離: 未處理之rejection依Node預設會結束行程, 此處只記錄, 由父行程斷言為空


let sc = JSON.parse(process.argv[2])

let unhandled = []
let uncaught = []
process.on('unhandledRejection', (reason) => {
    unhandled.push(String(reason?.message ?? reason))
})
process.on('uncaughtException', (err) => {
    uncaught.push(String(err?.message ?? err))
})

//lines, console.log之輸出; consoleThrow時console.log本身拋錯
let lines = []
console.log = (...args) => {
    lines.push(args.map((v) => String(v?.stack ?? v)).join(' '))
    if (sc.consoleThrow) {
        throw new Error('console is down')
    }
}

//calls, 各紀錄函數之呼叫次數
let calls = { info: 0, warn: 0, error: 0 }

//genLog, 依sc.mode產生紀錄函數, 失敗形態之錯誤訊息帶憑證樣式字串供驗證不外洩
let genLog = (level) => {
    return () => {
        calls[level]++
        let err = new Error('logger is down, password=abc123')
        if (sc.mode === 'sync') {
            throw err
        }
        if (sc.mode === 'async') {
            return (async() => {
                throw err
            })()
        }
        if (sc.mode === 'thenable') {
            return {
                then: (resolve, reject) => {
                    reject(err)
                },
            }
        }
        if (sc.mode === 'resolve') {
            return Promise.resolve('ok')
        }
        if (sc.mode === 'pending') {
            return new Promise(() => {})
        }
    }
}
let srLog = { info: genLog('info'), warn: genLog('warn'), error: genLog('error') }

//report, 輸出結果後結束行程
let report = (out) => {
    let s = JSON.stringify({ ...out, unhandled, uncaught, lines, calls })
    process.stdout.write(`\nRESULT ${s}\n`, () => {
        process.exit(0)
    })
}

//watchdog, 本輪未結束(例如end事件未發出)時仍輸出已觀察之結果
let watchdog = setTimeout(() => {
    report({ timeout: true })
}, 30000)

let main = async() => {
    let out = {}
    let env = await setup(sc.fdSbx, { transportation: sc.transportation, files: sc.files })
    if (sc.fault) {
        env.srv.setFault(sc.fault)
    }

    if (sc.fn === 'downloadFiles') {
        let fd = env.fds.fdDwStorageTemp
        out.round = await downloadFiles(env.st, fd, { srLog, retry: 1, retryInterval: 10 })
            .then((r) => {
                return {
                    ok: true,
                    files: r.files.map((v) => v.name).sort(),
                    failed: r.failed.map((v) => ({ name: v.name, attempts: v.attempts })),
                }
            })
            .catch((err) => {
                return { ok: false, msg: String(err?.message ?? err) }
            })
        out.temp = readFiles(fd)
    }
    else {
        let pm = w.genPm()
        let errorEvents = []
        let ev = await WDwdataFtp(env.st, { ...env.fds, srLog, useShowLog: sc.useShowLog, retry: 0, retryInterval: 10 })
        ev.on('change', (msg) => {
            if (msg.type === 'error') {
                errorEvents.push(msg.event)
            }
        })
        ev.on('end', (res) => {
            pm.resolve(res)
        })
        out.round = await pm
        out.errorEvents = errorEvents
        out.storage = readFiles(env.fds.fdDwStorage)
        out.result = readFiles(env.fds.fdResult)
        out.temp = readFiles(env.fds.fdDwStorageTemp)
    }

    await env.clean()

    //未處理之rejection於微任務清空後才通知, 稍候再輸出(否定斷言之觀察窗)
    await new Promise((resolve) => {
        setTimeout(resolve, 100)
    })

    return out
}

main()
    .then((out) => {
        clearTimeout(watchdog)
        report(out)
    })
    .catch((err) => {
        clearTimeout(watchdog)
        report({ crash: String(err?.stack ?? err) })
    })
