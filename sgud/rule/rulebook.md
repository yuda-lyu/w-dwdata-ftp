# w-dwdata-ftp 規則帳本(藍圖)

> 本檔為程式碼須長成什麼樣之規則,附判準與對應測試;**現況**(各條做到哪裡)見 `sgud/state/state.md`.
> 套件定位:`downloadFiles`(由 FTP/SFTP 逐檔下載第 1 層檔案至本機暫存資料夾,回傳完整檔案與失敗檔案)與 `WDwdataFtp`(基於檔案之下載 FTP 數據與任務建構器,於下載、比對、處理、搬入儲存區各階段維持「不丟失、不交出不完整」)。
> 需求出處:使用端提出之 Gitea #216(下載中途失敗仍交出殘檔;主階段處理失敗時未處理之檔仍被搬入儲存區)。

## 1. downloadFiles(`src/downloadFiles.mjs`)

| 條號 | 規則 | 判準 / 對應測試(`test/unit-downloadFail.test.mjs`) | 狀態 |
|---|---|---|---|
| R-DL-01 | 逐檔下載(`ftp.ls` 後只取第 1 層之檔案,逐檔呼叫 `ftp.download(rpath, fpLocal, cb)` 三參數);不用 w-ftp 之 `syncToLocal`(其遇第一個失敗即停) | 「僅下載 fdIni 第 1 層之檔案」 | 已做 |
| R-DL-02 | 某檔失敗(含中途斷線、逾時、w-ftp 因大小不符而 reject)→ 紀錄、quit 舊連線、確認該檔目標不存在、等 `retryInterval`、重新連線(`conn` 後以 `ls` 驗證可用,因 FTP 之 `conn` 不實際連線)、重試該檔,至多 `retry` 次(預設 2、間隔 2000ms) | 「一直失敗」「重連重試成功」「retry 為 0/字串/非預期」「每次重試前至少等待」「FTP 資料連線中途關閉」 | 已做 |
| R-DL-03 | 重試用盡之檔**不視為整輪失敗**:不入 `files`、不留殘檔,列入 `failed`(`{ name, rpath, attempts, msg }`),其餘檔案照常下載;名稱被拒之檔亦列入 `failed`(`name`、`rpath` 為空字串,R-SN-04) | 「一直失敗」「確認目標不存在殘檔」 | 已做 |
| R-DL-04 | 下列為整輪失敗:reject 並清空 `fdDwStorageTemp`——初次連線失敗(不重試)、`ls` 失敗、重新連線失敗(1+`retry` 次皆失敗)、有檔案須下載而**全部**失敗(含名稱皆被拒;不交出空清單;錯誤物件另帶 `failed`,訊息取 `failed` 首筆,下載失敗者排於名稱被拒者之前)、失敗後殘檔刪不掉、起手清空 `fdDwStorageTemp` 失敗(前輪檔案仍在,不得當成本輪成果交出;以 wsemi `chkFsResult` 拋固定訊息,系統錯誤碼在 `code`);整輪逾時而無任何完整檔亦同全部失敗 | 「ls 失敗」「全部失敗」「無法重新連線」「連線建立失敗」「timeRound 無任何完整檔」;起手清空失敗見 `test/unit-fsError.test.mjs`「downloadFiles起手清空…」 | 已做;「殘檔刪不掉」之 reject 路徑未涵蓋(無法以假伺服器觸發) |
| R-DL-05 | 回傳為物件 `{ files, failed }`(**破壞性變更,不留舊形相容層**,原則 14);`files` 為完整下載之檔案資訊陣列(取自磁碟),`failed` 全部成功時為 `[]`;伺服器無任何檔案時 resolve `{ files: [], failed: [] }` | 「一直失敗」(鍵集合、非陣列)「伺服器無任何檔案」 | 已做 |
| R-DL-06 | 依賴 w-ftp ≥ 1.0.75:各檔先寫 w-ftp 之下載暫存區、傳完且本機大小等於遠端才移至目標,失敗刪暫存並 reject;本套件**不另核對大小**(`verifySize` 已移除),但仍於失敗後確認目標不存在(不依賴下層保證)。FTP 伺服器不支援 `SIZE` 時 w-ftp 拒絕下載,各檔皆失敗 | 「資料連線中途關閉(每次/僅 1 次)」「確認目標不存在殘檔」 | 已做 |
| R-DL-07 | `st.fdDownloadTemp` 經 `st` 原樣轉交 w-ftp;**不得為 `fdDwStorageTemp` 或其內**(否則 `.part` 暫存檔會被當成成果,且每輪清空會刪掉進行中之檔);未給時 w-ftp 預設為 `./_wftpDownloadTemp`,同樣檢查;違者 reject,訊息不回顯值(`invalid st.fdDownloadTemp: must be outside of fdDwStorageTemp`),不清空、不下載。判定:`path.relative` 為空(同一資料夾)或嚴格位於其內(`chkServerName.isStrictInside`,含 NUL 之路徑照字串判定,不得因判定函數回 false 而放行) | 「st.fdDownloadTemp 為 fdDwStorageTemp 或其內」(含 `..in`、含 NUL、絕對路徑)「未給 st.fdDownloadTemp 時…預設暫存區」 | 已做 |
| R-DL-08 | `opt.timeFile`(預設 100000ms)為各檔單次下載時限,傳給 w-ftp 之 `timeLimit`(SFTP 自 w-ftp 1.0.75 起亦受約束,大檔須自行給較大值);`opt.timeRound`(預設 0 = 不限制)為整輪時限:逾時後不再下載與重試,未完成者列入 `failed`(`attempts` 為 0) | 「某檔下載停滯逾 timeFile」「timeRound」 | 已做 |
| R-DL-09 | opt 依 K3:`undefined`/`null` 取預設;給了而非預期(含超出範圍)視為未給改用預設,不報錯;數字字串轉換後使用(K4);每鍵只讀一次、讀取拋錯視為未給;`opt.debug === true` 時另警告(出口 `opt.funLog(msg, { fn, reason, key })` 或 `console.warn`),警告為固定詞彙、不含輸入值、同一函數同一鍵每行程一次。一律經 wsemi 1.9.82 起公開之 `getOptReader(tag, opt)`(opt 取值、種類檢測、`debug` 警告之單一擁有者;本庫不自寫讀取器,原 `src/_optReader.mjs` 已刪):`WDwdataFtp` 之 tag 為 `'w-dwdata-ftp WDwdataFtp'`、`downloadFiles` 為 `'w-dwdata-ftp downloadFiles'`;轉傳之鍵與 `srLog` 以 `rd.read(鍵)` 取原值(讀取拋錯視為未給),`debug`、`funLog` 以 `rd.debug`、`rd.funLog` 轉交下游;**與自寫版之差異**(2026-11-27 收斂):`funLog` 第 2 引數之 `fn` 由函數名(`'downloadFiles'`)改為整個 tag(`'w-dwdata-ftp downloadFiles'`),去重表與 wsemi 內部共用(上限 256 筆),測試重設改用 `getOptReader.resetWarned()`;警告字樣、預設值、觸發條件不變。盤點:`git grep -nE "function (readKey\|pickOpt\|readOpt\|optReader)\b\|from '(wsemi/src/_\|\./_)" -- src` 應為 0 處;`git grep -n "getOptReader(" -- src` 應為 `WDwdataFtp.mjs` 與 `downloadFiles.mjs` 各 1 處 | 「opt 非預期之輸入…debug」「opt 為 null 或非物件…讀取拋錯」;接線由 `test/unit-optReader.test.mjs`(src 不自寫、tag 與 `rd.read`/`rd.debug`/`rd.funLog` 接線,掃描器附盲點自測)與 `test/unit-downloadFail.test.mjs` 之 `WDwdataFtp` 讀取拋錯兩案、`funLog` 存取器拋錯案釘住 | 已做 |
| R-DL-10 | `opt.onTrace`(觀察回調)依規格(計時器相關函數之觀察回調):以 wsemi `getTrace` 取得,未給時不組事件;事件為凍結 `{ type, ... }`,type 為 `ls`({ num },不含名稱被拒者)、`reject`({ num },有名稱被拒之檔時於 `ls` 之後,R-SN-04)、`attempt`({ name, attempt })、`done`({ name, attempt })、`fail`({ name, attempt, msg })、`retry`({ name, attempt })、`reconnect`({ ok, attempt, msg })、`giveup`({ name, attempts, msg })、`expired`({ num });回調拋錯/rejection 不影響結果 | 「onTrace 事件依序」「onTrace 之五種回調」;其餘計時相關測試以事件為同步點 | 已做 |
| R-DL-11 | 外來錯誤文字(後端、驅動之錯誤原文)經 wsemi 之 `maskDiagText`/`maskDiagErr` 遮罩帳密後才輸出:srLog 與 onTrace 用診斷清單(含單獨帳號)、`failed[].msg` 與 reject 錯誤用對外清單(只遮憑證);不自寫遮罩器 | 「外來錯誤文字…遮罩」 | 已做 |
| R-DL-12 | 逐檔進度事件名稱與訊息不變(`{ event: 'ftp.syncToLocal', name, progress, msg: 'running...' }`),使用端以此濾除進度紀錄;新增事件 `ftp.download`、`ftp.reconnect`(僅失敗時出現) | `unit-srLog.test.mjs` | 已做 |
| R-DL-13 | 一次列舉內完全相同之名稱(含 FTP 修剪首尾空白後相同者)指向同一遠端路徑與本機路徑,**只取一次**(去重在 `downloadFiles` 呼叫 `splitNames` 之前;`splitNames` 本身不去重,R-SN-03 之「完全相同之重複列舉不算」衝突不變),否則後次失敗之 `removeResidue` 會刪掉前次成功之檔而仍 resolve。`failed`、整輪失敗訊息之檔數、`onTrace` 之 `ls`／`reject` 數量皆以不重複之名稱計;有重複時 `srLog.info` 記 `{ event: 'ftp.syncToLocal', length: 重複項數, msg: 'duplicate names in the listing are downloaded once' }`(紀錄不含名稱)。僅大小寫不同者(Windows)仍依 R-SN-03 全部拒 | `test/unit-nameIdentity.test.mjs`:「一次列舉出現兩個同名時只下載一次」(SFTP、FTP;第 1 次成功之當下令其後下載皆失敗)、「重複列舉之名稱全部失敗時整輪失敗」(SFTP、FTP)、「沒有重複名稱時不記錄重複列舉」、「重複之不合名稱只列入failed一次」 | 已做 |

## 2. WDwdataFtp(`src/WDwdataFtp.mjs`)

| 條號 | 規則 | 判準 / 對應測試 | 狀態 |
|---|---|---|---|
| R-WD-01 | 全量模式(`useExpandOnOldFiles=false`)以下載清單為「全部檔案」,清單內沒有之檔案會被視為已刪除;故 `failed` 內之檔若 `fdDwStorage` 有前次檔案(依本機檔案系統認定,僅大小寫不同者以本機原名沿用,R-WD-08),複製進 `fdDwStorageTemp` 沿用(內容同 `fdDwStorage`,視為未變更),新檔(無前次檔案)僅不納入;增量模式不須沿用。名稱被拒之檔依 R-SN-05 沿用。此邏輯在 `WDwdataFtp`(知道 `fdDwStorage`),不作為 `downloadFiles` 之選項 | 「WDwdataFtp(全量/增量): a2.bin 一直下載失敗…」「從未下載成功過之 a2.bin」 | 已做 |
| R-WD-02 | 下載階段整輪失敗(連線/`ls`/全部失敗)→ `funDownload` 拋錯,builder 取消該輪,`fdDwStorage` 與 `fdResult` 不變 | 「全部檔案皆失敗或 ls 失敗時取消該輪」 | 已做 |
| R-WD-03 | 結束前(`funBeforeEndNec`)只搬入已處理成功者,**成功以排程器交來之本輪結果 `success` 判定**(`success.add`、`success.modify` 為新增/變更成功,`success.remove` 為刪除成功;未列於 `success` 者一律視為未處理成功,含處理失敗者與函數成功而其後排程器任務狀態更新失敗者〔`failed` 之 `msg` 為 `failed to update task state`〕;與 w-data-scheduler 之約定及 w-dwdata-builder 之 `fdDwCurrent` 一致)。本套件**不自記成功 id**、不包裝 `funAdd`/`funModify`/`funRemove`;只包裝 `funDownload`、`funGetCurrent` 記下本輪與比對基準之 hash(以 id 為鍵)以判定哪些檔為新增、變更、刪除。**未處理之新增/變更**(hash 與比對基準不同、或列於 `failed` 之新增/變更,且 id 不在 `success`;後者涵蓋自給 `funGetCurrent` 之項帶 hash 以外欄位、排程器將 hash 相同者亦判為變更之情形,不能僅以 hash 判斷)不搬入——增量模式複製時不複製、全量模式於暫存夾還原為 `fdDwStorage` 前次檔案(無則移除);**未處理之刪除**(全量模式比對基準有、本輪下載無、id 不在 `success.remove`)自 `fdDwStorage` 補回暫存夾,使鏡像同步不刪;兩集合皆空(正常情形)時全部搬移。`vfpsDw`(搬移依據)須於下載與計算 hash 全部完成後才設定,下載階段中途失敗者不搬入。比對 hash 之索引一律為 `Map`(檔名可為任意字串,`__proto__` 不能成為物件之自有鍵;亦不用 lodash `has`,含點之檔名會被當路徑),含增量模式之 `mergeLtdt`。語意為「至少一次」:`funAdd`/`funModify`/`funRemove` 須可重複執行。w-data-scheduler 1.0.77 起單項失敗不中止本輪(其餘項照常處理,各失敗項各發 1 筆 `error`,另發 warn `fail-items-stage-main`),故一輪內可有多個失敗項,各自不搬入 | 「新增檔處理失敗時其後之檔照常處理並搬入」「變更檔處理失敗時其後之檔照常處理」「新增與變更函數成功而任務狀態更新失敗之項不搬入」「刪除函數成功而任務狀態更新失敗之項不自 fdDwStorage 移除」「排程器判為變更而 hash 與比對基準相同之檔處理失敗時」「刪除檔處理失敗」「刪除防抖」「下載完成後計算 hash 階段失敗」「檔名含點(log 與 log.1)」;名稱 `__proto__` 兩模式在 `test/unit-nameIdentity.test.mjs` | 已做 |
| R-WD-04 | 下載已完成而本輪取消(結果之 `msgCancel` 有值,例如取得既有數據或比對階段錯誤、`'no difference'`)時**不搬移任何檔**:`fdDwStorage` 維持前次內容,清空 `fdDwStorageTemp`,`srLog.info` 記 `{ event: 'move-files-to-storage', msg: 'round canceled, files are not moved' }`(同 w-dwdata-builder 取消之輪不更新 `fdDwCurrent`;判定為 `msgCancel !== ''`,不逐種列舉取消原因)。下載未完成之輪(無下載清單)照舊於搬移階段記 `error`(`no files`),不到此判定。自給 `funGetCurrent` 而比對基準領先 `fdDwStorage` 者(取消原因為 `'no difference'`),`fdDwStorage` 於下次有差異之輪才更新 | 「本輪取消(無差異)時不搬移」「本輪取消(取得既有數據回傳非陣列)時不搬移」「主階段於處理前被取消」「伺服器刪除之檔遇主階段於比對前被取消」;下載未完成之紀錄由 `unit-srLog.test.mjs` 釘住 | 已做 |
| R-WD-05 | `retry`、`retryInterval`、`timeFile`、`timeRound`、`onTrace`、`debug`、`funLog` 原樣轉交 `downloadFiles`(轉傳之鍵由下游檢測);自身各 opt 鍵同 R-DL-09 檢測並於 `debug` 時警告;`move-files-to-storage` 之錯誤文字經遮罩 | 「retry、onTrace 等…原樣傳給」「timeFile 原樣傳給」「opt.debug 為 true 時…」 | 已做;`move-files-to-storage` 錯誤文字之遮罩路徑未涵蓋(檔案系統錯誤不含網路憑證,無法以假伺服器觸發) |
| R-WD-06 | 使用端 `opt.funBeforeEnd` 收到本輪結果:本套件之 `funBeforeEnd` 包裝把 w-dwdata-builder 交來之結果物件(w-data-scheduler 產生之 `{ success: { add, modify, remove }, failed, msgCancel }`)原樣轉傳(同一物件亦供本套件之搬移判定唯讀使用,見 R-WD-03／R-WD-04),於 `fdDwStorage` 搬移之後呼叫,取消之輪亦呼叫(`msgCancel` 有值,不搬移);可為 async 函數;`end` 事件監聽函數收到內容相同之結果。需求出處:使用端提出之 Gitea #216 | 「使用端opt.funBeforeEnd收到本輪結果」 | 已做 |
| R-WD-07 | **是否同一本機檔由本機檔案系統認定**(`getNameLocal`:`fsIsFile` 後取 `fs.realpathSync.native` 之檔名;不以字串轉小寫比對,NTFS 上轉小寫相同者可能是兩個檔,如 `K` 與 U+212A)。增量模式(`useExpandOnOldFiles=true`)下,新下載檔之名稱於 `fdDwStorage` 指向既有而名稱不同之檔(不分大小寫之檔案系統)時,改用既有檔名為 id,`fdDwStorageTemp` 內之檔一併改名(使「暫存夾內之檔名即 id」;僅大小寫之改名 wsemi `fsRenameFile` 拒絕,故用 `fs.renameSync`),`srLog.info` 記 `{ event: 'keep-local-name', num, msg: 'done' }`(不含名稱);否則合併清單內同一本機檔出現兩個 id,其後每輪重複判為新增。改名或解析失敗以固定訊息取消本輪(`can not rename the downloaded file to the local name`、`can not resolve a file name in fdDwStorage`)。自給 `funGetCurrent` 而比對基準不取自 `fdDwStorage`、且仍持新名者,下一輪出現一次刪除與新增 | `test/unit-nameIdentity.test.mjs`:「增量模式…僅改檔名大小寫時沿用本機既有檔名」「改名失敗」「解析本機實際檔名失敗」「k與U+212A各自儲存」(Windows 專屬者於他平台 skip) | 已做;macOS 之 `realpath` 是否回傳磁碟原樣未實機驗 |
| R-WD-08 | 全量模式伺服器跨輪僅改大小寫(不分大小寫之檔案系統):照常判為舊名刪除與新名新增;但①下載失敗者以本機原名沿用前次檔案(視為未變更,不呼叫刪除);②未處理成功之新增/變更,前次檔案僅在「該名稱於本機為完全相同」或「比對基準有此 id」(變更;自給基準之 id 僅大小寫與本機不同者仍屬其前次內容)時沿用,否則自暫存夾移除(舊名檔屬另一 id,沿用會使下輪判無差異而永不重試);③未處理成功之刪除,先移除暫存夾內指向同一本機檔之新檔,再補回舊名檔(新檔本輪不存,下輪刪除與新增一併再處理)。②之還原須先於③。**限制**:③之情形若於再處理前伺服器移除該檔或改回原名原內容,不會再以新名呼叫 `funRemove`(自給 `funAdd` 以 id 另存之資料會留下) | 同檔:「下載失敗時以原名沿用」「funAdd失敗」「funRemove失敗」「funRemove與funAdd皆失敗」「刪除舊名失敗而暫存夾…移除失敗」「比對基準領先」「比對基準落後」「fdDwStorage為連結資料夾」 | 已做 |

## 3. 範圍外(本套件不處理,由他套件或使用端處理)

- 排程器與建構器自身對 `srLog` 之呼叫:屬 w-data-scheduler(1.0.79 起接住同步拋錯與 reject、錯誤訊息遮憑證)與 w-dwdata-builder(其 `move-data-to-current` 之 `warn` 於 1.1.47 未接住 reject);本套件只處理自己之呼叫(R-LOG-01),不包裝 `srLog` 後再轉交下游。
- 逐項處理之失敗隔離(單項失敗不中止本輪)、各項是否成功之判定與本輪結果物件之產生:屬 w-data-scheduler(1.0.77 起);本套件依結果決定 `fdDwStorage` 之搬移(R-WD-03、R-WD-04)並轉傳結果(R-WD-06)。
- `fdDwAttime → fdDwCurrent` 之更新(1.1.46 起只收處理成功之項):屬 w-dwdata-builder;`WDwdataFtp` 預設比對基準為 `fdDwStorage`,使用端若自給以其他儲存區為基準之 `funGetCurrent` 須自行留意。
- 以鏡像方式同步 `downloadFiles` 結果之使用端(清單內沒有即刪除):須自行處理 `failed` 內之檔案(例如沿用前次檔案),否則失敗之檔會被視為已刪除。
- `fdDwCurrent`、`fdDwAttime` 以 `<id>.json` 一檔一項(w-dwdata-builder):不分大小寫之檔案系統上僅大小寫不同之兩個 id 共用一檔;本套件預設比對基準為 `fdDwStorage` 不受影響,自給以 `fdDwCurrent` 為基準者須留意。
- 任務清單檔(`fdTaskCpSrc`、`fdTaskCpActualSrc`,w-data-scheduler 以 wsemi `fsTaskCp` 儲存):寫入失敗與建夾失敗不回報、名稱 `__proto__` 不被儲存;不影響本套件之搬移判定。

## 4. wsemi 列舉函數之用法(`fsTreeFolder`、`fsTreeFolderWithHash` 等)

> 需求出處:wsemi 1.9.80 起列舉函數之第 2 參數由 `levelLimit`(舊預設 1 層)改為 `opt = {}`,`opt.levelLimit` 為有效正整數才限層,**未給即窮舉全部層級**;給了而非物件(含舊寫法之數字)拋 `invalid opt: must be an object`;Gitea #220。
> 盤點指令(每處須為 `{ levelLimit: n }` 或表意窮舉之省略,不得為數字):`git grep -nE "\b(fsTreeFolder|fsTreeFolderWithHash|fsGetFilesInFolder|fsGetFilesWithHashInFolder|fsGetFoldersInFolder)(Core)?\s*\(" -- . ':!dist' ':!docs'`

| 條號 | 規則 | 判準 / 對應測試(`test/unit-downloadFail.test.mjs`) | 狀態 |
|---|---|---|---|
| R-WS-01 | 本套件 `src` 之 4 處列舉皆僅限第 1 層,寫為 `{ levelLimit: 1 }`,**不得省略第 2 參數**(省略即窮舉)、**不得傳數字**:`src/downloadFiles.mjs`(結束時收 `fdDwStorageTemp` 之檔案)、`src/WDwdataFtp.mjs`(名稱被拒者自 `fdDwStorage` 找同名之前次檔案;失敗檔沿用前次檔案後取 `fdDwStorageTemp` 之檔案;`treeFolderAndGetFilesHash` 取比對基準之 hash,同時給 `type`、`forFile`、`forFolder` 於同一物件) | 盤點指令見本節表上方;測試各一案(名稱被拒者之站點在 `test/unit-serverNameDownload.test.mjs`,僅 Windows 執行;其餘在 `test/unit-downloadFail.test.mjs`),於列舉前一刻(事件同步)或比對前於資料夾內建立子資料夾與第 2 層檔案 `ghost.txt`:「downloadFiles(SFTP): 結束時只收fdDwStorageTemp第1層之檔案」「WDwdataFtp(SFTP, 全量模式): 失敗檔沿用前次檔案後, 僅以fdDwStorageTemp第1層之檔案計算hash」「WDwdataFtp(SFTP, 全量/增量模式): 比對基準…只含第1層之項目」(與僅有空子資料夾之對照組比對結果相同);各站點改為省略或 `levelLimit: 2` 之變異皆使對應案轉紅 | 已做 |
| R-WS-02 | 測試內之列舉(`digestFolder`、`digestResult`、`partsLeft`、`fdDwStorageTemp` 之全層級列舉等)同用 `{ levelLimit: n }`;全層級列舉以 `{ levelLimit: 5 }` 表達(夾具深度不超過 2 層) | 同上盤點指令 | 已做 |
| R-WS-03 | 依賴 `wsemi` ≥ 1.9.80、`w-ftp` ≥ 1.0.76(w-ftp 1.0.76 起其內部列舉已改用新簽章) | `package.json` 之版本範圍 | 已做 |
| R-WS-04 | 本套件之同類判定一律用 wsemi(≥ 1.9.86)之函數,不自寫:單一名稱 `isFileName`、嚴格位於資料夾內 `isPathInside`、實體資料夾 `fsIsFolder`、`{ error }` 檢查 `chkFsResult`。例外(須在原處註明理由):`isLocalName` 非 Windows 分支(須容許反斜線)、`isStrictInside` 之 NUL 代換(`isPathInside` 對含 NUL 回 false,而本套件之判定含「在內即拒」之方向)、`removeOthers` 以 `lstat` 區分掛載點型目錄連結以決定移除方式 | `test/unit-serverName.test.mjs`、`unit-itemKey`、`unit-fsError`;盤點:`git grep -nE "isDirectory\(\)\|startsWith\(\`\.\." -- src` 僅 `removeOthers` 之分類一處 | 已做 |

## 5. 伺服器回報之名稱用於本機路徑(`src/chkServerName.mjs`)

> 需求出處:排程第 718 項;第 728 項起單一名稱與落點之判定改用 wsemi(1.9.86)之 `isFileName`、`isPathInside`,本套件只持有組合規則(單一擁有者 `src/chkServerName.mjs`),不自寫同類判定。反斜線於各平台皆拒(`isFileName` 基本規則;下游處理名稱之各層不保證把它當一般字元)。w-ftp 之判準不再作為依據。
> 站點全集(伺服器回報之名稱成為本機路徑):①`src/downloadFiles.mjs` 之下載目標與清除殘檔(只用 `splitNames` 核對通過之 `fp`);②`src/WDwdataFtp.mjs` 之沿用前次檔案與本機同檔認定(`getNameLocal`;`failed[].name` 僅含核對通過之名稱,其餘取自本機列舉;名稱被拒者依 R-SN-05;組路徑另經 R-PK-01 之 `getFpLocal`)。其餘本機路徑之名稱取自本機列舉或依 R-PK-01 檢查。盤點指令:`git grep -nE "\$\{fd[A-Za-z]*\}/|path\.(resolve|join)\(|pm\.resolve\(" -- src`,新增之站點須屬上列之一或名稱取自本機。

| 條號 | 規則 | 判準 / 對應測試(`test/unit-serverName.test.mjs`、`test/unit-serverNameDownload.test.mjs`) | 狀態 |
|---|---|---|---|
| R-SN-01 | 名稱須為字串且為單一名稱(各平台):非空字串、非 `.`、`..`、不含 `/`、`\`、NUL(`splitNames` 以 `isstr` 加 `isFileName(…, { platform, win32Strict: true })`;`isFileName` 另收數字,故須保留 `isstr`) | 「規則R-SN-01」 | 已做 |
| R-SN-02 | Windows 另拒:`:`、`< > " \| ? *`、控制字元(0x01～0x1F)、尾端之點或空白、保留裝置名(`CON`、`PRN`、`AUX`、`NUL`、`COM0-9¹²³`、`LPT0-9¹²³`、`CONIN$`、`CONOUT$`,不分大小寫,含加副檔名;主名尾端空白先修剪再比),即 `isFileName` 之 `win32Strict`;非 Windows 同 R-SN-01(上列為該平台合法檔名) | 「規則R-SN-02」兩案;整合:`unit-serverNameDownload` 之敵意名稱與「含Windows不允許字元之名稱…不取消本輪」兩模式 | 已做;非 Windows 之分支僅以 `platform` 參數驗純函式,整合案於非 Windows 之期望值未實機跑 |
| R-SN-03 | 組出之本機絕對路徑須嚴格位於 `fdDwStorageTemp` 內(`isStrictInside`:wsemi `isPathInside`,含 NUL 者先以 U+FFFD 代之),下載與清除殘檔即使用核對通過之該值;Windows 上僅大小寫不同之各名稱**全部**拒(比對鍵逐字元轉小寫、長度改變者保留原字元),完全相同之重複列舉不算 | 「規則R-SN-03」「splitNames」三案「fold」 | 已做;macOS 之大小寫與 Unicode 正規化衝突、NTFS 8.3 短名不處理 |
| R-SN-04 | 不合之名稱:不下載、不寫入亦不刪除任何檔;列入 `failed`(`{ name: '', rpath: '', attempts: 0, msg }`,固定訊息兩種:`invalid name from the server: …`、`invalid names from the server: must not differ only in letter case`),排於下載失敗者之後;名稱**不回顯**於 `failed`、`srLog`、`onTrace`、錯誤訊息;`srLog.error` 紀錄 `{ event: 'ftp.syncToLocal', length, msg }`,`onTrace` 通知 `reject`({ num });其餘檔案照常下載,全部失敗依 R-DL-04。不採整次失敗:`{ files, failed }` 已能表達部分失敗(R-DL-03),單一名稱不阻擋其餘檔案之每一輪 | 「不合名稱不下載…」「下載會失敗時亦不嘗試下載」「名稱皆被拒時整輪失敗」「名稱被拒者與下載失敗者並存」(SFTP、FTP 各一) | 已做 |
| R-SN-05 | `WDwdataFtp` 全量模式:名稱被拒者僅沿用 `fdDwStorage` **第 1 層**內**指向同一本機檔**之前次檔案(`namesKeep`:Windows 逐字元轉小寫比對,其他平台完全相同;不能作為單一檔名(`isFileName`,含 `\` 者)之本機檔名不取);組路徑之名稱取自本機列舉,伺服器回報之名稱只用於比對;紀錄只含數量(`{ event: 'keep-previous-file', num }`)。名稱清單由 `downloadFilesCore` 之 `namesRejected` 內部交付,`downloadFiles` 之回傳不含。增量模式不沿用 | 「規則R-SN-05」(純函式,含非 Windows 分支)、「…沿用fdDwStorage內同一本機檔之前次檔案」兩案、「只沿用fdDwStorage第1層內同一本機檔」(整合案僅 Windows 執行)、「本輪名稱皆被拒時取消該輪」「增量模式」 | 已做 |

## 6. 檔案操作之失敗回傳(`wsemi` 檔案函數)

> 需求出處:排程第 724、728 項。`wsemi` 之檔案函數(`fsCreateFolder`、`fsCleanFolder`、`fsCopyFile`、`fsDeleteFile`、`fsDeleteFolder` 等)失敗時回傳 `{ error }` 而不拋錯;`fsSyncFolder`、`fsTree*`、`fsGetFileBasicHash` 以拋錯／reject 回報。
> 盤點指令(`src` 內此類呼叫,除建構期建夾與以事後狀態驗證者外,回傳值每處須被檢查):`git grep -nE "fs(Clean|Copy|Create|Delete)(File|Folder)\(" -- src`;自寫拋錯檢查應為 0 處:`git grep -nE "throw new Error\([a-zA-Z]+\.error\)" -- src`。

| 條號 | 規則 | 判準 / 對應測試 | 狀態 |
|---|---|---|---|
| R-FSE-01 | 本套件提供給建構器之預設函數與搬移階段,呼叫回傳 `{ error }` 之 `wsemi` 函數**一律檢查,有 `error` 即拋出**(寫法 `chkFsResult(r, 固定訊息)`,不自寫檢查)。訊息(各呼叫點):沿用前次檔案(下載失敗與名稱被拒)`can not keep the previous file in fdDwStorageTemp`;清空 `can not clean the folder fdDwAttime`／`…fdDwStorageTemp`(含 `downloadFiles` 起手清空、取消之輪與搬移後);`can not delete the result folder`;`can not create the result folder`;`can not copy the downloaded file to the result folder`;`can not copy a downloaded file to fdDwStorage`;還原(複製前次檔案、移除未處理新增檔、移除占位新檔、補回刪除檔)`can not restore a file in fdDwStorageTemp`。逐項函數(`funAdd`、`funModify`、`funRemove`)失敗 → 該項列 `failed`、不進 `fdDwCurrent`／不搬入 `fdDwStorage`、下輪重試;`funDownload` 失敗(含清空 `fdDwAttime` 失敗)→ 取消本輪;結束前清空 `fdDwStorageTemp` 失敗(搬移後或取消之輪)→ 僅 `srLog.error`(`move-files-to-storage`),取消之輪仍記未搬移。新增此類呼叫亦同。例外:`downloadFiles` 之失敗時清空(僅紀錄)、`removeResidue`(以刪除後檔案是否仍在判定)、`writeResult` 失敗路徑清暫存檔(不取代原錯誤) | `test/unit-fsError.test.mjs`(各呼叫點一案以上,含「downloadFiles起手清空」「沿用…前次檔案」「刪除結果夾」「搬移新下載檔」「還原…」);`unit-resultWrite`(複製至結果夾)、`unit-nameIdentity`(移除占位新檔);各呼叫點拿掉檢查皆使對應案轉紅 | 已做 |
| R-FSE-02 | 拋出之錯誤訊息為本套件固定訊息,**不含路徑、主鍵值與原生錯誤文字**;系統錯誤碼由 `chkFsResult` 設於 `code`;`move-files-to-storage` 之 `srLog.error` 紀錄於錯誤帶字串 `code` 時另有 `code` 欄(逐項函數與下載階段之事件只帶訊息,錯誤碼不外露)。本套件以 `fs` 直接呼叫者(改名、解析、列舉與移除)須包 `try` 改固定訊息 | 同檔:事件訊息逐字比對、`[msg, code]` 比對、「沒有系統錯誤碼時紀錄不含code欄」;`unit-nameIdentity` 之改名、解析失敗兩案;`unit-resultWrite` 之改名失敗案 | 已做;`fs.writeFileSync`(寫 `fdDwAttime` 之 hash 檔)之原生錯誤訊息帶路徑,屬既有行為未改 |
| R-FSE-03 | 建構期之建夾(`WDwdataFtp` 7 處 `fsCreateFolder`)不檢查:其失敗於該輪由已檢查之清空、列舉、讀取失敗現形(`fdDwStorageTemp`、`fdDwAttime` 取消於下載;`fdDwStorage` 取消於取得既有數據;`fdResult` 於新增與變更之各項失敗,刪除項依 R-FSE-05 視為已刪除;`fdDwCurrent` 由建構器於結束前記錄錯誤);`fdTaskCpActualSrc`、`fdTaskCpSrc` 屬排程器 | 以各位置放置檔案之實跑確認(非常設測試) | 已做 |
| R-FSE-04 | 預設 `funAdd`、`funModify` **先寫新結果、後移除舊項目**(`writeResult`):來源複製為結果夾內之暫存檔(檔名不取自主鍵值)→ 改名取代 `<id>`(占用類 `EPERM`／`EBUSY`／`EACCES` 重試 3 次、間隔 50／100／150ms;唯讀之既有檔先設可寫;不退回直接覆寫)→ 成功後才移除夾內其他項目(`removeOthers`:只有 wsemi `fsIsFolder` 認定之實體資料夾遞迴移除,掛載點型目錄連結以 `rmdirSync` 只移除該項目本身,其他連結只移除本身;與新結果同一檔者——以 `dev`、`ino` 認定,無 `ino` 者以不分大小寫之名稱——不移除)。寫入(含中途)失敗:既有結果不變、不留暫存檔、該項失敗。移除舊項目失敗:新結果已在,該項仍失敗,下輪比對仍有差異時重做(**限制**:下輪前來源改回舊版者比對為無差異,結果夾停在新版)。結果夾為連結者、`<id>/<id>` 位置為資料夾者,該項失敗 | `test/unit-resultWrite.test.mjs`、`test/unit-fsError.test.mjs` 前四案 | 已做 |
| R-FSE-05 | 預設 `funRemove` 只刪除實體資料夾 `fdResult/<id>`;該位置沒有任何項目(`lstat` 回報 `ENOENT`／`ENOTDIR`)視為已刪除;存在而非實體資料夾者(檔案、符號連結、目錄連結,含目標已不存在者與掛載點型,及具名管道等其他項目)或無法確認者,該項列 `failed`(固定訊息 `invalid fd: must be a folder or not exist`、`can not check the result folder`),不刪除亦不跟隨連結。有無項目以 `lstat` 判定(`wsemi` `fsExists` 不區分「無法確認」,不用),是否實體資料夾以 wsemi `fsIsFolder` 正面認定(`isResultFolder`),不以「非檔案、非連結」排除法或跟隨連結之判定代替(目標已不存在之連結不得視為不存在)。限制:`fdResult` 本身不可用(例如為檔案、目標不存在之連結)時,各刪除項看到的是不存在而視為已刪除 | `test/unit-fsError.test.mjs` 之「預設funRemove: …」各案(檔案、目錄連結(含目標不存在)、掛載點型目錄連結(夾具 `test/lib/mountLink.mjs`,僅 Windows)、檔案符號連結(無權限之環境略過)、具名管道(Windows 略過)、不存在、`ENOTDIR`、無法確認);寫入端之掛載點型案「預設funModify: 結果夾…」兩案 | 已做 |

## 7. 主鍵值用於本機路徑(`src/chkServerName.mjs`)

> 需求出處:同類套件同輪裁定(2026-11-29)。主鍵值(檔名)可能來自自給 `funDownload`／`funGetCurrent` 或前輪資料,不能只靠下載時之伺服器名稱檢查。
> 盤點指令:`git grep -nE "\$\{fd[A-Za-z]*\}/|path\.(resolve|join)\(|getFp(Item|Local)\(" -- src`;以主鍵值或檔名組路徑者一律經 `getFpItem` 或 `getFpLocal`(`removeOthers`、暫存檔等以列舉結果或本套件自取之名稱組者除外)。

| 條號 | 規則 | 判準 / 對應測試 | 狀態 |
|---|---|---|---|
| R-PK-01 | **嚴**(`getFpItem`:結果夾、其來源檔、`fdDwAttime` 索引檔):主鍵值字串化後須通過 wsemi `isFileName`(預設平台規則;Windows 另拒冒號、`< > " \| ? *`、控制字元),且組出之路徑嚴格位於該資料夾內(`isStrictInside`),使用核對通過之值;不合者預設 `funAdd`、`funModify`、`funRemove` 拋固定訊息 `invalid primary key: …`(不回顯主鍵值)使該項列 `failed`,索引檔不寫,不中止本輪。**既有檔**(`getFpLocal`:儲存與暫存資料夾之沿用、搬移、還原):`isLocalName` 且位於資料夾內,不合者不操作任何檔——Windows 以 `isFileName` 判定(須為字串);其他平台容許反斜線之舊檔名,`isFileName` 於各平台皆拒反斜線而無法表達,故該分支保留自有判定。不設 `win32Strict`(尾端點空白與保留名照原名操作) | `test/unit-itemKey.test.mjs`(各平台以參數驗) | 已做;非 Windows 之整合案本輪未實跑(平台分支以參數注入驗);NTFS 8.3 短名不處理 |

## 8. 呼叫使用端紀錄函數與回呼(`src/genCallSrLog.mjs`)

> 需求出處:排程第 709、710 項之下游配合(w-data-scheduler 1.0.79 起對自己之呼叫接住紀錄函數之拋錯與 reject;本套件自己之呼叫比照)。
> 盤點指令(`src` 內呼叫紀錄函數者應只有 `genCallSrLog.mjs` 一處):`git grep -nF "srLog[level](" -- src` 為 1 處;`git grep -nE "^[^/*]*\bsrLog\??\.(info|warn|error)\(" -- src` 為 0 處。

| 條號 | 規則 | 判準 / 對應測試 | 狀態 |
|---|---|---|---|
| R-LOG-01 | 本套件自己呼叫使用端紀錄函數(`downloadFiles` 之 `info`、`error`;`WDwdataFtp` 下載與搬移步驟之 `info`、`error`)一律經 `genCallSrLog(srLog, level, useShowLog)`(單一擁有者):同步拋錯與回傳之 Promise(含 thenable)被 reject 皆接住,下載、搬移與本輪結果不受影響,不成為未處理之 rejection,不等待其完成;失敗時於 console 輸出固定訊息 `srLog.<level> failed`(不含原錯誤,故無外來文字須遮罩;`console.log` 本身拋錯亦不外拋;字樣同 w-data-scheduler),`WDwdataFtp` 依 `useShowLog`(含轉入 `downloadFilesCore` 第 4 參數者),`downloadFiles` 無此設定一律輸出。`warn` 本套件不呼叫。其他使用端回呼:`onTrace`、`funLog` 經 wsemi 之 `getTrace`、`getOptReader` 呼叫(其內已接住兩種失敗);`funAfterStart`、`funBeforeEnd`、`funDownload`、`funGetCurrent` 之拋錯與 reject 依約定交排程器作階段失敗(R-WD-06),不攔截 | `test/unit-srLogFail.test.mjs`(各案於子行程 `test/lib/srLogFailChild.mjs` 執行,回報未處理之 rejection 與例外):同步、async、thenable × `downloadFiles`、`WDwdataFtp` 完成之輪與取消之輪 × `useShowLog`;`console.log` 拋錯;FTP;正常、resolve、永不完成之對照 | 已做 |
