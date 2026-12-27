# w-dwdata-ftp
A downloader for ftp data.

![language](https://img.shields.io/badge/language-JavaScript-orange.svg) 
[![npm version](http://img.shields.io/npm/v/w-dwdata-ftp.svg?style=flat)](https://npmjs.org/package/w-dwdata-ftp) 
[![license](https://img.shields.io/npm/l/w-dwdata-ftp.svg?style=flat)](https://npmjs.org/package/w-dwdata-ftp) 
[![npm download](https://img.shields.io/npm/dt/w-dwdata-ftp.svg)](https://npmjs.org/package/w-dwdata-ftp) 
[![npm download](https://img.shields.io/npm/dm/w-dwdata-ftp.svg)](https://npmjs.org/package/w-dwdata-ftp) 
[![jsdelivr download](https://img.shields.io/jsdelivr/npm/hm/w-dwdata-ftp.svg)](https://www.jsdelivr.com/package/npm/w-dwdata-ftp)

## 定位
由FTP或SFTP下載檔案並依檔案變更驅動任務之建構器

## 何時用 / 不適用
- 適用:自 FTP 或 SFTP 資料夾抓取檔案,依檔案 md5 比對出新增、變更與刪除後逐檔處理
- 適用:要求逐檔重試、重新連線,且不把傳輸中途之殘檔交給下一階段
- 適用:遠端只放增量檔案之來源(`useExpandOnOldFiles: true`,遠端移除檔案不觸發刪除)
- 不適用:下載子資料夾內之檔案(只下載 `st.fdIni` 第 1 層)
- 不適用:上傳檔案或其他 FTP/SFTP 操作,請用 w-ftp
- 不適用:以網址下載 HTTP 檔案,請用 w-dwload-file
- 不適用:不支援 `SIZE` 指令之 FTP 伺服器(無法核對完整性,檔案下載會失敗)

## API 一覽
<!-- wpt:api:start files=WDwdataFtp.mjs -->

| 名稱 | 參數 | 說明 |
| --- | --- | --- |
| WDwdataFtp | st, [st.transportation], [st.hostname], [st.port], [st.username], [st.password], [st.fdIni], [st.fdDownloadTemp], [opt], [opt.useExpandOnOldFiles], [opt.fdTagRemove], [opt.fdDwStorageTemp], [opt.fdDwStorage], [opt.fdDwAttime], [opt.fdDwCurrent], [opt.fdResult], [opt.fdTaskCpActualSrc], [opt.fdTaskCpSrc], [opt.funDownload], [opt.funGetCurrent], [opt.funAdd], [opt.funModify], [opt.funRemove], [opt.funAfterStart], [opt.funBeforeEnd], [opt.retry], [opt.retryInterval], [opt.timeFile], [opt.timeRound], [opt.onTrace], [opt.debug], [opt.funLog], [opt.timeToleranceRemove], [opt.srLog], [opt.useShowLog] | 基於檔案之下載FTP數據與任務建構器 |

<!-- wpt:api:end -->

## Installation

### Using npm(ES6 module):
```alias
npm i w-dwdata-ftp
```

#### Example:
> **Link:** [[dev source code](https://github.com/yuda-lyu/w-dwdata-ftp/blob/master/g.mjs)]
```alias
import w from 'wsemi'
import WDwdataFtp from './src/WDwdataFtp.mjs'

let st = {
    'transportation': 'FTP',
    'hostname': '{hostname}',
    'port': 21,
    'username': '{username}',
    'password': '{password}',
    'fdIni': './'
}
// console.log('st', st)

//fdTagRemove
let fdTagRemove = `./_tagRemove`
w.fsCleanFolder(fdTagRemove)

//fdDwStorageTemp
let fdDwStorageTemp = `./_dwStorageTemp`
w.fsCleanFolder(fdDwStorageTemp)

//fdDwStorage
let fdDwStorage = `./_dwStorage`
w.fsCleanFolder(fdDwStorage)

//fdDwAttime
let fdDwAttime = `./_dwAttime`
w.fsCleanFolder(fdDwAttime)

//fdDwCurrent
let fdDwCurrent = `./_dwCurrent`
w.fsCleanFolder(fdDwCurrent)

//fdResult
let fdResult = `./_result`
w.fsCleanFolder(fdResult)

//fdTaskCpActualSrc
let fdTaskCpActualSrc = `./_taskCpActualSrc`
w.fsCleanFolder(fdTaskCpActualSrc)

//fdTaskCpSrc
let fdTaskCpSrc = `./_taskCpSrc`
w.fsCleanFolder(fdTaskCpSrc)

let opt = {
    useExpandOnOldFiles: false, //true, false
    fdTagRemove,
    fdDwStorageTemp,
    fdDwStorage,
    fdDwAttime,
    fdDwCurrent,
    fdResult,
    fdTaskCpActualSrc,
    fdTaskCpSrc,
    // funDownload,
    // funGetCurrent,
    // funRemove,
    // funAdd,
    // funModify,
}
let ev = await WDwdataFtp(st, opt)
    .catch((err) => {
        console.log(err)
    })
ev.on('change', (msg) => {
    delete msg.type
    console.log('change', msg)
})
// change { event: 'start', msg: 'running...' }
// change { event: 'proc-callfun-afterStart', msg: 'start...' }
// change { event: 'proc-callfun-afterStart', msg: 'done' }
// change { event: 'proc-callfun-download', msg: 'start...' }
// change { event: 'proc-callfun-download', num: 2, msg: 'done' }
// change { event: 'proc-callfun-getCurrent', msg: 'start...' }
// change { event: 'proc-callfun-getCurrent', num: 0, msg: 'done' }
// change { event: 'proc-compare', msg: 'start...' }
// change { event: 'proc-compare', numRemove: 0, numAdd: 2, numModify: 0, numSame: 0, msg: 'done' }
// change { event: 'proc-add-callfun-add', id: 'test1.txt', msg: 'start...' }
// change { event: 'proc-add-callfun-add', id: 'test1.txt', msg: 'done' }
// change { event: 'proc-add-callfun-add', id: 'test2.txt', msg: 'start...' }
// change { event: 'proc-add-callfun-add', id: 'test2.txt', msg: 'done' }
// ...
```

## 用法
以寫入本機樣本檔之 `funDownload` 取代 FTP 下載(不連線),新檔由預設之 `funAdd` 放至 `_result/<檔名>/<檔名>`.自給 `funDownload` 時下載檔不會搬入 `_dwStorage`;實際使用時不給 `funDownload`,由本套件依 `st` 下載.請於空資料夾執行:

```alias
import fs from 'fs'
import WDwdataFtp from 'w-dwdata-ftp/src/WDwdataFtp.mjs'

//st, FTP連線資訊(本例不連線)
let st = {
    transportation: 'FTP',
    hostname: '{hostname}',
    port: 21,
    username: '{username}',
    password: '{password}',
    fdIni: './',
}

let opt = {
    //funDownload, 檔案放入fdDwStorageTemp, 回傳各檔之{ id: 檔名, hash }
    funDownload: async() => {
        fs.writeFileSync('./_dwStorageTemp/test1.txt', 'first file', 'utf8')
        fs.writeFileSync('./_dwStorageTemp/test2.txt', 'second file', 'utf8')
        return [{ id: 'test1.txt', hash: 'v1' }, { id: 'test2.txt', hash: 'v1' }]
    },
}

let ev = await WDwdataFtp(st, opt)
let res = await new Promise((resolve) => ev.on('end', resolve))

console.log(JSON.stringify(res))
// => {"success":{"add":["test1.txt","test2.txt"],"modify":[],"remove":[]},"failed":[],"msgCancel":""}

console.log(fs.readFileSync('./_result/test1.txt/test1.txt', 'utf8'))
// => first file
```

## Download behavior
Requires `w-ftp` 1.0.111 or later. `downloadFiles` and `WDwdataFtp` never hand an incomplete file to the next stage:

* **Per-file download with retry.** Only the files in the first level of `st.fdIni` are downloaded, one by one. When a file fails (connection lost, timeout, size mismatch reported by `w-ftp`), the connection is closed, re-established (verified with `ls`) and the file is retried, at most `opt.retry` times (default `2`), waiting `opt.retryInterval` (default `2000` ms) before each retry. A name that appears more than once in one listing (including FTP names that become identical after the whitespace trimming) is downloaded once; `srLog.info` receives the number of repeated entries (`duplicate names in the listing are downloaded once`).
* **A file that keeps failing does not fail the round.** It is listed in `failed` (`{ name, rpath, attempts, msg }`), is not in `files`, and leaves no residue in the target folder; the other files are still downloaded.
* **The whole round fails (the promise rejects and the target folder is emptied)** when the connection cannot be established, `ls` fails, the re-connection fails, the residue of a failed file cannot be removed (also when its state keeps being unreadable), or every file that has to be downloaded fails. An empty list is never handed over as a success.
* **Names reported by the server are checked before they are used as local file names.** A file whose name does not pass is not downloaded and nothing is written for it; it is listed in `failed` as `{ name: '', rpath: '', attempts: 0, msg }` (the name is not echoed in `failed`, the logs, the events or the error messages), after the files that failed to download, and the other files are still downloaded (if no file succeeds, the round fails as above). A name must be a single file name (not empty, not `.` or `..`, without `/`, `\` or `NUL`, on every platform) and the local path built from it must be inside the target folder. On Windows these are also rejected: `:`, `<`, `>`, `"`, `|`, `?`, `*`, control characters (U+0001–U+001F), a trailing dot or space, the reserved device names (`CON`, `PRN`, `AUX`, `NUL`, `COM0`–`COM9`, `LPT0`–`LPT9`, `CONIN$`, `CONOUT$`, also with an extension such as `nul.txt`), and files that differ only in letter case (all of them). The message is `invalid name from the server: must be a file name that can be saved inside fdDwStorageTemp`, or `invalid names from the server: must not differ only in letter case`. The FTP listing parser of `w-ftp` trims leading and trailing whitespace of names, so for FTP the trimmed name is downloaded. The name and path checks are `isFileName` (with `win32Strict`) and `isPathInside` of `wsemi`. Not covered: names that only differ by Unicode normalization or letter case on macOS, and Windows 8.3 short names.
* **`opt.timeFile`** (default `100000` ms) is the time limit of one download attempt of one file and is passed to `w-ftp` as `timeLimit`; since `w-ftp` 1.0.75 it also limits SFTP, so large files need a larger value. **`opt.timeRound`** (default `0`, no limit) limits the whole round: after it expires no more files are downloaded or retried, and the remaining files are listed in `failed` (`attempts` is `0` for the files that were not started).
* **`st.fdDownloadTemp`** (the temp folder of `w-ftp`, default `./_wftpDownloadTemp`) must not be `fdDwStorageTemp` or inside it. For `WDwdataFtp` it must not be any of the other working folders or inside one of them either, and it is checked when `WDwdataFtp` is called. It may be a parent of a working folder (`w-ftp` only writes and removes its own temp files).
* **The eight working folders of `WDwdataFtp`** (`fdTagRemove`, `fdDwStorageTemp`, `fdDwStorage`, `fdDwAttime`, `fdDwCurrent`, `fdResult`, `fdTaskCpActualSrc`, `fdTaskCpSrc`, default folders included) must all be different and none of them may contain another one, because some of them are emptied, mirrored or deleted. Otherwise `WDwdataFtp` rejects with `invalid working folders: they must not be the same or contain one another`, or with `invalid working folders: they must be paths whose real location can be read`, before any folder is created, emptied or written and without connecting to the server. All folder comparisons use the real location (`wsemi` `fsIsPathOverlap` and `isPathInside`): symbolic links and junctions, Windows 8.3 short names and the `\\?\` prefix are followed; a folder that does not exist yet is judged by its nearest existing parent; a dangling link or a path that cannot be read is rejected. This comparison does not change which folders can be used: as before, `fdDwStorageTemp`, `fdDwStorage` and `fdDwAttime` themselves have to be real folders (a junction given as one of them cancels every round), while a junction in their parent path is fine.
* **Folders that are written, emptied or deleted are never replaced by a default.** These are `st.fdDownloadTemp` and the folder `fdDwStorageTemp` of `downloadFiles`, and the folder options of `WDwdataFtp` (`fdTagRemove`, `fdDwStorageTemp`, `fdDwStorage`, `fdDwAttime`, `fdDwCurrent`, `fdResult`, `fdTaskCpActualSrc`, `fdTaskCpSrc`; `st.fdDownloadTemp` too unless you give your own `funDownload`, which does not use it). A value that is given but invalid (not a string, an empty string, a string made only of white space, a string containing `NUL`, or a getter that throws) rejects with a fixed message without the value, `invalid opt.<key>: must be a non-empty string`, `invalid opt.<key>: must be a non-blank string` (only white space) or `invalid opt.<key>: must not contain a NUL character` (`invalid st.fdDownloadTemp: …`, `invalid fdDwStorageTemp: …` for the other two), before any folder is created, emptied or written. `undefined` and `null` count as not given and the default is used. Because of these options, `WDwdataFtp` also rejects an `opt` that is not a plain object (see *Diagnostics*) with `invalid opt: must be a readable object`. The folders of `WDwdataFtp` are created only after all of them have been checked.
* **`WDwdataFtp`, full mode:** a file that failed to download keeps its previous version in `fdDwStorage` (it is not treated as deleted). If it cannot be read whether `fdDwStorage` holds a previous version (for example no permission or in use), the round is cancelled with `can not read the state of a file` and nothing is changed; in incremental mode the same applies to the check whether `fdDwStorage` already holds a downloaded file under a name that differs only in letter case. A file rejected because of its name keeps the previous version too, when the first level of `fdDwStorage` holds the same local file (on Windows the name is compared ignoring letter case, elsewhere it must be identical).
* **`WDwdataFtp`, processing:** a file that `funAdd`, `funModify` or `funRemove` fails on (throws or rejects) does not stop the round: the other files are still processed (`w-data-scheduler` 1.0.77 or later). A changed or new file is moved into `fdDwStorage`, and a deleted file is removed from it, only when it is listed in `success` of the round result (the same rule `w-dwdata-builder` uses for `fdDwCurrent`). A file that failed, including one whose function succeeded but whose task-state update in `w-data-scheduler` failed afterwards (listed in `failed`), stays unprocessed and is processed again in the next round, so these functions must be safe to run more than once for the same file (at-least-once). A cancelled round (`msgCancel` is set, for example an error while reading the current data or comparing, or `no difference`) moves nothing. The retry behavior holds for the default comparison base (the files in `fdDwStorage`); a custom `funGetCurrent` that reads another store is outside of it, and with a custom `funDownload` no downloaded file is moved into `fdDwStorage` at all.
* **`WDwdataFtp`, default functions and file operations:** the file functions of `wsemi` report a failure as `{ error }` instead of throwing, and the default `funDownload`, `funAdd`, `funModify`, `funRemove` check it. When the default `funRemove` deletes `fdResult/<id>`, and whenever `fdDwAttime`, `fdDwStorageTemp` or a file in `fdDwStorageTemp` is emptied or removed, it is also confirmed that the item is gone or that the folder is empty; when an item is still there, or this cannot be read, the operation counts as failed. A failure to create `fdResult/<id>`, to write the new file or to remove the other items in it fails that item (retried in the next round); a failure to clean `fdDwAttime` or to write a hash file in it cancels the round; a failure to empty `fdDwStorageTemp` after the files are moved (or in a cancelled round) is only reported to `srLog.error` (event `move-files-to-storage`). The error messages are fixed messages of this package without paths, such as `can not create the result folder`, `can not copy the downloaded file to the result folder`, `can not delete the result folder`, `can not replace the result file`, `can not remove other items in the result folder`, `can not clean the folder fdDwAttime`, `can not write a hash file to fdDwAttime`, `can not clean the folder fdDwStorageTemp`, `can not keep the previous file in fdDwStorageTemp`, `can not copy a downloaded file to fdDwStorage`, `can not remove an item in fdDwStorage`, `can not restore a file in fdDwStorageTemp` and `can not read the state of a file`, or `invalid fd: must be a folder or not exist`. A file counts as missing only when the file system reports that it does not exist or that its name or path is too long for this file system (such a file can not exist there); a file on the server whose name is so long that its hash file `<name>.json` cannot be saved is not downloaded and is listed as failed like any other failed download, and the other files are processed; when its state cannot be read while the unprocessed files are put back in full mode, `fdDwStorage` is not mirrored in that round (reported to `srLog.error` as `move-files-to-storage`), so its files stay as they are and the round is made up for in the next one. The system error code (such as `EPERM`), when there is one, is set in `code` of the thrown error, and the `error` events and the `srLog.error` records of the failed function (`proc-…`, such as `proc-remove-callfun-remove`) and of `move-files-to-storage` carry it in a `code` field next to the message (for a failure inside the mirroring of `fdDwStorage` itself the message is the one of `wsemi`, such as `operation failed (code EPERM)`); the `failed` entries of the round result hold the message only. The folders of the options are created when `WDwdataFtp` is called (after all of them have been checked) and a failure to create one is not reported at that point: it shows up in the round, except for `fdTaskCpActualSrc` and `fdTaskCpSrc`, which belong to `w-data-scheduler` (for `fdResult` it shows up in added and changed items; the default `funRemove` finds nothing in an unusable `fdResult` and counts the item as removed).
* **`WDwdataFtp`, default `funAdd` and `funModify`: the new file first, old files afterwards.** The downloaded file is copied to a temporary file inside `fdResult/<id>` and renamed over `fdResult/<id>/<id>` (a target that is in use or read-only is retried 3 times); only then the other items in that folder are removed (a link is removed itself, not what it points to). If writing fails, also half way, the earlier result stays unchanged. If removing the other items fails, the new file is already in place and the item is listed in `failed`; it is processed again while the next comparison still sees a difference.
* **`WDwdataFtp`, ids (file names) used in local paths.** Before an id becomes part of a local path it is converted to a string and checked: not empty, not `.` or `..`, without `/`, `\` or `NUL`, on Windows also without `:`, `<`, `>`, `"`, `|`, `?`, `*` and control characters (U+0001–U+001F), not ending with a dot or a space and not a reserved device name (such as `CON`, also with an extension such as `nul.txt`), and the resulting path must be inside the folder. The default `funAdd`, `funModify` and `funRemove` fail such an item with `invalid primary key: must be a single file name inside the folder` (the id is not repeated in the message) and touch nothing; the other items are processed. The exception is an id that is not a non-empty string or a finite number (such as `''`, `null`, `undefined` or `NaN`): the round is cancelled in the comparison step of `w-data-scheduler` (`msgCancel` is `error at proc-compare`) and the item is not listed in `failed`. This matters for ids that do not come from a download, such as those of your own `funDownload` or `funGetCurrent`. Files that already exist in `fdDwStorage` or `fdDwStorageTemp` are handled under their own names (outside Windows also names containing `\`), but never outside these folders. On Windows, a file in `fdDwStorage` whose name ends with a dot or a space or is a reserved device name (written by an earlier version) can not be copied to `fdDwStorageTemp`; when it has to be kept in full mode, it stays where it is and the other files are processed.
* **`WDwdataFtp`, a file renamed on the server only in letter case, on a case-insensitive file system such as Windows** (whether two names mean the same local file is decided by the file system):
  * Incremental mode: the existing local name stays the id of the file (the downloaded file is renamed accordingly and `srLog.info` receives `keep-local-name`; a file that is in use, for example by a virus scanner, is retried 3 times, and if it still fails the round is cancelled with `can not rename the downloaded file to the local name`), so a changed file is processed by `funModify` and an unchanged one is not processed again.
  * Full mode: the old name is removed (`funRemove`) and the new one added (`funAdd`). If the download fails, the previous file is kept under its old name and counts as unchanged. If `funAdd` fails, the old file is not used as the previous version of the new name. If `funRemove` fails, `fdDwStorage` keeps the old file under its old name and the new one is not stored, so both are processed again in the next round. If the server renames the file back or drops it before such a round, `funRemove` is not called for the new name, so data that a custom `funAdd` stored under it stays.
* **`WDwdataFtp`, round result:** `opt.funBeforeEnd` (called after the files have been moved, in a cancelled round without moving any; not called when `w-dwdata-builder` fails to update `fdDwCurrent`) and the listener of the `end` event receive `{ success: { add, modify, remove }, failed, msgCancel }`: the ids (file names) processed successfully, the failed items (`{ id, mode, event, msg }`) and the cancel message of the round (an empty string when it was not cancelled). `srLog.warn` receives a summary of the failed items.
* **Diagnostics:** `opt.onTrace` receives frozen events `{ type, ... }` (`ls`, `reject`, `attempt`, `done`, `fail`, `retry`, `reconnect`, `giveup`, `expired`; see the JSDoc of `downloadFiles`), errors it throws are ignored. With `opt.debug` set to `true`, an unexpected option value (which falls back to its default) is reported through `opt.funLog(msg, { fn, reason, key })` or `console.warn`, without the value (the options are read through the public `getOptReader` of wsemi; `fn` is its tag, `'w-dwdata-ftp WDwdataFtp'` or `'w-dwdata-ftp downloadFiles'`; `reason` is `invalid`, or `unreadable` when reading the key threw). `opt` must be a plain object (its prototype is `Object.prototype` or `null`), and only its own properties are read, each once; for any other `opt` every option of `downloadFiles` takes its default, while `WDwdataFtp` rejects it (its folder options are never replaced by a default, see above). Integer options such as `retry` and `timeToleranceRemove` also accept decimal numeric strings. `timeToleranceRemove` (milliseconds; `0`, the default, turns the debounce of deletions off) only delays removing the trigger task record of a deletion (in `fdTaskCpSrc`). It does not delay the deletion: `funRemove` is called in the same round that finds the file missing, so the default one deletes `fdResult/<id>`, and in full mode the file is removed from `fdDwStorage`, even when the file is missing from the source only for a short time (see 〈不適用〉, *not suitable for*, in the README of `w-data-scheduler`). It affects deletion tasks, so it is never replaced by a default either: it must be an integer from `0` to `Number.MAX_SAFE_INTEGER`, otherwise `WDwdataFtp` rejects with `invalid opt.timeToleranceRemove: must be a non-negative safe integer` before any folder is created (`undefined` and `null` count as not given).
* **Error messages.** Server replies, connection and transfer failures are reported with the fixed messages of `w-ftp`, `<operation>: <reason> (<code>)`, such as `ftpDownload: transfer failed (425), fpLocal is not changed` or `ftpLs: the server request failed (550)`; they carry no server text and no path. A rejection that comes from `w-ftp` as an `Error` (for example when `ls` fails) keeps `code` and the original error in `errOrigin`; a failed connection (such as SFTP authentication) or an argument `w-ftp` does not take rejects with a fixed string instead, without `code`, such as `ftpConn: can not connect to the server (AUTHENTICATION)`. The `failed` entries and the message of `all N files failed to download` carry the message only. Credentials are masked in `failed` and the rejection value (a password shorter than 4 characters is not). In the `srLog` and `onTrace` entries of `downloadFiles`, credentials and a user name on its own are masked. The `result` of `QUIT` (`ftp.quit` of `srLog.info`) is always `'ok'` and does not contain the server reply. `WDwdataFtp` hands `srLog` to `w-data-scheduler` as well, whose own entries (such as `proc-callfun-download`) carry the rejection message, in which only credentials are masked.

## Breaking changes
* On Windows, names that end with a dot or a space and reserved device names are no longer created (applies to the releases after 1.1.91; requires `wsemi` 1.9.128 or later).
  * For an id with such a name (for example `CON`, `nul.txt` or `x.`), the default `funAdd`, `funModify` and `funRemove` now fail the item with `invalid primary key: must be a single file name inside the folder`, and no hash file is written for it. Earlier the item was processed under that name, which most other programs can not open or delete. Files that the server lists under such names were already rejected.
  * A file of such a name that an earlier version left in `fdDwStorage` is kept as before while the server lists it. When the server no longer lists it in full mode, the default `funRemove` fails the item in every round and the file is kept; the other files are processed. Delete the file in `fdDwStorage` and the folder of the same name in `fdResult` by hand, for example with `fsDeleteFile` and `fsDeleteFolder` of `wsemi`.
  * A folder option whose path has a part that ends with a dot or a space, or that is a reserved device name without an extension, can not be created or written any more, so the round fails. Rename the folder.
* The `srLog.error` record of a failure inside the mirroring of `fdDwStorage` (event `move-files-to-storage`) now also has the system error code in `code`; the message is the same as before (applies to the releases after 1.1.91; requires `wsemi` 1.9.128 or later).
* A file whose state cannot be read (for example no permission or in use) is no longer taken for a missing file (since 1.1.91). In `WDwdataFtp`, when this happens to a file in `fdDwStorage` during the download step, the round is cancelled with `can not read the state of a file` (`msgCancel` is `error at proc-callfun-download`); when it happens in full mode while the unprocessed files are put back at the end of the round, `srLog.error` receives `move-files-to-storage` with the same message and the system error code in `code`, and `fdDwStorage` is not mirrored in that round. In `downloadFiles` (also when `WDwdataFtp` calls it), the residue of a failed file whose state cannot be read counts as still there: it is deleted and checked again as before, and when its state stays unreadable the round fails with `can not remove the residue of a failed file`. Earlier a single failed read meant "no such file": the previous version of a file could be treated as deleted on the server (removed from `fdDwStorage` and handed to `funRemove`), a file whose processing had failed could be removed from `fdDwStorage` and not be processed again, and an incomplete file could be handed over as downloaded. The same holds for removing and emptying: the default `funRemove`, the emptying of `fdDwAttime` and `fdDwStorageTemp` and the removal of a file in `fdDwStorageTemp` now confirm that nothing is left and fail with their fixed message (such as `can not delete the result folder`) when something is, or when that cannot be read; earlier an item that could not be read could be reported as removed while it was still there. A file whose name or path is too long for the file system counts as missing, and a file whose name leaves no room for the extension of its hash file is not downloaded and listed as failed, so one such name on the server does not cancel the round for the other files. A hash file that cannot be written to `fdDwAttime` cancels the round with `can not write a hash file to fdDwAttime` instead of the message of Node.js, which contained the path. What to change: no call has to be changed; code that matched that Node.js message has to be updated. Such a round now fails instead of reporting success, so watch `msgCancel` and `srLog.error`, and make sure the process may read `fdDwStorage` and `fdDwStorageTemp`. No existing data is changed by the failure, and the next round in which the files can be read makes up for it; files that were already processed in a round that was not mirrored are processed again (at-least-once).
* Folder values made only of white space are now rejected (applies to the releases after 1.1.87): the eight folder options of `WDwdataFtp`, `st.fdDownloadTemp` (for `WDwdataFtp` while the default `funDownload` is used) and `fdDwStorageTemp`, the second argument of `downloadFiles`, reject with `invalid <name>: must be a non-blank string` before any folder is created, emptied or written. Earlier such a value (for example `'  '` or a full-width space) was used as given only for `fdDwStorageTemp`, `fdDwStorage` and `fdResult` of `WDwdataFtp`, for `st.fdDownloadTemp` and for the second argument of `downloadFiles`. It meant a folder with a blank name under the working directory: it was created, and as `fdDwStorageTemp` (also of `downloadFiles`) it was emptied before the download, or mirrored (files not in the download deleted) as `fdDwStorage` in full mode. The other five folder options (`fdTagRemove`, `fdDwAttime`, `fdDwCurrent`, `fdTaskCpActualSrc`, `fdTaskCpSrc`) were already rejected by `w-dwdata-builder` with the same message, but only after other working folders had been created; they are now rejected before any folder is created. What to change: give a real folder path, or leave the key out (`undefined` or `null`) to use its default; `fdDwStorageTemp` of `downloadFiles` has no default. If you did use such a folder, rename it and give the new name. Names that merely contain spaces are still valid.
* Working folders that overlap are now rejected. `WDwdataFtp` rejects, when it is called, any two of its eight working folders (default folders included) that are the same or contain one another, with `invalid working folders: they must not be the same or contain one another`; a folder whose real location cannot be read (for example a dangling link or no permission) rejects with `invalid working folders: they must be paths whose real location can be read`. While the default `funDownload` is used, `st.fdDownloadTemp` (also its default) must not be `fdDwStorageTemp` or inside it (`invalid st.fdDownloadTemp: must be outside of fdDwStorageTemp`, now already at this point), and not any of the other seven working folders or inside one of them (`invalid st.fdDownloadTemp: must be outside of the working folders`); if its real location cannot be read it rejects with `invalid st.fdDownloadTemp: must be a path whose real location can be read`. `downloadFiles` called on its own judges `st.fdDownloadTemp` against `fdDwStorageTemp` by real location as well (the message is unchanged) and rejects with `invalid st.fdDownloadTemp: …` or `invalid fdDwStorageTemp: must be a path whose real location can be read` when a location cannot be read. All comparisons follow symbolic links, junctions, Windows 8.3 short names and the `\\?\` prefix; a folder that does not exist yet is judged by its nearest existing parent. Earlier such settings were accepted and one folder could be emptied or deleted while it held the data of another one, with the round reported as successful. What to change: give each working folder its own path that is neither inside nor around any other one, and put `st.fdDownloadTemp` outside all working folders (it may be a common parent of them).
* With `w-ftp` 1.0.113 (required now), the `result` of the `ftp.quit` record of `srLog.info` is the string `'ok'` for FTP, as it already was for SFTP. Earlier the FTP record held the reply object of the server (`{ code, text, … }`); code that read `result.code` or `result.text` has to be updated.
* With `w-ftp` 1.0.111 (required now), the error messages of server replies, connection and transfer failures changed from the text of the server or of the library (such as `425 …` or `550 …`) to the fixed messages of `w-ftp` with a code (see *Download behavior*). This changes `failed[].msg`, the message of `all N files failed to download`, the `msg` of `srLog` and `onTrace`, and the errors that `downloadFiles` rejects with; code that matched the old text has to be updated. The server reply is no longer part of these messages; for a rejection that comes from `w-ftp` it is in `errOrigin`, and for a file that failed to download it is not available any more.
* With `w-ftp` 1.0.111, `st.fdIni` must be a string or not given; `''`, `null` and not given mean the current folder (with SFTP, `null` used to fail). Another value, such as a number, now fails the round with `ftpLs: invalid fdRemote: must be a non-empty string`.
* The folders that are written, emptied or deleted (see *Download behavior*) are no longer replaced by a default when the given value is invalid: `WDwdataFtp` with an invalid folder option, or with an invalid `st.fdDownloadTemp` while the default `funDownload` is used, and `downloadFiles` with an invalid `st.fdDownloadTemp` or `fdDwStorageTemp` now reject with `invalid opt.<key>: must be a non-empty string` or `… must not contain a NUL character` (also `invalid st.fdDownloadTemp: …`, `invalid fdDwStorageTemp: …`) before anything is created, emptied or written. Earlier an empty string or a non-string folder option of `WDwdataFtp` silently fell back to its default folder under the working directory (such as `./_dwStorageTemp`, which is emptied in every round), an invalid `st.fdDownloadTemp` fell back to `./_wftpDownloadTemp`, a folder option with `NUL` was used as given (the file operations on it fail), and an invalid `fdDwStorageTemp` of `downloadFiles` rejected with a message of Node.js (which could contain the value) or `can not clean the folder fdDwStorageTemp`. Pass `undefined` or `null` (or leave the key out) to use a default. `WDwdataFtp` now also rejects an `opt` that is not a plain object (an array, a function, a class instance, an object made with `Object.create(defaults)`, a string) with `invalid opt: must be a readable object` instead of taking every default; `downloadFiles` still takes the defaults for such an `opt`.
* `opt.timeToleranceRemove` of `WDwdataFtp` must now be an integer from `0` to `Number.MAX_SAFE_INTEGER`, as a number or a decimal string; any other given value rejects with `invalid opt.timeToleranceRemove: must be a non-negative safe integer` (the value is not repeated) before any folder is created, instead of being read loosely or falling back to `0`. This covers for example `Infinity`, `'Infinity'`, numbers above `Number.MAX_SAFE_INTEGER`, hexadecimal or binary strings such as `'0x10'`, strings that are not exactly an integer (such as `'1.0000000000000001'`), negative numbers, fractions and non-numeric values. Earlier `Infinity` and larger numbers kept the trigger task record of a deletion practically for ever and `'0x10'` meant 16 ms, while a negative number or a non-numeric value turned the debounce off. For a debounce that practically never ends, use `Number.MAX_SAFE_INTEGER`; to turn it off, give `0` or leave the option out. Valid values (including those above the timer limit of about 24.8 days) behave as before.
* With `wsemi` 1.9.91 (required now), the options of `downloadFiles` and `WDwdataFtp` are read only from a plain object (prototype `Object.prototype` or `null`) and only from its own properties. An array, a function, a class instance or an object made with `Object.create(defaults)` given as `opt` now counts as no options for `downloadFiles`, so every option takes its default (earlier their properties, inherited ones included, were read), and is rejected by `WDwdataFtp` (see above): copy such options into a plain object, for example `{ ...defaults, ...own }`. A key whose getter throws still falls back to its default; with `opt.debug` set to `true` it is now also reported, with `reason` `unreadable`.
* On Windows, names containing `<`, `>`, `"`, `|`, `?`, `*` or a control character (U+0001–U+001F) are now invalid (see *Download behavior*). A file the server lists under such a name is not attempted and appears in `failed` with an empty `name` and `rpath` (earlier it was attempted, failed and was listed under its name). For an id with such a character, for example from your own `funDownload` or `funGetCurrent`, the default `funAdd`, `funModify` and `funRemove` fail the item with `invalid primary key: …` (earlier `funRemove` counted it as removed). The other files and the round are not affected.
* The error messages of the default functions and of the file-moving step are now fixed messages of this package (see *Download behavior*) instead of the messages of the `wsemi` functions such as `Error: operation failed (code EPERM)`; code that matched the old text has to be updated. The system error code is in `code` of the thrown error and in the `code` field of the `error` events and of the `srLog.error` records of the failed function and of `move-files-to-storage`; the `failed` entries no longer show it. A `downloadFiles` call that cannot empty the target folder now rejects with an error that has `code`.
* `wsemi` 1.9.86 (required now) treats a Windows junction whose target is written as a volume path (`\\?\Volume{…}\…`) and is not an item of the folder holding the junction as a link, no longer as a folder. The default `funAdd`, `funModify` and `funRemove` fail an item whose `fdResult/<id>` is such a link (earlier `funAdd` and `funModify` worked in the folder it points to, and `funRemove` counted the item as removed). If `fdDwStorageTemp`, `fdDwStorage` or `fdDwAttime` itself is such a link, every round is now cancelled: use a real folder. Also with this version, a file that is a hard link of another file is replaced when it is overwritten by a copy, so the other name keeps its content.
* A function of `srLog` that throws or returns a rejected promise (for example an `async` logger that failed) is now caught where this package calls it (`downloadFiles`, and the download and file-moving steps of `WDwdataFtp`): the work goes on and a fixed message (`srLog.info failed` or `srLog.error failed`, without the original error) is printed, in `WDwdataFtp` only when `useShowLog` is `true`. Earlier a throw could fail the round and a rejection was unhandled, which ends a Node.js process by default; do not use a throwing logger to stop a round. The calls made by `w-data-scheduler` are handled from its version 1.0.79; a rejection of the `move-data-to-current` warning that `w-dwdata-builder` 1.1.47 records itself is still unhandled.
* The default `funDownload`, `funAdd` and `funModify` no longer ignore a failed file operation (see *Download behavior*). Earlier a failure to clean `fdResult/<id>` was ignored, so old files stayed next to the new one while the item was reported as successful; now the item is listed in `failed`. Earlier a failure to clean `fdDwAttime` was ignored, so old hash files could be copied into `fdDwCurrent`; now the round is cancelled (`msgCancel`). A result folder `fdResult/<id>` that is a link (junction or symbolic link) used to be written through the link without being cleaned, and is now a failure of that item: replace the link with a real folder. A failure to empty `fdDwStorageTemp` after moving the files, which was not reported, now emits `srLog.error` (`move-files-to-storage`) instead of the `done` record.
* The default `funAdd` and `funModify` no longer empty `fdResult/<id>` before copying: the new file is written first and the other items are removed afterwards, so a failed write keeps the earlier result. A folder (or a link to a folder) at the place of the new file, `fdResult/<id>/<id>`, is now a failure of that item instead of being removed first: delete it. A result file that another program keeps open can make the item fail until it is closed.
* The default `funRemove` now fails an item whose `fdResult/<id>` exists but is not a real folder (a file, a symbolic link or a junction, also one whose target is gone, or any other kind of entry) or cannot be checked, without deleting it or following a link, until you remove the cause yourself; earlier such an item was reported as removed (nothing at that path still counts as removed).
* Ids (file names) are checked before they become local paths (see *Download behavior*). An item with an id that is not a single file name, for example `..` or a name containing a path separator, is now listed in `failed` by the default functions; earlier the default functions used such an id as a path.
* A name listed more than once in one listing is downloaded once: `failed`, the error message `all N files failed to download` and the events count each name once. Earlier, if a later attempt of the same name failed, the file downloaded by an earlier one was deleted while the promise still resolved.
* A file named `__proto__` is handled like any other file. Earlier, in full mode it was moved into `fdDwStorage` even when its processing failed (so it was never retried), and in incremental mode it was never processed and `funRemove` was called for it in every round.
* On Windows, when a file is renamed on the server only in letter case (see *Download behavior*): in incremental mode its id is now the existing local name (earlier the new name was reported as added in every round). If your own `funGetCurrent` does not read `fdDwStorage` and still holds the new name, the next round reports one removal and one addition. In full mode, such a file whose download fails now counts as unchanged (earlier it was reported as removed and added with the old content), and a failed `funAdd` or `funRemove` is now processed again (earlier a failed `funAdd` could be skipped for good when the content was unchanged, and a failed `funRemove` was dropped).
* Names reported by the server are checked (see *Download behavior*). Files with a rejected name are no longer downloaded: they appear in `failed` with an empty `name` and `rpath`, so code that reads `failed[].name` has to accept an empty string. This includes entries with an empty name, which used to be skipped silently, and on Windows every file of a group that differs only in letter case. If every file is rejected, the round fails. A caller that mirrors the result cannot tell which files these entries stand for, so it should not delete anything in a round that contains one. `onTrace` has a new event `reject` (`{ num }`), and `num` of the event `ls` does not count the rejected files.
* On Linux and macOS, names containing `\` are rejected as well. If `fdDwStorage` or `fdDwCurrent` already holds files with `\` in their names, remove them before upgrading.
* `downloadFiles` now resolves `{ files, failed }` instead of an array of files (no compatibility form is kept). A caller that mirrors the result (a file that is not in `files` is treated as deleted) has to handle `failed` itself, for example by reusing the previous version of the files in `failed`.
* The completeness of every file is verified by `w-ftp` (1.0.75 or later: the local size must equal the remote size), not by this package. An FTP server that does not support `SIZE` cannot be verified, so downloads from it are rejected and every file fails.
* As documented, only the files in the first level of `st.fdIni` are downloaded. Earlier `w-ftp` versions ignored this limit for SFTP and also put files of sub-folders into the temp folder; they are no longer downloaded.
* `st.fdDownloadTemp` is checked (see above), and the default time limit of one file (`100000` ms) now also applies to SFTP.
* With `w-dwdata-builder` 1.1.46 and `w-data-scheduler` 1.0.77 (or later), a file that `funAdd`, `funModify` or `funRemove` fails on no longer cancels the processing of the other files. The round does not emit `cancel-stage-main` and `cancel-stage-beforeEnd` for it; the failure is reported by its own `error` event, followed after the other files by a `warn` event `fail-items-stage-main`. `opt.funBeforeEnd` now receives the round result (see above), and `srLog.warn` is now called.
* `WDwdataFtp` now moves files into `fdDwStorage` according to the round result: a file whose function succeeded but whose task-state update failed is no longer moved (it is processed again in the next round), and a cancelled round moves nothing. Earlier a `no difference` round still synchronized `fdDwStorage`; this is visible only with a custom `funGetCurrent` whose data differs from `fdDwStorage`. Earlier a round cancelled because a custom `funGetCurrent` returned a non-array could also remove files whose deletion had not been processed.

## Documentation
To view documentation or get support, visit [docs](https://yuda-lyu.github.io/w-dwdata-ftp/global.html).
