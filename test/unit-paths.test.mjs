import fs from 'fs'
import path from 'path'
import _ from 'lodash-es'
import assert from 'assert/strict'
import toAbsPath from '../src/toAbsPath.mjs'
import chkFolderLink, { getSelfPath } from '../src/chkFolderLink.mjs'


//工作資料夾之轉絕對路徑(sgud/rule R-WT-05)與連結檢查所看之項目(R-WT-06)
//以path.win32與path.posix指定平台語意, 於任一平台皆驗得兩者; 實際檔案系統之行為見unit-folderOverlap與unit-cwd
describe('paths', function() {

    let fdRoot = path.resolve('./test/_tmp/paths')

    after(function() {
        fs.rmSync(fdRoot, { recursive: true, force: true })
    })

    //fakePath, 工作目錄固定為cwd之路徑模組
    let fakePath = (pm, cwd) => ({ ...pm, resolve: (...args) => pm.resolve(cwd, ...args) })

    describe('toAbsPath', function() {

        let posix = fakePath(path.posix, '/w/d')
        _.each([
            ['./a', '/w/d/./a'],
            ['a/b/', '/w/d/a/b/'],
            ['lk/../a', '/w/d/lk/../a'], //..不消去: lk為連結者由其目標往上
            ['../a', '/w/d/../a'],
            ['.', '/w/d/.'],
            ['/a/../b/', '/a/../b/'],
            ['a\\b', '/w/d/a\\b'], //反斜線於此為檔名之一般字元
            ['C:/a', '/w/d/C:/a'],
        ], ([f, exp]) => {
            it(`Windows以外: ${f}轉為${exp}`, function() {
                assert.equal(toAbsPath(f, posix), exp)
            })
        })

        let win = fakePath(path.win32, 'D:\\w\\d')
        _.each([
            ['./a', 'D:\\w\\d\\a'],
            ['a/b/', 'D:\\w\\d\\a\\b'],
            ['x/../a', 'D:\\w\\d\\a'],
            ['.', 'D:\\w\\d'],
            ['/a', 'D:\\a'],
            ['\\a', 'D:\\a'],
            ['D:a', 'D:\\w\\d\\a'],
            ['C:/a/../b/', 'C:/a/../b/'],
            ['c:\\a', 'c:\\a'],
            ['\\\\srv\\share\\a', '\\\\srv\\share\\a'],
            ['//srv/share/a', '//srv/share/a'],
            ['\\\\?\\C:\\a.', '\\\\?\\C:\\a.'], //以path.resolve會改變其寫法者不動
        ], ([f, exp]) => {
            it(`Windows: ${f}轉為${exp}`, function() {
                assert.equal(toAbsPath(f, win), exp)
            })
        })

        _.each([['Windows', path.win32], ['Windows以外', path.posix]], ([name, pm]) => {
            it(`${name}: 取不到工作目錄時交回原字串而不拋錯`, function() {
                let bad = {
                    ...pm,
                    resolve: () => {
                        throw new Error('mock cwd')
                    },
                }
                assert.equal(toAbsPath('./a', bad), './a')
            })
        })

        it('未指定平台時依執行環境, 所得為絕對路徑且與系統解析原字串所得為同一項目', function() {
            fs.mkdirSync(path.join(fdRoot, 'abs'), { recursive: true })
            let rel = path.relative(process.cwd(), path.join(fdRoot, 'abs'))
            let r = toAbsPath(rel)
            assert.ok(path.isAbsolute(r))
            assert.equal(fs.realpathSync(r), fs.realpathSync(rel))
        })

    })

    describe('getSelfPath', function() {

        _.each([
            ['/a/b', '/a/b'],
            ['/a/b/', '/a/b'],
            ['/a/b///', '/a/b'],
            ['/a/b/.', '/a/b'],
            ['/a/b/.//./', '/a/b'],
            ['/a/./b', '/a/./b'],
            ['/a/b.', '/a/b.'], //名稱結尾為點者不動
            ['/a/..b/', '/a/..b'],
            ['/a/b/..', '/a/b/..'], //最末段為..者必為資料夾本身, 不需實際位置
            ['/', '/'],
            ['///', '/'],
            ['/.', '/'],
        ], ([f, exp]) => {
            it(`Windows以外: ${f}所指之項目為${exp}, 不取實際位置`, function() {
                let n = 0
                let r = getSelfPath(f, path.posix, () => {
                    n++
                    return '/never'
                })
                assert.deepEqual([r, n], [exp, 0])
            })
        })

        _.each([
            ['/w/lk/../x', '/w/lk/..', '/real', '/real/x'],
            ['/w/lk/../x/', '/w/lk/..', '/real', '/real/x'],
            ['/w/lk/../x/.', '/w/lk/..', '/real', '/real/x'],
            ['/w/lk/../y/x', '/w/lk/../y', '/real/y', '/real/y/x'],
            ['/w/../x', '/w/..', '/', '/x'],
            ['/w/a/../..', '/w/a/..', '/w', '/'],
        ], ([f, up, real, exp]) => {
            it(`Windows以外: ${f}之上層含.., 以上層之實際位置接上最末段`, function() {
                let args = []
                let r = getSelfPath(f, path.posix, (p) => {
                    args.push(p)
                    return real
                })
                assert.deepEqual([r, args], [exp, [up]])
            })
        })

        it('Windows以外: 上層之實際位置取不到時維持原字串(由取種類者回報)', function() {
            assert.equal(getSelfPath('/w/lk/../x/', path.posix, () => null), '/w/lk/../x')
        })

        _.each([
            ['C:\\a\\b\\', 'C:\\a\\b'],
            ['C:/a/b//', 'C:\\a\\b'],
            ['C:\\a\\lk\\..\\b\\.', 'C:\\a\\b'],
            ['C:\\', 'C:\\'],
            ['\\\\srv\\share\\a\\', '\\\\srv\\share\\a'],
        ], ([f, exp]) => {
            it(`Windows: ${f}所指之項目為${exp}`, function() {
                assert.equal(getSelfPath(f, path.win32, () => '/never'), exp)
            })
        })

    })

    describe('chkFolderLink', function() {

        //real(資料夾), file(檔案), link(指向real)
        let fd = path.join(fdRoot, 'link')
        let link = path.join(fd, 'link')

        before(function() {
            fs.mkdirSync(path.join(fd, 'real', 'sub'), { recursive: true })
            fs.writeFileSync(path.join(fd, 'file'), 'x', 'utf8')
            fs.symlinkSync(path.join(fd, 'real'), link, 'junction')
        })

        after(function() {
            fs.unlinkSync(link)
        })

        _.each(['', '/', '///', '/.', '/./', '/.//.'], (tail) => {
            it(`連結本身(結尾為「${tail}」)拋固定訊息, 訊息以所給鍵名稱之`, function() {
                assert.throws(() => chkFolderLink(`${link}${tail}`, 'fdX'), (err) => {
                    assert.deepEqual([err.message, err.code], ['invalid fdX: must not be a symbolic link or junction', undefined])
                    return true
                })
            })
        })

        _.each([
            ['資料夾', () => path.join(fd, 'real')],
            ['資料夾加分隔字元', () => `${path.join(fd, 'real')}/`],
            ['上層為連結之資料夾', () => path.join(link, 'sub')],
            ['上層為連結而不存在者', () => path.join(link, 'none')],
            ['不存在者', () => path.join(fd, 'none', 'x')],
            ['檔案(由其後之建立資料夾回報)', () => path.join(fd, 'file')],
        ], ([name, gen]) => {
            it(`${name}不拋錯`, function() {
                chkFolderLink(gen(), 'fdX')
            })
        })

    })

})
