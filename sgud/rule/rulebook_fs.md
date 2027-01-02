# 規則帳本:檔案操作之失敗回傳與列舉函數

本檔為 `rulebook.md` 之分冊(2026-12-30 起,只搬移),總說明與索引見該檔.內文之「本檔」「上節」「下表」等為拆分前之說法,所引之條號與節依索引找到所在之檔.

## 4. wsemi 列舉函數之用法(`fsTreeFolder`、`fsTreeFolderWithHash` 等)

> 需求出處:wsemi 1.9.80 起列舉函數之第 2 參數由 `levelLimit`(舊預設 1 層)改為 `opt = {}`,`opt.levelLimit` 為有效正整數才限層,**未給即窮舉全部層級**;給了而非物件(含舊寫法之數字)拋 `invalid opt: must be an object`;Gitea #220。
> 盤點指令(每處須為 `{ levelLimit: n }` 或表意窮舉之省略,不得為數字):`git grep -nE "\b(fsTreeFolder|fsTreeFolderWithHash|fsGetFilesInFolder|fsGetFilesWithHashInFolder|fsGetFoldersInFolder)(Core)?\s*\(" -- . ':!dist' ':!docs'`

| 條號 | 規則 | 判準 / 對應測試(`test/unit-downloadFail.test.mjs`) | 狀態 |
|---|---|---|---|
| R-WS-01 | 本套件 `src` 之 5 處列舉皆僅限第 1 層,寫為 `{ levelLimit: 1 }`,**不得省略第 2 參數**(省略即窮舉)、**不得傳數字**:`src/downloadFiles.mjs`(結束時收 `fdDwStorageTemp` 之檔案)、`src/WDwdataFtp.mjs`(名稱被拒者自 `fdDwStorage` 找同名之前次檔案;失敗檔沿用前次檔案後取 `fdDwStorageTemp` 之檔案;`mirrorToStorage` 找 `fdDwStorage` 多出之項目;`treeFolderAndGetFilesHash` 取比對基準之 hash,同時給 `type`、`forFile`、`forFolder` 於同一物件)。**只有檔案能成為下載成果或主鍵**:列舉含子資料夾(`forFolder: false` 只是不算其 hash,仍列為 hash 空字串之一筆),故各處皆以 `isFolder` 濾除;`mirrorToStorage` 不濾,第 1 層多出之子資料夾照鏡像移除 | 盤點指令見本節表上方;測試各一案(名稱被拒者與 `mirrorToStorage` 之站點在 `test/unit-serverNameDownload.test.mjs`,僅 Windows 執行;其餘在 `test/unit-downloadFail.test.mjs`),於列舉前一刻(事件同步)或比對前於資料夾內建立子資料夾與第 2 層檔案 `ghost.txt`:「downloadFiles(SFTP): 結束時只收fdDwStorageTemp第1層之檔案」「WDwdataFtp(SFTP, 全量模式): 失敗檔沿用前次檔案後, 僅以fdDwStorageTemp第1層之檔案計算hash」「WDwdataFtp(SFTP, 全量/增量模式): 比對基準…只含第1層之項目」(與僅有空子資料夾之對照組比對結果相同);子資料夾不列入比對、不呼叫 `funRemove` 見 `test/unit-roundResult.test.mjs`「不列入比對…」(兩模式)與 `test/unit-serverNameDownload.test.mjs` 有子資料夾之各案;各站點改為省略或 `levelLimit: 2` 之變異皆使對應案轉紅 | 已做 |
| R-WS-02 | 測試內之列舉(`digestFolder`、`digestResult`、`partsLeft`、`fdDwStorageTemp` 之全層級列舉等)同用 `{ levelLimit: n }`;全層級列舉以 `{ levelLimit: 5 }` 表達(夾具深度不超過 2 層) | 同上盤點指令 | 已做 |
| R-WS-03 | 依賴 `wsemi` ≥ 1.9.80、`w-ftp` ≥ 1.0.111(1.0.76 起其內部列舉已改用新簽章;1.0.111 起錯誤訊息為固定詞彙加 `code`、`ls` 只收非空字串或未給) | `package.json` 之版本範圍 | 已做 |
| R-WS-04 | 本套件之同類判定一律用 wsemi(≥ 1.9.86)之函數,不自寫:單一名稱 `isFileName`、嚴格位於資料夾內 `isPathInside`、實體資料夾 `fsIsFolder`、項目之有無與種類 `fsGetEntryKind`(只經 `src/readIsFile.mjs`,R-FSE-06)、刪除與清空 `fsDeleteFile`、`fsDeleteFolder`、`fsCleanFolder`(R-FSE-06)、`{ error }` 檢查 `chkFsResult`。例外(須在原處註明理由):`isLocalName` 非 Windows 分支(須容許反斜線)、`isStrictInside` 之 NUL 代換(`isPathInside` 對含 NUL 回 false;呼叫端於此之前已拒含 NUL 之名稱與資料夾,代換為防禦性保留)、`removeOthers` 以 `lstat` 區分掛載點型目錄連結以決定移除方式。依**實際位置**之重疊與包含判定用 `fsIsPathOverlap`、`isPathInside(…, { real: true })`,只在 `src/chkFolderPlace.mjs`(R-DL-07、R-WD-09) | `test/unit-serverName.test.mjs`、`unit-itemKey`、`unit-fsError`、`unit-folderOverlap`;盤點:`git grep -nE "isDirectory\(\)\|startsWith\(\`\.\." -- src` 僅 `removeOthers` 之分類一處 | 已做 |

## 6. 檔案操作之失敗回傳(`wsemi` 檔案函數)

> `wsemi` 之檔案函數(`fsCreateFolder`、`fsCleanFolder`、`fsCopyFile`、`fsDeleteFile`、`fsDeleteFolder` 等)失敗時回傳 `{ error }` 而不拋錯;`fsSyncFolder`、`fsTree*`、`fsGetFileBasicHash` 以拋錯／reject 回報。
> 盤點指令(`src` 內此類呼叫,除以事後狀態驗證者外,回傳值每處須被檢查):`git grep --untracked -nE "[^.](fs(Clean|Copy|Create|Delete)(File|Folder)|fsWriteText)\(" -- src`(刪除與清空之逐處見 R-FSE-06 站點表);自寫拋錯檢查應為 0 處:`git grep -nE "throw new Error\([a-zA-Z]+\.error\)" -- src`。改名另查 `git grep -nE "fsRenameFileSafe\(" -- src`,應為 `WDwdataFtp.mjs` 2 處(呼叫;皆包 `chkFsResult`)。

| 條號 | 規則 | 判準 / 對應測試 | 狀態 |
|---|---|---|---|
| R-FSE-01 | 本套件提供給建構器之預設函數與搬移階段,呼叫回傳 `{ error }` 之 `wsemi` 函數**一律檢查,有 `error` 即拋出**(寫法 `chkFsResult(r, 固定訊息)`,不自寫檢查)。訊息(各呼叫點):沿用前次檔案(下載失敗與名稱被拒)`can not keep the previous file in fdDwStorageTemp`;清空 `can not clean the folder fdDwAttime`／`…fdDwStorageTemp`(含 `downloadFiles` 起手清空、取消之輪與搬移後);寫 hash 檔(wsemi `fsWriteText`)`can not write a hash file to fdDwAttime`;`can not delete the result folder`;`can not create the result folder`;`can not copy the downloaded file to the result folder`;`can not copy a downloaded file to fdDwStorage`;`can not remove an item in fdDwStorage`(`mirrorToStorage`);改用本機既有檔名(R-WD-07 之兩段改名)`can not rename the downloaded file to the local name`;還原(複製前次檔案、移除未處理新增檔、移除占位新檔、補回刪除檔)`can not restore a file in fdDwStorageTemp`。逐項函數(`funAdd`、`funModify`、`funRemove`)失敗 → 該項列 `failed`、不進 `fdDwCurrent`／不搬入 `fdDwStorage`、下輪重試;`funDownload` 失敗(含清空 `fdDwAttime`、寫 hash 檔失敗)→ 取消本輪;結束前清空 `fdDwStorageTemp` 失敗(搬移後或取消之輪)→ 僅 `srLog.error`(`move-files-to-storage`),取消之輪仍記未搬移。刪除與清空亦以 `chkFsResult` 檢查回傳(R-FSE-06)。建構期之建夾另見 R-FSE-03。新增此類呼叫亦同。例外:`downloadFiles` 之失敗時清空(僅紀錄)、`removeResidue`(以刪除後檔案是否仍在判定,讀不到狀態視為仍在,R-FSE-06)、`writeResult` 失敗路徑清暫存檔(不取代原錯誤) | `test/unit-fsError.test.mjs`(各呼叫點一案以上,含「downloadFiles起手清空」「沿用…前次檔案」「刪除結果夾」「搬移新下載檔」「還原…」);「…寫入hash檔失敗…」;`unit-resultWrite`(複製至結果夾)、`unit-nameIdentity`(移除占位新檔);各呼叫點拿掉檢查皆使對應案轉紅 | 已做 |
| R-FSE-02 | 拋出之錯誤訊息為本套件固定訊息,**不含路徑、主鍵值與原生錯誤文字**;系統錯誤碼設於 `code`(沒有者不設):經 wsemi 函數者由 `chkFsResult`,本套件以 `fs` 直接呼叫者(解析本機檔名、改名取代、列舉與移除其他項目,共 3 處)須包 `try` 並以 `chkFsResult({ error: err }, 固定訊息)` 拋出(`code` 只收 wsemi 所列之系統錯誤碼,其他文字不抄錄)。錯誤帶字串 `code` 時,`error` 事件與 `srLog.error` 之紀錄(排程器之 `proc-*` 與本套件之 `move-files-to-storage`)另有 `code` 欄(鏡像同步 `fsSyncFolder` 之失敗以字串 reject,碼在訊息內而無此欄);本輪結果 `failed` 之各項只有訊息;`downloadFiles` 自身之紀錄(`ftp.*`、`core` 等)只有訊息,錯誤碼在 reject 之錯誤。`src` 不直接以 `fs` 寫檔 | 同檔:事件訊息逐字比對、`[msg, code]` 比對、「沒有系統錯誤碼時紀錄不含code欄」;五處固定訊息與 hash 檔各以 `EPERM`、`EBUSY`、無碼三種比對事件與紀錄之 `code` 欄、`failed` 只有訊息、下輪成功;「接線: src不得直接以fs寫檔…」;`unit-nameIdentity` 之改名、解析失敗兩案;`unit-resultWrite` 之改名失敗案 | 已做 |
| R-FSE-03 | 建構期之建夾**須檢查建立結果**(晚於 1.1.97;主控裁定 2027-01-01):本套件只建 `fdDwStorageTemp`、`fdDwStorage`、`fdResult`(已為資料夾或指向資料夾之連結者〔`fsIsFolder(fd, { followLink: true })`〕不動,其餘以 `fsCreateFolder` 建立),建不起來或該位置不是資料夾者,`WDwdataFtp` 於呼叫當下以 `invalid <鍵名>: can not be created or used as a folder` 拒絕,系統錯誤碼設於 `code`,不帶 wsemi 之說明字串與路徑,不連線。其餘 4 個資料夾(`fdDwAttime`、`fdDwCurrent`、`fdTaskCpActualSrc`、`fdTaskCpSrc`)由 `w-dwdata-builder` 建立並以同一格式拒絕,本套件不重複檢查。次序在全部檢測(R-WT-02)之後、`w-dwdata-builder` 之前;失敗前已建立之夾保留。建構之後才失效者,於該輪由已檢查之清空、列舉、讀取失敗現形 | `test/unit-prepFolder.test.mjs`(3 鍵 × 位置被檔案占用、上層為檔案、建立遭拒;其餘 4 鍵為對照;3 鍵為連結者照收);拿掉檢查或改為不收連結皆轉紅 | 已做 |
| R-FSE-04 | 預設 `funAdd`、`funModify` **先寫新結果、後移除舊項目**(`writeResult`):來源複製為結果夾內之暫存檔(檔名不取自主鍵值)→ 改名取代 `<id>`(占用類 `EPERM`／`EBUSY`／`EACCES` 重試 3 次、間隔 50／100／150ms;唯讀之既有檔先設可寫;不退回直接覆寫)→ 成功後才移除夾內其他項目(`removeOthers`:只有 wsemi `fsIsFolder` 認定之實體資料夾遞迴移除,掛載點型目錄連結以 `rmdirSync` 只移除該項目本身,其他連結只移除本身;與新結果同一檔者——以 `dev`、`ino` 認定,無 `ino` 者以不分大小寫之名稱——不移除)。寫入(含中途)失敗:既有結果不變、不留暫存檔、該項失敗。移除舊項目失敗:新結果已在,該項仍失敗,下輪比對仍有差異時重做(**限制**:下輪前來源改回舊版者比對為無差異,結果夾停在新版)。結果夾為連結者、`<id>/<id>` 位置為資料夾者,該項失敗 | `test/unit-resultWrite.test.mjs`、`test/unit-fsError.test.mjs` 前四案 | 已做 |
| R-FSE-05 | 預設 `funRemove` 只刪除實體資料夾 `fdResult/<id>`;該位置沒有任何項目(含名稱超過檔案系統上限而不可能存在者)視為已刪除;存在而非實體資料夾者(檔案、符號連結、目錄連結,含目標已不存在者與掛載點型,及具名管道等其他項目)或無法確認者,該項列 `failed`(固定訊息 `invalid fd: must be a folder or not exist`、`can not check the result folder`),不刪除亦不跟隨連結。以 `readKind`(R-FSE-06)一次取得種類(`isResultFolder`;`wsemi` `fsExists`、`fsIsFolder` 不區分「無法確認」,不用;讀不到狀態者為 `can not check the result folder` 並帶 `code`),是否實體資料夾以種類為 `folder` 正面認定,不以「非檔案、非連結」排除法或跟隨連結之判定代替(目標已不存在之連結不得視為不存在)。限制:`fdResult` 於建構之後才不可用(例如被換成檔案;建構當下不可用者依 R-FSE-03 拒絕)時,各刪除項看到的是不存在而視為已刪除 | `test/unit-fsError.test.mjs` 之「預設funRemove: …」各案(檔案、目錄連結(含目標不存在)、掛載點型目錄連結(夾具 `test/lib/mountLink.mjs`,僅 Windows)、檔案符號連結(無權限之環境略過)、具名管道(Windows 略過)、不存在、`ENOTDIR`、無法確認);寫入端之掛載點型案「預設funModify: 結果夾…」兩案 | 已做 |
| R-FSE-06 | **讀不到狀態不得當成不存在**:以「有無檔案」決定刪除、覆寫、改名、改用他名或沿用前次檔案者,一律經 `src/readIsFile.mjs`(單一擁有者:`readKind` 取種類、`readIsFile` 判是否為檔案;wsemi `fsGetEntryKind` 配 `chkFsResult`),**不得**用 wsemi `fsIsFile`(取狀態之任何錯誤皆回 `false`)。一般檔案本身回 `true`;不存在(`ENOENT`、`ENOTDIR`)與其他種類(資料夾、連結等)回 `false`;名稱或路徑超過檔案系統上限(`ENAMETOOLONG`)亦為不存在(`fsGetEntryKind` 之 `tooLongAsNone`)——這樣的檔不可能存在於本機,重試亦不會改變,而名稱來自伺服器清單,當成讀不到會使其餘檔案每輪皆不處理;其餘錯誤拋固定訊息 `can not read the state of a file`(不含路徑,系統錯誤碼在 `code`)。拋出後:下載階段(認定本機檔名、沿用前次檔案)取消本輪;搬移階段(還原、補回)記 `move-files-to-storage` 之 `error`(帶 `code`),**不得**執行其後之鏡像同步;失敗檔之殘檔視為仍在,照既有次數與間隔重試,用盡即整輪失敗。皆不動既有資料、不另加重試,恢復可讀後由下一輪自行補做。名稱本身可存而索引檔名過長者見 R-SN-06。**刪除與清空以 wsemi 之回傳為準**:其刪除類函數(1.9.128 起)於讀不到標的狀態時回報失敗而不當成不存在,故直接呼叫 `fsDeleteFile`、`fsDeleteFolder`、`fsCleanFolder` 並以 `chkFsResult` 檢查,以該站點既有之固定訊息拋出或記錄(帶 `code`),不重試,**不另自寫確認**:以替身逐次注入狀態失敗時,原函數沒有誤報成功者,而自寫之確認會把已刪除者報成失敗。須改回自寫確認者,先以實測證明原函數誤報成功。`fsIsFolder` 於讀不到時不動資料者照用,理由見下表;新增站點須先列入下表 | `test/unit-fsState.test.mjs`:各站點以替身令指定路徑之指定某次取狀態拋 `EPERM`、`EBUSY`,斷言既有檔不變、固定訊息失敗、恢復後下一輪結果正確;對照為真的不存在(`ENOENT`、`ENOTDIR`、實際刪除)與位置為資料夾;名稱過長以真檔案系統與替身(單一名稱之位元組上限)各一組(全量、增量);刪除與清空之各站點以替身令該次取狀態失敗(一次、持續兩種);「readIsFile: …」「接線: …」(站點數、刪除類之回傳皆受檢查、`src` 不得出現 `fsIsFile`);各站點改回 `fsIsFile` 或拿掉回傳之檢查,皆使對應之行為案轉紅 | 已做 |

**R-FSE-06 站點表**(以取狀態之真假決定後續動作者全部列出;盤點:`git grep --untracked -nE "\b(fsIsFile|fsIsFolder|readIsFile|readKind|fsGetEntryKind)\(" -- src`,應為 `WDwdataFtp.mjs` 9 處、`downloadFiles.mjs` 1 處、`readIsFile.mjs` 2 處、`chkFolderLink.mjs` 1 處):

| 站點 | 判定何物 | 讀不到時 | 處置 |
|---|---|---|---|
| `src/WDwdataFtp.mjs:414` `getNameLocal` | `fdDwStorage` 內有無此檔(決定改用本機既有檔名) | 拋錯:下載階段取消本輪,搬移階段不同步 | 已改 `readIsFile` |
| `src/WDwdataFtp.mjs:520` 沿用前次檔案 | 下載失敗之檔有無前次檔案 | 拋錯,取消本輪 | 已改 `readIsFile` |
| `src/WDwdataFtp.mjs:870` 還原未處理成功之新增、變更 | 有無前次檔案(無則自暫存夾移除) | 拋錯,不同步 | 已改 `readIsFile` |
| `src/WDwdataFtp.mjs:884` 補回未處理成功之刪除 | 有無前次檔案 | 拋錯,不同步 | 已改 `readIsFile` |
| `src/WDwdataFtp.mjs:886` 補回前移除占位之新檔 | 暫存夾內有無同一本機檔 | 拋錯,不同步 | 已改 `readIsFile` |
| `src/downloadFiles.mjs:287` `isResidueLeft`(`removeResidue` 於刪除前後各用一次) | 失敗檔之殘檔是否仍在 | 視為仍在,重試;用盡即整輪失敗 | 已改 `readIsFile` |
| `src/chkFolderLink.mjs:9` | `fdDwAttime`、`fdDwCurrent` 本身之種類 | 拋錯(帶 `code`),呼叫當下拒絕,不建立任何夾(R-WT-06) | `fsGetEntryKind` 配 `chkFsResult` |
| `src/WDwdataFtp.mjs:321` 建構期建夾 | 工作資料夾是否已在 | 只多呼叫一次 `fsCreateFolder`(對既有資料夾無作用,回傳須檢查,R-FSE-03) | 刻意不改(`fsIsFolder`) |
| `src/WDwdataFtp.mjs:631` `isResultFolder` | 預設 `funRemove` 之刪除目標之種類 | 拋錯(帶 `code`),該項失敗,不刪除(R-FSE-05) | `readKind` |
| `src/WDwdataFtp.mjs:704` `removeOthers` | 結果夾內其他項目是否遞迴移除 | 只以 `rmdirSync` 移除該項目本身:非空即拋,該項失敗;空夾本即應移除 | 刻意不改(`fsIsFolder`) |
| `src/WDwdataFtp.mjs:730` `writeResult` | 結果夾是否已在 | 只多呼叫一次 `fsCreateFolder`;建立失敗者該項失敗,既有結果不變 | 刻意不改(`fsIsFolder`) |

**刪除與清空之站點表**(`fsDelete*`、`fsClean*` 之每一處;盤點:`git grep --untracked -nE "[^.](fsDelete(File|Folder)|fsCleanFolder)\(" -- src`,應為 `WDwdataFtp.mjs` 8 列、`downloadFiles.mjs` 3 列;「檢查」指以 `chkFsResult` 檢查回傳):

| 站點 | 刪除或清空何物 | 回報失敗(刪不掉或讀不到狀態)時 | 處置 |
|---|---|---|---|
| `src/downloadFiles.mjs:210` 起手清空 | `fdDwStorageTemp` 內前輪檔案 | 整輪失敗,不下載 | 檢查 |
| `src/downloadFiles.mjs:560` `cleanTemp` | 整輪失敗後之 `fdDwStorageTemp` | 僅記 `srLog.error`,不取代原錯誤;下輪起手再清空 | 讀 `error` 而記錄 |
| `src/WDwdataFtp.mjs:583` | `fdDwAttime` 內前輪 hash 檔 | 取消本輪 | 檢查 |
| `src/WDwdataFtp.mjs:650` 預設 `funRemove` | 結果夾 `fdResult/<id>` | 該項失敗,下輪重試 | 檢查 |
| `src/WDwdataFtp.mjs:794` 取消之輪 | `fdDwStorageTemp` | 記 `move-files-to-storage` 之 `error`,不搬移 | 檢查 |
| `src/WDwdataFtp.mjs:485` `mirrorToStorage` | `fdDwStorage` 內本輪清單沒有之項目(只在有須留在原處之檔時使用,否則由 `fsSyncFolder` 處理) | 拋錯,其後之檔不寫入,下輪再處理 | 檢查 |
| `src/WDwdataFtp.mjs:874` 還原未處理成功之新增 | `fdDwStorageTemp` 內該新檔 | 拋錯,不同步 | 檢查 |
| `src/WDwdataFtp.mjs:887` 補回前移除占位之新檔 | `fdDwStorageTemp` 內同一本機檔 | 拋錯,不同步 | 檢查 |
| `src/WDwdataFtp.mjs:899` 搬移後 | `fdDwStorageTemp` | 記 `move-files-to-storage` 之 `error`;下輪起手再清空 | 檢查 |
| `src/downloadFiles.mjs:300` `removeResidue` | 失敗檔之殘檔 | 不看回傳:前後各以 `readIsFile` 判定是否仍在,仍在或讀不到者重試,用盡即整輪失敗 | 刻意不改(直接 `fsDeleteFile`) |
| `src/WDwdataFtp.mjs:741` `writeResult` 失敗路徑 | 結果夾內本輪之暫存檔 | 不取代原錯誤,該項已失敗;下輪寫入成功時一併移除 | 刻意不改(直接 `fsDeleteFile`) |

本套件另以 `fs` 直接移除者為 `removeOthers`(`rmSync`、`rmdirSync`、`unlinkSync`):失敗即拋錯,不經 wsemi 之存在判定,不屬上表。
