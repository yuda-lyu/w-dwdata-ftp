import module from 'node:module'
import WFtp from 'w-ftp/src/WFtp.mjs'


//stubWftp, 測試用之w-ftp替身, 供兩種用途:
//(1) 遮罩測試: w-ftp(1.0.111起)之錯誤訊息為固定詞彙, 伺服器回覆文字只在reject錯誤物件之errOrigin,
//    真後端無法把外來文字帶進srLog、onTrace、failed與reject之訊息, 故以替身模擬「錯誤訊息帶外來文字之後端」, 驗本套件之遮罩
//(2) 接線測試: 記錄ls之對象, 供驗列舉與重新連線之驗證所列之資料夾
//替身內部仍以真w-ftp操作假伺服器, 僅把plan所列操作之錯誤(quit為成功後)換成帶plan文字之錯誤, 另附errOrigin


//plan, 鍵為conn、ls、download、quit, 值為該操作之錯誤訊息文字, 未列之操作不介入; 設定時一併清空ls紀錄
let plan = {}
let lsTargets = []
let setPlan = (p = {}) => {
    plan = p
    lsTargets = []
}
let getLsTargets = () => [...lsTargets]


//genErr, 外來錯誤: 訊息為text, 另附帶同一文字之errOrigin
let genErr = (text) => {
    let err = new Error(text)
    err.errOrigin = new Error(`origin: ${text}`)
    return err
}


//WFtpStub
let WFtpStub = (opt) => {
    let ftp = WFtp(opt)
    let run = async(key, args) => {
        let r
        try {
            r = await ftp[key](...args)
        }
        catch (err) {
            if (typeof plan[key] === 'string') {
                throw genErr(plan[key])
            }
            throw err
        }
        if (key === 'quit' && typeof plan.quit === 'string') {
            throw genErr(plan.quit)
        }
        return r
    }
    return {
        conn: (...args) => run('conn', args),
        ls: (...args) => {
            lsTargets.push(args[0])
            return run('ls', args)
        },
        download: (...args) => run('download', args),
        quit: (...args) => run('quit', args),
    }
}


//loadDownloadFiles, 取得以替身取代w-ftp之downloadFiles: 只改寫「查詢字串為?stubWftp之downloadFiles」之w-ftp匯入, 其他模組(含其他測試)仍用真w-ftp
let kpLoad = null
let loadDownloadFiles = () => {
    if (kpLoad === null) {
        let urlStub = import.meta.url
        let hooks = module.registerHooks({ //Node 22.15起; 以預設匯入取用, 較舊版本只讓用替身之案失敗, 不使整個測試檔載入失敗
            resolve(specifier, context, nextResolve) {
                if (specifier === 'w-ftp/src/WFtp.mjs' && String(context.parentURL).endsWith('?stubWftp')) {
                    return { url: urlStub, shortCircuit: true }
                }
                return nextResolve(specifier, context)
            },
        })
        kpLoad = import(new URL('../../src/downloadFiles.mjs?stubWftp', import.meta.url))
            .then((m) => m.default)
            .finally(() => {
                hooks.deregister()
            })
    }
    return kpLoad
}


export { setPlan, getLsTargets, loadDownloadFiles }
export default WFtpStub
