import fs from 'fs'
import path from 'path'
import assert from 'assert'
import w from 'wsemi'
import chkServerName from '../src/chkServerName.mjs'
import { setup, run, resOf, sortRes, readFiles } from './lib/wdEnv.mjs'


//規格(sgud/rule/rulebook_path.md之R-PK-01):
//1. 本套件以主鍵值組結果夾與索引檔路徑前, 主鍵值(字串化)須能作為單一項目名稱(非空、非'.'與'..'、不含'/'、反斜線、NUL、冒號、< > " | ? *與控制字元, 尾端不為點或空白, 不為保留裝置名; 各平台同一規則), 且組出之路徑嚴格位於該資料夾內
//2. 不合者列failed(固定訊息, 不回顯主鍵值), 其他項照常處理; 比對索引不寫其檔; 資料夾外與結果夾內其他項目不變;
//   新增與變更項由w-dwdata-builder於呼叫逐項函數之前判定, 預設與自給之funAdd、funModify皆不收到; 刪除項不於該處判定, 由預設funRemove以本套件之訊息拒絕, 自給之funRemove照常收到
//3. 儲存與暫存資料夾之既有檔(沿用、搬移、還原)照原名操作, 惟不得跳出該資料夾; 非Windows含反斜線之舊檔名亦可;
//   預設funRemove對既有結果夾之判準依平台: 舊版於非Windows以現已不能新建之名稱(如'a:b')寫入者仍可刪除
//4. 2之例外: 主鍵值不是非空字串或有限數字(如''、null、undefined、NaN)者, 於比對階段取消該輪(w-data-scheduler之行為), 不列入failed
//沙盒: 各資料夾皆在<沙盒>/l1/之下至少3層, 主鍵值上溯1層仍在沙盒內
describe('itemKey', function() {

    let isWin = process.platform === 'win32'
    let fdRoot = './test/_tmp/itemKey'

    //msgKey, msgKeyBuilder, 刪除項(本套件之預設funRemove)與新增、變更項(w-dwdata-builder)之固定訊息
    let msgKey = 'invalid primary key: must be a single file name inside the folder'
    let msgKeyBuilder = 'invalid primary key value: must be a single file or folder name'

    let envs = []
    afterEach(async() => {
        for (let env of envs.splice(0)) {
            await env.clean()
        }
    })
    after(() => {
        w.fsDeleteFolder(fdRoot)
    })

    //idsBad, 各平台新增、變更與刪除皆拒者; idsBadWin, 各平台皆不得新建而非Windows可刪除既有者(冒號與Windows檔名不允許之字元)
    let idsBad = ['..', '.', '../x', '../x.txt', 'a/b', 'a\\b', 'n\u{0000}ul']
    let idsBadWin = ['ab:cd', 'x:y', 'a<b', 'a>b', 'a"b', 'a|b', 'q?.txt', 's*.txt', 'tab\tid', 'ctl\u{0001}', 'us\u{001F}']
    let idsAllBad = () => [...idsBad, ...idsBadWin]
    let idsBadRemove = () => (isWin ? idsAllBad() : idsBad)

    //sentinels, 沙盒內不屬任何項目之檔(相對於l1), 任何一輪皆不得改變
    let sentinels = ['s1.txt', 'a/s2.txt', 'a/b/s3.txt', 'a/b/x', 'a/b/x.txt', 'a/b/sib/k.txt', 'a/b/result/root.txt', 'a/b/result/other/o.txt', 'a/b/result/a/b/n.txt', 'c/d/x.txt', 'e/f/x.txt']

    let start = async(tag, o = {}) => {
        let fdSbx = `${fdRoot}/${tag}`
        let l1 = `${fdSbx}/l1`
        let env = await setup(fdSbx, {
            files: o.files || [],
            fds: {
                fdResult: `${l1}/a/b/result`,
                fdDwStorage: `${l1}/c/d/dwStorage`,
                fdDwStorageTemp: `${l1}/e/f/dwStorageTemp`,
                fdDwAttime: `${l1}/g/h/dwAttime`,
            },
        })
        envs.push(env)
        for (let rel of sentinels) {
            fs.mkdirSync(path.dirname(`${l1}/${rel}`), { recursive: true })
            fs.writeFileSync(`${l1}/${rel}`, `sentinel|${rel}`, 'utf8')
        }
        env.l1 = l1
        return env
    }

    //checkSentinels
    let checkSentinels = (env) => {
        let kp = sentinels.map((rel) => [rel, fs.existsSync(`${env.l1}/${rel}`) ? fs.readFileSync(`${env.l1}/${rel}`, 'utf8') : 'MISSING'])
        assert.deepStrictEqual(kp, sentinels.map((rel) => [rel, `sentinel|${rel}`]))
    }

    //filesUnder, 沙盒l1內之檔(相對路徑), 不含本套件每輪重寫之儲存、暫存與hash資料夾
    let filesUnder = (env) => {
        return readFiles(env.l1).map(([rel]) => rel).filter((rel) => !/^(c\/d\/dwStorage|e\/f\/dwStorageTemp|g\/h\/dwAttime)\//.test(rel))
    }

    //failedBad, 本輪結果failed內依主鍵值排序之清單
    let failedBad = (mode, ids) => {
        let event = { add: 'proc-add-callfun-add', modify: 'proc-diff-callfun-modify', remove: 'proc-remove-callfun-remove' }[mode]
        let msg = { add: 'funAdd failed', modify: 'funModify failed', remove: 'funRemove failed' }[mode]
        return [...ids].sort().map((id) => ({ id, mode, event, msg }))
    }

    //sortFailed, failed依主鍵值排序, 比對不依處理順序
    let sortFailed = (failed) => {
        return [...failed].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    }

    it('預設funRemove: 主鍵值不能作為單一檔名者該項failed(固定訊息、不回顯), 不刪任何檔, 其他項照常刪除', async () => {
        let env = await start('remove', { files: [['keep.txt', 'keep-v1']] })
        fs.mkdirSync(`${env.fds.fdResult}/ok`)
        fs.writeFileSync(`${env.fds.fdResult}/ok/ok`, 'ok-old', 'utf8')
        let bad = idsBadRemove()
        let before = filesUnder(env)

        let r = await run(env, {
            funGetCurrent: async() => [...bad, 'ok'].map((id) => ({ id, hash: 'h' })),
        })

        assert.deepStrictEqual(r.res.msgCancel, '') //逐項失敗, 不取消本輪
        assert.deepStrictEqual(r.res.success, { add: ['keep.txt'], modify: [], remove: ['ok'] })
        assert.deepStrictEqual(sortFailed(r.res.failed), failedBad('remove', bad))
        assert.deepStrictEqual(r.evs.map((v) => v.msg), bad.map(() => msgKey))
        checkSentinels(env)
        assert.deepStrictEqual(filesUnder(env).sort(), [...before.filter((v) => v !== 'a/b/result/ok/ok'), 'a/b/result/keep.txt/keep.txt'].sort())
        assert.deepStrictEqual(readFiles(env.fds.fdDwStorage), [['keep.txt', 'keep-v1']])
    })

    for (let mode of ['add', 'modify']) {

        it(`預設fun${mode === 'add' ? 'Add' : 'Modify'}: 主鍵值不能作為單一檔名者該項failed(固定訊息), 不寫不刪任何檔, 其他項(含..起首之單一名稱)照常`, async () => {
            let env = await start(`write_${mode}`)
            let bad = idsAllBad()
            let good = ['ok.txt', '..name']
            let before = filesUnder(env)

            let r = await run(env, {
                funDownload: async() => {
                    for (let id of good) {
                        fs.writeFileSync(`${env.fds.fdDwStorageTemp}/${id}`, `new|${id}`, 'utf8')
                        fs.writeFileSync(`${env.fds.fdDwAttime}/${id}.json`, JSON.stringify({ id, hash: 'new' }), 'utf8')
                    }
                    return [...bad, ...good].map((id) => ({ id, hash: 'new' }))
                },
                funGetCurrent: async() => (mode === 'add' ? [] : [...bad, ...good].map((id) => ({ id, hash: 'old' }))),
            })

            assert.deepStrictEqual(r.res.msgCancel, '') //逐項失敗, 不取消本輪
            assert.deepStrictEqual([...r.res.success[mode]].sort(), [...good].sort())
            assert.deepStrictEqual(sortFailed(r.res.failed), failedBad(mode, bad))
            assert.deepStrictEqual(r.evs.map((v) => v.msg), bad.map(() => msgKeyBuilder))
            checkSentinels(env)
            assert.deepStrictEqual(filesUnder(env).sort(), [...before, 'a/b/result/..name/..name', 'a/b/result/ok.txt/ok.txt'].sort())
            assert.deepStrictEqual(fs.readFileSync(`${env.fds.fdResult}/ok.txt/ok.txt`, 'utf8'), 'new|ok.txt')
            assert.deepStrictEqual(fs.readFileSync(`${env.fds.fdResult}/..name/..name`, 'utf8'), 'new|..name')
        })

    }

    it('自給之funAdd、funModify不收到主鍵值不能作為單一檔名之項(列failed), 自給之funRemove照常收到', async () => {
        let env = await start('own')
        let calls = []
        let r = await run(env, {
            funDownload: async() => ['a/b', 'c/d', 'ok1', 'ok2'].map((id) => ({ id, hash: 'new' })),
            funGetCurrent: async() => ['c/d', 'ok2', 'e/f'].map((id) => ({ id, hash: 'old' })),
            funAdd: async(v) => calls.push(`add:${v.id}`),
            funModify: async(v) => calls.push(`modify:${v.id}`),
            funRemove: async(v) => calls.push(`remove:${v.id}`),
        })
        assert.deepStrictEqual([...calls].sort(), ['add:ok1', 'modify:ok2', 'remove:e/f'])
        assert.deepStrictEqual({ ...r.res, failed: sortFailed(r.res.failed) }, resOf({ add: ['ok1'], modify: ['ok2'], remove: ['e/f'], failed: [...failedBad('add', ['a/b']), ...failedBad('modify', ['c/d'])] }))
        assert.deepStrictEqual(r.evs.map((v) => v.msg), [msgKeyBuilder, msgKeyBuilder])
        checkSentinels(env)
    })

    //funDwOf, 自給之下載函數: 以各主鍵值之字串為檔名寫入暫存檔與hash檔(僅限writeIds所列), 回傳ids之清單
    let funDwOf = (env, ids, writeIds) => {
        return async() => {
            for (let id of writeIds) {
                fs.writeFileSync(`${env.fds.fdDwStorageTemp}/${id}`, `new|${id}`, 'utf8')
                fs.writeFileSync(`${env.fds.fdDwAttime}/${id}.json`, JSON.stringify({ id, hash: 'new' }), 'utf8')
            }
            return ids.map((id) => ({ id, hash: 'new' }))
        }
    }

    it('主鍵值不是非空字串或有限數字(空字串、null、undefined、NaN)者, 不論在下載清單或既有清單, 於比對階段取消該輪且不列入failed, 同輪其他項亦不處理, 不寫不刪任何檔', async () => {
        let env = await start('cancel')
        let before = filesUnder(env)
        let outs = []
        let wants = []
        for (let [name, id] of [['空字串', ''], ['null', null], ['undefined', undefined], ['NaN', NaN]]) {
            for (let side of ['下載清單', '既有清單']) {
                let isDw = side === '下載清單'
                let r = await run(env, {
                    funDownload: funDwOf(env, isDw ? [id, 'ok.txt'] : ['ok.txt'], ['ok.txt']),
                    funGetCurrent: async() => (isDw ? [] : [{ id, hash: 'old' }]),
                })
                outs.push({ name, side, res: r.res, events: r.evs.map((v) => v.event), files: filesUnder(env) })
                wants.push({ name, side, res: resOf({ msgCancel: 'error at proc-compare' }), events: ['proc-compare'], files: before })
            }
        }
        assert.deepStrictEqual(outs, wants)
        checkSentinels(env)
    })

    it('主鍵值為有限數字(0、1.5)者不取消該輪, 以其字串為檔名照常處理', async () => {
        let env = await start('number')
        let r = await run(env, {
            funDownload: funDwOf(env, [0, 1.5], [0, 1.5]),
            funGetCurrent: async() => [],
        })
        assert.deepStrictEqual(sortRes(r.res), resOf({ add: [0, 1.5] }))
        assert.deepStrictEqual([0, 1.5].map((id) => fs.readFileSync(`${env.fds.fdResult}/${id}/${id}`, 'utf8')), ['new|0', 'new|1.5'])
        checkSentinels(env)
    })

    it('搬移階段: 自給funGetCurrent之主鍵值不能作為單一檔名且刪除未成功時, 不以其組路徑還原(資料夾外之檔不刪不寫)', async () => {
        let env = await start('restore', { files: [['keep.txt', 'keep-v1']] })

        let r = await run(env, {
            funGetCurrent: async() => [{ id: '../x.txt', hash: 'h' }],
            funRemove: async() => {
                throw new Error('fail')
            },
        })

        assert.deepStrictEqual(r.res.failed, failedBad('remove', ['../x.txt']))
        assert.deepStrictEqual(r.errors.filter((v) => v.event === 'move-files-to-storage'), [])
        checkSentinels(env)
        assert.deepStrictEqual(readFiles(env.fds.fdDwStorage), [['keep.txt', 'keep-v1']])
    })

    it('比對索引: 不能作為單一檔名之主鍵值(含反斜線之本機舊檔)不寫fdDwAttime, 其他檔照常(非Windows)', async function() {
        if (isWin) {
            this.skip() //Windows之檔名不能含此類字元
        }
        let env = await start('hashWrite', { files: [['a.txt', 'a-v1']] })
        fs.writeFileSync(`${env.fds.fdDwStorage}/old\\name`, 'legacy', 'utf8')

        let r = await run(env, { useExpandOnOldFiles: true })

        assert.deepStrictEqual(sortRes(r.res), resOf({ add: ['a.txt'], same: 1 })) //增量模式併入本機舊檔(old\\name), 內容未變而計入相同
        assert.deepStrictEqual(fs.readdirSync(env.fds.fdDwAttime), ['a.txt.json'])
        checkSentinels(env)
    })

    it('搬移階段: 含反斜線之本機舊檔刪除未成功時仍保留於fdDwStorage(非Windows)', async function() {
        if (isWin) {
            this.skip()
        }
        let env = await start('legacyKeep', { files: [['a.txt', 'a-v1']] })
        fs.writeFileSync(`${env.fds.fdDwStorage}/old\\name`, 'legacy', 'utf8')

        let r = await run(env)

        assert.deepStrictEqual(r.res.failed, failedBad('remove', ['old\\name']))
        assert.deepStrictEqual(readFiles(env.fds.fdDwStorage), [['a.txt', 'a-v1'], ['old\\name', 'legacy']])
        checkSentinels(env)
    })

    it('刪除尾端為點或空白之主鍵值(及僅由點空白組成者)於Windows列failed, 其他平台照原名操作, 皆不影響名稱相近之他項與資料夾外之檔', async () => {
        let env = await start('literal')
        let ids = ['x', 'x.', 'x ', '.. ', '...']
        let r1 = await run(env, {
            funDownload: async() => {
                fs.writeFileSync(`${env.fds.fdDwStorageTemp}/x`, 'x-v1', 'utf8')
                return [{ id: 'x', hash: 'h' }]
            },
            funGetCurrent: async() => [],
        })
        assert.deepStrictEqual(r1.res.success.add, ['x'])

        //其餘名稱判為刪除, 其結果夾不存在
        let r2 = await run(env, {
            funDownload: async() => [{ id: 'x', hash: 'h' }],
            funGetCurrent: async() => ids.map((id) => ({ id, hash: 'h' })),
        })
        let idsOdd = ids.filter((id) => id !== 'x').sort()
        assert.deepStrictEqual([...r2.res.success.remove].sort(), isWin ? [] : idsOdd)
        assert.deepStrictEqual(sortFailed(r2.res.failed), isWin ? failedBad('remove', idsOdd) : [])
        assert.deepStrictEqual(readFiles(`${env.fds.fdResult}/x`), [['x', 'x-v1']])
        checkSentinels(env)
    })

    it('..起首之單一檔名於預設流程照常新增、變更與刪除', async () => {
        let env = await start('dotName', { files: [['..cfg.txt', 'v1'], ['b.txt', 'b1']] })
        let r1 = await run(env)
        assert.deepStrictEqual(sortRes(r1.res), resOf({ add: ['..cfg.txt', 'b.txt'] }))
        env.setFiles([['..cfg.txt', 'v2'], ['b.txt', 'b1']])
        let r2 = await run(env)
        assert.deepStrictEqual(sortRes(r2.res), resOf({ modify: ['..cfg.txt'], same: 1 }))
        assert.deepStrictEqual(fs.readFileSync(`${env.fds.fdResult}/..cfg.txt/..cfg.txt`, 'utf8'), 'v2')
        env.setFiles([['b.txt', 'b1']])
        let r3 = await run(env)
        assert.deepStrictEqual(sortRes(r3.res), resOf({ remove: ['..cfg.txt'], same: 1 }))
        assert.ok(!fs.existsSync(`${env.fds.fdResult}/..cfg.txt`))
        checkSentinels(env)
    })

    //withPlatform, 以platform取代process.platform執行fun(同步或非同步), 結束後還原
    let withPlatform = async(platform, fun) => {
        let des = Object.getOwnPropertyDescriptor(process, 'platform')
        Object.defineProperty(process, 'platform', { ...des, value: platform })
        try {
            return await fun()
        }
        finally {
            Object.defineProperty(process, 'platform', des)
        }
    }

    //acceptItem, 主鍵值經getFpItem組路徑之結果(供新建), 回傳是否組得路徑
    let acceptItem = (name, pm) => {
        return chkServerName.getFpItem(pm === path.win32 ? 'C:\\a\\r' : '/a/r', name, '', pm) !== null
    }

    //acceptPrev, 主鍵值經getFpItemPrev組路徑之結果(供刪除既有結果夾), 回傳是否組得路徑
    let acceptPrev = (name, platform) => {
        let pm = platform === 'win32' ? path.win32 : path.posix
        return chkServerName.getFpItemPrev(platform === 'win32' ? 'C:\\a\\r' : '/a/r', name, platform, pm) !== null
    }

    //idsStrict, 單一項目名稱而各平台皆不得新建者: 尾端點或空白、保留裝置名(含加副檔名者)、冒號、< > " | ? *與控制字元
    let idsStrict = ['aux.c', 'x.', 'x ', 'CON', 'nul.txt', '...', '.. ', 'ab:cd', 'a:b', 'C:', 'x:y:z', 'a<b', 'a>b', 'a"b', 'a|b', 'a?b', 'a*b', '?', '*', ...Array.from({ length: 31 }, (_, i) => `a${String.fromCharCode(i + 1)}b`)]

    it('規則R-PK-01: 要新建之主鍵值(字串化)於各執行環境同一規則: 拒空字串、.、..、含/、反斜線或NUL、冒號、< > " | ? *、控制字元、尾端點或空白與保留裝置名, 收一般名稱', async function() {
        for (let platform of ['win32', 'linux', 'darwin']) {
            await withPlatform(platform, () => {
                for (let pm of [path.win32, path.posix]) {
                    for (let name of ['', '.', '..', 'a/b', '../x', 'a\\b', 'a\u{0000}', ...idsStrict]) {
                        assert.ok(!acceptItem(name, pm), `${platform}須拒: ${JSON.stringify(name)}`)
                    }
                    //非字串之主鍵值先字串化
                    for (let name of ['a.txt', '..name', '.x', 'x..y', 'del\u{007F}', 'a#&+=@!,[]{}()^`', 5, undefined, null]) {
                        assert.ok(acceptItem(name, pm), `${platform}須收: ${JSON.stringify(name) || String(name)}`)
                    }
                }
            })
        }
    })

    it('規則R-PK-01: 刪除既有結果夾之主鍵值判準依平台: 非Windows收a:b、x.、nul.txt等現已不能新建者, Windows拒之', function() {
        for (let platform of ['win32', 'linux', 'darwin']) {
            for (let name of ['', '.', '..', 'a/b', '../x', 'a\\b', 'a\u{0000}']) {
                assert.ok(!acceptPrev(name, platform), `${platform}須拒: ${JSON.stringify(name)}`)
            }
            //非字串之主鍵值先字串化
            for (let name of ['a.txt', '..name', '.x', 'x..y', 'del\u{007F}', 'a#&+=@!,[]{}()^`', 5, undefined, null]) {
                assert.ok(acceptPrev(name, platform), `${platform}須收: ${JSON.stringify(name) || String(name)}`)
            }
        }
        for (let name of idsStrict) {
            assert.ok(!acceptPrev(name, 'win32'), `win32須拒: ${JSON.stringify(name)}`)
            assert.ok(acceptPrev(name, 'linux') && acceptPrev(name, 'darwin'), `非Windows須收: ${JSON.stringify(name)}`)
        }
    })

    it('預設funRemove以平台判準認定既有結果夾: 執行環境非Windows時a?b照常刪除, Windows列failed', async function() {
        for (let [platform, exp] of [['linux', resOf({ remove: ['a?b'], same: 1 })], ['win32', resOf({ failed: failedBad('remove', ['a?b']), same: 1 })]]) {
            let env = await start(`prev-${platform}`)
            fs.writeFileSync(`${env.fds.fdDwStorage}/keep.txt`, 'keep-v1', 'utf8')
            let opt = {
                funDownload: async() => [{ id: 'keep.txt', hash: 'h' }],
                funGetCurrent: async() => [{ id: 'keep.txt', hash: 'h' }, { id: 'a?b', hash: 'h' }],
            }
            //只於逐項刪除期間取代執行環境, 其餘階段照本機平台
            let des = Object.getOwnPropertyDescriptor(process, 'platform')
            let r = null
            try {
                r = await run(env, opt, (v) => {
                    if (v.event === 'proc-remove-callfun-remove' && v.msg === 'start...') {
                        Object.defineProperty(process, 'platform', { ...des, value: platform })
                    }
                    if (v.event === 'move-files-to-storage' && v.msg === 'start...') {
                        Object.defineProperty(process, 'platform', des)
                    }
                })
            }
            finally {
                Object.defineProperty(process, 'platform', des)
            }
            assert.deepStrictEqual(r.res, exp, platform)
            checkSentinels(env)
        }
    })

    it('非Windows: 舊版寫入之a:b於伺服器仍列出時沿用(不重新下載), 不再列出時連同結果夾刪除', async function() {
        if (isWin) {
            this.skip() //Windows之a:b為資料流寫法, 不能建立此檔
        }
        let env = await start('legacyColon', { files: [['a.txt', 'a-v1'], ['a:b', 'srv-v2']] })
        fs.writeFileSync(`${env.fds.fdDwStorage}/a:b`, 'legacy', 'utf8')
        fs.mkdirSync(`${env.fds.fdResult}/a:b`)
        fs.writeFileSync(`${env.fds.fdResult}/a:b/a:b`, 'legacy', 'utf8')

        let r1 = await run(env)
        assert.deepStrictEqual(sortRes(r1.res), resOf({ add: ['a.txt'], same: 1 }))
        assert.deepStrictEqual(readFiles(env.fds.fdDwStorage), [['a.txt', 'a-v1'], ['a:b', 'legacy']])
        assert.deepStrictEqual(readFiles(`${env.fds.fdResult}/a:b`), [['a:b', 'legacy']])

        env.setFiles([['a.txt', 'a-v1']])
        let r2 = await run(env)
        assert.deepStrictEqual(sortRes(r2.res), resOf({ remove: ['a:b'], same: 1 }))
        assert.deepStrictEqual(readFiles(env.fds.fdDwStorage), [['a.txt', 'a-v1']])
        assert.ok(!fs.existsSync(`${env.fds.fdResult}/a:b`), '結果夾須已刪除')
        checkSentinels(env)
    })

    it('規則R-PK-01: isCreatable於Windows拒尾端點或空白與保留裝置名(既有此類檔仍為isLocalName所收), 其他平台不拒', function() {
        let { isCreatable, isLocalName } = chkServerName
        for (let name of ['aux.c', 'x.', 'x ', 'CON', 'nul.txt', '...']) {
            assert.ok(!isCreatable(name, 'win32') && isLocalName(name, 'win32'), `win32須拒而為既有檔所收: ${JSON.stringify(name)}`)
            assert.ok(isCreatable(name, 'linux') && isCreatable(name, 'darwin'), `非Windows須收: ${JSON.stringify(name)}`)
        }
        for (let name of ['a.txt', '..name', 'x..y']) {
            assert.ok(isCreatable(name, 'win32') && isCreatable(name, 'linux'), `各平台須收: ${name}`)
        }
        assert.ok(isCreatable('a\\b', 'linux'), '非Windows含反斜線之舊檔名照常複製')
    })

    it('規則R-PK-01: isLocalName於Windows不拒尾端點或空白與保留裝置名(且須為字串), 其他平台另收含反斜線之舊檔名且不套Windows字元限制', function() {
        let { isLocalName } = chkServerName
        for (let name of ['', '.', '..', 'a/b', '../x', 'a\u{0000}', undefined, null, 5, true, ['a']]) {
            assert.ok(!isLocalName(name, 'win32') && !isLocalName(name, 'linux'), `須拒: ${JSON.stringify(name) || String(name)}`)
        }
        for (let name of ['a\\b', '..\\x']) {
            assert.ok(!isLocalName(name, 'win32'), `win32須拒${name}`)
            assert.ok(isLocalName(name, 'linux'), `linux須收${name}`)
        }
        for (let name of ['x:y', 'a<b', 'a>b', 'a"b', 'a|b', 'a?b', 'a*b', 'a\u{0001}b', 'a\tb', 'a\u{001F}b']) {
            assert.ok(!isLocalName(name, 'win32'), `win32須拒: ${JSON.stringify(name)}`)
            assert.ok(isLocalName(name, 'linux') && isLocalName(name, 'darwin'), `非Windows須收: ${JSON.stringify(name)}`)
        }
        for (let name of ['a', '...', 'aux.c', 'CON', 'x.', 'x ', 'del\u{007F}']) {
            assert.ok(isLocalName(name, 'win32') && isLocalName(name, 'linux'), `各平台須收: ${JSON.stringify(name)}`)
        }
    })

    it('規則R-PK-01: getFpLocal於Windows拒含不允許字元者(不組路徑), 其他平台照組', function() {
        let { getFpLocal } = chkServerName
        for (let name of ['a?b', 'x*', 'a\tb', 'ab:cd']) {
            assert.deepStrictEqual(getFpLocal('C:\\a\\r', name, 'win32', path.win32), null)
            assert.deepStrictEqual(getFpLocal('/a/r', name, 'linux', path.posix), `/a/r/${name}`)
        }
    })

    it('規則R-PK-01: getFpItem、getFpItemPrev與getFpLocal回傳核對通過之資料夾內絕對路徑(副檔名接於名稱後, 檢查對象為主鍵值本身), 主鍵值先字串化, 不合者回null', function() {
        let { getFpItem, getFpItemPrev, getFpLocal } = chkServerName
        assert.deepStrictEqual(getFpLocal('/a/r', 'a\\b', 'linux', path.posix), '/a/r/a\\b')
        assert.deepStrictEqual(getFpLocal('/a/r', '..\\x', 'linux', path.posix), '/a/r/..\\x') //反斜線於此為檔名字元, 落點亦須以同一路徑模組判定
        assert.deepStrictEqual(getFpLocal('/a/r', '..', 'linux', path.posix), null)
        assert.deepStrictEqual(getFpLocal('C:\\a\\r', '..\\x', 'win32', path.win32), null)
        assert.deepStrictEqual(getFpLocal('C:\\a\\r', 5, 'win32', path.win32), 'C:\\a\\r\\5')
        assert.deepStrictEqual(getFpItem('C:\\a\\r', 'id1', '', path.win32), 'C:\\a\\r\\id1')
        assert.deepStrictEqual(getFpItem('C:\\a\\r', 'id1', '.json', path.win32), 'C:\\a\\r\\id1.json')
        assert.deepStrictEqual(getFpItem('/a/r', 5, '', path.posix), '/a/r/5')
        assert.deepStrictEqual(getFpItem('/a/r', ['x'], '', path.posix), '/a/r/x')
        assert.deepStrictEqual(getFpItem('/a/r', '..', '.json', path.posix), null) //'...json'雖可為檔名, 主鍵值'..'不可
        assert.deepStrictEqual(getFpItem('/a/r', '', '.json', path.posix), null)
        assert.deepStrictEqual(getFpItem('/a/r', ['..'], '', path.posix), null)
        assert.deepStrictEqual(getFpItem('C:\\a\\r', 'D:x', '', path.win32), null)
        assert.deepStrictEqual(getFpItem('./rel', 'a'), path.resolve('./rel', 'a'))
        assert.deepStrictEqual(getFpItemPrev('/a/r', 'a:b', 'linux', path.posix), '/a/r/a:b')
        assert.deepStrictEqual(getFpItemPrev('/a/r', 5, 'linux', path.posix), '/a/r/5')
        assert.deepStrictEqual(getFpItemPrev('C:\\a\\r', 'id1', 'win32', path.win32), 'C:\\a\\r\\id1')
        assert.deepStrictEqual(getFpItemPrev('C:\\a\\r', 'D:x', 'linux', path.win32), null) //名稱層放行而解析到他磁碟者, 由落點層擋下
        assert.deepStrictEqual(getFpItemPrev('./rel', 'a'), path.resolve('./rel', 'a'))
    })

})
