# 挽晝驅動盤分析器

> **線上版網址**：[https://erisiss0.github.io/disc-analyzer/](https://erisiss0.github.io/disc-analyzer/)

```text
https://erisiss0.github.io/disc-analyzer/
```

《絕區零》S 級鋒御／燎源角色「挽晝」（Lv.60 單人穩定軸）專用的純前端驅動盤辨識與配裝最佳化工具。

## 功能特色

- **瀏覽器本地 OCR（PP-OCRv4 + ONNX Runtime Web WASM 單執行緒）**
  - 免 API Key、無需後端、截圖不上傳伺服器（首次辨識自動下載約 15 MB 模型並快取於瀏覽器）。
  - 支援多張截圖拖曳匯入、點擊選檔與全頁 `Ctrl+V` 連貼，並支援重複盤自動偵測。
- **4+2 精確窮舉與目標滿暴線試算**
  - 支援專武《蜃炎夢火》、克拉蕾專武《猩紅渴望》、大月卡《血髓秘匣》（精 1～5）。
  - 自動計算目標局外滿暴線（含初始暴傷轉化）與暴率溢出截斷，列出 Top 3 最佳 4+2 配裝。
- **換套刷盤門檻反推與提升優先度診斷**
  - 提供各槽位驅動盤重刷與提升優先度診斷，快速鎖定最有投資報酬率的部位。
  - 自動反推換套所需副詞條門檻，協助評估刷盤收益。
  - 支援盤庫 JSON 匯出／匯入備份、手動建盤微調與明暗主題切換。

## 本機啟動方式

- **Windows**：雙擊根目錄的 `挽晝驅動盤分析器.bat`，自動以本機伺服器開啟瀏覽器（`http://127.0.0.1:8766/`）。
- **其他平台／指令列**：於專案根目錄執行：

```bash
python -m http.server 8766 --bind 127.0.0.1
```

## 測試

```bash
node tests/test_sunbringer_analyzer_engine.mjs
node tests/test_sunbringer_disc_parser.mjs
python tests/test_sunbringer_static.py
```
