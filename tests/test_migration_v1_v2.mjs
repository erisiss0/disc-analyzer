import test from 'node:test';
import assert from 'node:assert/strict';
import { migrateV1ToV2, parseBackupJson } from '../js/storage.js';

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
