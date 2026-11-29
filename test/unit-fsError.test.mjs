import fs from 'fs'
import path from 'path'
import { execFileSync } from 'child_process'
import assert from 'assert'
import w from 'wsemi'
import { setup, run, resOf, failedOf, sortRes, readFiles, readIds, md5Str, mockFs } from './lib/wdEnv.mjs'


//規格(sgud/rule/rulebook.md之R-FSE-01、R-FSE-02、R-FSE-04): wsemi之檔案函數(fsCreateFolder、fsCleanFolder等)失敗時回傳{ error }而不拋錯, WDwdataFtp之預設函數須檢查回傳,
//有error即拋出(訊息為wsemi之固定詞彙加錯誤碼, 不帶路徑; 以fs直接操作者為固定訊息):
//1. 預設funAdd、funModify建立結果夾或移除結果夾舊檔失敗: 該項列failed、不進fdDwCurrent、不搬入fdDwStorage, 其餘項照常處理, 下輪排除原因後重試成功
//2. 預設funDownload清空fdDwAttime失敗: 取消本輪, 不逐項處理, fdDwCurrent、fdDwStorage、fdResult維持前次內容, 下輪重試
//3. 結束時清空fdDwStorageTemp失敗: 僅記錄srLog.error(move-files-to-storage), 本輪取消時仍記錄未搬移
//4. (R-FSE-05) 預設funRemove: fdResult/<id>沒有任何項目(lstat回報ENOENT、ENOTDIR)視為已刪除; 存在而非實體資料夾(檔案、符號連結、目錄連結, 含目標已不存在者, 及具名管道等其他項目)或無法確認時該項failed, 不刪除亦不跟隨連結
//清空失敗以fs之替身對指定路徑拋出系統錯誤製造(實務上為檔案被占用或無權限), 建夾失敗亦同
describe('fsError', function() {

    let fdRoot = './test/_tmp/fsError'

    let msgEPERM = 'Error: operation failed (code EPERM)'
    let msgEBUSY = 'Error: operation failed (code EBUSY)'
    let msgRemoveOld = 'can not remove other items in the result folder'
    let msgNotFolder = 'invalid fd: must be a folder or not exist'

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
        assert.deepStrictEqual(sortRes(r2.res), resOf({ add: ['a.txt'] }))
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
        assert.deepStrictEqual(sortRes(r2.res), resOf({ modify: ['a.txt'] }))
        assert.deepStrictEqual(readFiles(env.fds.fdResult), [['a.txt/a.txt', 'a-v2'], ['b.txt/b.txt', 'b-v2']])
        assert.deepStrictEqual(readFiles(env.fds.fdDwStorage), [['a.txt', 'a-v2'], ['b.txt', 'b-v2']])
    })

    it('預設funAdd建立結果夾失敗(一次性EPERM)時, 該項列failed, 下輪成功', async () => {
        let env = await start('addCreate', [['a.txt', 'a-v1']])
        let m = mockFail('mkdirSync', `${env.fds.fdResult}/a.txt`, 'EPERM', 1)

        let r1 = await run(env)
        assert.deepStrictEqual(m.hit(), 1)
        assert.deepStrictEqual(sortRes(r1.res), resOf({ failed: [failedOf('add', 'a.txt')] }))
        assert.deepStrictEqual(r1.evs, [{ event: 'proc-add-callfun-add', id: 'a.txt', msg: msgEPERM }])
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
        assert.deepStrictEqual(r1.evs, [{ event: 'proc-diff-callfun-modify', id: 'a.txt', msg: msgEPERM }])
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
            assert.deepStrictEqual(r1.evs, [{ event: 'proc-callfun-download', msg: msgEPERM }])
            assert.deepStrictEqual([readFiles(env.fds.fdDwCurrent), readFiles(env.fds.fdDwStorage), readFiles(env.fds.fdResult)], before)

            m.restore()
            let r2 = await run(env, { useExpandOnOldFiles })
            assert.deepStrictEqual(sortRes(r2.res), resOf(useExpandOnOldFiles ? { modify: ['a.txt'] } : { modify: ['a.txt'], remove: ['b.txt'] }))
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
        assert.deepStrictEqual(r1.errors.filter((v) => v.event === 'move-files-to-storage').map((v) => v.msg), [msgEBUSY])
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
        assert.deepStrictEqual(r1.res, resOf({ msgCancel: 'no difference' }))
        assert.deepStrictEqual(r1.errors.filter((v) => v.event === 'move-files-to-storage').map((v) => v.msg), [msgEBUSY])
        assert.deepStrictEqual(r1.infos.filter((v) => v.event === 'move-files-to-storage').map((v) => v.msg), ['start...', 'round canceled, files are not moved'])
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
        assert.deepStrictEqual(r.res, resOf({ failed: [failedOf('remove', 'a.txt')] }))
        assert.deepStrictEqual(r.evs, [{ event: 'proc-remove-callfun-remove', id: 'a.txt', msg }])
        assert.deepStrictEqual(readFiles(env.fds.fdDwStorage), [['a.txt', 'a-v1'], ['b.txt', 'b-v1']])
        assert.deepStrictEqual(readIds(env.fds.fdDwCurrent), hashFiles('a.txt', 'b.txt'))
        assert.deepStrictEqual(readFiles(`${env.fds.fdResult}/b.txt`), [['b.txt', 'b-v1']])
    }

    //checkRemoved, 結果位置清空後下輪刪除成功
    let checkRemoved = async(env) => {
        let r = await run(env)
        assert.deepStrictEqual(r.res, resOf({ remove: ['a.txt'] }))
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
        assert.deepStrictEqual(r.res, resOf({ remove: ['a.txt'] }))
    })

    it('預設funRemove: 無法確認結果位置是否有項目(lstat回報EPERM)時該項failed; 排除後下輪成功', async () => {
        let { env, fp } = await removeRound('removeUnknown')
        let m = mockFail('lstatSync', fp, 'EPERM')

        let r = await run(env)
        assert.ok(m.hit() >= 1, '替身須實際被呼叫')
        checkRemoveFailed(env, r, 'can not check the result folder')

        m.restore()
        await checkRemoved(env)
    })

})
