import get from 'lodash-es/get.js'
import isfun from 'wsemi/src/isfun.mjs'


//readSrLog, 讀取使用端紀錄物件srLog之單一擁有者(規則R-LOG-02): info、warn、error於呼叫當下各讀一次成快照, 其後srLog被改動不影響進行中之一輪;
//讀取拋錯(存取器、Proxy)與非函數者視為未提供該函數; 以原srLog為this呼叫並交還其回傳值(由呼叫端接住其rejection)
//回傳僅含有效函數之物件, 供本套件(genCallSrLog)與w-dwdata-builder共用
let readSrLog = (srLog) => {
    let r = {}
    for (let level of ['info', 'warn', 'error']) {
        try {
            let f = get(srLog, level)
            if (isfun(f)) {
                r[level] = (...args) => Reflect.apply(f, srLog, args)
            }
        }
        catch (err) {
            //視為未提供
        }
    }
    return r
}


export default readSrLog
