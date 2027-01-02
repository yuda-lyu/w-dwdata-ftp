import fs from 'fs'
import path from 'path'
import assert from 'assert'
import w from 'wsemi'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import downloadFiles from '../src/downloadFiles.mjs'
import WDwdataFtp from '../src/WDwdataFtp.mjs'
import { setup, run, readFiles } from './lib/wdEnv.mjs'


//寫入、清空或刪除目標之路徑opt(dspec輸入參數之檢測機制 §4 K3「寫入或刪除目標之路徑opt比照」):
//決定寫入、清空或刪除之目標夾之路徑鍵給了而無效(非字串、空字串、純空白、含NUL等)即拒絕(固定訊息、V19、不回顯, 先於任何建夾、清空或寫檔), null與undefined視為未給而用預設;
//timeToleranceRemove影響刪除任務, 亦為K3例外: 給了而無效即拒, 未給為0
//本檔將行程之工作目錄切到沙盒內之cwd夾(預設資料夾落於其內, 結束時還原並刪除), 以其目錄樹之前後比對驗證「未動任何預設夾」
describe('writeTarget', function() {

    let root = path.resolve('test/_tmp/writeTarget')
    let dirCwd = `${root}/cwd`
    let cwdOri = process.cwd()

    //WDwdataFtp之預設資料夾與w-ftp之預設下載暫存區(皆相對於cwd)
    let namesDef = ['_tagRemove', '_dwStorageTemp', '_dwStorage', '_dwAttime', '_dwCurrent', '_result', '_taskCpActualSrc', '_taskCpSrc', '_wftpDownloadTemp']

    //keysFd, WDwdataFtp之8個資料夾opt鍵, 皆為寫入(含清空、同步刪除)目標
    let keysFd = ['fdTagRemove', 'fdDwStorageTemp', 'fdDwStorage', 'fdDwAttime', 'fdDwCurrent', 'fdResult', 'fdTaskCpActualSrc', 'fdTaskCpSrc']

    //msgs, 固定訊息(V19, 不含輸入值), 同wsemi之路徑檢查
    let msgEmpty = (name) => `invalid ${name}: must be a non-empty string`
    let msgBlank = (name) => `invalid ${name}: must be a non-blank string`
    let msgSeg = (name) => `invalid ${name}: must not contain a blank path segment`
    let msgNul = (name) => `invalid ${name}: must not contain a NUL character`

    //badValues, 給了而無效之代表值: [標題, 值, 訊息函數]
    let badValues = [
        ['空字串', '', msgEmpty],
        ['非字串(數字)', 123, msgEmpty],
        ['非字串(包裝String物件)', Object('./x'), msgEmpty], //Object(字串)即包裝String物件
        ['純空白(半形空格)', '  ', msgBlank], //經路徑解析為工作目錄下名稱為空白之資料夾
        ['純空白(全形空格)', '\u{3000}', msgBlank],
        ['路徑中有一段為純空白', 'a/ /b', msgSeg],
        ['含NUL之字串', 'a\u0000b', msgNul],
    ]

    //emptyCwd, 清空cwd夾之內容(不刪夾本身, 其為行程之工作目錄)
    let emptyCwd = () => {
        for (let name of fs.readdirSync(dirCwd)) {
            fs.rmSync(`${dirCwd}/${name}`, { recursive: true, force: true })
        }
    }

    //seedCwd, 於cwd夾內放置各預設資料夾(各含一哨兵檔): 若有任何階段退回預設夾而清空、同步或寫入, 其目錄樹之比對即不同
    let seedCwd = () => {
        for (let name of namesDef) {
            fs.mkdirSync(`${dirCwd}/${name}`, { recursive: true })
            fs.writeFileSync(`${dirCwd}/${name}/keep.txt`, `keep-${name}`, 'utf8')
        }
    }

    //treeOf, 資料夾內全部項目(資料夾以尾端/標示)與檔案內容之排序清單
    let treeOf = (fd) => {
        return fs.readdirSync(fd, { recursive: true })
            .map((v) => v.split(path.sep).join('/'))
            .sort()
            .map((rel) => {
                let st = fs.statSync(`${fd}/${rel}`)
                return st.isFile() ? [rel, fs.readFileSync(`${fd}/${rel}`, 'utf8')] : [`${rel}/`, null]
            })
    }

    //getMsg, 取Error之訊息; 固定字串以外之輸入不得出現於訊息(另由呼叫端檢查)
    let getMsg = (err) => {
        return err instanceof Error ? err.message : 'not an Error'
    }

    before(function() {
        fs.mkdirSync(dirCwd, { recursive: true })
        process.chdir(dirCwd)
    })

    beforeEach(function() {
        emptyCwd()
    })

    after(function() {
        process.chdir(cwdOri)
        fs.rmSync(root, { recursive: true, force: true })
    })

    //規格(dspec §4 K3): 寫入或刪除目標之路徑opt給了而無效即拒(固定訊息、V19、不回顯, 先於任何寫入或清除)
    for (let key of keysFd) {

        it(`WDwdataFtp: opt.${key}給了而無效(空字串、非字串、純空白、含NUL)即拒絕(固定訊息、不回顯), 先於任何建夾、清空與寫檔, 未退回預設夾亦未建立名稱為空白之資料夾`, async function() {
            seedCwd()
            let env = await setup(`${root}/${key}`, { files: [['a.txt', 'x']] })
            let nx = `${root}/${key}_nx` //其餘各鍵指向不存在之夾: 若於拒絕前已建夾, 此夾會存在
            try {
                let optNx = {}
                for (let k of keysFd) {
                    optNx[k] = `${nx}/${k}`
                }
                let snapCwd = treeOf(dirCwd)
                let snapSrv = readFiles(env.fds.fdSrv)
                let snapWtemp = treeOf(env.fds.fdWtemp)
                let outs = []
                for (let [title, bad] of badValues) {
                    let msg = 'resolved'
                    await run(env, { ...optNx, [key]: bad })
                        .catch((err) => {
                            msg = getMsg(err)
                        })
                    outs.push({
                        title,
                        msg,
                        nxCreated: fs.existsSync(nx), //拒絕前不得建任何夾
                        cwdSame: JSON.stringify(treeOf(dirCwd)) === JSON.stringify(snapCwd), //預設夾與哨兵檔不動
                        srvSame: JSON.stringify(readFiles(env.fds.fdSrv)) === JSON.stringify(snapSrv),
                        wtempSame: JSON.stringify(treeOf(env.fds.fdWtemp)) === JSON.stringify(snapWtemp), //未下載
                    })
                    emptyCwd()
                    seedCwd()
                    snapCwd = treeOf(dirCwd)
                    fs.rmSync(nx, { recursive: true, force: true })
                }
                assert.strict.deepEqual(outs, badValues.map(([title, bad, fn]) => ({
                    title,
                    msg: fn(`opt.${key}`),
                    nxCreated: false,
                    cwdSame: true,
                    srvSame: true,
                    wtempSame: true,
                })))
            }
            finally {
                fs.rmSync(nx, { recursive: true, force: true })
                await env.clean()
            }
        })

    }

    //規格(sgud/rule/rulebook_path.md之R-WT-01): 純空白之資料夾路徑屬給了而無效, 不建立亦不清空任何資料夾; 未拒時指向工作目錄下名稱為空白之資料夾, 作fdDwStorageTemp者於下載前被清空, 作fdDwStorage者於全量模式被同步刪除
    //改前照值使用者只有fdDwStorageTemp、fdDwStorage、fdResult、st.fdDownloadTemp與downloadFiles第2參數; 其餘5鍵原已由w-dwdata-builder以同一訊息拒絕, 但拒絕前已建立其他資料夾, 故各鍵另驗拒絕先於任何建夾(見上)
    for (let [title, blank] of [['半形空格', '  '], ['全形空格', '\u{3000}']]) {

        it(`純空白(${title})而工作目錄下已有同名之空白資料夾: downloadFiles與WDwdataFtp皆拒絕, 該夾之既有檔案不被清空、不被同步刪除`, async function() {
            let env = await setup(`${root}/blank_${title === '半形空格' ? 'half' : 'full'}`, { files: [['a.txt', 'x']] })
            try {
                fs.mkdirSync(`${dirCwd}/${blank}`)
                fs.writeFileSync(`${dirCwd}/${blank}/keep.txt`, 'keep-blank', 'utf8')
                let snapCwd = treeOf(dirCwd)
                assert.strict.deepEqual(snapCwd, [[`${blank}/`, null], [`${blank}/keep.txt`, 'keep-blank']], '前提: 沙盒內須確有名稱為空白之資料夾')

                let cases = [
                    ['fdDwStorageTemp', () => downloadFiles(env.st, blank, { retry: 0, retryInterval: 10 })],
                    ['st.fdDownloadTemp', () => downloadFiles({ ...env.st, fdDownloadTemp: blank }, env.fds.fdDwStorageTemp, { retry: 0, retryInterval: 10 })],
                    ['opt.fdDwStorageTemp', () => run(env, { fdDwStorageTemp: blank })],
                    ['opt.fdDwStorage', () => run(env, { fdDwStorage: blank })],
                ]
                let outs = []
                for (let [name, fun] of cases) {
                    let msg = 'resolved'
                    await fun()
                        .catch((err) => {
                            msg = getMsg(err)
                        })
                    outs.push({ name, msg, tree: treeOf(dirCwd) })
                    fs.writeFileSync(`${dirCwd}/${blank}/keep.txt`, 'keep-blank', 'utf8') //還原哨兵檔, 使各項各自可判
                }
                assert.strict.deepEqual(outs, cases.map(([name]) => ({ name, msg: msgBlank(name), tree: snapCwd })))
            }
            finally {
                await env.clean()
            }
        })

    }

    //對照: 只拒純空白, 名稱含空白者為有效路徑且不修剪(整串開頭帶空白者, 所建之資料夾名稱亦帶開頭空白); 尾端帶空白者於Windows建不出, 見其下各案
    it('WDwdataFtp: 資料夾名稱含空白(非純空白, 含開頭帶空白者)為有效路徑, 不修剪, 照常運作', async function() {
        let env = await setup(`${root}/spaceName`, { files: [['a.txt', 'x']] })
        try {
            let r = await run(env, { fdDwStorage: ' dw storage', fdResult: './fd result' })
            assert.strict.deepEqual({
                res: r.res,
                names: fs.readdirSync(dirCwd).sort(), //其餘夾皆在沙盒之他處
                storage: readFiles(`${dirCwd}/ dw storage`),
                result: readFiles(`${dirCwd}/fd result`),
            }, {
                res: { success: { add: ['a.txt'], modify: [], remove: [] }, failed: [], msgCancel: '', compare: { numRemove: 0, numAdd: 1, numModify: 0, numSame: 0 } },
                names: [' dw storage', 'fd result'],
                storage: [['a.txt', 'x']],
                result: [['a.txt/a.txt', 'x']],
            })
        }
        finally {
            await env.clean()
        }
    })

    //名稱不能建立者(判定同wsemi之建立資料夾函數, 只於Windows)於入口拒絕, 先於建立任何資料夾(R-WT-01)
    let descName = 'must not contain a name that is reserved on Windows or ends with a dot or space'
    let descChar = 'must not contain a name with control characters or <>:"|?*'
    let badNames = [
        ['結尾為點', './dwStorage.', descName],
        ['結尾為空白', ' dw storage ', descName],
        ['為保留裝置名', 'nul', descName],
        ['之上層為保留裝置名', './con/a', descName],
        ['含不允許之字元', './a<b', descChar],
        ['含冒號', './a:b', descChar],
        ['之上層含不允許之字元', './a?b/c', 'must not contain a parent folder name with control characters or <>:"|?*'],
    ]
    for (let [title, bad, desc] of badNames) {
        it(`WDwdataFtp: 八個資料夾之名稱${title}者即拒絕(固定訊息), 不建立任何資料夾(Windows)`, async function() {
            if (process.platform !== 'win32') {
                this.skip() //其他平台為合法名稱
            }
            let env = await setup(`${root}/badName`, { files: [['a.txt', 'x']] })
            try {
                for (let key of keysFd) {
                    let opt = {}
                    for (let k of keysFd) {
                        opt[k] = `./nx/${k}`
                    }
                    let msg = 'resolved'
                    await run(env, { ...opt, [key]: bad })
                        .catch((err) => {
                            msg = getMsg(err)
                        })
                    assert.strict.deepEqual([msg, fs.readdirSync(dirCwd)], [`invalid opt.${key}: ${desc}`, []], key)
                }
            }
            finally {
                await env.clean()
            }
        })

        //st.fdDownloadTemp與downloadFiles之第2參數同為寫入目標, 比照8個資料夾鍵; 以不通之port證明先於連線拒絕(連線失敗之訊息不同)
        it(`st.fdDownloadTemp(downloadFiles、WDwdataFtp)與downloadFiles之第2參數之名稱${title}者即拒絕(固定訊息), 先於清空、建立資料夾與連線(Windows)`, async function() {
            if (process.platform !== 'win32') {
                this.skip() //其他平台為合法名稱
            }
            let env = await setup(`${root}/badName2`, { files: [['a.txt', 'x']] })
            try {
                fs.writeFileSync(`${env.fds.fdDwStorageTemp}/sentinel.txt`, 'keep', 'utf8') //未拒絕則會被起手清空
                let st = { ...env.st, port: 1 }
                let snap = treeOf(env.fdSbx)
                let optNx = {}
                for (let k of keysFd) {
                    optNx[k] = `./nx/${k}`
                }
                let msgs = []
                for (let fun of [
                    () => downloadFiles({ ...st, fdDownloadTemp: bad }, env.fds.fdDwStorageTemp, { retry: 0, retryInterval: 10 }),
                    () => run({ ...env, st: { ...st, fdDownloadTemp: bad } }, optNx),
                    () => downloadFiles(st, bad, { retry: 0, retryInterval: 10 }),
                ]) {
                    await fun()
                        .then(() => msgs.push('resolved'))
                        .catch((err) => msgs.push(getMsg(err)))
                }
                assert.strict.deepEqual(msgs, [`invalid st.fdDownloadTemp: ${desc}`, `invalid st.fdDownloadTemp: ${desc}`, `invalid fdDwStorageTemp: ${desc}`])
                assert.strict.deepEqual([treeOf(env.fdSbx), fs.readdirSync(dirCwd)], [snap, []])
            }
            finally {
                await env.clean()
            }
        })
    }

    it('st.fdDownloadTemp與downloadFiles之第2參數以\\\\?\\前綴寫出者照收, 照常下載(Windows)', async function() {
        if (process.platform !== 'win32') {
            this.skip() //此寫法僅Windows有
        }
        let env = await setup(`${root}/rawName`, { files: [['a.txt', 'x']] })
        let fdRaw = `\\\\?\\${path.resolve(env.fdSbx)}\\raw`
        try {
            let r = await downloadFiles({ ...env.st, fdDownloadTemp: `${fdRaw}\\wt` }, `${fdRaw}\\dt`, { retry: 0, retryInterval: 10 })
            assert.strict.deepEqual([r.files.map((v) => v.name), r.failed, readFiles(`${env.fdSbx}/raw/dt`)], [['a.txt'], [], [['a.txt', 'x']]])
        }
        finally {
            await env.clean()
        }
    })

    it('WDwdataFtp: 資料夾鍵為null或undefined視為未給而用預設夾(其餘有效時照常運作, 預設夾落於cwd)', async function() {
        let env = await setup(`${root}/dflt`, { files: [['a.txt', 'x']] })
        try {
            let opt = {}
            keysFd.forEach((k, i) => {
                opt[k] = i % 2 === 0 ? null : undefined //偶數位為null、奇數位為明示之undefined
            })
            let r = await run(env, opt)
            assert.strict.deepEqual({
                res: r.res,
                errors: r.errors,
                storage: readFiles(`${dirCwd}/_dwStorage`),
                result: readFiles(`${dirCwd}/_result`),
            }, {
                res: { success: { add: ['a.txt'], modify: [], remove: [] }, failed: [], msgCancel: '', compare: { numRemove: 0, numAdd: 1, numModify: 0, numSame: 0 } },
                errors: [],
                storage: [['a.txt', 'x']],
                result: [['a.txt/a.txt', 'x']],
            })
        }
        finally {
            await env.clean()
        }
    })

    it('WDwdataFtp: opt本身給了而非一般物件(陣列、類別實例、函數、字串)或不可讀(已撤銷之Proxy)即拒絕(固定訊息), 不改用預設夾', async function() {
        seedCwd()
        let env = await setup(`${root}/optBad`, { files: [['a.txt', 'x']] })
        try {
            let rp = Proxy.revocable({}, {})
            rp.revoke()
            let bads = [['陣列', []], ['類別實例', new (class A {})()], ['函數', () => {}], ['字串', 'x'], ['已撤銷之Proxy', rp.proxy]]
            let snapCwd = treeOf(dirCwd)
            let outs = []
            for (let [title, bad] of bads) {
                let msg = 'resolved'
                let pm = WDwdataFtp(env.st, bad)
                await pm.then((ev) => {
                    return new Promise((resolve) => {
                        ev.on('end', () => resolve())
                    })
                })
                    .catch((err) => {
                        msg = getMsg(err)
                    })
                outs.push({ title, msg, cwdSame: JSON.stringify(treeOf(dirCwd)) === JSON.stringify(snapCwd) })
                emptyCwd()
                seedCwd()
                snapCwd = treeOf(dirCwd)
            }
            assert.strict.deepEqual(outs, ['陣列', '類別實例', '函數', '字串', '已撤銷之Proxy'].map((title) => ({ title, msg: 'invalid opt: must be a readable object', cwdSame: true })))
        }
        finally {
            await env.clean()
        }
    })

    //st.fdDownloadTemp為w-ftp寫入下載暫存檔之資料夾(寫入目標)
    for (let [title, bad, fn] of badValues) {

        it(`downloadFiles: st.fdDownloadTemp為${title}即拒絕(固定訊息、不回顯), 先於清空fdDwStorageTemp與下載, 未退回預設暫存區`, async function() {
            seedCwd()
            let env = await setup(`${root}/dl_${badValues.findIndex((v) => v[0] === title)}`, { files: [['a.txt', 'x']] })
            try {
                fs.writeFileSync(`${env.fds.fdDwStorageTemp}/sentinel.txt`, 'keep', 'utf8') //未拒絕則會被起手清空
                let snapCwd = treeOf(dirCwd)
                let snapTemp = treeOf(env.fds.fdDwStorageTemp)
                let msg = 'resolved'
                await downloadFiles({ ...env.st, fdDownloadTemp: bad }, env.fds.fdDwStorageTemp, { retry: 0, retryInterval: 10 })
                    .catch((err) => {
                        msg = getMsg(err)
                    })
                assert.strict.deepEqual({
                    msg,
                    cwdSame: JSON.stringify(treeOf(dirCwd)) === JSON.stringify(snapCwd),
                    tempSame: JSON.stringify(treeOf(env.fds.fdDwStorageTemp)) === JSON.stringify(snapTemp),
                }, {
                    msg: fn('st.fdDownloadTemp'),
                    cwdSame: true,
                    tempSame: true,
                })
            }
            finally {
                await env.clean()
            }
        })

        it(`WDwdataFtp: st.fdDownloadTemp為${title}(使用預設下載函數)即於入口拒絕, 先於任何建夾與寫檔`, async function() {
            seedCwd()
            let env = await setup(`${root}/wl_${badValues.findIndex((v) => v[0] === title)}`, { files: [['a.txt', 'x']] })
            let nx = `${root}/wl_nx_${badValues.findIndex((v) => v[0] === title)}`
            try {
                let optNx = {}
                for (let k of keysFd) {
                    optNx[k] = `${nx}/${k}`
                }
                let snapCwd = treeOf(dirCwd)
                let msg = 'resolved'
                let envBad = { ...env, st: { ...env.st, fdDownloadTemp: bad } }
                await run(envBad, optNx)
                    .catch((err) => {
                        msg = getMsg(err)
                    })
                assert.strict.deepEqual({
                    msg,
                    nxCreated: fs.existsSync(nx),
                    cwdSame: JSON.stringify(treeOf(dirCwd)) === JSON.stringify(snapCwd),
                }, {
                    msg: fn('st.fdDownloadTemp'),
                    nxCreated: false,
                    cwdSame: true,
                })
            }
            finally {
                fs.rmSync(nx, { recursive: true, force: true })
                await env.clean()
            }
        })

    }

    //自給funDownload時不呼叫downloadFiles, st.fdDownloadTemp不被使用(非寫入目標), 不檢查
    it('WDwdataFtp: 自給funDownload時st.fdDownloadTemp不被使用, 給了而無效亦不拒絕, 照常運作', async function() {
        let env = await setup(`${root}/ownDl`, { files: [['a.txt', 'x']] })
        try {
            let envBad = { ...env, st: { ...env.st, fdDownloadTemp: '' } }
            let r = await run(envBad, {
                funDownload: async() => {
                    fs.writeFileSync(`${env.fds.fdDwStorageTemp}/a.txt`, 'own', 'utf8')
                    return [{ id: 'a.txt', hash: 'h' }]
                },
            })
            assert.strict.deepEqual(r.res.success.add, ['a.txt'])
        }
        finally {
            await env.clean()
        }
    })

    //讀取拋錯(存取器)屬給了而無效: 嚴格鍵拒絕(固定訊息、不含原錯誤), 不改用預設
    it('讀取拋錯(存取器): WDwdataFtp之opt.fdResult與downloadFiles之st.fdDownloadTemp即拒絕(固定訊息、不含原錯誤), 先於任何建夾、清空與寫檔', async function() {
        seedCwd()
        let env = await setup(`${root}/getterThrow`, { files: [['a.txt', 'x']] })
        let nx = `${root}/getterThrow_nx`
        try {
            let defThrow = (o, k) => {
                Object.defineProperty(o, k, {
                    enumerable: true,
                    configurable: true,
                    get: () => {
                        throw new Error('getter error')
                    },
                })
                return o
            }
            let snapCwd = treeOf(dirCwd)

            //WDwdataFtp: 須直接傳入帶存取器之opt(run會展開opt而先觸發存取器)
            let optNx = { useShowLog: false, retry: 0, retryInterval: 10 }
            for (let k of keysFd) {
                optNx[k] = `${nx}/${k}`
            }
            let msgWd = 'resolved'
            await WDwdataFtp(env.st, defThrow(optNx, 'fdResult'))
                .then((ev) => {
                    return new Promise((resolve) => {
                        ev.on('end', () => resolve())
                    })
                })
                .catch((err) => {
                    msgWd = getMsg(err)
                })
            let nxCreated = fs.existsSync(nx)
            let cwdSameWd = JSON.stringify(treeOf(dirCwd)) === JSON.stringify(snapCwd)
            emptyCwd()
            seedCwd()
            snapCwd = treeOf(dirCwd)

            //downloadFiles: st.fdDownloadTemp之存取器拋錯
            fs.writeFileSync(`${env.fds.fdDwStorageTemp}/sentinel.txt`, 'keep', 'utf8') //未拒絕則會被起手清空
            let snapTemp = treeOf(env.fds.fdDwStorageTemp)
            let stThrow = defThrow({ ...env.st }, 'fdDownloadTemp')
            let msgDl = 'resolved'
            await downloadFiles(stThrow, env.fds.fdDwStorageTemp, { retry: 0, retryInterval: 10 })
                .catch((err) => {
                    msgDl = getMsg(err)
                })

            assert.strict.deepEqual({
                msgWd,
                nxCreated,
                cwdSameWd,
                msgDl,
                cwdSameDl: JSON.stringify(treeOf(dirCwd)) === JSON.stringify(snapCwd),
                tempSame: JSON.stringify(treeOf(env.fds.fdDwStorageTemp)) === JSON.stringify(snapTemp),
            }, {
                msgWd: msgEmpty('opt.fdResult'),
                nxCreated: false,
                cwdSameWd: true,
                msgDl: msgEmpty('st.fdDownloadTemp'),
                cwdSameDl: true,
                tempSame: true,
            })
        }
        finally {
            fs.rmSync(nx, { recursive: true, force: true })
            await env.clean()
        }
    })

    //檢查之值即使用之值: st於呼叫當下取成快照(規則R-DL-14), w-ftp所用即檢測通過之值, 不再讀st
    it('downloadFiles: st.fdDownloadTemp之存取器只讀一次, 其後改回傳另一資料夾時w-ftp仍用檢測通過之值(其後之值所指資料夾不被建立)', async function() {
        let env = await setup(`${root}/getterSwap`, { files: [['a.txt', 'x']] })
        let fdA = `${root}/getterSwap_A`
        let fdB = `${root}/getterSwap_B`
        try {
            let n = 0
            let stSwap = { ...env.st }
            delete stSwap.fdDownloadTemp
            Object.defineProperty(stSwap, 'fdDownloadTemp', {
                enumerable: true,
                configurable: true,
                get: () => {
                    n++
                    return n === 1 ? fdA : fdB
                },
            })
            let r = await downloadFiles(stSwap, env.fds.fdDwStorageTemp, { retry: 0, retryInterval: 10 })
            assert.equal(n, 1)
            assert.strict.deepEqual({
                names: r.files.map((f) => f.name),
                existA: fs.existsSync(fdA),
                existB: fs.existsSync(fdB),
            }, {
                names: ['a.txt'],
                existA: true,
                existB: false,
            })
        }
        finally {
            fs.rmSync(fdA, { recursive: true, force: true })
            fs.rmSync(fdB, { recursive: true, force: true })
            await env.clean()
        }
    })

    it('downloadFiles: st.fdDownloadTemp為null或undefined視為未給(用w-ftp之預設暫存區), 照常下載', async function() {
        let env = await setup(`${root}/dlNull`, { files: [['a.txt', 'x']] })
        try {
            let outs = []
            for (let v of [null, undefined]) {
                let r = await downloadFiles({ ...env.st, fdDownloadTemp: v }, env.fds.fdDwStorageTemp, { retry: 0, retryInterval: 10 })
                outs.push(r.files.map((f) => f.name))
            }
            assert.strict.deepEqual(outs, [['a.txt'], ['a.txt']])
            assert.strict.deepEqual(fs.existsSync(`${dirCwd}/_wftpDownloadTemp`), true) //預設暫存區於cwd(沙盒)內
        }
        finally {
            await env.clean()
        }
    })

    //downloadFiles之第2參數fdDwStorageTemp(必要參數, 下載前被清空)
    for (let [title, bad, fn] of badValues) {

        it(`downloadFiles: 第2參數fdDwStorageTemp為${title}即拒絕(固定訊息、不回顯), 先於下載與清空`, async function() {
            seedCwd()
            let env = await setup(`${root}/pp_${badValues.findIndex((v) => v[0] === title)}`, { files: [['a.txt', 'x']] })
            try {
                let snapCwd = treeOf(dirCwd)
                let snapWtemp = treeOf(env.fds.fdWtemp)
                let msg = 'resolved'
                await downloadFiles(env.st, bad, { retry: 0, retryInterval: 10 })
                    .catch((err) => {
                        msg = getMsg(err)
                    })
                assert.strict.deepEqual({
                    msg,
                    cwdSame: JSON.stringify(treeOf(dirCwd)) === JSON.stringify(snapCwd),
                    wtempSame: JSON.stringify(treeOf(env.fds.fdWtemp)) === JSON.stringify(snapWtemp),
                }, {
                    msg: fn('fdDwStorageTemp'),
                    cwdSame: true,
                    wtempSame: true,
                })
            }
            finally {
                await env.clean()
            }
        })

    }

    //timeToleranceRemove: 影響刪除任務之K3例外, 給了而無效即拒(固定訊息、V19、不回顯, 先於任何檔案系統動作), 未給(undefined、null)為0, 有效值行為不變
    //觀察法(有效與未給): 防抖啟用時排程器於funRemove成功後寫刪除標記檔fdTagRemove/<id>, 該路徑為資料夾時寫入失敗, 該項列failed; 未啟用則不寫標記檔而成功
    let probeDebounce = async(tag, optExtra) => {
        let env = await setup(`${root}/tt_${tag}`, { files: [['a1.txt', 'c1'], ['a2.bin', 'c2'], ['a3.txt', 'c3']] })
        try {
            getOptReader.resetWarned()
            let logs = []
            let optRun = {
                ...optExtra,
                debug: true,
                funLog: (msg, info) => {
                    logs.push({ msg, fn: info.fn, key: info.key, reason: info.reason })
                },
            }
            await run(env, optRun) //第1輪: 全部新增
            fs.unlinkSync(`${env.fds.fdSrv}/a3.txt`)
            w.fsCreateFolder(`${env.fds.fdTagRemove}/a3.txt`)
            let r2 = await run(env, optRun) //第2輪: 刪除a3.txt
            return { failed: r2.res.failed.map((v) => `${v.mode}:${v.id}:${v.msg}`), logs }
        }
        finally {
            await env.clean()
        }
    }

    let msgActive = ['remove:a3.txt:failed to update task state'] //防抖啟用: 標記檔路徑被資料夾占用, 任務狀態更新失敗
    let msgTol = 'invalid opt.timeToleranceRemove: must be a non-negative safe integer' //固定訊息(V19, 不含輸入值)

    //有效範圍為0至Number.MAX_SAFE_INTEGER(既有之非負整數範圍): 大於計時器上限(2147483647, 約24.8天)者仍有效, 不得因取用途'timer'而被拒或改為不防抖; 數字字串轉為數值; -0同0
    it('timeToleranceRemove: 有效(整數、數字字串、大於計時器上限之整數、安全整數上限)則啟用防抖, 0與-0則不防抖, 皆不拒絕不警告', async function() {
        let goods = [[60000, msgActive], ['60000', msgActive], [' 60000 ', msgActive], [2 ** 31, msgActive], [30 * 86400 * 1000, msgActive], [Number.MAX_SAFE_INTEGER, msgActive], ['9007199254740991', msgActive], [0, []], [-0, []]]
        let outs = []
        for (let [i, [v]] of goods.entries()) {
            outs.push(await probeDebounce(`ok${i}`, { timeToleranceRemove: v }))
        }
        assert.strict.deepEqual(outs, goods.map(([, failed]) => ({ failed, logs: [] })))
    })

    //給了而無效即拒: 含舊讀法(isp0int加cdbl)曾收之Infinity、超出安全整數、十六進位與二進位字串、有損之數字字串(舊版等同永不到期或另值, 依K3改0即靜默關閉防抖)
    it('timeToleranceRemove: 給了而無效(Infinity、超出安全整數、十六進位字串、有損之數字字串、負數、小數、非數字字串、空字串、NaN、布林、物件、陣列、包裝Number物件)即拒絕(固定訊息、不回顯、不警告), 先於任何建夾、清空與寫檔', async function() {
        seedCwd()
        let env = await setup(`${root}/ttBad`, { files: [['a1.txt', 'c1']] })
        let nx = `${root}/ttBad_nx` //各資料夾鍵指向不存在之夾: 若於拒絕前已建夾, 此夾會存在
        try {
            let bads = [
                ['Infinity', Infinity],
                ['字串Infinity', 'Infinity'],
                ['-Infinity', -Infinity],
                ['安全整數上限加1', 9007199254740992],
                ['2的60次方', 2 ** 60],
                ['1e21', 1e21],
                ['字串超出安全整數', '9007199254740993'],
                ['十六進位字串', '0x10'],
                ['二進位字串', '0b11'],
                ['有損之數字字串', '1.0000000000000001'],
                ['負數', -1],
                ['負數字串', '-1'],
                ['小數', 1.5],
                ['非數字字串', 'abc'],
                ['空字串', ''],
                ['NaN', NaN],
                ['布林', true],
                ['物件', {}],
                ['陣列', [5]],
                ['包裝Number物件', Object(5)], //Object(數字)即包裝Number物件
            ]
            let optNx = {}
            for (let k of keysFd) {
                optNx[k] = `${nx}/${k}`
            }
            let snapCwd = treeOf(dirCwd)
            let snapSrv = readFiles(env.fds.fdSrv)
            let snapWtemp = treeOf(env.fds.fdWtemp)
            let outs = []
            for (let [title, bad] of bads) {
                getOptReader.resetWarned()
                let logs = []
                let msg = 'resolved'
                await run(env, { ...optNx, timeToleranceRemove: bad, debug: true, funLog: (m) => logs.push(m) })
                    .catch((err) => {
                        msg = getMsg(err)
                    })
                outs.push({
                    title,
                    msg,
                    warned: logs.length,
                    nxCreated: fs.existsSync(nx),
                    cwdSame: JSON.stringify(treeOf(dirCwd)) === JSON.stringify(snapCwd), //預設夾與哨兵檔不動
                    srvSame: JSON.stringify(readFiles(env.fds.fdSrv)) === JSON.stringify(snapSrv),
                    wtempSame: JSON.stringify(treeOf(env.fds.fdWtemp)) === JSON.stringify(snapWtemp), //未下載
                })
                fs.rmSync(nx, { recursive: true, force: true })
            }
            assert.strict.deepEqual(outs, bads.map(([title]) => ({ title, msg: msgTol, warned: 0, nxCreated: false, cwdSame: true, srvSame: true, wtempSame: true })))
        }
        finally {
            getOptReader.resetWarned()
            fs.rmSync(nx, { recursive: true, force: true })
            await env.clean()
        }
    })

    //讀取拋錯(存取器)亦屬給了而無效; 須直接傳入帶存取器之opt(run會展開opt而先觸發存取器)
    it('timeToleranceRemove: 讀取拋錯(存取器)即拒絕(固定訊息、不含原錯誤), 先於任何建夾', async function() {
        let env = await setup(`${root}/ttGetter`, { files: [['a1.txt', 'c1']] })
        let nx = `${root}/ttGetter_nx`
        try {
            let opt = { useShowLog: false, retry: 0, retryInterval: 10 }
            for (let k of keysFd) {
                opt[k] = `${nx}/${k}`
            }
            Object.defineProperty(opt, 'timeToleranceRemove', {
                enumerable: true,
                configurable: true,
                get: () => {
                    throw new Error('getter error')
                },
            })
            let msg = 'resolved'
            await WDwdataFtp(env.st, opt)
                .then((ev) => {
                    return new Promise((resolve) => {
                        ev.on('end', () => resolve())
                    })
                })
                .catch((err) => {
                    msg = getMsg(err)
                })
            assert.strict.deepEqual({ msg, nxCreated: fs.existsSync(nx) }, { msg: msgTol, nxCreated: false })
        }
        finally {
            fs.rmSync(nx, { recursive: true, force: true })
            await env.clean()
        }
    })

    it('timeToleranceRemove: 未給(省略、undefined、null)為0(不防抖)且不警告', async function() {
        let outs = []
        for (let [i, o] of [{}, { timeToleranceRemove: undefined }, { timeToleranceRemove: null }].entries()) {
            outs.push(await probeDebounce(`un${i}`, o))
        }
        assert.strict.deepEqual(outs, [0, 1, 2].map(() => ({ failed: [], logs: [] })))
    })

})
