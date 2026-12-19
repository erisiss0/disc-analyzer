import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  computeTargetOutCritRate,
  evaluateBuild,
} from '../js/optimizer_core.js';
import { compareBuilds as compareSharpBuilds, computeEffectiveSubstats as computeSharpSubstats, getSwapSearchAxes } from '../js/archetypes/sharp.js';

const discsCfg = JSON.parse(fs.readFileSync('config/discs.json', 'utf8'));
const sunbringerCfg = JSON.parse(fs.readFileSync('config/agents/1601-sunbringer.json', 'utf8'));
const claretCfg = JSON.parse(fs.readFileSync('config/agents/1611-claret.json', 'utf8'));

const sunbringerDiscs = [
  { id: '1', slot: 1, setId: '34400', level: 15, rarity: 'S', mainStat: { type: 'hp_flat', value: 2200 }, substats: [{ type: 'crit_rate', value: 7.2 }, { type: 'crit_dmg', value: 9.6 }, { type: 'def_pct', value: 4.8 }] },
  { id: '2', slot: 2, setId: '34400', level: 15, rarity: 'S', mainStat: { type: 'atk_flat', value: 316 }, substats: [{ type: 'crit_rate', value: 4.8 }, { type: 'crit_dmg', value: 14.4 }, { type: 'def_pct', value: 9.6 }] },
  { id: '3', slot: 3, setId: '34400', level: 15, rarity: 'S', mainStat: { type: 'def_flat', value: 184 }, substats: [{ type: 'crit_rate', value: 9.6 }, { type: 'crit_dmg', value: 9.6 }, { type: 'def_pct', value: 4.8 }] },
  { id: '4', slot: 4, setId: '34400', level: 15, rarity: 'S', mainStat: { type: 'def_pct', value: 48 }, substats: [{ type: 'crit_rate', value: 7.2 }, { type: 'crit_dmg', value: 9.6 }] },
  { id: '5', slot: 5, setId: '31000', level: 15, rarity: 'S', mainStat: { type: 'fire_dmg', value: 30 }, substats: [{ type: 'crit_rate', value: 7.2 }, { type: 'def_pct', value: 9.6 }] },
  { id: '6', slot: 6, setId: '31000', level: 15, rarity: 'S', mainStat: { type: 'def_pct', value: 48 }, substats: [{ type: 'crit_rate', value: 7.2 }, { type: 'crit_dmg', value: 14.4 }] },
];

const claretDiscs = [
  { id: 'c1', slot: 1, setId: '34200', level: 15, rarity: 'S', mainStat: { type: 'hp_flat', value: 2200 }, substats: [{ type: 'crit_rate', value: 7.2 }, { type: 'crit_dmg', value: 14.4 }, { type: 'def_pct', value: 9.6 }] },
  { id: 'c2', slot: 2, setId: '34200', level: 15, rarity: 'S', mainStat: { type: 'atk_flat', value: 316 }, substats: [{ type: 'crit_rate', value: 4.8 }, { type: 'crit_dmg', value: 14.4 }, { type: 'def_pct', value: 9.6 }] },
  { id: 'c3', slot: 3, setId: '34200', level: 15, rarity: 'S', mainStat: { type: 'def_flat', value: 184 }, substats: [{ type: 'crit_rate', value: 7.2 }, { type: 'crit_dmg', value: 9.6 }, { type: 'def_pct', value: 9.6 }] },
  { id: 'c4', slot: 4, setId: '34200', level: 15, rarity: 'S', mainStat: { type: 'crit_rate', value: 24 }, substats: [{ type: 'crit_dmg', value: 14.4 }, { type: 'def_pct', value: 9.6 }] },
  { id: 'c5', slot: 5, setId: '31100', level: 15, rarity: 'S', mainStat: { type: 'elec_dmg', value: 30 }, substats: [{ type: 'crit_rate', value: 7.2 }, { type: 'def_pct', value: 9.6 }] },
  { id: 'c6', slot: 6, setId: '31100', level: 15, rarity: 'S', mainStat: { type: 'def_pct', value: 48 }, substats: [{ type: 'crit_rate', value: 7.2 }, { type: 'crit_dmg', value: 14.4 }] },
];

test('sharp 體系（挽晝 1601）：手算驗證（火傷＋M1 無視抗性＋知更鳥專武 M1）誤差 < 0.1%', () => {
  const res = evaluateBuild(sunbringerDiscs, {
    weaponId: '14160',
    refinement: 1,
    set4Id: '34400',
    set2Id: '31000',
    agentOptions: { m1: true },
    teammates: { robin: { enabled: true, subOptions: { signature: true, m1: true } } },
  }, sunbringerCfg, discsCfg);

  const baseDef = 441 + 446;
  const outDefPct = 0.48 + 0.48 + 0.48 + 0.048 + 0.096 + 0.048 + 0.096;
  const outDef = baseDef * (1 + outDefPct) + 184;
  const inDef = outDef + 1000;
  const outCritRate = 0.338 + 0.08 + (7.2 + 4.8 + 9.6 + 7.2 + 7.2 + 7.2) / 100;
  const outCritDmg = 0.50 + (9.6 + 14.4 + 9.6 + 9.6 + 14.4) / 100;
  const outEffCritRate = outCritRate + outCritDmg * 0.35;
  const inCritRate = Math.min(2.0, outEffCritRate + 0.40 + 0.20);
  const m = 1.50 + 0.25 + 0.15;
  const critMult = (1 + m) * (1 + (inCritRate - 1) * m);
  const dmgMult = 1 + 0.30 + 0.20 + 0.38 + 0.17;
  const ruiDmgMult = 1 + 0.10;
  const defIgnore = 0.20 + 0.20;
  const effDef = 953 * (1 - defIgnore);
  const defMult = 794 / (794 + effDef);
  const resMult = 1 + 0.15;
  const expected = inDef * dmgMult * defMult * critMult * ruiDmgMult * resMult;

  assert.equal(res.resIgnore, 0.15);
  assert.ok(Math.abs(res.inDef - inDef) < 1e-6);
  assert.ok(Math.abs(res.expectedDamage - expected) / expected < 0.001);
});

test('sharp 體系（克拉蕾 1611）：手算驗證（電傷＋荊棘玫瑰 4pc＋M2 無視電抗＋麗娜穿透）誤差 < 0.1%', () => {
  const res = evaluateBuild(claretDiscs, {
    weaponId: '14161',
    refinement: 1,
    set4Id: '34200',
    set2Id: '31100',
    agentOptions: { m2: true },
    teammates: {
      rina: { enabled: true, subOptions: { signature: true, m1: true } },
    },
  }, claretCfg, discsCfg);

  const baseDef = 441 + 431;
  const outDefPct = 0.48 + 0.16 + 0.48 + 0.48;
  const outDef = baseDef * (1 + outDefPct) + 184;
  assert.ok(outDef >= 1800, 'outDef should reach 1800 threshold for 34200');
  const inDef = outDef;
  const outCritRate = 0.338 + 0.24 + (7.2 + 4.8 + 7.2 + 7.2 + 7.2) / 100;
  const outCritDmg = 0.50 + (14.4 + 14.4 + 9.6 + 14.4 + 14.4) / 100;
  const outEffCritRate = outCritRate + outCritDmg * 0.35;
  const inCritRate = Math.min(2.0, outEffCritRate + 0.30 + 0.25 + 0.16);
  const m = 1.50 + 0.25;
  const critMult = (1 + m) * (1 + (inCritRate - 1) * m);
  const dmgMult = 1 + 0.30 + 0.15 + 0.15 + 0.10 + 0.10;
  const ruiDmgMult = 1 + 0.10;
  const penRatio = 0.08 + 0.30 + 0.085;
  const effDef = 953 * (1 - penRatio);
  const defMult = 794 / (794 + effDef);
  const resMult = 1 + 0.18;
  const expected = inDef * dmgMult * defMult * critMult * ruiDmgMult * resMult;

  assert.ok(Math.abs(res.elemDmg - 0.30) < 1e-9);
  assert.ok(Math.abs(res.penRatio - penRatio) < 1e-9);
  assert.ok(Math.abs(res.resIgnore - 0.18) < 1e-9);
  assert.ok(Math.abs(res.expectedDamage - expected) / expected < 0.001);
});

test('sharp 體系（克拉蕾 1611）：喵運當頭局內防禦+16%、蜃炎夢火火傷不計入、穿透率封頂 1.0 與 axes 動態屬性', () => {
  const meowRes = evaluateBuild(claretDiscs, {
    weaponId: '13017',
    set4Id: '34200',
    set2Id: '31100',
    teammates: {},
  }, claretCfg, discsCfg);
  assert.ok(Math.abs(meowRes.inDef / meowRes.outDef - 1.16) < 1e-6);

  const sunSigRes = evaluateBuild(claretDiscs, {
    weaponId: '14160',
    set4Id: '34200',
    set2Id: '31100',
    teammates: {},
  }, claretCfg, discsCfg);
  assert.ok(Math.abs(sunSigRes.dmgMultiplier - (1 + 0.30 + 0.15)) < 1e-9);
  assert.equal(sunSigRes.multipliers.ruiDmgMult, 1);

  const penOverflowDiscs = claretDiscs.map((d) =>
    d.slot === 5 ? { ...d, mainStat: { type: 'pen_ratio', value: 70 } } : d
  );
  const cappedRes = evaluateBuild(penOverflowDiscs, {
    weaponId: '14161',
    set4Id: '34200',
    set2Id: '31100',
    teammates: { rina: { enabled: true, subOptions: { m1: true } } },
  }, claretCfg, discsCfg);
  assert.equal(cappedRes.penRatio, 1.0);

  const axes = getSwapSearchAxes(claretCfg);
  assert.equal(axes.mainStatCandidates[5].includes('elec_dmg'), true);
  assert.equal(axes.mainStatCandidates[5].includes('fire_dmg'), false);

  const targetCr = computeTargetOutCritRate({
    weaponId: '14161',
    set4Id: '34200',
    set2Id: '31100',
    teammates: {},
  }, claretCfg, discsCfg);
  assert.ok(Math.abs(targetCr - 1.29) < 1e-9);
});

test('sharp 體系（克拉蕾 1611）：星之碑 34300 2件套防禦+16% 與靈魂搖滾 31500 等效', () => {
  const discs34300 = claretDiscs.map((d) => (d.setId === '31100' ? { ...d, setId: '34300' } : d));
  const discs31500 = claretDiscs.map((d) => (d.setId === '31100' ? { ...d, setId: '31500' } : d));
  const res34300 = evaluateBuild(discs34300, {
    weaponId: '14161',
    set4Id: '34200',
    set2Id: '34300',
    teammates: {},
  }, claretCfg, discsCfg);
  const res31500 = evaluateBuild(discs31500, {
    weaponId: '14161',
    set4Id: '34200',
    set2Id: '31500',
    teammates: {},
  }, claretCfg, discsCfg);
  assert.ok(Math.abs(res34300.outDef - res31500.outDef) < 1e-9);
  assert.ok(Math.abs(res34300.expectedDamage - res31500.expectedDamage) < 1e-9);
});

test('sharp 體系：34200 達 1800 防禦門檻註記、單盤權重對齊 0.7 與 compareBuilds 傳遞性', () => {
  const res = evaluateBuild(claretDiscs, {
    weaponId: '14161',
    refinement: 1,
    set4Id: '34200',
    set2Id: '31100',
    teammates: {},
  }, claretCfg, discsCfg);
  assert.ok(res.outDef >= 1800);
  assert.ok(res.set4ThresholdNote && !res.set4ThresholdNote.includes('未達 1000'));
  assert.ok(res.set4ThresholdNote.includes('1800'));

  const eff = computeSharpSubstats({
    baseDef: 872,
    critOverflow: 0,
    discs: [
      { id: 'w1', slot: 1, rank: 'S', substats: [{ type: 'crit_dmg', value: 4.8 }, { type: 'def_pct', value: 4.8 }] },
    ],
  }, claretCfg, discsCfg);
  assert.equal(eff.perDisc[0].rawScore, 1.4);
  assert.equal(eff.rawTotalScore, 1.4);
  assert.equal(eff.effectiveTotalScore, 1.4);

  const a = { expectedDamage: 1000.0001, outDef: 1800, flatPen: 9, critOverflow: 0 };
  const b = { expectedDamage: 1000.0004, outDef: 2000, flatPen: 0, critOverflow: 0 };
  const c = { expectedDamage: 1000.0006, outDef: 1500, flatPen: 0, critOverflow: 0 };
  assert.ok(compareSharpBuilds(a, b) > 0);
  assert.ok(compareSharpBuilds(b, c) > 0);
  assert.ok(compareSharpBuilds(a, c) > 0);
});
