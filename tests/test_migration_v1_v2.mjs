import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { migrateV1ToV2, normalizeStateWithRegistry, parseBackupJson } from '../js/storage.js';
import { canonicalStatKey, normalizeDisc, validateDisc } from '../js/validator.js';
import { parseOcrBoxesToDisc } from '../js/disc_parser.js';

const discsCfg = JSON.parse(fs.readFileSync('config/discs.json', 'utf8'));
const registry = JSON.parse(fs.readFileSync('config/registry.json', 'utf8'));
const agentConfigs = {};
for (const entry of registry.agents) {
  const rel = entry.configPath.replace(/^\.\//, '');
  agentConfigs[entry.id] = JSON.parse(fs.readFileSync(path.join('.', rel), 'utf8'));
}

test('v1 → v2 自動遷移：保留共用盤庫、移除 disc.equipped、轉移 1601 已裝備與羅賓隊友設定', () => {
  const v1 = {
    options: {
      weaponId: '14160',
      refinement: 3,
      set4Id: '34400',
      set2Id: '31000',
      hasRobin: true,
      robinSig: true,
      robinM1: false,
    },
    discs: [
      { id: 'd1', slot: 1, setId: '34400', equipped: true },
      { id: 'd2', slot: 2, setId: '34400', equipped: false },
      { id: 'd6', slot: 6, setId: '31000', equipped: true },
    ],
  };

  const v2 = migrateV1ToV2(v1);
  assert.equal(v2.version, 2);
  assert.equal(v2.activeAgentId, '1601-sunbringer');
  assert.equal(v2.discs.length, 3);
  assert.equal('equipped' in v2.discs[0], false);
  assert.deepEqual(v2.agentStates['1601-sunbringer'].equippedIds, {
    '1': 'd1',
    '6': 'd6',
  });
  assert.deepEqual(v2.agentStates['1601-sunbringer'].options.teammates.robin, {
    enabled: true,
    subOptions: { signature: true, m1: false },
  });
});

test('parseBackupJson 同時支援 v2、v1 與純陣列格式', () => {
  const v1Parsed = parseBackupJson(JSON.stringify({
    options: { weaponId: '13021', hasRobin: false },
    discs: [{ id: 'x1', slot: 1, setId: '34400', equipped: true }],
  }));
  assert.equal(v1Parsed.version, 2);
  assert.equal(v1Parsed.agentStates['1601-sunbringer'].equippedIds['1'], 'x1');
  assert.equal(v1Parsed.agentStates['1601-sunbringer'].options.teammates.robin.enabled, false);

  const arrParsed = parseBackupJson(JSON.stringify([{ id: 'a1', slot: 2, setId: '31000', equipped: true }]));
  assert.equal(arrParsed.version, 2);
  assert.equal('equipped' in arrParsed.discs[0], false);
});

test('normalizeStateWithRegistry：舊版 v1 / 原 3 角 v2 無損補齊 7 角狀態、佩洛伊斯 M1 預設開啟與前置聯動保護', () => {
  const legacy3AgentV2 = {
    version: 2,
    activeAgentId: '1431-ye-shunguang',
    discs: [
      { id: 'legacy_other', isDisc: true, setId: '31000', slot: 5, rank: 'S', level: 15, mainStat: { type: 'other_elem_dmg', value: 30 }, substats: [{ type: 'crit_rate', value: 7.2 }, { type: 'crit_dmg', value: 9.6 }] },
    ],
    agentStates: {
      '1601-sunbringer': {
        options: { weaponId: '14160', set4Id: '34300', set2Id: '31000' },
        equippedIds: { '5': 'legacy_other' },
      },
      '1431-ye-shunguang': {
        options: { weaponId: '14143', set4Id: '33500', set2Id: '32700', agentOptions: { m1: false, m2: true } },
        equippedIds: {},
      },
    },
  };

  const normalized = normalizeStateWithRegistry(legacy3AgentV2, registry, agentConfigs);
  assert.equal(Object.keys(normalized.agentStates).length, 7);
  assert.equal(normalized.activeAgentId, '1431-ye-shunguang');

  assert.equal(normalized.agentStates['1551-pyrois'].options.agentOptions.m1, true);
  assert.equal(normalized.agentStates['1601-sunbringer'].options.agentOptions.m1, false);
  assert.equal(normalized.agentStates['1611-claret'].options.agentOptions.m2, false);
  assert.equal(normalized.agentStates['1631-severian'].options.agentOptions.m1, false);
  assert.equal(normalized.agentStates['1631-severian'].options.agentOptions.m2, false);
  assert.equal(normalized.agentStates['1591-sigrid'].options.agentOptions.m1, false);
  assert.equal(normalized.agentStates['1371-yixuan'].options.agentOptions.m1, false);
  assert.equal(normalized.agentStates['1371-yixuan'].options.agentOptions.m2, false);

  assert.equal(normalized.agentStates['1611-claret'].options.set4Id, '34200');
  assert.equal(normalized.agentStates['1431-ye-shunguang'].options.agentOptions.m1, true);
  assert.equal(normalized.agentStates['1431-ye-shunguang'].options.agentOptions.m2, true);

  const legacyCheck = validateDisc(normalized.discs[0], discsCfg);
  assert.equal(legacyCheck.status, 'ok');
});

test('validator.js 與 disc_parser.js：精準辨識全 6 屬性 5 號位及流明回退 other_elem_dmg', () => {
  const cases = [
    ['火屬性傷害加成', 'fire_dmg'],
    ['物理傷害加成', 'phys_dmg'],
    ['以太傷害加成', 'ether_dmg'],
    ['電屬性傷害加成', 'elec_dmg'],
    ['冰屬性傷害加成', 'ice_dmg'],
    ['風屬性傷害加成', 'wind_dmg'],
    ['流明傷害加成', 'other_elem_dmg'],
  ];

  for (const [label, expectedKey] of cases) {
    assert.equal(canonicalStatKey(label, true), expectedKey, `canonicalStatKey(${label}) failed`);
    const ocrItems = [
      { text: '啄木鳥電音 [5]', box: [[10, 10], [150, 10], [150, 30], [10, 30]] },
      { text: 'Lv. 15/15', box: [[10, 40], [120, 40], [120, 60], [10, 60]] },
      { text: '主屬性', box: [[10, 70], [80, 70], [80, 90], [10, 90]] },
      { text: `${label} 30%`, box: [[10, 100], [220, 100], [220, 120], [10, 120]] },
      { text: '副屬性', box: [[10, 130], [80, 130], [80, 150], [10, 150]] },
      { text: '暴擊率 +2 7.2%', box: [[10, 160], [200, 160], [200, 180], [10, 180]] },
      { text: '暴擊傷害 +1 9.6%', box: [[10, 190], [200, 190], [200, 210], [10, 210]] },
      { text: '攻擊力% +1 6%', box: [[10, 220], [200, 220], [200, 240], [10, 240]] },
      { text: '穿透值 9', box: [[10, 250], [200, 250], [200, 270], [10, 270]] },
    ];
    const parsed = parseOcrBoxesToDisc(ocrItems, discsCfg);
    assert.equal(parsed.disc.mainStat.type, expectedKey, `parseOcrBoxesToDisc(${label}) failed`);
    assert.equal(parsed.validation.status, 'ok', `validateDisc(${label}) warnings: ${parsed.validation.warnings.join('; ')}`);
  }
});

test('validator.js：非 S 級驅動盤（rank: A / rarity: B）一律標記 pending_review 與 VALIDATOR_NON_S_RANK', () => {
  const discA = normalizeDisc({ id: 'non_s_a', slot: 1, setId: '31000', rank: 'A', level: 12, mainStat: { type: 'hp_flat', value: 1000 }, substats: [] }, discsCfg);
  const resA = validateDisc(discA, discsCfg);
  assert.equal(discA.rank, 'A');
  assert.equal(resA.status, 'pending_review');
  assert.equal(resA.warningItems[0].code, 'VALIDATOR_NON_S_RANK');
  assert.equal(resA.warningItems[0].params.rank, 'A');

  const discB = normalizeDisc({ id: 'non_s_b', slot: 2, setId: '31000', rarity: 'B', level: 9, mainStat: { type: 'atk_flat', value: 100 }, substats: [] }, discsCfg);
  const resB = validateDisc(discB, discsCfg);
  assert.equal(discB.rank, 'B');
  assert.equal(resB.status, 'pending_review');
  assert.equal(resB.warningItems[0].code, 'VALIDATOR_NON_S_RANK');
  assert.equal(resB.warningItems[0].params.rank, 'B');
});
