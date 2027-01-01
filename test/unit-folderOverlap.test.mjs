import fs from 'fs'
import path from 'path'
import assert from 'assert'
import { mock } from 'node:test'
import downloadFiles from '../src/downloadFiles.mjs'
import WDwdataFtp from '../src/WDwdataFtp.mjs'
import fakeSftpServer from './lib/fakeSftpServer.mjs'
import { mkMountLink, rmMountLink } from './lib/mountLink.mjs'
import { readFiles, readIds, resOf, sortRes } from './lib/wdEnv.mjs'


//工作資料夾互不重疊(rulebook R-WD-09)與下載暫存區之位置(R-DL-07):
//  WDwdataFtp之8個工作資料夾(含未給而取預設者)依實際位置(跟進junction與符號連結、8.3短名、\\?\前綴, 尚不存在者以最長之既存上層推算)互不相同且互不包含,
//  實際位置無從判定者拒絕; st.fdDownloadTemp(使用預設funDownload時)不得為任一工作資料夾或其內; 皆以固定訊息(不帶路徑)拒絕, 且於建立任一資料夾、清空、下載之前
//  downloadFiles(可單獨使用): st.fdDownloadTemp不得為fdDwStorageTemp或其內, 兩者之一實際位置無從判定亦拒絕
describe('folderOverlap', function() {

    let root = path.resolve('test/_tmp/folderOverlap')
    let dirCwd = `${root}/cwd`
    let cwdOri = process.cwd()
    let srv = null
    let stBase = null

    let keys = ['fdTagRemove', 'fdDwStorageTemp', 'fdDwStorage', 'fdDwAttime', 'fdDwCurrent', 'fdResult', 'fdTaskCpActualSrc', 'fdTaskCpSrc']

    //固定訊息
    let msgOverlap = 'invalid working folders: they must not be the same or contain one another'
    let msgUnreadable = 'invalid working folders: they must be paths whose real location can be read'
    let msgTempStorage = 'invalid st.fdDownloadTemp: must be outside of fdDwStorageTemp'
    let msgTempWork = 'invalid st.fdDownloadTemp: must be outside of the working folders'
    let msgTempUnreadable = 'invalid st.fdDownloadTemp: must be a path whose real location can be read'
    let msgStoreUnreadable = 'invalid fdDwStorageTemp: must be a path whose real location can be read'

    //伺服器上之檔案
    let srvFiles = [['a.txt', 'a-content'], ['b.txt', 'b-content']]

    //treeOf, 資料夾內全部項目(資料夾、連結本身、檔案內容)之排序清單, 不跟進連結; 不存在者回'absent'
    let treeOf = (fd) => {
        if (!fs.existsSync(fd)) {
            return 'absent'
        }
        let out = []
        let walk = (d, rel) => {
            for (let e of fs.readdirSync(d, { withFileTypes: true })) {
                let r = rel === '' ? e.name : `${rel}/${e.name}`
                if (e.isSymbolicLink()) {
                    out.push([r, '<link>'])
                }
                else if (e.isDirectory()) {
                    out.push([r, '<dir>'])
                    walk(`${d}/${e.name}`, r)
                }
                else {
                    out.push([r, fs.readFileSync(`${d}/${e.name}`, 'utf8')])
                }
            }
        }
        walk(fd, '')
        return out.sort((a, b) => (a[0] < b[0] ? -1 : 1))
    }

    //seed, 建立資料夾並放一哨兵檔(拒絕後須原封不動; 被清空、同步或刪除即與快照不同)
    let seed = (fd) => {
        fs.mkdirSync(fd, { recursive: true })
        fs.writeFileSync(`${fd}/keep.txt`, `keep-${path.basename(fd)}`, 'utf8')
    }

    //foldersOf, 案之8個資料夾: 皆指向cs內尚不存在之各自子夾(拒絕後不得被建立), over取代之
    let foldersOf = (cs, over = {}) => {
        let o = {}
        for (let k of keys) {
            o[k] = `${cs}/nx/${k}`
        }
        return { ...o, ...over }
    }

    //links, 本案建立之連結, 案末先拆連結(只移除連結本身), 並回驗指向處內容完好
    let links = []
    let mkLink = (fdTarget, fpLink) => {
        fs.mkdirSync(path.dirname(fpLink), { recursive: true })
        fs.symlinkSync(path.resolve(fdTarget), fpLink, 'junction')
        links.push({ fpLink, fdTarget })
    }
    let rmLinks = () => {
        for (let { fpLink, fdTarget } of links.splice(0)) {
            let snap = treeOf(fdTarget)
            if (process.platform === 'win32') {
                fs.rmdirSync(fpLink)
            }
            else {
                fs.unlinkSync(fpLink)
            }
            assert.strict.deepEqual(treeOf(fdTarget), snap, 'removing a link must not touch its target')
        }
    }

    //tryBuild, 建構WDwdataFtp: 拒絕者回{ msg }, 否則跑完一輪回{ msg: 'resolved', res }(改前碼之紅測亦走此路, 故設上限避免懸置)
    let tryBuild = async (opt, st = stBase) => {
        let ev = null
        try {
            ev = await WDwdataFtp(st, { useShowLog: false, retry: 0, retryInterval: 10, ...opt })
        }
        catch (err) {
            return { msg: err.message, res: null }
        }
        let timer = null
        let res = await new Promise((resolve) => {
            timer = setTimeout(() => resolve('timeout'), 15000)
            ev.on('end', (r) => resolve(r))
        })
        clearTimeout(timer)
        return { msg: 'resolved', res }
    }

    //chkReject, 期望以msg拒絕, 且案資料夾與cwd原封不動(無新建之資料夾、既有內容不變)、未連線
    let chkReject = async (cs, opt, msg, st = stBase) => {
        let snap = treeOf(cs)
        let snapCwd = treeOf(dirCwd)
        let n = srv.getConnections()
        let r = await tryBuild(opt, st)
        assert.strict.equal(r.msg, msg)
        assert.strict.deepEqual(treeOf(cs), snap)
        assert.strict.deepEqual(treeOf(dirCwd), snapCwd)
        assert.strict.equal(srv.getConnections() - n, 0)
    }

    //chkRun, 期望照常跑完一輪: 兩檔皆新增, fdResult、fdDwStorage、fdDwCurrent內容正確, 暫存夾清空
    let chkRun = async (fds, st = stBase) => {
        let n = srv.getConnections()
        let r = await tryBuild(fds, st)
        assert.strict.equal(r.msg, 'resolved')
        assert.strict.deepEqual(sortRes(r.res), resOf({ add: ['a.txt', 'b.txt'] }))
        assert.strict.deepEqual(readFiles(fds.fdResult), [['a.txt/a.txt', 'a-content'], ['b.txt/b.txt', 'b-content']])
        assert.strict.deepEqual(readFiles(fds.fdDwStorage), srvFiles)
        assert.strict.deepEqual(readFiles(fds.fdDwStorageTemp), [])
        assert.strict.deepEqual(readIds(fds.fdDwCurrent).map(([rel, id]) => id).sort(), ['a.txt', 'b.txt'])
        assert.ok(srv.getConnections() - n >= 1) //確有連線, 作為拒絕案「連線數0」之對照
    }

    //mockReal, 令fs.realpathSync.native對fp拋出代碼EPERM(模擬無權限而實際位置無從判定)
    let mockReal = (fp) => {
        let ori = fs.realpathSync.native
        let target = path.resolve(fp)
        let hit = 0
        let m = mock.method(fs.realpathSync, 'native', function(p, ...args) {
            if (path.resolve(String(p)) === target) {
                hit++
                let err = new Error(`EPERM: mock failure, realpath '${p}'`)
                err.code = 'EPERM'
                throw err
            }
            return ori.call(this, p, ...args)
        })
        return { restore: () => m.mock.restore(), hit: () => hit }
    }

    //dl, 以downloadFiles下載, 回傳{ msg, names, failed }; msg為'resolved'或拒絕訊息
    let dl = async (st, fdTemp) => {
        try {
            let { files, failed } = await downloadFiles(st, fdTemp, { retry: 0, retryInterval: 10 })
            return { msg: 'resolved', names: files.map((v) => v.name).sort(), failed: failed.length }
        }
        catch (err) {
            return { msg: err.message }
        }
    }

    //chkDlReject, downloadFiles期望以msg拒絕, 且案資料夾原封不動(fdDwStorageTemp未清空)、未連線
    let chkDlReject = async (cs, fdTemp, fdStorage, msg) => {
        let snap = treeOf(cs)
        let n = srv.getConnections()
        let r = await dl({ ...stBase, fdDownloadTemp: fdTemp }, fdStorage)
        assert.strict.equal(r.msg, msg)
        assert.strict.deepEqual(treeOf(cs), snap)
        assert.strict.equal(srv.getConnections() - n, 0)
    }

    //short83, 回傳fd(名稱以'LongFolderName'起首)之8.3短名路徑; 本磁碟未產生短名者回null
    let short83 = (fd) => {
        let fp = `${path.dirname(fd)}/LONGFO~1`
        return process.platform === 'win32' && fs.existsSync(fp) && fs.realpathSync.native(fp) === fs.realpathSync.native(fd) ? fp : null
    }

    before(async function() {
        fs.rmSync(root, { recursive: true, force: true })
        fs.mkdirSync(dirCwd, { recursive: true })
        fs.mkdirSync(`${root}/srv`, { recursive: true })
        for (let [name, content] of srvFiles) {
            fs.writeFileSync(`${root}/srv/${name}`, content, 'utf8')
        }
        process.chdir(dirCwd)
        srv = await fakeSftpServer({ fdRoot: `${root}/srv`, username: 'u1', password: 'p1' })
        stBase = { transportation: 'SFTP', hostname: '127.0.0.1', port: srv.port, username: 'u1', password: 'p1', fdIni: '.', fdDownloadTemp: `${root}/wtemp` }
    })

    afterEach(function() {
        rmLinks()
        //cwd內只留空夾
        for (let name of fs.readdirSync(dirCwd)) {
            fs.rmSync(`${dirCwd}/${name}`, { recursive: true, force: true })
        }
    })

    after(async function() {
        process.chdir(cwdOri)
        await srv.close()
        fs.rmSync(root, { recursive: true, force: true })
    })

    //8個工作資料夾兩兩一對(28對)×〔相同、前者含後者、後者含前者〕
    for (let i = 0; i < keys.length; i++) {
        for (let j = i + 1; j < keys.length; j++) {
            let a = keys[i]
            let b = keys[j]

            it(`WDwdataFtp: opt.${a}與opt.${b}相同、前者含後者、後者含前者皆以固定訊息拒絕, 不建夾、不清空、不連線`, async function() {
                for (let [rel, va, vb] of [['same', 'base', 'base'], ['aInB', 'base', 'base/sub'], ['bInA', 'base/sub', 'base']]) {
                    let cs = `${root}/pair/${i}${j}${rel}`
                    seed(`${cs}/base`)
                    seed(`${cs}/base/sub`)
                    await chkReject(cs, foldersOf(cs, { [a]: `${cs}/${va}`, [b]: `${cs}/${vb}` }), msgOverlap)
                }
            })

        }
    }

    it('WDwdataFtp: 一夾經junction落在另一夾之內(文字上不含)亦拒絕, 對調亦然', async function() {
        let cs = `${root}/form/jin`
        seed(`${cs}/a`)
        mkLink(`${cs}/a`, `${cs}/j`)
        await chkReject(cs, foldersOf(cs, { fdDwStorage: `${cs}/a`, fdResult: `${cs}/j/sub` }), msgOverlap)
        await chkReject(cs, foldersOf(cs, { fdDwStorage: `${cs}/j/sub`, fdResult: `${cs}/a` }), msgOverlap)
    })

    it('WDwdataFtp: junction直接指向另一夾、指向另一夾之子夾, 皆拒絕', async function() {
        let cs = `${root}/form/jto`
        seed(`${cs}/a`)
        seed(`${cs}/a/sub`)
        mkLink(`${cs}/a`, `${cs}/j1`)
        mkLink(`${cs}/a/sub`, `${cs}/j2`)
        await chkReject(cs, foldersOf(cs, { fdDwAttime: `${cs}/a`, fdTaskCpSrc: `${cs}/j1` }), msgOverlap)
        await chkReject(cs, foldersOf(cs, { fdDwAttime: `${cs}/a`, fdTaskCpSrc: `${cs}/j2` }), msgOverlap)
    })

    it('WDwdataFtp: 兩個不同之junction指向同一夾即拒絕', async function() {
        let cs = `${root}/form/j2`
        seed(`${cs}/t`)
        mkLink(`${cs}/t`, `${cs}/j1`)
        mkLink(`${cs}/t`, `${cs}/j2`)
        await chkReject(cs, foldersOf(cs, { fdDwStorageTemp: `${cs}/j1`, fdDwCurrent: `${cs}/j2` }), msgOverlap)
    })

    it('WDwdataFtp: 掛載點型junction(指向磁碟區GUID, lstat回報為資料夾)落在另一夾亦拒絕', async function() {
        let cs = `${root}/form/mnt`
        seed(`${cs}/a`)
        fs.mkdirSync(`${cs}/m`, { recursive: true })
        if (!mkMountLink(`${cs}/m/ln`, `${cs}/a`)) {
            this.skip()
        }
        try {
            await chkReject(cs, foldersOf(cs, { fdResult: `${cs}/a`, fdTagRemove: `${cs}/m/ln` }), msgOverlap)
        }
        finally {
            rmMountLink(`${cs}/m/ln`)
        }
        assert.strict.deepEqual(treeOf(`${cs}/a`), [['keep.txt', 'keep-a']]) //拆除連結後指向處完好
    })

    it('WDwdataFtp: 結尾分隔字元、「.」與「..」段、相對與絕對路徑之寫法指向同一處, 皆拒絕', async function() {
        let cs = `${root}/form/str`
        seed(`${cs}/a`)
        let rel = path.relative(dirCwd, `${cs}/a`)
        for (let other of [`${cs}/a/`, `${cs}/a${path.sep}`, `${cs}/./a`, `${cs}/x/../a`, rel]) {
            await chkReject(cs, foldersOf(cs, { fdDwStorage: `${cs}/a`, fdDwAttime: other }), msgOverlap)
        }
    })

    it('WDwdataFtp: 大小寫僅不同之路徑於Windows指向同一處, 拒絕', async function() {
        if (process.platform !== 'win32') {
            this.skip()
        }
        let cs = `${root}/form/case`
        seed(`${cs}/AbC`)
        await chkReject(cs, foldersOf(cs, { fdDwStorage: `${cs}/AbC`, fdResult: `${cs}/aBc` }), msgOverlap)
    })

    it('WDwdataFtp: \\\\?\\前綴與8.3短名之寫法指向同一處, 拒絕(Windows)', async function() {
        if (process.platform !== 'win32') {
            this.skip()
        }
        let cs = `${root}/form/win`
        let fd = `${cs}/LongFolderName_overlap`
        seed(fd)
        await chkReject(cs, foldersOf(cs, { fdDwStorage: fd, fdResult: `\\\\?\\${path.resolve(fd)}` }), msgOverlap)
        let fpShort = short83(fd)
        if (fpShort !== null) {
            await chkReject(cs, foldersOf(cs, { fdDwStorage: fd, fdResult: `${fpShort}/sub` }), msgOverlap)
        }
    })

    it('WDwdataFtp: 尚不存在之路徑依最長之既存上層推算: 兩者皆不存在之相含、經junction之不存在子夾, 皆拒絕', async function() {
        let cs = `${root}/form/nx`
        seed(`${cs}/a`)
        mkLink(`${cs}/a`, `${cs}/j`)
        await chkReject(cs, foldersOf(cs, { fdDwStorage: `${cs}/n/p`, fdResult: `${cs}/n/p/q` }), msgOverlap)
        await chkReject(cs, foldersOf(cs, { fdDwStorage: `${cs}/a`, fdResult: `${cs}/j/new/deeper` }), msgOverlap)
    })

    it('WDwdataFtp: 任一工作資料夾之實際位置無從判定(懸空連結)即以固定訊息拒絕, 8個鍵皆然', async function() {
        let cs = `${root}/form/dang`
        seed(`${cs}/gone`)
        mkLink(`${cs}/gone`, `${cs}/dang`)
        fs.rmSync(`${cs}/gone`, { recursive: true, force: true })
        for (let k of keys) {
            await chkReject(cs, foldersOf(cs, { [k]: `${cs}/dang` }), msgUnreadable)
            await chkReject(cs, foldersOf(cs, { [k]: `${cs}/dang/sub` }), msgUnreadable)
        }
    })

    it('WDwdataFtp: 工作資料夾之實際位置因無權限而無從判定(替身EPERM)即以固定訊息拒絕', async function() {
        let cs = `${root}/form/eperm`
        seed(`${cs}/a`)
        let m = mockReal(`${cs}/a`)
        try {
            await chkReject(cs, foldersOf(cs, { fdDwAttime: `${cs}/a` }), msgUnreadable)
            assert.ok(m.hit() > 0)
        }
        finally {
            m.restore()
        }
    })

    it('WDwdataFtp: 所給之值與未給而取預設之夾重疊即拒絕(相同、在內、包含全部預設夾), 預設夾不被建立或清空', async function() {
        let cs = `${root}/form/def`
        fs.mkdirSync(cs, { recursive: true })
        seed(`${dirCwd}/_dwStorage`)
        seed(`${dirCwd}/_dwStorageTemp`)
        for (let opt of [
            { fdResult: './_dwStorage' },
            { fdDwStorage: './_result/sub' },
            { fdDwStorageTemp: '.' },
            { fdDwCurrent: path.resolve(`${dirCwd}/_taskCpSrc`) },
            { fdTagRemove: `${dirCwd}/_dwAttime` },
        ]) {
            await chkReject(cs, opt, msgOverlap)
        }
    })

    it('次序: 其他選項之檢測先於資料夾關係, 資料夾關係先於st.fdDownloadTemp, 一律於建立資料夾之前', async function() {
        let cs = `${root}/order`
        seed(`${cs}/a`)
        let same = { fdDwStorage: `${cs}/a`, fdResult: `${cs}/a` }
        await chkReject(cs, { ...foldersOf(cs, same), timeToleranceRemove: -1 }, 'invalid opt.timeToleranceRemove: must be a non-negative safe integer')
        await chkReject(cs, foldersOf(cs, { ...same, fdTaskCpSrc: '' }), 'invalid opt.fdTaskCpSrc: must be a non-empty string')
        await chkReject(cs, foldersOf(cs, same), msgOverlap, { ...stBase, fdDownloadTemp: '' })
        await chkReject(cs, foldersOf(cs, same), msgOverlap, { ...stBase, fdDownloadTemp: `${cs}/a` })
        seed(`${cs}/gone`)
        mkLink(`${cs}/gone`, `${cs}/dang`)
        fs.rmSync(`${cs}/gone`, { recursive: true, force: true })
        await chkReject(cs, foldersOf(cs, { fdDwStorage: `${cs}/dang` }), msgUnreadable, { ...stBase, fdDownloadTemp: `${cs}/dang` })
    })

    //st.fdDownloadTemp(使用預設funDownload時): 於建構時即拒, 不必等到下載階段
    it('WDwdataFtp: st.fdDownloadTemp為fdDwStorageTemp或其內(含junction、結尾分隔字元、尚不存在者)於建構時即拒', async function() {
        let cs = `${root}/temp/store`
        seed(`${cs}/st`)
        mkLink(`${cs}/st`, `${cs}/j`)
        let fds = foldersOf(cs, { fdDwStorageTemp: `${cs}/st` })
        for (let fd of [`${cs}/st`, `${cs}/st/`, `${cs}/st/tmp`, `${cs}/st/a/b`, `${cs}/j`, `${cs}/j/tmp`]) {
            await chkReject(cs, fds, msgTempStorage, { ...stBase, fdDownloadTemp: fd })
        }
    })

    it('WDwdataFtp: st.fdDownloadTemp以大小寫、\\\\?\\、8.3短名之寫法指向fdDwStorageTemp內亦拒(Windows)', async function() {
        if (process.platform !== 'win32') {
            this.skip()
        }
        let cs = `${root}/temp/win`
        let fd = `${cs}/LongFolderName_overlap`
        seed(fd)
        let fds = foldersOf(cs, { fdDwStorageTemp: fd })
        let spellings = [`${cs}/LONGfolderNAME_overlap/tmp`, `\\\\?\\${path.resolve(fd)}\\tmp`]
        if (short83(fd) !== null) {
            spellings.push(`${short83(fd)}/tmp`)
        }
        for (let fdTemp of spellings) {
            await chkReject(cs, fds, msgTempStorage, { ...stBase, fdDownloadTemp: fdTemp })
        }
    })

    it('WDwdataFtp: st.fdDownloadTemp為其餘7個工作資料夾之任一或其內(含經junction、尚不存在者)即以固定訊息拒絕', async function() {
        for (let k of keys.filter((v) => v !== 'fdDwStorageTemp')) {
            let cs = `${root}/temp/${k}`
            seed(`${cs}/a`)
            mkLink(`${cs}/a`, `${cs}/j`)
            for (let fd of [`${cs}/a`, `${cs}/a/tmp`, `${cs}/j/tmp`]) {
                await chkReject(cs, foldersOf(cs, { [k]: `${cs}/a` }), msgTempWork, { ...stBase, fdDownloadTemp: fd })
            }
            await chkReject(cs, foldersOf(cs), msgTempWork, { ...stBase, fdDownloadTemp: `${cs}/nx/${k}/deeper` })
        }
    })

    it('WDwdataFtp: 未給st.fdDownloadTemp時w-ftp之預設./_wftpDownloadTemp同受檢查(為fdDwStorageTemp或其他工作資料夾即拒)', async function() {
        let cs = `${root}/temp/def`
        fs.mkdirSync(cs, { recursive: true })
        let st = { ...stBase }
        delete st.fdDownloadTemp
        await chkReject(cs, foldersOf(cs, { fdDwStorageTemp: './_wftpDownloadTemp' }), msgTempStorage, st)
        await chkReject(cs, foldersOf(cs, { fdResult: './_wftpDownloadTemp' }), msgTempWork, st)
        await chkReject(cs, foldersOf(cs, { fdDwAttime: '.' }), msgTempWork, st)
    })

    it('WDwdataFtp: st.fdDownloadTemp之實際位置無從判定(懸空連結、無權限)即以固定訊息拒絕', async function() {
        let cs = `${root}/temp/dang`
        seed(`${cs}/gone`)
        mkLink(`${cs}/gone`, `${cs}/dang`)
        fs.rmSync(`${cs}/gone`, { recursive: true, force: true })
        await chkReject(cs, foldersOf(cs), msgTempUnreadable, { ...stBase, fdDownloadTemp: `${cs}/dang` })
        await chkReject(cs, foldersOf(cs), msgTempUnreadable, { ...stBase, fdDownloadTemp: `${cs}/dang/sub` })
        seed(`${cs}/t`)
        let m = mockReal(`${cs}/t`)
        try {
            await chkReject(cs, foldersOf(cs), msgTempUnreadable, { ...stBase, fdDownloadTemp: `${cs}/t` })
            assert.ok(m.hit() > 0)
        }
        finally {
            m.restore()
        }
    })

    it('WDwdataFtp: st.fdDownloadTemp包含工作資料夾(共同之上層、只含fdDwStorageTemp)照收, 照常跑完一輪', async function() {
        let cs1 = `${root}/temp/parent1`
        let fds1 = foldersOf(cs1)
        await chkRun(fds1, { ...stBase, fdDownloadTemp: cs1 })
        let cs2 = `${root}/temp/parent2`
        let fds2 = foldersOf(cs2, { fdDwStorageTemp: `${cs2}/up/store` })
        await chkRun(fds2, { ...stBase, fdDownloadTemp: `${cs2}/up` })
    })

    it('WDwdataFtp: 自給funDownload時不讀也不檢查st.fdDownloadTemp', async function() {
        let cs = `${root}/temp/own`
        let fds = foldersOf(cs)
        let st = { ...stBase }
        let nRead = 0
        Object.defineProperty(st, 'fdDownloadTemp', {
            get: () => {
                nRead++
                return fds.fdDwStorageTemp
            },
            enumerable: false,
        })
        let r = await tryBuild({ ...fds, funDownload: async () => [] }, st)
        assert.strict.equal(r.msg, 'resolved')
        assert.strict.equal(nRead, 0)
    })

    it('WDwdataFtp: 下載所用之st.fdDownloadTemp即建構時檢測通過之值, 不重讀st(其後改回傳暫存夾內之值亦照常下載)', async function() {
        let cs = `${root}/temp/getter`
        let fds = foldersOf(cs)
        let st = { ...stBase }
        let nRead = 0
        Object.defineProperty(st, 'fdDownloadTemp', {
            get: () => {
                nRead++
                return nRead === 1 ? `${cs}/wt` : `${fds.fdDwStorageTemp}/inside`
            },
            enumerable: true,
        })
        await chkRun(fds, st)
        assert.equal(nRead, 1)
    })

    //正常組合
    it('WDwdataFtp: 8夾互不相干(含名稱互為前綴之同層夾)照常跑完一輪', async function() {
        let cs = `${root}/ok/plain`
        await chkRun(foldersOf(cs))
        let cs2 = `${root}/ok/prefix`
        let names = ['dw', 'dwT', 'dw_s', 'dw2', 'dw.bak', 'dwCur', 'dwA', 'dwB']
        let fds = {}
        keys.forEach((k, i) => {
            fds[k] = `${cs2}/${names[i]}`
        })
        await chkRun(fds, { ...stBase, fdDownloadTemp: `${cs2}/d` })
    })

    //fdDwStorageTemp、fdDwStorage本身即為連結時, wsemi之清空與列舉不接受; fdDwAttime、fdDwCurrent本身即為連結時即拒(見其下各案); 故此4夾以「上層為連結」給定
    it('WDwdataFtp: 經junction給定(夾本身或其上層)而實際位置仍互不相干者照常跑完一輪, 結果與直給相同', async function() {
        let cs = `${root}/ok/links`
        let fds = foldersOf(cs)
        for (let k of ['fdTagRemove', 'fdResult', 'fdTaskCpActualSrc', 'fdTaskCpSrc']) {
            fs.mkdirSync(`${cs}/real/${k}`, { recursive: true })
            mkLink(`${cs}/real/${k}`, `${cs}/ln/${k}`)
            fds[k] = `${cs}/ln/${k}`
        }
        fs.mkdirSync(`${cs}/real/up`, { recursive: true })
        mkLink(`${cs}/real/up`, `${cs}/ln/up`)
        for (let k of ['fdDwStorageTemp', 'fdDwStorage', 'fdDwAttime', 'fdDwCurrent']) {
            fds[k] = `${cs}/ln/up/${k}`
        }
        fs.mkdirSync(`${cs}/real/wtemp`, { recursive: true })
        mkLink(`${cs}/real/wtemp`, `${cs}/ln/wtemp`)
        await chkRun(fds, { ...stBase, fdDownloadTemp: `${cs}/ln/wtemp` })
    })

    //規格(R-WT-06): 此兩夾本身為連結者於建立任何資料夾之前以固定訊息拒絕(訊息同w-dwdata-builder), 路徑以分隔字元或.結尾者亦同
    for (let k of ['fdDwAttime', 'fdDwCurrent']) {
        it(`WDwdataFtp: ${k}本身為連結時以固定訊息拒絕, 不建立任何資料夾, 不連線, 連結與其指向處之內容不變`, async function() {
            let cs = `${root}/self/${k}`
            seed(`${cs}/real`)
            mkLink(`${cs}/real`, `${cs}/ln`)
            let msg = `invalid ${k}: must not be a symbolic link or junction`
            for (let tail of ['', '/', '/.']) {
                await chkReject(cs, foldersOf(cs, { [k]: `${cs}/ln${tail}` }), msg)
            }
            assert.ok(fs.lstatSync(`${cs}/ln`).isSymbolicLink())

            //次序: 資料夾關係與st之檢測先於此判定
            await chkReject(cs, foldersOf(cs, { [k]: `${cs}/ln`, fdResult: `${cs}/real/sub` }), msgOverlap)
            await chkReject(cs, foldersOf(cs, { [k]: `${cs}/ln` }), 'invalid st.hostname: must be a non-empty string', { ...stBase, hostname: '' })

            //自給funDownload時亦判定
            await chkReject(cs, { ...foldersOf(cs, { [k]: `${cs}/ln` }), funDownload: async() => [] }, msg)
        })

        //「連結/../x」所到之處因系統而異: Windows以字面消去.., 其他平台由連結之目標往上; 判定須與系統實際所到者一致
        it(`WDwdataFtp: ${k}為「連結/../x」時依系統實際所到之處判定, 不以字面所見之另一項目誤拒或漏拒`, async function() {
            let msgLink = `invalid ${k}: must not be a symbolic link or junction`
            let tryOne = async(name) => {
                let cs = `${root}/up/${k}-${name}`
                fs.mkdirSync(`${cs}/real/deep`, { recursive: true })
                mkLink(`${cs}/real/deep`, `${cs}/alias`) //alias/..於其他平台為real, 於Windows為cs
                mkLink(`${cs}/real/deep`, `${cs}/x1`) //只有字面所見者為連結
                mkLink(`${cs}/real/deep`, `${cs}/real/x2`) //只有實際所到者為連結
                let r = await tryBuild({ ...foldersOf(cs, { [k]: `${cs}/alias/../${name}` }), funDownload: async() => [] })
                return [r.msg, fs.existsSync(`${cs}/nx`), fs.existsSync(`${cs}/real/x1`)]
            }
            let r1 = await tryOne('x1')
            let r2 = await tryOne('x2')
            if (process.platform === 'win32') {
                assert.strict.deepEqual([r1, r2], [[msgLink, false, false], ['resolved', true, false]])
            }
            else {
                //x1之訊息不驗: 所裝w-dwdata-builder以字面消去..判定連結者仍由其拒絕; 本套件之判定由已建立各資料夾分辨
                assert.strict.deepEqual([r1.slice(1), r2], [[true, true], [msgLink, false, false]])
            }
        })
    }

    //downloadFiles(可單獨使用)
    it('downloadFiles: st.fdDownloadTemp經junction落在fdDwStorageTemp內(對調亦然)即拒, 不清空、不下載', async function() {
        let cs = `${root}/dl/j`
        seed(`${cs}/st`)
        mkLink(`${cs}/st`, `${cs}/j`)
        await chkDlReject(cs, `${cs}/j/tmp`, `${cs}/st`, msgTempStorage)
        await chkDlReject(cs, `${cs}/j`, `${cs}/st`, msgTempStorage)
        await chkDlReject(cs, `${cs}/st/tmp`, `${cs}/j`, msgTempStorage)
    })

    it('downloadFiles: st.fdDownloadTemp以\\\\?\\、8.3短名、掛載點型junction之寫法落在fdDwStorageTemp內即拒(Windows)', async function() {
        if (process.platform !== 'win32') {
            this.skip()
        }
        let cs = `${root}/dl/win`
        let fd = `${cs}/LongFolderName_overlap`
        seed(fd)
        await chkDlReject(cs, `\\\\?\\${path.resolve(fd)}\\tmp`, fd, msgTempStorage)
        if (short83(fd) !== null) {
            await chkDlReject(cs, `${short83(fd)}/tmp`, fd, msgTempStorage)
        }
        fs.mkdirSync(`${cs}/m`, { recursive: true })
        if (mkMountLink(`${cs}/m/ln`, fd)) {
            try {
                await chkDlReject(cs, `${cs}/m/ln/tmp`, fd, msgTempStorage)
            }
            finally {
                rmMountLink(`${cs}/m/ln`)
            }
            assert.strict.deepEqual(treeOf(fd), [['keep.txt', 'keep-LongFolderName_overlap']]) //拆除連結後指向處完好
        }
    })

    it('downloadFiles: 任一實際位置無從判定(懸空連結、無權限)即以各自之固定訊息拒絕, 兩者皆然時報fdDwStorageTemp', async function() {
        let cs = `${root}/dl/dang`
        seed(`${cs}/st`)
        seed(`${cs}/gone`)
        mkLink(`${cs}/gone`, `${cs}/dang`)
        fs.rmSync(`${cs}/gone`, { recursive: true, force: true })
        await chkDlReject(cs, `${cs}/dang`, `${cs}/st`, msgTempUnreadable)
        await chkDlReject(cs, `${cs}/wt`, `${cs}/dang`, msgStoreUnreadable)
        await chkDlReject(cs, `${cs}/dang`, `${cs}/dang`, msgStoreUnreadable)
        for (let [target, msg] of [[`${cs}/st`, msgStoreUnreadable], [`${cs}/wt`, msgTempUnreadable]]) {
            let m = mockReal(target)
            try {
                await chkDlReject(cs, `${cs}/wt`, `${cs}/st`, msg)
                assert.ok(m.hit() > 0)
            }
            finally {
                m.restore()
            }
        }
    })

    it('downloadFiles: 兩者各自可判而比對時取狀態失敗(statSync拋EPERM)亦以固定訊息拒絕, 不當成不重疊', async function() {
        let cs = `${root}/dl/stat`
        seed(`${cs}/st`)
        let ori = fs.statSync
        let target = path.resolve(`${cs}/st`)
        let m = mock.method(fs, 'statSync', function(p, ...args) {
            if (path.resolve(String(p)) === target && args[0]?.bigint === true) {
                let err = new Error(`EPERM: mock failure, stat '${p}'`)
                err.code = 'EPERM'
                throw err
            }
            return ori.call(this, p, ...args)
        })
        try {
            await chkDlReject(cs, `${cs}/wt`, `${cs}/st`, msgTempUnreadable)
        }
        finally {
            m.mock.restore()
        }
    })

    it('downloadFiles: st.fdDownloadTemp包含fdDwStorageTemp(共同之上層)照收, 照常下載', async function() {
        let cs = `${root}/dl/parent`
        fs.mkdirSync(`${cs}/st`, { recursive: true })
        let r = await dl({ ...stBase, fdDownloadTemp: cs }, `${cs}/st`)
        assert.strict.deepEqual(r, { msg: 'resolved', names: ['a.txt', 'b.txt'], failed: 0 })
    })

})
