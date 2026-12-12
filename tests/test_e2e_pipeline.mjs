import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  analyzeUpgradePriorities,
  computeDiscSubstatMeta,
  computeEffectiveSubstats,
  computeSwapSubstatTargets,
  findTopBuilds,
} from '../js/optimizer_core.js';
import { getTermAgent, initI18n } from '../js/i18n.js';
import { validateDisc } from '../js/validator.js';

const discsCfg = JSON.parse(fs.readFileSync('config/discs.json', 'utf8'));
const registry = JSON.parse(fs.readFileSync('config/registry.json', 'utf8'));

function loadAgentConfig(agentId) {
  const entry = registry.agents.find((a) => a.id === agentId);
  assert.ok(entry, `Missing registry entry for ${agentId}`);
  const relPath = entry.configPath.replace(/^\.\//, '');
  return JSON.parse(fs.readFileSync(path.join('.', relPath), 'utf8'));
}

function makeDisc(id, setId, slot, mainType, mainValue, substats) {
  return {
    id,
    isDisc: true,
    setId,
    slot,
    rank: 'S',
    level: 15,
    mainStat: { type: mainType, value: mainValue },
    substats,
    source: 'manual',
  };
}

const sharedInventory = [
  // 34300 (slots 1, 3, 4, 5 fire_dmg)
  makeDisc('d_34300_1', '34300', 1, 'hp_flat', 2200, [
    { type: 'crit_rate', value: 4.8 },
    { type: 'crit_dmg', value: 9.6 },
    { type: 'def_pct', value: 4.8 },
    { type: 'atk_pct', value: 3 },
  ]),
  makeDisc('d_34300_3', '34300', 3, 'def_flat', 184, [
    { type: 'crit_rate', value: 7.2 },
    { type: 'crit_dmg', value: 9.6 },
    { type: 'def_pct', value: 4.8 },
    { type: 'hp_pct', value: 3 },
  ]),
  makeDisc('d_34300_4', '34300', 4, 'def_pct', 48, [
    { type: 'crit_rate', value: 7.2 },
    { type: 'crit_dmg', value: 9.6 },
    { type: 'atk_pct', value: 3 },
    { type: 'hp_flat', value: 112 },
  ]),
  makeDisc('d_34300_5', '34300', 5, 'fire_dmg', 30, [
    { type: 'crit_rate', value: 4.8 },
    { type: 'crit_dmg', value: 9.6 },
    { type: 'def_pct', value: 9.6 },
    { type: 'def_flat', value: 15 },
  ]),

  // 33500 (slots 2, 4, 5 phys_dmg, 6 atk_pct)
  makeDisc('d_33500_2', '33500', 2, 'atk_flat', 316, [
    { type: 'crit_rate', value: 7.2 },
    { type: 'crit_dmg', value: 9.6 },
    { type: 'atk_pct', value: 6 },
    { type: 'def_pct', value: 4.8 },
  ]),
  makeDisc('d_33500_4', '33500', 4, 'crit_dmg', 48, [
    { type: 'crit_rate', value: 7.2 },
    { type: 'atk_pct', value: 6 },
    { type: 'hp_pct', value: 3 },
    { type: 'def_pct', value: 4.8 },
  ]),
  makeDisc('d_33500_5', '33500', 5, 'phys_dmg', 30, [
    { type: 'crit_rate', value: 7.2 },
    { type: 'crit_dmg', value: 9.6 },
    { type: 'atk_pct', value: 3 },
    { type: 'pen_flat', value: 9 },
  ]),
  makeDisc('d_33500_6', '33500', 6, 'atk_pct', 30, [
    { type: 'crit_rate', value: 7.2 },
    { type: 'crit_dmg', value: 9.6 },
    { type: 'def_pct', value: 4.8 },
    { type: 'hp_flat', value: 112 },
  ]),

  // 34200 (slots 1, 3, 4, 5 elec_dmg) for 1611
  makeDisc('d_34200_1', '34200', 1, 'hp_flat', 2200, [
    { type: 'crit_rate', value: 7.2 },
    { type: 'crit_dmg', value: 9.6 },
    { type: 'def_pct', value: 4.8 },
    { type: 'def_flat', value: 15 },
  ]),
  makeDisc('d_34200_3', '34200', 3, 'def_flat', 184, [
    { type: 'crit_rate', value: 7.2 },
    { type: 'crit_dmg', value: 9.6 },
    { type: 'def_pct', value: 9.6 },
    { type: 'pen_flat', value: 9 },
  ]),
  makeDisc('d_34200_4', '34200', 4, 'crit_rate', 24, [
    { type: 'crit_dmg', value: 14.4 },
    { type: 'def_pct', value: 9.6 },
    { type: 'def_flat', value: 15 },
    { type: 'pen_flat', value: 9 },
  ]),
  makeDisc('d_34200_5', '34200', 5, 'elec_dmg', 30, [
    { type: 'crit_rate', value: 7.2 },
    { type: 'crit_dmg', value: 9.6 },
    { type: 'def_pct', value: 9.6 },
    { type: 'def_flat', value: 15 },
  ]),

  // 33300 (slots 1, 3, 4, 5 wind_dmg) for 1631
  makeDisc('d_33300_1', '33300', 1, 'hp_flat', 2200, [
    { type: 'crit_rate', value: 7.2 },
    { type: 'crit_dmg', value: 9.6 },
    { type: 'atk_pct', value: 6 },
    { type: 'pen_flat', value: 9 },
  ]),
  makeDisc('d_33300_3', '33300', 3, 'def_flat', 184, [
    { type: 'crit_rate', value: 7.2 },
    { type: 'crit_dmg', value: 9.6 },
    { type: 'atk_pct', value: 6 },
    { type: 'atk_flat', value: 19 },
  ]),
  makeDisc('d_33300_4', '33300', 4, 'crit_rate', 24, [
    { type: 'crit_dmg', value: 14.4 },
    { type: 'atk_pct', value: 6 },
    { type: 'atk_flat', value: 19 },
    { type: 'pen_flat', value: 9 },
  ]),
  makeDisc('d_33300_5', '33300', 5, 'wind_dmg', 30, [
    { type: 'crit_rate', value: 7.2 },
    { type: 'crit_dmg', value: 9.6 },
    { type: 'atk_pct', value: 6 },
    { type: 'atk_flat', value: 19 },
  ]),

  // 31400 (slots 1, 3, 4, 5 ice_dmg) for 1591
  makeDisc('d_31400_1', '31400', 1, 'hp_flat', 2200, [
    { type: 'crit_rate', value: 4.8 },
    { type: 'crit_dmg', value: 14.4 },
    { type: 'atk_pct', value: 6 },
    { type: 'atk_flat', value: 19 },
  ]),
  makeDisc('d_31400_3', '31400', 3, 'def_flat', 184, [
    { type: 'crit_rate', value: 2.4 },
    { type: 'crit_dmg', value: 14.4 },
    { type: 'atk_pct', value: 9 },
    { type: 'pen_flat', value: 9 },
  ]),
  makeDisc('d_31400_4', '31400', 4, 'crit_dmg', 48, [
    { type: 'crit_rate', value: 4.8 },
    { type: 'atk_pct', value: 9 },
    { type: 'atk_flat', value: 19 },
    { type: 'pen_flat', value: 9 },
  ]),
  makeDisc('d_31400_5', '31400', 5, 'ice_dmg', 30, [
    { type: 'crit_rate', value: 2.4 },
    { type: 'crit_dmg', value: 14.4 },
    { type: 'atk_pct', value: 9 },
    { type: 'pen_flat', value: 9 },
  ]),

  // 34000 (slots 1, 3, 4, 5 ether_dmg) for 1551
  makeDisc('d_34000_1', '34000', 1, 'hp_flat', 2200, [
    { type: 'crit_rate', value: 7.2 },
    { type: 'crit_dmg', value: 9.6 },
    { type: 'atk_pct', value: 6 },
    { type: 'atk_flat', value: 19 },
  ]),
  makeDisc('d_34000_3', '34000', 3, 'def_flat', 184, [
    { type: 'crit_rate', value: 7.2 },
    { type: 'crit_dmg', value: 9.6 },
    { type: 'atk_pct', value: 6 },
    { type: 'pen_flat', value: 9 },
  ]),
  makeDisc('d_34000_4', '34000', 4, 'crit_dmg', 48, [
    { type: 'crit_rate', value: 7.2 },
    { type: 'atk_pct', value: 9 },
    { type: 'atk_flat', value: 19 },
    { type: 'pen_flat', value: 9 },
  ]),
  makeDisc('d_34000_5', '34000', 5, 'ether_dmg', 30, [
    { type: 'crit_rate', value: 7.2 },
    { type: 'crit_dmg', value: 9.6 },
    { type: 'atk_pct', value: 6 },
    { type: 'pen_flat', value: 9 },
  ]),

  // 33100 (slots 1, 3, 5 ether_dmg, 6 hp_pct)
  makeDisc('d_33100_1', '33100', 1, 'hp_flat', 2200, [
    { type: 'crit_rate', value: 7.2 },
    { type: 'crit_dmg', value: 9.6 },
    { type: 'hp_pct', value: 6 },
    { type: 'atk_pct', value: 3 },
  ]),
  makeDisc('d_33100_3', '33100', 3, 'def_flat', 184, [
    { type: 'crit_rate', value: 4.8 },
    { type: 'crit_dmg', value: 14.4 },
    { type: 'hp_pct', value: 3 },
    { type: 'atk_flat', value: 19 },
  ]),
  makeDisc('d_33100_5', '33100', 5, 'ether_dmg', 30, [
    { type: 'crit_rate', value: 7.2 },
    { type: 'crit_dmg', value: 9.6 },
    { type: 'hp_pct', value: 6 },
    { type: 'pen_flat', value: 9 },
  ]),
  makeDisc('d_33100_6', '33100', 6, 'hp_pct', 30, [
    { type: 'crit_rate', value: 7.2 },
    { type: 'crit_dmg', value: 9.6 },
    { type: 'atk_pct', value: 3 },
    { type: 'def_flat', value: 15 },
  ]),
];

const agentTestCases = [
  {
    id: '1601-sunbringer',
    options: { weaponId: '14160', refinement: 1, set4Id: '34300', set2Id: 'auto', teammates: {} },
    equippedIds: {
      '1': 'd_34300_1',
      '2': 'd_33500_2',
      '3': 'd_34300_3',
      '4': 'd_34300_4',
      '5': 'd_34300_5',
      '6': 'd_33500_6',
    },
  },
  {
    id: '1611-claret',
    options: { weaponId: '14161', refinement: 1, set4Id: '34200', set2Id: 'auto', teammates: {} },
    equippedIds: {
      '1': 'd_34200_1',
      '2': 'd_33500_2',
      '3': 'd_34200_3',
      '4': 'd_34200_4',
      '5': 'd_34200_5',
      '6': 'd_33500_6',
    },
  },
  {
    id: '1431-ye-shunguang',
    options: { weaponId: '14143', refinement: 1, set4Id: '33500', set2Id: 'auto', teammates: {} },
    equippedIds: {
      '1': 'd_34300_1',
      '2': 'd_33500_2',
      '3': 'd_34300_3',
      '4': 'd_33500_4',
      '5': 'd_33500_5',
      '6': 'd_33500_6',
    },
  },
  {
    id: '1631-severian',
    options: { weaponId: '14163', refinement: 1, set4Id: '33300', set2Id: 'auto', teammates: {} },
    equippedIds: {
      '1': 'd_33300_1',
      '2': 'd_33500_2',
      '3': 'd_33300_3',
      '4': 'd_33300_4',
      '5': 'd_33300_5',
      '6': 'd_33500_6',
    },
  },
  {
    id: '1591-sigrid',
    options: { weaponId: '14159', refinement: 1, set4Id: '31400', set2Id: 'auto', teammates: {} },
    equippedIds: {
      '1': 'd_31400_1',
      '2': 'd_33500_2',
      '3': 'd_31400_3',
      '4': 'd_31400_4',
      '5': 'd_31400_5',
      '6': 'd_33500_6',
    },
  },
  {
    id: '1551-pyrois',
    options: { weaponId: '14155', refinement: 1, set4Id: '34000', set2Id: 'auto', teammates: {} },
    equippedIds: {
      '1': 'd_34000_1',
      '2': 'd_33500_2',
      '3': 'd_34000_3',
      '4': 'd_34000_4',
      '5': 'd_34000_5',
      '6': 'd_33500_6',
    },
  },
  {
    id: '1371-yixuan',
    options: { weaponId: '14137', refinement: 1, set4Id: '33100', set2Id: 'auto', teammates: {} },
    equippedIds: {
      '1': 'd_33100_1',
      '2': 'd_33500_2',
      '3': 'd_33100_3',
      '4': 'd_33500_4',
      '5': 'd_33100_5',
      '6': 'd_33500_6',
    },
  },
];

for (const tc of agentTestCases) {
  test(`端對端管線驗證（${tc.id}）：4+2 auto、雙軌有效詞條、單盤詳情、重刷與換套反推`, () => {
    const agentCfg = loadAgentConfig(tc.id);

    const searchRes = findTopBuilds(sharedInventory, tc.options, agentCfg, discsCfg, 3, tc.equippedIds);
    assert.equal(searchRes.ok, true, `${tc.id} findTopBuilds ok 必須為 true`);
    assert.ok(searchRes.topBuilds.length >= 1, `${tc.id} 必須產出至少 1 組 topBuilds`);
    assert.ok(searchRes.equippedEval != null, `${tc.id} equippedEval 不可為 null`);
    assert.equal(searchRes.diagnostics.eligibleCount, sharedInventory.length, `${tc.id} eligibleCount 應為 ${sharedInventory.length}`);

    const topBuild = searchRes.topBuilds[0];
    const eff = computeEffectiveSubstats(topBuild, agentCfg, discsCfg);
    assert.ok(eff.actualEffectiveRolls > 0, `${tc.id} actualEffectiveRolls 必須 > 0`);
    assert.ok(eff.formulaEquivalentRolls > 0, `${tc.id} formulaEquivalentRolls 必須 > 0`);
    assert.ok(Array.isArray(eff.statChips) && eff.statChips.length > 0, `${tc.id} statChips 不可為空`);

    const meta = computeDiscSubstatMeta(topBuild.discs[0], topBuild, agentCfg, discsCfg);
    assert.ok(meta.actualRolls > 0, `${tc.id} computeDiscSubstatMeta.actualRolls 必須 > 0`);
    assert.ok(meta.substats.length > 0, `${tc.id} computeDiscSubstatMeta.substats 不可為空`);

    const upgradeRes = analyzeUpgradePriorities(topBuild, tc.options, agentCfg, discsCfg);
    assert.equal(upgradeRes.ok, true, `${tc.id} analyzeUpgradePriorities ok 必須為 true`);
    assert.equal(upgradeRes.slots.length, 6, `${tc.id} upgrade slots 必須有 6 個`);

    const swapRes = computeSwapSubstatTargets(sharedInventory, tc.options, topBuild, agentCfg, discsCfg);
    assert.ok(Number.isFinite(swapRes.baselineDamage) && swapRes.baselineDamage > 0, `${tc.id} swap baselineDamage 必須大於 0`);
    assert.ok(swapRes.equivalents && typeof swapRes.equivalents === 'object', `${tc.id} swap equivalents 必須為物件`);
  });
}

test('13 份 i18n 語系檔完整驗證：無 ?? 亂碼、ui 鍵齊全、中文不含舊標題且 getTermAgent 正確對應 7 角色', async () => {
  const langs = ['zh-tw', 'zh-cn', 'en-us', 'ja-jp', 'ko-kr', 'de-de', 'es-es', 'fr-fr', 'id-id', 'pt-pt', 'ru-ru', 'th-th', 'vi-vn'];
  for (const lang of langs) {
    const rawText = fs.readFileSync(`i18n/${lang}.json`, 'utf8');
    assert.equal(rawText.includes('??'), false, `${lang}.json 不得包含 ?? 亂碼`);

    const data = JSON.parse(rawText);
    assert.equal('app' in data, false, `${lang}.json 頂層不得殘留 app`);
    assert.equal('inventory' in data, false, `${lang}.json 頂層不得殘留 inventory`);
    assert.equal('metrics' in data, false, `${lang}.json 頂層不得殘留 metrics`);

    assert.ok(data.ui?.archetypes?.sharp, `${lang}.json 缺少 ui.archetypes.sharp`);
    assert.ok(data.ui?.archetypes?.direct, `${lang}.json 缺少 ui.archetypes.direct`);
    assert.ok(data.ui?.archetypes?.sheer, `${lang}.json 缺少 ui.archetypes.sheer`);
    assert.ok(data.ui?.metrics?.outAtk, `${lang}.json 缺少 ui.metrics.outAtk`);
    assert.ok(data.ui?.inventory?.equippedBy, `${lang}.json 缺少 ui.inventory.equippedBy`);
    assert.ok(data.ui?.meta?.appName, `${lang}.json 缺少 ui.meta.appName`);
    for (const sk of ['phys_dmg', 'ether_dmg', 'elec_dmg', 'ice_dmg', 'wind_dmg']) {
      assert.ok(data.terms?.stats?.[sk], `${lang}.json 缺少 terms.stats.${sk}`);
      assert.ok(data.ui?.statShort?.[sk], `${lang}.json 缺少 ui.statShort.${sk}`);
    }

    if (lang === 'zh-tw' || lang === 'zh-cn') {
      assert.equal(data.ui.meta.appName.includes('挽晝驅動盤分析器'), false);
      assert.equal(data.ui.meta.appName.includes('挽昼驱动盘分析器'), false);
    }
  }

  await initI18n('zh-tw', async (lang) =>
    JSON.parse(fs.readFileSync(`i18n/${lang}.json`, 'utf8'))
  );
  assert.equal(getTermAgent('1601'), '挽晝');
  assert.equal(getTermAgent('1611'), '克拉蕾');
  assert.equal(getTermAgent('1431'), '葉瞬光');
  assert.equal(getTermAgent('1631'), '賽維里安');
  assert.equal(getTermAgent('1591'), '希格莉德');
  assert.equal(getTermAgent('1551'), '佩洛伊斯');
  assert.equal(getTermAgent('1371'), '儀玄');
});

test('sample_discs.json 全部通過 validateDisc 且七角色 findTopBuilds (auto) 皆產出 >= 2 組配裝', () => {
  const samples = JSON.parse(fs.readFileSync('config/sample_discs.json', 'utf8'));
  assert.equal(Array.isArray(samples), true);
  assert.equal(samples.length, 54);

  for (const disc of samples) {
    assert.ok(String(disc.id || '').startsWith('sample-'), `${disc.id} 必須以 sample- 開頭`);
    const v = validateDisc(disc, discsCfg);
    assert.equal(v.status, 'ok', `範例盤 ${disc.id} 驗證失敗：${v.warnings.join('; ')}`);
  }

  for (const tc of agentTestCases) {
    const agentCfg = loadAgentConfig(tc.id);
    const res = findTopBuilds(samples, { ...tc.options, set2Id: 'auto' }, agentCfg, discsCfg, 3);
    assert.equal(res.ok, true, `${tc.id} sample_discs findTopBuilds ok 必須為 true`);
    assert.ok(res.topBuilds.length >= 2, `${tc.id} sample_discs topBuilds.length 必須 >= 2（實為 ${res.topBuilds.length}）`);
  }
});
