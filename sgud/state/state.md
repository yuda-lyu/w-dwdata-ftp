# w-dwdata-ftp 狀態(現況)

> 只記現況,不寫過程(過程見 `sgud/exp/experience.md`)。規則見 `sgud/rule/rulebook.md`,處理要點見 `sgud/proc/process.md`。

## 功能現況

| 功能 | 規則 | 現況 | 測試 |
|---|---|---|---|
| `downloadFiles` 逐檔下載、重試、重連 | R-DL-01~03、R-DL-06 | 已做:各檔依 `retry`/`retryInterval` 重試,重試用盡列入 `failed`,不留殘檔 | `test/unit-downloadFail.test.mjs` |
| 整輪失敗(連線/ls/重連/全部失敗/清空失敗) | R-DL-04 | 已做;起手清空失敗由 `unit-fsError`、殘檔刪不掉由 `unit-fsState` 涵蓋 | 同上、`test/unit-fsError.test.mjs`、`test/unit-fsState.test.mjs` |
| 回傳 `{ files, failed }` | R-DL-05 | 已做(破壞性變更,無相容層);`files` 各項為 `{ name, path }`(晚於 1.1.93,README〈Breaking changes〉) | 同上、`test/unit-roundResult.test.mjs` |
| `st` 於呼叫當下取快照並檢測,先於清空、建夾與連線 | R-DL-14 | 已做(晚於 1.1.93,README〈Breaking changes〉;`fdIni` 給了而非字串即拒者晚於 1.1.94):`src/readSt.mjs`,`downloadFiles` 與 `WDwdataFtp` 預設流程共用;自給 `funDownload` 時不檢測 | `test/unit-stCheck.test.mjs` |
| 同一行程內不得同時以相同或互相包含之 `fdDwStorageTemp` 下載 | R-DL-15 | 已做(晚於 1.1.93,README〈Breaking changes〉):`src/holdTemp.mjs`;不同行程互不知情,由使用端各給一個資料夾 | `test/unit-tempInUse.test.mjs` |
| `st.fdDownloadTemp` 位置檢查 | R-DL-07 | 已做(含 w-ftp 預設暫存區);依實際位置判定(junction、8.3、`\\?\`),判不出即拒(晚於 1.1.86) | 同上、`test/unit-folderOverlap.test.mjs` |
| `WDwdataFtp` 八個工作資料夾互不重疊,`st.fdDownloadTemp` 亦不得在其內;建立任何資料夾前即拒 | R-WD-09 | 已做(晚於 1.1.86;固定訊息與同類下載建構套件逐字相同);`fdDwAttime`、`fdDwCurrent` 本身為連結者亦於建夾之前以固定訊息拒絕(R-WT-06,`src/chkFolderLink.mjs`,晚於 1.1.96) | `test/unit-folderOverlap.test.mjs` |
| `timeFile`、`timeRound` | R-DL-08 | 已做(預設 100000ms、0);重試與重新連線前之等待不越過整輪時限,到期即不再重試(晚於 1.1.93);時限自列舉(`ls`)回來當下起算,重新連線成功後亦先判到期(晚於 1.1.94) | 同上、`test/unit-timeRound.test.mjs` |
| opt 檢測與 `debug` 警告 | R-DL-09 | 已做;一律經 wsemi `getOptReader`(1.9.82 起公開;原 `src/_optReader.mjs` 已刪;`funLog` 第 2 引數之 `fn` 為整個 tag);`downloadFiles` 之整數類 4 鍵經 `rd.int`(2026-12-01,第 789 項,已發布 1.1.62);`WDwdataFtp` 之 `timeToleranceRemove` 為 K3 例外、給了而無效即拒(R-WT-04;2026-12-02,第 795 項,1.1.86 已含);opt 須為一般物件、只讀自有屬性、讀取拋錯於 `debug` 時警告 `unreadable`(wsemi 1.9.91 之行為,README〈Breaking changes〉);`WDwdataFtp` 拒非一般物件之 opt(因讀嚴格鍵,R-WT-01) | 同上、`test/unit-optReader.test.mjs`、`test/unit-writeTarget.test.mjs` |
| 寫入目標之路徑與刪除任務之防抖時長(`timeToleranceRemove`)給了而無效即拒(K3 例外)、全部檢測後才建夾、檢查之值即使用之值、相對路徑於呼叫當下定案 | R-WT-01~05 | 已做(1.1.86 已含;純空白亦拒者晚於 1.1.87):`WDwdataFtp` 8 個資料夾鍵(`rdFd`:`rd.strictPath`,拒空字串、純空白、含 NUL)、`st.fdDownloadTemp`(`src/readDownloadTemp.mjs`,內部模組;`WDwdataFtp` 僅於預設 `funDownload` 時)、`downloadFiles` 第 2 參數;於 Windows 皆另拒不能建立之名稱(8 鍵晚於 1.1.96,後兩者晚於 1.1.97,README〈Breaking changes〉);只讀之 `st.fdIni` 維持;分類表見帳本第 9 節;各路徑檢測後轉為絕對路徑,呼叫後改變工作目錄不影響進行中之輪(wsemi `fsGetAbsPath`,晚於 1.1.96,README〈Breaking changes〉) | `test/unit-writeTarget.test.mjs`、`test/unit-cwd.test.mjs`、`test/unit-paths.test.mjs` |
| `onTrace` 觀察回調 | R-DL-10 | 已做(`ls`、`attempt`、`done`、`fail`、`retry`、`reconnect`、`giveup`、`expired`) | 同上 |
| 外來文字遮罩 | R-DL-11、R-WD-05 | 已做;w-ftp 1.0.111 起真後端之伺服器回覆文字只在 reject 之 `errOrigin`,各輸出站點之遮罩以替身後端與替身 `fs` 驗(含 `move-files-to-storage`);`quit` 結果固定為 `'ok'`,不含伺服器回覆(w-ftp 1.0.113 起;晚於 1.1.80) | 同上、`test/lib/stubWftp.mjs` |
| `st.fdIni` 為空字串視為目前資料夾;子資料夾之列舉、重新連線驗證與下載 | R-DL-01 | 已做(2026-12-18,1.1.86 已含) | `test/unit-downloadFail.test.mjs` |
| `WDwdataFtp` 全量模式沿用失敗檔之前次版本 | R-WD-01 | 已做 | 同上 |
| `WDwdataFtp` 只搬入已處理成功者 | R-WD-02~04 | 已做(成功以本輪結果 `success` 判定,id 一律轉字串比對,有限數字之主鍵亦然〔晚於 1.1.93〕,任務狀態更新失敗之項不搬入、下輪重試;取消之輪不搬移;至少一次語意;單項失敗不中止本輪,其餘項照常處理並搬入) | 同上 |
| opt 轉交與自身檢測 | R-WD-05 | 已做;轉交之五鍵讀取拋錯者於 `debug` 時警告一次(晚於 1.1.93) | 同上、`test/unit-optForward.test.mjs` |
| Windows 以外之資料夾路徑含「連結/../x」者,清空、下載、列舉、處理皆在系統實際所到之資料夾 | R-SN-03、R-WT-05~07 | 已做(晚於 1.1.97,README〈Breaking changes〉):組路徑只有 `chkServerName.mjs` 之 `joinIn` 一種寫法;交 `w-ftp` 之兩個資料夾先經 `src/toRealUp.mjs` 換成實際位置 | `test/unit-upLink.test.mjs`、`test/unit-paths.test.mjs`、`test/unit-serverName.test.mjs` |
| 使用端 `funBeforeEnd` 收到本輪結果 `{ success, failed, msgCancel, compare }` | R-WD-06 | 已做(搬移後呼叫;取消之輪亦呼叫,與進行中之輪使用相同任務紀錄夾而取消者與 `fdDwCurrent` 更新失敗者除外);`funAfterStart`、`funBeforeEnd` 回傳之 thenable 一律等待(晚於 1.1.93) | 同上、`test/unit-roundResult.test.mjs` |
| wsemi 列舉函數第 2 參數(`{ levelLimit: 1 }`,僅第 1 層);子資料夾不成為下載成果或主鍵 | R-WS-01~03 | 已做:`src` 5 處各有層數語意測試;比對基準濾除子資料夾(晚於 1.1.93,README〈Breaking changes〉) | 同上(4 案)、`unit-serverNameDownload`、`unit-roundResult` |
| 伺服器回報之名稱用於本機路徑前檢查(不合者不下載、列入 `failed` 且不回顯;全量模式沿用同名前次檔案) | R-SN-01~05 | 已做(2026-11-29,排程第 718 項,已發布 1.1.50);判準依 w-ftp 1.0.82 之 `syncToLocal`,反斜線於各平台皆拒;要新建之名稱於各平台皆採 Windows 之規則(晚於 1.1.94,README〈Breaking changes〉);非 Windows 之期望值以 Linux 容器跑過(2026-12-31) | `test/unit-serverName.test.mjs`、`test/unit-serverNameDownload.test.mjs`(假伺服器 `virtual` 項目) |
| 一次列舉之重複名稱只下載一次 | R-DL-13 | 已做(2026-11-29,排程第 720 項,1.1.86 已含) | `test/unit-nameIdentity.test.mjs` |
| 名稱 `__proto__` 納入比對與搬移判定 | R-WD-03 | 已做(同上,1.1.86 已含) | 同上 |
| 跨輪僅改大小寫之本機同檔認定(增量沿用本機名、全量失敗情境) | R-WD-07、R-WD-08 | 已做(同上,1.1.86 已含);增量模式改用本機既有檔名之改名於占用類錯誤重試(晚於 1.1.87),目標名已是另一下載檔時(長名與其 8.3 短名並列)取代之;本輪清單內僅大小寫不同之兩個 id 只處理較前者,較後者每輪列 `failed`(由 `w-dwdata-builder` 判定,晚於 1.1.95);R-WD-08 之刪除未處理成功情形有限制(見規則) | 同上(Windows 專屬案於他平台 skip) |
| 預設函數與搬移階段檢查 `wsemi` 檔案函數之 `{ error }` | R-FSE-01~03 | 已做(2026-11-29,排程第 724 項,1.1.86 已含);晚於 1.1.90 者:寫 hash 檔改用 `fsWriteText` 並檢查,以 `fs` 直接操作之 3 處固定訊息帶系統錯誤碼(經 `chkFsResult`,只收 wsemi 所列之系統錯誤碼,晚於 1.1.96),事件與紀錄之 `code` 欄見 R-FSE-02;建構期 `fdDwStorageTemp`、`fdDwStorage`、`fdResult` 建不起來或不是資料夾者於呼叫當下拒絕,訊息同 `w-dwdata-builder`(R-FSE-03,晚於 1.1.97,README〈Breaking changes〉) | `test/unit-fsError.test.mjs`、`test/unit-prepFolder.test.mjs` |
| 讀不到檔案狀態(無權限、被占用等)不當成不存在 | R-FSE-06 | 已做(晚於 1.1.90,README〈Breaking changes〉):認定本機既有檔名、沿用、還原、補回(`WDwdataFtp` 5 處)與失敗檔殘檔之確認(`downloadFiles` 1 處)皆經 `src/readIsFile.mjs`;名稱或路徑超過檔案系統上限者視為不存在;索引檔名過長者只有該檔失敗(R-SN-06);預設 `funRemove` 之目標種類經同檔之 `readKind`;`fsIsFolder` 3 處刻意不改(讀不到時不動資料) | `test/unit-fsState.test.mjs` |
| 刪除與清空失敗(刪不掉或讀不到狀態)者即失敗 | R-FSE-06 | 已做:以 wsemi 刪除類函數之回傳為準並檢查(自寫之再確認已移除,晚於 1.1.96),`WDwdataFtp` 7 處、`downloadFiles` 2 處;不看回傳者 2 處(殘檔另行確認、失敗路徑之暫存檔),見帳本站點表 | `test/unit-fsState.test.mjs` |
| 預設 `funAdd`／`funModify` 先寫新結果、後移除舊項目 | R-FSE-04 | 已做(2026-11-29,1.1.86 已含) | `test/unit-resultWrite.test.mjs` |
| 預設 `funRemove` 只刪實體資料夾;結果位置存在而非實體資料夾者該項失敗,不存在視為已刪除 | R-FSE-05 | 已做(2026-11-29,1.1.86 已含);`fdResult` 於建構之後才不可用時刪除項視為已刪除(限制) | `test/unit-fsError.test.mjs`(8 案) |
| 主鍵值用於本機路徑前檢查 | R-PK-01 | 已做(2026-11-29,1.1.86 已含);尾端點空白與保留裝置名亦拒,新建者各平台同一規則(晚於 1.1.94);新增與變更項先由 `w-dwdata-builder` 以同一規則判定,不合者不呼叫 `funAdd`、`funModify`(自給者亦同)而列 `failed`,訊息為建構器者(晚於 1.1.95);刪除項不受此限,預設 `funRemove` 認定既有結果夾仍依執行平台之規則(`getFpItemPrev`);Windows 上`fdDwStorage` 內既有之此類檔於全量模式留在原處而不取消該輪(晚於 1.1.91,須 wsemi 1.9.128 以上);主鍵值不是非空字串或有限數字(如 `''`、`null`、`undefined`、`NaN`)者,於比對階段取消該輪,不列入 `failed`(w-data-scheduler 之行為) | `test/unit-itemKey.test.mjs` |
| 本套件呼叫 `srLog.info`／`error` 之拋錯與 reject 皆接住 | R-LOG-01 | 已做(2026-11-29,排程第 709、710 項下游配合,1.1.86 已含) | `test/unit-srLogFail.test.mjs` |
| `srLog` 之函數於呼叫當下各讀一次,讀取拋錯者視為未提供 | R-LOG-02 | 已做(晚於 1.1.93):`src/readSrLog.mjs`,先於建立任何資料夾;快照亦交 w-dwdata-builder | `test/unit-srLogRead.test.mjs` |
| 名稱、落點、資料夾與 `{ error }` 檢查改用 wsemi(`isFileName`、`isPathInside`、`fsIsFolder`、`chkFsResult`);固定訊息加 `code` | R-WS-04、R-SN-01～03、R-PK-01、R-FSE-01、R-FSE-02、R-FSE-05 | 已做(2026-11-29,排程第 725、728、731 項下游配合,1.1.86 已含);`< > " \| ? *` 與控制字元亦拒(各平台相同,晚於 1.1.94) | `unit-serverName`、`unit-itemKey`、`unit-fsError`、`unit-serverNameDownload` |

## 依賴與版本

- `w-ftp ^1.0.125`(1.0.113 起 FTP 之 `quit` 成功固定回 `'ok'`,同 SFTP;1.0.111 起錯誤訊息為固定詞彙加 `code`、`ls` 只收非空字串或未給;1.0.76 起其內部列舉已用 wsemi 新簽章);`wsemi ^1.9.138`(本庫用其 `isFileName`、`foldFileName`、`isPathInside`〔含 `real`〕、`fsRealPath`、`fsIsPathOverlap`、`fsGetEntryKind`〔含 `useSelfPath`、`tooLongAsNone`〕、`fsGetAbsPath`、`genTmpFilePath`、`pm2resolve`、`chkFsResult`、`chkPath`、`fsRenameFileSafe`、`fsWriteText`;資料夾判定排除掛載點型目錄連結;列舉函數第 2 參數改為 `opt`〔1.9.80〕;公開 `getOptReader`〔1.9.82〕;`rd.int` 與 opt 須為一般物件〔1.9.91〕;`rd.strictInt`;`rd.strictPath`〔含 `winName`〕);`w-dwdata-builder ^1.1.80`(單項失敗不中止本輪、`funBeforeEnd` 與 `end` 收本輪結果,1.1.78 起含 `compare`;`fdDwCurrent` 只收處理成功之項;1.1.79 起先判新增與變更項之主鍵值,並拒絕本身為連結之 `fdDwAttime`、`fdDwCurrent`)。
- 安裝之版本:`wsemi` 1.9.138、`w-ftp` 1.0.125、`w-dwdata-builder` 1.1.80、`w-data-scheduler` 1.0.110(2027-01-02 查 `node_modules`)。
- 套件 `version` 由發布流程決定;1.1.91 之變更:讀不到檔案狀態不當成不存在、刪除與清空後確認、寫 hash 檔失敗之固定訊息(README〈Breaking changes〉同一項)。

## 最近一次驗證(df2122,2027-01-02,「連結/../x」之端到端與建夾結果)

- 改動:非 Windows 上資料夾含 `..` 者照系統所到之處組路徑(R-SN-03)並於交 `w-ftp` 前換成實際位置(R-WT-07)、建構時檢查 `fdDwStorageTemp`／`fdDwStorage`／`fdResult` 之建立結果(R-FSE-03)、兩個寫入目標拒絕不能建立之名稱(R-WT-01);自寫之路徑定案、連結判定、種類判定與 Promise 包裝改用 wsemi。
- 全套 718 通過、5 略過、0 失敗;驗新行為之案對改前之 `src` 已確認轉紅。
- Linux 容器(Node 24)跑 `unit-upLink`、`unit-paths`、`unit-prepFolder`、`unit-serverName`:74 通過、0 失敗;改前 19 紅;三處改動各自改回皆 6 紅。其餘測試檔本次未於 Linux 重跑。
- 機械變異(改動行,177 項):首輪存活 14 項,補案後被殺 9 項、只在非 Windows 有差別而於 Linux 確認轉紅 3 項、等價 2 項。

## 前次驗證(dw2080,2027-01-01,資料夾路徑之檢查與定案)

- 改動:連結檢查依作業系統實際所到之處並先於建夾(R-WT-06)、不能建立之名稱於入口拒絕(R-WT-01)、相對路徑於呼叫當下定案(R-WT-05)、`timeToleranceRemove` 改用 `rd.strictInt`、僅大小寫不同之判定改用 `foldFileName`;移除 `genFixedErr`、`removeAndChk`。
- 全套 703 通過、5 略過、0 失敗;驗新行為之案對改前之 `src` 已確認轉紅(改前沒有該兩模組之 `unit-paths` 除外)。
- Linux 容器(Node 24)跑 `unit-paths`、`unit-cwd`、`unit-writeTarget`、`unit-folderOverlap`:165 通過、0 失敗(12 略過,只適用 Windows);改前 11 紅。
- 有效輸入之新舊對拍與機械變異之結果見經驗同日一節。

## 前次驗證(tq1984,2026-12-31,配合 w-dwdata-builder 1.1.79)

- 只改測試與文件,`src` 未改:不合之新增與變更項改為建構器之訊息;新增自給函數不收到此類項、僅大小寫不同之兩個 id、`fdDwAttime`／`fdDwCurrent` 本身為連結之案。全套 635 通過、5 略過、0 失敗。
- 只在非 Windows 執行之案:讀碼判定不受影響(對象為未變更或刪除項,建構器不判),未實跑。

## 前次驗證(fd1939,2026-12-31,外審發現之修正;wsemi 1.9.132、w-ftp 1.0.124)

- 改動:`st.fdIni` 檢測、重新連線後先判到期、時限自列舉回來起算、新建名稱各平台同一規則、連線設定之文件。
- 受影響 5 檔(`unit-stCheck`、`unit-timeRound`、`unit-serverName`、`unit-itemKey`、`unit-serverNameDownload`)於 Windows 175 通過、3 略過;對改前之 `src` 為 31 紅。改回舊寫法 5 項皆轉紅。
- Linux 容器(Node 24)跑同 5 檔:非 Windows 專屬之既有案 1 項期望值漏列增量模式併入之本機舊檔(`numSame` 應為 1),改前之 `src` 同樣為紅,已補正;補正後 0 失敗。
- 機械變異(四個原始檔之改動行):61 項,首輪存活 3 項;1 項補案後轉被殺,2 項(增量狀態檔之寫入)以既有之 `unit-fsError`、`unit-roundResult` 重跑後轉被殺,無未處置者。全套:631 通過、5 略過(平台條件)、0 失敗。

## 前次驗證(ft1755,2026-12-29,外審發現之修正;wsemi 1.9.129、w-dwdata-builder 1.1.78)

- 新檔 `unit-stCheck`(73 案)、`unit-srLogRead`(18)、`unit-tempInUse`(9)、`unit-timeRound`(11)、`unit-roundResult`(7)、`unit-optForward`(4);整個結果物件之既有斷言依情境補 `compare` 之實際數值。全套 585 通過、4 略過(無檔案符號連結權限、具名管道、非 Windows 專屬 2 案)、0 失敗。
- 新檔 122 案對改前之 `src`:72 紅 50 綠(綠者為對照、守護既有行為,或由變異證明會紅者)。逐項改回 22 項,皆至少一案轉紅。
- 有效輸入之新舊對拍:103 個情境(FTP、SFTP、全量、增量),結果、錯誤、事件、紀錄、警告與各資料夾內容 0 處不同(`files` 之 `isFolder`、`level` 除外);同一工具對植入之差異驗出 73 欄。
- 機械變異 278 項:首輪 220 被殺;其餘 58 項為補案或單跑後被殺 46、等價 12。
- README 兩段範例、`g.mjs` 與兩份 JSDoc 之範例皆對本機假伺服器實跑,成功與失敗各一次。非 Windows 未實跑。

## 前次驗證(2026-12-25,索引檔名過長者只有該檔失敗、結果夾種類一次取得;wsemi 1.9.127、Node 26.15.1)

- 新增 `unit-serverName` 1 案、`unit-fsState` 12 案、`unit-fsError` 改寫 3 案;發布前全套 446 通過、4 略過(無檔案符號連結權限、具名管道、非 Windows 專屬 2 案)、0 失敗。

## 前次驗證(2026-12-25,讀不到檔案狀態不當成不存在、刪除與清空後確認;wsemi 1.9.127、Node 26.15.1)

- 只跑受影響之測試檔(未跑全套,每次一檔):`unit-fsState` 81(連跑 3 次)、`unit-fsError` 46(連跑 2 次;另 2 略過:無檔案符號連結權限、具名管道)、`unit-nameIdentity` 22、`unit-resultWrite` 15、`unit-itemKey` 12(另 2 略過,非 Windows 專屬)、`unit-serverNameDownload` 18、`unit-optReader` 8、`unit-srLog` 15、`unit-srLogFail` 22、`unit-writeTarget` 39、`unit-folderOverlap` 55、`unit-downloadFail` 87,皆 0 失敗。
- 新增與改寫之測試對改前之 `src`:`unit-fsState` 37 紅 44 綠、`unit-fsError` 14 紅 32 綠(綠者為既有案與無系統錯誤碼之對照)。單點改回 24 項(名稱過長 1、刪除與清空之 8 處逐一改為直接呼叫、`removeAndChk` 6、固定訊息之錯誤碼 7、hash 檔 2)皆有行為案轉紅。
- 逐路徑逐次注入之掃描(全量、增量、僅改大小寫、名稱衝突等六情境;持續失敗者五情境),取狀態與緊接之 `stat` 皆失敗 478 處、自該次起持續失敗 681 處:全數於下一輪收斂至不注入時之結果,既有資料未誤刪。其中 12 處該輪無錯誤紀錄(`fsSyncFolder` 內部之刪除,見〈已知缺口〉)。非 Windows 未實跑(單一名稱之位元組上限以替身模擬)。

## 前次驗證(2026-12-24,純空白之資料夾路徑即拒、改名重試;wsemi 1.9.125)

- 只跑受影響之測試檔(未跑全套):`unit-writeTarget` 39、`unit-optReader` 8、`unit-nameIdentity` 22、`unit-itemKey` 12(另 2 略過,非 Windows 專屬)、`unit-folderOverlap` 55,皆 0 失敗。前三檔對改前之 `src` 為 49 通過、20 失敗(純空白 16 案、接線 2 案、改名 2 案)。單點改回:拿掉第 2 段改名之 `overwrite`,長名與其 8.3 短名並列之案轉紅;修剪資料夾路徑,「資料夾名稱含空白…不修剪」之案轉紅。非 Windows 未實跑。

## 前次驗證(2026-12-23,工作資料夾互不重疊;wsemi 1.9.123、Node 26.15.1)

- Windows `npm test`(`mocha --parallel`)319 通過、4 略過(同前)、0 失敗;以 `npm pack` 解開之目錄再跑一次相同;改前 `src` 之鏡像根全套 264 通過、4 略過、0 失敗(升 Node 無環境差異)。
- 新增 `test/unit-folderOverlap.test.mjs` 55 案:改前 `src` 50 紅 5 綠(綠者為照收與正常組合之守門),改後全綠,單檔連跑 20 次皆 55/0。
- mutcheck(改動行,74 項):70 殺、4 項等價;eslint 0;JSDoc 無 ERROR;非 Windows 未實跑。

## 最近一次驗證(2026-12-19,第 1355 項下游配合:w-ftp 1.0.113 之 `quit` 固定回 `'ok'`)

- Windows `npm test`(`mocha --parallel`)連跑 2 次皆 264 通過、4 略過(同前)、0 失敗;eslint(`src`、`test`)0。
- 改寫之 `quit` 案對 w-ftp 1.0.112 為紅(`result` 為含伺服器原文之回覆物件)、對 1.0.113 為綠。
- `src` 只移除 `ftp.quit` 紀錄之 `maskDiagCopy`(回傳固定值,不再是外來文字);非 Windows 未實跑。

## 最近一次驗證(2026-12-18,第 1356 項:配合 w-ftp 1.0.111 之固定錯誤訊息)

- Windows `npm test`(`mocha --parallel`)264 通過、4 略過(非 Windows 專屬 2、無檔案符號連結權限 1、具名管道 1)、0 失敗;升 w-ftp 後、改測試前為 254 通過、4 略過、2 失敗(斷言伺服器原文之 2 案)。
- 先紅後綠:`st.fdIni` 為 `''` 之 2 案、`quit` 回覆文字遮罩 1 案。
- 遮罩站點之指定變異 18 項全殺(各站點拿掉遮罩、只遮憑證、過度遮罩);對本輪改動行之自動單點變異 17 項全殺(首跑 3 項存活:`ls` 對象改為 `undefined`,補子資料夾案後全殺);eslint 0;非 Windows 未實跑。

## 最近一次驗證(2026-12-02,第 795 項最末輪:`timeToleranceRemove` 即拒;wsemi 1.9.93)

- Windows `npm test`(`mocha --parallel`)256 通過、4 略過(同前)、0 失敗;`unit-writeTarget` 之 `timeToleranceRemove` 無效值案改為「即拒」(20 值)並新增讀取拋錯 1 案,有效值案增為 9 值;`unit-optReader` 之 `timeToleranceRemove` 接線案改為 `rd.strict`＋`iseint`;`unit-downloadFail` 之 `debug` 警告案拿掉 `timeToleranceRemove`。`unit-writeTarget` 與 `unit-optReader` 連跑 20 次皆 38／0。
- 修前鏡像根(本輪改動前之工作樹 `src`)跑 `unit-writeTarget` 與 `unit-optReader`:3 紅(無效值即拒、讀取拋錯、接線)、35 綠(含有效與未給之回歸守門)。
- 對 `src` 植入 18 項單點變異:16 殺、2 項等價(拿掉 `rd.strict` 之判型,見下節;`timeToleranceRemove` 檢測後不以 `cint` 轉值:下游以 `isp0int`＋`cdbl` 自讀,對 200,013 個有效值所得 0 差異,工具自檢可分辨)。eslint 0;JSDoc 產製無錯;以公開入口於沙盒實跑 5 種無效值皆以固定訊息拒絕、沙盒無新增項目。

## 最近一次驗證(2026-12-02,第 795 項;wsemi 1.9.93)

- Windows `npm test`(`mocha --parallel`)255 通過、4 略過(同前)、0 失敗;新增 `test/unit-writeTarget.test.mjs` 29 案、`unit-optReader` 接線 3 案;`unit-downloadFail` 之 `st.fdDownloadTemp` 位置案移除含 NUL 之值(改由 R-WT-01 先拒,移至新檔)。新檔與 `unit-optReader` 連跑 20 次皆 37／0。
- 修前鏡像根(HEAD 之 `src`)跑新檔與 `unit-optReader`:新增與改動之 27 案紅(含單一擁有者接線案:新模組不存在)、9 綠(有效輸入與未給之回歸守門 4 案及既有接線 5 案);前一輪中斷之草稿:檢查之值即使用之值 1 案紅、單一擁有者接線案紅(斷言層)。
- 對 `src` 植入 15 項單點變異:14 殺、1 項等價(拿掉 `rd.strict` 之判型、全交 `chkPath`:原碼與變異碼對 100,086 案結果 0 差異,工具自檢可分辨)。`timeToleranceRemove` 新舊讀法對拍 52 項語料,10 項不同皆屬預期(其中 9 項無效值於最末輪改為即拒,R-WT-04),工具以 `min: 1` 之變異自檢可分辨。eslint 0;JSDoc 產製無錯(輸出導至暫存夾,`docs/` 未動);以公開入口於沙盒實跑 7 種無效輸入皆以固定訊息拒絕、沙盒無任何新增項目。非 Windows 未實跑(本輪無平台分支之改動)。

## 最近一次驗證(2026-12-01,第 789 項;wsemi 1.9.91)

- Windows `npm test` 同一指令(`mocha --parallel`)223 通過、4 略過(同前:非 Windows 專屬 2、無檔案符號連結權限 1、具名管道 1)、0 失敗;新增 2 案(`unit-optReader` 之 `rd.int` 接線、`unit-downloadFail` 之 opt 須為一般物件),改 1 案(`unit-optReader` 之 wsemi 版本檢查加 `rd.int`)。
- 修前鏡像根(HEAD 之 `src`＋wsemi 1.9.90)跑新與相關之 7 案:3 紅(上述新增與改動之 3 案)、4 綠(既有之 opt 案);舊版讀取器之探測:1.9.90 讀類別實例、函數、陣列、原型為其他物件之鍵且讀取拋錯不警告,1.9.91 皆不讀且警告 `unreadable`。
- `rd.int` 與舊寫法對拍 80,300 案(4 鍵 × 固定與隨機語料)回傳值與警告逐案相同,唯 `-0` 改為 `0`;對拍工具以兩種變異自檢可分辨。對 `src/downloadFiles.mjs` 植入 7 項單點變異全被殺;eslint 0;wsemi 1.9.90 → 1.9.91 之 src 差異於本套件與其依賴所用函數之封閉集內 8 檔有程式改動,逐檔核對無影響(寫入類函數拒收以分隔字元結尾之路徑、`fsDeleteFile` 之訊息改為 `must be a file path`、原子寫入之 Text 版與 `fallbackOverwrite` 移除:本套件之路徑皆由已檢查之名稱組成,不比對該訊息,不用原子寫入;`fsTaskCp` 之紀錄改由新原子寫入寫出,屬 w-data-scheduler)。

## 最近一次驗證(2026-11-29,判定改用 wsemi;wsemi 1.9.86)

- Windows `npm test` 221 通過、4 略過(非 Windows 專屬 2、無檔案符號連結權限 1、具名管道 1)、0 失敗;改動之 6 個測試檔連跑 10 次皆 98／0。
- 新增與改寫之 7 個測試檔對改前 `src`:舊依賴 35 紅 141 綠、新依賴 34 紅(差者為掛載點型 `funRemove` 案,升版本身即使其失敗)。
- 對 `src/` 植入 44 項單點變異:43 殺、1 項等價(`removeOthers` 實體資料夾分支改回 `lstat().isDirectory()`,Node 24 上對掛載點型連結之 `rmSync` 與 `rmdirSync` 結果相同)。eslint 0;`.jsdoc` 無 ERROR(輸出導至暫存夾,`docs/` 未動);非 Windows 僅以平台參數驗,未實跑。

## 最近一次驗證(2026-11-29,紀錄函數之失敗;w-data-scheduler 1.0.79、wsemi 1.9.85)

- Windows `npm test` 206 通過、4 略過(非 Windows 專屬 2、無檔案符號連結權限 1、具名管道 1)、0 失敗。
- `test/unit-srLogFail.test.mjs` 22 案對改前 `src` 14 紅 8 綠(綠者為對照案與 thenable 之整輪案),改後 22 綠;連跑 20 次皆 22／0;對 `src/` 植入 16 項單點變異全被殺;eslint 0;`.jsdoc` 無 ERROR(輸出導至暫存夾,`docs/` 未動);非 Windows 本輪未實跑。

## 最近一次驗證(2026-11-29,預設 `funRemove` 非實體資料夾、假 FTP 伺服器)

- Windows `npm test` 184 通過、4 略過(非 Windows 專屬 2、無檔案符號連結權限 1、具名管道 1)、0 失敗。
- Linux 容器(Node 24)受影響 9 檔 162 通過、13 略過、0 失敗;`unit-downloadFail` 之 FTP 遮罩 2 案改前 3 次皆失敗、改後 3 次皆通過;`funRemove` 案對改前 `src` 為 7 紅 1 綠,改後 8 綠。
- 單點變異於定稿 `src` 重跑:Windows 28 項全殺、23 項中 18 殺 5 等價、`funRemove` 7 項 6 殺 1 等價(Windows 無檔案、資料夾、連結以外之項目);Linux 上該 7 項全殺,5 項等價者中 1 項被非 Windows 案殺掉、4 項仍存活;eslint 0;`.jsdoc` 無 ERROR。

## 最近一次驗證(2026-11-29,主鍵值檢查與先寫後替換)

- Windows `npm test` 178 通過、2 略過(非 Windows 專屬案);新增與改寫之 4 檔連跑 20 次皆 52／0;對 `src/` 植入單點變異 51 項(前輪 28 項重跑全殺;本輪 23 項中 18 殺、5 項等價:本機列舉取得之名稱或落點層之不可達分支,以隨機名稱抽樣佐證);eslint 0;`.jsdoc` 無 ERROR。
- Linux 容器(Node 24)全套 165 通過、13 略過、2 失敗(`unit-downloadFail` 之 FTP 遮罩 2 案,已發布版本同樣失敗;成因為假 FTP 伺服器,已修正,見上一節)。

## 最近一次驗證(2026-11-29,第 724、720 項)

- `npm test` 154 案全綠(基準 126,新增 28);新增兩檔連跑 20 次皆 28／0;新增測試檔與改寫後之 `unit-serverName` 於修前 `src` 之鏡像根為 23 紅、14 綠(綠者為回歸守門與 `serverName` 既有案;3 紅為新增之改名、解析、刪除失敗路徑於舊碼不存在);對 `src/` 植入 28 項單點變異全被殺;eslint 0 錯誤;`.jsdoc` 無 ERROR(輸出導至暫存夾,`docs/` 未動);非 Windows 未實機跑。

## 最近一次驗證(2026-11-26)

- `npm test` 80 案全綠(既有 19 + 新增 61);發布包解開目錄(`npm pack`)再跑一次 80 案全綠;eslint 0 錯誤。
- 新增測試於修前碼(鏡像根、僅回傳形狀適配)為 53 紅、8 綠(綠者為回歸守門);全套連跑 5 次、新檔單獨連跑 20 次皆全綠;對 `src/` 三檔逐項植入 49 項單點變異,48 項被殺死、1 項存活(起手清空暫存夾失敗之 reject 路徑,無法以假伺服器觸發)。

- 2026-11-26(wsemi 1.9.80 遷移後):`npm test` 84 案全綠(新增 4 案);修前版(舊寫法)對 wsemi 1.9.80 為 7 綠、73 紅(`invalid opt: must be an object`);3 處 `src` 站點各以「省略」與 `{ levelLimit: 2 }` 兩種變異共 6 項,各使對應之層數語意案轉紅(1~2 案),對照組全綠;eslint 0 錯誤。

- 2026-11-27(wsemi 1.9.82,opt 讀取收斂改用 `getOptReader`):`npm test` 90 案全綠(新增 6 案:`test/unit-optReader.test.mjs` 4 案、`unit-downloadFail` 2 案);修前鏡像(自寫讀取器)對新測試為 5 紅;對 `src/` 植入 9 項接線單點變異全被殺;eslint 0 錯誤。

- 2026-11-28(w-dwdata-builder 1.1.46／w-data-scheduler 1.0.77 之下游配合):改檔前全套 87 綠、3 紅(「變更檔處理失敗」3 組合);改後 `npm test` 91 案全綠(新增 1 案);受影響之 12 案連跑 20 次皆 0 失敗;新案對改前 `src` 為紅;對 `funBeforeEnd` 包裝與「只搬入成功者」植入 7 項單點變異全被殺;eslint 0 錯誤;`.jsdoc` 無 ERROR。

- 2026-11-28(搬移改依本輪結果 `success` 判定、取消之輪不搬移):新增 10 案對改前 `src` 全紅、改後全綠;`npm test` 101 案全綠;受影響之 24 案連跑 20 次皆 0 失敗;植入 9 項單點變異(改回自記 id、`success` 與 `failed` 對調、忽略 `msgCancel`、取消不清暫存夾、漏 `modify`、漏 `remove`、不分成敗、取消判定移位、`failed` 之變更不另列未處理)全被殺(改前之測試檔對「改回自記 id」「忽略 `msgCancel`」「不清暫存夾」「`failed` 之變更」4 項存活);R-WS-01 比對基準列舉站點之 2 項變異仍被殺;eslint 0 錯誤;`.jsdoc` 無 ERROR。

## 已知缺口與待辦

- `w-ftp` 1.0.125 對下載目標與 `fdDownloadTemp` 先以字面消去 `..`:本套件於轉交前換成實際位置(R-WT-07);`w-ftp` 改正後可移除 `src/toRealUp.mjs`(回饋 `#61`)。

- 列舉類函數(`fsTreeFolder` 等)與 `fsSyncFolder` 內部之讀不到不在 R-FSE-06 之範圍(屬 wsemi);`fsSyncFolder` 移除已刪除之檔時若讀不到其狀態,該檔留在 `fdDwStorage` 而該輪無錯誤紀錄,下一輪再判為刪除並補做(預設 `funRemove` 對已不存在之結果夾視為已刪除;自給者會再被呼叫一次)。
- `fsSyncFolder` 失敗時,`move-files-to-storage` 之紀錄只在訊息內有系統錯誤碼,沒有 `code` 欄(R-FSE-02)。
- w-ftp(1.0.92)自身之 `opt.fdDownloadTemp` 給了而無效仍視為未給(用預設);本套件已於轉交前檢查並以檢測值覆蓋(R-WT-03),直接使用 w-ftp 者不受本套件保護(屬 w-ftp)。
- `timeToleranceRemove` 不延後 `funRemove`:來源短暫缺漏時結果仍於當輪被刪(w-data-scheduler 之行為,R-WT-04)。

- 使用端既有 lockfile 鎖在 `w-data-scheduler` 1.0.78 者,其排程器階段之紀錄呼叫仍不接住,須自行更新。
- 名稱檢查不涵蓋 macOS 之大小寫與 Unicode 正規化衝突、NTFS 8.3 短名。
- 資料夾選項 `fdDwStorageTemp`、`fdDwStorage` 本身為目錄連結(含一般 junction)者每輪取消(wsemi 清空類函數之判定;上層為連結可用;README〈Breaking changes〉只述掛載點型);`fdDwAttime`、`fdDwCurrent` 本身為連結者呼叫當下即拒絕;實際掛載磁碟區至資料夾之情形未實機驗。
- 本輪結果 `failed` 之各項只有訊息,系統錯誤碼須由 `error` 事件或 `srLog.error` 之 `code` 欄取得(R-FSE-02)。
- 全量模式僅改大小寫且刪除舊名未處理成功者,若於下一次成功輪前伺服器移除該檔或改回原名,新名之 `funRemove` 不會被呼叫(R-WD-08 限制)。
- `fdResult/<id>` 為連結資料夾、或 `<id>/<id>` 位置為資料夾者,預設 `funAdd`／`funModify` 該項每輪失敗(R-FSE-04;README〈Breaking changes〉)。
- 預設 `funAdd`／`funModify` 移除舊項目失敗而下輪前來源改回舊版者,結果夾停在新版(R-FSE-04 限制)。
- `fdResult/<id>` 存在而非實體資料夾(檔案、連結等)或無法確認者,預設 `funRemove` 該項每輪失敗,須自行排除(R-FSE-05;README〈Breaking changes〉)。
- `fdResult` 於建構之後才不可用(例如被換成檔案)而該輪只有刪除時,各刪除項視為已刪除(R-FSE-05 限制)。
- 以鏡像方式使用 `downloadFiles` 之使用端無法得知被拒者為哪些檔(`name` 為空字串),含此類條目之輪不應據清單刪除既有檔(README〈Breaking changes〉)。
- 非 Windows:升級前 `fdDwStorage`、`fdDwCurrent` 內若有含 `\` 之檔名須先移除(README〈Breaking changes〉);本套件不自動處理。

- 取消之輪不搬移:自給 `funGetCurrent` 而比對基準領先 `fdDwStorage` 者(取消原因 `'no difference'`),`fdDwStorage` 於下次有差異之輪才更新(R-WD-04)。
- 自給 `funDownload` 時沒有下載清單,下載檔案不會搬入 `fdDwStorage`(搬移階段記 `error` `no files`)。
- 以鏡像方式同步 `downloadFiles` 結果之使用端須自行處理 `failed`。
- 升級後第一輪:SFTP 全量模式下,`fdDwStorage` 內來自舊版 w-ftp(SFTP 忽略 `levelLimit`)之子資料夾內容會被鏡像同步移除(與 FTP 行為一致,且依 JSDoc 本就只處理第 1 層)。
- 起手 `fsCleanFolder(fdDwStorageTemp)` 失敗(例如目標為符號連結)現為整輪失敗;原為靜默續行並把前輪檔案當成果交出。
- 不同行程(或同一行程內之另一份套件)同時使用相同之 `fdDwStorageTemp` 者無從得知(R-DL-15 界限;README〈Download behavior〉)。
- `opt.srLog` 本身讀取拋錯者視為未給,`debug` 時不警告(同 w-dwdata-builder、w-data-scheduler;R-LOG-02)。
