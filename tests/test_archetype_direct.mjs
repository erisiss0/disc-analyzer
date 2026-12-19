import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { computeTargetOutCritRate, evaluateBuild } from '../js/optimizer_core.js';
import { compareBuilds as compareDirectBuilds } from '../js/archetypes/direct.js';

const discsCfg = JSON.parse(fs.readFileSync('config/discs.json', 'utf8'));
const yeCfg = JSON.parse(fs.readFileSync('config/agents/1431-ye-shunguang.json', 'utf8'));
const sevCfg = JSON.parse(fs.readFileSync('config/agents/1631-severian.json', 'utf8'));
const sigCfg = JSON.parse(fs.readFileSync('config/agents/1591-sigrid.json', 'utf8'));
const pyrCfg = JSON.parse(fs.readFileSync('config/agents/1551-pyrois.json', 'utf8'));

function makeDiscs(set4Id, set2Id, elemType, extraCr = 0, extraCd = 0, slot4Type = 'crit_dmg') {
  return [
    { id: '1', slot: 1, setId: set4Id, level: 15, rarity: 'S', mainStat: { type: 'hp_flat', value: 2200 }, substats: [{ type: 'crit_rate', value: extraCr }] },
    { id: '2', slot: 2, setId: set4Id, level: 15, rarity: 'S', mainStat: { type: 'atk_flat', value: 316 }, substats: [{ type: 'crit_dmg', value: extraCd }] },
    { id: '3', slot: 3, setId: set4Id, level: 15, rarity: 'S', mainStat: { type: 'def_flat', value: 184 }, substats: [] },
    { id: '4', slot: 4, setId: set4Id, level: 15, rarity: 'S', mainStat: { type: slot4Type, value: slot4Type === 'crit_rate' ? 24 : 48 }, substats: [] },
    { id: '5', slot: 5, setId: set2Id, level: 15, rarity: 'S', mainStat: { type: elemType, value: 30 }, substats: [] },
    { id: '6', slot: 6, setId: set2Id, level: 15, rarity: 'S', mainStat: { type: 'atk_pct', value: 30 }, substats: [] },
  ];
}

test('direct 體系（葉瞬光 1431）：M0 校準基準（coreInDmg 0.25, coreDefIgnore 0）手算驗證 < 0.1%', () => {
  const res = evaluateBuild(makeDiscs('33500', '32700', 'phys_dmg', 12, 24), {
    weaponId: '14143',
    set4Id: '33500',
    set2Id: '32700',
    agentOptions: { m1: false, m2: false },
    teammates: {},
  }, yeCfg, discsCfg);

  const baseAtk = 938 + 743;
  const outAtk = baseAtk * (1 + 0.30) + 316;
  const inAtk = outAtk * (1 + 0.10);
  const inCr = Math.min(1.0, 0.194 + 0.12 + 0.30 + 0.20);
  const totalCd = 0.50 + 0.48 + 0.16 + 0.48 + 0.24 + 0.25;
  const critMult = 1 + inCr * totalCd;
  const dmgMult = 1 + 0.25 + 0.25 + 0.10 + 0.30;
  const defMult = 794 / (794 + 953);
  const resMult = 1 + 0.20;
  const expected = inAtk * critMult * dmgMult * defMult * resMult;

  assert.equal(res.totalDefIgnore, 0);
  assert.ok(Math.abs(res.expectedDamage - expected) / expected < 0.001);
});

test('direct 體系（葉瞬光 1431）：M1 (+10%增傷 / 20%無防) 與 M2 (再+20%無防) 手算驗證 < 0.1%', () => {
  const discs = makeDiscs('33500', '32700', 'phys_dmg', 10, 10);
  const m1Res = evaluateBuild(discs, {
    weaponId: '14138',
    set4Id: '33500',
    set2Id: '32700',
    agentOptions: { m1: true, m2: false },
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
  const dmgMult = 1 + 0.25 + 0.10 + 0.10 + 0.30 + 0.40 + 0.25;
  const defMultM1 = 794 / (794 + 953 * (1 - 0.20));
  const expectedM1 = inAtk * critMult * dmgMult * defMultM1;

  assert.ok(Math.abs(m1Res.totalDefIgnore - 0.20) < 1e-9);
  assert.ok(Math.abs(m1Res.expectedDamage - expectedM1) / expectedM1 < 0.001);

  const m2Res = evaluateBuild(discs, {
    weaponId: '14138',
    set4Id: '33500',
    set2Id: '32700',
    agentOptions: { m1: true, m2: true },
    teammates: {
      zhao: { enabled: true, subOptions: { signature: true } },
      sunna: { enabled: true, subOptions: { signature: true } },
    },
  }, yeCfg, discsCfg);
  const defMultM2 = 794 / (794 + 953 * (1 - 0.40));
  const expectedM2 = inAtk * critMult * dmgMult * defMultM2;
  assert.ok(Math.abs(m2Res.totalDefIgnore - 0.40) < 1e-9);
  assert.ok(Math.abs(m2Res.expectedDamage - expectedM2) / expectedM2 < 0.001);
});

test('direct 體系（葉瞬光 1431）：滿暴 100% 截斷', () => {
  const res = evaluateBuild(makeDiscs('33500', '32700', 'phys_dmg', 45, 0), {
    weaponId: '14143',
    set4Id: '33500',
    set2Id: '32700',
    teammates: {},
  }, yeCfg, discsCfg);

  assert.equal(res.effectiveInCritRate, 1.0);
  assert.ok(res.critOverflow > 0.1);
});

test('direct 體系（賽維里安 1631）：暴率轉固定攻擊力、100% 封頂、M1/M2 與洛克茜風隊增傷 < 0.1%', () => {
  const underCap = evaluateBuild(makeDiscs('33300', '31100', 'wind_dmg', 12, 14.4, 'crit_rate'), {
    weaponId: '14163',
    set4Id: '33300',
    set2Id: '31100',
    agentOptions: { m1: true, m2: true },
    teammates: { roxie: { enabled: true, subOptions: {} } },
  }, sevCfg, discsCfg);

  const baseAtk = 933 + 713;
  const outAtk = baseAtk * (1 + 0.30) + 316;
  const rawInCr = 0.05 + 0.24 + 0.24 + 0.12 + 0.20;
  const critToAtkBonus = rawInCr * 100 * 8.5;
  const inAtk = outAtk * (1 + 0.10) + critToAtkBonus;
  const totalCd = 0.788 + 0.144 + 0.60 + 0.40;
  const critMult = 1 + rawInCr * totalCd;
  const dmgMult = 1 + 0.25 + 0.55 + 0.30 + 0.30;
  const penRatio = 0.08 + 0.20;
  const defMult = 794 / (794 + 953 * (1 - penRatio));
  const resMult = 1 + 0.15 + 0.15;
  const expected = inAtk * critMult * dmgMult * defMult * resMult;

  assert.ok(Math.abs(underCap.critToAtkBonus - 722.5) < 1e-6);
  assert.ok(Math.abs(underCap.expectedDamage - expected) / expected < 0.001);

  const overCap = evaluateBuild(makeDiscs('33300', '31100', 'wind_dmg', 40, 0, 'crit_rate'), {
    weaponId: '14163',
    set4Id: '33300',
    set2Id: '31100',
    teammates: {},
  }, sevCfg, discsCfg);
  assert.ok(overCap.rawInCritRate > 1.0);
  assert.equal(overCap.effectiveInCritRate, 1.0);
  assert.ok(Math.abs(overCap.critToAtkBonus - 850) < 1e-6);
});

test('direct 體系（希格莉德 1591）：低局外滿暴線、coreInAtkFlat 840、M1/M2 與洛克茜＋麗娜 < 0.1%', () => {
  const targetOutCr = computeTargetOutCritRate({
    weaponId: '14159',
    set4Id: '31400',
    set2Id: '32700',
    teammates: {},
  }, sigCfg, discsCfg);
  assert.ok(Math.abs(targetOutCr - 0.34) < 1e-9);

  const res = evaluateBuild(makeDiscs('31400', '32700', 'ice_dmg', 14.6, 19.2), {
    weaponId: '14159',
    set4Id: '31400',
    set2Id: '32700',
    agentOptions: { m1: true, m2: true },
    teammates: {
      roxie: { enabled: true, subOptions: {} },
      rina: { enabled: true, subOptions: { signature: true, m1: true } },
    },
  }, sigCfg, discsCfg);

  const baseAtk = 938 + 713;
  const outAtk = baseAtk * (1 + 0.10 + 0.30) + 316;
  const inAtk = outAtk * (1 + 0.25 + 0.25) + 840;
  const inCr = Math.min(1.0, 0.194 + 0.146 + 0.66);
  const totalCd = 0.50 + 0.48 + 0.16 + 0.48 + 0.192 + 0.64 + 0.40;
  const critMult = 1 + inCr * totalCd;
  const dmgMult = 1 + 0.30 + 0.15 + 0.10;
  const penRatio = 0.24 + 0.30 + 0.085;
  const defMult = 794 / (794 + 953 * (1 - penRatio));
  const resMult = 1 + 0.20;
  const expected = inAtk * critMult * dmgMult * defMult * resMult;

  assert.ok(Math.abs(res.penRatio - penRatio) < 1e-9);
  assert.ok(Math.abs(res.expectedDamage - expected) / expected < 0.001);
});

test('direct 體系（佩洛伊斯 1551）：M1 預設開啟、34000 拂曉行紀不重複計算 2pc 與妮可減防 M6 < 0.1%', () => {
  const targetOutCr = computeTargetOutCritRate({
    weaponId: '14155',
    set4Id: '34000',
    set2Id: '31000',
    teammates: { nicole: { enabled: true, subOptions: { m6: true } } },
  }, pyrCfg, discsCfg);
  assert.ok(Math.abs(targetOutCr - 0.57) < 1e-9);

  const res = evaluateBuild(makeDiscs('34000', '31000', 'ether_dmg', 12, 14.4), {
    weaponId: '14155',
    set4Id: '34000',
    set2Id: '31000',
    teammates: { nicole: { enabled: true, subOptions: { m6: true } } },
  }, pyrCfg, discsCfg);

  const baseAtk = 924 + 713;
  const outAtk = baseAtk * (1 + 0.30 + 0.30) + 316;
  const inAtk = outAtk * (1 + 0.10);
  const inCr = Math.min(1.0, 0.194 + 0.08 + 0.12 + 0.20 + 0.08 + 0.15);
  const totalCd = 0.50 + 0.48 + 0.144 + 0.40 + 0.30;
  const critMult = 1 + inCr * totalCd;
  const dmgMult = 1 + 0.40 + 0.10 + 0.30 + 0.25;
  const defMult = 794 / (794 + 953 * (1 - 0.40));
  const resMult = 1 + 0.16;
  const expected = inAtk * critMult * dmgMult * defMult * resMult;

  assert.ok(Math.abs(res.dmgPct - (0.40 + 0.10 + 0.30 + 0.25)) < 1e-9);
  assert.ok(Math.abs(res.expectedDamage - expected) / expected < 0.001);
});

test('direct 體系：compareBuilds 滿足嚴格弱序傳遞性', () => {
  const a = { expectedDamage: 1000.0001, inAtk: 3000, totalCritDmg: 1.5, critOverflow: 0 };
  const b = { expectedDamage: 1000.0004, inAtk: 3200, totalCritDmg: 1.2, critOverflow: 0 };
  const c = { expectedDamage: 1000.0006, inAtk: 2800, totalCritDmg: 1.0, critOverflow: 0 };
  assert.ok(compareDirectBuilds(a, b) > 0);
  assert.ok(compareDirectBuilds(b, c) > 0);
  assert.ok(compareDirectBuilds(a, c) > 0);
});
