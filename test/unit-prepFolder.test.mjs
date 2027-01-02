import fs from 'fs'
import path from 'path'
import assert from 'assert/strict'
import WDwdataFtp from '../src/WDwdataFtp.mjs'
import { setup, run, resOf, sortRes, readFiles, mockFs } from './lib/wdEnv.mjs'


//建構期建立資料夾之結果檢查(sgud/rule R-FSE-03): 本套件建立之3個資料夾建不起來或不是資料夾時於建構時拒絕, 訊息與錯誤碼同w-dwdata-builder對其所建資料夾者; 指向資料夾之連結照收
describe('prepFolder', function() {

    let fdRoot = path.resolve('./test/_tmp/prepFolder')

    //keysOwn為本套件建立與檢查者(依建立次序), keysBdr為w-dwdata-builder建立與檢查者
    let keysOwn = ['fdDwStorageTemp', 'fdDwStorage', 'fdResult']
    let keysBdr = ['fdDwAttime', 'fdDwCurrent', 'fdTaskCpActualSrc', 'fdTaskCpSrc']

    let clears = []
    afterEach(async() => {
        for (let f of clears.splice(0).reverse()) {
            await f()
        }
    })

    after(() => {
        fs.rmSync(fdRoot, { recursive: true, force: true })
    })

    //build, 於cs內以各自之子夾建構(over取代個別資料夾), 回傳[訊息, 錯誤碼, 錯誤物件之自有屬性, 下載函數之呼叫次數]; 建構成功者為['resolved']
    let build = async(cs, over) => {
        let n = 0
        let opt = { useShowLog: false }
        for (let k of [...keysOwn, ...keysBdr]) {
            opt[k] = `${cs}/${k}`
        }
        let st = { transportation: 'SFTP', hostname: '127.0.0.1', port: 1, username: 'u1', password: 'p1', fdDownloadTemp: `${cs}/wt` }
        let funDownload = async() => {
            n++
            return []
        }
        try {
            let ev = await WDwdataFtp(st, { ...opt, ...over, funDownload })
            await new Promise((resolve) => ev.on('end', resolve))
            return ['resolved']
        }
        catch (err) {
            return [err.message, err.code, Object.keys(err), n]
        }
    }

    //scenes, 建不起來之情形: [名稱, 準備(cs, 鍵)而回傳該鍵之路徑, 預期之錯誤碼]
    let scenes = [
        ['位置被檔案占用', (cs, k) => {
            fs.writeFileSync(`${cs}/${k}.file`, 'keep', 'utf8')
            return `${cs}/${k}.file`
        }, 'ENOTDIR'],
        ['上層為檔案', (cs, k) => {
            fs.writeFileSync(`${cs}/${k}.file`, 'keep', 'utf8')
            return `${cs}/${k}.file/sub`
        }, 'ENOTDIR'],
        ['建立遭拒(EPERM)', (cs, k) => {
            let m = mockFs('mkdirSync', `${cs}/${k}`, 'EPERM')
            clears.push(m.restore)
            return `${cs}/${k}`
        }, 'EPERM'],
    ]

    for (let [title, prep, code] of scenes) {

        for (let key of keysOwn) {
            it(`WDwdataFtp: ${key}${title}時於建構時以固定訊息拒絕, 錯誤碼設於code, 訊息不帶路徑, 不下載`, async function() {
                let cs = `${fdRoot}/${key}_${code}_${title.length}`
                fs.mkdirSync(cs, { recursive: true })
                let fp = prep(cs, key)
                let r = await build(cs, { [key]: fp })
                assert.deepEqual(r, [`invalid ${key}: can not be created or used as a folder`, code, ['code'], 0])

                //其後之資料夾不建立, 占用之檔案不變
                let later = [...keysOwn.slice(keysOwn.indexOf(key) + 1), ...keysBdr]
                assert.deepEqual(later.filter((k) => fs.existsSync(`${cs}/${k}`)), [])
                assert.ok(readFiles(cs).every((v) => v[1] === 'keep'))
            })
        }

        it(`其餘4個資料夾${title}時由w-dwdata-builder拒絕, 訊息格式與錯誤碼同上`, async function() {
            for (let key of keysBdr) {
                let cs = `${fdRoot}/${key}_${code}_${title.length}`
                fs.mkdirSync(cs, { recursive: true })
                let fp = prep(cs, key)
                let r = await build(cs, { [key]: fp })
                assert.deepEqual(r, [`invalid ${key}: can not be created or used as a folder`, code, ['code'], 0])
            }
        })

    }

    for (let key of keysOwn) {
        it(`WDwdataFtp: ${key}為指向資料夾之連結時建構照收, 連結仍在${key === 'fdResult' ? ', 照常完成一輪' : '(該輪由清空或列舉之檢查取消, 不於建構時拒絕)'}`, async function() {
            let cs = `${fdRoot}/link_${key}`
            let env = await setup(cs, { files: [['a.txt', 'x']] })
            clears.push(env.clean)
            fs.mkdirSync(`${cs}/real`, { recursive: true })
            fs.symlinkSync(path.resolve(`${cs}/real`), `${cs}/ln`, 'junction')
            clears.push(() => fs.unlinkSync(`${cs}/ln`))
            env.fds[key] = `${cs}/ln`
            let r = await run(env)
            if (key === 'fdResult') {
                assert.deepEqual([sortRes(r.res), r.errors], [resOf({ add: ['a.txt'] }), []])
                assert.deepEqual(readFiles(`${cs}/real`), [['a.txt/a.txt', 'x']])
            }
            else {
                assert.notEqual(r.res.msgCancel, '')
                assert.equal(typeof r.res.msgCancel, 'string')
                assert.deepEqual(readFiles(`${cs}/real`), [])
            }
            assert.ok(fs.lstatSync(`${cs}/ln`).isSymbolicLink())
        })
    }

})
