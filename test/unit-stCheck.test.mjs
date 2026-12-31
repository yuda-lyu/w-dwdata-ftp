import fs from 'fs'
import assert from 'assert/strict'
import w from 'wsemi'
import downloadFiles from '../src/downloadFiles.mjs'
import WDwdataFtp from '../src/WDwdataFtp.mjs'
import readSt from '../src/readSt.mjs'
import { setup, run, resOf, sortRes, readFiles } from './lib/wdEnv.mjs'


//連線設定st之檢測與快照(規則R-DL-14):
//1. st之全部檢測先於清空與建立任何資料夾及連線, 不合即以固定訊息reject(不含輸入值); downloadFiles與WDwdataFtp之預設下載流程相同
//2. WDwdataFtp自給funDownload時不使用st, 故不檢測
//3. st於呼叫當下取快照, 各鍵只讀一次, 呼叫後改動st、opt、srLog不影響進行中之下載(含重新連線)
describe('stCheck', function() {

    let fdRoot = './test/_tmp/stCheck'

    let envs = []
    let mkEnv = async(tag, o = {}) => {
        let env = await setup(`${fdRoot}/${tag}`, { transportation: 'FTP', files: [['a.txt', 'a-content'], ['b.txt', 'b-content']], ...o })
        envs.push(env)
        return env
    }
    afterEach(async function() {
        for (let env of envs.splice(0)) {
            await env.clean()
        }
    })
    after(function() {
        w.fsDeleteFolder(fdRoot)
    })

    //getErr, 取得reject之錯誤, 未reject者回null
    let getErr = (pm) => {
        return pm.then(() => null, (err) => err)
    }

    //omit, 去除一鍵之淺複製
    let omit = (o, k) => {
        let r = { ...o }
        delete r[k]
        return r
    }

    //withGetter, 以存取器取代一鍵之淺複製
    let withGetter = (o, k, get) => {
        return Object.defineProperty({ ...o }, k, { enumerable: true, configurable: true, get })
    }

    let boom = () => {
        throw new Error('getter error with secret-value')
    }

    class Conf {
        constructor(o) {
            Object.assign(this, o)
        }
    }

    let revoked = () => {
        let r = Proxy.revocable({}, {})
        r.revoke()
        return r.proxy
    }

    //bads, 不合之st: [標題, 由有效之st產生, 預期訊息]
    let msgSt = `invalid st: must be a readable object`
    let msgStr = (k) => `invalid st.${k}: must be a non-empty string`
    let bads = [
        ['未給', () => undefined, msgSt],
        ['null', () => null, msgSt],
        ['字串', () => 'secret-value', msgSt],
        ['陣列', (st) => [st], msgSt],
        ['函數', () => () => {}, msgSt],
        ['類別實例', (st) => new Conf(st), msgSt],
        ['已撤銷之Proxy', () => revoked(), msgSt],
        ['空物件', () => ({}), msgStr('hostname')],
        ['未給hostname', (st) => omit(st, 'hostname'), msgStr('hostname')],
        ['未給username', (st) => omit(st, 'username'), msgStr('username')],
        ['password為空字串', (st) => ({ ...st, password: '' }), msgStr('password')],
        ['password為數字', (st) => ({ ...st, password: 1234 }), msgStr('password')],
        ['transportation不在清單內', (st) => ({ ...st, transportation: 'secret-value' }), `invalid st.transportation: must be one of 'FTP', 'SFTP'`],
        ['hostFingerprint用於FTP', (st) => ({ ...st, transportation: 'FTP', hostFingerprint: 'secret-value' }), `invalid st.hostFingerprint: must be used together with st.transportation 'SFTP'`],
        ['hostname讀取拋錯', (st) => withGetter(st, 'hostname', boom), `invalid st.hostname: must be a readable value`],
        ['port讀取拋錯', (st) => withGetter(st, 'port', boom), `invalid st.port: must be a readable value`],
        ['fdIni讀取拋錯', (st) => withGetter(st, 'fdIni', boom), `invalid st.fdIni: must be a readable value`],
        ...[['數字', 123], ['0', 0], ['NaN', NaN], ['false', false], ['true', true], ['物件', {}], ['陣列', ['.']], ['函數', () => '.'], ['包裝字串', Object('.')], ['Symbol', Symbol('s')]].map(([t, v]) => {
            return [`fdIni為${t}`, (st) => ({ ...st, fdIni: v }), 'invalid st.fdIni: must be a string']
        }),
        ['fdIni與hostname皆不合(先報hostname)', (st) => ({ ...omit(st, 'hostname'), fdIni: 123 }), msgStr('hostname')],
        ['fdDownloadTemp讀取拋錯', (st) => withGetter(st, 'fdDownloadTemp', boom), msgStr('fdDownloadTemp')],
        ['fdDownloadTemp為空字串', (st) => ({ ...st, fdDownloadTemp: '' }), msgStr('fdDownloadTemp')],
    ]

    for (let [title, mk, msg] of bads) {

        it(`downloadFiles: st${title}時以固定訊息reject, 目標資料夾既有之檔不變, 不建夾、不連線、不紀錄`, async function() {
            let env = await mkEnv('dw', { transportation: 'SFTP' })
            fs.writeFileSync(`${env.fds.fdDwStorageTemp}/keep.txt`, 'keep', 'utf8')
            let logs = []
            let srLog = { info: (v) => logs.push(v), error: (v) => logs.push(v) }
            let st = mk(env.st)
            let err1 = await getErr(downloadFiles(st, env.fds.fdDwStorageTemp, { srLog }))
            let err2 = await getErr(downloadFiles(st, `${env.fdSbx}/none`, { srLog }))
            assert.deepEqual({
                msgs: [err1, err2].map((err) => [err instanceof Error, w.getErrorMessage(err)]),
                temp: readFiles(env.fds.fdDwStorageTemp),
                none: fs.existsSync(`${env.fdSbx}/none`),
                wtemp: fs.readdirSync(env.fds.fdWtemp),
                conns: env.srv.getConnections(),
                logs,
            }, {
                msgs: [[true, msg], [true, msg]],
                temp: [['keep.txt', 'keep']],
                none: false,
                wtemp: [],
                conns: 0,
                logs: [],
            })
        })

        it(`WDwdataFtp: 使用預設下載時st${title}以固定訊息reject, 先於建立任何工作資料夾`, async function() {
            let env = await mkEnv('wd', { transportation: 'SFTP' })
            let fds = {}
            for (let k of ['fdTagRemove', 'fdDwStorageTemp', 'fdDwStorage', 'fdDwAttime', 'fdDwCurrent', 'fdResult', 'fdTaskCpActualSrc', 'fdTaskCpSrc']) {
                fds[k] = `${env.fdSbx}/new/${k}`
            }
            let err = await getErr(WDwdataFtp(mk(env.st), { ...fds, useShowLog: false }))
            assert.deepEqual({
                msg: w.getErrorMessage(err),
                created: fs.existsSync(`${env.fdSbx}/new`),
                conns: env.srv.getConnections(),
            }, {
                msg,
                created: false,
                conns: 0,
            })
        })

        it(`WDwdataFtp: 自給funDownload時不使用st, st${title}亦照常完成`, async function() {
            let env = await mkEnv('fd')
            let r = await run({ ...env, st: mk(env.st) }, {
                funDownload: async() => [{ id: 'x.txt', hash: 'h1' }],
                funAdd: async() => {},
            })
            assert.deepEqual(r.res, resOf({ add: ['x.txt'] }))
        })

    }

    //自給funDownload者st不檢測, 其帳密仍用於遮罩搬移階段之錯誤紀錄; 讀取拋錯而無從得知帳密者整段遮蔽, 不影響該輪
    //自給funDownload時本套件無下載所得之檔可搬, 該階段之錯誤文字固定為'no files', 故以帳密恰為該文字驗遮罩
    let maskCases = [
        ['與st之帳密無關者原樣紀錄(對照)', (st) => st, 'no files'],
        ['遮蔽st之帳號', (st) => ({ ...st, username: 'no files' }), '***'],
        ['遮蔽st之密碼', (st) => ({ ...st, password: 'no files' }), '***'],
        ['st之密碼讀取拋錯者整段遮蔽', (st) => withGetter(st, 'password', boom), '***'],
    ]
    for (let [title, mk, msg] of maskCases) {
        it(`WDwdataFtp: 自給funDownload時搬移階段之錯誤紀錄, ${title}`, async function() {
            let env = await mkEnv('mask')
            let r = await run({ ...env, st: mk(env.st) }, {
                funDownload: async() => [{ id: 'x.txt', hash: 'h1' }],
                funAdd: async() => {},
            })
            assert.deepEqual({
                res: r.res,
                msgs: r.errors.filter((v) => v.event === 'move-files-to-storage').map((v) => v.msg),
            }, {
                res: resOf({ add: ['x.txt'] }),
                msgs: [msg],
            })
        })
    }

    it('readSt: 檢測不合時回傳固定訊息與st為null(不交出未通過檢測之快照), 通過時交出快照', function() {
        let st = { hostname: '127.0.0.1', username: 'u', password: 'p' }
        for (let [, mk, msg] of bads) {
            assert.deepEqual(readSt(mk(st)), { msg, st: null })
        }
        let r = readSt({ ...st, fdIni: 'sub' })
        assert.equal(r.msg, '')
        assert.equal(r.st.fdIni, 'sub')
    })

    it('無原型之st照常使用, 選用之鍵(transportation、fdIni)未給時用預設(FTP、目前資料夾)', async function() {
        let env = await mkEnv('proto')
        let st = Object.assign(Object.create(null), omit(omit(env.st, 'transportation'), 'fdIni'))
        let r = await downloadFiles(st, env.fds.fdDwStorageTemp, { retry: 0 })
        assert.deepEqual(r.files.map((v) => v.name), ['a.txt', 'b.txt'])
    })

    //entries, 兩個入口: 回傳下載所得之[檔名, 內容]清單
    let entries = {
        downloadFiles: (env, st, opt) => {
            return downloadFiles(st, env.fds.fdDwStorageTemp, opt)
                .then((r) => {
                    assert.deepEqual(r.failed, [])
                    return r.files.map((v) => [v.name, fs.readFileSync(v.path, 'utf8')])
                })
        },
        WDwdataFtp: (env, st, opt) => {
            return WDwdataFtp(st, opt)
                .then((ev) => new Promise((resolve) => ev.on('end', resolve)))
                .then((res) => {
                    assert.deepEqual(sortRes(res), resOf({ add: ['a.txt', 'b.txt'] }))
                    return readFiles(env.fds.fdDwStorage)
                })
        },
    }
    let filesExp = [['a.txt', 'a-content'], ['b.txt', 'b-content']]

    //mkOpt, a.txt第1次下載失敗, 故須以retry重試並重新連線
    let mkOpt = (env, srLog) => {
        return { ...env.fds, useShowLog: false, retry: 1, retryInterval: 1, srLog }
    }

    for (let name of Object.keys(entries)) {

        it(`${name}: st各鍵只讀一次, 重新連線與組下載路徑皆不再讀`, async function() {
            let env = await mkEnv('once')
            env.srv.setFault({ failRetr: 'a.txt', failRetrTimes: 1 })
            let nums = {}
            let st = {}
            for (let [k, v] of Object.entries(env.st)) {
                nums[k] = 0
                Object.defineProperty(st, k, {
                    enumerable: true,
                    get: () => {
                        nums[k]++
                        return v
                    },
                })
            }
            let files = await entries[name](env, st, mkOpt(env))
            assert.deepEqual({ files, nums }, {
                files: filesExp,
                nums: { transportation: 1, hostname: 1, port: 1, username: 1, password: 1, fdIni: 1, fdDownloadTemp: 1 },
            })
        })

        //呼叫後改動st, 進行中之下載與其重新連線仍用呼叫當下之值: [標題, 呼叫前之st, 呼叫後之改動]
        let changes = [
            ['改值', (st) => st, (st) => {
                Object.assign(st, { fdIni: 'sub', password: 'bad', port: 1 })
            }],
            ['刪鍵', (st) => ({ ...st, fdIni: './' }), (st) => {
                delete st.password
                delete st.fdIni
                delete st.port
            }],
            ['加上原本沒有之鍵', (st) => omit(st, 'fdIni'), (st) => {
                Object.assign(st, { fdIni: 'sub', hostFingerprint: 'x' })
            }],
        ]
        for (let [title, mk, change] of changes) {
            it(`${name}: 呼叫後對st${title}, 不影響進行中之列舉、重新連線與下載`, async function() {
                let env = await mkEnv('stChange')
                fs.mkdirSync(`${env.fds.fdSrv}/sub`)
                fs.writeFileSync(`${env.fds.fdSrv}/sub/c.txt`, 'c-content', 'utf8')
                env.srv.setFault({ failRetr: 'a.txt', failRetrTimes: 1 })
                let st = { ...mk(env.st) }
                let pm = entries[name](env, st, mkOpt(env))
                change(st)
                assert.deepEqual(await pm, filesExp)
            })
        }

        //呼叫後改動opt: retry由1改為0、刪除, 或加上極短之整輪時限, 皆不影響(a.txt失敗1次後仍以原retry重試成功)
        let changesOpt = [
            ['改值', (opt) => {
                Object.assign(opt, { retry: 0, fdDwStorageTemp: './test/_tmp/stCheck/other' })
            }],
            ['刪鍵', (opt) => {
                delete opt.retry
                delete opt.fdDwStorage
                delete opt.retryInterval
            }],
            ['加上原本沒有之鍵', (opt) => {
                Object.assign(opt, {
                    timeRound: 1,
                    timeFile: 1,
                    onTrace: () => {
                        throw new Error('must not be called')
                    }
                })
            }],
        ]
        for (let [title, change] of changesOpt) {
            it(`${name}: 呼叫後對opt${title}, 不影響進行中之下載`, async function() {
                let env = await mkEnv('optChange')
                env.srv.setFault({ failRetr: 'a.txt', failRetrTimes: 1 })
                let opt = mkOpt(env)
                let pm = entries[name](env, env.st, opt)
                change(opt)
                assert.deepEqual(await pm, filesExp)
                assert.equal(fs.existsSync('./test/_tmp/stCheck/other'), false)
            })
        }

    }

})
