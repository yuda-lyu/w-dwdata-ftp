import fs from 'fs'
import assert from 'assert'
import getOptReader from 'wsemi/src/getOptReader.mjs'


//opt讀取之接線測試(規則R-DL-09): 本套件不自寫opt讀取器, WDwdataFtp與downloadFiles之opt取值、種類檢測、debug警告一律經wsemi公開之getOptReader(單一擁有者)
//opt之行為(讀取拋錯視為未給、非預期輸入改用預設、debug警告之出口與去重)由unit-downloadFail.test.mjs以行為驗證, 本檔釘住接線與不自寫
describe('optReader', function() {

    //findOwnReaders, 掃描原始碼中自寫之opt讀取器: 名為readKey/pickOpt/readOpt/optReader之函數或變數, 或「typeof x === 'object' && x !== null」之物件判斷寫法(自寫讀取器之慣用寫法)
    let findOwnReaders = (src) => {
        let hits = []
        let re1 = /(?:\bfunction\s+(?:readKey|pickOpt|readOpt|optReader)\b|\b(?:let|const|var)\s+(?:readKey|pickOpt|readOpt|optReader)\s*=)/g
        let re2 = /typeof\s+(\w+)\s*===\s*'object'\s*&&\s*\1\s*!==\s*null/g
        for (let re of [re1, re2]) {
            for (let m of src.matchAll(re)) {
                hits.push(m[0])
            }
        }
        return hits
    }

    it('掃描器之盲點自測: 抓得到自寫讀取器之各種寫法, 不誤抓一般判斷', function() {
        let positives = [
            'let readKey = (opt, key) => {\n    try {\n        if ((typeof opt === \'object\' && opt !== null) || typeof opt === \'function\') {',
            'function pickOpt(opt, key) {',
            'const readOpt = (opt, key) => opt[key]',
            'let optReader = (fn, opt) => {',
            'if (typeof o === \'object\' && o !== null) { return o[k] }',
        ]
        for (let s of positives) {
            assert.ok(findOwnReaders(s).length > 0, `掃描器須抓到自寫讀取器之寫法: ${s.slice(0, 30)}`)
        }
        let negatives = ['let a = typeof x === \'object\'', 'function readKeys() {}', 'let readKeyMap = 1', 'import getOptReader from \'wsemi/src/getOptReader.mjs\'']
        for (let s of negatives) {
            assert.ok(findOwnReaders(s).length === 0, `掃描器不得誤抓: ${s}`)
        }
    })

    it('規則R-DL-09: src不自寫opt讀取器(無_optReader.mjs, 無自寫之讀取寫法), 不引用wsemi內部模組', function() {
        assert.ok(!fs.existsSync('./src/_optReader.mjs'), '自寫之src/_optReader.mjs須已刪除')
        let files = fs.readdirSync('./src').filter((f) => f.endsWith('.mjs'))
        assert.ok(files.length >= 2, `掃描檔數須不少於2(實際${files.length})`)
        let hits = []
        for (let f of files) {
            let src = fs.readFileSync(`./src/${f}`, 'utf8')
            for (let h of findOwnReaders(src)) {
                hits.push(`${f}: ${h.slice(0, 40)}`)
            }
            for (let m of src.matchAll(/from\s+'(wsemi\/src\/_[^']*|\.\/_[^']*)'/g)) {
                hits.push(`${f}: 引用內部模組 ${m[1]}`)
            }
        }
        assert.ok(hits.length === 0, `src不得自寫opt讀取器或引用內部模組: ${hits.join(' | ')}`)
    })

    it('接線: WDwdataFtp與downloadFiles皆匯入wsemi getOptReader, 且以各自之tag(w-dwdata-ftp <函數名>)呼叫; opt之特殊讀取皆經rd.read', function() {
        let srcFtp = fs.readFileSync('./src/WDwdataFtp.mjs', 'utf8')
        let srcDw = fs.readFileSync('./src/downloadFiles.mjs', 'utf8')
        for (let [name, src] of [['WDwdataFtp', srcFtp], ['downloadFiles', srcDw]]) {
            assert.ok(/import getOptReader from 'wsemi\/src\/getOptReader\.mjs'/.test(src), `${name}須匯入wsemi getOptReader`)
            assert.ok(src.includes(`getOptReader('w-dwdata-ftp ${name}', opt)`), `${name}須以getOptReader('w-dwdata-ftp ${name}', opt)取讀取函數`)
            assert.ok(/\brd\.read\('srLog'\)/.test(src), `${name}之srLog須經rd.read讀取(讀取拋錯視為未給)`)
        }
        assert.ok(srcFtp.includes('rd(key, undefined, () => true, desc, defDesc)'), 'rdFw須以rd讀取而不檢測(讀取拋錯者於此警告, 值由下游檢測)')
        for (let k of ['retry', 'retryInterval', 'timeFile', 'timeRound', 'onTrace']) {
            assert.ok(srcFtp.includes(`rdFw('${k}',`) && !srcFtp.includes(`rd.read('${k}')`), `WDwdataFtp轉傳給downloadFiles之${k}須經rdFw讀取`)
        }
        assert.ok(srcFtp.includes('debug: rd.debug') && srcFtp.includes('funLog: rd.funLog'), 'WDwdataFtp須以rd.debug與rd.funLog轉傳給downloadFiles(下游不再讀自己之opt以外之來源)')
    })

    it('接線: downloadFiles之整數類執行參數(retry、retryInterval、timeFile、timeRound)各經rd.int讀取1處, 不自行以iseint檢測、不以Number轉換rd之回傳', function() {
        //掃描式之盲點自測: 抓得到舊寫法(匯入、呼叫、Number包rd), 不誤抓註解內之字樣與rd.int
        let reIseint = /\biseint\s*\(|\bimport\s+iseint\b/
        let reNumRd = /\bNumber\(\s*rd\b/
        for (let s of [`import iseint from 'wsemi/src/iseint.mjs'`, `(v) => iseint(v, { use: 'count' })`, `iseint (v)`]) {
            assert.ok(reIseint.test(s), `掃描器須抓到: ${s}`)
        }
        assert.ok(reNumRd.test(`Number(rd('retry', 2, f, 'd', '2'))`) && reNumRd.test('Number( rd(k))'), '掃描器須抓到Number包rd之寫法')
        for (let s of ['//整數類執行參數經rd.int(iseint判定)', `rd.int('retry', 2, { use: 'count' }, 'a non-negative integer')`]) {
            assert.ok(!reIseint.test(s) && !reNumRd.test(s), `掃描器不得誤抓: ${s}`)
        }

        let srcDw = fs.readFileSync('./src/downloadFiles.mjs', 'utf8')
        for (let k of ['retry', 'retryInterval', 'timeFile', 'timeRound']) {
            let n = [...srcDw.matchAll(new RegExp(`\\brd\\.int\\('${k}',`, 'g'))].length
            assert.ok(n === 1, `downloadFiles之${k}須經rd.int讀取恰1處(實際${n})`)
            assert.ok(!new RegExp(`\\brd\\('${k}',`).test(srcDw), `downloadFiles之${k}不得以rd(寬鬆讀取加自寫檢測)讀取`)
        }
        assert.ok(!reIseint.test(srcDw), 'downloadFiles不得自寫iseint檢測(呼叫或匯入iseint; 由rd.int判定)')
        assert.ok(!reNumRd.test(srcDw), 'downloadFiles不得以Number轉換rd之回傳(由rd.int轉為數值)')
    })

    //timeToleranceRemove為K3例外(影響刪除任務, 給了而無效即拒): 以rd.strictInt({ use: 'safe', min: 0 })判定並轉為數值; 不以rd(寬鬆)、rd.int(無效取預設)讀取, 不自行判定或轉換
    it('接線: WDwdataFtp之timeToleranceRemove經rd.strictInt({ use: \'safe\', min: 0 })讀取恰1處, 不以rd、rd.int讀取, 不用iseint、isp0int、cint與cdbl', function() {
        let reOld = /\biseint\b|\bisp0int\b|\bcint\b|\bcdbl\b/
        for (let s of [`import isp0int from 'wsemi/src/isp0int.mjs'`, `rd('timeToleranceRemove', 0, isp0int, 'a non-negative integer', '0')`, `cdbl(timeToleranceRemove)`, `(v) => iseint(v, { use: 'safe' })`, `cint(timeToleranceRemove) + 0`]) {
            assert.ok(reOld.test(s), `掃描器須抓到: ${s}`)
        }
        for (let s of ['//整數類執行參數經rd.int', `rd.int('timeToleranceRemove', 0, { use: 'safe', min: 0 }, 'a non-negative integer')`]) {
            assert.ok(!reOld.test(s), `掃描器不得誤抓: ${s}`)
        }
        let srcFtp = fs.readFileSync('./src/WDwdataFtp.mjs', 'utf8')
        let code = srcFtp.split('\n').filter((l) => !l.trim().startsWith('//') && !l.trim().startsWith('*')).join('\n')
        let reStrict = /\brd\.strictInt\('timeToleranceRemove', 0, \{ use: 'safe', min: 0 \}, 'a non-negative safe integer'\)/g
        let n = [...code.matchAll(reStrict)].length
        assert.ok(n === 1, `WDwdataFtp之timeToleranceRemove須經rd.strictInt讀取恰1處(實際${n})`)
        let nAll = [...code.matchAll(/\brd(\.int|\.read)?\('timeToleranceRemove'/g)].length
        assert.ok(nAll === 0, `WDwdataFtp不得以rd、rd.int、rd.read讀取timeToleranceRemove(實際${nAll})`)
        assert.ok(!reOld.test(code), 'WDwdataFtp不得自行判定或轉換整數(由rd.strictInt為之)')
        let posRead = code.indexOf(`rd.strictInt('timeToleranceRemove',`)
        let posFirstCreate = code.indexOf('fsCreateFolder(')
        assert.ok(posRead > 0 && posFirstCreate > posRead, 'timeToleranceRemove須於建立任一資料夾前檢測')
    })

    it('接線: WDwdataFtp之8個資料夾鍵(寫入、清空或刪除目標)各經rdFd(rd.strictPath, 拒純空白與不能建立之名稱, 轉為絕對路徑)讀取恰1處, 不以rd(寬鬆讀取)讀取; 8鍵讀完檢測後才建立資料夾', function() {
        let keys = ['fdTagRemove', 'fdDwStorageTemp', 'fdDwStorage', 'fdDwAttime', 'fdDwCurrent', 'fdResult', 'fdTaskCpActualSrc', 'fdTaskCpSrc']
        let srcFtp = fs.readFileSync('./src/WDwdataFtp.mjs', 'utf8')
        let code = srcFtp.split('\n').filter((l) => !l.trim().startsWith('//') && !l.trim().startsWith('*')).join('\n')
        assert.ok(/\bfsGetAbsPath\(rd\.strictPath\(key, def, \{ nonBlank: true, winName: true \}\)\)/.test(code), 'rdFd須以rd.strictPath讀取並檢測(空字串、純空白、含NUL、不能建立之名稱), 再轉為絕對路徑')
        assert.ok(!/\bchkPath\b/.test(code), 'WDwdataFtp之路徑檢測皆經rd.strictPath與readDownloadTemp, 不另自行檢測')
        for (let k of keys) {
            let n = [...code.matchAll(new RegExp(`\\brdFd\\('${k}',`, 'g'))].length
            assert.ok(n === 1, `${k}須經rdFd讀取恰1處(實際${n})`)
            assert.ok(!new RegExp(`\\brd\\('${k}',`).test(code), `${k}不得以rd(寬鬆讀取)讀取`)
        }
        let posLastRead = Math.max(...keys.map((k) => code.indexOf(`rdFd('${k}',`)))
        let posFirstCreate = code.indexOf('fsCreateFolder(')
        assert.ok(posLastRead > 0 && posFirstCreate > posLastRead, '須8鍵全數讀取檢測後才建立任一資料夾')
        assert.ok(code.indexOf('readSt(st)') > 0 && code.indexOf('readSt(st)') < posFirstCreate, 'st須於建立資料夾前檢測')
    })

    it('接線: st之快照與檢測僅於src/readSt.mjs(st.fdDownloadTemp交src/readDownloadTemp.mjs), downloadFiles與WDwdataFtp皆匯入readSt而不自行展開或讀st; downloadFiles之匯出維持為downloadFilesCore與預設匯出', function() {
        let strip = (s) => s.split('\n').filter((l) => !l.trim().startsWith('//') && !l.trim().startsWith('*')).join('\n')
        let srcRt = strip(fs.readFileSync('./src/readDownloadTemp.mjs', 'utf8'))
        assert.ok(/\bget\(st, 'fdDownloadTemp'\)/.test(srcRt) && /\bchkPath\(v, 'st\.fdDownloadTemp', \{ nonBlank: true, winName: true \}\)/.test(srcRt), 'readDownloadTemp須讀st.fdDownloadTemp並以chkPath檢測(拒純空白與不能建立之名稱)')
        let srcDw = strip(fs.readFileSync('./src/downloadFiles.mjs', 'utf8'))
        assert.ok(/\bchkPath\(fdDwStorageTemp, 'fdDwStorageTemp', \{ nonBlank: true, winName: true \}\)/.test(srcDw), 'downloadFiles之第2參數(下載前被清空)須以chkPath檢測(拒純空白與不能建立之名稱)')
        let srcFtp = strip(fs.readFileSync('./src/WDwdataFtp.mjs', 'utf8'))
        for (let [name, code] of [['downloadFiles', srcDw], ['WDwdataFtp', srcFtp]]) {
            assert.ok(/import readSt from '\.\/readSt\.mjs'/.test(code), `${name}須匯入readSt`)
            assert.ok(!/\breadDownloadTemp\b/.test(code), `${name}不得自行讀st.fdDownloadTemp`)
            assert.ok(!/\.\.\.st\b|\bst\.fdIni\b/.test(code), `${name}不得展開或逐鍵讀呼叫端之st`)
            let n = [...code.matchAll(/\bget\(st,/g)].length
            assert.ok(n === (name === 'WDwdataFtp' ? 2 : 0), `${name}直接讀st之處(僅WDwdataFtp自給funDownload時之帳號與密碼, 供遮罩): 實際${n}`)
        }
        let srcSt = strip(fs.readFileSync('./src/readSt.mjs', 'utf8'))
        assert.ok(/import readDownloadTemp from '\.\/readDownloadTemp\.mjs'/.test(srcSt), 'readSt須匯入readDownloadTemp')
        let exportsDw = [...srcDw.matchAll(/^export\s+(.+)$/gm)].map((m) => m[1].trim())
        assert.deepStrictEqual(exportsDw, ['{ downloadFilesCore }', 'default downloadFiles'], 'downloadFiles之匯出不得改變')
    })

    it('wsemi getOptReader可用(版本須為1.9.91以上, 帶rd.int)且帶resetWarned', function() {
        assert.ok(typeof getOptReader === 'function', 'getOptReader須為函數')
        assert.ok(typeof getOptReader.resetWarned === 'function', 'getOptReader.resetWarned須為函數')
        let rd = getOptReader('w-dwdata-ftp test', { a: 1 })
        assert.ok(typeof rd === 'function' && typeof rd.read === 'function', 'rd與rd.read須為函數')
        assert.ok(typeof rd.int === 'function', 'rd.int須為函數(wsemi 1.9.91起)')
        assert.ok(rd.read('a') === 1 && rd.debug === false && rd.funLog === null, 'rd.read須讀原值, 未給debug時rd.debug為false、rd.funLog為null')
    })

})
