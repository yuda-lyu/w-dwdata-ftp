import fs from 'fs'
import path from 'path'
import assert from 'assert/strict'
import w from 'wsemi'
import chkFolderPlace from '../src/chkFolderPlace.mjs'
import downloadFiles from '../src/downloadFiles.mjs'
import WDwdataFtp from '../src/WDwdataFtp.mjs'
import { setup, run, resOf, sortRes, readFiles } from './lib/wdEnv.mjs'


//下載目標資料夾fdDwStorageTemp之佔用(規則R-DL-15): 同一行程內, 另一個下載仍在使用相同或互相包含(依實際位置)之資料夾時,
//後到者於清空之前以固定訊息reject, 不影響先到者; downloadFiles於完成或失敗後釋放,
//WDwdataFtp下載之檔於處理與搬移時仍須讀取, 故於該輪結束(end事件)釋放
//各案皆於先到者之事件回調內同步起後到者, 故後到者之判定必在先到者進行中
describe('tempInUse', function() {

    let fdRoot = './test/_tmp/tempInUse'
    let msgInUse = `invalid fdDwStorageTemp: must not overlap the folder of a download in progress`
    let filesA = [['a.txt', 'A-a'], ['b.txt', 'A-b']]
    let filesB = [['a.txt', 'B-a'], ['b.txt', 'B-b']]

    let envA = null
    let envB = null
    let links = []
    beforeEach(async function() {
        envA = await setup(`${fdRoot}/A`, { transportation: 'FTP', files: filesA })
        envB = await setup(`${fdRoot}/B`, { transportation: 'FTP', files: filesB })
    })
    afterEach(async function() {
        for (let fp of links.splice(0)) {
            fs.rmdirSync(fp) //先拆連結, 不刪其目標
        }
        await envA.clean()
        await envB.clean()
    })
    after(function() {
        w.fsDeleteFolder(fdRoot)
    })

    //settle, 不拋錯之結果: 檔案清單或錯誤訊息
    let settle = (pm) => {
        return pm.then(
            (r) => ({ files: r.files.map((v) => [v.name, fs.readFileSync(v.path, 'utf8')]) }),
            (err) => ({ err: w.getErrorMessage(err) })
        )
    }

    let optDw = { retry: 0, retryInterval: 1 }

    //dwDuring, 以envA下載至fd, 於第2檔開始下載之當下(第1檔已下載完成)同步呼叫during
    let dwDuring = (fd, during) => {
        return settle(downloadFiles(envA.st, fd, {
            ...optDw,
            onTrace: (e) => {
                if (e.type === 'attempt' && e.name === 'b.txt') {
                    during()
                }
            },
        }))
    }

    //junction, 建立指向fd之目錄連結
    let junction = (fd, name) => {
        let fp = path.resolve(`${envA.fdSbx}/${name}`)
        fs.symlinkSync(path.resolve(fd), fp, 'junction')
        links.push(fp)
        return fp
    }

    it('downloadFiles: 進行中時, 以相同(相對或絕對路徑)、其內、其上層或經目錄連結指向同一處之資料夾呼叫者皆於清空前reject, 進行中者之結果不變; 其後可再使用', async function() {
        let fd = `${envA.fdSbx}/up/temp`
        fs.mkdirSync(`${fd}`, { recursive: true })
        fs.writeFileSync(`${envA.fdSbx}/up/keep.txt`, 'keep', 'utf8')
        let fds = [fd, path.resolve(fd), `${fd}/in`, `${envA.fdSbx}/up`, junction(fd, 'link'), `${junction(`${envA.fdSbx}/up`, 'linkUp')}/temp`]
        let pms = []
        let rA = await dwDuring(fd, () => {
            pms = fds.map((v) => settle(downloadFiles(envB.st, v, optDw)))
        })
        assert.deepEqual(rA, { files: filesA })
        assert.deepEqual(await Promise.all(pms), fds.map(() => ({ err: msgInUse })))
        assert.deepEqual(readFiles(`${envA.fdSbx}/up`), [['keep.txt', 'keep'], ['temp/a.txt', 'A-a'], ['temp/b.txt', 'A-b']])

        //完成後已釋放
        for (let v of fds.slice(0, 2)) {
            assert.deepEqual(await settle(downloadFiles(envB.st, v, optDw)), { files: filesB })
        }
    })

    it('downloadFiles: 資料夾互不包含者可同時下載(含名稱以對方名稱開頭者)', async function() {
        let fd = `${envA.fdSbx}/temp`
        let pm = null
        let rA = await dwDuring(fd, () => {
            pm = settle(downloadFiles(envB.st, `${fd}2`, optDw))
        })
        assert.deepEqual([rA, await pm], [{ files: filesA }, { files: filesB }])
    })

    it('任一方之實際位置無從判定(目標已不存在之目錄連結)者視為重疊, 皆可判定而互不包含者通過', function() {
        let fd = path.resolve(`${envA.fdSbx}/place`)
        for (let name of ['a', 'b', 'gone']) {
            fs.mkdirSync(`${fd}/${name}`, { recursive: true })
        }
        let fpLink = junction(`${fd}/gone`, 'place/link')
        fs.rmdirSync(`${fd}/gone`)
        assert.deepEqual([
            chkFolderPlace.chkInUse(`${fd}/a`, []),
            chkFolderPlace.chkInUse(`${fd}/a`, [`${fd}/b`]),
            chkFolderPlace.chkInUse(`${fd}/a`, [`${fd}/b`, fpLink]),
            chkFolderPlace.chkInUse(fpLink, [`${fd}/a`]),
        ], ['', '', msgInUse, msgInUse])
    })

    it('downloadFiles: 失敗後釋放, 同一資料夾可再使用', async function() {
        let fd = `${envA.fdSbx}/temp`
        envA.srv.setFault({ failLs: true })
        let rA = await settle(downloadFiles(envA.st, fd, optDw))
        assert.ok(w.isestr(rA.err) && rA.err !== msgInUse, JSON.stringify(rA))
        assert.deepEqual(await settle(downloadFiles(envB.st, fd, optDw)), { files: filesB })
    })

    it('downloadFiles: 檢測不合而reject者不佔用, 被拒者不使進行中者之佔用提前釋放', async function() {
        let fd = `${envA.fdSbx}/temp`
        let r0 = await settle(downloadFiles({ ...envA.st, hostname: '' }, fd, optDw))
        assert.deepEqual(r0, { err: 'invalid st.hostname: must be a non-empty string' })
        let pms = []
        let rA = await dwDuring(fd, () => {
            pms.push(settle(downloadFiles(envB.st, fd, optDw)))
            pms.push(settle(downloadFiles(envB.st, fd, optDw)))
        })
        assert.deepEqual([rA, ...await Promise.all(pms)], [{ files: filesA }, { err: msgInUse }, { err: msgInUse }])
    })

    //optRound, envB之一輪而暫存夾與envA相同(其餘資料夾互異)
    let runB = () => {
        return run(envB, { fdDwStorageTemp: envA.fds.fdDwStorageTemp })
    }

    for (let useExpandOnOldFiles of [false, true]) {
        it(`WDwdataFtp(${useExpandOnOldFiles ? '增量' : '全量'}模式): 下載完成後之處理階段仍佔用暫存夾, 其他輪與downloadFiles於清空前被拒, 本輪之結果與儲存不變, 結束後可再使用`, async function() {
            let rs = []
            let rA = await run(envA, {
                useExpandOnOldFiles,
                funAdd: async(v) => {
                    if (v.id === 'a.txt') {
                        rs.push(await runB())
                        rs.push(await settle(downloadFiles(envB.st, envA.fds.fdDwStorageTemp, optDw))) //被拒之輪結束後仍佔用
                    }
                },
            })
            assert.deepEqual(sortRes(rA.res), resOf({ add: ['a.txt', 'b.txt'] }))
            assert.deepEqual(rs[0].res, resOf({ msgCancel: 'error at proc-callfun-download' }))
            assert.deepEqual(rs[0].evs, [{ event: 'proc-callfun-download', msg: msgInUse }])
            assert.deepEqual(rs[1], { err: msgInUse })
            assert.deepEqual([readFiles(envA.fds.fdDwStorage), readFiles(envB.fds.fdDwStorage)], [filesA, []])

            //本輪已結束, 另一輪以同一暫存夾照常完成
            let rB = await runB()
            assert.deepEqual(sortRes(rB.res), resOf({ add: ['a.txt', 'b.txt'] }))
            assert.deepEqual(readFiles(envB.fds.fdDwStorage), filesB)
        })
    }

    it('WDwdataFtp: end事件之監聽函數內即可以同一暫存夾起下一個下載; 取消之輪亦釋放', async function() {
        let ev = await WDwdataFtp(envA.st, {
            ...envA.fds,
            ...optDw,
            useShowLog: false,
            funGetCurrent: async() => {
                throw new Error('can not get current')
            },
        })
        let r = await new Promise((resolve) => {
            ev.on('end', (res) => {
                let pm = settle(downloadFiles(envB.st, envA.fds.fdDwStorageTemp, optDw))
                resolve(pm.then((v) => [res.msgCancel, v]))
            })
        })
        assert.deepEqual(r, ['error at proc-callfun-getCurrent', { files: filesB }])
    })

    it('WDwdataFtp: 自給funDownload時不佔用暫存夾, 可於其內以downloadFiles下載至該夾', async function() {
        let r = await run(envA, {
            funDownload: async() => {
                let { files } = await downloadFiles(envA.st, envA.fds.fdDwStorageTemp, optDw)
                return files.map((v) => ({ id: v.name, hash: 'h1' }))
            },
        })
        assert.deepEqual(sortRes(r.res), resOf({ add: ['a.txt', 'b.txt'] }))
        assert.deepEqual(readFiles(envA.fds.fdResult), [['a.txt/a.txt', 'A-a'], ['b.txt/b.txt', 'A-b']])
    })

})
