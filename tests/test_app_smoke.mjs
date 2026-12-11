import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const rootDir = path.resolve('.');
const appJs = fs.readFileSync(path.join(rootDir, 'js', 'app.js'), 'utf8');
const indexHtml = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
const stylesCss = fs.readFileSync(path.join(rootDir, 'styles.css'), 'utf8');

test('app.js 無舊版 sunbringer.json 與未定義 DEFAULT_OPTIONS 殘留', () => {
  assert.equal(appJs.includes('sunbringer.json'), false, 'app.js 不得包含 sunbringer.json');
  assert.equal(/\bDEFAULT_OPTIONS\b/.test(appJs), false, 'app.js 不得包含未定義的 DEFAULT_OPTIONS');
});

test('app.js 具備多角色與雙設定檔接線函式', () => {
  for (const token of [
    'config/registry.json',
    'config/discs.json',
    'renderAgentSwitcher',
    'renderTeammateControls',
  ]) {
    assert.equal(appJs.includes(token), true, `app.js 必須包含 ${token}`);
  }
});

test('app.js 已清除單角殘留並接通必要匯入', () => {
  for (const forbidden of [
    'CONFIG.weapons',
    'CONFIG?.agent',
    'disc.equipped',
    'cur[sub.id]',
    'sub.label || sub.id',
  ]) {
    assert.equal(appJs.includes(forbidden), false, `app.js 不得殘留 ${forbidden}`);
  }
  assert.equal(appJs.includes('computeDiscSubstatMeta'), true, 'app.js 必須匯入 computeDiscSubstatMeta');
  assert.equal(appJs.includes('getTermAgent'), true, 'app.js 必須匯入 getTermAgent');
});

test('index.html 使用 #agent-switcher、已移除 #agent-select 並帶 CSS 版號與新控制項', () => {
  assert.equal(indexHtml.includes('id="agent-switcher"'), true, 'index.html 必須包含 id="agent-switcher"');
  assert.equal(indexHtml.includes('id="agent-select"'), false, 'index.html 不得殘留 id="agent-select"');
  assert.equal(indexHtml.includes('styles.css?v=5'), true, 'index.html 必須帶 styles.css?v=5');
  assert.equal(indexHtml.includes('js/app.js?v=7'), true, 'index.html 必須帶 js/app.js?v=7');
  assert.equal(indexHtml.includes('id="btn-load-samples"'), true, 'index.html 必須包含 id="btn-load-samples"');
  assert.equal(indexHtml.includes('id="btn-remove-samples"'), true, 'index.html 必須包含 id="btn-remove-samples"');
  assert.equal(indexHtml.includes('id="topbar-collapsible"'), true, 'index.html 必須包含 id="topbar-collapsible"');
  assert.equal(indexHtml.includes('id="target-cr-tooltip-label"'), true, 'index.html 必須包含 id="target-cr-tooltip-label"');
});

test('app.js 與 styles.css 具備範例盤移除、頂部自動收合與焙茶拿鐵淺色底色', () => {
  assert.equal(appJs.includes('removeSampleDiscs'), true, 'app.js 必須包含 removeSampleDiscs');
  assert.equal(appJs.includes('initTopbarAutoCollapse'), true, 'app.js 必須包含 initTopbarAutoCollapse');
  assert.equal(stylesCss.includes('.topbar.is-collapsed'), true, 'styles.css 必須包含 .topbar.is-collapsed');
  assert.equal(stylesCss.includes('#efe2cc'), true, 'styles.css 必須包含焙茶拿鐵淺色底色 #efe2cc');
});

test('三角色設定檔校準檢查（無羅賓/琉音/鋼鐵肉墊/幻變魔方殘留）', () => {
  const sunbringerRaw = fs.readFileSync(path.join(rootDir, 'config', 'agents', '1601-sunbringer.json'), 'utf8');
  const yeRaw = fs.readFileSync(path.join(rootDir, 'config', 'agents', '1431-ye-shunguang.json'), 'utf8');
  const yixuanRaw = fs.readFileSync(path.join(rootDir, 'config', 'agents', '1371-yixuan.json'), 'utf8');

  assert.equal(sunbringerRaw.includes('羅賓'), false, '1601-sunbringer.json 不得包含羅賓');

  assert.equal(yeRaw.includes('zhao'), true);
  assert.equal(yeRaw.includes('sunna'), true);
  assert.equal(yeRaw.includes('14138'), true);
  assert.equal(yeRaw.includes('dialyn'), false);
  assert.equal(yeRaw.includes('14102'), false);

  assert.equal(yixuanRaw.includes('13019'), true);
  assert.equal(yixuanRaw.includes('13014'), true);
  assert.equal(yixuanRaw.includes('agentOptions'), true);
  assert.equal(yixuanRaw.includes('14102'), false);
  assert.equal(yixuanRaw.includes('13012'), false);
});

test('焙茶拿鐵淺色主題轉正、Atkinson Hyperlegible Next 字體與分流測試清理驗收', () => {
  assert.equal(fs.existsSync(path.join(rootDir, 'styles_variant_hc.css')), false, 'styles_variant_hc.css 必須已刪除');
  assert.equal(fs.existsSync(path.join(rootDir, 'styles_variant_hc_warm.css')), false, 'styles_variant_hc_warm.css 必須已刪除');

  assert.equal(indexHtml.includes('Atkinson+Hyperlegible+Next'), true, 'index.html 必須載入 Atkinson+Hyperlegible+Next');
  assert.equal(indexHtml.includes('btn-variant-toggle'), false, 'index.html 不得殘留 btn-variant-toggle');
  assert.equal(indexHtml.includes('styles_variant_hc'), false, 'index.html 不得殘留 styles_variant_hc');
  assert.equal(indexHtml.includes('uiVariant'), false, 'index.html 不得殘留 uiVariant');

  assert.equal(appJs.includes('initUiVariantControls'), false, 'app.js 不得殘留 initUiVariantControls');
  assert.equal(appJs.includes('uiVariant'), false, 'app.js 不得殘留 uiVariant');

  assert.equal(stylesCss.includes('Atkinson Hyperlegible Next'), true, 'styles.css 必須包含 Atkinson Hyperlegible Next');
  assert.equal(stylesCss.includes('#efe2cc'), true, 'styles.css 必須包含焙茶拿鐵底色 #efe2cc');
  assert.equal(stylesCss.includes('.build-tab.is-active .badge-warn'), true, 'styles.css 必須包含 .build-tab.is-active .badge-warn');
  assert.equal(stylesCss.includes('#111318'), true, 'styles.css 深色端底色 #111318 必須維持不變');
});
