# w-dwdata-ftp 規則帳本(藍圖)

> 本檔為程式碼須長成什麼樣之規則,附判準與對應測試;**現況**(各條做到哪裡)見 `sgud/state/state.md`.
> 套件定位:`downloadFiles`(由 FTP/SFTP 逐檔下載第 1 層檔案至本機暫存資料夾,回傳完整檔案與失敗檔案)與 `WDwdataFtp`(基於檔案之下載 FTP 數據與任務建構器,於下載、比對、處理、搬入儲存區各階段維持「不丟失、不交出不完整」)。
> 需求出處:使用端提出之 Gitea #216(下載中途失敗仍交出殘檔;主階段處理失敗時未處理之檔仍被搬入儲存區)。

## 分冊索引

2026-12-30 起依類型分冊(只搬移,條號、節號、標題與內容不變).他處所引之「rulebook.md 之某條」依下表找到所在之檔.新增時編號續用、寫入所屬分冊,並更新本表.

| 檔 | 內容 | 條號或節 |
|---|---|---|
| `rulebook.md`(本檔) | 總說明、範圍外(由他套件或使用端處理者) | §3 範圍外 |
| `rulebook_download.md` | `downloadFiles`:逐檔下載與重試、失敗檔與整輪失敗、回傳形狀、下載暫存區、逾時、opt 與 `st` 之讀取、觀察回調、錯誤文字之遮罩、同名檔、暫存夾同時只供一個下載使用 | §1 downloadFiles(R-DL-01～R-DL-15) |
| `rulebook_task.md` | `WDwdataFtp`:全量模式、失敗與取消時之搬入、選項轉交、本輪結果、同一本機檔之認定、大小寫、工作資料夾互不重疊;使用端 `srLog` 與回呼之讀取及呼叫 | §2 WDwdataFtp(R-WD-01～R-WD-09)、§8 讀取與呼叫使用端紀錄函數、回呼(R-LOG-01、R-LOG-02) |
| `rulebook_fs.md` | wsemi 列舉函數之層數與同類判定;檔案函數之失敗回傳須檢查、固定錯誤訊息、先寫新結果後移除舊項目、讀不到狀態不當成不存在(含站點表) | §4 wsemi 列舉函數之用法(R-WS-01～R-WS-04)、§6 檔案操作之失敗回傳(R-FSE-01～R-FSE-06) |
| `rulebook_path.md` | 伺服器回報之名稱、主鍵值用於本機路徑前之檢查;寫入目標路徑之檢測與分類表、相對路徑之定案、本身為連結之拒絕、`timeToleranceRemove` | §5 伺服器回報之名稱用於本機路徑(R-SN-01～R-SN-06)、§7 主鍵值用於本機路徑(R-PK-01)、§9 寫入目標之路徑與刪除任務之防抖時長(R-WT-01～R-WT-06) |

## 3. 範圍外(本套件不處理,由他套件或使用端處理)

- 排程器與建構器自身對 `srLog` 之呼叫:屬 w-data-scheduler(1.0.79 起接住同步拋錯與 reject、錯誤訊息遮憑證)與 w-dwdata-builder(其 `move-data-to-current` 之 `warn` 於 1.1.47 未接住 reject);本套件只處理自己之呼叫(R-LOG-01),不包裝 `srLog` 後再轉交下游。
- 逐項處理之失敗隔離(單項失敗不中止本輪)、各項是否成功之判定與本輪結果物件之產生:屬 w-data-scheduler(1.0.77 起);本套件依結果決定 `fdDwStorage` 之搬移(R-WD-03、R-WD-04)並轉傳結果(R-WD-06)。
- `fdDwAttime → fdDwCurrent` 之更新(1.1.46 起只收處理成功之項):屬 w-dwdata-builder;`WDwdataFtp` 預設比對基準為 `fdDwStorage`,使用端若自給以其他儲存區為基準之 `funGetCurrent` 須自行留意。
- 以鏡像方式同步 `downloadFiles` 結果之使用端(清單內沒有即刪除):須自行處理 `failed` 內之檔案(例如沿用前次檔案),否則失敗之檔會被視為已刪除。
- 本輪清單內僅大小寫不同之兩個 id、主鍵值能否作檔名(新增與變更項):屬 w-dwdata-builder(1.1.79 起),本套件不另寫判定;對本套件之結果見 R-PK-01、R-WD-07。`fdDwAttime` 與 `fdDwCurrent` 本身為連結者該套件亦拒絕,惟本套件先建立各工作資料夾才呼叫它,故自行於建夾之前先判(R-WT-06)。
- 任務清單檔(`fdTaskCpSrc`、`fdTaskCpActualSrc`,w-data-scheduler 以 wsemi `fsTaskCp` 儲存):寫入失敗與建夾失敗不回報、名稱 `__proto__` 不被儲存;不影響本套件之搬移判定。
