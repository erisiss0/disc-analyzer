# 絕區零驅動盤分析器 / ZZZ Drive Disc Analyzer

> **線上版網址 / Live demo**：[https://erisiss0.github.io/disc-analyzer/](https://erisiss0.github.io/disc-analyzer/)

```text
https://erisiss0.github.io/disc-analyzer/
```

《絕區零》多角色純前端驅動盤辨識與配裝最佳化工具。支援三大體系共 7 位角色：**挽晝、克拉蕾（鋒御）**、**葉瞬光、賽維里安、希格莉德、佩洛伊斯（強攻）**、**儀玄（命破）**；所有角色共用同一盤庫，但各自保有獨立裝備狀態與最佳化結果，透過頂欄職業浮層即可一鍵切換角色而不需重複鍵入盤庫。

A purely client-side Zenless Zone Zero drive disc analyzer and optimizer for multiple agents. Supports three archetypes and 7 characters: **Sunbringer, Claret (Armorer / 鋒御)**, **Ye Shunguang, Severian, Sigrid, Pyrois (Attack / 強攻)**, and **Yixuan (Rupture / 命破)**. All agents share one disc pool while keeping independent equipment states; switching agents via the topbar archetype popover requires no re-entry.

## 功能特色 / Features

- **4+2 自動窮舉最佳化 / Automatic 4+2 Optimization**
  - 自動枚舉 4+2 配裝並挑選最佳 2 件套效果，列出 Top 3 最佳方案。
- **雙軌有效副詞條 / Dual-Track Effective Substats**
  - 同時評估雙軌有效副詞條，精算目標滿暴線與暴率溢出截斷。
- **角色面板與乘區 / Agent Stats & Damage Multipliers**
  - 依角色體系（鋒御／強攻／命破）計算專屬面板與傷害乘區。
- **6 格裝配輪盤連動 / Six-Slot Equipment Wheel**
  - 直觀輪盤介面，六格裝備狀態即時連動預覽。
- **重刷優先度診斷 / Re-farm Priority Diagnosis**
  - 提供各槽位重刷與提升優先度診斷，快速鎖定最有投資報酬率的部位。
- **換套刷盤門檻反推 / Set-Swap Farming Threshold**
  - 自動反推換套所需副詞條門檻，協助評估刷盤收益。
- **瀏覽器本地 OCR / Local Browser OCR（PP-OCRv4 + ONNX Runtime Web WASM）**
  - 免 API Key、無需後端、截圖不上傳伺服器（首次辨識自動下載模型並快取於瀏覽器）。
  - 支援多張截圖拖曳匯入、點擊選檔與 `Ctrl+V` 連貼，並自動偵測重複盤。
- **13 語系官方翻譯 / 13 Official Localizations**
  - 內建 13 種語言，與官方翻譯 100% 對齊。
- **暖色淺色／深色主題 / Warm Light & Dark Themes**
  - 舒適的暖色淺色與深色主題一鍵切換。
- **一鍵載入／移除測試範例盤 / Sample Discs Toggle**
  - 快速載入或移除範例盤庫，方便體驗與驗證。
- **盤庫備份與無縫遷移 / Backup & Seamless Migration**
  - 支援盤庫 JSON 匯出／匯入備份；舊版（v1 挽晝單角）盤庫會自動無縫遷移至 v2，保留共用盤庫並轉移已裝備狀態與隊友設定。

## 本機啟動方式 / Local Start

- **Windows**：雙擊根目錄的 `ZZZ多角色驅動盤分析器.bat`，自動以本機伺服器開啟瀏覽器（`http://127.0.0.1:8767/`）。
- **其他平台／指令列 / Other platforms / CLI**：於專案根目錄執行 / run from the repository root：

```bash
python -m http.server 8767 --bind 127.0.0.1 --directory .
```
