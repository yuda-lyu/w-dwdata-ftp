import fs from 'fs'
import path from 'path'
import _ from 'lodash-es'
import assert from 'assert/strict'
import toRealUp from '../src/toRealUp.mjs'
import chkFolderLink from '../src/chkFolderLink.mjs'


//交給w-ftp之資料夾之寫法(sgud/rule R-WT-07)與工作資料夾之連結檢查所看之項目(R-WT-06)
//toRealUp以path.win32與path.posix指定平台語意, 於任一平台皆驗得兩者; 轉絕對路徑(R-WT-05)用wsemi之fsGetAbsPath, 其行為見unit-cwd與unit-upLink
describe('paths', function() {

    let fdRoot = path.resolve('./test/_tmp/paths')

    after(function() {
        fs.rmSync(fdRoot, { recursive: true, force: true })
    })

    describe('toRealUp', function() {

        //run, 以取實際位置之替身執行, 回傳[結果, 各次所取之路徑]
        let run = (fp, pm, real) => {
            let args = []
            let r = toRealUp(fp, pm, (v) => {
                args.push(v)
                return real
            })
            return [r, args]
        }

        _.each([
            ['/w/lk/../x', '/w/lk/..', '/real', '/real/x'],
            ['/w/lk/../x/y', '/w/lk/..', '/real', '/real/x/y'],
            ['/w/lk/../x/', '/w/lk/..', '/real', '/real/x'],
            ['/w/lk/../a/../x', '/w/lk/../a/..', '/real', '/real/x'], //至最後一個..為止皆取實際位置
            ['/w/lk/..', '/w/lk/..', '/real', '/real'],
            ['/w/../x', '/w/..', '/', '/x'],
        ], ([fp, up, real, exp]) => {
            it(`Windows以外: ${fp}之「${up}」換成實際位置, 其後各段照寫法接上`, function() {
                assert.deepEqual(run(fp, path.posix, real), [exp, [up]])
            })
        })

        _.each(['/w/x', '/w/x/', '/w/./x', '/w/..x/y', '/w/x..', '/'], (fp) => {
            it(`Windows以外: ${fp}沒有「..」段, 原樣交回而不取實際位置`, function() {
                assert.deepEqual(run(fp, path.posix, '/never'), [fp, []])
            })
        })

        it('Windows以外: 實際位置取不到時原樣交回', function() {
            assert.deepEqual(run('/w/lk/../x', path.posix, null), ['/w/lk/../x', ['/w/lk/..']])
        })

        _.each(['C:\\w\\lk\\..\\x', 'C:/w/lk/../x', '\\\\?\\C:\\w\\x', '//srv/share/../x'], (fp) => {
            it(`Windows: ${fp}原樣交回而不取實際位置`, function() {
                assert.deepEqual(run(fp, path.win32, '/never'), [fp, []])
            })
        })

        it('未指定平台時依執行環境: 所得與系統解析原寫法所到者為同一資料夾, 且以字面消去「..」亦不變', function() {
            let fd = path.join(fdRoot, 'up')
            fs.mkdirSync(path.join(fd, 'real', 'sub'), { recursive: true })
            fs.mkdirSync(path.join(fd, 'real', 'x'))
            fs.mkdirSync(path.join(fd, 'x'))
            let link = path.join(fd, 'lk')
            fs.symlinkSync(path.join(fd, 'real', 'sub'), link, 'junction')
            try {
                let fp = `${link}/../x`
                let r = toRealUp(fp)
                assert.equal(fs.realpathSync(path.resolve(r)), fs.realpathSync(process.platform === 'win32' ? path.join(fd, 'x') : path.join(fd, 'real', 'x')))
                assert.equal(fs.realpathSync(path.resolve(r)), fs.realpathSync.native(fp))
            }
            finally {
                fs.unlinkSync(link)
            }
        })

    })

    describe('chkFolderLink', function() {

        //real(資料夾), file(檔案), link(指向real), 其內之sub(資料夾)與inner(指向real/sub)
        let fd = path.join(fdRoot, 'link')
        let link = path.join(fd, 'link')
        let inner = path.join(fd, 'real', 'inner')

        before(function() {
            fs.mkdirSync(path.join(fd, 'real', 'sub'), { recursive: true })
            fs.writeFileSync(path.join(fd, 'file'), 'x', 'utf8')
            fs.symlinkSync(path.join(fd, 'real'), link, 'junction')
            fs.symlinkSync(path.join(fd, 'real', 'sub'), inner, 'junction')
        })

        after(function() {
            fs.unlinkSync(inner)
            fs.unlinkSync(link)
        })

        //expectLink, 須以固定訊息拋錯
        let expectLink = (fp) => {
            assert.throws(() => chkFolderLink(fp, 'fdX'), (err) => {
                assert.deepEqual([err.message, err.code], ['invalid fdX: must not be a symbolic link or junction', undefined])
                return true
            })
        }

        _.each(['', '/', '///', '/.', '/./', '/.//.'], (tail) => {
            it(`連結本身(結尾為「${tail}」)拋固定訊息, 訊息以所給鍵名稱之`, function() {
                expectLink(`${link}${tail}`)
            })
            it(`上層含「..」之連結(結尾為「${tail}」)亦拋固定訊息`, function() {
                expectLink(`${path.join(fd, 'real', 'sub')}/../inner${tail}`)
            })
        })

        _.each([
            ['資料夾', () => path.join(fd, 'real')],
            ['資料夾加分隔字元', () => `${path.join(fd, 'real')}/`],
            ['上層含「..」之資料夾', () => `${path.join(fd, 'real', 'sub')}/../sub/`],
            ['上層為連結之資料夾', () => path.join(link, 'sub')],
            ['上層為連結而不存在者', () => path.join(link, 'none')],
            ['不存在者', () => path.join(fd, 'none', 'x')],
            ['檔案(由其後之建立資料夾回報)', () => path.join(fd, 'file')],
        ], ([name, gen]) => {
            it(`${name}不拋錯`, function() {
                chkFolderLink(gen(), 'fdX')
            })
        })

        it('種類判不出者拋固定訊息, 系統錯誤碼設於code', function() {
            let fp = path.join(fd, 'real')
            let ori = fs.lstatSync
            fs.lstatSync = (v, ...args) => {
                if (path.resolve(v) === fp) {
                    throw Object.assign(new Error(`EPERM: operation not permitted, lstat '${v}'`), { code: 'EPERM' })
                }
                return ori(v, ...args)
            }
            try {
                assert.throws(() => chkFolderLink(fp, 'fdX'), (err) => {
                    assert.deepEqual([err.message, err.code], ['invalid fdX: can not be created or used as a folder', 'EPERM'])
                    return true
                })
            }
            finally {
                fs.lstatSync = ori
            }
        })

    })

})
