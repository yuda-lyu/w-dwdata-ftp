import fs from 'fs'
import path from 'path'
import assert from 'assert/strict'
import downloadFiles from '../src/downloadFiles.mjs'
import { setup, run, resOf, sortRes, readFiles } from './lib/wdEnv.mjs'


//資料夾之路徑為「連結/../x」(sgud/rule R-SN-03、R-WT-07): 下載、逐項處理與搬移之檔案須落在系統解析該寫法所到之資料夾
//Windows之系統先依字面消去「..」(所到者為連結旁之x), 其他平台由連結所指處往上(所到者為連結目標旁之x); 另一處皆另置同名之他檔, 須全程不變
describe('upLink', function() {

    let fdRoot = path.resolve('./test/_tmp/upLink')
    let isWin = process.platform === 'win32'

    let env = null
    let lk = ''

    afterEach(async() => {
        if (lk !== '') {
            fs.unlinkSync(lk)
            lk = ''
        }
        if (env !== null) {
            await env.clean()
            env = null
        }
    })

    after(() => {
        fs.rmSync(fdRoot, { recursive: true, force: true })
    })

    //start, 建立假伺服器與連結lk(指向real/sub), 回傳{ up, hit, miss }: up為「連結/..」之寫法, hit為系統所到之資料夾, miss為另一處
    let start = async(tag, transportation, files) => {
        let cs = `${fdRoot}/${tag}`
        env = await setup(cs, { transportation, files })
        fs.mkdirSync(`${cs}/real/sub`, { recursive: true })
        fs.symlinkSync(`${cs}/real/sub`, `${cs}/lk`, 'junction')
        lk = `${cs}/lk`
        let [hit, miss] = isWin ? [cs, `${cs}/real`] : [`${cs}/real`, cs]
        return { up: `${lk}/..`, hit, miss }
    }

    //seed, 寫入檔案(連同上層資料夾)
    let seed = (fp, c) => {
        fs.mkdirSync(path.dirname(fp), { recursive: true })
        fs.writeFileSync(fp, c, 'utf8')
    }

    for (let transportation of ['SFTP', 'FTP']) {

        it(`downloadFiles(${transportation}): 第2參數為「連結/../x」時清空、下載與回傳之路徑皆為系統所到之資料夾, 另一處之同名檔不變`, async function() {
            let { up, hit, miss } = await start(`out${transportation}`, transportation, [['a.txt', 'a-new']])
            seed(`${hit}/dt/stale.txt`, 'stale') //下載前須清空
            seed(`${miss}/dt/a.txt`, 'decoy')
            let r = await downloadFiles(env.st, `${up}/dt`, { retry: 0, retryInterval: 10 })
            assert.deepEqual([r.files.map((v) => [v.name, fs.realpathSync(v.path)]), r.failed], [[['a.txt', fs.realpathSync(`${hit}/dt/a.txt`)]], []])
            assert.deepEqual([readFiles(`${hit}/dt`), readFiles(`${miss}/dt`)], [[['a.txt', 'a-new']], [['a.txt', 'decoy']]])
        })

        it(`downloadFiles(${transportation}): st.fdDownloadTemp為「連結/../x」時下載暫存區建於系統所到之資料夾, 另一處不建`, async function() {
            let { up, hit, miss } = await start(`tmp${transportation}`, transportation, [['a.txt', 'a-new']])
            let fdOut = `${env.fdSbx}/dt`
            let r = await downloadFiles({ ...env.st, fdDownloadTemp: `${up}/wt` }, fdOut, { retry: 0, retryInterval: 10 })
            assert.deepEqual([r.files.map((v) => v.name), readFiles(fdOut)], [['a.txt'], [['a.txt', 'a-new']]])
            assert.deepEqual([fs.existsSync(`${hit}/wt`), fs.existsSync(`${miss}/wt`)], [true, false])
        })

        for (let useExpandOnOldFiles of [false, true]) {

            it(`WDwdataFtp(${transportation}, ${useExpandOnOldFiles ? '增量' : '全量'}模式): 各資料夾為「連結/../x」時, 新增、變更、刪除與移除結果夾之舊項目皆作用於系統所到之資料夾, 另一處之同名檔不變`, async function() {
                let { up, hit, miss } = await start(`wd${transportation}${useExpandOnOldFiles}`, transportation, [['a.txt', 'a-v1'], ['b.txt', 'b-v1']])
                for (let k of ['fdTagRemove', 'fdDwStorageTemp', 'fdDwStorage', 'fdDwAttime', 'fdDwCurrent', 'fdResult', 'fdTaskCpActualSrc', 'fdTaskCpSrc']) {
                    env.fds[k] = `${up}/w/${k}`
                }
                env.st.fdDownloadTemp = `${up}/wt`
                seed(`${miss}/w/fdResult/a.txt/old.txt`, 'decoy')
                seed(`${miss}/w/fdDwStorage/a.txt`, 'decoy')
                seed(`${miss}/w/fdDwStorageTemp/a.txt`, 'decoy')
                let decoy = readFiles(miss).filter((v) => v[0].startsWith('w/'))
                assert.equal(decoy.length, 3)

                let r1 = await run(env, { useExpandOnOldFiles })
                assert.deepEqual([sortRes(r1.res), r1.errors], [resOf({ add: ['a.txt', 'b.txt'] }), []])
                assert.deepEqual(readFiles(`${hit}/w/fdResult`), [['a.txt/a.txt', 'a-v1'], ['b.txt/b.txt', 'b-v1']])
                assert.deepEqual(readFiles(`${hit}/w/fdDwStorage`), [['a.txt', 'a-v1'], ['b.txt', 'b-v1']])

                //第2輪: 變更a.txt(結果夾內另有舊項目, 須移除)
                seed(`${hit}/w/fdResult/a.txt/old.txt`, 'old')
                seed(`${hit}/w/fdResult/a.txt/oldSub/x.txt`, 'old')
                env.setFiles(useExpandOnOldFiles ? [['a.txt', 'a-v2']] : [['a.txt', 'a-v2'], ['b.txt', 'b-v1']])
                let r2 = await run(env, { useExpandOnOldFiles })
                assert.deepEqual([sortRes(r2.res), r2.errors], [resOf({ modify: ['a.txt'], same: 1 }), []])
                assert.deepEqual(readFiles(`${hit}/w/fdResult`), [['a.txt/a.txt', 'a-v2'], ['b.txt/b.txt', 'b-v1']])
                assert.deepEqual(readFiles(`${hit}/w/fdDwStorage`), [['a.txt', 'a-v2'], ['b.txt', 'b-v1']])

                //第3輪: 全量模式刪除b.txt
                if (!useExpandOnOldFiles) {
                    env.setFiles([['a.txt', 'a-v2']])
                    let r3 = await run(env, { useExpandOnOldFiles })
                    assert.deepEqual([sortRes(r3.res), r3.errors], [resOf({ remove: ['b.txt'], same: 1 }), []])
                    assert.deepEqual([readFiles(`${hit}/w/fdResult`), readFiles(`${hit}/w/fdDwStorage`)], [[['a.txt/a.txt', 'a-v2']], [['a.txt', 'a-v2']]])
                }

                assert.deepEqual(readFiles(miss).filter((v) => v[0].startsWith('w/')), decoy)
                assert.equal(fs.existsSync(`${miss}/wt`), false)
            })

        }

    }

})
