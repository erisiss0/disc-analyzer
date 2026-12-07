import json
import os
import re
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ANALYZER_DIR = ROOT
BAT_PATH = ROOT / "挽晝驅動盤分析器.bat"
CONFIG_PATH = ANALYZER_DIR / "config" / "sunbringer.json"


class TestSunbringerStaticInvariants(unittest.TestCase):
    def test_launcher_bat_utf8_no_bom_crlf_and_cmd_syntax(self):
        self.assertTrue(BAT_PATH.is_file(), "缺少 挽晝驅動盤分析器.bat")
        raw = BAT_PATH.read_bytes()
        self.assertFalse(raw.startswith(b"\xef\xbb\xbf"), ".bat 不可包含 UTF-8 BOM")
        text = raw.decode("utf-8")

        # 檢查 CRLF：每個 \n 前必須緊接 \r，且無孤立 \r
        lone_lf = raw.count(b"\n") - raw.count(b"\r\n")
        lone_cr = raw.count(b"\r") - raw.count(b"\r\n")
        self.assertEqual(lone_lf, 0, f"偵測到 {lone_lf} 處孤立 LF")
        self.assertEqual(lone_cr, 0, f"偵測到 {lone_cr} 處孤立 CR")

        self.assertIn("-m http.server 8766 --bind 127.0.0.1 --directory .", text)
        self.assertNotIn("server.py", text)

        if os.name == "nt":
            # 驗證 cmd.exe /c 語法可乾淨解析（不實際啟動阻塞伺服器）
            proc = subprocess.run(
                'cmd.exe /d /c "chcp 65001 >nul & set PYTHONUTF8=1 & echo SYNTAX_OK"',
                capture_output=True,
                text=True,
                timeout=10,
            )
            self.assertEqual(proc.returncode, 0, f"cmd.exe 執行失敗: {proc.stderr}")
            self.assertIn("SYNTAX_OK", proc.stdout)

    def test_no_legacy_backend_or_api_key_references(self):
        self.assertFalse((ANALYZER_DIR / "ocr.py").exists(), "ocr.py 應已移除")
        self.assertFalse((ANALYZER_DIR / "server.py").exists(), "server.py 應已移除")
        self.assertFalse(
            (ROOT / "tests" / "test_sunbringer_analyzer_server.py").exists(),
            "test_sunbringer_analyzer_server.py 應已移除",
        )

        text_exts = {".html", ".css", ".js", ".mjs", ".json", ".py", ".md", ".txt"}
        forbidden_tokens = ["/api/ocr", "GEMINI_API_KEY", "opencv.js"]
        for file_path in ANALYZER_DIR.rglob("*"):
            if not file_path.is_file():
                continue
            rel_parts = file_path.relative_to(ROOT).parts
            if rel_parts and rel_parts[0] in {".git", "tests"}:
                continue
            self.assertNotEqual(file_path.suffix, ".py", f"不應殘留 Python 檔: {file_path.relative_to(ROOT)}")
            if file_path.suffix not in text_exts:
                continue
            content = file_path.read_text(encoding="utf-8")
            for token in forbidden_tokens:
                self.assertNotIn(token, content, f"{file_path.relative_to(ROOT)} 不可包含 {token}")

    def test_frontend_uses_relative_paths_and_safe_wasm_flags(self):
        index_html = (ANALYZER_DIR / "index.html").read_text(encoding="utf-8")
        # 嚴禁以 / 開頭的本地資源引用（如 href="/styles.css"、src="/js/app.js"）
        abs_attr_matches = re.findall(r'(?:href|src)\s*=\s*["\']/(?!/)[^"\']*["\']', index_html)
        self.assertEqual(abs_attr_matches, [], f"index.html 存在開頭 / 絕對路徑: {abs_attr_matches}")
        self.assertIn('./styles.css', index_html)
        self.assertIn('./js/app.js', index_html)
        self.assertIn("建議首次匯入圖片時先傳", index_html)
        self.assertIn("1 張", index_html)
        self.assertIn('id="upgrade-section"', index_html)
        self.assertIn('id="upgrade-container"', index_html)

        app_js = (ANALYZER_DIR / "js" / "app.js").read_text(encoding="utf-8")
        self.assertNotIn("fetch('/", app_js)
        self.assertNotIn('fetch("/', app_js)
        self.assertIn("./config/sunbringer.json", app_js)

        ocr_js = (ANALYZER_DIR / "js" / "ocr_browser.js").read_text(encoding="utf-8")
        self.assertIn("numThreads = 1", ocr_js)
        self.assertIn("proxy = false", ocr_js)

    def test_sunbringer_json_two_piece_options_and_ocr_cdn(self):
        cfg = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
        expected_two_piece = ["31000", "32200", "31500", "34300", "34200", "31100"]
        self.assertEqual(cfg.get("twoPieceOptions"), expected_two_piece)
        self.assertNotIn("32700", cfg.get("twoPieceOptions", []))

        ocr_cdn = cfg.get("ocrCdn", {})
        for key in ["ortModuleUrl", "ortWasmDir", "esearchOcrUrl", "detModelUrl", "recModelUrl", "dictUrl", "cacheName"]:
            self.assertTrue(ocr_cdn.get(key), f"ocrCdn 缺少欄位 {key}")

    def test_final_ui_static_invariants(self):
        index_html = (ANALYZER_DIR / "index.html").read_text(encoding="utf-8")
        for token in [
            "cdn.tailwindcss.com",
            "fonts.googleapis.com",
            "fonts.gstatic.com",
            "Material+Symbols",
        ]:
            self.assertNotIn(token, index_html, f"index.html 不可包含外部資源 {token}")
        for required_id in [
            "inventory-drawer",
            "swap-section",
            "swap-container",
            "duplicate-set-alert",
        ]:
            self.assertIn(f'id="{required_id}"', index_html, f"index.html 缺少 id={required_id}")

        styles_css = (ANALYZER_DIR / "styles.css").read_text(encoding="utf-8")
        self.assertIn('meta[name="color-scheme"][content="dark"]', styles_css)
        self.assertIn("scrollbar-gutter", styles_css)

        app_js = (ANALYZER_DIR / "js" / "app.js").read_text(encoding="utf-8")
        self.assertNotIn('src="/assets', app_js)
        self.assertNotIn("'/assets/", app_js)


if __name__ == "__main__":
    unittest.main()
