import assert from 'assert/strict'
import w from 'wsemi'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import WDwdataFtp from '../src/WDwdataFtp.mjs'
import { setup, run, resOf } from './lib/wdEnv.mjs'


//WDwdataFtp轉交downloadFiles之選項(retry、retryInterval、timeFile、timeRound、onTrace)於opt.debug為true時之警告(規則R-WD-05):
//讀取拋錯者由WDwdataFtp警告一次(reason為unreadable)並視為未給, 下游不再重複; 值無效者由downloadFiles警告一次(reason為invalid)
describe('optForward', function() {

    let fdRoot = './test/_tmp/optForward'

    let env = null
    beforeEach(async function() {
        env = await setup(`${fdRoot}/env`, { transportation: 'FTP', files: [['a.txt', 'a-content']] })
        getOptReader.resetWarned()
    })
    afterEach(async function() {
        getOptReader.resetWarned()
        await env.clean()
    })
    after(function() {
        w.fsDeleteFolder(fdRoot)
    })

    //kinds, 各鍵之[種類描述, 預設值描述]
    let kinds = {
        retry: ['a non-negative integer', '2'],
        retryInterval: ['a non-negative integer of milliseconds', '2000'],
        timeFile: ['a positive integer of milliseconds', '100000'],
        timeRound: ['a non-negative integer of milliseconds', '0'],
        onTrace: ['a function', 'null'],
    }
    let keys = Object.keys(kinds)
    let msgOf = (tag, k) => `[${tag}] invalid opt.${k}: must be ${kinds[k][0]}, using default ${kinds[k][1]}`
    let tagWd = 'w-dwdata-ftp WDwdataFtp'
    let tagDw = 'w-dwdata-ftp downloadFiles'

    //runWarn, 以optRound執行一輪並核對本輪結果, 回傳警告清單
    let runWarn = async(optRound, exp) => {
        let warns = []
        let r = await run(env, { debug: true, funLog: (msg, info) => warns.push([msg, info]), ...optRound })
        assert.deepEqual(r.res, exp)
        return warns
    }

    for (let isOwnDownload of [false, true]) {
        it(`轉交之五鍵讀取拋錯時, 各由WDwdataFtp警告恰一次(reason為unreadable), 照常以預設運作(${isOwnDownload ? '自給funDownload' : '預設下載'})`, async function() {
            let warns = []
            let opt = {
                ...env.fds,
                useShowLog: false,
                debug: true,
                funLog: (msg, info) => warns.push([msg, info]),
                ...(isOwnDownload ? { funDownload: async() => [{ id: 'a.txt', hash: 'h1' }], funAdd: async() => {} } : {}),
            }
            for (let k of keys) {
                Object.defineProperty(opt, k, {
                    enumerable: true,
                    get: () => {
                        throw new Error('getter error with secret-value')
                    },
                })
            }
            let ev = await WDwdataFtp(env.st, opt)
            let res = await new Promise((resolve) => ev.on('end', resolve))
            assert.deepEqual(res, resOf({ add: ['a.txt'] }))
            assert.deepEqual(warns, keys.map((k) => [msgOf(tagWd, k), { fn: tagWd, reason: 'unreadable', key: k }]))
        })
    }

    it('轉交之五鍵值無效時, 各由downloadFiles警告恰一次(reason為invalid)', async function() {
        let warns = await runWarn({ retry: -1, retryInterval: 'x', timeFile: 0, timeRound: 1.5, onTrace: 'x' }, resOf({ add: ['a.txt'] }))
        assert.deepEqual(warns, keys.map((k) => [msgOf(tagDw, k), { fn: tagDw, reason: 'invalid', key: k }]))
    })

    it('轉交之五鍵未給、為null或有效時不警告, 有效值確實傳達(retry為0時失敗1次即放棄, onTrace收到事件)', async function() {
        let types = []
        env.srv.setFault({ failRetr: 'a.txt', failRetrTimes: 1 })
        let warns = await runWarn({ retry: '0', retryInterval: null, timeFile: 5000, timeRound: undefined, onTrace: (e) => types.push(e.type) }, resOf({ msgCancel: 'error at proc-callfun-download' }))
        assert.deepEqual({ warns, types }, { warns: [], types: ['ls', 'attempt', 'fail', 'giveup'] })
    })

})
