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

test('index.html 使用 #agent-switcher、已移除 #agent-select 並帶 CSS/JS 版號與新控制項', () => {
  assert.equal(indexHtml.includes('id="agent-switcher"'), true, 'index.html 必須包含 id="agent-switcher"');
  assert.equal(indexHtml.includes('id="agent-select"'), false, 'index.html 不得殘留 id="agent-select"');
  assert.equal(indexHtml.includes('styles.css?v=7'), true, 'index.html 必須帶 styles.css?v=7');
  assert.equal(indexHtml.includes('js/app.js?v=10'), true, 'index.html 必須帶 js/app.js?v=10');
  assert.equal(indexHtml.includes('id="btn-load-samples"'), true, 'index.html 必須包含 id="btn-load-samples"');
  assert.equal(indexHtml.includes('id="btn-remove-samples"'), true, 'index.html 必須包含 id="btn-remove-samples"');
  assert.equal(indexHtml.includes('id="topbar-collapsible"'), true, 'index.html 必須包含 id="topbar-collapsible"');
  assert.equal(indexHtml.includes('id="target-cr-tooltip-label"'), true, 'index.html 必須包含 id="target-cr-tooltip-label"');
});

test('app.js 與 styles.css 具備體系分組切換器、M1/M2 前置聯動、動態屬性與焙茶拿鐵淺色底色', () => {
  assert.equal(appJs.includes('removeSampleDiscs'), true, 'app.js 必須包含 removeSampleDiscs');
  assert.equal(appJs.includes('initTopbarAutoCollapse'), true, 'app.js 必須包含 initTopbarAutoCollapse');
  assert.equal(appJs.includes('ARCHETYPE_GROUP_ORDER'), true, 'app.js 必須包含 ARCHETYPE_GROUP_ORDER');
  assert.equal(appJs.includes('agent-group-label'), true, 'app.js 必須包含 .agent-group-label');
  assert.equal(appJs.includes('agent-group-trigger'), true, 'app.js 必須包含 .agent-group-trigger');
  assert.equal(appJs.includes('agent-popover'), true, 'app.js 必須包含 .agent-popover');
  assert.equal(appJs.includes('closeAgentPopover'), true, 'app.js 必須包含 closeAgentPopover');
  assert.equal(appJs.includes('def?.requires'), true, 'app.js 必須實作 M1/M2 requires 前置聯動');
  assert.equal(appJs.includes("archKey === 'sharp' && state.options.set4Id === '34200'"), true, 'app.js 必須隔離鋒御 34200 註記');
  assert.equal(stylesCss.includes('.agent-group'), true, 'styles.css 必須包含 .agent-group');
  assert.equal(stylesCss.includes('.agent-group-trigger'), true, 'styles.css 必須包含 .agent-group-trigger');
  assert.equal(stylesCss.includes('.agent-popover'), true, 'styles.css 必須包含 .agent-popover');
  assert.equal(stylesCss.includes('.topbar.is-collapsed'), true, 'styles.css 必須包含 .topbar.is-collapsed');
  assert.equal(stylesCss.includes('#efe2cc'), true, 'styles.css 必須包含焙茶拿鐵淺色底色 #efe2cc');
});

test('七角色設定檔職業、基準與無跨職業殘留檢查', () => {
  const registry = JSON.parse(fs.readFileSync(path.join(rootDir, 'config', 'registry.json'), 'utf8'));
  assert.equal(registry.agents.length, 7);
  assert.deepEqual(
    registry.agents.map((a) => a.id),
    ['1601-sunbringer', '1611-claret', '1431-ye-shunguang', '1631-severian', '1591-sigrid', '1551-pyrois', '1371-yixuan']
  );

  const sunbringerRaw = fs.readFileSync(path.join(rootDir, 'config', 'agents', '1601-sunbringer.json'), 'utf8');
  const claretCfg = JSON.parse(fs.readFileSync(path.join(rootDir, 'config', 'agents', '1611-claret.json'), 'utf8'));
  const yeCfg = JSON.parse(fs.readFileSync(path.join(rootDir, 'config', 'agents', '1431-ye-shunguang.json'), 'utf8'));
  const sevCfg = JSON.parse(fs.readFileSync(path.join(rootDir, 'config', 'agents', '1631-severian.json'), 'utf8'));
  const sigCfg = JSON.parse(fs.readFileSync(path.join(rootDir, 'config', 'agents', '1591-sigrid.json'), 'utf8'));
  const pyrCfg = JSON.parse(fs.readFileSync(path.join(rootDir, 'config', 'agents', '1551-pyrois.json'), 'utf8'));
  const yixuanCfg = JSON.parse(fs.readFileSync(path.join(rootDir, 'config', 'agents', '1371-yixuan.json'), 'utf8'));

  assert.equal(sunbringerRaw.includes('羅賓'), false, '1601-sunbringer.json 不得包含羅賓');
  assert.equal(claretCfg.agent.elementKey, 'elec');
  assert.equal(claretCfg.fourPieceOptions.includes('34300'), false, '克拉蕾不得列入星之碑 4pc');
  assert.equal(claretCfg.twoPieceOptions.includes('34300'), true, '克拉蕾 2pc 必須包含星之碑 34300');
  assert.equal(yeCfg.agent.coreInDmg, 0.25);
  assert.equal(yeCfg.agent.coreDefIgnore, 0);
  assert.equal(sevCfg.agent.critRateToInAtkFlat.perPct, 8.5);
  assert.equal(sigCfg.agent.coreInCritRate, 0.66);
  assert.equal(pyrCfg.agentOptions[0].defaultEnabled, true, '佩洛伊斯 M1 必須預設開啟');
  assert.equal(yixuanCfg.agentOptions.length, 2, '儀玄必須包含 M1/M2');
  assert.equal(yixuanCfg.twoPieceOptions.some((o) => o.setId === '33700'), true, '儀玄 2pc 必須包含雪兔夢遊仙境 33700');
  assert.equal(yixuanCfg.weapons.some((w) => w.id === '14102' || w.id === '13012'), false);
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
