import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { evaluateBuild } from '../js/optimizer_core.js';

const discsCfg = JSON.parse(fs.readFileSync('config/discs.json', 'utf8'));
const yeCfg = JSON.parse(fs.readFileSync('config/agents/1431-ye-shunguang.json', 'utf8'));

function makeDiscs(extraCr = 0, extraCd = 0) {
  return [
    { id: '1', slot: 1, setId: '33500', level: 15, rarity: 'S', mainStat: { type: 'hp_flat', value: 2200 }, substats: [{ type: 'crit_rate', value: extraCr }] },
    { id: '2', slot: 2, setId: '33500', level: 15, rarity: 'S', mainStat: { type: 'atk_flat', value: 316 }, substats: [{ type: 'crit_dmg', value: extraCd }] },
    { id: '3', slot: 3, setId: '33500', level: 15, rarity: 'S', mainStat: { type: 'def_flat', value: 184 }, substats: [] },
    { id: '4', slot: 4, setId: '33500', level: 15, rarity: 'S', mainStat: { type: 'crit_dmg', value: 48 }, substats: [] },
    { id: '5', slot: 5, setId: '32700', level: 15, rarity: 'S', mainStat: { type: 'phys_dmg', value: 30 }, substats: [] },
    { id: '6', slot: 6, setId: '32700', level: 15, rarity: 'S', mainStat: { type: 'atk_pct', value: 30 }, substats: [] },
  ];
}

test('direct 體系（葉瞬光）：手算驗證 1（專武無隊友）誤差 < 0.1%', () => {
  const res = evaluateBuild(makeDiscs(12, 24), {
    weaponId: '14143',
    set4Id: '33500',
    set2Id: '32700',
    teammates: {},
  }, yeCfg, discsCfg);

  const baseAtk = 938 + 743;
  const outAtk = baseAtk * (1 + 0.30) + 316;
  const inAtk = outAtk * (1 + 0.10);
  const inCr = Math.min(1.0, 0.194 + 0.12 + 0.30 + 0.20);
  const totalCd = 0.50 + 0.48 + 0.16 + 0.48 + 0.24 + 0.25;
  const critMult = 1 + inCr * totalCd;
  const dmgMult = 1 + 0.35 + 0.25 + 0.10 + 0.30;
  const effDef = 953 * (1 - 0.20);
  const defMult = 794 / (794 + effDef);
  const resMult = 1 + 0.20;
  const expected = inAtk * critMult * dmgMult * defMult * resMult;

  assert.ok(Math.abs(res.expectedDamage - expected) / expected < 0.001);
});

test('direct 體系（葉瞬光）：手算驗證 2（滿暴 100% 截斷）', () => {
  const res = evaluateBuild(makeDiscs(45, 0), {
    weaponId: '14143',
    set4Id: '33500',
    set2Id: '32700',
    teammates: {},
  }, yeCfg, discsCfg);

  assert.equal(res.effectiveInCritRate, 1.0);
  assert.ok(res.critOverflow > 0.1);
});

test('direct 體系（葉瞬光）：手算驗證 3（犧牲潔純＋照＋千夏隊友）誤差 < 0.1%', () => {
  const res = evaluateBuild(makeDiscs(10, 10), {
    weaponId: '14138',
    set4Id: '33500',
    set2Id: '32700',
    teammates: {
      zhao: { enabled: true, subOptions: { signature: true } },
      sunna: { enabled: true, subOptions: { signature: true } },
    },
  }, yeCfg, discsCfg);

  const baseAtk = 938 + 713;
  const outAtk = baseAtk * (1 + 0.30) + 316;
  const inAtk = outAtk * (1 + 0.10 + 0.10 + 0.10) + 1000 + 1100;
  const inCr = Math.min(1.0, 0.194 + 0.10 + 0.30 + 0.20);
  const totalCd = 0.50 + 0.48 + 0.16 + 0.48 + 0.10 + 0.50 + 0.30;
  const critMult = 1 + inCr * totalCd;
  const dmgMult = 1 + 0.35 + 0.10 + 0.30 + 0.40 + 0.25;
  const effDef = 953 * (1 - 0.20);
  const defMult = 794 / (794 + effDef);
  const expected = inAtk * critMult * dmgMult * defMult;

  assert.equal(res.resIgnore, 0);
  assert.ok(Math.abs(res.expectedDamage - expected) / expected < 0.001);
});
