import fs from 'fs'
import path from 'path'
import { mock } from 'node:test'
import assert from 'assert'
import w from 'wsemi'
import downloadFiles from '../src/downloadFiles.mjs'
import { setup, run, resOf, failedOf, sortRes, readFiles, readIds, md5Str, mockFs } from './lib/wdEnv.mjs'


//規格(sgud/rule/rulebook_download.md之R-DL-13、rulebook_task.md之R-WD-03、R-WD-07、R-WD-08):
//1. 一次列舉內完全相同之名稱(含FTP列表解析修剪首尾空白後相同者)只下載一次, 後次不會刪掉前次成功之檔
//2. 名稱__proto__等任意字串之檔, 未處理成功者不搬入fdDwStorage且下輪重試
//3. Windows上伺服器跨輪僅改檔名大小寫(同一本機檔): 增量模式沿用本機既有檔名(視為同一檔之變更或未變更, 不重複判為新增);
//   全量模式下載失敗者以原名沿用前次檔案, 未處理成功之新增不以僅大小寫不同之舊檔當前次檔案, 未處理成功之刪除保留原名舊檔;
//   是否同一本機檔由本機檔案系統認定
//4. 本輪清單內逐字元轉小寫後相同之兩個id, 各平台皆只處理清單較前者, 較後者每輪列failed(w-dwdata-builder之判定, 不問檔案系統)
describe('nameIdentity', function() {

    let isWin = process.platform === 'win32'
    let fdRoot = './test/_tmp/nameIdentity'

    //envs, mocks, 各測試結束後清理與還原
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

    let start = async(tag, o = {}) => {
        let env = await setup(`${fdRoot}/${tag}`, o)
        envs.push(env)
        return env
    }

    let mockFail = (name, fp, code) => {
        let m = mockFs(name, fp, code)
        mocks.push(m)
        return m
    }

    //mockRename, 令fs.renameSync於來源恰為fpFrom('from')或目標恰為fpTo('to')時拋出代碼code之錯誤, 其餘委託原函數; segs為須失敗之段, times為各段之拋錯次數上限
    //比對區分大小寫(僅大小寫不同之兩名於此為不同段); 以單一替身涵蓋兩段, 避免對同一方法疊加替身時之還原順序問題
    let mockRename = (fpFrom, fpTo, segs, code, times = Infinity) => {
        let ori = fs.renameSync
        let hits = { from: 0, to: 0 }
        let m = mock.method(fs, 'renameSync', function(...args) {
            let seg = ''
            if (path.resolve(String(args[0])) === path.resolve(fpFrom)) {
                seg = 'from'
            }
            else if (path.resolve(String(args[1])) === path.resolve(fpTo)) {
                seg = 'to'
            }
            if (segs.includes(seg) && hits[seg] < times) {
                hits[seg]++
                let err = new Error(`${code}: mock failure, rename '${args[0]}' -> '${args[1]}'`)
                err.code = code
                throw err
            }
            return ori.apply(this, args)
        })
        let r = { restore: () => m.mock.restore(), hits }
        mocks.push(r)
        return r
    }

    //virtualOf
    let virtualOf = (name, content, o = {}) => {
        return { name, content, ...o }
    }

    //dw, 執行downloadFiles並蒐集srLog與onTrace, onTrace為事件同步之回調
    let dw = async(env, onTrace = null) => {
        let logs = []
        let trace = []
        let r = { logs, trace }
        await downloadFiles(env.st, env.fds.fdDwStorageTemp, {
            retry: 0,
            retryInterval: 10,
            srLog: {
                info: (v) => logs.push({ type: 'info', ...v }),
                error: (v) => logs.push({ type: 'error', ...v }),
            },
            onTrace: (e) => {
                trace.push(e)
                if (onTrace !== null) {
                    onTrace(e)
                }
            },
        })
            .then((res) => {
                r.settled = 'resolved'
                r.res = res
            })
            .catch((err) => {
                r.settled = 'rejected'
                r.msg = w.getErrorMessage(err)
                r.errFailed = err.failed
            })
        return r
    }

    let dupMsg = 'duplicate names in the listing are downloaded once'

    //msgKeyBuilder, w-dwdata-builder拒絕新增、變更項之固定訊息
    let msgKeyBuilder = 'invalid primary key value: must be a single file or folder name'

    //--- 乙: 一次列舉出現兩個同名

    for (let transportation of ['SFTP', 'FTP']) {

        //FTP之列表解析修剪名稱首尾之空白, 故尾端帶空白之名稱與原名相同
        let second = transportation === 'FTP' ? 'dup.txt ' : 'dup.txt'

        it(`downloadFiles(${transportation}): 一次列舉出現兩個同名時只下載一次, 第1次成功之檔不因後次失敗被刪除, 結果一致`, async () => {
            let env = await start(`dup_${transportation}`, { transportation, files: [['a.txt', 'a-v1']] })
            env.srv.setFault({ virtual: [virtualOf('dup.txt', 'dup-v1'), virtualOf(second, 'dup-v1')] })

            let r = await dw(env, (e) => {
                //第1次成功之當下(事件同步)令其後之下載皆失敗
                if (e.type === 'done' && e.name === 'dup.txt') {
                    env.srv.setFault({ virtual: [virtualOf('dup.txt', 'dup-v1', { fail: true }), virtualOf(second, 'dup-v1', { fail: true })] })
                }
            })

            assert.ok(r.settled === 'resolved', `須resolve, 但為${r.settled}: ${r.msg}`)
            assert.deepStrictEqual(r.res.failed, [])
            assert.deepStrictEqual(r.res.files.map((v) => v.name).sort(), ['a.txt', 'dup.txt'])
            assert.deepStrictEqual(readFiles(env.fds.fdDwStorageTemp), [['a.txt', 'a-v1'], ['dup.txt', 'dup-v1']])
            assert.deepStrictEqual(r.trace.filter((e) => e.type === 'attempt' && e.name === 'dup.txt').length, 1)
            assert.deepStrictEqual(r.trace.filter((e) => e.type === 'ls').map((e) => e.num), [2])
            assert.deepStrictEqual(r.logs.filter((v) => v.msg === dupMsg), [{ type: 'info', event: 'ftp.syncToLocal', length: 1, msg: dupMsg }])
        })

        it(`downloadFiles(${transportation}): 重複列舉之名稱全部失敗時整輪失敗, failed與訊息之檔數以不重複之名稱計`, async () => {
            let env = await start(`dupFail_${transportation}`, { transportation })
            env.srv.setFault({ virtual: [virtualOf('dup.txt', 'dup-v1', { fail: true }), virtualOf(second, 'dup-v1', { fail: true })] })

            let r = await dw(env)

            assert.ok(r.settled === 'rejected', `須reject, 但為${r.settled}`)
            assert.ok(r.msg.startsWith('all 1 files failed to download: '), r.msg)
            assert.deepStrictEqual(r.errFailed.map((v) => [v.name, v.attempts]), [['dup.txt', 1]])
            assert.deepStrictEqual(readFiles(env.fds.fdDwStorageTemp), [])
        })

    }

    it('downloadFiles(SFTP): 沒有重複名稱時不記錄重複列舉', async () => {
        let env = await start('noDup', { files: [['a.txt', 'a-v1'], ['b.txt', 'b-v1']] })
        let r = await dw(env)
        assert.ok(r.settled === 'resolved', r.msg)
        assert.ok(r.logs.every((v) => v.msg !== dupMsg))
    })

    it('downloadFiles(SFTP): 重複之不合名稱只列入failed一次', async () => {
        let env = await start('dupInvalid', { files: [['a.txt', 'a-v1']] })
        env.srv.setFault({ virtual: [virtualOf('../x.txt', 'x'), virtualOf('../x.txt', 'x')] })
        let r = await dw(env)
        assert.ok(r.settled === 'resolved', r.msg)
        assert.deepStrictEqual(r.res.failed.map((v) => v.name), [''])
        assert.deepStrictEqual(r.trace.filter((e) => e.type === 'reject').map((e) => e.num), [1])
    })

    //--- 丙: 名稱__proto__

    for (let useExpandOnOldFiles of [false, true]) {

        it(`WDwdataFtp(${useExpandOnOldFiles ? '增量' : '全量'}模式): 名稱__proto__之檔處理失敗時不搬入fdDwStorage且下輪重試, 成功後不再重複處理亦不被移除`, async () => {
            let env = await start(`proto_${useExpandOnOldFiles}`, { files: [['a.txt', 'a-v1']] })
            let pv = (content) => virtualOf('__proto__', content)
            env.srv.setFault({ virtual: [pv('p-v1')] })
            let removed = []
            let opt = { useExpandOnOldFiles, funRemove: async(v) => removed.push(v.id) }

            //第1輪: __proto__新增失敗
            let r1 = await run(env, {
                ...opt,
                funAdd: async(v) => {
                    if (v.id === '__proto__') {
                        throw new Error('fail')
                    }
                },
            })
            assert.deepStrictEqual(sortRes(r1.res), resOf({ add: ['a.txt'], failed: [failedOf('add', '__proto__')] }))
            assert.deepStrictEqual(readFiles(env.fds.fdDwStorage), [['a.txt', 'a-v1']])

            //第2輪: 重試新增成功
            let r2 = await run(env, opt)
            assert.deepStrictEqual(sortRes(r2.res), resOf({ add: ['__proto__'], same: 1 }))
            assert.deepStrictEqual(readFiles(env.fds.fdDwStorage), [['__proto__', 'p-v1'], ['a.txt', 'a-v1']])
            assert.deepStrictEqual(readFiles(env.fds.fdResult), [['__proto__/__proto__', 'p-v1']])

            //第3輪: 無差異
            let r3 = await run(env, opt)
            assert.deepStrictEqual(r3.res, resOf({ msgCancel: 'no difference', same: 2 }))

            //第4輪: 變更而處理失敗, 保留前次內容
            env.srv.setFault({ virtual: [pv('p-v2')] })
            let r4 = await run(env, {
                ...opt,
                funModify: async() => {
                    throw new Error('fail')
                },
            })
            assert.deepStrictEqual(sortRes(r4.res), resOf({ failed: [failedOf('modify', '__proto__')], same: 1 }))
            assert.deepStrictEqual(readFiles(env.fds.fdDwStorage), [['__proto__', 'p-v1'], ['a.txt', 'a-v1']])

            //第5輪: 重試變更成功
            let r5 = await run(env, opt)
            assert.deepStrictEqual(sortRes(r5.res), resOf({ modify: ['__proto__'], same: 1 }))
            assert.deepStrictEqual(readFiles(env.fds.fdDwStorage), [['__proto__', 'p-v2'], ['a.txt', 'a-v1']])
            assert.deepStrictEqual(removed, [])
        })

    }

    //--- 甲: 伺服器跨輪僅改大小寫(Windows)

    it('WDwdataFtp(增量模式): 伺服器僅改檔名大小寫時沿用本機既有檔名, 判為同一檔之變更或未變更, 不重複判為新增(Windows)', async function() {
        if (!isWin) {
            this.skip() //僅大小寫不同於非Windows為兩個檔
        }
        let env = await start('incCase', { files: [['Data.txt', 'v1'], ['b.txt', 'b-v1']] })
        let opt = { useExpandOnOldFiles: true }
        await run(env, opt)

        //第2輪: 改大小寫且內容變更
        env.setFiles([['data.txt', 'v2'], ['b.txt', 'b-v1']])
        let tempNames = null
        let r2 = await run(env, opt, (v) => {
            if (v.event === 'move-files-to-storage' && v.msg === 'start...') {
                tempNames = fs.readdirSync(env.fds.fdDwStorageTemp).sort() //fdDwStorageTemp內之檔名即id
            }
        })
        assert.deepStrictEqual(sortRes(r2.res), resOf({ modify: ['Data.txt'], same: 1 }))
        assert.deepStrictEqual(tempNames, ['Data.txt', 'b.txt'])
        assert.deepStrictEqual(r2.infos.filter((v) => v.event === 'keep-local-name'), [{ event: 'keep-local-name', num: 1, msg: 'done' }])
        assert.deepStrictEqual(readFiles(env.fds.fdDwStorage), [['Data.txt', 'v2'], ['b.txt', 'b-v1']])
        assert.deepStrictEqual(readFiles(env.fds.fdResult), [['Data.txt/Data.txt', 'v2'], ['b.txt/b.txt', 'b-v1']])
        assert.deepStrictEqual(readIds(env.fds.fdDwCurrent), [['Data.txt.json', 'Data.txt'], ['b.txt.json', 'b.txt']])

        //第3、4輪: 內容不變, 無差異
        let r3 = await run(env, opt)
        assert.deepStrictEqual(r3.res, resOf({ msgCancel: 'no difference', same: 2 }))
        env.setFiles([['DATA.TXT', 'v2'], ['b.txt', 'b-v1']])
        let r4 = await run(env, opt)
        assert.deepStrictEqual(r4.res, resOf({ msgCancel: 'no difference', same: 2 }))
        assert.deepStrictEqual(readFiles(env.fds.fdDwStorage), [['Data.txt', 'v2'], ['b.txt', 'b-v1']])
    })

    it('WDwdataFtp(增量模式): 新下載檔改用本機既有檔名而改名失敗時, 以固定訊息取消本輪且fdDwStorage不變, 下輪成功(Windows)', async function() {
        if (!isWin) {
            this.skip()
        }
        let env = await start('incRenameFail', { files: [['Data.txt', 'v1']] })
        let opt = { useExpandOnOldFiles: true }
        await run(env, opt)
        env.setFiles([['data.txt', 'v2']])

        //兩段改名(來源名至暫名、暫名至本機既有檔名)各自持續失敗, 皆不得動到fdDwStorage
        for (let seg of ['from', 'to']) {
            let m = mockRename(`${env.fds.fdDwStorageTemp}/data.txt`, `${env.fds.fdDwStorageTemp}/Data.txt`, [seg], 'EBUSY')
            let r2 = await run(env, opt)
            m.restore()
            assert.ok(m.hits[seg] >= 2, `替身(${seg})須實際被呼叫且已重試(實際${m.hits[seg]}次)`)
            assert.deepStrictEqual(r2.res, resOf({ msgCancel: 'error at proc-callfun-download' }), seg)
            assert.deepStrictEqual(r2.evs, [{ event: 'proc-callfun-download', msg: 'can not rename the downloaded file to the local name' }], seg)
            assert.deepStrictEqual(readFiles(env.fds.fdDwStorage), [['Data.txt', 'v1']], seg)
        }

        let r3 = await run(env, opt)
        assert.deepStrictEqual(sortRes(r3.res), resOf({ modify: ['Data.txt'] }))
        assert.deepStrictEqual(readFiles(env.fds.fdDwStorage), [['Data.txt', 'v2']])
    })

    //規格(R-WD-07): 剛下載之檔被防毒、同步軟體短暫占用時, 改名須重試, 不因一次占用取消整輪
    it('WDwdataFtp(增量模式): 新下載檔改用本機既有檔名時, 兩段改名各遇一次占用類錯誤(EBUSY、EPERM、EACCES)皆重試而成功, 不留暫名檔(Windows)', async function() {
        if (!isWin) {
            this.skip()
        }
        let outs = []
        let codes = ['EBUSY', 'EPERM', 'EACCES']
        for (let code of codes) {
            let env = await start(`incRenameRetry_${code}`, { files: [['Data.txt', 'v1'], ['b.txt', 'b-v1']] })
            let opt = { useExpandOnOldFiles: true }
            await run(env, opt)
            env.setFiles([['data.txt', 'v2'], ['b.txt', 'b-v1']])
            let m = mockRename(`${env.fds.fdDwStorageTemp}/data.txt`, `${env.fds.fdDwStorageTemp}/Data.txt`, ['from', 'to'], code, 1)
            let tempNames = null
            let r = await run(env, opt, (v) => {
                if (v.event === 'move-files-to-storage' && v.msg === 'start...') {
                    tempNames = fs.readdirSync(env.fds.fdDwStorageTemp).sort()
                }
            })
            m.restore()
            outs.push({ code, hits: m.hits, res: sortRes(r.res), errors: r.errors, tempNames, storage: readFiles(env.fds.fdDwStorage) })
        }
        assert.deepStrictEqual(outs, codes.map((code) => ({
            code,
            hits: { from: 1, to: 1 },
            res: resOf({ modify: ['Data.txt'], same: 1 }),
            errors: [],
            tempNames: ['Data.txt', 'b.txt'],
            storage: [['Data.txt', 'v2'], ['b.txt', 'b-v1']],
        })))
    })

    //規格(R-WD-07): 暫名檔留在fdDwStorageTemp內(失敗時隨該夾於下輪下載前清空, 不留在他處), 檔名不取自原檔名(原檔名接近長度上限時加尾碼會超過上限)
    it('WDwdataFtp(增量模式): 新下載檔改用本機既有檔名時, 中間之暫名檔位於fdDwStorageTemp內, 檔名為_rename-、行程代碼與8碼亂數而不取自原檔名(Windows)', async function() {
        if (!isWin) {
            this.skip()
        }
        let env = await start('incRenameMid', { files: [['Data.txt', 'v1']] })
        let opt = { useExpandOnOldFiles: true }
        await run(env, opt)
        env.setFiles([['data.txt', 'v2']])
        let fdTemp = path.resolve(env.fds.fdDwStorageTemp)
        let ori = fs.renameSync
        let moves = []
        let m = mock.method(fs, 'renameSync', function(...args) {
            moves.push(args.slice(0, 2).map((v) => path.resolve(String(v))))
            return ori.apply(this, args)
        })
        mocks.push({ restore: () => m.mock.restore() })

        let r2 = await run(env, opt)
        assert.deepStrictEqual(sortRes(r2.res), resOf({ modify: ['Data.txt'] }))
        let first = moves.find(([from]) => from === path.join(fdTemp, 'data.txt'))
        assert.ok(first !== undefined, '須有以下載檔為來源之改名')
        let fpMid = first[1]
        assert.strictEqual(path.dirname(fpMid), fdTemp)
        let s = /^_rename-(\d+)\.[0-9A-Za-z]{8}\.tmp$/.exec(path.basename(fpMid))
        assert.ok(s !== null, '檔名格式不符')
        assert.strictEqual(s[1], String(process.pid))
        assert.deepStrictEqual(moves.filter(([from]) => from === fpMid), [[fpMid, path.join(fdTemp, 'Data.txt')]])
    })

    //規格(R-WD-07): 第2段改名須取代既存之目標檔——伺服器同時列出長名檔與其8.3短名之檔, 而fdDwStorage內兩名皆指向同一長名檔時, 短名之下載檔須改用已被長名下載檔占用之名稱, 不取代則每輪皆取消
    //兩檔併為同一本機檔後取何者之內容屬8.3短名之既知限制(README), 不釘住, 只斷言為本輪下載之一
    it('WDwdataFtp(增量模式): 伺服器同時列出長名檔與其8.3短名之檔, 改用本機既有檔名之目標已有另一下載檔時仍改名成功, 該輪不取消(Windows; 測試所在磁碟未產生8.3短名時略過)', async function() {
        if (!isWin) {
            this.skip()
        }
        let nameLong = 'LongFileName.txt'
        let nameShort = 'LONGFI~1.TXT'
        let env = await start('incShort83', { files: [[nameLong, 'v1'], ['b.txt', 'b-v1']] })
        let opt = { useExpandOnOldFiles: true }
        await run(env, opt)
        let fpShort = `${env.fds.fdDwStorage}/${nameShort}`
        if (!fs.existsSync(fpShort) || path.basename(fs.realpathSync.native(fpShort)) !== nameLong) {
            this.skip() //該磁碟未產生8.3短名, 兩名不指向同一檔
        }

        //短名列於長名之前: 短名先下載, 於暫存夾為獨立之檔, 其後長名另成一檔
        env.setFiles([['b.txt', 'b-v1']])
        env.srv.setFault({ virtual: [virtualOf(nameShort, 's-v2'), virtualOf(nameLong, 'l-v2')] })
        let tempNames = null
        let r2 = await run(env, {
            ...opt,
            onTrace: (e) => {
                if (e.type === 'done') {
                    tempNames = fs.readdirSync(env.fds.fdDwStorageTemp).sort() //最後一次為全部下載完成而尚未改名時
                }
            },
        })
        assert.deepStrictEqual(tempNames, [nameShort, nameLong, 'b.txt'], '前提: 改名前兩檔須並存於fdDwStorageTemp')
        assert.deepStrictEqual(r2.evs, [])
        assert.deepStrictEqual(sortRes(r2.res), resOf({ modify: [nameLong], same: 1 }))
        let storage = readFiles(env.fds.fdDwStorage)
        assert.deepStrictEqual(storage.map(([rel]) => rel), [nameLong, 'b.txt'])
        assert.ok(['s-v2', 'l-v2'].includes(storage[0][1]), `內容須為本輪下載之一(實際${storage[0][1]})`)

        let r3 = await run(env, opt)
        assert.deepStrictEqual(r3.res, resOf({ msgCancel: 'no difference', same: 2 }))
    })

    it('WDwdataFtp(全量模式): 刪除舊名失敗而暫存夾內僅大小寫不同之新檔移除失敗時, 記錄錯誤且不同步fdDwStorage(Windows)', async function() {
        if (!isWin) {
            this.skip()
        }
        let env = await start('fullRmDelFail', { files: [['Data.txt', 'v1']] })
        await run(env)
        env.setFiles([['data.txt', 'v2']])
        let m = null

        let r2 = await run(env, {
            funRemove: async() => {
                throw new Error('fail')
            },
        }, (v) => {
            if (v.event === 'move-files-to-storage' && v.msg === 'start...') {
                m = mockFail('unlinkSync', `${env.fds.fdDwStorageTemp}/Data.txt`, 'EBUSY')
            }
        })
        assert.ok(m !== null && m.hit() >= 1, '替身須實際被呼叫')
        assert.deepStrictEqual(r2.errors.filter((v) => v.event === 'move-files-to-storage').map((v) => [v.msg, v.code]), [['can not restore a file in fdDwStorageTemp', 'EBUSY']])
        assert.deepStrictEqual(readFiles(env.fds.fdDwStorage), [['Data.txt', 'v1']])
    })

    it('WDwdataFtp(增量模式): 解析本機實際檔名失敗時以固定訊息取消本輪且fdDwStorage不變', async () => {
        let env = await start('resolveFail', { files: [['a.txt', 'v1']] })
        let opt = { useExpandOnOldFiles: true }
        await run(env, opt)
        env.setFiles([['a.txt', 'v2']])
        //僅該檔之解析失敗: wsemi判定資料夾時亦解析實際路徑(資料夾之解析須照常)
        let fpFail = path.resolve(`${env.fds.fdDwStorage}/a.txt`)
        let ori = fs.realpathSync.native
        let m = mock.method(fs.realpathSync, 'native', function(p, ...args) {
            if (path.resolve(String(p)) === fpFail) {
                let err = new Error(`EPERM: mock failure, realpath '${fpFail}'`)
                err.code = 'EPERM'
                throw err
            }
            return ori.call(this, p, ...args)
        })
        mocks.push({ restore: () => m.mock.restore() })

        let r2 = await run(env, opt)
        assert.ok(m.mock.callCount() >= 1, '替身須實際被呼叫')
        assert.deepStrictEqual(r2.res, resOf({ msgCancel: 'error at proc-callfun-download' }))
        assert.deepStrictEqual(r2.evs, [{ event: 'proc-callfun-download', msg: 'can not resolve a file name in fdDwStorage' }])
        assert.deepStrictEqual(readFiles(env.fds.fdDwStorage), [['a.txt', 'v1']])
    })

    it('WDwdataFtp(增量模式): 轉小寫相同而本機檔案系統視為兩個檔之名稱(k與U+212A)不當成同一檔: 既有之k視為未變更且內容不變, 新名稱以其自身之名稱列failed, 每輪皆然', async () => {
        let kelvin = 'K.txt'
        let env = await start('incKelvin', { files: [['k.txt', 'k-v1']] })
        let opt = { useExpandOnOldFiles: true }
        await run(env, opt)
        env.setFiles([])
        env.srv.setFault({ virtual: [virtualOf(kelvin, 'kelvin-v1')] })

        for (let i = 0; i < 2; i++) {
            let r = await run(env, opt)
            assert.deepStrictEqual(r.res, resOf({ failed: [failedOf('add', kelvin)], same: 1 }))
            assert.deepStrictEqual(r.evs, [{ event: 'proc-add-callfun-add', id: kelvin, msg: msgKeyBuilder }])
            assert.deepStrictEqual(r.infos.filter((v) => v.event === 'keep-local-name'), [])
            assert.deepStrictEqual(readFiles(env.fds.fdDwStorage), [['k.txt', 'k-v1']])
            assert.deepStrictEqual(readFiles(env.fds.fdResult), [['k.txt/k.txt', 'k-v1']])
        }
    })

    it('WDwdataFtp: 本輪清單內僅大小寫不同之兩個id, 只處理較前者, 較後者每輪列failed且不呼叫逐項函數', async () => {
        let env = await start('listCase')
        let calls = []
        let opt = {
            funDownload: async() => [{ id: 'Data.txt', hash: 'h1' }, { id: 'data.txt', hash: 'h2' }, { id: 'z.txt', hash: 'h3' }],
            funAdd: async(v) => calls.push(v.id),
        }
        let r1 = await run(env, { ...opt, funGetCurrent: async() => [] })
        assert.deepStrictEqual(sortRes(r1.res), resOf({ add: ['Data.txt', 'z.txt'], failed: [failedOf('add', 'data.txt')] }))
        assert.deepStrictEqual(r1.evs, [{ event: 'proc-add-callfun-add', id: 'data.txt', msg: msgKeyBuilder }])
        let r2 = await run(env, { ...opt, funGetCurrent: async() => [{ id: 'Data.txt', hash: 'h1' }, { id: 'z.txt', hash: 'h3' }] })
        assert.deepStrictEqual(r2.res, resOf({ failed: [failedOf('add', 'data.txt')], same: 2 }))
        assert.deepStrictEqual([...calls].sort(), ['Data.txt', 'z.txt'])
    })

    it('WDwdataFtp(全量模式): 自給funGetCurrent之id僅大小寫與本機檔不同(比對基準領先)而變更處理失敗時, 仍保留前次內容(Windows)', async function() {
        if (!isWin) {
            this.skip()
        }
        let env = await start('fullBaseAhead', { files: [['Data.txt', 'v1'], ['z.txt', 'z-v1']] })
        await run(env)
        env.setFiles([['data.txt', 'v2'], ['z.txt', 'z-v2']])

        let r2 = await run(env, {
            funGetCurrent: async() => {
                return [{ id: 'data.txt', hash: md5Str('v1') }, { id: 'z.txt', hash: md5Str('z-v1') }]
            },
            funModify: async(v) => {
                if (v.id === 'data.txt') {
                    throw new Error('fail')
                }
            },
        })
        assert.deepStrictEqual(sortRes(r2.res), resOf({ modify: ['z.txt'], failed: [failedOf('modify', 'data.txt')] }))
        assert.deepStrictEqual(readFiles(env.fds.fdDwStorage), [['data.txt', 'v1'], ['z.txt', 'z-v2']])
    })

    it('WDwdataFtp(全量模式): 自給funGetCurrent之比對基準落後(不含該id)而fdDwStorage已有同名檔, 新增處理失敗時保留前次內容', async () => {
        let env = await start('fullBaseLag', { files: [['a.txt', 'v1'], ['z.txt', 'z-v1']] })
        await run(env)
        env.setFiles([['a.txt', 'v2'], ['z.txt', 'z-v2']])

        let r2 = await run(env, {
            funGetCurrent: async() => {
                return [{ id: 'z.txt', hash: md5Str('z-v1') }]
            },
            funAdd: async() => {
                throw new Error('fail')
            },
        })
        assert.deepStrictEqual(sortRes(r2.res), resOf({ modify: ['z.txt'], failed: [failedOf('add', 'a.txt')] }))
        assert.deepStrictEqual(readFiles(env.fds.fdDwStorage), [['a.txt', 'v1'], ['z.txt', 'z-v2']])
    })

    it('WDwdataFtp(全量模式): 僅改大小寫而funRemove與funAdd皆失敗時, fdDwStorage維持原名舊檔, 下輪重試(Windows)', async function() {
        if (!isWin) {
            this.skip()
        }
        let env = await start('fullBothFail', { files: [['Data.txt', 'v1'], ['z.txt', 'z-v1']] })
        await run(env)
        env.setFiles([['data.txt', 'v2'], ['z.txt', 'z-v1']])
        let fail = async() => {
            throw new Error('fail')
        }

        let r2 = await run(env, { funRemove: fail, funAdd: fail })
        assert.deepStrictEqual(sortRes(r2.res).failed.map((v) => `${v.mode}:${v.id}`).sort(), ['add:data.txt', 'remove:Data.txt'])
        assert.deepStrictEqual(readFiles(env.fds.fdDwStorage), [['Data.txt', 'v1'], ['z.txt', 'z-v1']])

        let r3 = await run(env)
        assert.deepStrictEqual(sortRes(r3.res), resOf({ add: ['data.txt'], remove: ['Data.txt'], same: 1 }))
        assert.deepStrictEqual(readFiles(env.fds.fdDwStorage), [['data.txt', 'v2'], ['z.txt', 'z-v1']])
        assert.deepStrictEqual(readFiles(env.fds.fdResult), [['data.txt/data.txt', 'v2'], ['z.txt/z.txt', 'z-v1']])
    })

    it('WDwdataFtp(全量模式): 伺服器僅改大小寫而該檔下載失敗時, 以原名沿用前次檔案視為未變更, 下輪下載成功才改名(Windows)', async function() {
        if (!isWin) {
            this.skip()
        }
        let env = await start('fullDlFail', { files: [['Data.txt', 'v1'], ['z.txt', 'z-v1']] })
        await run(env)

        //第2輪: Data.txt改名為data.txt且下載失敗, z.txt變更
        env.setFiles([['z.txt', 'z-v2']])
        env.srv.setFault({ virtual: [virtualOf('data.txt', 'v2', { fail: true })] })
        let removed = []
        let r2 = await run(env, { funRemove: async(v) => removed.push(v.id) })
        assert.deepStrictEqual(sortRes(r2.res), resOf({ modify: ['z.txt'], same: 1 }))
        assert.deepStrictEqual(removed, [])
        assert.deepStrictEqual(readFiles(env.fds.fdDwStorage), [['Data.txt', 'v1'], ['z.txt', 'z-v2']])
        assert.deepStrictEqual(r2.infos.filter((v) => v.event === 'keep-previous-file'), [{ event: 'keep-previous-file', name: 'Data.txt', msg: 'done' }])

        //第3輪: 下載成功, 全量模式視為舊名刪除與新名新增
        env.srv.setFault({ virtual: [virtualOf('data.txt', 'v2')] })
        let r3 = await run(env)
        assert.deepStrictEqual(sortRes(r3.res), resOf({ add: ['data.txt'], remove: ['Data.txt'], same: 1 }))
        assert.deepStrictEqual(readFiles(env.fds.fdDwStorage), [['data.txt', 'v2'], ['z.txt', 'z-v2']])
    })

    it('WDwdataFtp(全量模式): 僅改大小寫而funAdd失敗時, 不以舊名檔當前次檔案, 下輪重試新增(Windows)', async function() {
        if (!isWin) {
            this.skip()
        }
        let env = await start('fullAddFail', { files: [['Data.txt', 'v1'], ['z.txt', 'z-v1']] })
        await run(env)

        //第2輪: 僅改大小寫(內容相同), 刪除舊名成功而新增失敗
        env.setFiles([['data.txt', 'v1'], ['z.txt', 'z-v1']])
        let r2 = await run(env, {
            funAdd: async() => {
                throw new Error('fail')
            },
        })
        assert.deepStrictEqual(sortRes(r2.res), resOf({ remove: ['Data.txt'], failed: [failedOf('add', 'data.txt')], same: 1 }))
        assert.deepStrictEqual(readFiles(env.fds.fdDwStorage), [['z.txt', 'z-v1']])

        //第3輪: 重試新增成功
        let r3 = await run(env)
        assert.deepStrictEqual(sortRes(r3.res), resOf({ add: ['data.txt'], same: 1 }))
        assert.deepStrictEqual(readFiles(env.fds.fdDwStorage), [['data.txt', 'v1'], ['z.txt', 'z-v1']])
        assert.deepStrictEqual(readFiles(env.fds.fdResult), [['data.txt/data.txt', 'v1'], ['z.txt/z.txt', 'z-v1']])
    })

    it('WDwdataFtp(全量模式): 僅改大小寫而funRemove失敗時, 保留原名舊檔使下輪再處理刪除與新增(Windows)', async function() {
        if (!isWin) {
            this.skip()
        }
        let env = await start('fullRmFail', { files: [['Data.txt', 'v1'], ['z.txt', 'z-v1']] })
        await run(env)

        //第2輪: 改大小寫且內容變更, 新增成功而刪除舊名失敗
        env.setFiles([['data.txt', 'v2'], ['z.txt', 'z-v1']])
        let removed = []
        let r2 = await run(env, {
            funRemove: async(v) => {
                removed.push(v.id)
                throw new Error('fail')
            },
        })
        assert.deepStrictEqual(sortRes(r2.res), resOf({ add: ['data.txt'], failed: [failedOf('remove', 'Data.txt')], same: 1 }))
        assert.deepStrictEqual(readFiles(env.fds.fdDwStorage), [['Data.txt', 'v1'], ['z.txt', 'z-v1']])

        //第3輪: 刪除與新增皆重新處理
        let r3 = await run(env, { funRemove: async(v) => removed.push(v.id) })
        assert.deepStrictEqual(sortRes(r3.res), resOf({ add: ['data.txt'], remove: ['Data.txt'], same: 1 }))
        assert.deepStrictEqual(removed, ['Data.txt', 'Data.txt'])
        assert.deepStrictEqual(readFiles(env.fds.fdDwStorage), [['data.txt', 'v2'], ['z.txt', 'z-v1']])
    })

    it('WDwdataFtp(全量模式): fdDwStorage為連結資料夾(自給funGetCurrent)時, 未處理成功之變更仍保留前次內容', async () => {
        let env = await start('linkStorage', { files: [['a.txt', 'a-v2'], ['b.txt', 'b-v2']] })
        let fdReal = `${env.fdSbx}/realStorage`
        fs.mkdirSync(fdReal)
        fs.writeFileSync(`${fdReal}/a.txt`, 'a-v1', 'utf8')
        fs.writeFileSync(`${fdReal}/b.txt`, 'b-v1', 'utf8')
        fs.rmdirSync(env.fds.fdDwStorage)
        fs.symlinkSync(path.resolve(fdReal), path.resolve(env.fds.fdDwStorage), 'junction')
        try {
            let r = await run(env, {
                funGetCurrent: async() => {
                    return [{ id: 'a.txt', hash: md5Str('a-v1') }, { id: 'b.txt', hash: md5Str('b-v1') }]
                },
                funModify: async(v) => {
                    if (v.id === 'a.txt') {
                        throw new Error('fail')
                    }
                },
            })
            assert.deepStrictEqual(sortRes(r.res), resOf({ modify: ['b.txt'], failed: [failedOf('modify', 'a.txt')] }))
            assert.deepStrictEqual(r.errors.filter((v) => v.event === 'move-files-to-storage'), [])
            assert.deepStrictEqual(readFiles(fdReal), [['a.txt', 'a-v1'], ['b.txt', 'b-v2']])
        }
        finally {
            //先移除連結本身(不跟隨), 沙盒才可遞迴刪除; Windows之junction以rmdir移除, 其他平台之符號連結以unlink移除
            if (isWin) {
                fs.rmdirSync(env.fds.fdDwStorage)
            }
            else {
                fs.unlinkSync(env.fds.fdDwStorage)
            }
        }
    })

})
