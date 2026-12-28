import fs from 'fs'
import assert from 'assert/strict'
import w from 'wsemi'
import downloadFiles from '../src/downloadFiles.mjs'
import WDwdataFtp from '../src/WDwdataFtp.mjs'
import { setup, resOf, failedOf, sortRes, readFiles } from './lib/wdEnv.mjs'


//使用端紀錄物件srLog之讀取(規則R-LOG-02): info、warn、error於呼叫當下各讀一次並取快照(先於建立任何工作資料夾),
//讀取拋錯者視為未提供該函數, 不使呼叫失敗, 其餘函數照常使用; 其後改動srLog不影響進行中之一輪
describe('srLogRead', function() {

    let fdRoot = './test/_tmp/srLogRead'
    let filesExp = [['a.txt', 'a-content'], ['b.txt', 'b-content']]

    let env = null
    beforeEach(async function() {
        env = await setup(`${fdRoot}/env`, { transportation: 'FTP', files: filesExp })
        env.srv.setFault({ failRetr: 'a.txt', failRetrTimes: 1 }) //a.txt失敗1次, 使error亦被呼叫
    })
    afterEach(async function() {
        await env.clean()
    })
    after(function() {
        w.fsDeleteFolder(fdRoot)
    })

    //fails, 紀錄warn: WDwdataFtp之warn於逐項處理失敗時由w-data-scheduler呼叫, 故令b.txt新增失敗
    let optWd = {
        funAdd: async(v) => {
            if (v.id === 'b.txt') {
                throw new Error('funAdd failed')
            }
        },
    }

    //entries, 兩個入口: 執行一次並核對結果與紀錄函數正常時相同
    let entries = {
        downloadFiles: {
            levels: ['info', 'error'],
            run: async(srLog, after = () => {}) => {
                let pm = downloadFiles(env.st, env.fds.fdDwStorageTemp, { srLog, retry: 1, retryInterval: 1 })
                after()
                let r = await pm
                assert.deepEqual({ files: readFiles(env.fds.fdDwStorageTemp), failed: r.failed }, { files: filesExp, failed: [] })
            },
        },
        WDwdataFtp: {
            levels: ['info', 'warn', 'error'],
            run: async(srLog, after = () => {}) => {
                let pm = WDwdataFtp(env.st, { ...env.fds, ...optWd, useShowLog: false, srLog, retry: 1, retryInterval: 1 })
                after()
                let ev = await pm
                let res = await new Promise((resolve) => ev.on('end', resolve))
                assert.deepEqual(sortRes(res), resOf({ add: ['a.txt'], failed: [failedOf('add', 'b.txt')] }))
            },
        },
    }

    //mkCount, 各函數呼叫次數之紀錄物件
    let mkCount = () => {
        let calls = { info: 0, warn: 0, error: 0 }
        let fns = {}
        for (let k of Object.keys(calls)) {
            fns[k] = () => {
                calls[k]++
            }
        }
        return { calls, fns }
    }

    //calledOf, 有被呼叫之函數名
    let calledOf = (calls) => {
        return Object.keys(calls).filter((k) => calls[k] > 0)
    }

    for (let [name, { levels, run }] of Object.entries(entries)) {

        it(`${name}: srLog各函數皆正常時, 所用之函數(${levels.join('、')})皆被呼叫(對照)`, async function() {
            let { calls, fns } = mkCount()
            await run(fns)
            assert.deepEqual(calledOf(calls), levels)
        })

        for (let bad of levels) {
            it(`${name}: srLog.${bad}之存取器拋錯時視為未提供該函數, 照常完成, 其餘函數照常呼叫`, async function() {
                let { calls, fns } = mkCount()
                let srLog = Object.defineProperty({ ...fns }, bad, {
                    enumerable: true,
                    get: () => {
                        throw new Error('getter error')
                    },
                })
                await run(srLog)
                assert.deepEqual(calledOf(calls), levels.filter((k) => k !== bad))
            })
        }

        it(`${name}: srLog為讀取即拋錯之Proxy時視為未提供任何函數, 照常完成`, async function() {
            let trap = () => {
                throw new Error('trap error')
            }
            await run(new Proxy({}, { get: trap, has: trap, getOwnPropertyDescriptor: trap, getPrototypeOf: trap, ownKeys: trap }))
        })

        it(`${name}: srLog各函數各只讀一次, 以srLog為this呼叫, 引數為一紀錄物件`, async function() {
            let { calls } = mkCount()
            let nums = {}
            let bads = []
            let srLog = {}
            for (let k of Object.keys(calls)) {
                nums[k] = 0
                Object.defineProperty(srLog, k, {
                    enumerable: true,
                    get: () => {
                        nums[k]++
                        return function(...args) {
                            calls[k]++
                            if (this !== srLog || args.length !== 1 || !w.iseobj(args[0])) {
                                bads.push(k)
                            }
                        }
                    },
                })
            }
            await run(srLog)
            assert.deepEqual({ nums, called: calledOf(calls), bads }, { nums: { info: 1, warn: 1, error: 1 }, called: levels, bads: [] })
        })

        it(`${name}: 呼叫後更換或刪除srLog之函數, 進行中者仍用呼叫當下之函數`, async function() {
            let { calls, fns } = mkCount()
            let nOther = 0
            let srLog = { ...fns }
            await run(srLog, () => {
                srLog.info = () => {
                    nOther++
                }
                delete srLog.warn
                delete srLog.error
            })
            assert.deepEqual({ called: calledOf(calls), nOther }, { called: levels, nOther: 0 })
        })

        it(`${name}: srLog為類別實例而函數在原型上者照常呼叫`, async function() {
            let { calls } = mkCount()
            class Logger {
                info() {
                    calls.info++
                }

                warn() {
                    calls.warn++
                }

                error() {
                    calls.error++
                }
            }
            await run(new Logger())
            assert.deepEqual(calledOf(calls), levels)
        })

        it(`${name}: srLog未給、為null或各鍵非函數時不紀錄, 照常完成`, async function() {
            for (let srLog of [undefined, null, { info: 1, warn: 'x', error: {} }]) {
                env.srv.setFault({ failRetr: 'a.txt', failRetrTimes: 1 })
                for (let k of ['fdDwStorage', 'fdDwCurrent', 'fdTaskCpActualSrc', 'fdTaskCpSrc']) {
                    w.fsCleanFolder(env.fds[k])
                }
                await run(srLog)
            }
        })

    }

    it('WDwdataFtp: srLog各函數之讀取先於建立任何工作資料夾', async function() {
        let fds = {}
        for (let k of ['fdTagRemove', 'fdDwStorageTemp', 'fdDwStorage', 'fdDwAttime', 'fdDwCurrent', 'fdResult', 'fdTaskCpActualSrc', 'fdTaskCpSrc']) {
            fds[k] = `${env.fdSbx}/new/${k}`
        }
        let seen = []
        let srLog = {}
        for (let k of ['info', 'warn', 'error']) {
            Object.defineProperty(srLog, k, {
                enumerable: true,
                get: () => {
                    seen.push([k, fs.existsSync(`${env.fdSbx}/new`)])
                    return () => {}
                },
            })
        }
        let ev = await WDwdataFtp(env.st, { ...fds, useShowLog: false, srLog, retry: 1, retryInterval: 1 })
        await new Promise((resolve) => ev.on('end', resolve))
        assert.deepEqual(seen, [['info', false], ['warn', false], ['error', false]])
    })

})
