import fs from 'fs'
import path from 'path'
import { mock } from 'node:test'
import { execFileSync } from 'child_process'
import assert from 'assert'
import w from 'wsemi'
import downloadFiles from '../src/downloadFiles.mjs'
import { setup, run, resOf, failedOf, sortRes, readFiles, readIds, md5Str, mockFs } from './lib/wdEnv.mjs'
import { mkMountLink, rmMountLink } from './lib/mountLink.mjs'


//規格(sgud/rule/rulebook_fs.md之R-FSE-01、R-FSE-02、R-FSE-04): wsemi之檔案函數(fsCreateFolder、fsCleanFolder等)失敗時回傳{ error }而不拋錯, WDwdataFtp之預設函數須檢查回傳,
//失敗即以wsemi之chkFsResult拋出本套件之固定訊息(不帶路徑), 系統錯誤碼設於code; 以fs直接操作者亦為固定訊息並帶原錯誤之code(沒有者不設; 同由chkFsResult):
//error事件與srLog.error之紀錄(逐項函數、下載階段、move-files-to-storage)有系統錯誤碼時另有code欄, 本輪結果failed之各項只有訊息
//1. 預設funAdd、funModify建立結果夾或移除結果夾舊檔失敗: 該項列failed、不進fdDwCurrent、不搬入fdDwStorage, 其餘項照常處理, 下輪排除原因後重試成功
//2. 預設funDownload清空fdDwAttime或沿用前次檔案失敗: 取消本輪, 不逐項處理, fdDwCurrent、fdDwStorage、fdResult維持前次內容, 下輪重試
//3. 結束時清空fdDwStorageTemp失敗、搬移階段之複製、還原失敗: 僅記錄srLog.error(move-files-to-storage), 本輪取消時仍記錄未搬移
//4. (R-FSE-05) 預設funRemove: fdResult/<id>沒有任何項目(lstat回報ENOENT、ENOTDIR)視為已刪除; 存在而非實體資料夾(檔案、符號連結、目錄連結, 含目標已不存在者與掛載點型, 及具名管道等其他項目)或無法確認時該項failed, 不刪除亦不跟隨連結
//清空失敗以fs之替身對指定路徑拋出系統錯誤製造(實務上為檔案被占用或無權限), 建夾失敗亦同
describe('fsError', function() {

    let isWin = process.platform === 'win32'
    let fdRoot = './test/_tmp/fsError'

    let msgCreate = 'can not create the result folder'
    let msgDelete = 'can not delete the result folder'
    let msgCleanAttime = 'can not clean the folder fdDwAttime'
    let msgCleanTemp = 'can not clean the folder fdDwStorageTemp'
    let msgKeep = 'can not keep the previous file in fdDwStorageTemp'
    let msgCopyStorage = 'can not copy a downloaded file to fdDwStorage'
    let msgRestore = 'can not restore a file in fdDwStorageTemp'
    let msgRemoveOld = 'can not remove other items in the result folder'
    let msgNotFolder = 'invalid fd: must be a folder or not exist'
    let msgCheck = 'can not check the result folder'
    let msgReplace = 'can not replace the result file'
    let msgResolve = 'can not resolve a file name in fdDwStorage'
    let msgHash = 'can not write a hash file to fdDwAttime'

    //moveErrors, 搬移階段之錯誤紀錄[訊息, 系統錯誤碼]
    let moveErrors = (r) => r.errors.filter((v) => v.event === 'move-files-to-storage').map((v) => [v.msg, v.code])

    //atMoveStart, 於搬移開始之當下(事件同步)執行fun, 供只讓搬移階段之檔案操作失敗
    let atMoveStart = (fun) => (v) => {
        if (v.event === 'move-files-to-storage' && v.msg === 'start...') {
            fun()
        }
    }

    //fail, 使用端函數拋錯
    let failFun = async() => {
        throw new Error('fail')
    }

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

    let start = async(tag, files) => {
        let env = await setup(`${fdRoot}/${tag}`, { files })
        envs.push(env)
        return env
    }

    //mockFail, 見wdEnv之mockFs, 測試結束時還原
    let mockFail = (name, fp, code, times = Infinity) => {
        let m = mockFs(name, fp, code, times)
        mocks.push(m)
        return m
    }

    //hashFiles, id與其hash數據檔之預期清單(readIds之格式)
    let hashFiles = (...ids) => {
        return ids.sort().map((id) => [`${id}.json`, id])
    }

    it('預設funAdd移除結果夾舊檔失敗時(新結果已寫入), 該項列failed, 不進fdDwCurrent與fdDwStorage; 排除後下輪只剩新結果', async () => {
        let env = await start('addClean', [['a.txt', 'a-v1'], ['b.txt', 'b-v1']])
        fs.mkdirSync(`${env.fds.fdResult}/a.txt`)
        fs.writeFileSync(`${env.fds.fdResult}/a.txt/stale.txt`, 'stale', 'utf8')
        let m = mockFail('unlinkSync', `${env.fds.fdResult}/a.txt/stale.txt`, 'EPERM')

        let r1 = await run(env)
        assert.ok(m.hit() >= 1, '替身須實際被呼叫')
        assert.deepStrictEqual(sortRes(r1.res), resOf({ add: ['b.txt'], failed: [failedOf('add', 'a.txt')] }))
        assert.deepStrictEqual(r1.evs, [{ event: 'proc-add-callfun-add', id: 'a.txt', msg: msgRemoveOld }])
        assert.deepStrictEqual(readFiles(env.fds.fdResult), [['a.txt/a.txt', 'a-v1'], ['a.txt/stale.txt', 'stale'], ['b.txt/b.txt', 'b-v1']])
        assert.deepStrictEqual(readFiles(env.fds.fdDwStorage), [['b.txt', 'b-v1']])
        assert.deepStrictEqual(readIds(env.fds.fdDwCurrent), hashFiles('b.txt'))

        m.restore()
        let r2 = await run(env)
        assert.deepStrictEqual(sortRes(r2.res), resOf({ add: ['a.txt'], same: 1 }))
        assert.deepStrictEqual(readFiles(env.fds.fdResult), [['a.txt/a.txt', 'a-v1'], ['b.txt/b.txt', 'b-v1']])
        assert.deepStrictEqual(readFiles(env.fds.fdDwStorage), [['a.txt', 'a-v1'], ['b.txt', 'b-v1']])
        assert.deepStrictEqual(readIds(env.fds.fdDwCurrent), hashFiles('a.txt', 'b.txt'))
    })

    it('預設funModify移除結果夾舊檔失敗時(新結果已寫入), 該項列failed, fdDwCurrent與fdDwStorage維持前次內容, 其餘項照常; 排除後下輪成功', async () => {
        let env = await start('modifyClean', [['a.txt', 'a-v1'], ['b.txt', 'b-v1']])
        await run(env)
        fs.writeFileSync(`${env.fds.fdResult}/a.txt/stale.txt`, 'stale', 'utf8')
        env.setFiles([['a.txt', 'a-v2'], ['b.txt', 'b-v2']])
        let m = mockFail('unlinkSync', `${env.fds.fdResult}/a.txt/stale.txt`, 'EBUSY')

        let r1 = await run(env)
        assert.ok(m.hit() >= 1, '替身須實際被呼叫')
        assert.deepStrictEqual(sortRes(r1.res), resOf({ modify: ['b.txt'], failed: [failedOf('modify', 'a.txt')] }))
        assert.deepStrictEqual(r1.evs, [{ event: 'proc-diff-callfun-modify', id: 'a.txt', msg: msgRemoveOld }])
        assert.deepStrictEqual(readFiles(env.fds.fdDwStorage), [['a.txt', 'a-v1'], ['b.txt', 'b-v2']])
        let cur = readFiles(env.fds.fdDwCurrent)
        assert.deepStrictEqual(JSON.parse(cur[0][1]), { id: 'a.txt', hash: md5Str('a-v1') })
        assert.deepStrictEqual(readFiles(env.fds.fdResult), [['a.txt/a.txt', 'a-v2'], ['a.txt/stale.txt', 'stale'], ['b.txt/b.txt', 'b-v2']])

        m.restore()
        let r2 = await run(env)
        assert.deepStrictEqual(sortRes(r2.res), resOf({ modify: ['a.txt'], same: 1 }))
        assert.deepStrictEqual(readFiles(env.fds.fdResult), [['a.txt/a.txt', 'a-v2'], ['b.txt/b.txt', 'b-v2']])
        assert.deepStrictEqual(readFiles(env.fds.fdDwStorage), [['a.txt', 'a-v2'], ['b.txt', 'b-v2']])
    })

    it('預設funAdd建立結果夾失敗(一次性EPERM)時, 該項列failed, 下輪成功', async () => {
        let env = await start('addCreate', [['a.txt', 'a-v1']])
        let m = mockFail('mkdirSync', `${env.fds.fdResult}/a.txt`, 'EPERM', 1)

        let r1 = await run(env)
        assert.deepStrictEqual(m.hit(), 1)
        assert.deepStrictEqual(sortRes(r1.res), resOf({ failed: [failedOf('add', 'a.txt')] }))
        assert.deepStrictEqual(r1.evs, [{ event: 'proc-add-callfun-add', id: 'a.txt', msg: msgCreate }])
        assert.deepStrictEqual(readIds(env.fds.fdDwCurrent), [])

        let r2 = await run(env)
        assert.deepStrictEqual(sortRes(r2.res), resOf({ add: ['a.txt'] }))
        assert.deepStrictEqual(readFiles(env.fds.fdResult), [['a.txt/a.txt', 'a-v1']])
    })

    it('預設funModify建立結果夾失敗(一次性EPERM)時, 該項列failed, 下輪成功', async () => {
        let env = await start('modifyCreate', [['a.txt', 'a-v1']])
        await run(env)
        w.fsDeleteFolder(`${env.fds.fdResult}/a.txt`)
        env.setFiles([['a.txt', 'a-v2']])
        let m = mockFail('mkdirSync', `${env.fds.fdResult}/a.txt`, 'EPERM', 1)

        let r1 = await run(env)
        assert.deepStrictEqual(m.hit(), 1)
        assert.deepStrictEqual(sortRes(r1.res), resOf({ failed: [failedOf('modify', 'a.txt')] }))
        assert.deepStrictEqual(r1.evs, [{ event: 'proc-diff-callfun-modify', id: 'a.txt', msg: msgCreate }])
        assert.deepStrictEqual(readFiles(env.fds.fdDwStorage), [['a.txt', 'a-v1']])

        let r2 = await run(env)
        assert.deepStrictEqual(sortRes(r2.res), resOf({ modify: ['a.txt'] }))
        assert.deepStrictEqual(readFiles(env.fds.fdResult), [['a.txt/a.txt', 'a-v2']])
    })

    for (let useExpandOnOldFiles of [false, true]) {

        it(`預設funDownload清空fdDwAttime失敗時(${useExpandOnOldFiles ? '增量' : '全量'}模式), 取消本輪, fdDwCurrent、fdDwStorage、fdResult維持前次內容; 排除後下輪成功`, async () => {
            let env = await start(`attime_${useExpandOnOldFiles}`, [['a.txt', 'a-v1'], ['b.txt', 'b-v1']])
            await run(env, { useExpandOnOldFiles })
            let before = [readFiles(env.fds.fdDwCurrent), readFiles(env.fds.fdDwStorage), readFiles(env.fds.fdResult)]

            //b.txt已自伺服器移除(全量模式判定刪除)而a.txt變更, b之舊hash檔無法自fdDwAttime刪除
            env.setFiles([['a.txt', 'a-v2']])
            let m = mockFail('unlinkSync', `${env.fds.fdDwAttime}/b.txt.json`, 'EPERM')

            let r1 = await run(env, { useExpandOnOldFiles })
            assert.ok(m.hit() >= 1, '替身須實際被呼叫')
            assert.deepStrictEqual(r1.res, resOf({ msgCancel: 'error at proc-callfun-download' }))
            assert.deepStrictEqual(r1.evs, [{ event: 'proc-callfun-download', msg: msgCleanAttime }])
            assert.deepStrictEqual([readFiles(env.fds.fdDwCurrent), readFiles(env.fds.fdDwStorage), readFiles(env.fds.fdResult)], before)

            m.restore()
            let r2 = await run(env, { useExpandOnOldFiles })
            assert.deepStrictEqual(sortRes(r2.res), resOf(useExpandOnOldFiles ? { modify: ['a.txt'], same: 1 } : { modify: ['a.txt'], remove: ['b.txt'] }))
            assert.deepStrictEqual(readIds(env.fds.fdDwCurrent), useExpandOnOldFiles ? hashFiles('a.txt', 'b.txt') : hashFiles('a.txt'))
        })

    }

    it('搬移後清空fdDwStorageTemp失敗時, 檔案照常搬入fdDwStorage, 僅記錄move-files-to-storage之錯誤', async () => {
        let env = await start('tempClean', [['a.txt', 'a-v1']])
        let m = null

        //於搬移開始之當下(事件同步)才裝替身, 避免影響下載階段
        let r1 = await run(env, {}, (v) => {
            if (v.event === 'move-files-to-storage' && v.msg === 'start...') {
                m = mockFail('unlinkSync', `${env.fds.fdDwStorageTemp}/a.txt`, 'EBUSY')
            }
        })
        assert.ok(m !== null && m.hit() >= 1, '替身須實際被呼叫')
        assert.deepStrictEqual(sortRes(r1.res), resOf({ add: ['a.txt'] }))
        assert.deepStrictEqual(readFiles(env.fds.fdDwStorage), [['a.txt', 'a-v1']])
        assert.deepStrictEqual(moveErrors(r1), [[msgCleanTemp, 'EBUSY']])
        assert.deepStrictEqual(r1.infos.filter((v) => v.event === 'move-files-to-storage').map((v) => v.msg), ['start...'])
    })

    it('本輪取消時清空fdDwStorageTemp失敗, 仍記錄未搬移並記錄錯誤', async () => {
        let env = await start('tempCleanCancel', [['a.txt', 'a-v1']])
        await run(env)
        let m = null

        let r1 = await run(env, {}, (v) => {
            if (v.event === 'move-files-to-storage' && v.msg === 'start...') {
                m = mockFail('unlinkSync', `${env.fds.fdDwStorageTemp}/a.txt`, 'EBUSY')
            }
        })
        assert.ok(m !== null && m.hit() >= 1, '替身須實際被呼叫')
        assert.deepStrictEqual(r1.res, resOf({ msgCancel: 'no difference', same: 1 }))
        assert.deepStrictEqual(moveErrors(r1), [[msgCleanTemp, 'EBUSY']])
        assert.deepStrictEqual(r1.infos.filter((v) => v.event === 'move-files-to-storage').map((v) => v.msg), ['start...', 'round canceled, files are not moved'])
    })

    it('搬移階段拋出之錯誤沒有系統錯誤碼時(未下載即無檔可搬), 紀錄不含code欄', async () => {
        let env = await start('noCode', [['a.txt', 'a-v1']])
        let r = await run(env, {
            funDownload: async() => [{ id: 'a.txt', hash: 'h' }],
        })
        let rec = r.errors.filter((v) => v.event === 'move-files-to-storage')
        assert.deepStrictEqual(rec, [{ event: 'move-files-to-storage', msg: 'no files' }])
    })

    //--- chkFsResult之各呼叫點(固定訊息與錯誤碼): 沿用前次檔案、刪除結果夾、搬移、還原、起手清空

    it('downloadFiles起手清空fdDwStorageTemp失敗時reject固定訊息, code為系統錯誤碼, 不下載', async () => {
        let env = await start('cleanStart', [['a.txt', 'a-v1']])
        fs.writeFileSync(`${env.fds.fdDwStorageTemp}/stale.txt`, 'stale', 'utf8')
        let m = mockFail('unlinkSync', `${env.fds.fdDwStorageTemp}/stale.txt`, 'EPERM')

        let err = null
        await downloadFiles(env.st, env.fds.fdDwStorageTemp, { retry: 0, retryInterval: 10 })
            .catch((e) => {
                err = e
            })
        assert.ok(m.hit() >= 1, '替身須實際被呼叫')
        assert.deepStrictEqual([err && err.message, err && err.code], [msgCleanTemp, 'EPERM'])
        assert.deepStrictEqual(readFiles(env.fds.fdDwStorageTemp), [['stale.txt', 'stale']])
    })

    it('預設funDownload沿用下載失敗檔之前次檔案時複製失敗, 取消本輪且fdDwStorage不變', async () => {
        let env = await start('keepFail', [['a.txt', 'a-v1']])
        env.srv.setFault({ virtual: [{ name: 'v.txt', content: 'v-v1' }] })
        await run(env)
        env.setFiles([['a.txt', 'a-v2']])
        env.srv.setFault({ virtual: [{ name: 'v.txt', content: 'v-v2', fail: true }] })
        let m = mockFail('copyFileSync', `${env.fds.fdDwStorage}/v.txt`, 'EPERM')

        let r = await run(env)
        assert.ok(m.hit() >= 1, '替身須實際被呼叫')
        assert.deepStrictEqual(r.res, resOf({ msgCancel: 'error at proc-callfun-download' }))
        assert.deepStrictEqual(r.evs, [{ event: 'proc-callfun-download', msg: msgKeep }])
        assert.deepStrictEqual(readFiles(env.fds.fdDwStorage), [['a.txt', 'a-v1'], ['v.txt', 'v-v1']])
    })

    it('預設funDownload沿用名稱被拒者之前次檔案時複製失敗, 取消本輪且fdDwStorage不變(Windows)', async function() {
        if (!isWin) {
            this.skip() //非Windows不拒僅大小寫不同之名稱
        }
        //以僅大小寫不同而皆被拒之名稱驗: 保留裝置名等不能新建者留在原處, 不複製
        let env = await start('keepRejectedFail', [['a.txt', 'a-v1']])
        await run(env)
        fs.writeFileSync(path.resolve(`${env.fds.fdDwStorage}/k.txt`), 'prev-k', 'utf8')
        env.setFiles([['a.txt', 'a-v2']])
        env.srv.setFault({ virtual: [{ name: 'k.txt', content: 'new-k1' }, { name: 'K.TXT', content: 'new-k2' }] })
        let m = mockFail('copyFileSync', `${env.fds.fdDwStorage}/k.txt`, 'EPERM')

        let r = await run(env)
        assert.ok(m.hit() >= 1, '替身須實際被呼叫')
        assert.deepStrictEqual(r.res, resOf({ msgCancel: 'error at proc-callfun-download' }))
        assert.deepStrictEqual(r.evs, [{ event: 'proc-callfun-download', msg: msgKeep }])
        assert.deepStrictEqual(readFiles(env.fds.fdDwStorage), [['a.txt', 'a-v1'], ['k.txt', 'prev-k']])
    })

    it('預設funRemove刪除結果夾失敗時該項failed(固定訊息), 他項照常; 排除後下輪刪除成功', async () => {
        let env = await start('removeFail', [['a.txt', 'a-v1'], ['b.txt', 'b-v1']])
        await run(env)
        env.setFiles([['b.txt', 'b-v2']])
        let m = mockFail('rmSync', `${env.fds.fdResult}/a.txt`, 'EPERM')

        let r1 = await run(env)
        assert.ok(m.hit() >= 1, '替身須實際被呼叫')
        assert.deepStrictEqual(sortRes(r1.res), resOf({ modify: ['b.txt'], failed: [failedOf('remove', 'a.txt')] }))
        assert.deepStrictEqual(r1.evs, [{ event: 'proc-remove-callfun-remove', id: 'a.txt', msg: msgDelete }])
        assert.deepStrictEqual(readFiles(env.fds.fdResult), [['a.txt/a.txt', 'a-v1'], ['b.txt/b.txt', 'b-v2']])
        assert.deepStrictEqual(readFiles(env.fds.fdDwStorage), [['a.txt', 'a-v1'], ['b.txt', 'b-v2']])

        m.restore()
        let r2 = await run(env)
        assert.deepStrictEqual(sortRes(r2.res), resOf({ remove: ['a.txt'], same: 1 }))
        assert.deepStrictEqual(readFiles(env.fds.fdResult), [['b.txt/b.txt', 'b-v2']])
    })

    it('增量模式搬移新下載檔至fdDwStorage失敗時, 記錄固定訊息與錯誤碼', async () => {
        let env = await start('incCopy', [['a.txt', 'a-v1']])
        let m = null

        let r = await run(env, { useExpandOnOldFiles: true }, atMoveStart(() => {
            m = mockFail('copyFileSync', `${env.fds.fdDwStorageTemp}/a.txt`, 'ENOSPC')
        }))
        assert.ok(m !== null && m.hit() >= 1, '替身須實際被呼叫')
        assert.deepStrictEqual(moveErrors(r), [[msgCopyStorage, 'ENOSPC']])
        assert.deepStrictEqual(readFiles(env.fds.fdDwStorage), [])
    })

    it('全量模式還原未處理成功之變更檔(複製前次檔案)失敗時, 記錄固定訊息與錯誤碼, 不同步fdDwStorage', async () => {
        let env = await start('restoreModify', [['a.txt', 'a-v1']])
        await run(env)
        env.setFiles([['a.txt', 'a-v2']])
        let m = null

        let r = await run(env, { funModify: failFun }, atMoveStart(() => {
            m = mockFail('copyFileSync', `${env.fds.fdDwStorage}/a.txt`, 'EPERM')
        }))
        assert.ok(m !== null && m.hit() >= 1, '替身須實際被呼叫')
        assert.deepStrictEqual(moveErrors(r), [[msgRestore, 'EPERM']])
        assert.deepStrictEqual(readFiles(env.fds.fdDwStorage), [['a.txt', 'a-v1']])
    })

    it('全量模式移除未處理成功之新增檔(無前次檔案)失敗時, 記錄固定訊息與錯誤碼, 不同步fdDwStorage', async () => {
        let env = await start('restoreAdd', [['a.txt', 'a-v1']])
        let m = null

        let r = await run(env, { funAdd: failFun }, atMoveStart(() => {
            m = mockFail('unlinkSync', `${env.fds.fdDwStorageTemp}/a.txt`, 'EBUSY')
        }))
        assert.ok(m !== null && m.hit() >= 1, '替身須實際被呼叫')
        assert.deepStrictEqual(moveErrors(r), [[msgRestore, 'EBUSY']])
        assert.deepStrictEqual(readFiles(env.fds.fdDwStorage), [])
    })

    it('全量模式補回未處理成功之刪除檔失敗時, 記錄固定訊息與錯誤碼, 不同步fdDwStorage', async () => {
        let env = await start('restoreRemove', [['a.txt', 'a-v1'], ['b.txt', 'b-v1']])
        await run(env)
        env.setFiles([['b.txt', 'b-v2']])
        let m = null

        let r = await run(env, { funRemove: failFun }, atMoveStart(() => {
            m = mockFail('copyFileSync', `${env.fds.fdDwStorage}/a.txt`, 'EPERM')
        }))
        assert.ok(m !== null && m.hit() >= 1, '替身須實際被呼叫')
        assert.deepStrictEqual(moveErrors(r), [[msgRestore, 'EPERM']])
        assert.deepStrictEqual(readFiles(env.fds.fdDwStorage), [['a.txt', 'a-v1'], ['b.txt', 'b-v1']])
    })

    //--- 預設funRemove: 結果位置不是實體資料夾

    //removeRound, 第1輪新增a.txt與b.txt後, 移除結果夾fdResult/a.txt並自伺服器移除a.txt, 回傳環境與a.txt結果位置
    let removeRound = async(tag) => {
        let env = await start(tag, [['a.txt', 'a-v1'], ['b.txt', 'b-v1']])
        await run(env)
        let fp = `${env.fds.fdResult}/a.txt`
        w.fsDeleteFolder(fp)
        env.setFiles([['b.txt', 'b-v1']])
        return { env, fp }
    }

    //checkRemoveFailed, a.txt之刪除失敗: 列failed, 其前次內容與索引保留, 他項不受影響
    let checkRemoveFailed = (env, r, msg) => {
        assert.deepStrictEqual(r.res, resOf({ failed: [failedOf('remove', 'a.txt')], same: 1 }))
        assert.deepStrictEqual(r.evs, [{ event: 'proc-remove-callfun-remove', id: 'a.txt', msg }])
        assert.deepStrictEqual(readFiles(env.fds.fdDwStorage), [['a.txt', 'a-v1'], ['b.txt', 'b-v1']])
        assert.deepStrictEqual(readIds(env.fds.fdDwCurrent), hashFiles('a.txt', 'b.txt'))
        assert.deepStrictEqual(readFiles(`${env.fds.fdResult}/b.txt`), [['b.txt', 'b-v1']])
    }

    //checkRemoved, 結果位置清空後下輪刪除成功
    let checkRemoved = async(env) => {
        let r = await run(env)
        assert.deepStrictEqual(r.res, resOf({ remove: ['a.txt'], same: 1 }))
        assert.deepStrictEqual(readFiles(env.fds.fdDwStorage), [['b.txt', 'b-v1']])
    }

    //hasEntry, 路徑上是否有任何項目(不跟隨連結)
    let hasEntry = (fp) => {
        return fs.readdirSync(path.dirname(fp)).includes(path.basename(fp))
    }

    //removeLink, 移除連結本身(不跟隨), Windows之junction以rmdir移除, 其他以unlink移除
    let removeLink = (fp, isJunction) => {
        if (process.platform === 'win32' && isJunction) {
            fs.rmdirSync(fp)
        }
        else {
            fs.unlinkSync(fp)
        }
    }

    it('預設funRemove: 結果位置為檔案時該項failed且該檔不變; 移除後下輪成功', async () => {
        let { env, fp } = await removeRound('removeFile')
        fs.writeFileSync(fp, 'not-a-folder', 'utf8')

        let r = await run(env)
        checkRemoveFailed(env, r, msgNotFolder)
        assert.deepStrictEqual(fs.readFileSync(fp, 'utf8'), 'not-a-folder')

        fs.unlinkSync(fp)
        await checkRemoved(env)
    })

    for (let dangling of [false, true]) {

        it(`預設funRemove: 結果位置為${dangling ? '目標已不存在之' : ''}目錄連結時該項failed, 連結與其目標不變; 移除連結後下輪成功`, async () => {
            let { env, fp } = await removeRound(`removeJunction_${dangling}`)
            let fdOut = `${env.fdSbx}/outside`
            if (!dangling) {
                fs.mkdirSync(fdOut)
                fs.writeFileSync(`${fdOut}/keep.txt`, 'keep', 'utf8')
            }
            fs.symlinkSync(path.resolve(fdOut), path.resolve(fp), 'junction')
            try {
                let r = await run(env)
                checkRemoveFailed(env, r, msgNotFolder)
                assert.ok(hasEntry(fp), '連結須仍在')
                assert.deepStrictEqual(fs.readlinkSync(fp).replace(/\\$/, ''), path.resolve(fdOut))
                if (!dangling) {
                    assert.deepStrictEqual(readFiles(fdOut), [['keep.txt', 'keep']])
                }
                else {
                    assert.ok(!fs.existsSync(fdOut), '不得建出連結目標')
                }
            }
            finally {
                if (hasEntry(fp)) {
                    removeLink(fp, true)
                }
            }
            await checkRemoved(env)
        })

    }

    it('預設funRemove: 結果位置為掛載點型目錄連結(lstat回報為資料夾)時該項failed, 連結與其指向處不變; 移除連結後下輪成功(Windows)', async function() {
        let { env, fp } = await removeRound('removeMount')
        let fdOut = `${env.fdSbx}/elsewhere/outside`
        fs.mkdirSync(fdOut, { recursive: true })
        fs.writeFileSync(`${fdOut}/keep.txt`, 'keep', 'utf8')
        if (!mkMountLink(fp, fdOut)) {
            this.skip() //做不出該型態之連結(非Windows或查不到磁碟區GUID)
        }
        try {
            let r = await run(env)
            checkRemoveFailed(env, r, msgNotFolder)
            assert.ok(hasEntry(fp) && !fs.lstatSync(fp).isSymbolicLink(), '連結須仍在')
            assert.deepStrictEqual(readFiles(fdOut), [['keep.txt', 'keep']])
        }
        finally {
            rmMountLink(fp)
        }
        await checkRemoved(env)
    })

    it('預設funModify: 結果夾為掛載點型目錄連結時該項failed(固定訊息), 指向處不被寫入; 換回實體資料夾後成功(Windows)', async function() {
        let env = await start('writeMount', [['a.txt', 'a-v1']])
        await run(env)
        let fp = `${env.fds.fdResult}/a.txt`
        w.fsDeleteFolder(fp)
        let fdOut = `${env.fdSbx}/elsewhere/outside`
        fs.mkdirSync(fdOut, { recursive: true })
        fs.writeFileSync(`${fdOut}/keep.txt`, 'keep', 'utf8')
        if (!mkMountLink(fp, fdOut)) {
            this.skip()
        }
        try {
            env.setFiles([['a.txt', 'a-v2']])
            let r = await run(env)
            assert.deepStrictEqual(sortRes(r.res), resOf({ failed: [failedOf('modify', 'a.txt')] }))
            assert.deepStrictEqual(r.evs, [{ event: 'proc-diff-callfun-modify', id: 'a.txt', msg: msgCreate }])
            assert.deepStrictEqual(readFiles(fdOut), [['keep.txt', 'keep']])
            assert.deepStrictEqual(readFiles(env.fds.fdDwStorage), [['a.txt', 'a-v1']])
        }
        finally {
            rmMountLink(fp)
        }
        let r2 = await run(env)
        assert.deepStrictEqual(sortRes(r2.res), resOf({ modify: ['a.txt'] }))
    })

    it('預設funModify: 結果夾內之掛載點型目錄連結只移除連結本身, 指向處(含內層連結者)不變, 實體子資料夾照常移除(Windows)', async function() {
        let env = await start('othersMount', [['a.txt', 'a-v1']])
        await run(env)
        let fd = `${env.fds.fdResult}/a.txt`
        let fdOut = `${env.fdSbx}/elsewhere/outside`
        fs.mkdirSync(`${fdOut}/sub`, { recursive: true })
        fs.writeFileSync(`${fdOut}/sub/keep.txt`, 'keep', 'utf8')
        fs.mkdirSync(`${fd}/staledir`)
        fs.writeFileSync(`${fd}/staledir/x.txt`, 'x', 'utf8')
        let links = [`${fd}/mnt`, `${fd}/staledir/mnt2`]
        if (!links.every((l) => mkMountLink(l, fdOut))) {
            links.forEach((l) => rmMountLink(l))
            this.skip()
        }
        try {
            env.setFiles([['a.txt', 'a-v2']])
            let r = await run(env)
            assert.deepStrictEqual(sortRes(r.res), resOf({ modify: ['a.txt'] }))
            assert.deepStrictEqual(fs.readdirSync(fd), ['a.txt'])
            assert.deepStrictEqual(readFiles(fdOut), [['sub/keep.txt', 'keep']])
        }
        finally {
            links.filter((l) => fs.existsSync(path.dirname(l))).forEach((l) => rmMountLink(l))
        }
    })

    it('預設funRemove: 結果位置為檔案之符號連結時該項failed, 連結與其目標不變(無建立符號連結權限之環境略過)', async function() {
        let { env, fp } = await removeRound('removeSymlink')
        let fpOut = `${env.fdSbx}/outside.txt`
        fs.writeFileSync(fpOut, 'outside', 'utf8')
        try {
            fs.symlinkSync(path.resolve(fpOut), path.resolve(fp), 'file')
        }
        catch (err) {
            if (err.code === 'EPERM') {
                this.skip() //Windows未啟用開發人員模式且非系統管理員者不能建立檔案符號連結
            }
            throw err
        }
        try {
            let r = await run(env)
            checkRemoveFailed(env, r, msgNotFolder)
            assert.ok(hasEntry(fp), '連結須仍在')
            assert.deepStrictEqual(fs.readFileSync(fpOut, 'utf8'), 'outside')
        }
        finally {
            if (hasEntry(fp)) {
                removeLink(fp, false)
            }
        }
        await checkRemoved(env)
    })

    it('預設funRemove: 結果位置為具名管道(檔案、資料夾與連結以外之項目)時該項failed且不刪除(Windows之檔案系統無此類項目而略過)', async function() {
        if (process.platform === 'win32') {
            this.skip()
        }
        let { env, fp } = await removeRound('removeFifo')
        execFileSync('mkfifo', [fp], { windowsHide: true })
        try {
            let r = await run(env)
            checkRemoveFailed(env, r, msgNotFolder)
            assert.ok(hasEntry(fp) && fs.lstatSync(fp).isFIFO(), '具名管道須仍在')
        }
        finally {
            if (hasEntry(fp)) {
                fs.unlinkSync(fp)
            }
        }
        await checkRemoved(env)
    })

    it('預設funRemove: 結果位置沒有任何項目時視為已刪除', async () => {
        let { env } = await removeRound('removeNone')
        await checkRemoved(env)
    })

    it('預設funRemove: lstat回報ENOTDIR(上層非資料夾)時視為不存在', async () => {
        let { env, fp } = await removeRound('removeNotDir')
        let m = mockFail('lstatSync', fp, 'ENOTDIR')

        let r = await run(env)
        assert.ok(m.hit() >= 1, '替身須實際被呼叫')
        assert.deepStrictEqual(r.res, resOf({ remove: ['a.txt'], same: 1 }))
    })

    it('預設funRemove: 無法確認結果位置是否有項目(lstat回報EPERM)時該項failed; 排除後下輪成功', async () => {
        let { env, fp } = await removeRound('removeUnknown')
        let m = mockFail('lstatSync', fp, 'EPERM')

        let r = await run(env)
        assert.ok(m.hit() >= 1, '替身須實際被呼叫')
        checkRemoveFailed(env, r, msgCheck)

        m.restore()
        await checkRemoved(env)
    })

    //--- 固定訊息之錯誤帶系統錯誤碼: 以fs直接操作之各站點, 與hash檔之寫入

    //mockCond, 令fs之方法(name為'realpathSync.native'等)於cond(args, 第幾次符合)為true時拋出錯誤, code為undefined者錯誤不帶code(訊息帶路徑, 同Node原生錯誤)
    let mockCond = (name, isTar, code, nth = null) => {
        let [obj, key] = name === 'realpathSync.native' ? [fs.realpathSync, 'native'] : [fs, name]
        let ori = obj[key]
        let num = 0
        let hit = 0
        let m = mock.method(obj, key, function(...args) {
            if (isTar(args) && (nth === null || ++num === nth)) {
                hit++
                let err = new Error(`mock failure, ${name} '${path.resolve(String(args[0]))}'`)
                if (code !== undefined) {
                    err.code = code
                }
                throw err
            }
            return ori.apply(this, args)
        })
        mocks.push({ restore: () => m.mock.restore() })
        return () => hit
    }

    //isPath, 第i個引數是否為路徑fp
    let isPath = (fp, i = 0) => (args) => typeof args[i] === 'string' && path.resolve(args[i]) === path.resolve(fp)

    //sites, 各站點[說明, 固定訊息, 事件, 逐項之模式(空字串為下載階段), 裝設替身]: 第1輪a.txt為第1版, 第2輪為變更(removal者為刪除)
    let sites = [
        ['解析本機既有檔名(增量模式)', msgResolve, 'proc-callfun-download', '', (env, code) => mockCond('realpathSync.native', isPath(`${env.fds.fdDwStorage}/a.txt`), code)],
        ['預設funRemove確認結果夾有無項目', msgCheck, 'proc-remove-callfun-remove', 'remove', (env, code) => mockCond('lstatSync', isPath(`${env.fds.fdResult}/a.txt`), code)],
        ['預設funRemove刪除結果夾(確認種類之後一直讀不到狀態)', msgDelete, 'proc-remove-callfun-remove', 'remove', (env, code) => {
            let isTar = isPath(`${env.fds.fdResult}/a.txt`)
            let n = 0
            return mockCond('lstatSync', (args) => isTar(args) && ++n > 1, code)
        }],
        ['預設funModify以改名取代結果檔', msgReplace, 'proc-diff-callfun-modify', 'modify', (env, code) => mockCond('renameSync', isPath(`${env.fds.fdResult}/a.txt/a.txt`, 1), code)],
        ['預設funModify移除結果夾內其他項目', msgRemoveOld, 'proc-diff-callfun-modify', 'modify', (env, code) => mockCond('unlinkSync', isPath(`${env.fds.fdResult}/a.txt/stale.txt`), code)],
        ['預設funDownload寫入hash檔', msgHash, 'proc-callfun-download', '', (env, code) => mockCond('writeFileSync', isPath(`${env.fds.fdDwAttime}/a.txt.json`), code)],
    ]

    for (let [i, [desc, msg, event, mode, mockSite]] of sites.entries()) {
        for (let code of ['EPERM', 'EBUSY', undefined]) {

            it(`${desc}失敗(${code === undefined ? '原錯誤沒有系統錯誤碼' : code})時, error事件與srLog.error為固定訊息(不含路徑)${code === undefined ? '而無code欄' : '且code欄為該系統錯誤碼'}, 本輪結果只有訊息; 排除後下輪成功`, async () => {
                let env = await start(`code_${i}_${code}`, [['a.txt', 'a-v1'], ['b.txt', 'b-v1']])
                let opt = { useExpandOnOldFiles: i === 0 }
                await run(env, opt)
                fs.writeFileSync(`${env.fds.fdResult}/a.txt/stale.txt`, 'stale', 'utf8')
                env.setFiles(mode === 'remove' ? [['b.txt', 'b-v1']] : [['a.txt', 'a-v2'], ['b.txt', 'b-v1']])
                let before = [readFiles(env.fds.fdDwStorage), readFiles(env.fds.fdDwCurrent)]
                let hit = mockSite(env, code)

                let r1 = await run(env, opt)
                assert.ok(hit() >= 1, '替身須實際被呼叫')
                let rec = { event, ...(mode === '' ? {} : { id: 'a.txt' }), ...(code === undefined ? {} : { code }), msg }
                assert.deepStrictEqual(r1.evsAll, [rec])
                assert.deepStrictEqual(r1.errors.filter((v) => v.event === event), [rec])
                assert.deepStrictEqual(r1.res, mode === '' ? resOf({ msgCancel: 'error at proc-callfun-download' }) : resOf({ failed: [failedOf(mode, 'a.txt')], same: 1 }))
                assert.deepStrictEqual([readFiles(env.fds.fdDwStorage), readFiles(env.fds.fdDwCurrent)], before)

                mocks.splice(0).forEach((m) => m.restore())
                let r2 = await run(env, opt)
                assert.deepStrictEqual(r2.res, resOf(mode === 'remove' ? { remove: ['a.txt'], same: 1 } : { modify: ['a.txt'], same: 1 }))
                assert.deepStrictEqual(readFiles(env.fds.fdResult), [...(mode === 'remove' ? [] : [['a.txt/a.txt', 'a-v2']]), ['b.txt/b.txt', 'b-v1']])
            })

        }
    }

    it('預設funRemove: 結果位置確為檔案(非讀不到狀態)時, error事件為固定訊息而無code欄', async () => {
        let { env, fp } = await removeRound('codeNotFolder')
        fs.writeFileSync(fp, 'not-a-folder', 'utf8')
        let r = await run(env)
        assert.deepStrictEqual(r.evsAll, [{ event: 'proc-remove-callfun-remove', id: 'a.txt', msg: msgNotFolder }])
    })

    it('接線: src不得直接以fs寫檔, 以fs直接操作而拋之固定訊息皆經chkFsResult({ error: err }, 訊息)(3處)', () => {
        let strip = (v) => v.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n')
        let nums = {}
        for (let name of fs.readdirSync('./src').filter((v) => v.endsWith('.mjs'))) {
            let code = strip(fs.readFileSync(`./src/${name}`, 'utf8'))
            assert.deepStrictEqual([...code.matchAll(/\bfs\.(?:promises\.)?(?:write|append)\w*\(/g)], [], name)
            let n = [...code.matchAll(/\bchkFsResult\(\{ error: err \}, `/g)].length
            if (n > 0) {
                nums[name] = n
            }
        }
        assert.deepStrictEqual(nums, { 'WDwdataFtp.mjs': 3 })
    })

})
