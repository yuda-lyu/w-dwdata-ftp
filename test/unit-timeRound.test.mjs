import fs from 'fs'
import assert from 'assert/strict'
import { mock } from 'node:test'
import w from 'wsemi'
import downloadFiles from '../src/downloadFiles.mjs'
import { setup, readFiles } from './lib/wdEnv.mjs'


//整輪時限opt.timeRound與重試(規則R-DL-08): 重試前之等待(含重新連線之各次嘗試間)不越過期限, 等待後已到期者不重連、不下載, 該檔列failed(msg尾帶timeRound exceeded)
//時刻以假時鐘(僅Date)控制, 等待之時長以真實計時器: 重試間隔給1小時而案例仍即時結束, 即證明未等滿
describe('timeRound', function() {

    let fdRoot = './test/_tmp/timeRound'
    let hour = 3600 * 1000

    let env = null
    beforeEach(async function() {
        env = await setup(`${fdRoot}/env`, { transportation: 'FTP', files: [['a.txt', 'a-content'], ['b.txt', 'b-content'], ['c.txt', 'c-content']] })
        mock.timers.enable({ apis: ['Date'], now: 1000000 })
    })
    afterEach(async function() {
        mock.timers.reset()
        await env.clean()
    })
    after(function() {
        w.fsDeleteFolder(fdRoot)
    })

    //dw, 執行一次下載, onEvent為各觀察事件之同步回調, 回傳結果與事件type序列
    let dw = async(opt, onEvent = () => {}) => {
        let types = []
        let r = await downloadFiles(env.st, env.fds.fdDwStorageTemp, {
            ...opt,
            onTrace: (e) => {
                types.push(e.type === 'reconnect' ? `reconnect-${e.ok}` : e.type)
                onEvent(e)
            },
        })
            .then((r) => ({ names: r.files.map((v) => v.name), failed: r.failed }), (err) => ({ err: err.message, failed: err.failed }))
        return { ...r, types, folder: readFiles(env.fds.fdDwStorageTemp).map((v) => v[0]) }
    }

    let msg425 = 'ftpDownload: transfer failed (425), fpLocal is not changed'

    it('重試間隔長於剩餘時限時只等到期限, 不重試不重連, 該檔列failed, 已完成之檔照常交出', async function() {
        env.srv.setFault({ failRetr: 'b.txt', failRetrTimes: 1 })
        let r = await dw({ retry: 3, retryInterval: hour, timeRound: 60 }, (e) => {
            if (e.type === 'fail') {
                setTimeout(() => mock.timers.tick(60), 20) //等待期間到期
            }
        })
        assert.deepEqual(r, {
            names: ['a.txt'],
            failed: [
                { name: 'b.txt', rpath: './b.txt', attempts: 1, msg: `${msg425}, timeRound exceeded` },
                { name: 'c.txt', rpath: './c.txt', attempts: 0, msg: 'timeRound exceeded' },
            ],
            types: ['ls', 'attempt', 'done', 'attempt', 'fail', 'giveup', 'expired'],
            folder: ['a.txt'],
        })
    })

    it('重試間隔等於剩餘時限者亦視為到期', async function() {
        env.srv.setFault({ failRetr: 'a.txt', failRetrTimes: 1 })
        let r = await dw({ retry: 3, retryInterval: 50, timeRound: 50 }, (e) => {
            if (e.type === 'giveup') {
                mock.timers.tick(50)
            }
        })
        assert.deepEqual({ err: r.err, types: r.types }, { err: `all 3 files failed to download: ${msg425}, timeRound exceeded`, types: ['ls', 'attempt', 'fail', 'giveup', 'expired'] })
    })

    it('重試間隔短於剩餘時限而於等待期間到期(如行程被暫停)者, 等待後再檢查一次, 不重試不重連', async function() {
        env.srv.setFault({ failRetr: 'a.txt', failRetrTimes: 1 })
        let r = await dw({ retry: 3, retryInterval: 200, timeRound: hour }, (e) => {
            if (e.type === 'fail') {
                setTimeout(() => mock.timers.tick(hour), 20) //等待200ms之期間到期
            }
        })
        assert.deepEqual({ err: r.err, attempts: r.failed.map((v) => v.attempts), types: r.types }, {
            err: `all 3 files failed to download: ${msg425}, timeRound exceeded`,
            attempts: [1, 0, 0],
            types: ['ls', 'attempt', 'fail', 'giveup', 'expired'],
        })
    })

    it('期限內之重試照常等待重試間隔後重連並重試成功', async function() {
        env.srv.setFault({ failRetr: 'a.txt', failRetrTimes: 1 })
        let t0 = performance.now()
        let r = await dw({ retry: 1, retryInterval: 200, timeRound: hour })
        let ms = performance.now() - t0
        assert.deepEqual({ names: r.names, failed: r.failed, types: r.types.slice(0, 6) }, {
            names: ['a.txt', 'b.txt', 'c.txt'],
            failed: [],
            types: ['ls', 'attempt', 'fail', 'retry', 'reconnect-true', 'attempt'],
        })
        assert.ok(ms >= 190, `須等待重試間隔, 實際${ms}ms`)
    })

    it('未設整輪時限者(預設0)照常等待重試間隔後重試', async function() {
        env.srv.setFault({ failRetr: 'a.txt', failRetrTimes: 1 })
        let t0 = performance.now()
        let r = await dw({ retry: 1, retryInterval: 200 }, () => mock.timers.tick(hour))
        let ms = performance.now() - t0
        assert.deepEqual({ names: r.names, failed: r.failed }, { names: ['a.txt', 'b.txt', 'c.txt'], failed: [] })
        assert.ok(ms >= 190, `須等待重試間隔, 實際${ms}ms`)
    })

    it('重新連線失敗後之等待到期者不再重連, 進行中之檔列failed(已嘗試次數與前次原因), 其後之檔不下載, 已完成之檔照常交出', async function() {
        env.srv.setFault({ failRetr: 'b.txt', failRetrTimes: 1 })
        let r = await dw({ retry: 3, retryInterval: 1, timeRound: hour }, (e) => {
            if (e.type === 'fail') {
                env.srv.setFault({ failLs: true }) //重新連線以ls驗證, 故重連失敗
            }
            if (e.type === 'reconnect') {
                mock.timers.tick(hour)
            }
        })
        assert.deepEqual(r, {
            names: ['a.txt'],
            failed: [
                { name: 'b.txt', rpath: './b.txt', attempts: 1, msg: `${msg425}, timeRound exceeded` },
                { name: 'c.txt', rpath: './c.txt', attempts: 0, msg: 'timeRound exceeded' },
            ],
            types: ['ls', 'attempt', 'done', 'attempt', 'fail', 'retry', 'reconnect-false', 'giveup', 'expired'],
            folder: ['a.txt'],
        })
    })

    it('前一檔重試用盡後, 為次一檔重新連線而到期者, 該檔attempts為0', async function() {
        env.srv.setFault({ failRetr: 'b.txt', failRetrTimes: Infinity })
        let r = await dw({ retry: 1, retryInterval: 1, timeRound: hour }, (e) => {
            if (e.type === 'giveup' && e.name === 'b.txt') {
                env.srv.setFault({ failLs: true })
            }
            if (e.type === 'reconnect' && !e.ok) {
                mock.timers.tick(hour)
            }
        })
        assert.deepEqual({ names: r.names, failed: r.failed }, {
            names: ['a.txt'],
            failed: [
                { name: 'b.txt', rpath: './b.txt', attempts: 2, msg: msg425 },
                { name: 'c.txt', rpath: './c.txt', attempts: 0, msg: 'timeRound exceeded' },
            ],
        })
    })

    it('重新連線期間到期而連線成功者, 不下載該檔(伺服器未收到下載請求), 該檔列failed, 已完成之檔照常交出, 連線照常關閉', async function() {
        env.srv.setFault({ failRetr: 'b.txt', failRetrTimes: 1 })
        let cmds = []
        let r = await dw({ retry: 3, retryInterval: 1, timeRound: hour }, (e) => {
            if (e.type === 'retry') { //其後之指令皆屬重新連線
                env.srv.setFault({
                    onCmd: (cmd, arg) => {
                        cmds.push(cmd)
                        if (cmd === 'STAT') {
                            mock.timers.tick(hour) //重新連線以列舉驗證, 於其回覆前到期
                        }
                    },
                })
            }
        })
        assert.deepEqual(r, {
            names: ['a.txt'],
            failed: [
                { name: 'b.txt', rpath: './b.txt', attempts: 1, msg: `${msg425}, timeRound exceeded` },
                { name: 'c.txt', rpath: './c.txt', attempts: 0, msg: 'timeRound exceeded' },
            ],
            types: ['ls', 'attempt', 'done', 'attempt', 'fail', 'retry', 'reconnect-true', 'giveup', 'expired'],
            folder: ['a.txt'],
        })
        assert.deepEqual({
            ls: cmds.filter((v) => v === 'STAT').length,
            download: cmds.filter((v) => ['RETR', 'SIZE', 'MLST', 'PASV'].includes(v)),
            quit: cmds.filter((v) => v === 'QUIT').length,
        }, { ls: 1, download: [], quit: 1 })
    })

    it('前一檔重試用盡後, 為次一檔重新連線期間到期而連線成功者, 該檔attempts為0且不下載', async function() {
        env.srv.setFault({ failRetr: 'b.txt', failRetrTimes: 1 })
        let cmds = []
        let r = await dw({ retry: 0, timeRound: hour }, (e) => {
            if (e.type === 'giveup' && e.name === 'b.txt') {
                env.srv.setFault({
                    onCmd: (cmd) => {
                        cmds.push(cmd)
                        if (cmd === 'STAT') {
                            mock.timers.tick(hour)
                        }
                    },
                })
            }
        })
        assert.deepEqual({ names: r.names, failed: r.failed, retr: cmds.includes('RETR'), stat: cmds.includes('STAT') }, {
            names: ['a.txt'],
            failed: [
                { name: 'b.txt', rpath: './b.txt', attempts: 1, msg: msg425 },
                { name: 'c.txt', rpath: './c.txt', attempts: 0, msg: 'timeRound exceeded' },
            ],
            retr: false,
            stat: true,
        })
    })

    //時限自列舉完成起算: 列舉完成後、第一檔下載前之工作(紀錄函數、名稱檢查後之通知)所耗時間計入時限
    let spends = [
        ['列舉完成之紀錄(srLog.info之ftp.ls)', (tick) => ({
            srLog: {
                info: (v) => {
                    if (v.event === 'ftp.ls') {
                        tick()
                    }
                },
            },
        }), () => {}],
        ['名稱檢查後之通知(onTrace之ls)', () => ({}), (tick) => (e) => {
            if (e.type === 'ls') {
                tick()
            }
        }],
    ]
    for (let [title, mkOpt, mkEvent] of spends) {
        it(`時限自列舉完成起算: ${title}耗盡時限者, 各檔皆不下載`, async function() {
            let cmds = []
            env.srv.setFault({ onCmd: (cmd) => cmds.push(cmd) })
            let tick = () => mock.timers.tick(hour)
            let r = await dw({ retry: 0, timeRound: hour, ...mkOpt(tick) }, mkEvent(tick) || (() => {}))
            assert.deepEqual({ err: r.err, attempts: r.failed.map((v) => [v.name, v.attempts, v.msg]), types: r.types, retr: cmds.includes('RETR') }, {
                err: 'all 3 files failed to download: timeRound exceeded',
                attempts: ['a.txt', 'b.txt', 'c.txt'].map((name) => [name, 0, 'timeRound exceeded']),
                types: ['ls', 'expired'],
                retr: false,
            })
        })
    }

    it('列舉本身之耗時不計入時限', async function() {
        env.srv.setFault({
            onCmd: (cmd) => {
                if (cmd === 'STAT') {
                    mock.timers.tick(10 * hour)
                }
            },
        })
        let r = await dw({ retry: 0, timeRound: hour })
        assert.deepEqual({ names: r.names, failed: r.failed }, { names: ['a.txt', 'b.txt', 'c.txt'], failed: [] })
    })

    it('剩餘時限恰為0即為到期, 其後之檔不下載(時限為最小有效值1毫秒者亦同)', async function() {
        let r = await dw({ retry: 0, timeRound: 1 }, (e) => {
            if (e.type === 'done') {
                mock.timers.tick(1) //恰至截止時間
            }
        })
        assert.deepEqual(r, {
            names: ['a.txt'],
            failed: ['b.txt', 'c.txt'].map((name) => ({ name, rpath: `./${name}`, attempts: 0, msg: 'timeRound exceeded' })),
            types: ['ls', 'attempt', 'done', 'expired'],
            folder: ['a.txt'],
        })
    })

    it('到期而放棄之檔, srLog.error之紀錄與giveup事件皆為前次失敗原因加timeRound exceeded', async function() {
        env.srv.setFault({ failRetr: 'a.txt', failRetrTimes: 1 })
        let errors = []
        let events = []
        await dw({ retry: 3, retryInterval: hour, timeRound: 60, srLog: { error: (v) => errors.push(v) } }, (e) => {
            if (e.type === 'fail') {
                setTimeout(() => mock.timers.tick(60), 20) //等待期間到期
            }
            if (e.type === 'fail' || e.type === 'giveup') {
                events.push({ ...e })
            }
        })
        assert.deepEqual({ errors: errors.slice(0, 2), events }, {
            errors: [
                { event: 'ftp.download', name: 'a.txt', attempt: 1, msg: msg425 },
                { event: 'ftp.download', name: 'a.txt', attempts: 1, msg: `give up: ${msg425}, timeRound exceeded` },
            ],
            events: [
                { type: 'fail', name: 'a.txt', attempt: 1, msg: msg425 },
                { type: 'giveup', name: 'a.txt', attempts: 1, msg: `${msg425}, timeRound exceeded` },
            ],
        })
    })

    it('重試用盡後為次一檔重新連線者, 首次連線不等待重試間隔', async function() {
        env.srv.setFault({ failRetr: 'a.txt', failRetrTimes: 1 })
        let errors = []
        let r = await dw({ retry: 0, retryInterval: hour, srLog: { error: (v) => errors.push(v) } })
        assert.deepEqual(errors.map((v) => v.msg), [msg425, `give up: ${msg425}`])
        assert.deepEqual(r, {
            names: ['b.txt', 'c.txt'],
            failed: [{ name: 'a.txt', rpath: './a.txt', attempts: 1, msg: msg425 }],
            types: ['ls', 'attempt', 'fail', 'giveup', 'reconnect-true', 'attempt', 'done', 'attempt', 'done'],
            folder: ['b.txt', 'c.txt'],
        })
    })

    it('期限內重新連線一直失敗者, 仍為整輪失敗', async function() {
        env.srv.setFault({ failRetr: 'b.txt', failRetrTimes: 1 })
        let r = await dw({ retry: 2, retryInterval: 1, timeRound: hour }, (e) => {
            if (e.type === 'fail') {
                env.srv.setFault({ failLs: true })
            }
        })
        assert.deepEqual({ err: r.err, n: r.types.filter((v) => v === 'reconnect-false').length, folder: r.folder, exist: fs.existsSync(env.fds.fdDwStorageTemp) }, {
            err: 'ftpLs: the server request failed (550)',
            n: 3,
            folder: [],
            exist: true,
        })
    })

})
