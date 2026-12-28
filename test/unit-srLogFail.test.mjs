import path from 'path'
import assert from 'assert'
import { spawn } from 'child_process'
import w from 'wsemi'


//使用端紀錄函數srLog之失敗(同步拋錯、async函數reject、thenable之reject)不影響本輪, 亦不成為未處理之rejection(規則R-LOG-01)
//各案於子行程執行(test/lib/srLogFailChild.mjs), 由子行程回報未處理之rejection與例外
describe('srLog失敗', function() {

    let fdRoot = './test/_tmp/srLogFail'
    let fpChild = path.resolve('./test/lib/srLogFailChild.mjs')

    //run, 起子行程跑一個情境, 回傳其輸出之結果物件
    let run = (tag, sc) => {
        return new Promise((resolve, reject) => {
            let arg = JSON.stringify({ transportation: 'SFTP', useShowLog: true, ...sc, fdSbx: `${fdRoot}/${tag}` })
            let child = spawn(process.execPath, [fpChild, arg], { windowsHide: true })
            let stdout = ''
            let stderr = ''
            child.stdout.on('data', (v) => {
                stdout += v
            })
            child.stderr.on('data', (v) => {
                stderr += v
            })
            let t = setTimeout(() => {
                child.kill()
            }, 60000)
            child.on('error', reject)
            child.on('close', (code) => {
                clearTimeout(t)
                let line = stdout.split('\n').find((v) => v.startsWith('RESULT '))
                if (code !== 0 || line === undefined) {
                    reject(new Error(`child failed, code=${code}, stderr=${stderr.slice(0, 2000)}`))
                    return
                }
                resolve(JSON.parse(line.slice('RESULT '.length)))
            })
        })
    }

    after(function() {
        w.fsDeleteFolder(fdRoot)
    })

    //uniqSorted
    let uniqSorted = (v) => {
        return [...new Set(v)].sort()
    }

    //downloadFiles: b.bin每次讀取即中斷連線(重試1次後放棄), 故info與error皆被呼叫
    let filesDw = [['a.txt', 'a-content'], ['b.bin', 'b-content'], ['c.txt', 'c-content']]
    let faultDw = { breakOn: 'b.bin', breakAtBytes: 0 }
    let roundDw = { ok: true, files: ['a.txt', 'c.txt'], failed: [{ name: 'b.bin', attempts: 2 }] }
    let tempDw = [['a.txt', 'a-content'], ['c.txt', 'c-content']]
    let linesDw = ['srLog.error failed', 'srLog.info failed']

    let chkDownload = (r, lines) => {
        assert.strict.deepEqual({ crash: r.crash, timeout: r.timeout, unhandled: r.unhandled, uncaught: r.uncaught }, { crash: undefined, timeout: undefined, unhandled: [], uncaught: [] })
        //本輪照常完成: 回傳與檔案同紀錄函數正常時
        assert.strict.deepEqual({ round: r.round, temp: r.temp }, { round: roundDw, temp: tempDw })
        //兩函數皆實際被呼叫
        assert.ok(r.calls.info > 0 && r.calls.error > 0, `calls ${JSON.stringify(r.calls)}`)
        //固定訊息, 不含原錯誤文字
        assert.strict.deepEqual(uniqSorted(r.lines), lines)
    }

    for (let mode of ['sync', 'async', 'thenable']) {
        it(`downloadFiles: 紀錄函數${mode}失敗時照常下載, 無未處理之rejection, console輸出固定訊息`, async function() {
            let r = await run(`dw-${mode}`, { fn: 'downloadFiles', mode, files: filesDw, fault: faultDw })
            chkDownload(r, linesDw)
        })
    }

    for (let mode of ['good', 'resolve', 'pending']) {
        it(`downloadFiles: 紀錄函數${mode}時不輸出任何訊息, 不等待其完成`, async function() {
            let r = await run(`dw-${mode}`, { fn: 'downloadFiles', mode, files: filesDw, fault: faultDw })
            chkDownload(r, [])
        })
    }

    it('downloadFiles: FTP協定下紀錄函數async失敗時照常下載', async function() {
        let r = await run('dw-ftp', { fn: 'downloadFiles', mode: 'async', transportation: 'FTP', files: filesDw })
        assert.strict.deepEqual({ unhandled: r.unhandled, uncaught: r.uncaught }, { unhandled: [], uncaught: [] })
        assert.strict.deepEqual(r.round, { ok: true, files: ['a.txt', 'b.bin', 'c.txt'], failed: [] })
        assert.strict.deepEqual(uniqSorted(r.lines), ['srLog.info failed'])
    })

    for (let mode of ['sync', 'async']) {
        it(`downloadFiles: 紀錄函數${mode}失敗且console.log亦拋錯時照常下載`, async function() {
            let r = await run(`dw-console-${mode}`, { fn: 'downloadFiles', mode, consoleThrow: true, files: filesDw, fault: faultDw })
            chkDownload(r, linesDw)
        })
    }

    //WDwdataFtp: 正常之一輪, 搬移與結果與紀錄函數正常時相同
    let filesWd = [['a.txt', 'a-content'], ['b.txt', 'b-content']]
    let chkRound = (r) => {
        assert.strict.deepEqual({ crash: r.crash, timeout: r.timeout, unhandled: r.unhandled, uncaught: r.uncaught }, { crash: undefined, timeout: undefined, unhandled: [], uncaught: [] })
        assert.strict.deepEqual(r.round, { success: { add: ['a.txt', 'b.txt'], modify: [], remove: [] }, failed: [], msgCancel: '', compare: { numRemove: 0, numAdd: 2, numModify: 0, numSame: 0 } })
        assert.strict.deepEqual({ errorEvents: r.errorEvents, storage: r.storage, result: r.result, temp: r.temp }, {
            errorEvents: [],
            storage: filesWd,
            result: [['a.txt/a.txt', 'a-content'], ['b.txt/b.txt', 'b-content']],
            temp: [],
        })
        assert.ok(r.calls.info > 0, `calls ${JSON.stringify(r.calls)}`)
    }

    //WDwdataFtp: ls失敗而取消之輪, 搬移階段另以srLog.error紀錄no files
    let chkCancel = (r) => {
        assert.strict.deepEqual({ crash: r.crash, timeout: r.timeout, unhandled: r.unhandled, uncaught: r.uncaught }, { crash: undefined, timeout: undefined, unhandled: [], uncaught: [] })
        assert.strict.deepEqual(r.round, { success: { add: [], modify: [], remove: [] }, failed: [], msgCancel: 'error at proc-callfun-download', compare: null })
        assert.strict.deepEqual({ errorEvents: r.errorEvents, storage: r.storage, temp: r.temp }, { errorEvents: ['proc-callfun-download'], storage: [], temp: [] })
        assert.ok(r.calls.info > 0 && r.calls.error > 0, `calls ${JSON.stringify(r.calls)}`)
    }

    for (let mode of ['sync', 'async', 'thenable']) {
        it(`WDwdataFtp: 紀錄函數${mode}失敗時本輪照常完成並搬移, 無未處理之rejection`, async function() {
            let r = await run(`wd-${mode}`, { fn: 'WDwdataFtp', mode, files: filesWd })
            chkRound(r)
            assert.strict.deepEqual(uniqSorted(r.lines), ['srLog.info failed'])
        })

        it(`WDwdataFtp: 紀錄函數${mode}失敗時取消之輪同紀錄函數正常時, 無未處理之rejection`, async function() {
            let r = await run(`wd-cancel-${mode}`, { fn: 'WDwdataFtp', mode, files: filesWd, fault: { failLs: true } })
            chkCancel(r)
            assert.ok(r.lines.includes('srLog.info failed') && r.lines.includes('srLog.error failed'), JSON.stringify(uniqSorted(r.lines)))
            assert.ok(!r.lines.some((v) => v.includes('abc123') || v.includes('logger is down')), JSON.stringify(uniqSorted(r.lines)))
        })

        it(`WDwdataFtp: useShowLog為false時紀錄函數${mode}失敗不輸出至console`, async function() {
            let r = await run(`wd-quiet-${mode}`, { fn: 'WDwdataFtp', mode, files: filesWd, useShowLog: false })
            chkRound(r)
            assert.strict.deepEqual(r.lines, [])
        })

        it(`WDwdataFtp: useShowLog為false時取消之輪紀錄函數${mode}失敗不輸出至console`, async function() {
            let r = await run(`wd-quiet-cancel-${mode}`, { fn: 'WDwdataFtp', mode, files: filesWd, fault: { failLs: true }, useShowLog: false })
            chkCancel(r)
            assert.strict.deepEqual(r.lines, [])
        })
    }

    it('WDwdataFtp: 紀錄函數正常時之對照(本輪與取消之輪)', async function() {
        let r = await run('wd-good', { fn: 'WDwdataFtp', mode: 'good', files: filesWd })
        chkRound(r)
        let rc = await run('wd-cancel-good', { fn: 'WDwdataFtp', mode: 'good', files: filesWd, fault: { failLs: true }, useShowLog: false })
        chkCancel(rc)
        assert.strict.deepEqual(r.lines, [])
        assert.strict.deepEqual(rc.lines, [])
    })

})
