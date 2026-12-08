import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  analyzeUpgradePriorities,
  computeDefFlatRatio,
  computeDiscSubstatMeta,
  computeEffectiveSubstats,
  computeSwapSubstatTargets,
  computeTargetOutCritRate,
  evaluateBuild,
  findTopBuilds,
  FORMULA_WEIGHTS,
  resolveTeamBuffs,
} from '../js/engine.js';
import { discFingerprint, normalizeDisc, validateDisc } from '../js/validator.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONFIG = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '../config/sunbringer.json'), 'utf8')
);

function makeDisc({
  id,
  setId = '34300',
  slot,
  level = 15,
  mainType,
  mainValue,
  substats = [],
  equipped = false,
}) {
  return normalizeDisc(
    {
      id,
      setId,
      slot,
      rank: 'S',
      level,
      mainStat: { type: mainType, value: mainValue },
      substats,
      equipped,
    },
    CONFIG
  );
}

function makeStandardSet({ set4Id = '34300', set2Id = '31000', slot4Main = 'crit_rate', slot4SubCr = 0, extraCr = 0, extraDefPct = 0, flatPen = 0 }) {
  const s4Val = slot4Main === 'crit_rate' ? 24 : 48;
  return [
    makeDisc({
      id: 'd1',
      setId: set4Id,
      slot: 1,
      mainType: 'hp_flat',
      mainValue: 2200,
      substats: [
        ...(extraCr > 0 ? [{ type: 'crit_rate', value: extraCr }] : []),
        ...(extraDefPct > 0 ? [{ type: 'def_pct', value: extraDefPct }] : []),
        { type: 'hp_pct', value: 6 },
      ],
    }),
    makeDisc({
      id: 'd2',
      setId: set4Id,
      slot: 2,
      mainType: 'atk_flat',
      mainValue: 316,
      substats: [
        ...(flatPen > 0 ? [{ type: 'pen_flat', value: flatPen }] : []),
        { type: 'hp_flat', value: 448 },
      ],
    }),
    makeDisc({ id: 'd3', setId: set4Id, slot: 3, mainType: 'def_flat', mainValue: 184, substats: [{ type: 'hp_flat', value: 448 }] }),
    makeDisc({
      id: 'd4',
      setId: set4Id,
      slot: 4,
      mainType: slot4Main,
      mainValue: s4Val,
      substats: [
        ...(slot4SubCr > 0 ? [{ type: 'crit_rate', value: slot4SubCr }] : []),
        { type: 'hp_flat', value: 448 },
      ],
    }),
    makeDisc({ id: 'd5', setId: set2Id, slot: 5, mainType: 'fire_dmg', mainValue: 30, substats: [{ type: 'hp_flat', value: 448 }] }),
    makeDisc({ id: 'd6', setId: set2Id, slot: 6, mainType: 'def_pct', mainValue: 48, substats: [{ type: 'hp_flat', value: 448 }] }),
  ];
}

test('3 組手算公式驗證（誤差 < 0.1%）與 3 把音擎目標滿暴線', () => {
  // 驗證目標滿暴線：148% / 128% / 123% (搭星碑4) 與 144% / 124% / 119% (搭荊棘4 >=1800)
  assert.ok(Math.abs(computeTargetOutCritRate({ weaponId: '13021', set4Id: '34300' }, CONFIG) - 1.48) < 1e-9);
  assert.ok(Math.abs(computeTargetOutCritRate({ weaponId: '14160', set4Id: '34300' }, CONFIG) - 1.28) < 1e-9);
  assert.ok(Math.abs(computeTargetOutCritRate({ weaponId: '14161', set4Id: '34300' }, CONFIG) - 1.23) < 1e-9);
  assert.ok(Math.abs(computeTargetOutCritRate({ weaponId: '13021', set4Id: '34200' }, CONFIG) - 1.44) < 1e-9);
  assert.ok(Math.abs(computeTargetOutCritRate({ weaponId: '14160', set4Id: '34200' }, CONFIG) - 1.24) < 1e-9);
  assert.ok(Math.abs(computeTargetOutCritRate({ weaponId: '14161', set4Id: '34200' }, CONFIG) - 1.19) < 1e-9);

  // Case 1: 挽晝專武《蜃炎夢火》+ 星之碑 4 + 啄木鳥 2 + 4號暴率(24%) + 副詞條 12% CR & 14.4% DEF%
  const discs1 = makeStandardSet({ extraCr: 12, extraDefPct: 14.4 });
  const eval1 = evaluateBuild(discs1, { weaponId: '14160', set4Id: '34300' }, CONFIG);
  // 手算：
  // baseDef = 441 + 446 = 887
  // outDef = 887 * (1 + 0.48 + 0.16 + 0.48 + 0.144) + 184 = 887 * 2.264 + 184 = 2192.168
  // outCritDmg = 0.50
  // outEffCR = 0.338 + 0.08 + 0.24 + 0.12 + 0.50 * 0.35 = 0.953
  // inCR = 0.953 + 0.40 + 0.20 + 0.12 = 1.673 (<= 2.0)
  // critMult = (1 + 1.75) * (1 + 0.673 * 1.75) = 2.75 * 2.17775 = 5.9888125
  // dmgMult = 1 + 0.30 + 0.20 = 1.50
  // ruiDmgMult = 1 + 0.10 = 1.10
  // effEnemyDef = 953 * (1 - 0.40) = 571.8; defMult = 794 / (571.8 + 794) = 794 / 1365.8
  const expected1 = 2192.168 * 1.5 * (794 / 1365.8) * 5.9888125 * 1.1;
  assert.ok(Math.abs(eval1.expectedDamage - expected1) / expected1 < 0.001);

  // Case 2: 大月卡《血髓秘匣》精1 vs 精5 + 星之碑 4 + 啄木鳥 2 (148% 滿暴截斷)
  const discs2 = makeStandardSet({ extraCr: 60 }); // 0.338+0.20+0.08+0.24+0.60+0.175 = 1.633 -> inCR = 2.153 -> capped 2.0
  const eval2R1 = evaluateBuild(discs2, { weaponId: '13021', refinement: 1, set4Id: '34300' }, CONFIG);
  const eval2R5 = evaluateBuild(discs2, { weaponId: '13021', refinement: 5, set4Id: '34300' }, CONFIG);
  assert.equal(eval2R1.inCritRateCapped, 2.0);
  assert.ok(Math.abs(eval2R1.critOverflow - 0.153) < 1e-9);
  assert.ok(Math.abs(eval2R1.bloodmarrowDmg - 0.24) < 1e-9);
  assert.ok(Math.abs(eval2R5.bloodmarrowDmg - 0.40) < 1e-9);
  // 手算 R5: outDef = 797 * (1 + 0.16 + 0.48) + 184 = 797 * 1.64 + 184 = 1491.08
  // dmgMult = 1 + 0.30 + 0.40 = 1.70; critMult = 2.75 * 2.75 = 7.5625; ruiDmgMult = 1.0
  const expected2R5 = 1491.08 * 1.7 * (794 / 1365.8) * 7.5625;
  assert.ok(Math.abs(eval2R5.expectedDamage - expected2R5) / expected2R5 < 0.001);

  // Case 3: 克拉蕾專武《猩紅渴望》(電傷/電銳化不計入) + 星之碑 4 + 靈魂搖滾 2 (123% 滿暴截斷)
  const discs3 = makeStandardSet({ set2Id: '31500', extraCr: 45 });
  const eval3 = evaluateBuild(discs3, { weaponId: '14161', set4Id: '34300' }, CONFIG);
  // outDef = (441 + 431) * (1 + 0.48 + 0.16 + 0.16 + 0.48) + 184 = 872 * 2.28 + 184 = 2172.16
  // outEffCR = 0.338 + 0.24 + 0.45 + 0.175 = 1.203 -> inCR = 1.203 + 0.40 + 0.25 + 0.12 = 1.973
  // dmgMult = 1 + 0.30 = 1.30 (不含 15% 電傷), ruiDmgMult = 1.0 (不含 10% 電銳化)
  const expected3 =
    2172.16 * 1.3 * (794 / 1365.8) * (2.75 * (1 + 0.973 * 1.75)) * 1.0;
  assert.ok(Math.abs(eval3.expectedDamage - expected3) / expected3 < 0.001);
});

test('4 號防禦盤 vs 暴率盤比較與專武／克拉蕾專武溢出截斷', () => {
  const highCrBase = makeStandardSet({ slot4Main: 'crit_rate', extraCr: 52.8 }); // 遠超 128%
  const defSlot4 = makeStandardSet({ slot4Main: 'def_pct', slot4SubCr: 14.4, extraCr: 45.6 });

  const evalCr = evaluateBuild(highCrBase, { weaponId: '14160', set4Id: '34300' }, CONFIG);
  const evalDef = evaluateBuild(defSlot4, { weaponId: '14160', set4Id: '34300' }, CONFIG);
  // 當暴率已逼近/溢滿 200% 時，4 號換大防禦 48% 應反超溢暴率盤
  assert.ok(evalCr.critOverflow > 0.05);
  assert.ok(evalDef.expectedDamage > evalCr.expectedDamage);
});

test('荊棘玫瑰 4 件套動態 1800 / 1000 防禦門檻判定', () => {
  // 低防組 (<1000): 拆掉 6 號大防禦改回能、無武器防% (用血髓秘匣)
  const lowDefDiscs = [
    makeDisc({ id: 'l1', setId: '34200', slot: 1, mainType: 'hp_flat', mainValue: 2200 }),
    makeDisc({ id: 'l2', setId: '34200', slot: 2, mainType: 'atk_flat', mainValue: 316 }),
    makeDisc({ id: 'l3', setId: '34200', slot: 3, mainType: 'def_flat', mainValue: 184 }),
    makeDisc({ id: 'l4', setId: '34200', slot: 4, mainType: 'crit_rate', mainValue: 24 }),
    makeDisc({ id: 'l5', setId: '31000', slot: 5, mainType: 'fire_dmg', mainValue: 30 }),
    makeDisc({ id: 'l6', setId: '31000', slot: 6, mainType: 'energy_regen', mainValue: 60 }),
  ];
  // 測試 <1000 門檻：用 def 797 * 1.16 + 184 = 1108.52 (已 >=1000), 若 level 0 3號盤 defFlat=15 -> 797*1.16+15 = 939.52 (<1000)
  const under1000Discs = lowDefDiscs.map((d) =>
    d.slot === 3 ? makeDisc({ id: 'l3', setId: '34200', slot: 3, level: 0, mainType: 'def_flat', mainValue: 15 }) : d
  );
  const evalUnder1000 = evaluateBuild(under1000Discs, { weaponId: '13021', set4Id: '34200' }, CONFIG);
  assert.ok(evalUnder1000.outDef < 1000);
  assert.equal(evalUnder1000.set4InCr, 0);

  // 1000..1799 門檻
  const evalMid = evaluateBuild(lowDefDiscs, { weaponId: '13021', set4Id: '34200' }, CONFIG);
  assert.ok(evalMid.outDef >= 1000 && evalMid.outDef < 1800);
  assert.equal(evalMid.set4InCr, 0.08);

  // >=1800 門檻
  const highDefDiscs = makeStandardSet({ set4Id: '34200', set2Id: '31000' });
  const evalHigh = evaluateBuild(highDefDiscs, { weaponId: '14160', set4Id: '34200' }, CONFIG);
  assert.ok(evalHigh.outDef >= 1800);
  assert.equal(evalHigh.set4InCr, 0.16);
});

test('Tie-breaker 排序（expectedDamage 平手 -> outDef -> flatPen -> critOverflow）', () => {
  // 兩組都滿暴 200% 且擁有相同 outDef 與 dmgMult，僅差在 flatPen 與 critOverflow
  const dA = makeStandardSet({ extraCr: 60, flatPen: 18 }); // overflow higher, flatPen 18
  const dB = makeStandardSet({ extraCr: 55.2, flatPen: 9 }); // overflow lower, flatPen 9
  // 先檢查僅差 critOverflow 時（平手 -> 較低溢出勝出）
  const dLowOverflow = makeStandardSet({ extraCr: 55.2, flatPen: 0 });
  const dHighOverflow = makeStandardSet({ extraCr: 60, flatPen: 0 });
  const inv = [
    ...dLowOverflow.map((d, i) => ({ ...d, id: `lo_${i}` })),
    { ...dHighOverflow[0], id: 'hi_0' },
  ];
  const res = findTopBuilds(inv, { weaponId: '14160', set4Id: '34300', set2Id: '31000' }, CONFIG, 3);
  assert.equal(res.topBuilds.length, 2);
  assert.ok(res.topBuilds[0].critOverflow < res.topBuilds[1].critOverflow);

  // 有穿透值 18 的必定勝過 9 的
  const invPen = [
    ...dB.map((d, i) => ({ ...d, id: `b_${i}` })),
    { ...dA[1], id: 'a_1' },
  ];
  const resPen = findTopBuilds(invPen, { weaponId: '14160', set4Id: '34300', set2Id: '31000' }, CONFIG, 3);
  assert.equal(resPen.topBuilds[0].flatPen, 18);
});

test('重複盤指紋、待確認排除於計算、缺槽位結構化診斷', () => {
  const a = makeDisc({
    id: 'a1',
    slot: 1,
    mainType: 'hp_flat',
    mainValue: 2200,
    substats: [
      { type: 'crit_rate', value: 4.8 },
      { type: 'def_pct', value: 9.6 },
    ],
  });
  const b = makeDisc({
    id: 'b1',
    slot: 1,
    mainType: 'hp_flat',
    mainValue: 2200,
    substats: [
      { type: 'def_pct', value: 9.6 },
      { type: 'crit_rate', value: 4.8 },
    ],
  });
  assert.equal(discFingerprint(a), discFingerprint(b));

  // 非 +15 不誤報異常
  const plus12 = makeDisc({
    id: 'p12',
    slot: 1,
    level: 12,
    mainType: 'hp_flat',
    mainValue: 1800,
    substats: [{ type: 'crit_rate', value: 4.8 }],
  });
  assert.equal(validateDisc(plus12, CONFIG).status, 'ok');

  // 缺 6 號位且 6 號位僅有 pending_review 盤時，應回傳結構化缺失診斷不崩潰
  const partial = makeStandardSet({}).slice(0, 5);
  partial.push(normalizeDisc({ id: 'bad6', isDisc: false, slot: 6 }, CONFIG));
  const res = findTopBuilds(partial, { weaponId: '14160', set4Id: '34300', set2Id: '31000' }, CONFIG, 3);
  assert.equal(res.ok, false);
  assert.deepEqual(res.diagnostics.missingSlots, [6]);
});

test('換套刷盤門檻反推與代入驗證（荊棘玫瑰 4 & 非啄木鳥 2）', () => {
  // 建立星之碑 4 + 啄木鳥 2 基準盤庫（已裝備）
  const baseDiscs = makeStandardSet({
    set4Id: '34300',
    set2Id: '31000',
    slot4Main: 'crit_rate',
    extraCr: 12,
    extraDefPct: 14.4,
  }).map((d) => ({ ...d, equipped: true }));

  const baselineEval = evaluateBuild(baseDiscs, { weaponId: '14160', set4Id: '34300' }, CONFIG);

  // 1) 切換至《荊棘玫瑰》4 件套（保留現有啄木鳥 2 基底，反推 4 顆新荊棘玫瑰盤）
  const swapThorned = computeSwapSubstatTargets(
    baseDiscs,
    { weaponId: '14160', set4Id: '34200', set2Id: '31000' },
    baselineEval,
    CONFIG
  );
  assert.equal(swapThorned.ok, true);
  assert.equal(swapThorned.swapKind, 'swap4');
  assert.ok(swapThorned.planB !== null);
  assert.ok(swapThorned.planB.verified.expectedDamage >= baselineEval.expectedDamage - 1e-6);
  // 驗證代回 evaluateBuild 與 planB.verified 一致
  const reVerifyB = evaluateBuild(
    [...swapThorned.planB.keptDiscs, ...swapThorned.planB.newDiscs],
    { weaponId: '14160', set4Id: '34200' },
    CONFIG
  );
  assert.ok(Math.abs(reVerifyB.expectedDamage - swapThorned.planB.verified.expectedDamage) < 1e-6);

  if (swapThorned.planA) {
    assert.ok(swapThorned.planA.verified.inCritRateRaw >= 2.0 - 1e-9);
    assert.equal(
      swapThorned.planA.crRolls + swapThorned.planA.cdRolls + swapThorned.planA.defPctRolls,
      swapThorned.planA.totalRolls
    );
  }

  // 2) 切換至非啄木鳥 2 件套（星之碑 4 + 靈魂搖滾 2，保留 4 顆星之碑基底，反推 2 顆靈魂搖滾）
  const swapSoulRock = computeSwapSubstatTargets(
    baseDiscs,
    { weaponId: '14160', set4Id: '34300', set2Id: '31500' },
    baselineEval,
    CONFIG
  );
  assert.equal(swapSoulRock.ok, true);
  assert.equal(swapSoulRock.swapKind, 'swap2');
  assert.ok(swapSoulRock.planB !== null);
  assert.ok(swapSoulRock.planB.verified.expectedDamage >= baselineEval.expectedDamage - 1e-6);
  assert.equal(swapSoulRock.equivalents.critDmgRollsPerCritRateRoll, 1.43);
});

test('4+2 重複套裝防呆（set2Id === set4Id 回傳 DUPLICATE_SET）', () => {
  const discs = makeStandardSet({ set4Id: '34300', set2Id: '31000' });

  const dupStar = findTopBuilds(discs, { weaponId: '14160', set4Id: '34300', set2Id: '34300' }, CONFIG, 3);
  assert.equal(dupStar.ok, false);
  assert.equal(dupStar.reasonCode, 'DUPLICATE_SET');
  assert.match(dupStar.reason, /星之碑/);
  assert.deepEqual(dupStar.topBuilds, []);

  const dupRose = findTopBuilds(discs, { weaponId: '14160', set4Id: '34200', set2Id: '34200' }, CONFIG, 3);
  assert.equal(dupRose.ok, false);
  assert.equal(dupRose.reasonCode, 'DUPLICATE_SET');
  assert.match(dupRose.reason, /荊棘玫瑰/);

  const swapDup = computeSwapSubstatTargets(
    discs,
    { weaponId: '14160', set4Id: '34300', set2Id: '34300' },
    evaluateBuild(discs, { weaponId: '14160', set4Id: '34300' }, CONFIG),
    CONFIG
  );
  assert.equal(swapDup.ok, false);
  assert.equal(swapDup.reasonCode, 'DUPLICATE_SET');
});

test('換套反推回歸：強制保留基準組 4 顆星碑（可追平情境）與極神基準理論不可追平情境', () => {
  // 1) 可追平情境：星碑 4（含非預設槽位如 1,2,4,5 強盤）+ 啄木鳥 2（3,6 弱盤），換成星碑 4 + 荊棘玫瑰 2
  const reachableDiscs = [
    makeDisc({
      id: 'r1',
      setId: '34300',
      slot: 1,
      mainType: 'hp_flat',
      mainValue: 2200,
      substats: [
        { type: 'crit_rate', value: 7.2 },
        { type: 'def_pct', value: 14.4 },
      ],
      equipped: true,
    }),
    makeDisc({
      id: 'r2',
      setId: '34300',
      slot: 2,
      mainType: 'atk_flat',
      mainValue: 316,
      substats: [
        { type: 'crit_rate', value: 7.2 },
        { type: 'def_pct', value: 14.4 },
      ],
      equipped: true,
    }),
    makeDisc({
      id: 'r3',
      setId: '31000',
      slot: 3,
      mainType: 'def_flat',
      mainValue: 184,
      substats: [{ type: 'hp_flat', value: 448 }],
      equipped: true,
    }),
    makeDisc({
      id: 'r4',
      setId: '34300',
      slot: 4,
      mainType: 'crit_rate',
      mainValue: 24,
      substats: [{ type: 'def_pct', value: 14.4 }],
      equipped: true,
    }),
    makeDisc({
      id: 'r5',
      setId: '34300',
      slot: 5,
      mainType: 'fire_dmg',
      mainValue: 30,
      substats: [
        { type: 'crit_rate', value: 7.2 },
        { type: 'def_pct', value: 14.4 },
      ],
      equipped: true,
    }),
    makeDisc({
      id: 'r6',
      setId: '31000',
      slot: 6,
      mainType: 'def_pct',
      mainValue: 48,
      substats: [{ type: 'hp_flat', value: 448 }],
      equipped: true,
    }),
  ];
  const baseReachableEval = evaluateBuild(reachableDiscs, { weaponId: '14160', set4Id: '34300' }, CONFIG);
  const swapReachable = computeSwapSubstatTargets(
    reachableDiscs,
    { weaponId: '14160', set4Id: '34300', set2Id: '34200' },
    baseReachableEval,
    CONFIG
  );
  assert.equal(swapReachable.ok, true);
  assert.equal(swapReachable.unreachable, false);
  assert.ok(swapReachable.planB !== null);
  assert.deepEqual(
    swapReachable.planB.keptDiscs.map((d) => d.id).sort(),
    ['r1', 'r2', 'r4', 'r5']
  );
  assert.deepEqual(swapReachable.planB.newSlots, [3, 6]);
  assert.ok(swapReachable.planB.verified.expectedDamage >= baseReachableEval.expectedDamage - 1e-6);

  // 2) 基準盤極神導致理論不可追平情境（猩紅渴望 + 星碑 4 + 炎獄重金屬 2 已近滿暴並疊滿防與火傷，換成靈魂搖滾 2 理論無法追平）
  const godBaseDiscs = [
    makeDisc({
      id: 'g1',
      setId: '34300',
      slot: 1,
      mainType: 'hp_flat',
      mainValue: 2200,
      substats: [
        { type: 'crit_rate', value: 7.2 },
        { type: 'def_pct', value: 19.2 },
      ],
      equipped: true,
    }),
    makeDisc({
      id: 'g2',
      setId: '34300',
      slot: 2,
      mainType: 'atk_flat',
      mainValue: 316,
      substats: [
        { type: 'crit_rate', value: 7.2 },
        { type: 'def_pct', value: 19.2 },
      ],
      equipped: true,
    }),
    makeDisc({
      id: 'g3',
      setId: '34300',
      slot: 3,
      mainType: 'def_flat',
      mainValue: 184,
      substats: [
        { type: 'crit_rate', value: 7.2 },
        { type: 'def_pct', value: 19.2 },
      ],
      equipped: true,
    }),
    makeDisc({
      id: 'g4',
      setId: '34300',
      slot: 4,
      mainType: 'def_pct',
      mainValue: 48,
      substats: [{ type: 'crit_rate', value: 14.4 }],
      equipped: true,
    }),
    makeDisc({
      id: 'g5',
      setId: '32200',
      slot: 5,
      mainType: 'fire_dmg',
      mainValue: 30,
      substats: [
        { type: 'crit_rate', value: 14.4 },
        { type: 'def_pct', value: 4.8 },
      ],
      equipped: true,
    }),
    makeDisc({
      id: 'g6',
      setId: '32200',
      slot: 6,
      mainType: 'def_pct',
      mainValue: 48,
      substats: [{ type: 'crit_rate', value: 14.4 }],
      equipped: true,
    }),
  ];
  const godEval = evaluateBuild(godBaseDiscs, { weaponId: '14161', set4Id: '34300' }, CONFIG);
  const swapUnreachable = computeSwapSubstatTargets(
    godBaseDiscs,
    { weaponId: '14161', set4Id: '34300', set2Id: '31500' },
    godEval,
    CONFIG
  );
  assert.equal(swapUnreachable.ok, false);
  assert.equal(swapUnreachable.unreachable, true);
  assert.equal(swapUnreachable.planA, null);
  assert.equal(swapUnreachable.planB, null);
  assert.ok(swapUnreachable.maxAchievable !== null);
  assert.ok(swapUnreachable.maxAchievable.verified.expectedDamage < godEval.expectedDamage);
  assert.ok(swapUnreachable.maxAchievable.defPctRolls > 0);
  assert.ok(swapUnreachable.maxAchievable.crRolls + swapUnreachable.maxAchievable.defPctRolls > 0);
});

test('4 號位暴擊率主詞條自動以暴傷配平，不再推薦單盤 6 跳暴率', () => {
  // 構造與使用者截圖同結構之盤庫：保留星之碑 1,2,5,6（設為已裝備），新刷 3,4 號荊棘玫瑰
  const baseDiscs = [
    makeDisc({
      id: 's1',
      setId: '34300',
      slot: 1,
      mainType: 'hp_flat',
      mainValue: 2200,
      substats: [
        { type: 'crit_rate', value: 7.2 },
        { type: 'def_pct', value: 9.6 },
      ],
      equipped: true,
    }),
    makeDisc({
      id: 's2',
      setId: '34300',
      slot: 2,
      mainType: 'atk_flat',
      mainValue: 316,
      substats: [
        { type: 'crit_rate', value: 7.2 },
        { type: 'def_pct', value: 9.6 },
      ],
      equipped: true,
    }),
    makeDisc({
      id: 's3',
      setId: '31000',
      slot: 3,
      mainType: 'def_flat',
      mainValue: 184,
      substats: [
        { type: 'crit_rate', value: 9.6 },
        { type: 'def_pct', value: 9.6 },
      ],
      equipped: true,
    }),
    makeDisc({
      id: 's4',
      setId: '31000',
      slot: 4,
      mainType: 'crit_rate',
      mainValue: 24,
      substats: [
        { type: 'def_pct', value: 14.4 },
        { type: 'crit_dmg', value: 9.6 },
      ],
      equipped: true,
    }),
    makeDisc({
      id: 's5',
      setId: '34300',
      slot: 5,
      mainType: 'fire_dmg',
      mainValue: 30,
      substats: [
        { type: 'crit_rate', value: 7.2 },
        { type: 'def_pct', value: 9.6 },
      ],
      equipped: true,
    }),
    makeDisc({
      id: 's6',
      setId: '34300',
      slot: 6,
      mainType: 'def_pct',
      mainValue: 48,
      substats: [
        { type: 'crit_rate', value: 7.2 },
        { type: 'crit_dmg', value: 9.6 },
      ],
      equipped: true,
    }),
  ];

  const baselineEval = evaluateBuild(baseDiscs, { weaponId: '14160', set4Id: '34300' }, CONFIG);
  const swap = computeSwapSubstatTargets(
    baseDiscs,
    { weaponId: '14160', set4Id: '34300', set2Id: '34200' },
    baselineEval,
    CONFIG
  );

  assert.equal(swap.ok, true);
  assert.ok(swap.planB !== null);
  assert.deepEqual(swap.planB.newSlots, [3, 4]);
  assert.ok(swap.planB.maxSingleStat <= 4, `單盤單詞條跳數應 <= 4，實為 ${swap.planB.maxSingleStat}`);

  const slot4Disc = swap.planB.newDiscs.find((d) => d.slot === 4);
  assert.ok(slot4Disc);
  assert.equal(slot4Disc.mainStat.type, 'crit_rate');
  assert.equal(
    slot4Disc.substats.some((s) => s.type === 'crit_rate'),
    false
  );
  assert.ok(swap.planB.cdRolls > 0, '4號暴擊率路線應自動分配暴傷副詞條配平');

  for (const d of swap.planB.newDiscs) {
    assert.equal(validateDisc(d, CONFIG).status, 'ok');
  }

  const reVerified = evaluateBuild(
    [...swap.planB.keptDiscs, ...swap.planB.newDiscs],
    { weaponId: '14160', set4Id: '34300' },
    CONFIG
  );
  assert.ok(Math.abs(reVerified.expectedDamage - swap.planB.verified.expectedDamage) < 1e-6);
  assert.ok(reVerified.expectedDamage >= baselineEval.expectedDamage - 1e-6);
});

test('4 號位主詞條雙路線對比（暴擊率 vs 防禦力%）與不含 4 號位情境', () => {
  // 情境 A：高暴率基底，換 3,4 號為荊棘玫瑰 2 件套，兩條 4 號主詞條皆可追平且 4 號防禦盤允許暴傷副詞條
  const highCritBase = [
    makeDisc({
      id: 'hc1',
      setId: '34300',
      slot: 1,
      mainType: 'hp_flat',
      mainValue: 2200,
      substats: [
        { type: 'crit_rate', value: 12.0 },
        { type: 'def_pct', value: 9.6 },
      ],
      equipped: true,
    }),
    makeDisc({
      id: 'hc2',
      setId: '34300',
      slot: 2,
      mainType: 'atk_flat',
      mainValue: 316,
      substats: [
        { type: 'crit_rate', value: 12.0 },
        { type: 'def_pct', value: 9.6 },
      ],
      equipped: true,
    }),
    makeDisc({
      id: 'hc3',
      setId: '31000',
      slot: 3,
      mainType: 'def_flat',
      mainValue: 184,
      substats: [{ type: 'crit_rate', value: 4.8 }],
      equipped: true,
    }),
    makeDisc({
      id: 'hc4',
      setId: '31000',
      slot: 4,
      mainType: 'crit_rate',
      mainValue: 24,
      substats: [{ type: 'def_pct', value: 9.6 }],
      equipped: true,
    }),
    makeDisc({
      id: 'hc5',
      setId: '34300',
      slot: 5,
      mainType: 'fire_dmg',
      mainValue: 30,
      substats: [
        { type: 'crit_rate', value: 9.6 },
        { type: 'def_pct', value: 9.6 },
      ],
      equipped: true,
    }),
    makeDisc({
      id: 'hc6',
      setId: '34300',
      slot: 6,
      mainType: 'def_pct',
      mainValue: 48,
      substats: [{ type: 'crit_rate', value: 9.6 }],
      equipped: true,
    }),
  ];
  const highCritEval = evaluateBuild(highCritBase, { weaponId: '14160', set4Id: '34300' }, CONFIG);
  const swapBoth = computeSwapSubstatTargets(
    highCritBase,
    { weaponId: '14160', set4Id: '34300', set2Id: '34200' },
    highCritEval,
    CONFIG
  );

  assert.ok(swapBoth.slot4Comparisons !== null);
  assert.ok(swapBoth.slot4Comparisons.crit_rate);
  assert.ok(swapBoth.slot4Comparisons.def_pct);
  assert.equal(swapBoth.slot4Comparisons.def_pct.ok, true);

  const defRoutePlan = swapBoth.slot4Comparisons.def_pct.planB || swapBoth.slot4Comparisons.def_pct.planA;
  const defRouteSlot4 = defRoutePlan.newDiscs.find((d) => d.slot === 4);
  assert.equal(defRouteSlot4.mainStat.type, 'def_pct');
  assert.equal(
    defRouteSlot4.substats.some((s) => s.type === 'def_pct'),
    false
  );
  for (const d of defRoutePlan.newDiscs) {
    assert.equal(validateDisc(d, CONFIG).status, 'ok');
  }

  // 情境 B：4 號暴擊率可追平、4 號防禦力%理論極限低於基準（基準為星碑 4 + 炎獄 2，換成靈魂搖滾 2）
  const lowCritBase = [
    makeDisc({
      id: 'lc1',
      setId: '34300',
      slot: 1,
      mainType: 'hp_flat',
      mainValue: 2200,
      substats: [
        { type: 'def_pct', value: 24 },
        { type: 'crit_dmg', value: 9.6 },
      ],
      equipped: true,
    }),
    makeDisc({
      id: 'lc2',
      setId: '34300',
      slot: 2,
      mainType: 'atk_flat',
      mainValue: 316,
      substats: [
        { type: 'def_pct', value: 24 },
        { type: 'crit_dmg', value: 9.6 },
      ],
      equipped: true,
    }),
    makeDisc({
      id: 'lc3',
      setId: '32200',
      slot: 3,
      mainType: 'def_flat',
      mainValue: 184,
      substats: [
        { type: 'crit_rate', value: 9.6 },
        { type: 'crit_dmg', value: 14.4 },
        { type: 'def_pct', value: 4.8 },
      ],
      equipped: true,
    }),
    makeDisc({
      id: 'lc4',
      setId: '32200',
      slot: 4,
      mainType: 'crit_rate',
      mainValue: 24,
      substats: [
        { type: 'crit_dmg', value: 14.4 },
        { type: 'def_pct', value: 9.6 },
      ],
      equipped: true,
    }),
    makeDisc({
      id: 'lc5',
      setId: '34300',
      slot: 5,
      mainType: 'def_pct',
      mainValue: 48,
      substats: [
        { type: 'def_flat', value: 45 },
        { type: 'crit_dmg', value: 14.4 },
      ],
      equipped: true,
    }),
    makeDisc({
      id: 'lc6',
      setId: '34300',
      slot: 6,
      mainType: 'def_pct',
      mainValue: 48,
      substats: [
        { type: 'def_flat', value: 45 },
        { type: 'crit_dmg', value: 14.4 },
      ],
      equipped: true,
    }),
  ];
  const lowCritEval = evaluateBuild(lowCritBase, { weaponId: '14160', set4Id: '34300' }, CONFIG);
  const swapOneSide = computeSwapSubstatTargets(
    lowCritBase,
    { weaponId: '14160', set4Id: '34300', set2Id: '31500' },
    lowCritEval,
    CONFIG
  );

  assert.ok(swapOneSide.slot4Comparisons !== null);
  assert.equal(swapOneSide.slot4Comparisons.crit_rate.ok, true);
  assert.equal(swapOneSide.slot4Comparisons.def_pct.ok, false);
  assert.equal(swapOneSide.slot4Comparisons.def_pct.unreachable, true);
  assert.ok(
    swapOneSide.slot4Comparisons.def_pct.maxAchievable.verified.expectedDamage < lowCritEval.expectedDamage
  );

  // 情境 C：新刷部位不含 4 號位（保留 1,2,4,5 新刷 3,6），slot4Comparisons 應為 null
  const noSlot4Base = [
    makeDisc({ id: 'ns1', setId: '34300', slot: 1, mainType: 'hp_flat', mainValue: 2200, equipped: true }),
    makeDisc({ id: 'ns2', setId: '34300', slot: 2, mainType: 'atk_flat', mainValue: 316, equipped: true }),
    makeDisc({ id: 'ns3', setId: '31000', slot: 3, mainType: 'def_flat', mainValue: 184, equipped: true }),
    makeDisc({ id: 'ns4', setId: '34300', slot: 4, mainType: 'crit_rate', mainValue: 24, equipped: true }),
    makeDisc({ id: 'ns5', setId: '34300', slot: 5, mainType: 'fire_dmg', mainValue: 30, equipped: true }),
    makeDisc({ id: 'ns6', setId: '31000', slot: 6, mainType: 'def_pct', mainValue: 48, equipped: true }),
  ];
  const noSlot4Eval = evaluateBuild(noSlot4Base, { weaponId: '14160', set4Id: '34300' }, CONFIG);
  const swapNoSlot4 = computeSwapSubstatTargets(
    noSlot4Base,
    { weaponId: '14160', set4Id: '34300', set2Id: '34200' },
    noSlot4Eval,
    CONFIG
  );
  assert.equal(swapNoSlot4.slot4Comparisons, null);
});

test('重刷優先度診斷：錯主詞條與弱盤優先排序與代回驗證', () => {
  // 構造 6 盤：2,3,4,6 號中高練度（4~5 條有效詞條），1 號弱盤（0 有效副詞條），5 號裝錯主詞條 atk_pct
  const discs = [
    makeDisc({
      id: 'u1',
      setId: '34300',
      slot: 1,
      mainType: 'hp_flat',
      mainValue: 2200,
      substats: [{ type: 'hp_pct', value: 6 }],
    }),
    makeDisc({
      id: 'u2',
      setId: '34300',
      slot: 2,
      mainType: 'atk_flat',
      mainValue: 316,
      substats: [
        { type: 'crit_rate', value: 7.2 },
        { type: 'def_pct', value: 9.6 },
      ],
    }),
    makeDisc({
      id: 'u3',
      setId: '34300',
      slot: 3,
      mainType: 'def_flat',
      mainValue: 184,
      substats: [
        { type: 'crit_rate', value: 7.2 },
        { type: 'def_pct', value: 9.6 },
      ],
    }),
    makeDisc({
      id: 'u4',
      setId: '34300',
      slot: 4,
      mainType: 'crit_rate',
      mainValue: 24,
      substats: [
        { type: 'def_pct', value: 14.4 },
        { type: 'crit_dmg', value: 9.6 },
      ],
    }),
    makeDisc({
      id: 'u5',
      setId: '31000',
      slot: 5,
      mainType: 'atk_pct',
      mainValue: 30,
      substats: [{ type: 'crit_rate', value: 4.8 }],
    }),
    makeDisc({
      id: 'u6',
      setId: '31000',
      slot: 6,
      mainType: 'def_pct',
      mainValue: 48,
      substats: [
        { type: 'crit_rate', value: 9.6 },
        { type: 'crit_dmg', value: 4.8 },
      ],
    }),
  ];

  const options = { weaponId: '14160', set4Id: '34300', set2Id: '31000' };
  const buildEval = evaluateBuild(discs, options, CONFIG);
  const diag = analyzeUpgradePriorities(buildEval, options, CONFIG);

  assert.equal(diag.ok, true);
  assert.equal(diag.slots.length, 6);

  const slot5 = diag.slots.find((s) => s.slot === 5);
  assert.ok(slot5);
  assert.equal(slot5.isWrongMainStat, true);
  assert.equal(slot5.verdict, 'must_farm');
  assert.equal(slot5.minUpgradeTarget.mainChanged, true);
  assert.equal(diag.slots[0].slot, 5);

  const slot1 = diag.slots.find((s) => s.slot === 1);
  const slot4 = diag.slots.find((s) => s.slot === 4);
  const slot6 = diag.slots.find((s) => s.slot === 6);
  assert.ok(slot1.verdict === 'must_farm' || slot1.verdict === 'recommended');
  const idx1 = diag.slots.findIndex((s) => s.slot === 1);
  const idx4 = diag.slots.findIndex((s) => s.slot === 4);
  const idx6 = diag.slots.findIndex((s) => s.slot === 6);
  assert.ok(idx1 < idx4 && idx1 < idx6);

  for (const s of diag.slots) {
    if (!s.minUpgradeTarget) continue;
    const other5 = discs.filter((d) => d.slot !== s.slot);
    const reEval = evaluateBuild([...other5, s.minUpgradeTarget.newDisc], options, CONFIG);
    assert.ok(Math.abs(reEval.expectedDamage - s.minUpgradeTarget.newDamage) < 1e-6);
    assert.ok(s.minUpgradeTarget.gainPct >= 0.5);
  }
});

test('重刷優先度診斷：全畢業神盤建議停手與嚴重溢暴率改刷防禦', () => {
  const options = { weaponId: '14160', set4Id: '34300', set2Id: '31000' };

  // 情境 A：全 6 顆 8 跳極品神盤（大防拉滿 6 跳、暴率達 200% 滿暴），應全部建議停手
  const maxedDiscs = [
    makeDisc({
      id: 'm1',
      setId: '34300',
      slot: 1,
      mainType: 'hp_flat',
      mainValue: 2200,
      substats: [
        { type: 'def_pct', value: 28.8 },
        { type: 'crit_rate', value: 4.8 },
      ],
    }),
    makeDisc({
      id: 'm2',
      setId: '34300',
      slot: 2,
      mainType: 'atk_flat',
      mainValue: 316,
      substats: [
        { type: 'def_pct', value: 28.8 },
        { type: 'crit_rate', value: 4.8 },
      ],
    }),
    makeDisc({
      id: 'm3',
      setId: '34300',
      slot: 3,
      mainType: 'def_flat',
      mainValue: 184,
      substats: [
        { type: 'def_pct', value: 28.8 },
        { type: 'crit_rate', value: 4.8 },
      ],
    }),
    makeDisc({
      id: 'm4',
      setId: '34300',
      slot: 4,
      mainType: 'def_pct',
      mainValue: 48,
      substats: [
        { type: 'crit_rate', value: 14.4 },
        { type: 'crit_dmg', value: 9.6 },
      ],
    }),
    makeDisc({
      id: 'm5',
      setId: '31000',
      slot: 5,
      mainType: 'fire_dmg',
      mainValue: 30,
      substats: [
        { type: 'def_pct', value: 28.8 },
        { type: 'crit_rate', value: 4.8 },
      ],
    }),
    makeDisc({
      id: 'm6',
      setId: '31000',
      slot: 6,
      mainType: 'def_pct',
      mainValue: 48,
      substats: [
        { type: 'crit_rate', value: 14.4 },
        { type: 'crit_dmg', value: 9.6 },
      ],
    }),
  ];
  const maxEval = evaluateBuild(maxedDiscs, options, CONFIG);
  const maxDiag = analyzeUpgradePriorities(maxEval, options, CONFIG);
  assert.equal(maxDiag.ok, true);
  assert.equal(maxDiag.overallVerdict, 'stop');
  assert.deepEqual(maxDiag.topRecommendedSlots, []);
  for (const s of maxDiag.slots) {
    assert.equal(s.verdict, 'stop');
  }

  // 情境 B：嚴重溢暴（+12% 以上），1 號位雖有 4 條暴率但 0 大防，應識別可改刷少條大防提分
  const overcritDiscs = [
    makeDisc({
      id: 'oc1',
      setId: '34300',
      slot: 1,
      mainType: 'hp_flat',
      mainValue: 2200,
      substats: [{ type: 'crit_rate', value: 9.6 }],
    }),
    makeDisc({
      id: 'oc2',
      setId: '34300',
      slot: 2,
      mainType: 'atk_flat',
      mainValue: 316,
      substats: [{ type: 'crit_rate', value: 14.4 }],
    }),
    makeDisc({
      id: 'oc3',
      setId: '34300',
      slot: 3,
      mainType: 'def_flat',
      mainValue: 184,
      substats: [{ type: 'crit_rate', value: 14.4 }],
    }),
    makeDisc({
      id: 'oc4',
      setId: '34300',
      slot: 4,
      mainType: 'crit_rate',
      mainValue: 24,
      substats: [{ type: 'def_pct', value: 9.6 }],
    }),
    makeDisc({
      id: 'oc5',
      setId: '31000',
      slot: 5,
      mainType: 'fire_dmg',
      mainValue: 30,
      substats: [{ type: 'crit_rate', value: 12.0 }],
    }),
    makeDisc({
      id: 'oc6',
      setId: '31000',
      slot: 6,
      mainType: 'def_pct',
      mainValue: 48,
      substats: [{ type: 'crit_rate', value: 9.6 }],
    }),
  ];
  const overEval = evaluateBuild(overcritDiscs, options, CONFIG);
  assert.ok(overEval.critOverflow >= 0.12);
  const overDiag = analyzeUpgradePriorities(overEval, options, CONFIG);
  const ocSlot1 = overDiag.slots.find((s) => s.slot === 1);
  assert.ok(ocSlot1);
  assert.ok(ocSlot1.verdict === 'must_farm' || ocSlot1.verdict === 'recommended');
  assert.ok(ocSlot1.minUpgradeTarget.defPctRolls > 0);
});

// ---- Effective substat analytics (display only) ----

function makeRollBuild({
  crValue = 7.2,
  cdValue = 9.6,
  defPctValue = 9.6,
  defFlatValue = 30,
  penFlatValue = null,
} = {}) {
  const mains = {
    1: ['hp_flat', 2200],
    2: ['atk_flat', 316],
    3: ['def_flat', 184],
    4: ['def_pct', 48],
    5: ['fire_dmg', 30],
    6: ['def_pct', 48],
  };
  return [1, 2, 3, 4, 5, 6].map((slot) => {
    const [mainType, mainValue] = mains[slot];
    const substats = [];
    if (Number.isFinite(crValue)) substats.push({ type: 'crit_rate', value: crValue });
    if (Number.isFinite(cdValue)) substats.push({ type: 'crit_dmg', value: cdValue });
    if (Number.isFinite(defPctValue)) substats.push({ type: 'def_pct', value: defPctValue });
    if (slot === 2 && Number.isFinite(penFlatValue)) {
      substats.push({ type: 'pen_flat', value: penFlatValue });
    } else if (Number.isFinite(defFlatValue)) {
      substats.push({ type: 'def_flat', value: defFlatValue });
    }
    return makeDisc({
      id: `rb${slot}`,
      setId: slot <= 4 ? '34300' : '31000',
      slot,
      mainType,
      mainValue,
      substats,
    });
  });
}

const OPTIONS_14160 = { weaponId: '14160', set4Id: '34300', set2Id: '31000' };
const OPTIONS_13021 = { weaponId: '13021', set4Id: '34300', set2Id: '31000' };

test('小防係數與無溢出雙軌驗證（887 專武 / 797 大月卡）', () => {
  assert.equal(FORMULA_WEIGHTS.crit_rate, 1.0);
  assert.equal(FORMULA_WEIGHTS.crit_dmg, 0.7);
  assert.equal(FORMULA_WEIGHTS.def_pct, 0.7);
  assert.equal(FORMULA_WEIGHTS.def_flat_factor, 0.7);

  const ratio887 = 15 / (887 * 0.048);
  const ratio797 = 15 / (797 * 0.048);
  assert.ok(Math.abs(computeDefFlatRatio(887, CONFIG) - ratio887) < 1e-9);
  assert.ok(Math.abs(computeDefFlatRatio(797, CONFIG) - ratio797) < 1e-9);
  assert.equal(computeDefFlatRatio(0, CONFIG), 0);

  const discs = makeRollBuild();
  for (const [options, baseDef, ratio] of [
    [OPTIONS_14160, 887, ratio887],
    [OPTIONS_13021, 797, ratio797],
  ]) {
    const ev = evaluateBuild(discs, options, CONFIG);
    assert.equal(ev.baseDef, baseDef);
    assert.ok(ev.critOverflow < 1e-9);
    const eff = computeEffectiveSubstats(ev, CONFIG);
    assert.ok(Math.abs(eff.rawCrRolls - 18) < 1e-9);
    assert.ok(Math.abs(eff.rawCdRolls - 12) < 1e-9);
    assert.ok(Math.abs(eff.rawDefPctRolls - 12) < 1e-9);
    assert.ok(Math.abs(eff.rawDefFlatRolls - 12) < 1e-9);
    assert.equal(eff.wastedCdRolls, 0);
    assert.equal(eff.wastedCrRolls, 0);
    assert.ok(Math.abs(eff.defFlatRatio - ratio) < 1e-9);
    assert.ok(Math.abs(eff.actualEffectiveRolls - (42 + 12 * ratio)) < 1e-9);
    assert.ok(Math.abs(eff.formulaEquivalentRolls - (34.8 + 8.4 * ratio)) < 1e-9);
  }
});

test('輕度溢出：僅扣暴傷、暴率保持原值', () => {
  const ev = evaluateBuild(makeRollBuild({ crValue: 9.6 }), OPTIONS_14160, CONFIG);
  assert.ok(ev.critOverflow > 0 && ev.critOverflow < 12 * 0.0168);
  const eff = computeEffectiveSubstats(ev, CONFIG);
  assert.equal(eff.effCrRolls, eff.rawCrRolls);
  assert.ok(Math.abs(eff.wastedCdRolls - ev.critOverflow / 0.0168) < 1e-9);
  assert.equal(eff.wastedCrRolls, 0);
  assert.ok(Math.abs(eff.effCdRolls - (12 - eff.wastedCdRolls)) < 1e-9);
});

test('重度溢出：先扣光暴傷再扣暴率', () => {
  const ev = evaluateBuild(makeRollBuild({ crValue: 14.4 }), OPTIONS_14160, CONFIG);
  assert.ok(ev.critOverflow > 12 * 0.0168);
  const eff = computeEffectiveSubstats(ev, CONFIG);
  assert.equal(eff.effCdRolls, 0);
  assert.ok(Math.abs(eff.wastedCdRolls - 12) < 1e-9);
  assert.ok(Math.abs(eff.wastedCrRolls - (ev.critOverflow - 12 * 0.0168) / 0.024) < 1e-9);
  assert.ok(Math.abs(eff.effCrRolls - (36 - eff.wastedCrRolls)) < 1e-9);
});

test('極端溢出：無雙暴副詞條時所有輸出不為負', () => {
  const ev = evaluateBuild(
    makeRollBuild({ crValue: null, cdValue: null }),
    OPTIONS_14160,
    CONFIG
  );
  const eff = computeEffectiveSubstats({ ...ev, critOverflow: 0.5 }, CONFIG);
  assert.equal(eff.effCrRolls, 0);
  assert.equal(eff.effCdRolls, 0);
  for (const [key, value] of Object.entries(eff)) {
    if (typeof value === 'number') assert.ok(value >= 0, `${key} 不可為負`);
  }
  assert.ok(eff.penBonus.flatPen >= 0 && eff.penBonus.rolls >= 0);
});

test('穿透分離：穿透值不計入雙軌主總分', () => {
  const ev9 = evaluateBuild(makeRollBuild({ penFlatValue: 9 }), OPTIONS_14160, CONFIG);
  const ev27 = evaluateBuild(makeRollBuild({ penFlatValue: 27 }), OPTIONS_14160, CONFIG);
  const eff9 = computeEffectiveSubstats(ev9, CONFIG);
  const eff27 = computeEffectiveSubstats(ev27, CONFIG);
  assert.ok(Math.abs(eff9.actualEffectiveRolls - eff27.actualEffectiveRolls) < 1e-9);
  assert.ok(Math.abs(eff9.formulaEquivalentRolls - eff27.formulaEquivalentRolls) < 1e-9);
  assert.deepEqual(eff9.penBonus, { rolls: 1, flatPen: 9 });
  assert.deepEqual(eff27.penBonus, { rolls: 3, flatPen: 27 });
});

test('單盤 upgradeCount 與詞條 tier', () => {
  const sDisc = (value, type) =>
    makeDisc({
      id: `meta_${type}_${value}`,
      slot: 1,
      mainType: 'hp_flat',
      mainValue: 2200,
      substats: [{ type, value }],
    });
  const metaOf = (disc) => computeDiscSubstatMeta(disc, 887, CONFIG);
  assert.equal(metaOf(sDisc(2.4, 'crit_rate')).substats[0].upgradeCount, 0);
  assert.equal(metaOf(sDisc(7.2, 'crit_rate')).substats[0].upgradeCount, 2);
  assert.equal(metaOf(sDisc(15, 'def_flat')).substats[0].upgradeCount, 0);
  assert.equal(metaOf(sDisc(60, 'def_flat')).substats[0].upgradeCount, 3);

  const aDisc = normalizeDisc(
    {
      id: 'meta_a',
      setId: '34300',
      slot: 1,
      rank: 'A',
      level: 12,
      mainStat: { type: 'hp_flat', value: 2200 },
      substats: [{ type: 'crit_rate', value: 3.2 }],
    },
    CONFIG
  );
  assert.equal(metaOf(aDisc).substats[0].upgradeCount, 1);

  const mixed = makeDisc({
    id: 'meta_mixed',
    slot: 1,
    mainType: 'hp_flat',
    mainValue: 2200,
    substats: [
      { type: 'crit_rate', value: 2.4 },
      { type: 'def_flat', value: 15 },
      { type: 'pen_flat', value: 9 },
      { type: 'hp_pct', value: 3 },
    ],
  });
  const tiers = Object.fromEntries(metaOf(mixed).substats.map((s) => [s.type, s.tier]));
  assert.equal(tiers.crit_rate, 'core');
  assert.equal(tiers.def_flat, 'secondary');
  assert.equal(tiers.pen_flat, 'bonus');
  assert.equal(tiers.hp_pct, 'other');
});

test('純函式不變量：計算前後 buildEval 完全一致', () => {
  const ev = evaluateBuild(makeRollBuild(), OPTIONS_14160, CONFIG);
  const before = JSON.stringify(ev);
  computeEffectiveSubstats(ev, CONFIG);
  assert.equal(JSON.stringify(ev), before);
});

test('雙軌結構化訊息：findTopBuilds 的 reasonMsg 與既有中文 reason 共存', () => {
  const discs = makeStandardSet({ set4Id: '34300', set2Id: '31000' });
  const dup = findTopBuilds(discs, { weaponId: '14160', set4Id: '34300', set2Id: '34300' }, CONFIG, 3);
  assert.equal(dup.ok, false);
  assert.equal(dup.reasonCode, 'DUPLICATE_SET');
  assert.ok(dup.reason, '中文 reason 保留');
  assert.deepEqual(dup.reasonMsg, { code: 'ENGINE_DUPLICATE_SET', params: { setId: '34300' } });
});

test('雙軌結構化訊息：computeSwapSubstatTargets 缺基準時回 MISSING_BASELINE', () => {
  const discs = makeStandardSet({ set4Id: '34300', set2Id: '31000' });
  const res = computeSwapSubstatTargets(
    discs,
    { weaponId: '14160', set4Id: '34200', set2Id: 'auto' },
    null,
    CONFIG
  );
  assert.equal(res.ok, false);
  assert.ok(res.reason, '中文 reason 保留');
  assert.deepEqual(res.reasonMsg, { code: 'ENGINE_MISSING_BASELINE', params: {} });
});

test('雙軌結構化訊息：analyzeUpgradePriorities 的 summaryMsg/reasonMsg/currentSubstatItems', () => {
  const discs = makeStandardSet({ set4Id: '34300', set2Id: '31000' });
  const ev = evaluateBuild(discs, OPTIONS_14160, CONFIG);
  const diag = analyzeUpgradePriorities(ev, OPTIONS_14160, CONFIG);
  assert.equal(diag.ok, true);
  assert.ok(diag.summaryText, '中文 summaryText 保留');
  assert.ok(diag.summaryMsg && diag.summaryMsg.code.startsWith('ENGINE_UPGRADE_SUMMARY_'));
  assert.ok(Array.isArray(diag.slots) && diag.slots.length === 6);
  for (const s of diag.slots) {
    assert.ok(s.reasonText, '中文 reasonText 保留');
    assert.ok(s.reasonMsg && s.reasonMsg.code.startsWith('ENGINE_UPGRADE_'), `slot ${s.slot} 缺 reasonMsg`);
    assert.ok(Array.isArray(s.currentSubstatItems), `slot ${s.slot} 缺 currentSubstatItems`);
    assert.ok(s.currentSubstatSummary !== undefined);
    for (const item of s.currentSubstatItems) {
      assert.ok(typeof item.type === 'string' && item.type);
      assert.ok(Number.isFinite(item.rolls));
    }
  }
});

test('知更鳥隊伍增益：主開關無效化、0+0／0+1／0+1+M1 手算驗證與荊棘玫瑰門檻', () => {
  const discs = makeStandardSet({ extraCr: 12, extraDefPct: 14.4 });
  const baseOptions = { weaponId: '14160', set4Id: '34300' };
  const baseline = evaluateBuild(discs, baseOptions, CONFIG);
  const robin = CONFIG.teammates.robin;

  // 主開關未勾選時，子選項即使為 true 也必須全數忽略。
  const ignoredBuffs = resolveTeamBuffs(
    { ...baseOptions, hasRobin: false, robinSig: true, robinM1: true },
    CONFIG
  );
  assert.deepEqual(ignoredBuffs, { inDefFlat: 0, inDmg: 0, defIgnore: 0, additionalRuiCritDmg: 0 });
  const ignoredEval = evaluateBuild(
    discs,
    { ...baseOptions, hasRobin: false, robinSig: true, robinM1: true },
    CONFIG
  );
  assert.equal(ignoredEval.expectedDamage, baseline.expectedDamage);
  assert.equal(ignoredEval.inDef, ignoredEval.outDef);
  assert.deepEqual(ignoredEval.teamBuffs, ignoredBuffs);

  const capped = baseline.inCritRateCapped; // 1.673
  const cases = [
    ['0+0', { hasRobin: true }, 0, 0, 0],
    ['0+1（專武）', { hasRobin: true, robinSig: true }, robin.signature.inDmg, robin.signature.additionalRuiCritDmg, 0],
    [
      '0+1+M1',
      { hasRobin: true, robinSig: true, robinM1: true },
      robin.signature.inDmg,
      robin.signature.additionalRuiCritDmg,
      robin.m1.defIgnore,
    ],
  ];
  for (const [label, extra, sigDmg, sigCritDmg, m1Ignore] of cases) {
    const options = { ...baseOptions, ...extra };
    const ev = evaluateBuild(discs, options, CONFIG);
    const buffs = resolveTeamBuffs(options, CONFIG);
    assert.equal(buffs.inDefFlat, robin.inDefFlat);
    assert.equal(buffs.inDmg, robin.inDmg + sigDmg);
    assert.equal(buffs.defIgnore, m1Ignore);
    assert.equal(buffs.additionalRuiCritDmg, sigCritDmg);

    // 手算：inDef = outDef + 1000；m = 1.75 + 專武 0.15；dmgMult = 1.50 + 0.38(+0.17)
    // defIgnore = 0.20(core) + 0.20(set4) + 0.20(M1，上限 1)；其餘乘區沿用基準組。
    const inDef = baseline.outDef + robin.inDefFlat;
    const m = 1.75 + sigCritDmg;
    const critMult = capped <= 1 ? 1 + capped * m : (1 + m) * (1 + (capped - 1) * m);
    const dmgMult = 1.5 + robin.inDmg + sigDmg;
    const defIgnore = 0.4 + m1Ignore;
    const defMult =
      CONFIG.enemy.attackerLevelFactor /
      (CONFIG.enemy.enemyBaseDef * (1 - defIgnore) + CONFIG.enemy.attackerLevelFactor);
    const expected = inDef * dmgMult * defMult * critMult * baseline.multipliers.ruiDmgMult;
    assert.ok(
      Math.abs(ev.expectedDamage - expected) / expected < 0.001,
      `${label}: ${ev.expectedDamage} vs ${expected}`
    );
    assert.ok(Math.abs(ev.inDef - inDef) < 1e-9, label);
    assert.equal(ev.multipliers.inDef, ev.inDef);
    assert.equal(ev.outDef, baseline.outDef);
    assert.ok(Math.abs(ev.defIgnore - defIgnore) < 1e-9);
    assert.deepEqual(ev.teamBuffs, buffs);
  }

  // 荊棘玫瑰 4 件套門檻仍只認 outDef，不被知更鳥局內 +1000 防禦拉高。
  const lowDefDiscs = [
    makeDisc({ id: 'r1', setId: '34200', slot: 1, mainType: 'hp_flat', mainValue: 2200 }),
    makeDisc({ id: 'r2', setId: '34200', slot: 2, mainType: 'atk_flat', mainValue: 316 }),
    makeDisc({ id: 'r3', setId: '34200', slot: 3, level: 0, mainType: 'def_flat', mainValue: 15 }),
    makeDisc({ id: 'r4', setId: '34200', slot: 4, mainType: 'crit_rate', mainValue: 24 }),
    makeDisc({ id: 'r5', setId: '31000', slot: 5, mainType: 'fire_dmg', mainValue: 30 }),
    makeDisc({ id: 'r6', setId: '31000', slot: 6, mainType: 'energy_regen', mainValue: 60 }),
  ];
  const thorned = evaluateBuild(
    lowDefDiscs,
    { weaponId: '13021', set4Id: '34200', hasRobin: true, robinSig: true, robinM1: true },
    CONFIG
  );
  assert.ok(thorned.outDef < 1000);
  assert.ok(thorned.inDef >= 1000);
  assert.equal(thorned.set4InCr, 0);
  const thornedNoRobin = evaluateBuild(lowDefDiscs, { weaponId: '13021', set4Id: '34200' }, CONFIG);
  assert.equal(thorned.set4InCr, thornedNoRobin.set4InCr);
  assert.equal(thorned.outDef, thornedNoRobin.outDef);
});

test('換套反推回歸：知更鳥全開時反推目標代回 evaluateBuild 誤差 < 1e-6', () => {
  const discs = makeStandardSet({ extraCr: 12, extraDefPct: 14.4 }).map((d) => ({ ...d, equipped: true }));
  const options = {
    weaponId: '14160',
    set4Id: '34300',
    set2Id: '31000',
    hasRobin: true,
    robinSig: true,
    robinM1: true,
  };
  const baselineEval = evaluateBuild(discs, options, CONFIG);
  const swap = computeSwapSubstatTargets(discs, { ...options, set4Id: '34200' }, baselineEval, CONFIG);
  assert.equal(swap.ok, true);
  assert.ok(swap.planB);
  const reVerify = evaluateBuild(
    [...swap.planB.keptDiscs, ...swap.planB.newDiscs],
    { ...options, set4Id: '34200' },
    CONFIG
  );
  assert.ok(Math.abs(reVerify.expectedDamage - swap.planB.verified.expectedDamage) < 1e-6);
  assert.ok(Math.abs(reVerify.inDef - swap.planB.verified.inDef) < 1e-6);
  assert.ok(swap.planB.verified.expectedDamage >= baselineEval.expectedDamage - 1e-6);
});
