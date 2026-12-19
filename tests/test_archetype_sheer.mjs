import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { computeTargetOutCritRate, evaluateBuild } from '../js/optimizer_core.js';
import { compareBuilds as compareSheerBuilds, computeEffectiveSubstats as computeSheerSubstats } from '../js/archetypes/sheer.js';

const discsCfg = JSON.parse(fs.readFileSync('config/discs.json', 'utf8'));
const yixuanCfg = JSON.parse(fs.readFileSync('config/agents/1371-yixuan.json', 'utf8'));

function makeDiscs(extraCr = 0, penRatio = 0, penFlat = 0) {
  return [
    { id: '1', slot: 1, setId: '33100', level: 15, rarity: 'S', mainStat: { type: 'hp_flat', value: 2200 }, substats: [{ type: 'crit_rate', value: extraCr }] },
    { id: '2', slot: 2, setId: '33100', level: 15, rarity: 'S', mainStat: { type: 'atk_flat', value: 316 }, substats: [{ type: 'pen_flat', value: penFlat }] },
    { id: '3', slot: 3, setId: '33100', level: 15, rarity: 'S', mainStat: { type: 'def_flat', value: 184 }, substats: [] },
    { id: '4', slot: 4, setId: '33100', level: 15, rarity: 'S', mainStat: { type: 'crit_dmg', value: 48 }, substats: [] },
    { id: '5', slot: 5, setId: '31000', level: 15, rarity: 'S', mainStat: penRatio > 0 ? { type: 'pen_ratio', value: penRatio } : { type: 'ether_dmg', value: 30 }, substats: [] },
    { id: '6', slot: 6, setId: '31000', level: 15, rarity: 'S', mainStat: { type: 'hp_pct', value: 30 }, substats: [] },
  ];
}

test('sheer 體系（儀玄）：手算驗證 1（專武《青溟籠舍》＋雲巋4＋啄木鳥2）誤差 < 0.1%', () => {
  const res = evaluateBuild(makeDiscs(12, 0, 0), {
    weaponId: '14137',
    set4Id: '33100',
    set2Id: '31000',
    teammates: {},
  }, yixuanCfg, discsCfg);

  const outHp = 8373 * (1 + 0.30 + 0.10 + 0.30) + 2200;
  const outAtk = (872 + 743) + 316;
  const sheerForce = 0.30 * outAtk + 0.10 * outHp;
  const inCr = Math.min(1.0, 0.194 + 0.08 + 0.12 + 0.20 + 0.12);
  const totalCd = 0.50 + 0.48 + 0.40;
  const critMult = 1 + inCr * totalCd;
  const dmgMult = 1 + 0.60 + 0.16 + 0.30;
  const sheerDmgMult = 1 + 0.20 + 0.10;
  const expected = sheerForce * critMult * dmgMult * sheerDmgMult * 1.0;

  assert.equal(res.defMultiplier, 1.0);
  assert.ok(Math.abs(res.expectedDamage - expected) / expected < 0.001);
});

test('sheer 體系（儀玄）：穿透率 / 固定穿透 0 收益驗證', () => {
  const base = evaluateBuild(makeDiscs(12, 0, 0), {
    weaponId: '14137',
    set4Id: '33100',
    set2Id: '31000',
    teammates: {},
  }, yixuanCfg, discsCfg);

  const withPenFlat = evaluateBuild(makeDiscs(12, 0, 90), {
    weaponId: '14137',
    set4Id: '33100',
    set2Id: '31000',
    teammates: {},
  }, yixuanCfg, discsCfg);

  assert.equal(base.expectedDamage, withPenFlat.expectedDamage);
  assert.equal(withPenFlat.defMultiplier, 1.0);
});

test('sheer 體系（儀玄）：滿暴 100% 截斷與隊友增益（潘引壺＋盧西婭）', () => {
  const res = evaluateBuild(makeDiscs(55, 0, 0), {
    weaponId: '14137',
    set4Id: '33100',
    set2Id: '31000',
    teammates: {
      pan_yinhu: { enabled: true, subOptions: {} },
      lucia: { enabled: true, subOptions: {} },
    },
  }, yixuanCfg, discsCfg);

  assert.equal(res.effectiveInCritRate, 1.0);
  assert.ok(res.critOverflow > 0.1);
  assert.ok(res.sheerForce > 2500);
});

test('sheer 體系（儀玄）：M1《清靈道心》使滿暴目標降 10% 且局內暴率 +10%', () => {
  const baseOpts = {
    weaponId: '14137',
    set4Id: '33100',
    set2Id: '31000',
    agentOptions: { m1: false },
    teammates: {},
  };
  const m1Opts = {
    ...baseOpts,
    agentOptions: { m1: true },
  };
  const baseTarget = computeTargetOutCritRate(baseOpts, yixuanCfg, discsCfg);
  const m1Target = computeTargetOutCritRate(m1Opts, yixuanCfg, discsCfg);
  assert.ok(Math.abs((baseTarget - m1Target) - 0.10) < 1e-9);

  const baseEval = evaluateBuild(makeDiscs(12, 0, 0), baseOpts, yixuanCfg, discsCfg);
  const m1Eval = evaluateBuild(makeDiscs(12, 0, 0), m1Opts, yixuanCfg, discsCfg);
  assert.ok(Math.abs((m1Eval.rawInCritRate - baseEval.rawInCritRate) - 0.10) < 1e-9);
});

test('sheer 體系（儀玄）：A 級音擎《電波漫步》精 5 與《青漪靈鼎》精 5 精煉加成驗證', () => {
  const radioR1 = evaluateBuild(makeDiscs(12, 0, 0), {
    weaponId: '13014',
    refinement: 1,
    set4Id: '33100',
    set2Id: '31000',
    teammates: {},
  }, yixuanCfg, discsCfg);
  const radioR5 = evaluateBuild(makeDiscs(12, 0, 0), {
    weaponId: '13014',
    refinement: 5,
    set4Id: '33100',
    set2Id: '31000',
    teammates: {},
  }, yixuanCfg, discsCfg);
  assert.ok(Math.abs((radioR5.sheerForce - radioR1.sheerForce) - (384 - 240)) < 1e-6);

  const cauldronR5 = evaluateBuild(makeDiscs(12, 0, 0), {
    weaponId: '13019',
    refinement: 5,
    set4Id: '33100',
    set2Id: '31000',
    teammates: {},
  }, yixuanCfg, discsCfg);
  assert.ok(Math.abs(cauldronR5.dmgPct - (0.60 + 0.192 + 0.30)) < 1e-9);
  assert.ok(Math.abs(cauldronR5.rawInCritRate - (0.194 + 0.08 + 0.12 + 0.12 + 0.104)) < 1e-9);
});

test('sheer 體系（儀玄）：潘引壺 M0/M6 與盧西婭＋專武貫穿力與數值手算驗證 < 0.1%', () => {
  const panM0 = evaluateBuild(makeDiscs(12, 0, 0), {
    weaponId: '14137',
    set4Id: '33100',
    set2Id: '31000',
    teammates: {
      pan_yinhu: { enabled: true, subOptions: {} },
    },
  }, yixuanCfg, discsCfg);
  const panM6 = evaluateBuild(makeDiscs(12, 0, 0), {
    weaponId: '14137',
    set4Id: '33100',
    set2Id: '31000',
    teammates: {
      pan_yinhu: { enabled: true, subOptions: { m1: true, m6: true } },
    },
  }, yixuanCfg, discsCfg);
  assert.ok(Math.abs((panM6.sheerForce - panM0.sheerForce) - 180) < 1e-6);
  assert.ok(Math.abs((panM6.dmgPct - panM0.dmgPct) - 0.10) < 1e-9);

  const fullTeam = evaluateBuild(makeDiscs(12, 0, 0), {
    weaponId: '14137',
    set4Id: '33100',
    set2Id: '31000',
    agentOptions: { m1: true },
    teammates: {
      pan_yinhu: { enabled: true, subOptions: { m1: true, m6: true } },
      lucia: { enabled: true, subOptions: { signature: true } },
    },
  }, yixuanCfg, discsCfg);

  const outHp = 8373 * (1 + 0.30 + 0.10 + 0.30) + 2200;
  const inHp = outHp * (1 + 0.05 + 0.15);
  const outAtk = (872 + 743) + 316;
  const sheerForce = 0.30 * outAtk + 0.10 * inHp + 540 + 180 + 900;
  const inCr = Math.min(1.0, 0.194 + 0.08 + 0.12 + 0.20 + 0.12 + 0.10);
  const totalCd = 0.50 + 0.48 + 0.40 + 0.30;
  const critMult = 1 + inCr * totalCd;
  const dmgMult = 1 + 0.60 + 0.16 + 0.30 + 0.20 + 0.10 + 0.20 + 0.25;
  const sheerDmgMult = 1 + 0.20 + 0.10;
  const expected = sheerForce * critMult * dmgMult * sheerDmgMult;

  assert.ok(Math.abs(fullTeam.sheerForce - sheerForce) < 1e-6);
  assert.ok(Math.abs(fullTeam.expectedDamage - expected) / expected < 0.001);
});

test('sheer 體系（儀玄）：M2 無視 15% 以太抗性（resMultiplier = 1.15）驗證', () => {
  const m1Only = evaluateBuild(makeDiscs(12, 0, 0), {
    weaponId: '14137',
    set4Id: '33100',
    set2Id: '31000',
    agentOptions: { m1: true, m2: false },
    teammates: {},
  }, yixuanCfg, discsCfg);

  const m1AndM2 = evaluateBuild(makeDiscs(12, 0, 0), {
    weaponId: '14137',
    set4Id: '33100',
    set2Id: '31000',
    agentOptions: { m1: true, m2: true },
    teammates: {},
  }, yixuanCfg, discsCfg);

  assert.equal(m1Only.resIgnore, 0);
  assert.equal(m1Only.resMultiplier, 1);
  assert.ok(Math.abs(m1AndM2.resIgnore - 0.15) < 1e-9);
  assert.ok(Math.abs(m1AndM2.resMultiplier - 1.15) < 1e-9);
  assert.ok(Math.abs(m1AndM2.expectedDamage / m1Only.expectedDamage - 1.15) < 1e-9);
});

test('sheer 體系（儀玄）：雪兔夢遊仙境 33700 2件套生命+10% 推升生命與貫穿力', () => {
  const baseDiscs = makeDiscs(12, 0, 0);
  const snowDiscs = baseDiscs.map((d) => (d.setId === '31000' ? { ...d, setId: '33700' } : d));
  const no2pc = evaluateBuild(baseDiscs, {
    weaponId: '14137',
    set4Id: '33100',
    set2Id: '33700',
    teammates: {},
  }, yixuanCfg, discsCfg);
  const with33700 = evaluateBuild(snowDiscs, {
    weaponId: '14137',
    set4Id: '33100',
    set2Id: '33700',
    teammates: {},
  }, yixuanCfg, discsCfg);

  const expectedHpGain = 8373 * 0.10;
  assert.ok(Math.abs((with33700.outHp - no2pc.outHp) - expectedHpGain) < 1e-6);
  assert.ok(Math.abs((with33700.sheerForce - no2pc.sheerForce) - expectedHpGain * 0.10) < 1e-6);
});

test('sheer 體系（儀玄）：atk_flat 權重歸零且 compareBuilds 滿足傳遞性', () => {
  const eff = computeSheerSubstats({
    critOverflow: 0,
    discs: [
      { id: 'y1', slot: 1, rank: 'S', substats: [{ type: 'atk_flat', value: 95 }] },
    ],
  }, yixuanCfg, discsCfg);
  assert.equal(eff.actualEffectiveRolls, 0);
  assert.equal(eff.formulaEquivalentRolls, 0);
  assert.equal(eff.rawTotalScore, 0);
  assert.equal(eff.effectiveTotalScore, 0);
  assert.equal(eff.perDisc[0].rawScore, 0);

  const a = { expectedDamage: 1000.0001, sheerForce: 2500, inHp: 20000, critOverflow: 0 };
  const b = { expectedDamage: 1000.0004, sheerForce: 2600, inHp: 19000, critOverflow: 0 };
  const c = { expectedDamage: 1000.0006, sheerForce: 2400, inHp: 18000, critOverflow: 0 };
  assert.ok(compareSheerBuilds(a, b) > 0);
  assert.ok(compareSheerBuilds(b, c) > 0);
  assert.ok(compareSheerBuilds(a, c) > 0);
});
