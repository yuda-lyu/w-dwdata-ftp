import isfun from 'wsemi/src/isfun.mjs'
import pm2resolve from 'wsemi/src/pm2resolve.mjs'


//genCallSrLog, 本套件呼叫使用端紀錄函數srLog[level]之單一擁有者, 回傳呼叫用之函數(未提供該函數時為空函數); srLog須為readSrLog所得之快照, 不得直接給使用端之物件
//同步拋錯與回傳之Promise(含thenable)被reject皆接住(pm2resolve), 不影響下載與搬移流程亦不成為未處理之rejection; 不等待其完成
//失敗時依useShowLog於console輸出固定訊息, 不含原錯誤故無外來文字須遮罩(作法與訊息同w-data-scheduler之callSrLog)
let genCallSrLog = (srLog, level, useShowLog) => {

    //check
    let f = srLog[level]
    if (!isfun(f)) {
        return () => {}
    }

    //warnFail, console本身拋錯亦不得外拋(本函數於Promise之處理內呼叫)
    let warnFail = () => {
        if (useShowLog) {
            try {
                console.log(`srLog.${level} failed`)
            }
            catch (err) {}
        }
    }

    //call, 以async函數包之, 使只有then之物件亦接得到其失敗
    let call = pm2resolve(async(...args) => {
        await f(...args)
    })

    return (...args) => {
        call(...args).then((r) => {
            if (r.state !== 'success') {
                warnFail()
            }
        })
    }
}


export default genCallSrLog
