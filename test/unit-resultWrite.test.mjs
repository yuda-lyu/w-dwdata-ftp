import fs from 'fs'
import path from 'path'
import { mock } from 'node:test'
import assert from 'assert'
import w from 'wsemi'
import { setup, run, resOf, failedOf, sortRes, readFiles, readIds, md5Str } from './lib/wdEnv.mjs'


//規格(sgud/rule/rulebook_fs.md之R-FSE-04): 預設funAdd與funModify先寫新結果(結果夾內暫存檔再改名取代), 成功後才移除結果夾內其他項目;
//寫入(含中途)失敗時既有結果逐位元組不變、該項failed、不進fdDwCurrent, 不留暫存檔; 改名遇占用類錯誤重試, 其他錯誤不重試; 結果夾為連結者該項failed
describe('resultWrite', function() {

    let isWin = process.platform === 'win32'
    let fdRoot = './test/_tmp/resultWrite'

    let msgReplace = 'can not replace the result file'

    let envs = []
    let mocks = []
    afterEach(async() => {
        for (let m of mocks.splice(0)) {
            m.restore()
        }
        for (let env of envs.splice(0)) {
            await env.clean()
        }
    })
    after(() => {
        w.fsDeleteFolder(fdRoot)
    })

    let start = async(tag, files) => {
        let env = await setup(`${fdRoot}/${tag}`, { files })
        envs.push(env)
        return env
    }

    //prepare, 第1輪成功後於a.txt結果夾放置舊檔與子資料夾(模擬殘留), 伺服器a.txt改為第2版
    let prepare = async(tag) => {
        let env = await start(tag, [['a.txt', 'a-v1'], ['b.txt', 'b-v1']])
        await run(env)
        let fd = `${env.fds.fdResult}/a.txt`
        fs.writeFileSync(`${fd}/stale.txt`, 'stale', 'utf8')
        fs.mkdirSync(`${fd}/sub`)
        fs.writeFileSync(`${fd}/sub/deep.txt`, 'deep', 'utf8')
        env.setFiles([['a.txt', 'a-v2'], ['b.txt', 'b-v2']])
        env.fd = fd
        return env
    }

    let oldFiles = [['a.txt', 'a-v1'], ['stale.txt', 'stale'], ['sub/deep.txt', 'deep']]

    //checkFailed, a.txt之變更失敗: 其他項照常, 舊結果不變, 不留暫存檔, a.txt之索引與儲存維持前次
    let checkFailed = (env, r, msg) => {
        assert.deepStrictEqual(sortRes(r.res), resOf({ modify: ['b.txt'], failed: [failedOf('modify', 'a.txt')] }))
        assert.deepStrictEqual(r.evs, [{ event: 'proc-diff-callfun-modify', id: 'a.txt', msg }])
        assert.deepStrictEqual(readFiles(env.fd), oldFiles)
        assert.deepStrictEqual(fs.readdirSync(env.fd).sort(), ['a.txt', 'stale.txt', 'sub'])
        assert.deepStrictEqual(readFiles(env.fds.fdDwStorage), [['a.txt', 'a-v1'], ['b.txt', 'b-v2']])
        assert.deepStrictEqual(JSON.parse(readFiles(env.fds.fdDwCurrent)[0][1]), { id: 'a.txt', hash: md5Str('a-v1') })
    }

    //checkSuccess, 重試後成功: 結果夾只剩新結果
    let checkSuccess = async(env) => {
        let r = await run(env)
        assert.deepStrictEqual(sortRes(r.res), resOf({ modify: ['a.txt'], same: 1 }))
        assert.deepStrictEqual(fs.readdirSync(env.fd), ['a.txt'])
        assert.deepStrictEqual(readFiles(env.fd), [['a.txt', 'a-v2']])
    }

    //isInFolder, 路徑fp之上層是否為資料夾fd
    let isInFolder = (fp, fd) => {
        return typeof fp === 'string' && path.resolve(path.dirname(fp)) === path.resolve(fd)
    }

    //mockMethod, 以impl取代fs[name], 回傳呼叫次數
    let mockMethod = (name, impl) => {
        let ori = fs[name]
        let hit = { n: 0 }
        let m = mock.method(fs, name, function(...args) {
            return impl.call(this, ori, hit, args)
        })
        mocks.push({ restore: () => m.mock.restore() })
        return hit
    }

    it('預設funModify寫新結果中途失敗(部分寫入後ENOSPC)時, 舊結果逐位元組不變且不留暫存檔; 排除後下輪只剩新結果', async () => {
        let env = await prepare('copyFail')
        let hit = mockMethod('copyFileSync', function(ori, h, args) {
            if (isInFolder(args[1], env.fd)) {
                h.n++
                fs.writeFileSync(args[1], 'PART', 'utf8')
                let err = new Error(`ENOSPC: mock failure, copyfile '${args[1]}'`)
                err.code = 'ENOSPC'
                throw err
            }
            return ori.apply(this, args)
        })

        let r = await run(env)
        assert.deepStrictEqual(hit.n, 1)
        checkFailed(env, r, 'can not copy the downloaded file to the result folder')

        mocks.splice(0).forEach((m) => m.restore())
        await checkSuccess(env)
    })

    it('改名取代持續被占用(EPERM)時重試3次後該項failed, 舊結果不變且不留暫存檔', async () => {
        let env = await prepare('renameBusy')
        let hit = mockMethod('renameSync', function(ori, h, args) {
            if (path.resolve(args[1]) === path.resolve(`${env.fd}/a.txt`)) {
                h.n++
                let err = new Error(`EPERM: mock failure, rename '${args[1]}'`)
                err.code = 'EPERM'
                throw err
            }
            return ori.apply(this, args)
        })

        let r = await run(env)
        assert.deepStrictEqual(hit.n, 4)
        checkFailed(env, r, msgReplace)

        mocks.splice(0).forEach((mm) => mm.restore())
        await checkSuccess(env)
    })

    for (let code of ['EBUSY', 'EACCES', 'EPERM']) {

        it(`改名取代暫時被占用(一次${code})時重試成功`, async () => {
            let env = await prepare(`renameOnce_${code}`)
            let hit = mockMethod('renameSync', function(ori, h, args) {
                if (path.resolve(args[1]) === path.resolve(`${env.fd}/a.txt`) && h.n === 0) {
                    h.n++
                    let err = new Error(`${code}: mock failure, rename '${args[1]}'`)
                    err.code = code
                    throw err
                }
                return ori.apply(this, args)
            })

            let r = await run(env)
            assert.deepStrictEqual(hit.n, 1)
            assert.deepStrictEqual(sortRes(r.res), resOf({ modify: ['a.txt', 'b.txt'] }))
            assert.deepStrictEqual(readFiles(env.fd), [['a.txt', 'a-v2']])
        })

    }

    it('改名取代遇非占用類錯誤(EXDEV)時不重試, 該項failed', async () => {
        let env = await prepare('renameOther')
        let hit = mockMethod('renameSync', function(ori, h, args) {
            if (path.resolve(args[1]) === path.resolve(`${env.fd}/a.txt`)) {
                h.n++
                let err = new Error(`EXDEV: mock failure, rename '${args[1]}'`)
                err.code = 'EXDEV'
                throw err
            }
            return ori.apply(this, args)
        })

        let r = await run(env)
        assert.deepStrictEqual(hit.n, 1)
        checkFailed(env, r, msgReplace)
    })

    it('預設funAdd遇結果夾殘留舊檔: 寫入失敗時舊檔不變, 成功後只剩新結果', async () => {
        let env = await start('addStale', [['a.txt', 'a-v1']])
        let fd = `${env.fds.fdResult}/a.txt`
        fs.mkdirSync(`${fd}/sub`, { recursive: true })
        fs.writeFileSync(`${fd}/a.txt`, 'a-v0', 'utf8')
        fs.writeFileSync(`${fd}/stale.txt`, 'stale', 'utf8')
        fs.writeFileSync(`${fd}/sub/deep.txt`, 'deep', 'utf8')
        mockMethod('renameSync', function(ori, h, args) {
            if (path.resolve(args[1]) === path.resolve(`${fd}/a.txt`)) {
                let err = new Error('EXDEV: mock failure')
                err.code = 'EXDEV'
                throw err
            }
            return ori.apply(this, args)
        })

        let r1 = await run(env)
        assert.deepStrictEqual(r1.res.failed, [failedOf('add', 'a.txt')])
        assert.deepStrictEqual(readFiles(fd), [['a.txt', 'a-v0'], ['stale.txt', 'stale'], ['sub/deep.txt', 'deep']])
        assert.deepStrictEqual(fs.readdirSync(fd).sort(), ['a.txt', 'stale.txt', 'sub'])

        mocks.splice(0).forEach((mm) => mm.restore())
        let r2 = await run(env)
        assert.deepStrictEqual(sortRes(r2.res), resOf({ add: ['a.txt'] }))
        assert.deepStrictEqual(fs.readdirSync(fd), ['a.txt'])
        assert.deepStrictEqual(readFiles(fd), [['a.txt', 'a-v1']])
    })

    it('下載檔不存在(自給funDownload未產出)時該項failed且舊結果不變', async () => {
        let env = await prepare('noSource')

        let r = await run(env, {
            funDownload: async() => [{ id: 'a.txt', hash: 'new' }],
            funGetCurrent: async() => [{ id: 'a.txt', hash: 'old' }],
        })

        assert.deepStrictEqual(r.res.failed, [failedOf('modify', 'a.txt')])
        assert.deepStrictEqual(r.evs, [{ event: 'proc-diff-callfun-modify', id: 'a.txt', msg: 'can not copy the downloaded file to the result folder' }])
        assert.deepStrictEqual(readFiles(env.fd), oldFiles)
    })

    it('結果夾內之連結項目於成功後只移除連結本身, 連結目標之檔不變', async () => {
        let env = await prepare('innerLink')
        let fdOut = `${env.fdSbx}/outside`
        fs.mkdirSync(fdOut)
        fs.writeFileSync(`${fdOut}/keep.txt`, 'keep', 'utf8')
        fs.symlinkSync(path.resolve(fdOut), path.resolve(`${env.fd}/ln`), 'junction')

        let r = await run(env)

        assert.deepStrictEqual(sortRes(r.res), resOf({ modify: ['a.txt', 'b.txt'] }))
        assert.deepStrictEqual(fs.readdirSync(env.fd), ['a.txt'])
        assert.deepStrictEqual(readFiles(fdOut), [['keep.txt', 'keep']])
    })

    it('結果夾本身為連結資料夾時該項failed, 不寫入亦不刪除連結目標之檔', async () => {
        let env = await start('linkResult', [['a.txt', 'a-v1']])
        let fdOut = `${env.fdSbx}/outside`
        fs.mkdirSync(fdOut)
        fs.writeFileSync(`${fdOut}/old.txt`, 'old', 'utf8')
        let fdLink = `${env.fds.fdResult}/a.txt`
        fs.symlinkSync(path.resolve(fdOut), path.resolve(fdLink), 'junction')
        try {
            let r = await run(env)
            assert.deepStrictEqual(r.res.failed, [failedOf('add', 'a.txt')])
            assert.deepStrictEqual(r.evs, [{ event: 'proc-add-callfun-add', id: 'a.txt', msg: 'can not create the result folder' }])
            assert.deepStrictEqual(readFiles(fdOut), [['old.txt', 'old']])
        }
        finally {
            //先移除連結本身(不跟隨), Windows之junction以rmdir移除, 其他平台之符號連結以unlink移除
            if (isWin) {
                fs.rmdirSync(fdLink)
            }
            else {
                fs.unlinkSync(fdLink)
            }
        }
    })

    it('新結果之檔名位置為資料夾時該項failed, 該資料夾保留且不留暫存檔', async () => {
        let env = await start('dirAtName', [['a.txt', 'a-v1']])
        let fd = `${env.fds.fdResult}/a.txt`
        fs.mkdirSync(`${fd}/a.txt`, { recursive: true })
        fs.writeFileSync(`${fd}/a.txt/inside.txt`, 'inside', 'utf8')

        let r = await run(env)

        assert.deepStrictEqual(r.res.failed, [failedOf('add', 'a.txt')])
        assert.deepStrictEqual(r.evs.map((v) => v.msg), [msgReplace])
        assert.deepStrictEqual(fs.readdirSync(fd), ['a.txt'])
        assert.deepStrictEqual(readFiles(fd), [['a.txt/inside.txt', 'inside']])
    })

    it('列舉名稱與寫入名稱大小寫不同(同一檔)時不移除新結果(Windows)', async function() {
        if (!isWin) {
            this.skip() //僅不分大小寫之檔案系統上兩名稱為同一檔
        }
        let env = await prepare('listCase')
        let hit = mockMethod('readdirSync', function(ori, h, args) {
            let r = ori.apply(this, args)
            if (typeof args[0] === 'string' && path.resolve(args[0]) === path.resolve(env.fd) && args.length === 1) {
                h.n++
                return r.map((v) => (v === 'a.txt' ? 'A.TXT' : v))
            }
            return r
        })

        let r = await run(env)

        assert.ok(hit.n >= 1, '替身須實際被呼叫')
        assert.deepStrictEqual(sortRes(r.res), resOf({ modify: ['a.txt', 'b.txt'] }))
        mocks.splice(0).forEach((m) => m.restore())
        assert.deepStrictEqual(readFiles(env.fd), [['a.txt', 'a-v2']])
    })

    it('暫存檔位於結果夾內, 檔名為_result-、行程代碼、時刻與6碼亂數(36進位)而不取自主鍵值, 不與同時寫入之他行程相同', async () => {
        let env = await prepare('tempName')
        let names = []
        mockMethod('copyFileSync', function(ori, h, args) {
            if (isInFolder(args[1], env.fd)) {
                names.push(path.basename(args[1]))
            }
            return ori.apply(this, args)
        })
        //rnds, 本輪取得之亂數(照用原值, 只記錄)
        let rnds = []
        let oriRandom = Math.random
        let m = mock.method(Math, 'random', () => {
            let r = oriRandom()
            rnds.push(r)
            return r
        })
        mocks.push({ restore: () => m.mock.restore() })

        let t0 = Date.now()
        let r = await run(env)
        let t1 = Date.now()

        assert.deepStrictEqual(sortRes(r.res), resOf({ modify: ['a.txt', 'b.txt'] }))
        assert.deepStrictEqual(names.length, 1)
        let s = /^_result-(\d+)-([0-9a-z]+)-([0-9a-z]+)\.tmp$/.exec(names[0])
        assert.ok(s !== null, names[0])
        assert.deepStrictEqual(Number(s[1]), process.pid)
        let t = parseInt(s[2], 36)
        assert.ok(t >= t0 && t <= t1, '第2段須為寫入當下之時刻')
        assert.ok(rnds.some((v) => v.toString(36).slice(2, 8) === s[3]), '第3段須為亂數之36進位前6碼')
    })

    it('既有結果檔為唯讀時仍以新結果取代(不改其內容, 唯讀屬性不使該項一直失敗)', async () => {
        let env = await prepare('readonly')
        fs.chmodSync(`${env.fd}/a.txt`, 0o444)

        let r = await run(env)

        assert.deepStrictEqual(sortRes(r.res), resOf({ modify: ['a.txt', 'b.txt'] }))
        assert.deepStrictEqual(readFiles(env.fd), [['a.txt', 'a-v2']])
    })

    it('檔案系統不提供檔案識別(ino為0)時, 以不分大小寫之名稱認定同一檔, 不移除新結果(Windows)', async function() {
        if (!isWin) {
            this.skip()
        }
        let env = await prepare('noIno')
        let hitDir = mockMethod('readdirSync', function(ori, h, args) {
            let r = ori.apply(this, args)
            if (typeof args[0] === 'string' && path.resolve(args[0]) === path.resolve(env.fd) && args.length === 1) {
                h.n++
                return r.map((v) => (v === 'a.txt' ? 'A.TXT' : v))
            }
            return r
        })
        mockMethod('lstatSync', function(ori, h, args) {
            let st = ori.apply(this, args)
            if (typeof args[0] === 'string' && path.resolve(path.dirname(args[0])) === path.resolve(env.fd) && args[1] && args[1].bigint === true) {
                h.n++
                st.ino = 0n
            }
            return st
        })

        let r = await run(env)

        assert.ok(hitDir.n >= 1, '替身須實際被呼叫')
        assert.deepStrictEqual(sortRes(r.res), resOf({ modify: ['a.txt', 'b.txt'] }))
        mocks.splice(0).forEach((m) => m.restore())
        assert.deepStrictEqual(readFiles(env.fd), [['a.txt', 'a-v2']])
    })

    it('索引檔名<主鍵值>.json恰為檔名上限255字時仍可寫入(暫存檔名不取自主鍵值), 多1字者列failed', async () => {
        let env = await start('longId', [])
        let id = `${'n'.repeat(246)}.txt` //250字, 加任何超過5字之尾碼即超過檔名上限255
        let idOver = `${'m'.repeat(247)}.txt` //251字, 其索引檔名為256字

        let r = await run(env, {
            funDownload: async() => {
                fs.writeFileSync(`${env.fds.fdDwStorageTemp}/${id}`, 'long', 'utf8')
                fs.writeFileSync(`${env.fds.fdDwStorageTemp}/z.txt`, 'z', 'utf8')
                return [{ id, hash: 'h' }, { id: idOver, hash: 'h' }]
            },
            funGetCurrent: async() => [],
        })

        assert.deepStrictEqual(r.res, resOf({ add: [id], failed: [failedOf('add', idOver)] }))
        assert.deepStrictEqual(fs.readdirSync(`${env.fds.fdResult}/${id}`), [id])
        assert.deepStrictEqual(fs.readFileSync(`${env.fds.fdResult}/${id}/${id}`, 'utf8'), 'long')
        assert.deepStrictEqual(readIds(env.fds.fdDwCurrent), [])
    })

})
