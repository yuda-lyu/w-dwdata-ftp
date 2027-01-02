import fs from 'fs'
import path from 'path'
import assert from 'assert/strict'
import w from 'wsemi'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import downloadFiles from '../src/downloadFiles.mjs'
import WDwdataFtp from '../src/WDwdataFtp.mjs'
import { md5Str, setup, run, resOf, failedOf, readFiles } from './lib/wdEnv.mjs'


//下載結果與本輪結果(規則R-DL-05、R-WD-03、R-WD-06、R-WS-01)
describe('roundResult', function() {

    let fdRoot = './test/_tmp/roundResult'

    let env = null
    let mkEnv = async(o = {}) => {
        env = await setup(`${fdRoot}/env`, { transportation: 'FTP', files: [['a.txt', 'a-content']], ...o })
        return env
    }
    afterEach(async function() {
        await env.clean()
    })
    after(function() {
        w.fsDeleteFolder(fdRoot)
    })

    it('downloadFiles: files各項僅含name與path(完整下載之檔案)', async function() {
        await mkEnv({ files: [['a.txt', 'a-content'], ['b.txt', 'b-content']] })
        let r = await downloadFiles(env.st, env.fds.fdDwStorageTemp, { retry: 0 })
        assert.deepEqual(r, {
            files: ['a.txt', 'b.txt'].map((name) => ({ name, path: path.resolve(env.fds.fdDwStorageTemp, name) })),
            failed: [],
        })
    })

    //自給funGetCurrent之主鍵為有限數字者, 本輪結果之success與failed內之id維持為數字; 其檔名為該數字之字串
    describe('主鍵為有限數字', function() {

        //mkNum, fdDwStorage有0、123兩檔而伺服器只有a.txt, 兩者於比對為刪除
        let mkNum = async() => {
            await mkEnv()
            fs.writeFileSync(`${env.fds.fdDwStorage}/0`, 'zero', 'utf8')
            fs.writeFileSync(`${env.fds.fdDwStorage}/123`, 'num', 'utf8')
            return async() => [{ id: 0, hash: 'h0' }, { id: 123, hash: 'h1' }, { id: 'a.txt', hash: md5Str('a-content') }]
        }

        it('刪除處理成功之項自fdDwStorage移除, 不列為未處理', async function() {
            let funGetCurrent = await mkNum()
            let r = await run(env, { funGetCurrent, funRemove: async() => {} })
            assert.deepEqual(r.res, resOf({ remove: [0, 123], same: 1 }))
            assert.deepEqual(readFiles(env.fds.fdDwStorage), [['a.txt', 'a-content']])
            assert.deepEqual(r.infos.filter((v) => v.event === 'move-files-to-storage').map((v) => v.msg), ['start...', 'done'])
        })

        it('刪除處理失敗之項保留於fdDwStorage, 同輪成功之項照常移除', async function() {
            let funGetCurrent = await mkNum()
            let r = await run(env, {
                funGetCurrent,
                funRemove: async(v) => {
                    if (v.id === 0) {
                        throw new Error('funRemove failed')
                    }
                },
            })
            assert.deepEqual(r.res, resOf({ remove: [123], failed: [failedOf('remove', 0)], same: 1 }))
            assert.deepEqual(readFiles(env.fds.fdDwStorage), [['0', 'zero'], ['a.txt', 'a-content']])
        })

    })

    //fdDwStorage第1層之子資料夾不是下載之檔案, 不成為比對之一項(不呼叫任何處理函數、不寫hash檔)
    describe('fdDwStorage內之子資料夾', function() {

        for (let useExpandOnOldFiles of [false, true]) {
            it(`${useExpandOnOldFiles ? '增量' : '全量'}模式: 不列入比對, 不呼叫funRemove, 不寫入fdDwAttime與fdDwCurrent, 檔案照常處理`, async function() {
                await mkEnv()
                fs.mkdirSync(`${env.fds.fdDwStorage}/sub`)
                fs.writeFileSync(`${env.fds.fdDwStorage}/sub/s.txt`, 'sub', 'utf8')
                let ids = []
                let rec = (name) => async(v) => {
                    ids.push([name, v.id])
                }
                let opt = { useExpandOnOldFiles, funAdd: rec('add'), funModify: rec('modify'), funRemove: rec('remove') }
                let r = await run(env, opt)
                assert.deepEqual(r.res, resOf({ add: ['a.txt'] }))
                assert.deepEqual({ ids, evs: r.evs }, { ids: [['add', 'a.txt']], evs: [] })
                assert.deepEqual([fs.readdirSync(env.fds.fdDwAttime), fs.readdirSync(env.fds.fdDwCurrent)], [['a.txt.json'], ['a.txt.json']])
                assert.equal(fs.readFileSync(`${env.fds.fdDwStorage}/a.txt`, 'utf8'), 'a-content')
            })
        }

    })

    //funAfterStart、funBeforeEnd回傳之thenable(非原生Promise)同樣等待其完成
    it('funAfterStart與funBeforeEnd回傳thenable時等待其完成才進入下一階段與結束', async function() {
        await mkEnv()
        let seq = []
        let slow = (name) => () => {
            return {
                then: (resolve) => {
                    setTimeout(() => {
                        seq.push(name)
                        resolve()
                    }, 30)
                },
            }
        }
        await run(env, {
            funAfterStart: slow('funAfterStart'),
            funDownload: async() => {
                seq.push('funDownload')
                return [{ id: 'x.txt', hash: 'h1' }]
            },
            funAdd: async() => {},
            funBeforeEnd: slow('funBeforeEnd'),
        })
        seq.push('end')
        assert.deepEqual(seq, ['funAfterStart', 'funDownload', 'funBeforeEnd', 'end'])
    })

    //funAfterStart、funBeforeEnd給了而非函數者視為未給(規則R-DL-09): debug時各警告一次, 本輪照常
    it('funAfterStart與funBeforeEnd不是函數時視為未給, opt.debug為true時各警告一次(固定詞彙), 本輪照常', async function() {
        await mkEnv()
        let warns = []
        getOptReader.resetWarned()
        try {
            let r = await run(env, { funAfterStart: 'bad-value', funBeforeEnd: 1, debug: true, funLog: (msg) => warns.push(msg) })
            assert.deepEqual([r.res, r.evs], [resOf({ add: ['a.txt'] }), []])
        }
        finally {
            getOptReader.resetWarned()
        }
        assert.deepEqual(warns, ['funAfterStart', 'funBeforeEnd'].map((k) => `[w-dwdata-ftp WDwdataFtp] invalid opt.${k}: must be a function, using default null`))
    })

    //任務紀錄夾與進行中之另一輪重疊者, 由w-data-scheduler取消: 不呼叫任何使用端函數(含funBeforeEnd), 仍發出end事件, 先到者不受影響
    it('任務紀錄夾與進行中之另一輪相同時, 後到之輪取消, 不呼叫funDownload與funBeforeEnd, end事件照常收到結果', async function() {
        await mkEnv()
        let calls = []
        let once = (name) => {
            return WDwdataFtp(env.st, {
                ...env.fds,
                useShowLog: false,
                funDownload: async() => {
                    calls.push(`${name}-funDownload`)
                    return [{ id: 'x.txt', hash: 'h1' }]
                },
                funAdd: async() => {},
                funBeforeEnd: async(res) => {
                    calls.push(`${name}-funBeforeEnd-${res.msgCancel}`)
                },
            })
                .then((ev) => new Promise((resolve) => ev.on('end', resolve)))
        }
        let [r1, r2] = await Promise.all([once('r1'), once('r2')])
        assert.deepEqual([r1, r2], [resOf({ add: ['x.txt'] }), resOf({ msgCancel: 'another round is running with the same task record folders' })])
        assert.deepEqual(calls, ['r1-funDownload', 'r1-funBeforeEnd-'])
    })

})
