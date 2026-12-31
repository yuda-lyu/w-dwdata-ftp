import fs from 'fs'
import path from 'path'
import { mock } from 'node:test'
import assert from 'assert/strict'
import w from 'wsemi'
import downloadFiles from '../src/downloadFiles.mjs'
import readIsFile, { readKind } from '../src/readIsFile.mjs'
import removeAndChk from '../src/removeAndChk.mjs'
import { setup, run, resOf, failedOf, sortRes, readFiles, readIds, mockFs } from './lib/wdEnv.mjs'


//規格(sgud/rule/rulebook_fs.md之R-FSE-06): 以「有無檔案」決定刪除、覆寫、改名或沿用前次檔案者, 讀不到狀態(無權限、被占用等)不得當成不存在:
//1. 下載階段(本機既有檔名之認定、沿用前次檔案)讀不到者以固定訊息取消本輪, 不進入比對與鏡像同步
//2. 搬移階段(還原、補回)讀不到者記錄move-files-to-storage之錯誤(固定訊息與系統錯誤碼), 不執行鏡像同步
//3. 失敗檔之殘檔讀不到者視為仍在, 照既有之次數與間隔重試, 用盡即整輪失敗
//4. 以上皆不動到既有資料, 恢復可讀後之下一輪自行補做完成; 真的不存在(ENOENT、ENOTDIR)者行為不變
//5. 建立資料夾、刪除結果夾、移除結果夾內其他項目之資料夾判定(fsIsFolder)讀不到時不動到資料
//6. 有無檔案之判定僅經src/readIsFile.mjs(單一擁有者), src不得使用wsemi之fsIsFile
//7. 名稱或路徑超過檔案系統上限(ENAMETOOLONG)者視為不存在: 該檔下載失敗, 其餘檔案照常; 名稱本身可存而索引檔名(加.json)過長者亦只有該檔失敗(R-SN-06)
//8. 刪除、清空後須確認(刪除者為不存在, 清空者列舉為空), 不只看wsemi刪除類函數之回傳: 確認不成者以該站點之固定訊息失敗, 有系統錯誤碼者在code; 僅經src/removeAndChk.mjs(單一擁有者)
//以fs.lstatSync之替身令指定路徑之指定某次取狀態拋出系統錯誤
describe('fsState', function() {

    let isWin = process.platform === 'win32'
    let fdRoot = './test/_tmp/fsState'

    let msgState = 'can not read the state of a file'
    let msgResidue = 'can not remove the residue of a failed file'
    let codes = ['EPERM', 'EBUSY']

    //envs, mocks, 各測試結束後清理與還原(還原順序與裝設相反)
    let envs = []
    let mocks = []
    let restoreAll = () => {
        for (let m of mocks.splice(0).reverse()) {
            m.restore()
        }
    }
    afterEach(async() => {
        restoreAll()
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

    //mockNth, 令路徑fp之第nth次取狀態(fs.lstatSync)拋出代碼code之錯誤, 其餘照常
    let mockNth = (fp, code, nth = 1) => {
        let m = mockFs('lstatSync', fp, code, 1, nth - 1)
        mocks.push(m)
        return m
    }

    //snap, 不得變動之既有資料: 儲存區、結果、hash數據
    let snap = (env) => {
        return {
            storage: readFiles(env.fds.fdDwStorage),
            result: readFiles(env.fds.fdResult),
            current: readFiles(env.fds.fdDwCurrent),
        }
    }

    //setVirtual, 伺服器之虛擬檔v.txt等, fail為true者列舉得到而下載失敗
    let setVirtual = (env, name, content, fail = false) => {
        env.srv.setFault({ virtual: [{ name, content, fail }] })
    }

    //moveErrors, 搬移階段之錯誤紀錄[訊息, 系統錯誤碼]
    let moveErrors = (r) => r.errors.filter((v) => v.event === 'move-files-to-storage').map((v) => [v.msg, v.code])

    //atMoveStart, 於搬移開始之當下(事件同步)執行fun
    let atMoveStart = (fun) => (v) => {
        if (v.event === 'move-files-to-storage' && v.msg === 'start...') {
            fun()
        }
    }

    //failFun, 使用端函數拋錯
    let failFun = async() => {
        throw new Error('fail')
    }

    //checkCanceled, 本輪於下載階段以固定訊息取消, 既有資料不變
    let checkCanceled = (env, r, before, msg = msgState) => {
        assert.deepEqual(r.res, resOf({ msgCancel: 'error at proc-callfun-download' }))
        assert.deepEqual(r.evs, [{ event: 'proc-callfun-download', msg }])
        assert.deepEqual(snap(env), before)
    }

    //--- 下載階段: 沿用前次檔案(全量模式)

    //prepKeep, 第1輪a.txt與v.txt皆成功, 其後a.txt變更而v.txt一直下載失敗
    let prepKeep = async(tag) => {
        let env = await start(tag, [['a.txt', 'a-v1']])
        setVirtual(env, 'v.txt', 'v-v1')
        await run(env)
        env.setFiles([['a.txt', 'a-v2']])
        setVirtual(env, 'v.txt', 'v-v2', true)
        return env
    }

    //checkKept, 下一輪v.txt沿用前次檔案(視為未變更)而只處理a.txt; 伺服器恢復後v.txt照常更新
    let checkKept = async(env) => {
        let r2 = await run(env)
        assert.deepEqual(sortRes(r2.res), resOf({ modify: ['a.txt'], same: 1 }))
        assert.deepEqual(readFiles(env.fds.fdDwStorage), [['a.txt', 'a-v2'], ['v.txt', 'v-v1']])
        setVirtual(env, 'v.txt', 'v-v2')
        let r3 = await run(env)
        assert.deepEqual(sortRes(r3.res), resOf({ modify: ['v.txt'], same: 1 }))
        assert.deepEqual(readFiles(env.fds.fdDwStorage), [['a.txt', 'a-v2'], ['v.txt', 'v-v2']])
        assert.deepEqual(readFiles(env.fds.fdResult), [['a.txt/a.txt', 'a-v2'], ['v.txt/v.txt', 'v-v2']])
    }

    for (let code of codes) {

        for (let [nth, site] of [[1, '認定本機既有檔名'], [2, '判定有無前次檔案']]) {

            it(`全量模式: 下載失敗之檔於${site}時讀不到狀態(${code}), 取消本輪且既有資料不變, 不得當成已刪除; 下輪沿用前次檔案`, async () => {
                let env = await prepKeep(`keep_${nth}_${code}`)
                let before = snap(env)
                let m = mockNth(`${env.fds.fdDwStorage}/v.txt`, code, nth)

                let r = await run(env)
                assert.equal(m.hit(), 1, '替身須實際被呼叫')
                checkCanceled(env, r, before)

                restoreAll()
                await checkKept(env)
            })

        }

        it(`全量模式: 伺服器僅改大小寫而下載失敗之檔, 認定本機既有檔名時讀不到狀態(${code}), 取消本輪且既有資料不變; 下輪以原名沿用(Windows)`, async function() {
            if (!isWin) {
                this.skip() //僅大小寫不同於非Windows為兩個檔
            }
            let env = await start(`keepCase_${code}`, [['Data.txt', 'v1'], ['z.txt', 'z-v1']])
            await run(env)
            env.setFiles([['z.txt', 'z-v2']])
            setVirtual(env, 'data.txt', 'v2', true)
            let before = snap(env)
            let m = mockNth(`${env.fds.fdDwStorage}/data.txt`, code)

            let r = await run(env)
            assert.equal(m.hit(), 1, '替身須實際被呼叫')
            checkCanceled(env, r, before)

            restoreAll()
            let r2 = await run(env)
            assert.deepEqual(sortRes(r2.res), resOf({ modify: ['z.txt'], same: 1 }))
            assert.deepEqual(readFiles(env.fds.fdDwStorage), [['Data.txt', 'v1'], ['z.txt', 'z-v2']])
        })

        //--- 下載階段: 改用本機既有檔名(增量模式)

        it(`增量模式: 新下載檔於認定本機既有檔名時讀不到狀態(${code}), 取消本輪且既有資料不變; 下輪成功`, async () => {
            let env = await start(`inc_${code}`, [['a.txt', 'a-v1'], ['b.txt', 'b-v1']])
            let opt = { useExpandOnOldFiles: true }
            await run(env, opt)
            env.setFiles([['a.txt', 'a-v2']])
            let before = snap(env)
            let m = mockNth(`${env.fds.fdDwStorage}/a.txt`, code)

            let r = await run(env, opt)
            assert.equal(m.hit(), 1, '替身須實際被呼叫')
            checkCanceled(env, r, before)

            restoreAll()
            let r2 = await run(env, opt)
            assert.deepEqual(sortRes(r2.res), resOf({ modify: ['a.txt'], same: 1 }))
            assert.deepEqual(readFiles(env.fds.fdDwStorage), [['a.txt', 'a-v2'], ['b.txt', 'b-v1']])
        })

        it(`增量模式: 伺服器僅改大小寫之檔, 認定本機既有檔名時讀不到狀態(${code}), 取消本輪, 不得當成新檔; 下輪沿用本機既有檔名(Windows)`, async function() {
            if (!isWin) {
                this.skip()
            }
            let env = await start(`incCase_${code}`, [['Data.txt', 'v1']])
            let opt = { useExpandOnOldFiles: true }
            await run(env, opt)
            env.setFiles([['data.txt', 'v2']])
            let before = snap(env)
            let m = mockNth(`${env.fds.fdDwStorage}/data.txt`, code)

            let r = await run(env, opt)
            assert.equal(m.hit(), 1, '替身須實際被呼叫')
            checkCanceled(env, r, before)

            restoreAll()
            let r2 = await run(env, opt)
            assert.deepEqual(sortRes(r2.res), resOf({ modify: ['Data.txt'] }))
            assert.deepEqual(readFiles(env.fds.fdDwStorage), [['Data.txt', 'v2']])
            assert.deepEqual(readIds(env.fds.fdDwCurrent), [['Data.txt.json', 'Data.txt']])
        })

        //--- 搬移階段: 還原未處理成功之新增、變更檔

        it(`搬移階段: 變更處理失敗之檔於判定前次檔案時讀不到狀態(${code}), 記錄錯誤且不同步, 前次檔案不得被刪除; 下輪仍判為變更而重試`, async () => {
            let env = await start(`restore_${code}`, [['a.txt', 'a-v1'], ['b.txt', 'b-v1']])
            await run(env)
            env.setFiles([['a.txt', 'a-v2'], ['b.txt', 'b-v1']])
            let storage = readFiles(env.fds.fdDwStorage)
            let m = null

            let r = await run(env, { funModify: failFun }, atMoveStart(() => {
                m = mockNth(`${env.fds.fdDwStorage}/a.txt`, code)
            }))
            assert.equal(m.hit(), 1, '替身須實際被呼叫')
            assert.deepEqual(sortRes(r.res), resOf({ failed: [failedOf('modify', 'a.txt')], same: 1 }))
            assert.deepEqual(moveErrors(r), [[msgState, code]])
            assert.deepEqual(readFiles(env.fds.fdDwStorage), storage)

            restoreAll()
            let r2 = await run(env)
            assert.deepEqual(sortRes(r2.res), resOf({ modify: ['a.txt'], same: 1 }))
            assert.deepEqual(readFiles(env.fds.fdDwStorage), [['a.txt', 'a-v2'], ['b.txt', 'b-v1']])
            assert.deepEqual(readFiles(env.fds.fdResult), [['a.txt/a.txt', 'a-v2'], ['b.txt/b.txt', 'b-v1']])
        })

        it(`搬移階段: 比對基準沒有之檔新增處理失敗, 認定其本機檔名時讀不到狀態(${code}), 記錄錯誤且不同步; 下輪照常處理`, async () => {
            let env = await start(`restoreLag_${code}`, [['a.txt', 'a-v1'], ['z.txt', 'z-v1']])
            await run(env)
            env.setFiles([['a.txt', 'a-v2'], ['z.txt', 'z-v1']])
            let storage = readFiles(env.fds.fdDwStorage)
            let m = null

            let r = await run(env, { funGetCurrent: async() => [], funAdd: failFun }, atMoveStart(() => {
                m = mockNth(`${env.fds.fdDwStorage}/a.txt`, code, 2)
            }))
            assert.equal(m.hit(), 1, '替身須實際被呼叫')
            assert.deepEqual(moveErrors(r), [[msgState, code]])
            assert.deepEqual(readFiles(env.fds.fdDwStorage), storage)

            restoreAll()
            let r2 = await run(env)
            assert.deepEqual(sortRes(r2.res), resOf({ modify: ['a.txt'], same: 1 }))
            assert.deepEqual(readFiles(env.fds.fdDwStorage), [['a.txt', 'a-v2'], ['z.txt', 'z-v1']])
        })

        it(`搬移階段: 僅改大小寫之檔新增處理失敗, 認定其本機檔名時讀不到狀態(${code}), 不同步, 下輪重試新增而結果補回(Windows)`, async function() {
            if (!isWin) {
                this.skip()
            }
            let env = await start(`restoreCase_${code}`, [['Data.txt', 'v1'], ['z.txt', 'z-v1']])
            await run(env)
            env.setFiles([['data.txt', 'v1'], ['z.txt', 'z-v1']])
            let storage = readFiles(env.fds.fdDwStorage)
            let m = null

            let r = await run(env, { funAdd: failFun }, atMoveStart(() => {
                m = mockNth(`${env.fds.fdDwStorage}/data.txt`, code, 2)
            }))
            assert.equal(m.hit(), 1, '替身須實際被呼叫')
            assert.deepEqual(moveErrors(r), [[msgState, code]])
            assert.deepEqual(readFiles(env.fds.fdDwStorage), storage)

            //刪除舊名於前輪已完成而重做(至少一次語意), 新名之新增重試成功
            restoreAll()
            let r2 = await run(env)
            assert.deepEqual(sortRes(r2.res), resOf({ add: ['data.txt'], remove: ['Data.txt'], same: 1 }))
            assert.deepEqual(readFiles(env.fds.fdDwStorage), [['data.txt', 'v1'], ['z.txt', 'z-v1']])
            assert.deepEqual(readFiles(env.fds.fdResult), [['data.txt/data.txt', 'v1'], ['z.txt/z.txt', 'z-v1']])
        })

        //--- 搬移階段: 補回未處理成功之刪除檔

        for (let [tag, fdKey, site] of [['prev', 'fdDwStorage', '儲存區之前次檔案'], ['temp', 'fdDwStorageTemp', '暫存夾內之同名檔']]) {

            it(`搬移階段: 刪除處理失敗之檔, 讀不到${site}之狀態(${code}), 記錄錯誤且不同步, 前次檔案不得被刪除; 下輪仍判為刪除而重試`, async () => {
                let env = await start(`back_${tag}_${code}`, [['a.txt', 'a-v1'], ['b.txt', 'b-v1']])
                await run(env)
                env.setFiles([['b.txt', 'b-v1']])
                let storage = readFiles(env.fds.fdDwStorage)
                let m = null

                let r = await run(env, { funRemove: failFun }, atMoveStart(() => {
                    m = mockNth(`${env.fds[fdKey]}/a.txt`, code)
                }))
                assert.equal(m.hit(), 1, '替身須實際被呼叫')
                assert.deepEqual(moveErrors(r), [[msgState, code]])
                assert.deepEqual(readFiles(env.fds.fdDwStorage), storage)

                restoreAll()
                let r2 = await run(env)
                assert.deepEqual(r2.res, resOf({ remove: ['a.txt'], same: 1 }))
                assert.deepEqual(readFiles(env.fds.fdDwStorage), [['b.txt', 'b-v1']])
                assert.deepEqual(readFiles(env.fds.fdResult), [['b.txt/b.txt', 'b-v1']])
            })

        }

        it(`搬移階段: 僅改大小寫之檔刪除舊名失敗, 讀不到暫存夾內新名檔之狀態(${code}), 不同步, 舊名檔保留原名; 下輪刪除與新增皆重試(Windows)`, async function() {
            if (!isWin) {
                this.skip()
            }
            let env = await start(`backCase_${code}`, [['Data.txt', 'v1'], ['z.txt', 'z-v1']])
            await run(env)
            env.setFiles([['data.txt', 'v2'], ['z.txt', 'z-v1']])
            let storage = readFiles(env.fds.fdDwStorage)
            let m = null

            let r = await run(env, { funRemove: failFun }, atMoveStart(() => {
                m = mockNth(`${env.fds.fdDwStorageTemp}/Data.txt`, code)
            }))
            assert.equal(m.hit(), 1, '替身須實際被呼叫')
            assert.deepEqual(moveErrors(r), [[msgState, code]])
            assert.deepEqual(readFiles(env.fds.fdDwStorage), storage)

            restoreAll()
            let r2 = await run(env)
            assert.deepEqual(sortRes(r2.res), resOf({ add: ['data.txt'], remove: ['Data.txt'], same: 1 }))
            assert.deepEqual(readFiles(env.fds.fdDwStorage), [['data.txt', 'v2'], ['z.txt', 'z-v1']])
        })

        //--- 失敗檔之殘檔

        //prepResidue, 第1輪只有a.txt, 其後伺服器多出新檔v.txt而下載失敗
        let prepResidue = async(tag) => {
            let env = await start(tag, [['a.txt', 'a-v1']])
            await run(env)
            env.setFiles([['a.txt', 'a-v2']])
            setVirtual(env, 'v.txt', 'v-v1', true)
            return env
        }

        //onFail, 於v.txt下載失敗之當下(事件同步)寫入半截檔(模擬下層失敗時於目標留下殘檔)並執行fun
        let onFail = (env, fun) => (e) => {
            if (e.type === 'fail' && e.name === 'v.txt') {
                fs.writeFileSync(`${env.fds.fdDwStorageTemp}/v.txt`, 'half-written', 'utf8')
                fun(`${env.fds.fdDwStorageTemp}/v.txt`)
            }
        }

        //checkResidue, 本輪只處理a.txt, 半截檔不得交出; 伺服器恢復後下輪v.txt為完整內容
        let checkResidue = async(env, r) => {
            assert.deepEqual(sortRes(r.res), resOf({ modify: ['a.txt'] }))
            assert.deepEqual(readFiles(env.fds.fdDwStorage), [['a.txt', 'a-v2']])
            assert.deepEqual(readFiles(env.fds.fdResult), [['a.txt/a.txt', 'a-v2']])
            restoreAll()
            setVirtual(env, 'v.txt', 'v-v1')
            let r2 = await run(env)
            assert.deepEqual(sortRes(r2.res), resOf({ add: ['v.txt'], same: 1 }))
            assert.deepEqual(readFiles(env.fds.fdResult), [['a.txt/a.txt', 'a-v2'], ['v.txt/v.txt', 'v-v1']])
        }

        it(`殘檔: 刪除前一次讀不到狀態(${code})時視為仍在而刪除, 半截檔不得當成下載成果交出`, async () => {
            let env = await prepResidue(`residue1_${code}`)
            let m = null
            let r = await run(env, {
                onTrace: onFail(env, (fp) => {
                    m = mockNth(fp, code)
                }),
            })
            assert.equal(m.hit(), 1, '替身須實際被呼叫')
            await checkResidue(env, r)
        })

        it(`殘檔: 刪除失敗而其後一次讀不到狀態(${code})時視為仍在而重試, 半截檔不得當成下載成果交出`, async () => {
            let env = await prepResidue(`residue2_${code}`)
            let hits = { unlink: 0, lstat: 0 }
            let r = await run(env, {
                onTrace: onFail(env, (fp) => {
                    //第1次刪除失敗, 緊接其後之取狀態亦失敗, 其餘照常
                    let isArmed = false
                    let mockOnce = (name, chk) => {
                        let ori = fs[name]
                        let m = mock.method(fs, name, function(...args) {
                            if (typeof args[0] === 'string' && path.resolve(args[0]) === path.resolve(fp) && chk()) {
                                let err = new Error(`${code}: mock failure, ${name} '${args[0]}'`)
                                err.code = code
                                throw err
                            }
                            return ori.apply(this, args)
                        })
                        mocks.push({ restore: () => m.mock.restore() })
                    }
                    mockOnce('unlinkSync', () => {
                        if (hits.unlink > 0) {
                            return false
                        }
                        hits.unlink++
                        isArmed = true
                        return true
                    })
                    mockOnce('lstatSync', () => {
                        if (!isArmed) {
                            return false
                        }
                        isArmed = false
                        hits.lstat++
                        return true
                    })
                }),
            })
            assert.deepEqual(hits, { unlink: 1, lstat: 1 }, '替身須實際被呼叫')
            await checkResidue(env, r)
        })

        it(`殘檔: 刪除類函數內兩次取狀態皆讀不到(${code})而可能回報成功時, 不看其回傳, 半截檔不得當成下載成果交出`, async () => {
            let env = await prepResidue(`residue4_${code}`)
            let ms = []
            let r = await run(env, {
                onTrace: onFail(env, (fp) => {
                    ms = [mockFs('lstatSync', fp, code, 1, 1), mockFs('statSync', fp, code, 1)] //第1次lstat為刪除前之判定, 其後為wsemi刪除函數內之lstat與stat
                    mocks.push(...ms)
                }),
            })
            assert.equal(ms[0].hit(), 1, '替身須實際被呼叫')
            await checkResidue(env, r)
        })

        it(`殘檔: 一直讀不到狀態(${code})時重試用盡而整輪失敗(固定訊息), 既有資料不變; 恢復後下輪成功`, async () => {
            let env = await prepResidue(`residue3_${code}`)
            let before = snap(env)
            let m = null
            let r = await run(env, {
                onTrace: onFail(env, (fp) => {
                    m = mockFs('lstatSync', fp, code)
                    mocks.push(m)
                }),
            })
            assert.ok(m.hit() >= 40, `每次重試之刪除前後皆須取狀態, 至少20次重試(實際取${m.hit()}次)`)
            checkCanceled(env, r, before, msgResidue)

            restoreAll()
            await checkResidue(env, await run(env))
        })

        //--- 資料夾判定(fsIsFolder)讀不到時不動到資料

        it(`建構期: 任一工作資料夾之一次取狀態失敗(${code}), 既有資料不變, 本輪照常`, async () => {
            let env = await start(`mkdir_${code}`, [['a.txt', 'a-v1'], ['b.txt', 'b-v1']])
            await run(env)
            let before = snap(env)
            let keys = ['fdDwStorageTemp', 'fdDwStorage', 'fdDwAttime', 'fdDwCurrent', 'fdResult', 'fdTaskCpActualSrc', 'fdTaskCpSrc']
            for (let key of keys) {
                let m = mockNth(env.fds[key], code)
                let r = await run(env)
                assert.equal(m.hit(), 1, `替身須實際被呼叫(${key})`)
                assert.deepEqual(r.res, resOf({ msgCancel: 'no difference', same: 2 }), key)
                assert.deepEqual(r.evs, [], key)
                assert.deepEqual(snap(env), before, key)
                restoreAll()
            }
        })

        it(`預設funRemove: 結果夾之種類讀不到(${code}), 該項失敗而結果夾不變; 下輪成功`, async () => {
            let env = await start(`rm_${code}`, [['a.txt', 'a-v1'], ['b.txt', 'b-v1']])
            await run(env)
            env.setFiles([['b.txt', 'b-v1']])
            let before = snap(env)
            let m = mockNth(`${env.fds.fdResult}/a.txt`, code)

            let r = await run(env)
            assert.equal(m.hit(), 1, '替身須實際被呼叫')
            assert.deepEqual(r.res, resOf({ failed: [failedOf('remove', 'a.txt')], same: 1 }))
            assert.deepEqual(snap(env), before)

            restoreAll()
            let r2 = await run(env)
            assert.deepEqual(r2.res, resOf({ remove: ['a.txt'], same: 1 }))
        })

        it(`預設funModify: 移除結果夾內其他項目時子資料夾之資料夾判定讀不到狀態(${code}), 有內容者不移除而該項失敗, 內容不變; 下輪移除`, async () => {
            let env = await start(`others_${code}`, [['a.txt', 'a-v1']])
            await run(env)
            let fd = `${env.fds.fdResult}/a.txt`
            fs.mkdirSync(`${fd}/sub`)
            fs.writeFileSync(`${fd}/sub/deep.txt`, 'deep', 'utf8')
            env.setFiles([['a.txt', 'a-v2']])
            let m = mockNth(`${fd}/sub`, code, 2)

            let r = await run(env)
            assert.equal(m.hit(), 1, '替身須實際被呼叫')
            assert.deepEqual(r.res, resOf({ failed: [failedOf('modify', 'a.txt')] }))
            assert.deepEqual(r.evs, [{ event: 'proc-diff-callfun-modify', id: 'a.txt', msg: 'can not remove other items in the result folder' }])
            assert.deepEqual(readFiles(fd), [['a.txt', 'a-v2'], ['sub/deep.txt', 'deep']])
            assert.deepEqual(readFiles(env.fds.fdDwStorage), [['a.txt', 'a-v1']])

            restoreAll()
            let r2 = await run(env)
            assert.deepEqual(r2.res, resOf({ modify: ['a.txt'] }))
            assert.deepEqual(readFiles(fd), [['a.txt', 'a-v2']])
        })

        it(`預設funModify: 結果夾之資料夾判定讀不到狀態(${code}), 一次者照常寫入, 一直讀不到者該項失敗而既有結果不變; 下輪成功`, async () => {
            let env = await start(`mkResult_${code}`, [['a.txt', 'a-v1']])
            await run(env)
            let fd = `${env.fds.fdResult}/a.txt`

            env.setFiles([['a.txt', 'a-v2']])
            let m1 = mockNth(fd, code)
            let r1 = await run(env)
            assert.equal(m1.hit(), 1, '替身須實際被呼叫')
            assert.deepEqual(r1.res, resOf({ modify: ['a.txt'] }))
            assert.deepEqual(readFiles(fd), [['a.txt', 'a-v2']])
            restoreAll()

            env.setFiles([['a.txt', 'a-v3']])
            let m2 = mockFs('lstatSync', fd, code)
            mocks.push(m2)
            let r2 = await run(env)
            assert.ok(m2.hit() >= 1, '替身須實際被呼叫')
            assert.deepEqual(r2.res, resOf({ failed: [failedOf('modify', 'a.txt')] }))
            assert.deepEqual(readFiles(fd), [['a.txt', 'a-v2']])
            assert.deepEqual(readFiles(env.fds.fdDwStorage), [['a.txt', 'a-v2']])
            restoreAll()

            let r3 = await run(env)
            assert.deepEqual(r3.res, resOf({ modify: ['a.txt'] }))
            assert.deepEqual(readFiles(fd), [['a.txt', 'a-v3']])
        })

    }

    //--- 刪除與清空後之確認

    let msgCleanTemp = 'can not clean the folder fdDwStorageTemp'
    let msgCleanAttime = 'can not clean the folder fdDwAttime'
    let msgRestore = 'can not restore a file in fdDwStorageTemp'

    //mockUnseen, 令wsemi之刪除類函數刪不掉仍在之項目fp, how為:
    //'once'、'keep': 讀不到狀態, fp之第nth次lstatSync拋出代碼code之錯誤, 'keep'者其後對fp之取狀態與列舉一直失敗(wsemi 1.9.128起回報錯誤碼; 之前當成不存在而回報成功);
    //'noop': 回報成功而未刪除, fp與其內項目之移除(unlinkSync、rmSync、rmdirSync)無作用
    let mockUnseen = (fp, code, nth, how) => {
        let fpTar = path.resolve(fp)
        let hits = { num: 0 }
        if (how === 'noop') {
            for (let name of ['unlinkSync', 'rmSync', 'rmdirSync']) {
                let ori = fs[name]
                let m = mock.method(fs, name, function(...args) {
                    if (typeof args[0] === 'string' && `${path.resolve(args[0])}${path.sep}`.startsWith(`${fpTar}${path.sep}`)) {
                        hits.num++
                        return
                    }
                    return ori.apply(this, args)
                })
                mocks.push({ restore: () => m.mock.restore() })
            }
            return hits
        }
        let num = 0
        let chkFail = (name) => {
            if (hits.num > 0) {
                return how === 'keep'
            }
            if (name === 'lstatSync' && ++num === nth) {
                hits.num++
                return true
            }
            return false
        }
        for (let name of ['lstatSync', 'statSync', 'readdirSync']) {
            let ori = fs[name]
            let m = mock.method(fs, name, function(...args) {
                if (typeof args[0] === 'string' && path.resolve(args[0]) === fpTar && chkFail(name)) {
                    let err = new Error(`${code}: mock failure, ${name} '${args[0]}'`)
                    err.code = code
                    throw err
                }
                return ori.apply(this, args)
            })
            mocks.push({ restore: () => m.mock.restore() })
        }
        return hits
    }

    //checkUnseen, 還原替身並確認其實際被呼叫
    let checkUnseen = (hits) => {
        restoreAll()
        assert.ok(hits.num >= 1, '替身須實際被呼叫')
    }

    for (let code of codes) {
        for (let how of ['once', 'keep', 'noop']) {

            //回報成功而未刪除者與錯誤碼無關, 只驗一次
            if (how === 'noop' && code !== codes[0]) {
                continue
            }

            //tag, desc, 讀不到狀態者帶系統錯誤碼, 回報成功而未刪除者於確認時看得到該項目仍在(沒有系統錯誤碼)
            let tag = how === 'noop' ? how : `${code}_${how}`
            let desc = { once: `讀不到其狀態(${code}, 其後照常)`, keep: `讀不到其狀態(${code}, 其後仍讀不到)`, noop: '回報成功而項目仍在' }[how]
            let codeExp = how === 'noop' ? undefined : code

            it(`預設funRemove: 刪除結果夾時${desc}, 該項失敗而結果夾與儲存區不變, 不得當成已刪除; 下輪刪除`, async () => {
                let env = await start(`unRemove_${tag}`, [['a.txt', 'a-v1'], ['b.txt', 'b-v1']])
                await run(env)
                env.setFiles([['b.txt', 'b-v1']])
                let before = snap(env)
                let hits = mockUnseen(`${env.fds.fdResult}/a.txt`, code, 2, how) //第1次為確認其為實體資料夾

                let r = await run(env)
                checkUnseen(hits)
                assert.deepEqual(r.res, resOf({ failed: [failedOf('remove', 'a.txt')], same: 1 }))
                assert.deepEqual(r.evsAll.map((v) => [v.event, v.msg, v.code]), [['proc-remove-callfun-remove', 'can not delete the result folder', codeExp]])
                assert.deepEqual(snap(env), before)

                let r2 = await run(env)
                assert.deepEqual(r2.res, resOf({ remove: ['a.txt'], same: 1 }))
                assert.deepEqual(readFiles(env.fds.fdResult), [['b.txt/b.txt', 'b-v1']])
            })

            it(`搬移階段: 移除未處理成功之新增檔時${desc}, 記錄錯誤且不同步, 該檔不得進入儲存區; 下輪仍判為新增而重試`, async () => {
                let env = await start(`unRestore_${tag}`, [['a.txt', 'a-v1']])
                await run(env)
                env.setFiles([['a.txt', 'a-v1'], ['n.txt', 'n-v1']])
                let storage = readFiles(env.fds.fdDwStorage)
                let hits = null

                let r = await run(env, { funAdd: failFun }, atMoveStart(() => {
                    hits = mockUnseen(`${env.fds.fdDwStorageTemp}/n.txt`, code, 1, how)
                }))
                checkUnseen(hits)
                assert.deepEqual(r.res, resOf({ failed: [failedOf('add', 'n.txt')], same: 1 }))
                assert.deepEqual(moveErrors(r), [[msgRestore, codeExp]])
                assert.deepEqual(readFiles(env.fds.fdDwStorage), storage)

                let r2 = await run(env)
                assert.deepEqual(r2.res, resOf({ add: ['n.txt'], same: 1 }))
                assert.deepEqual(readFiles(env.fds.fdDwStorage), [['a.txt', 'a-v1'], ['n.txt', 'n-v1']])
                assert.deepEqual(readFiles(env.fds.fdResult), [['a.txt/a.txt', 'a-v1'], ['n.txt/n.txt', 'n-v1']])
            })

            it(`搬移階段: 補回刪除失敗之檔前移除占位新檔時${desc}, 記錄錯誤且不同步, 舊檔保留原名; 下輪刪除與新增皆重試(Windows)`, async function() {
                if (!isWin) {
                    this.skip() //僅大小寫不同於非Windows為兩個檔, 無占位之新檔
                }
                let env = await start(`unBack_${tag}`, [['Data.txt', 'v1'], ['z.txt', 'z-v1']])
                await run(env)
                env.setFiles([['data.txt', 'v2'], ['z.txt', 'z-v1']])
                let storage = readFiles(env.fds.fdDwStorage)
                let hits = null

                let r = await run(env, { funRemove: failFun }, atMoveStart(() => {
                    hits = mockUnseen(`${env.fds.fdDwStorageTemp}/Data.txt`, code, 2, how) //第1次為判定有無占位之新檔
                }))
                checkUnseen(hits)
                assert.deepEqual(moveErrors(r), [[msgRestore, codeExp]])
                assert.deepEqual(readFiles(env.fds.fdDwStorage), storage)

                let r2 = await run(env)
                assert.deepEqual(sortRes(r2.res), resOf({ add: ['data.txt'], remove: ['Data.txt'], same: 1 }))
                assert.deepEqual(readFiles(env.fds.fdDwStorage), [['data.txt', 'v2'], ['z.txt', 'z-v1']])
            })

            it(`downloadFiles: 起手清空fdDwStorageTemp時${desc}, 整輪失敗, 前輪留下之檔不得當成下載成果; 下次成功`, async () => {
                let env = await start(`unStart_${tag}`, [['a.txt', 'a-v1']])
                let fd = env.fds.fdDwStorageTemp
                fs.writeFileSync(`${fd}/stale.txt`, 'stale', 'utf8')
                let hits = null
                let opt = { retry: 0, retryInterval: 10 }

                let r = await downloadFiles(env.st, fd, {
                    ...opt,
                    srLog: {
                        info: (v) => {
                            if (v.event === 'core' && v.msg === 'start...') {
                                hits = mockUnseen(fd, code, 1, how)
                            }
                        },
                    },
                }).then((v) => v.files.map((f) => f.name), (err) => [err.message, err.code])
                checkUnseen(hits)
                assert.deepEqual(r, [msgCleanTemp, codeExp])

                let r2 = await downloadFiles(env.st, fd, opt)
                assert.deepEqual(r2.files.map((v) => v.name), ['a.txt'])
                assert.deepEqual(readFiles(fd), [['a.txt', 'a-v1']])
            })

            it(`downloadFiles: 整輪失敗後清空fdDwStorageTemp時${desc}, 記錄cleanTemp之錯誤(不含路徑)而不取代原錯誤; 下次成功`, async () => {
                let env = await start(`unFail_${tag}`, [['a.txt', 'a-v1']])
                env.srv.setFault({ virtual: [{ name: 'v.txt', content: 'v', fail: true }, { name: 'w.txt', content: 'w' }] })
                let fd = env.fds.fdDwStorageTemp
                let hits = null
                let errs = []

                //a.txt已下載, v.txt下載失敗後無法重新連線, 於整輪失敗之當下(事件同步)裝替身
                let err = await downloadFiles(env.st, fd, {
                    retry: 0,
                    retryInterval: 10,
                    onTrace: (e) => {
                        if (e.type === 'fail') {
                            env.srv.setFault({ denyAuth: true })
                        }
                    },
                    srLog: {
                        error: (v) => {
                            errs.push(v)
                            if (v.event === 'core') {
                                hits = mockUnseen(fd, code, 1, how)
                            }
                        },
                    },
                }).then(() => null, (e) => e)
                checkUnseen(hits)
                assert.ok(String(err && err.message ? err.message : err).startsWith('ftpConn: '), '原錯誤為重新連線失敗')
                assert.deepEqual(errs.filter((v) => v.event === 'cleanTemp'), [{ event: 'cleanTemp', msg: how === 'noop' ? 'items still exist in the folder' : `operation failed (code ${code})` }])
                assert.deepEqual(readFiles(fd), [['a.txt', 'a-v1']])

                env.srv.setFault({ denyAuth: false, virtual: [] })
                let r2 = await downloadFiles(env.st, fd, { retry: 0, retryInterval: 10 })
                assert.deepEqual(r2.files.map((v) => v.name), ['a.txt'])
            })

            it(`預設funDownload: 清空fdDwAttime時${desc}, 取消本輪且既有資料不變, 舊hash檔不得隨之更新進fdDwCurrent; 下輪成功`, async () => {
                let env = await start(`unAttime_${tag}`, [['a.txt', 'a-v1'], ['b.txt', 'b-v1']])
                await run(env)
                env.setFiles([['a.txt', 'a-v2']])
                let before = snap(env)
                let hits = null

                let r = await run(env, {}, (v) => {
                    if (v.event === 'getVfps' && v.msg === 'done') { //下載完成而尚未計算hash
                        hits = mockUnseen(env.fds.fdDwAttime, code, 1, how)
                    }
                })
                checkUnseen(hits)
                checkCanceled(env, r, before, msgCleanAttime)
                assert.deepEqual(r.evsAll.map((v) => v.code), [codeExp])

                let r2 = await run(env)
                assert.deepEqual(r2.res, resOf({ modify: ['a.txt'], remove: ['b.txt'] }))
                assert.deepEqual(readIds(env.fds.fdDwCurrent), [['a.txt.json', 'a.txt']])
            })

            for (let isCancel of [false, true]) {

                it(`搬移階段: ${isCancel ? '本輪取消時' : '搬移後'}清空fdDwStorageTemp時${desc}, 記錄錯誤而非回報完成; 下輪下載前再清空`, async () => {
                    let env = await start(`unTemp_${isCancel}_${tag}`, [['a.txt', 'a-v1']])
                    let opt = { useExpandOnOldFiles: true }
                    if (isCancel) {
                        await run(env, opt)
                    }
                    let hits = null

                    let r = await run(env, opt, atMoveStart(() => {
                        hits = mockUnseen(env.fds.fdDwStorageTemp, code, 1, how)
                    }))
                    checkUnseen(hits)
                    assert.deepEqual(r.res, isCancel ? resOf({ msgCancel: 'no difference', same: 1 }) : resOf({ add: ['a.txt'] }))
                    assert.deepEqual(moveErrors(r), [[msgCleanTemp, codeExp]])
                    assert.deepEqual(r.infos.filter((v) => v.event === 'move-files-to-storage' && v.msg === 'done'), [])
                    assert.deepEqual(readFiles(env.fds.fdDwStorage), [['a.txt', 'a-v1']])
                    assert.deepEqual(readFiles(env.fds.fdDwStorageTemp), [['a.txt', 'a-v1']], '前提: 清空未成')

                    let r2 = await run(env, opt)
                    assert.deepEqual(r2.res, resOf({ msgCancel: 'no difference', same: 1 }))
                    assert.deepEqual(moveErrors(r2), [])
                    assert.deepEqual(readFiles(env.fds.fdDwStorageTemp), [])
                })

            }

        }
    }

    it('removeAndChk: 刪除檔案、刪除資料夾、清空資料夾成功與標的不存在者為success; 種類不合、確認不成者為error, 訊息不含路徑且系統錯誤碼在code', () => {
        let fd = `${fdRoot}/removeAndChk`
        let put = () => {
            fs.mkdirSync(`${fd}/sub/deep`, { recursive: true })
            fs.writeFileSync(`${fd}/sub/a.txt`, 'a', 'utf8')
            fs.writeFileSync(`${fd}/b.txt`, 'b', 'utf8')
        }
        put()
        assert.equal(removeAndChk('file', `${fd}/b.txt`).error, undefined)
        assert.equal(removeAndChk('file', `${fd}/b.txt`).error, undefined, '不存在')
        assert.equal(removeAndChk('folder', `${fd}/sub`).error, undefined)
        assert.equal(removeAndChk('folder', `${fd}/sub`).error, undefined, '不存在')
        assert.deepEqual(fs.readdirSync(fd), [])
        put()
        assert.equal(removeAndChk('items', fd).error, undefined)
        assert.deepEqual(fs.readdirSync(fd), [])
        assert.equal(removeAndChk('items', `${fd}/new`).error, undefined, '不存在者建立')
        assert.deepEqual(fs.readdirSync(`${fd}/new`), [])

        //種類不合者不刪除
        put()
        assert.ok(removeAndChk('file', `${fd}/sub`).error)
        assert.ok(removeAndChk('folder', `${fd}/b.txt`).error)
        assert.ok(removeAndChk('items', `${fd}/b.txt`).error)
        assert.deepEqual(readFiles(fd), [['b.txt', 'b'], ['sub/a.txt', 'a']])

        //wsemi刪除函數開始後一直讀不到狀態者, 錯誤帶碼(其自身可能只回不帶碼之字串)
        for (let code of codes) {
            for (let [how, fp] of [['file', `${fd}/b.txt`], ['folder', `${fd}/sub`]]) {
                for (let skip of [0, 1]) {
                    put()
                    let m = mockFs('lstatSync', fp, code, Infinity, skip)
                    mocks.push(m)
                    let r = removeAndChk(how, fp)
                    restoreAll()
                    assert.ok(m.hit() >= 1, `替身須實際被呼叫(${how} ${skip})`)
                    assert.equal(r.error.code, code, `${how} ${skip}`)
                    assert.ok(fs.existsSync(fp) || skip === 1, `${how} ${skip}`)
                }
            }
        }

        //刪除本身成功而確認時讀不到(取狀態、列舉各依方式): 刪除前之次數為wsemi所定, 為標的仍在時對其取狀態(列舉)之次數
        let msgs = []
        for (let code of codes) {
            for (let [how, fp, name, nth] of [['file', `${fd}/b.txt`, 'lstatSync', 2], ['folder', `${fd}/sub`, 'lstatSync', 2], ['items', fd, 'readdirSync', 2]]) {
                put()
                let m = mockFs(name, fp, code, 1, nth - 1)
                mocks.push(m)
                let r = removeAndChk(how, fp)
                restoreAll()
                assert.equal(m.hit(), 1, `替身須實際被呼叫(${how})`)
                assert.equal(r.error.code, code, how)
                assert.ok(how === 'items' ? readFiles(fd).length === 0 : !fs.existsSync(fp), `前提: 標的已刪除(${how})`)
                msgs.push(r.error.message)
            }
        }
        assert.deepEqual([...new Set(msgs)], codes.map((code) => `operation failed (code ${code})`))
    })

    //--- 名稱或路徑超過檔案系統上限

    //checkLong, 伺服器另有名稱過長之檔name(下載不了)時, 其餘檔案之變更、新增與刪除照常處理, 其後之輪為無差異
    let checkLong = async(env, name, opt) => {
        await run(env, opt)
        env.setFiles([['a.txt', 'a-v2'], ['c.txt', 'c-v1']])
        setVirtual(env, name, 'x')
        let isInc = opt.useExpandOnOldFiles
        let files = isInc ? [['a.txt', 'a-v2'], ['b.txt', 'b-v1'], ['c.txt', 'c-v1']] : [['a.txt', 'a-v2'], ['c.txt', 'c-v1']]

        let r = await run(env, opt)
        assert.deepEqual(r.evs, [])
        assert.deepEqual(sortRes(r.res), resOf({ add: ['c.txt'], modify: ['a.txt'], remove: isInc ? [] : ['b.txt'], same: isInc ? 1 : 0 }))
        assert.deepEqual(moveErrors(r), [])
        assert.deepEqual(r.errors.filter((v) => v.event === 'ftp.download' && v.attempts !== undefined).map((v) => v.name), [name], '名稱過長之檔列為下載失敗')
        assert.deepEqual(readFiles(env.fds.fdDwStorage), files)
        assert.deepEqual(readFiles(env.fds.fdResult), files.map(([k, v]) => [`${k}/${k}`, v]))

        let r2 = await run(env, opt)
        assert.deepEqual(r2.evs, [])
        assert.deepEqual(r2.res, resOf({ msgCancel: 'no difference', same: isInc ? 3 : 2 }))
        assert.deepEqual(readFiles(env.fds.fdDwStorage), files)
    }

    for (let useExpandOnOldFiles of [false, true]) {

        let mode = useExpandOnOldFiles ? '增量' : '全量'

        it(`${mode}模式: 伺服器之檔名使本機路徑超過檔案系統上限(真檔案系統, 取狀態實得ENAMETOOLONG), 只有該檔失敗, 其餘檔案每輪照常更新`, async () => {
            let env = await start(`long_${mode}`, [['a.txt', 'a-v1'], ['b.txt', 'b-v1']])
            let name = 'n'.repeat(32700)
            assert.throws(() => fs.lstatSync(`${env.fds.fdDwStorageTemp}/${name}`), { code: 'ENAMETOOLONG' }, '前提')
            await checkLong(env, name, { useExpandOnOldFiles })
        })

        it(`${mode}模式: 伺服器之檔名超過單一名稱之位元組上限(替身模擬非Windows檔案系統), 只有該檔失敗, 其餘檔案每輪照常更新`, async () => {
            let env = await start(`longByte_${mode}`, [['a.txt', 'a-v1'], ['b.txt', 'b-v1']])
            let name = `${'檔'.repeat(100)}.txt` //字元數於Windows可用, UTF-8位元組數超過255
            let hits = { lstatSync: 0, rename: 0 }
            let isOver = (p) => typeof p === 'string' && p.split(/[\\/]/).some((v) => Buffer.byteLength(v) > 255)
            for (let [obj, fun] of [[fs, 'lstatSync'], [fs, 'statSync'], [fs, 'unlinkSync'], [fs, 'copyFileSync'], [fs, 'writeFileSync'], [fs.promises, 'rename'], [fs.promises, 'copyFile']]) {
                let ori = obj[fun]
                let m = mock.method(obj, fun, function(...args) {
                    if (isOver(args[0]) || (fun !== 'writeFileSync' && isOver(args[1]))) { //writeFileSync之第2引數為內容, 其餘為目標路徑
                        hits[fun]++
                        let err = new Error(`ENAMETOOLONG: mock failure, ${fun} '${args[0]}'`)
                        err.code = 'ENAMETOOLONG'
                        if (obj === fs.promises) {
                            return Promise.reject(err)
                        }
                        throw err
                    }
                    return ori.apply(this, args)
                })
                mocks.push({ restore: () => m.mock.restore() })
            }
            await checkLong(env, name, { useExpandOnOldFiles })
            assert.ok(hits.lstatSync > 0 && hits.rename > 0, `替身須實際被呼叫(${JSON.stringify(hits)})`)
        })

        //--- 名稱本身可存而索引檔名(加.json)超過單一名稱上限: 該檔不下載而列失敗, 不得使其餘檔案停止更新

        for (let len of [251, 255]) {

            it(`${mode}模式: 伺服器之檔名可存而其索引檔名過長(${len}字元, 真檔案系統), 只有該檔失敗, 其餘檔案每輪照常更新`, async () => {
                let env = await start(`longIndex${len}_${mode}`, [['a.txt', 'a-v1'], ['b.txt', 'b-v1']])
                let name = 'n'.repeat(len)
                fs.writeFileSync(`${env.fds.fdDwAttime}/${name}`, 'x', 'utf8') //前提: 名稱本身可存
                assert.throws(() => fs.writeFileSync(`${env.fds.fdDwAttime}/${name}.json`, 'x', 'utf8'), '前提: 索引檔寫不出來')
                fs.unlinkSync(`${env.fds.fdDwAttime}/${name}`)
                await checkLong(env, name, { useExpandOnOldFiles })
            })

        }

        it(`${mode}模式: 索引檔名恰為上限之檔(250字元)照常下載、處理與存索引`, async () => {
            let env = await start(`longIndex250_${mode}`, [['a.txt', 'a-v1']])
            let name = 'n'.repeat(250)
            setVirtual(env, name, 'x')
            let r = await run(env, { useExpandOnOldFiles })
            assert.deepEqual(sortRes(r.res), resOf({ add: ['a.txt', name] }))
            assert.deepEqual(readFiles(env.fds.fdResult), [['a.txt/a.txt', 'a-v1'], [`${name}/${name}`, 'x']])
            assert.deepEqual(readFiles(env.fds.fdDwCurrent).map((v) => v[0]), ['a.txt.json', `${name}.json`])
        })

        it(`${mode}模式: fdDwStorage內既有之檔其索引檔名過長時, 沿用而不受影響, 其餘檔案照常更新`, async () => {
            let env = await start(`longIndexKept_${mode}`, [['a.txt', 'a-v1']])
            await run(env, { useExpandOnOldFiles })
            let name = 'n'.repeat(251)
            fs.writeFileSync(`${env.fds.fdDwStorage}/${name}`, 'kept', 'utf8')
            env.setFiles([['a.txt', 'a-v2']])
            setVirtual(env, name, 'x')
            let r = await run(env, { useExpandOnOldFiles })
            assert.deepEqual(r.evs, [])
            assert.deepEqual(r.res, resOf({ modify: ['a.txt'], same: 1 }))
            assert.deepEqual(readFiles(env.fds.fdDwStorage), [['a.txt', 'a-v2'], [name, 'kept']])
        })

    }

    it('downloadFiles: 不存索引檔, 名稱可存者照常下載', async () => {
        let env = await start('longIndexAlone', [])
        let name = 'n'.repeat(255)
        setVirtual(env, name, 'x')
        let r = await downloadFiles(env.st, env.fds.fdDwStorageTemp, { retry: 0 })
        assert.deepEqual([r.failed, r.files.map((v) => v.name)], [[], [name]])
    })

    it('預設funRemove: 自給funGetCurrent之主鍵過長(真檔案系統, 取狀態實得ENAMETOOLONG)者不可能有結果夾, 視為已刪除', async () => {
        let env = await start('longId', [['a.txt', 'a-v1']])
        await run(env)
        let id = 'n'.repeat(32700)
        assert.throws(() => fs.lstatSync(`${env.fds.fdResult}/${id}`), { code: 'ENAMETOOLONG' }, '前提')
        let r = await run(env, { funGetCurrent: async() => [{ id, hash: 'x' }] })
        assert.deepEqual(r.evs, [])
        assert.deepEqual(r.res, resOf({ add: ['a.txt'], remove: [id] }))
    })

    //--- readIsFile與站點

    it('readIsFile: 檔案為true, 不存在(ENOENT、ENOTDIR)、名稱過長(ENAMETOOLONG)、資料夾與連結為false, 讀不到狀態者拋固定訊息(不含路徑)且系統錯誤碼在code; readKind之種類與之一致', () => {
        let fd = `${fdRoot}/readIsFile`
        fs.mkdirSync(`${fd}/sub`, { recursive: true })
        fs.writeFileSync(`${fd}/a.txt`, 'a', 'utf8')
        fs.symlinkSync(path.resolve(`${fd}/sub`), `${fd}/link`, 'junction')
        assert.equal(readIsFile(`${fd}/a.txt`), true)
        assert.equal(readIsFile(`${fd}/none.txt`), false)
        assert.equal(readIsFile(`${fd}/a.txt/none.txt`), false)
        assert.equal(readIsFile(`${fd}/sub`), false)
        assert.equal(readIsFile(`${fd}/link`), false)
        assert.deepEqual(['a.txt', 'none.txt', 'sub', 'link'].map((v) => readKind(`${fd}/${v}`)), ['file', 'none', 'folder', 'link'].map((success) => ({ success })))
        for (let code of ['ENOENT', 'ENOTDIR', 'ENAMETOOLONG']) {
            let m = mockNth(`${fd}/a.txt`, code)
            assert.equal(readIsFile(`${fd}/a.txt`), false, code)
            assert.equal(m.hit(), 1, '替身須實際被呼叫')
            restoreAll()
            mockNth(`${fd}/a.txt`, code)
            assert.deepEqual(readKind(`${fd}/a.txt`), { success: 'none' }, code)
            restoreAll()
        }
        for (let code of [...codes, 'EACCES', 'EMFILE', 'EIO']) {
            let m = mockNth(`${fd}/a.txt`, code)
            assert.throws(() => readIsFile(`${fd}/a.txt`), (err) => err instanceof Error && err.message === msgState && err.code === code, code)
            assert.equal(m.hit(), 1, '替身須實際被呼叫')
            restoreAll()
        }
    })

    it('接線: src內有無檔案之判定皆經readIsFile(WDwdataFtp 5處、downloadFiles 1處), 不得出現fsIsFile; 資料夾判定fsIsFolder僅WDwdataFtp 3處; 刪除與清空皆經removeAndChk(WDwdataFtp 7處、downloadFiles 2處)', () => {
        //strip, 去除整列註解, 只比對程式碼
        let strip = (s) => s.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n')
        let count = (code, re) => [...code.matchAll(re)].length
        let reOld = /\bfsIsFile\b/g
        for (let s of ['if (!fsIsFile(fp)) {', `import isf from 'wsemi/src/fsIsFile.mjs'`, 'let { fsIsFile: chk } = w', 'fps.filter(fsIsFile)', 'a() //x\nw.fsIsFile(fp)']) {
            assert.equal(count(strip(s), reOld), 1, `掃描器須抓到: ${s}`)
        }
        for (let s of ['//不用wsemi之fsIsFile', ' * fsIsFile', 'readIsFile(fp)', 'fsIsFileName(fp)']) {
            assert.equal(count(strip(s), reOld), 0, `掃描器不得誤抓: ${s}`)
        }
        let nums = {}
        for (let name of fs.readdirSync('./src').filter((v) => v.endsWith('.mjs'))) {
            let code = strip(fs.readFileSync(`./src/${name}`, 'utf8'))
            assert.equal(count(code, reOld), 0, `${name}不得使用fsIsFile(讀不到狀態時回false, 會被當成不存在)`)
            let num = [count(code, /\breadIsFile\(/g), count(code, /\bfsIsFolder\(/g), count(code, /\bfsGetEntryKind\(/g), count(code, /\breadKind\(/g), count(code, /\bremoveAndChk\(/g), count(code, /\bfs(?:Delete|Clean)(?:File|Folder)\w*\(/g)]
            if (num.some((v) => v > 0)) {
                nums[name] = num
            }
        }
        assert.deepEqual(nums, {
            'WDwdataFtp.mjs': [5, 3, 0, 1, 7, 1], //直接呼叫之刪除1處: writeResult失敗時清除暫存檔(不取代原錯誤)
            'downloadFiles.mjs': [1, 0, 0, 0, 2, 1], //直接呼叫之刪除1處: removeResidue(其後以isResidueLeft確認並重試)
            'readIsFile.mjs': [0, 0, 1, 1, 0, 0],
            'removeAndChk.mjs': [0, 0, 0, 2, 0, 0],
        }, '站點數[readIsFile, fsIsFolder, fsGetEntryKind, readKind, removeAndChk, 直接呼叫wsemi之刪除或清空]; 增減站點須一併更新規則帳本R-FSE-06之站點表')
    })

    //--- 對照: 真的不存在者行為不變

    for (let code of ['ENOENT', 'ENOTDIR']) {

        it(`對照: 全量模式下載失敗之檔於判定前次檔案時已不存在(${code}), 不沿用而視為已刪除, 本輪照常`, async () => {
            let env = await prepKeep(`gone_${code}`)
            let m = mockNth(`${env.fds.fdDwStorage}/v.txt`, code, 2)
            let r = await run(env)
            assert.equal(m.hit(), 1, '替身須實際被呼叫')
            assert.deepEqual(sortRes(r.res), resOf({ modify: ['a.txt'], remove: ['v.txt'] }))
            assert.deepEqual(readFiles(env.fds.fdDwStorage), [['a.txt', 'a-v2']])
        })

        it(`對照: 搬移階段前次檔案已不存在(${code}), 變更處理失敗之檔不留於儲存區, 本輪無錯誤紀錄, 下輪為新增`, async () => {
            let env = await start(`goneRestore_${code}`, [['a.txt', 'a-v1'], ['b.txt', 'b-v1']])
            await run(env)
            env.setFiles([['a.txt', 'a-v2'], ['b.txt', 'b-v1']])
            let m = null
            let r = await run(env, { funModify: failFun }, atMoveStart(() => {
                m = mockNth(`${env.fds.fdDwStorage}/a.txt`, code)
            }))
            assert.equal(m.hit(), 1, '替身須實際被呼叫')
            assert.deepEqual(moveErrors(r), [])
            assert.deepEqual(readFiles(env.fds.fdDwStorage), [['b.txt', 'b-v1']])
            restoreAll()
            let r2 = await run(env)
            assert.deepEqual(r2.res, resOf({ add: ['a.txt'], same: 1 }))
        })

    }

    it('對照: 儲存區確實沒有下載失敗之檔時, 不沿用且不報錯, 其餘檔照常', async () => {
        let env = await prepKeep('goneReal')
        fs.unlinkSync(`${env.fds.fdDwStorage}/v.txt`)
        let r = await run(env)
        assert.deepEqual(sortRes(r.res), resOf({ modify: ['a.txt'] }))
        assert.deepEqual(r.evs, [])
        assert.deepEqual(readFiles(env.fds.fdDwStorage), [['a.txt', 'a-v2']])
    })

    it('對照: 前次檔案之位置為資料夾(非檔案)時, 判定同前: 不沿用亦不報錯', async () => {
        let env = await prepKeep('kindFolder')
        fs.unlinkSync(`${env.fds.fdDwStorage}/v.txt`)
        fs.mkdirSync(`${env.fds.fdDwStorage}/v.txt`)
        let r = await run(env, { funGetCurrent: async() => [] })
        assert.deepEqual(sortRes(r.res), resOf({ add: ['a.txt'] }))
        assert.deepEqual(r.evs, [])
    })

})
