# w-dwdata-ftp 回饋

> 任務中發現之自有套件、全域技能、全域設定之調整與抽提提案。一條一列,只增不改;處置結果另記一列並寫明承接哪一列。回饋是紀錄與提案,實際修改走通報管道。

| 日期 | 類別 | 對象 | 內容 | 依據 |
|---|---|---|---|---|
| 2026-11-26 | 自有套件 | wsemi | opt 檢測與 `opt.debug` 警告(依規格「輸入參數之檢測機制」K3)之共用實作 `_optVal.mjs`/`_numOpt.mjs` 為內部模組、不由 index 匯出,他自有套件要實作同一規則只能自寫等價實作,與「單一實作、不另寫」之原則衝突。建議公開一個 opt 讀取函數(宣告鍵、檢測函數、預設、種類描述,回傳值並可轉交 `debug`/`funLog`),並提供測試用之重設已警告紀錄函數。本套件暫以 `src/_optReader.mjs` 之最小實作暫代,公開後改用 | wsemi `src/_optVal.mjs` 檔頭「本檔為內部使用, 不由index匯出」;`src/_optReader.mjs`;`sgud/rule/rulebook.md` R-DL-09 |
| 2026-11-26 | 全域技能 | role-coder-for-test(§10 變異驗證／鏡像根) | 以修前碼(鏡像根)或變異碼跑新測試時,被測碼可能把「未給之預設資料夾」(例:cwd 相對之預設暫存區與各預設輸出夾)當成輸出而於 cwd 留下資料夾,並使依賴「資料夾不存在」之測試於下次誤判;變異跑完後須檢查並清除 cwd 之殘留,測試本身亦不宜斷言「資料夾不存在」,改以哨兵檔判定「未被清空/未被寫入」。建議於 §10 增一條 | `sgud/exp/experience.md` 第 6 點;本輪鏡像根與變異跑完後 cwd 殘留 `_wftpDownloadTemp`、`_result`、`_dw*` 等資料夾 |
| 2026-11-26 | 全域技能 | role-coder-for-test(§1 測試是規格之翻譯) | 驗證「失敗點之後不得搬移」類缺陷時,選用之故障注入須先確認不會同時破壞受測流程之其他步驟:本輪首版以「使 `fdDwAttime` 之路徑為檔案」模擬下載後之計算失敗,於修前碼亦為綠(builder 自身之結束同步先失敗而根本未執行搬移),改以「於下載完成事件當下刪除暫存夾內一檔」才於修前碼轉紅。建議於技能補「修前紅須檢查紅在預期之原因上,而非故障注入點旁路了被測邏輯」 | 本輪以修前碼對照之紅綠紀錄(`WDwdataFtp … hash階段失敗` 兩案) |
| 2026-11-27 | 自有套件 | wsemi(承接第 1 列) | 第 1 列之建議已落實:wsemi 1.9.82 公開 `getOptReader(tag, opt)`,本庫已改用並刪除 `src/_optReader.mjs`。與自寫版之差異(`funLog` 第 2 引數之 `fn` 為整個 tag、去重表與 wsemi 內部共用)已寫入 R-DL-09、README 與 JSDoc;無需 wsemi 再調整 | `sgud/rule/rulebook.md` R-DL-09;`test/unit-optReader.test.mjs` |
| 2026-11-28 | 全域技能 | role-coder-for-test(§1 測試是規格之翻譯) | 相依套件改變行為時,紅案名單不等於須改清單:斷言寬鬆之舊案(例如只斷言「未全部搬入」)於新行為下照綠,案名與註解仍寫舊行為。建議補一條:升版改變行為時,另以舊行為之字眼(略過、中止、取消事件名等)掃測試、註解與文件,逐案改為精確斷言並放入能區分新舊行為之項(失敗項之後再放一個會成功之項) | 本輪升排程器後 3 案紅;同組「新增檔處理失敗」3 案仍綠但案名與斷言皆屬舊行為(`test/unit-downloadFail.test.mjs`;改前全套 87 綠 3 紅) |
| 2026-11-28 | 自有套件 | wsemi(`fsTaskCp`)、w-data-scheduler | 任務清單檔寫入失敗被靜默吞掉:`fsTaskCp` 之 `set`／`remove` 於寫入失敗時不拋錯,w-data-scheduler 因此把該項列入 `success`,其「函數成功而任務狀態更新失敗列於 `failed`」只在序列化或刪除標記檔失敗時成立。建議由套件端裁定:`set`／`remove` 回報寫入失敗,或於排程器文件寫明此範圍。本庫之搬移依 `success` 判定,不受任務清單檔影響比對基準(預設基準為 `fdDwStorage`) | wsemi 1.9.83 實跑:以資料夾占住 `fpHash.json` 路徑,`set`、`remove` 皆未拋錯而 `get` 回空字串;讀碼 `fsTaskCp.mjs` 之 `_writeKpOb` 以空 `catch` 包住寫檔 |
| 2026-11-29 | 自有套件 | w-ftp | 建議對外提供「伺服器回報之名稱可否原樣存為本機資料夾內之單一檔案」之檢查(公開函數或具名匯出,含落點核對與大小寫衝突分類),供自行以 `ls` 名稱組本機路徑之使用端重用。本庫因未對外提供而於 `src/chkServerName.mjs` 另行實作(反斜線一項收嚴),兩份判準日後可能分歧 | `src/chkServerName.mjs`;`sgud/rule/rulebook.md` R-SN-01～05 |
| 2026-11-29 | 自有套件 | wsemi | 有一項與資料夾同步函數有關之回報,本輪交主控;修好前不寫入公開庫 | 本輪回報 |
| 2026-11-29 | 自有套件 | wsemi(`fsRenameFile`) | 不分大小寫之檔案系統(Windows)上,僅大小寫不同之改名被拒(`fpNew` 視為已存在),呼叫端只能改用 `fs.renameSync`。建議於目標與來源指向同一檔時放行 | 本輪實跑(wsemi 1.9.84):`invalid fpNew: must not already exist`,同一案例 `fs.renameSync` 成功 |
| 2026-11-29 | 自有套件 | wsemi(`fsTaskCp`,承接 2026-11-28 該列) | 名稱 `__proto__` 之任務紀錄不被儲存(以一般物件為索引),`get` 回物件而非空字串;`timeToleranceRemove>0` 時排程器之刪除標記可能永不釋放(此推論僅讀碼,未實跑) | 本輪實跑:`set('__proto__', …)` 後檔內無該鍵、`get` 型別為 `object` |
| 2026-11-29 | 自有套件 | w-dwdata-builder | `fdDwCurrent` 以 `<id>.json` 一檔一項,不分大小寫之檔案系統上僅大小寫不同之兩個 id 共用一檔(檔名保留舊者、內容為後寫者);以 `fdDwCurrent` 為比對基準之使用端於改大小寫且刪除任務失敗時,之後不再比對出該刪除 | 本輪實跑:檔名 `Data.txt.json`、內容 `id` 為 `data.txt`;後段為讀碼推得 |
| 2026-11-29 | 自有套件 | w-ftp | `syncToLocal` 之大小寫衝突判定以逐字元轉小寫為鍵,部分字元(如 `K` 與 U+212A)於 NTFS 實為兩個檔,會被一併拒收(收嚴方向,無資料風險);本庫同判準 | 本輪實跑:Windows 上 `realpath` 對 U+212A 回 ENOENT 而 `K` 指向 `k.txt` |
| 2026-11-29 | 全域技能 | role-coder-for-test(§1、§10) | 「僅大小寫不同／同名認定」類缺陷,建議在技能或其參考補一條:以字串轉換為同一性鍵之作法只可用於收嚴方向(拒收),用於「把新資料併到既有資料」須以資料所在系統之實際認定(檔案系統、資料庫排序規則)並備誤併案例測試 | 本輪初版以轉小寫鍵併檔,獨立複審以 `K`／U+212A 指出會覆寫他檔 |
| 2026-11-29 | 自有套件 | 同類下載建構套件、w-data-scheduler | 各有一項與主鍵值用於本機路徑有關之回報,本輪交主控;修好前不寫入公開庫 | 本輪回報 |
| 2026-11-29 | 全域技能 | role-command-windows(路徑與檔案 I/O) | 建議補一條:以改名取代既有檔(先寫暫存再 `rename`)於 Windows 上,目標唯讀、被其他控制代碼開啟、或目標為資料夾時皆回 `EPERM`;原「清空後寫入」之作法會順帶移除唯讀檔,改為先寫後換時須先設可寫,否則該檔每次失敗 | 本輪沙盒實跑(Node 24、NTFS);`src/WDwdataFtp.mjs` `setWritable`、`renameReplace` |
| 2026-11-29 | 全域技能 | role-coder-for-test(§5、§9.3 另一配置) | 套件之 CI 跑 Linux 而開發機為 Windows 時,建議列為交付前之第二配置:儲存庫唯讀掛載、容器內複製 `src`／`test` 以連結指向掛載之 `node_modules`(依賴純 JS 者可行);本輪以此作法發現 2 案於 Linux 一直失敗(已發布版本亦同) | 本輪容器實跑 |
| 2026-11-29 | 全域技能 | role-coder-for-test(§10 變異驗證) | 對「路徑或名稱檢查」類程式做修前紅與變異時,建議補一條:測試目標一律指向沙盒內(絕對路徑亦以沙盒路徑組成),目標資料夾須深至相對名稱上溯仍在沙盒內;防護有多層者,單一變異只拿掉一層,不得組合出全無防護之變異;跑前後比對沙盒外之目錄清單。否則變異碼或修前版會在沙盒外寫入或刪除 | `sgud/proc/process.md` §1;本輪 54 項變異與修前紅之作法 |
| 2026-11-29 | 全域技能 | role-coder-for-test(§5、§9) | 模擬協定錯誤回覆之假伺服器(控制連線與資料連線分開者),回覆錯誤並關閉資料監聽前須先等對端之資料連線已被接受;否則 Linux 上尚在佇列之連線被重置,客戶端先收到連線重置而非回覆文字,Windows 上照過,成為只在 CI 平台失敗之案。建議補一條 | `test/lib/fakeFtpServer.mjs` `failRetr425`;Linux 容器以插一行記錄之假伺服器跑 3 次皆 `dataConnAccepted=false` |
| 2026-11-29 | 全域技能 | role-command-windows(§2.5) | 中斷或當機後檢查檔案是否半寫(含 NUL 位元組):Git Bash 之 `grep -aP` 以 `\x00` 為樣式在非 UTF-8 locale 報 `-P supports only unibyte and UTF-8 locales`,搜尋工具亦不收 `\x00`;建議補一條以 node 讀檔判定 `includes(0)` | 本輪實跑 |
| 2026-11-29 | 自有套件 | wsemi、同類下載建構套件 | 有一項與資料夾判定及預設刪除函數有關之回報,本輪交主控;修好前不寫入公開庫 | 本輪回報 |
| 2026-11-29 | 自有套件 | w-dwdata-builder | `emitWarn` 呼叫 `srLog.warn` 只以 `try` 包住同步拋錯,回傳之 Promise 被 reject 仍成為未處理之 rejection(事件 `move-data-to-current`);建議比照 w-data-scheduler 之 `callSrLog` | 本輪實跑(builder 1.1.47、scheduler 1.0.79):同一輪 `fail-items-stage-main` 之 reject 已接住、`move-data-to-current` 未接住 |
| 2026-11-29 | 自有套件 | wsemi(建議收錄) | 「呼叫使用端紀錄函數,同步拋錯與 thenable 之 reject 皆接住、失敗時交呼叫端提示」之同一邏輯已有兩份(w-data-scheduler `callSrLog`、本庫 `genCallSrLog`),建構器若比照即第三份;wsemi 內部亦有兩處類似寫法(`getTrace`、警告出口)。建議評估公開一個共用函數 | `src/genCallSrLog.mjs`;`sgud/rule/rulebook.md` R-LOG-01 |
| 2026-11-29 | 全域技能 | role-coder-for-test(§6.3 或 §8) | 測「使用端回呼之 reject 不得成為未處理之 rejection」類缺陷,建議補一條:以子行程跑、自行記錄 `unhandledRejection` 與例外後回報;另「回傳 thenable」之案對舊寫法不會變紅(無人呼叫其 `then`),須以失敗提示之可觀察輸出為鑑別 | `test/unit-srLogFail.test.mjs`、`test/lib/srLogFailChild.mjs`;改前 22 案 14 紅,thenable 之整輪 4 案改前即綠 |
