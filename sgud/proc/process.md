# w-dwdata-ftp 處理要點

> 業務端之特化要求與其處理流程。規則見 `sgud/rule/rulebook.md`,現況見 `sgud/state/state.md`。

## 1. 測試

- 全套:`npm test`(mocha,`test/*.test.mjs`)。假伺服器為 `test/lib/fakeSftpServer.mjs`、`test/lib/fakeFtpServer.mjs`(port 給 0 由系統指派,不連任何真實伺服器);各案之資料夾以 `./_<前綴>_*` 建於 cwd 並於測完自刪,測試不得留下 `_*` 資料夾。
- 故障注入:兩個假伺服器皆提供執行期變更故障設定之 `setFault`(SFTP:中途斷線 `breakOn`、`ls` 失敗、拒絕認證、停滯 `stallOn`;FTP:RETR 回 425、資料連線中途關閉 `truncateRetr`、`ls` 失敗、錯誤回覆附帶文字;兩者:`virtual` 虛擬檔案,列舉時原樣回報任意名稱且不讀寫實體檔)。新增故障形態時,先擴充假伺服器,再寫測試;FTP 之 RETR 錯誤回覆(425)須待資料連線已被接受才關閉資料監聽(`failRetr425`),否則 Linux 上客戶端收到連線重置而非回覆文字。
- 檔案操作失敗與同名認定類測試(`unit-fsError`、`unit-nameIdentity`)共用 `test/lib/wdEnv.mjs`(沙盒、假伺服器、跑一輪、`mockFs` 故障注入),沙盒建於 `test/_tmp/<案名>/`;建過連結(junction／符號連結)之案須先移除連結本身(Windows `rmdirSync`、其他平台 `unlinkSync`)再刪沙盒。
- 掛載點型目錄連結之案以 `test/lib/mountLink.mjs` 建立與移除(僅 Windows,非系統管理員可建;做不出者略過):指向處與連結須在不同上層(同一上層內之指向 wsemi 不判為連結),指向處只放在沙盒內,移除一律用 `rmMountLink`(非遞迴,只移除連結本身),不指向磁碟區根。
- 以替身使 `fs.realpathSync.native` 失敗者須限定該路徑,其餘呼叫照常:wsemi 判定資料夾時亦解析實際路徑,全域失敗會使每個資料夾判定都失敗。
- 主鍵值與刪除類案(`unit-itemKey`)各資料夾置於沙盒 `l1/` 之下至少 3 層,主鍵值上溯不超過 1 層,另以哨兵檔驗資料夾外不變;此類程式之變異與修前紅只在鏡像根沙盒內跑。
- 紀錄函數或回呼失敗類案(`unit-srLogFail`)以子行程跑(`test/lib/srLogFailChild.mjs`):子行程記錄 `unhandledRejection`／`uncaughtException` 與 `console.log` 輸出,以一行 JSON 回報,父行程斷言前兩者為空且本輪結果同正常時;整輪之案需 w-data-scheduler 1.0.79 以上(其自身之呼叫舊版不接住 reject)。
- 改動涉及非 Windows 分支時,以 Linux 容器跑全套(儲存庫唯讀掛載、容器內複製 `src`、`test`),跑完移除容器。
- 改動 `WDwdataFtp` 之比對、搬移、前次檔案認定時,新增情境須同時推「增量／全量 × 各函數失敗 × 預設／自給 `funGetCurrent`(領先、落後)」。
- 名稱類測試(`unit-serverNameDownload`)之沙盒建於 `test/_tmp/serverName/<案名>/`:目標名稱一律指向沙盒內(絕對路徑亦以沙盒路徑組成),沙盒目標資料夾須深至相對名稱上溯兩層仍在沙盒內;以沙盒全樹比對驗資料夾外無寫入與刪除;Windows 保留名之字面檔案由測試自行清除。植入變異時至少保留名稱層與落點層之一,避免變異碼寫到沙盒外。
- 時間相關之測試一律以 `opt.onTrace` 事件同步,不以延時;時間本身為規格者(整輪逾時)用 `node:test` 之 `mock.timers`(僅 `Date`);僅斷言下界者(重試間隔)以事件之相鄰時間差斷言。
- 每次改動下載或搬移邏輯後,全套與新增測試須於修前碼(鏡像根,僅複製檔案、不建目錄連結)為紅、修後為綠,並對關鍵邏輯逐項植入單點變異(錨點不存在或不唯一須報失敗)確認測試轉紅。

## 2. 依賴與設定

- `w-ftp` 須為 `^1.0.75` 以上(下載暫存與大小核對由 w-ftp 負責)。名稱、落點與資料夾之判定來自 wsemi(R-WS-04);升 wsemi 時跑 `unit-serverName`、`unit-itemKey`、`unit-fsError`,並比對 `isFileName`、`isPathInside`、`fsIsFolder` 之 JSDoc 判準有無變動。升版本身可改變行為(例:資料夾判定收嚴),改前版之基準以舊版套件另建鏡像根(含舊版 wsemi、w-ftp、建構器與排程器)分開量。
- `st.fdDownloadTemp` 不可位於 `fdDwStorageTemp` 內(每輪清空且列為成果)。未給時 w-ftp 預設為 cwd 相對之 `./_wftpDownloadTemp`,測試與使用端皆建議明給。
- `opt.timeFile`(預設 100000ms)對 SFTP 大檔自 w-ftp 1.0.75 起生效,大檔須自行給較大值;`opt.timeRound` 預設 0(不限),使用端宜依排程週期設定。`timeFile` 為 w-ftp 各操作(下載自傳輸開始起計、查詢遠端檔案資訊、列舉、連線、quit)各自之時限,非單次嘗試之總和:控制連線停滯時,一次嘗試加上失敗後之 quit 與重新連線之 `ls` 驗證,最壞可累計約 3～4 個 `timeFile`;一個一直逾時之壞檔最壞約 (1+`retry`)×(3～4)×`timeFile` + `retry`×`retryInterval`,故 `timeRound` 之實際結束時刻可能晚於設定值至多一次檔案之嘗試。

## 3. 使用端須知(破壞性變更)

- `downloadFiles` 之回傳由陣列改為 `{ files, failed }`。
- `WDwdataFtp` 之 `funAdd`、`funModify`、`funRemove` 須可重複執行(至少一次語意:未列於本輪結果 `success` 之項〔處理失敗,或函數成功而排程器任務狀態更新失敗〕與取消之輪未處理之項,下輪補處理)。
- `WDwdataFtp` 本輪取消(`msgCancel` 有值,含 `'no difference'`)時不搬移 `fdDwStorage`;自給 `funGetCurrent` 而比對基準領先 `fdDwStorage` 者,`fdDwStorage` 於下次有差異之輪才更新。
- 預設 `funRemove` 遇 `fdResult/<id>` 存在而非實體資料夾(檔案、連結等)或無法確認者,該項每輪列 `failed`,須自行排除(R-FSE-05)。
- `WDwdataFtp` 之使用端 `funBeforeEnd` 收到本輪結果 `{ success, failed, msgCancel }`;單項處理失敗不中止本輪(w-data-scheduler 1.0.77 起)。
- 以鏡像方式同步 `downloadFiles` 結果之使用端須自行處理 `failed`;其中 `name` 為空字串者為名稱被拒之檔(R-SN-04),含此類條目之輪不應刪除既有檔。
- `srLog` 各函數之拋錯與 reject 不再中斷下載或搬移(R-LOG-01);要中止一輪須由 `funAfterStart`、`funDownload`、`funGetCurrent` 拋錯。
- 寫入、清空或刪除目標之路徑(`WDwdataFtp` 8 個資料夾鍵、`st.fdDownloadTemp`、`downloadFiles` 第 2 參數)給了而無效(含純空白)即拒,不再退回 cwd 之預設夾;要用預設請不給或給 `undefined`／`null`(R-WT-01)。`WDwdataFtp` 拒非一般物件之 opt。`timeToleranceRemove` 須為 0～`Number.MAX_SAFE_INTEGER` 之整數(或其十進位數字字串),給了而無效(含 `Infinity`)即拒,不再視為 0(R-WT-04);永不到期之防抖用 `Number.MAX_SAFE_INTEGER`。防抖只延後移除觸發任務紀錄,`funRemove` 仍於偵測到缺漏之當輪呼叫;刪除須延後確認者,於自給之 `funRemove` 或來源端處理。
- 新增路徑參數時,先依帳本第 9 節分類(寫入目標即拒、只讀維持 K3),並於 `test/unit-writeTarget.test.mjs` 加該鍵之案。
