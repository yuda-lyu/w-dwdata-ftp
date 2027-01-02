import path from 'path'
import assert from 'assert'
import chkServerName from '../src/chkServerName.mjs'


//伺服器回報之名稱用於本機路徑前之檢查(src/chkServerName.mjs)之單元測試, 判準見sgud/rule/rulebook_path.md之R-SN-01～R-SN-03與downloadFiles之JSDoc;
//單一名稱與落點之判定交wsemi之isFileName與isPathInside, 本檔以各平台之參數驗本套件所用之組合(接線: win32Strict、平台、落點)
describe('serverName', function() {

    let { isStrictInside, splitNames } = chkServerName

    //withPlatform, 以platform取代process.platform執行同步函數fun(驗判定不隨執行環境改變)
    let withPlatform = (platform, fun) => {
        let des = Object.getOwnPropertyDescriptor(process, 'platform')
        Object.defineProperty(process, 'platform', { ...des, value: platform })
        try {
            return fun()
        }
        finally {
            Object.defineProperty(process, 'platform', des)
        }
    }

    //verdict, 單一名稱經splitNames之分類('ok'可下載, 'ng'拒), 每次只給一個名稱, 不受僅大小寫相異之判定影響
    let verdict = (name, platform, pm) => {
        let r = splitNames(platform === 'win32' ? 'C:\\a\\out' : '/a/out', [name], platform, pm || (platform === 'win32' ? path.win32 : path.posix))
        assert.ok(r.items.length + r.invalid.length === 1 && r.clash.length === 0, '單一名稱須分為恰一類')
        return r.items.length === 1 ? 'ok' : 'ng'
    }

    //notEntries, 各平台皆非單一名稱(含非字串: 伺服器名稱須為字串, 數字亦拒)
    let notEntries = [
        undefined, null, 0, 1, 5n, true, {}, ['a'], Object('a'), '', '.', '..', '/', 'a/b', '../x', '../../x', 'a/../../x', '/abs', 'C:/x', 'a/', 'a\u{0000}b', '\u{0000}',
        '\\', '..\\x', 'a\\b', '\\abs', 'x\\..\\..\\y', 'C:\\x', '\\\\host\\share\\x', //反斜線
    ]

    //winChars, Windows檔名不允許之字元: 冒號、< > " | ? * 與控制字元0x01～0x1F; 含單獨字元與夾於名稱中
    let winChars = [
        ':', '<', '>', '"', '|', '?', '*',
        ...Array.from({ length: 31 }, (_, i) => String.fromCharCode(i + 1)),
    ]

    //winRejects, 單一名稱但Windows無法原樣儲存, 各平台皆拒
    let winRejects = [
        'C:x', 'q:s', 'a.txt:s1', ':x', //冒號
        'a<b', 'a>b', 'a"b', 'a|b', 'q?.txt', 's*.txt', 'lt<.txt', 'gt>.txt', 'dq".txt', 'pipe|.txt', 'a?', '*', '?', 'tab\t.txt', 'ctl\u{0001}.txt', 'us\u{001F}.txt', 'nl\n', //不允許之字元
        'a.', 'a ', 'a.txt.', 'a.txt ', '.. ', '...', 'a..', ' ', //尾端之點或空白
        'CON', 'con', 'Con', 'PRN', 'AUX', 'NUL', 'nul', 'nul.txt', 'aux.c', 'prn.tar.gz', 'COM0', 'COM1', 'com9', 'COM¹', 'com²', 'Com³',
        'LPT0', 'LPT9', 'lpt1.log', 'LPT¹', 'CONIN$', 'conin$', 'CONOUT$', 'conout$.txt', 'CON .txt', 'nul  .x', //保留裝置名
    ]

    //savables, 各平台皆可原樣儲存
    let savables = [
        'a', 'a.txt', '.hidden', '..a', 'a..b', ' a', 'a b.txt', '中文.csv', 'CONSOLE', 'CON1', 'COM', 'COM10', 'LPT', 'LPT10', 'nulx.txt', 'x.nul', 'a.con',
        'CONIN', 'conout', 'CONIN$x', 'x$', '~x', 'a\'b', 'a;b', 'a%2e%2e', '…', 'a\u{00A0}', 'a_', 'a-', ' .a', 'del\u{007F}.txt', 'a\u{0080}', 'a#&+=@!,[]{}()^`.txt',
    ]

    it('規則R-SN-01: 非字串、空字串、.、..、含/、反斜線或NUL之名稱於各平台皆拒', function() {
        for (let name of notEntries) {
            let label = typeof name === 'string' ? JSON.stringify(name) : Object.prototype.toString.call(name)
            for (let platform of ['win32', 'linux', 'darwin']) {
                assert.ok(verdict(name, platform) === 'ng', `${platform}須拒: ${label}`)
            }
        }
    })

    it('規則R-SN-02: 冒號、< > " | ? *、控制字元、尾端之點或空白、保留裝置名(含加副檔名)於各平台皆拒', function() {
        for (let name of [...winRejects, ...winChars, ...winChars.map((c) => `x${c}y`), ...winChars.map((c) => `${c}tail`)]) {
            for (let platform of ['win32', 'linux', 'darwin']) {
                assert.ok(verdict(name, platform) === 'ng', `${platform}須拒: ${JSON.stringify(name)}`)
            }
        }
    })

    it('規則R-SN-02: 未給platform而執行環境為win32、linux或darwin時, 同一批名稱之分類相同(a:b、x.、nul.txt皆拒)', function() {
        for (let platform of ['win32', 'linux', 'darwin']) {
            let r = withPlatform(platform, () => splitNames('./rel/dir', ['a:b', 'x.', 'nul.txt', 'a?b', 'a\tb', 'x ', 'CON', 'ok.txt']))
            assert.deepStrictEqual({ items: r.items.map((v) => v.name), invalid: r.invalid, clash: r.clash }, {
                items: ['ok.txt'],
                invalid: ['a:b', 'x.', 'nul.txt', 'a?b', 'a\tb', 'x ', 'CON'],
                clash: [],
            }, platform)
        }
    })

    it('規則R-SN-02: 一般名稱(含前導空白、開頭之點、0x7F以上字元、近似但非保留名者)於各平台皆收', function() {
        for (let name of savables) {
            for (let platform of ['win32', 'linux', 'darwin']) {
                assert.ok(verdict(name, platform) === 'ok', `${platform}須收: ${JSON.stringify(name)}`)
            }
        }
    })

    it('規則R-SN-03: 落點嚴格位於資料夾內(不含資料夾本身, 以名稱..起首者仍在其內), 不比字串前綴; 含NUL之路徑照字串判定', function() {
        let w = path.win32
        let fdW = 'C:\\a\\out'
        for (let [fp, exp] of [
            ['C:\\a\\out\\x', true], ['C:\\a\\out\\..x', true], ['C:\\a\\out\\s\\x', true], ['c:\\A\\OUT\\x', true],
            ['C:\\a\\out', false], ['C:\\a', false], ['C:\\a\\x', false], ['C:\\a\\out-evil\\x', false], ['C:\\a\\out\\..\\x', false], ['D:\\x', false], ['\\\\host\\share\\x', false],
            ['C:\\a\\out\\n\u{0000}', true], ['C:\\a\\out\\\u{0000}\\x', true], ['C:\\a\\n\u{0000}', false],
        ]) {
            assert.ok(isStrictInside(fdW, fp, w) === exp, `win32 isStrictInside(${JSON.stringify(fp)})須為${exp}`)
        }
        assert.ok(isStrictInside('C:\\a\\\u{0000}', 'C:\\a\\\u{0000}\\x', w) === true, '基準含NUL者同樣照字串判定')
        let p = path.posix
        for (let [fp, exp] of [['/a/out/x', true], ['/a/out/..x', true], ['/a/Out/x', false], ['/a/out', false], ['/a', false], ['/a/out-evil/x', false], ['/a/out/../x', false], ['/etc/x', false], ['/a/out/\u{0000}', true], ['/a/\u{0000}', false]]) {
            assert.ok(isStrictInside('/a/out', fp, p) === exp, `posix isStrictInside(${JSON.stringify(fp)})須為${exp}`)
        }
    })

    it('splitNames: 可下載者回傳核對通過之絕對路徑, 不可存者列入invalid, 皆保留原順序', function() {
        let r = splitNames('C:\\a\\out', ['a.txt', '../x', 'nul.txt', 'q?.txt', 'b.txt', '', undefined, 'C:x', 7], 'win32', path.win32)
        assert.deepStrictEqual(r, {
            items: [{ name: 'a.txt', fp: 'C:\\a\\out\\a.txt' }, { name: 'b.txt', fp: 'C:\\a\\out\\b.txt' }],
            invalid: ['../x', 'nul.txt', 'q?.txt', '', undefined, 'C:x', 7],
            clash: [],
        })
        let r2 = splitNames('./rel/dir', ['a'])
        assert.deepStrictEqual(r2.items, [{ name: 'a', fp: path.resolve('./rel/dir', 'a') }])
    })

    it('規則R-SN-03: 資料夾之路徑含「..」時, Windows以外以原寫法接上名稱而不以字面消去「..」; Windows與不含「..」者為解析後之路徑', function() {
        let { joinIn, getFpItem, getFpItemPrev, getFpLocal } = chkServerName
        let fns = {
            joinIn: (fd, platform, pm) => joinIn(fd, 'a.txt', pm),
            splitNames: (fd, platform, pm) => splitNames(fd, ['a.txt'], platform, pm).items[0].fp,
            getFpItem: (fd, platform, pm) => getFpItem(fd, 'a', '.txt', pm),
            getFpItemPrev: (fd, platform, pm) => getFpItemPrev(fd, 'a.txt', platform, pm),
            getFpLocal: (fd, platform, pm) => getFpLocal(fd, 'a.txt', platform, pm),
        }
        for (let [fd, platform, exp] of [
            ['/w/lk/../out', 'linux', '/w/lk/../out/a.txt'],
            ['/w/lk/..', 'linux', '/w/lk/../a.txt'],
            ['/w/lk/../out/', 'darwin', '/w/lk/../out//a.txt'],
            ['/w/..out', 'linux', '/w/..out/a.txt'], //名稱以..起首者不是..段
            ['/w/out/', 'linux', '/w/out/a.txt'],
            ['/w/./out', 'linux', '/w/out/a.txt'],
            ['C:\\w\\lk\\..\\out', 'win32', 'C:\\w\\out\\a.txt'],
            ['C:/w/lk/../out', 'win32', 'C:\\w\\out\\a.txt'],
        ]) {
            for (let [name, f] of Object.entries(fns)) {
                assert.strictEqual(f(fd, platform, platform === 'win32' ? path.win32 : path.posix), exp, `${name} ${platform} ${fd}`)
            }
        }
    })

    it('規則R-SN-03: 資料夾之路徑含「..」時名稱檢查不減弱, 能跳出資料夾之名稱照拒(Windows以外)', function() {
        let { getFpItem, getFpItemPrev, getFpLocal } = chkServerName
        let fd = '/w/lk/../out'
        let bads = ['', '.', '..', '/', 'a/b', '../x', '../../x', '/abs', 'a/', 'a\u{0000}b', '..\\x', 'a\\b', 'C:\\x', '\\\\host\\share\\x', 'C:x', 'a.', 'a ', 'nul.txt', 'tab\t.txt']
        let r = splitNames(fd, [...bads, 'ok'], 'linux', path.posix)
        assert.deepStrictEqual(r, { items: [{ name: 'ok', fp: '/w/lk/../out/ok' }], invalid: bads, clash: [] })
        for (let name of bads.slice(0, 10)) {
            assert.deepStrictEqual([getFpItem(fd, name, '', path.posix), getFpItemPrev(fd, name, 'linux', path.posix), getFpLocal(fd, name, 'linux', path.posix)], [null, null, null], JSON.stringify(name))
        }
    })

    it('splitNames: 落點層擋下名稱層放行但解析到資料夾外者', function() {
        //名稱層已拒全部能跳出資料夾之寫法, 故以改寫解析結果之路徑模組驗落點層: 解析為上層、他磁碟、資料夾本身
        let away = { up: 'C:\\a', drive: 'D:\\y', self: 'C:\\a\\out' }
        let pm = { ...path.win32, resolve: (...ps) => away[ps[1]] || path.win32.resolve(...ps) }
        let r = splitNames('C:\\a\\out', ['up', 'drive', 'self', 'ok'], 'win32', pm)
        assert.deepStrictEqual(r.items, [{ name: 'ok', fp: 'C:\\a\\out\\ok' }])
        assert.deepStrictEqual(r.invalid, ['up', 'drive', 'self'])
    })

    it('規則R-SN-05: namesKeep取指向同一本機檔之本機檔名(Windows不分大小寫, 其他平台完全相同), 回傳值取自本機清單, 不取不能作為單一檔名者', function() {
        let local = ['aux.c', 'Kept.txt', 'other', 'ı', 'a\\b', 'x']
        let rejected = ['AUX.C', 'kept.TXT', 'KEPT.TXT', 'I', 'a\\b', '../x', undefined, null]
        assert.deepStrictEqual(chkServerName.namesKeep(local, rejected, 'win32'), ['aux.c', 'Kept.txt'])
        assert.deepStrictEqual(chkServerName.namesKeep(local, rejected, 'linux'), [])
        assert.deepStrictEqual(chkServerName.namesKeep(local, ['aux.c', 'Kept.txt', 'a\\b', 'x'], 'linux'), ['aux.c', 'Kept.txt', 'x'])
        assert.deepStrictEqual(chkServerName.namesKeep(local, [], 'win32'), [])
        //本機清單內Windows不能作為單一檔名者: win32不取, linux照取
        assert.deepStrictEqual(chkServerName.namesKeep(['a?b', 'ok'], ['A?B', 'a?b', 'ok'], 'win32'), ['ok'])
        assert.deepStrictEqual(chkServerName.namesKeep(['a?b', 'ok'], ['a?b', 'ok'], 'linux'), ['a?b', 'ok'])
    })

    it('規則R-SN-05: 非Windows上舊版寫入之a:b、x.、nul.txt, 伺服器仍列出時名稱被拒而既有檔照舊沿用', function() {
        let names = ['a:b', 'x.', 'nul.txt']
        let { items, invalid } = splitNames('/a/out', [...names, 'ok'], 'linux', path.posix)
        assert.deepStrictEqual({ items: items.map((v) => v.name), invalid }, { items: ['ok'], invalid: names })
        let keep = chkServerName.namesKeep([...names, 'ok', 'other'], invalid, 'linux')
        assert.deepStrictEqual(keep, names)
        for (let name of keep) {
            assert.ok(chkServerName.isCreatable(name, 'linux'), `須能複製進暫存資料夾: ${name}`)
            assert.deepStrictEqual(chkServerName.getFpLocal('/a/out', name, 'linux', path.posix), `/a/out/${name}`)
        }
    })

    it('splitNames: Windows上僅大小寫不同之各名稱全部列入clash, 完全相同之重複與無效名稱不計; 非Windows不查', function() {
        let names = ['Data.csv', 'ok.txt', 'DATA.CSV', 'data.csv', 'dup', 'dup', 'x.', 'X', 'ᾼ.x', 'ᾳ.x', 'ı', 'i', 'ſ', 's', 'µ', 'μ', 'İ.x', 'i.x', 'Two', 'tWo'] //以wsemi之foldFileName比對: 併ᾼ與ᾳ, 不併ı與i、ſ與s、µ與μ、İ與i
        let r = splitNames('C:\\a\\out', names, 'win32', path.win32)
        assert.deepStrictEqual(r.items.map((v) => v.name), ['ok.txt', 'dup', 'dup', 'X', 'ı', 'i', 'ſ', 's', 'µ', 'μ', 'İ.x', 'i.x'])
        assert.deepStrictEqual(r.invalid, ['x.'])
        assert.deepStrictEqual(r.clash, ['Data.csv', 'DATA.CSV', 'data.csv', 'ᾼ.x', 'ᾳ.x', 'Two', 'tWo'])
        let r2 = splitNames('/a/out', names, 'linux', path.posix)
        assert.deepStrictEqual({ items: r2.items.map((v) => v.name), invalid: r2.invalid, clash: r2.clash }, { items: names.filter((v) => v !== 'x.'), invalid: ['x.'], clash: [] })
    })

    it('規則R-SN-06: isNameFit以各平台之單位判定單一名稱之長度上限(Windows為255個UTF-16字碼單位, 其他平台為255位元組)', function() {
        let { isNameFit } = chkServerName
        for (let [name, win, other] of [
            ['a', true, true],
            ['a'.repeat(255), true, true],
            ['a'.repeat(256), false, false],
            ['檔'.repeat(85), true, true], //255位元組
            ['檔'.repeat(86), true, false], //258位元組
            ['檔'.repeat(255), true, false],
            ['檔'.repeat(256), false, false],
            ['\u{1F600}'.repeat(63), true, true], //126單位, 252位元組
            ['\u{1F600}'.repeat(64), true, false], //128單位, 256位元組
            ['\u{1F600}'.repeat(128), false, false], //256單位
        ]) {
            let show = `${Array.from(name)[0]} x ${Array.from(name).length}`
            assert.strictEqual(isNameFit(name, 'win32'), win, `win32 ${show}`)
            assert.strictEqual(isNameFit(name, 'linux'), other, `linux ${show}`)
            assert.strictEqual(isNameFit(name), process.platform === 'win32' ? win : other, `未給平台 ${show}`)
        }
    })

})
