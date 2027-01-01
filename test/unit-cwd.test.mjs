import fs from 'fs'
import path from 'path'
import { spawnSync } from 'child_process'
import assert from 'assert/strict'
import { md5Str, resOf, sortRes, readFiles, readIds } from './lib/wdEnv.mjs'


//工作資料夾、下載暫存區與downloadFiles之目標資料夾於呼叫當下定案為絕對路徑(sgud/rule R-WT-05): 呼叫後使用端改變工作目錄者, 各階段(含重新連線後之下載)仍只操作呼叫當下所指之資料夾
//切換工作目錄只於子行程(test/lib/cwdChild.mjs)內為之
describe('cwd', function() {

    let fdRoot = path.resolve('./test/_tmp/cwd')
    let fpChild = path.resolve('./test/lib/cwdChild.mjs')

    after(function() {
        fs.rmSync(fdRoot, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }) //曾作子行程工作目錄之夾, 子行程結束後短時間內可能刪不掉
    })

    //names, 各資料夾之預設名稱
    let names = {
        fdTagRemove: '_tagRemove',
        fdDwStorageTemp: '_dwStorageTemp',
        fdDwStorage: '_dwStorage',
        fdDwAttime: '_dwAttime',
        fdDwCurrent: '_dwCurrent',
        fdResult: '_result',
        fdTaskCpActualSrc: '_taskCpActualSrc',
        fdTaskCpSrc: '_taskCpSrc',
    }
    let nameDw = '_wftpDownloadTemp'

    //same內容未變, mod變更, neu新增, old只在前次
    let prev = [['mod.txt', 'mod-v1'], ['old.txt', 'old-v1'], ['same.txt', 'same-v1']]
    let now = [['mod.txt', 'mod-v2'], ['neu.txt', 'neu-v1'], ['same.txt', 'same-v1']]

    //snap, 資料夾內全部項目(資料夾以結尾之/標示)與檔案內容
    let snap = (fd) => {
        let dirs = fs.readdirSync(fd, { recursive: true, withFileTypes: true }).filter((v) => v.isDirectory())
        return [readFiles(fd), dirs.map((v) => `${path.relative(fd, path.join(v.parentPath, v.name)).split(path.sep).join('/')}/`).sort()]
    }

    //write, 於fd寫入前次之結果: 儲存檔、雜湊紀錄與結果檔; 暫存夾內另有他次所留之檔
    let write = (fd, files) => {
        for (let name of [...Object.values(names), nameDw]) {
            fs.mkdirSync(path.join(fd, name), { recursive: true })
        }
        for (let [name, content] of files) {
            fs.writeFileSync(path.join(fd, names.fdDwStorage, name), content, 'utf8')
            fs.writeFileSync(path.join(fd, names.fdDwCurrent, `${name}.json`), JSON.stringify({ id: name, hash: md5Str(content) }), 'utf8')
            fs.mkdirSync(path.join(fd, names.fdResult, name))
            fs.writeFileSync(path.join(fd, names.fdResult, name, name), content, 'utf8')
        }
        for (let name of [names.fdDwStorageTemp, names.fdDwAttime]) {
            fs.writeFileSync(path.join(fd, name, 'left.txt'), 'left', 'utf8')
        }
    }

    //runChild, 甲夾有前次數據, 乙夾有同名資料夾與同名項目而內容不同; 於甲夾呼叫後切換到乙夾, 回傳子行程之結果
    let runChild = (tag, genSc) => {
        let fd = path.join(fdRoot, tag)
        let [fdA, fdB, fdSrv] = ['a', 'b', 'srv'].map((v) => path.join(fd, v))
        fs.rmSync(fd, { recursive: true, force: true })
        write(fdA, prev)
        write(fdB, [['decoy.txt', 'b-decoy'], ['old.txt', 'b-old'], ['same.txt', 'b-same']])
        fs.writeFileSync(path.join(fdB, nameDw, 'decoy.part'), 'b-part', 'utf8')
        fs.mkdirSync(fdSrv)
        for (let [name, content] of now) {
            fs.writeFileSync(path.join(fdSrv, name), content, 'utf8')
        }
        let before = snap(fdB)
        let r = spawnSync(process.execPath, [fpChild, JSON.stringify({ fdA, fdB, fdSrv, ...genSc(fdA) })], { windowsHide: true, encoding: 'utf8', timeout: 60000 })
        let line = String(r.stdout).split('\n').find((v) => v.startsWith('RESULT '))
        assert.ok(r.status === 0 && line !== undefined, `子行程失敗: ${String(r.stderr).slice(0, 2000)}`)
        assert.deepEqual(snap(fdB), before, '呼叫後所切換到之資料夾不得改變')
        return { ...JSON.parse(line.slice('RESULT '.length)), fdA }
    }

    for (let [title, genFds, genSt] of [
        ['相對路徑', () => Object.fromEntries(Object.entries(names).map(([k, v]) => [k, `./${v}`])), () => ({ fdDownloadTemp: `./${nameDw}` })],
        ['未給(用預設之相對路徑)', () => ({}), () => ({})],
        ['絕對路徑', (fdA) => Object.fromEntries(Object.entries(names).map(([k, v]) => [k, path.join(fdA, v)])), (fdA) => ({ fdDownloadTemp: path.join(fdA, nameDw) })],
    ]) {

        for (let useExpandOnOldFiles of [false, true]) {

            it(`WDwdataFtp(${useExpandOnOldFiles ? '增量' : '全量'}模式): 資料夾${title}而呼叫後改變工作目錄, 下載、比對、逐項處理與搬移皆於呼叫當下之資料夾`, function() {
                let r = runChild(`wd-${useExpandOnOldFiles}-${title}`, (fdA) => ({
                    fn: 'WDwdataFtp',
                    st: genSt(fdA),
                    opt: { ...genFds(fdA), useExpandOnOldFiles, timeToleranceRemove: 3600000 },
                }))
                let at = (k) => path.join(r.fdA, names[k])
                let files = useExpandOnOldFiles ? [now[0], now[1], prev[1], now[2]] : now
                assert.deepEqual(sortRes(r.result), resOf({ add: ['neu.txt'], modify: ['mod.txt'], remove: useExpandOnOldFiles ? [] : ['old.txt'], same: useExpandOnOldFiles ? 2 : 1 }))
                assert.deepEqual(r.errors, [])
                assert.ok(r.numReconnect >= 1, '前提: 有檔案於重新連線後才下載')
                assert.deepEqual(readFiles(at('fdDwStorage')), files)
                assert.deepEqual(readFiles(at('fdResult')), files.map(([k, v]) => [`${k}/${k}`, v]))
                assert.deepEqual(readIds(at('fdDwCurrent')), files.map(([k]) => [`${k}.json`, k]))
                assert.deepEqual(readFiles(at('fdDwStorageTemp')), [])
                assert.equal(fs.readdirSync(at('fdTagRemove')).length, useExpandOnOldFiles ? 0 : 1, '待刪標記')
            })

        }

        it(`downloadFiles: 資料夾${title}而呼叫後改變工作目錄, 下載與重新連線後之下載皆於呼叫當下之資料夾, 回傳之路徑亦然`, function() {
            let r = runChild(`dl-${title}`, (fdA) => ({
                fn: 'downloadFiles',
                st: genSt(fdA),
                fdDwStorageTemp: genFds(fdA).fdDwStorageTemp ?? `./${names.fdDwStorageTemp}`,
            }))
            let fd = path.join(r.fdA, names.fdDwStorageTemp)
            assert.deepEqual(r.result.failed, [])
            assert.ok(r.numReconnect >= 1, '前提: 有檔案於重新連線後才下載')
            assert.deepEqual(readFiles(fd), now)
            assert.deepEqual(r.result.files.map((v) => [v.name, path.resolve(v.path)]).sort(), now.map(([k]) => [k, path.join(fd, k)]))
        })

    }

    it('downloadFiles: 全部檔案皆失敗時於呼叫當下之資料夾清空, 不清空所切換到之資料夾', function() {
        let r = runChild('dl-fail', () => ({ fn: 'downloadFilesFail', fdDwStorageTemp: `./${names.fdDwStorageTemp}` }))
        assert.equal(r.result.rejected, true)
        assert.deepEqual(readFiles(path.join(r.fdA, names.fdDwStorageTemp)), [])
    })

})
