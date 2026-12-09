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
            if rel_parts[0] in {".git", "tests"}:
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

    def test_frontend_i18n_bundles_and_lang_switcher(self):
        i18n_dir = ANALYZER_DIR / "i18n"
        expected_langs = {
            "zh-tw", "zh-cn", "de-de", "en-us", "es-es", "fr-fr", "id-id",
            "ja-jp", "ko-kr", "pt-pt", "ru-ru", "th-th", "vi-vn",
        }
        self.assertTrue(i18n_dir.is_dir(), "缺少 sunbringer_analyzer/i18n/")

        json_files = {p.stem for p in i18n_dir.glob("*.json")}
        self.assertEqual(json_files, expected_langs, "i18n 語系包應恰為 13 語")
        py_files = [
            p for p in ANALYZER_DIR.rglob("*.py")
            if p.relative_to(ROOT).parts[0] not in {".git", "tests"}
        ]
        self.assertEqual(py_files, [], "sunbringer_analyzer/ 底下嚴禁 .py 檔")

        for lang in expected_langs:
            bundle = json.loads((i18n_dir / f"{lang}.json").read_text(encoding="utf-8"))
            self.assertEqual(bundle.get("lang"), lang, f"[{lang}] bundle.lang 不符")
            self.assertTrue(str(bundle.get("nativeName", "")).strip(), f"[{lang}] nativeName 為空")
            ui = bundle.get("ui", {})
            self.assertTrue(isinstance(ui, dict) and len(ui) > 0, f"[{lang}] ui 區段為空")
            terms = bundle.get("terms", {})
            self.assertEqual(len(terms.get("discSets", {})), 32, f"[{lang}] discSets 應有 32 套")
            for stat_key in ("crit_rate", "crit_dmg", "def_pct", "pen_flat", "energy_regen"):
                val = terms.get("stats", {}).get(stat_key, "")
                text = val.get(lang, "") if isinstance(val, dict) else val
                self.assertTrue(
                    str(text).strip(),
                    f"[{lang}] 缺核心詞條 {stat_key}",
                )

        index_html = (ANALYZER_DIR / "index.html").read_text(encoding="utf-8")
        self.assertIn('id="btn-lang-toggle"', index_html, "index.html 缺語系切換按鈕")
        self.assertIn('id="lang-menu"', index_html, "index.html 缺語系浮動選單")
        self.assertNotIn("fonts.googleapis.com", index_html)

        app_js = (ANALYZER_DIR / "js" / "app.js").read_text(encoding="utf-8")
        i18n_js = (ANALYZER_DIR / "js" / "i18n.js").read_text(encoding="utf-8")
        for js_name, content in (("app.js", app_js), ("i18n.js", i18n_js)):
            self.assertNotIn("fetch('/", content, f"{js_name} 不可使用 / 開頭絕對路徑 fetch")
            self.assertNotIn('fetch("/', content, f"{js_name} 不可使用 / 開頭絕對路徑 fetch")
        self.assertIn("./i18n/", i18n_js, "i18n.js 應以相對路徑載入語系包")

    def test_theme_toggle_and_dropzone_recursion_guards(self):
        index_html = (ANALYZER_DIR / "index.html").read_text(encoding="utf-8")
        self.assertIn("document.documentElement.style.colorScheme", index_html)
        self.assertIn('id="storage-error-banner"', index_html)

        app_js = (ANALYZER_DIR / "js" / "app.js").read_text(encoding="utf-8")
        self.assertIn("document.documentElement.style.colorScheme", app_js)
        self.assertIn("if (e.target === fileInput) return;", app_js)

    def test_icon_fallback_does_not_override_wheel_positioning(self):
        styles_css = (ANALYZER_DIR / "styles.css").read_text(encoding="utf-8")
        # .icon-fallback must not set position: relative, which breaks absolute-positioned .wheel-node / .wheel-center
        self.assertIsNone(
            re.search(r"\.icon-fallback\s*\{[^}]*position\s*:\s*relative", styles_css),
            ".icon-fallback 不可設 position: relative，否則會覆蓋輪盤絕對定位",
        )
        self.assertIn(".wheel-node.icon-fallback::before", styles_css)

        cfg = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
        for s in cfg.get("discSets", []):
            icon_path = ANALYZER_DIR / "assets" / "icons" / "discs" / f"{s['id']}.png"
            self.assertTrue(icon_path.is_file(), f"缺少驅動盤圖標: {icon_path.relative_to(ROOT)}")
        for w in cfg.get("weapons", []):
            icon_path = ANALYZER_DIR / "assets" / "icons" / "w_engines" / f"{w['id']}.png"
            self.assertTrue(icon_path.is_file(), f"缺少音擎圖標: {icon_path.relative_to(ROOT)}")


if __name__ == "__main__":
    unittest.main()
