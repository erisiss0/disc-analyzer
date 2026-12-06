/**
 * 挽晝驅動盤分析器 — 完整銳化傷害計算、分桶精確窮舉、已裝備對比與換套反推引擎。
 * 純 ES Module，同時相容瀏覽器與 Node.js (`node --test`)。
 */

import { validateDisc } from './validator.js';

const SLOT_PAIRS_15 = (() => {
  const pairs = [];
  for (let a = 1; a <= 6; a += 1) {
    for (let b = a + 1; b <= 6; b += 1) {
      pairs.push([a, b]);
    }
  }
  return pairs;
})();

function getWeapon(weaponId, config) {
  return config.weapons.find((w) => w.id === weaponId) || config.weapons[0];
}

function getSet(setId, config) {
  return config.discSets.find((s) => s.id === setId) || null;
}

/**
 * 計算當前配裝條件下的「局外目標滿暴擊率」（小數，例如 1.48 代表 148%）。
 * @param {object} options
 * @param {object} config
 * @param {number|null} [explicitSet4InCr]
 * @returns {number}
 */
export function computeTargetOutCritRate(options, config, explicitSet4InCr = null) {
  const { agent } = config;
  const weapon = getWeapon(options.weaponId, config);
  const set4Obj = getSet(options.set4Id, config);
  let set4InCr = 0;

  if (typeof explicitSet4InCr === 'number') {
    set4InCr = explicitSet4InCr;
  } else if (set4Obj?.fourPiece) {
    if (Array.isArray(set4Obj.fourPiece.dynamicInCritRateByOutDef)) {
      set4InCr = set4Obj.fourPiece.dynamicInCritRateByOutDef[0]?.inCritRate || 0;
    } else {
      set4InCr = set4Obj.fourPiece.inCritRate || 0;
    }
  }

  return agent.inCritRateCap - agent.coreInCritRate - (weapon.inCritRate || 0) - set4InCr;
}

function extractDiscStatTotals(disc) {
  const totals = {
    defPct: 0,
    defFlat: 0,
    critRate: 0,
    critDmg: 0,
    fireDmg: 0,
    penRatio: 0,
    flatPen: 0,
  };

  const applyStat = (stat) => {
    if (!stat || !stat.type || !Number.isFinite(stat.value)) return;
    switch (stat.type) {
      case 'def_pct':
        totals.defPct += stat.value / 100;
        break;
      case 'def_flat':
        totals.defFlat += stat.value;
        break;
      case 'crit_rate':
        totals.critRate += stat.value / 100;
        break;
      case 'crit_dmg':
        totals.critDmg += stat.value / 100;
        break;
      case 'fire_dmg':
        totals.fireDmg += stat.value / 100;
        break;
      case 'pen_ratio':
        totals.penRatio += stat.value / 100;
        break;
      case 'pen_flat':
        totals.flatPen += stat.value;
        break;
      default:
        break;
    }
  };

  applyStat(disc.mainStat);
  if (Array.isArray(disc.substats)) {
    for (const sub of disc.substats) {
      applyStat(sub);
    }
  }
  return totals;
}

/**
 * 評估一組 6 顆（1～6 號位）驅動盤在指定音擎／精煉／目標 4 件套下的完整面板與銳化期望傷害。
 * @param {object[]} discs6
 * @param {object} options
 * @param {object} config
 * @returns {object}
 */
export function evaluateBuild(discs6, options, config) {
  if (!Array.isArray(discs6) || discs6.length !== 6) {
    throw new Error('evaluateBuild 需要剛好 6 顆驅動盤');
  }
  const slotSeen = new Set();
  for (const d of discs6) {
    if (!d || !Number.isInteger(d.slot) || d.slot < 1 || d.slot > 6 || slotSeen.has(d.slot)) {
      throw new Error('evaluateBuild 必須涵蓋不重複的 1～6 號位驅動盤');
    }
    slotSeen.add(d.slot);
  }

  const { agent, enemy } = config;
  const weapon = getWeapon(options.weaponId, config);
  const refinement = String(options.refinement || 1);

  let discDefPct = 0;
  let discFlatDef = 0;
  let discCritRate = 0;
  let discCritDmg = 0;
  let discFireDmg = 0;
  let discPenRatio = 0;
  let discFlatPen = 0;

  const setCounts = new Map();
  for (const disc of discs6) {
    const t = disc._cachedTotals || extractDiscStatTotals(disc);
    discDefPct += t.defPct;
    discFlatDef += t.defFlat;
    discCritRate += t.critRate;
    discCritDmg += t.critDmg;
    discFireDmg += t.fireDmg;
    discPenRatio += t.penRatio;
    discFlatPen += t.flatPen;
    if (disc.setId) {
      setCounts.set(disc.setId, (setCounts.get(disc.setId) || 0) + 1);
    }
  }

  // 2 件套（任一達 ≥2 件的套裝皆生效一次）
  let set2OutDefPct = 0;
  let set2OutCr = 0;
  let set2OutCd = 0;
  let set2FireDmg = 0;
  let set2PenRatio = 0;
  const activeTwoPieceIds = [];

  for (const [sid, cnt] of setCounts.entries()) {
    if (cnt >= 2) {
      const sObj = getSet(sid, config);
      if (sObj) {
        activeTwoPieceIds.push(sid);
        const tp = sObj.twoPiece || {};
        set2OutDefPct += tp.outDefPct || 0;
        set2OutCr += tp.outCritRate || 0;
        set2OutCd += tp.outCritDmg || 0;
        set2FireDmg += tp.fireDmg || 0;
        set2PenRatio += tp.penRatio || 0;
      }
    }
  }

  const baseDef = agent.baseDef + weapon.baseDef;
  const outDef = baseDef * (1 + (weapon.outDefPct || 0) + set2OutDefPct + discDefPct) + discFlatDef;
  const outCritDmg = agent.baseOutCritDmg + discCritDmg + set2OutCd;
  const outEffCritRate =
    agent.baseOutCritRate +
    (weapon.outCritRate || 0) +
    set2OutCr +
    discCritRate +
    outCritDmg * agent.passiveCritDmgToCritRate;

  // 4 件套（依選定的 set4Id，或盤組內實際達 ≥4 件的套裝）
  let activeSet4Id = null;
  if (options.set4Id && (setCounts.get(options.set4Id) || 0) >= 4) {
    activeSet4Id = options.set4Id;
  } else {
    for (const [sid, cnt] of setCounts.entries()) {
      if (cnt >= 4) {
        activeSet4Id = sid;
        break;
      }
    }
  }

  let set4InCr = 0;
  let set4InDmg = 0;
  let set4DefIgnore = 0;
  if (activeSet4Id) {
    const s4 = getSet(activeSet4Id, config);
    const fp = s4?.fourPiece;
    if (fp) {
      set4InDmg = fp.inDmg || 0;
      set4DefIgnore = fp.defIgnore || 0;
      if (Array.isArray(fp.dynamicInCritRateByOutDef)) {
        const sortedTiers = [...fp.dynamicInCritRateByOutDef].sort((a, b) => b.minOutDef - a.minOutDef);
        for (const tier of sortedTiers) {
          if (outDef >= tier.minOutDef) {
            set4InCr = tier.inCritRate;
            break;
          }
        }
      } else {
        set4InCr = fp.inCritRate || 0;
      }
    }
  }

  const inCritRateRaw = outEffCritRate + agent.coreInCritRate + (weapon.inCritRate || 0) + set4InCr;
  const inCritRateCapped = Math.min(agent.inCritRateCap, Math.max(0, inCritRateRaw));
  const critOverflow = Math.max(0, inCritRateRaw - agent.inCritRateCap);

  const m = agent.baseRuiCritDmg + agent.additionalRuiCritDmg; // 1.75
  const critMult =
    inCritRateCapped <= 1
      ? 1 + inCritRateCapped * m
      : (1 + m) * (1 + (inCritRateCapped - 1) * m);

  let bloodmarrowDmg = 0;
  if (weapon.refinements) {
    const refSpec = weapon.refinements[refinement] || weapon.refinements['1'];
    if (refSpec) {
      const overflowAbove100Pct = Math.max(0, inCritRateCapped - 1) * 100;
      bloodmarrowDmg = Math.min(refSpec.cap, overflowAbove100Pct * refSpec.ratePer1Pct);
    }
  }

  const dmgMult = 1 + discFireDmg + set2FireDmg + (weapon.inFireDmg || 0) + bloodmarrowDmg + set4InDmg;
  const ruiDmgMult = 1 + (weapon.inFireRuiDmg || 0);

  const defIgnore = agent.coreDefIgnore + set4DefIgnore;
  const penRatio = discPenRatio + set2PenRatio;
  const effEnemyDef = Math.max(0, enemy.enemyBaseDef * (1 - defIgnore) * (1 - penRatio) - discFlatPen);
  const defMult = enemy.attackerLevelFactor / (effEnemyDef + enemy.attackerLevelFactor);

  const expectedDamage = outDef * dmgMult * defMult * critMult * ruiDmgMult;
  const targetOutCritRate = computeTargetOutCritRate(options, config, set4InCr);

  const secondarySet2Id = activeTwoPieceIds.find((sid) => sid !== activeSet4Id) || null;

  return {
    discs: [...discs6].sort((a, b) => a.slot - b.slot),
    weaponId: weapon.id,
    refinement: Number(refinement),
    activeSet4Id,
    secondarySet2Id,
    activeTwoPieceIds,
    baseDef,
    outDef,
    outCritDmg,
    outEffCritRate,
    targetOutCritRate,
    inCritRateRaw,
    inCritRateCapped,
    critOverflow,
    isFullCrit: inCritRateRaw >= agent.inCritRateCap - 1e-9,
    set4InCr,
    bloodmarrowDmg,
    penRatio,
    flatPen: discFlatPen,
    defIgnore,
    effEnemyDef,
    multipliers: {
      outDef,
      dmgMult,
      defMult,
      critMult,
      ruiDmgMult,
    },
    expectedDamage,
  };
}

/**
 * 規定排序鍵：expectedDamage 降冪（相對差 < 1e-6 平手）→ outDef 降冪 → flatPen 降冪 → critOverflow 升冪。
 */
export function compareBuildEvals(a, b, relTol = 1e-6) {
  const maxDmg = Math.max(a.expectedDamage, b.expectedDamage);
  if (maxDmg > 0 && Math.abs(a.expectedDamage - b.expectedDamage) / maxDmg >= relTol) {
    return b.expectedDamage - a.expectedDamage;
  }
  if (Math.abs(a.outDef - b.outDef) > 1e-9) {
    return b.outDef - a.outDef;
  }
  if (Math.abs(a.flatPen - b.flatPen) > 1e-9) {
    return b.flatPen - a.flatPen;
  }
  return a.critOverflow - b.critOverflow;
}

function pruneBucketIfLarge(discs, maxKeep = 12) {
  if (discs.length <= maxKeep) return discs;
  // 僅在單槽位同套裝超過 maxKeep 顆時進行嚴格 Pareto 去冗餘（保留未支配極值點）
  const enriched = discs.map((d) => {
    const t = d._cachedTotals || extractDiscStatTotals(d);
    const effCr = t.critRate + t.critDmg * 0.35;
    return { disc: d, t, effCr };
  });

  const nonDominated = [];
  for (let i = 0; i < enriched.length; i += 1) {
    const a = enriched[i];
    let dominated = false;
    for (let j = 0; j < enriched.length; j += 1) {
      if (i === j) continue;
      const b = enriched[j];
      const geAll =
        b.t.defPct >= a.t.defPct - 1e-9 &&
        b.t.defFlat >= a.t.defFlat - 1e-9 &&
        b.t.fireDmg >= a.t.fireDmg - 1e-9 &&
        b.t.penRatio >= a.t.penRatio - 1e-9 &&
        b.t.flatPen >= a.t.flatPen - 1e-9;
      if (!geAll) continue;
      // 嚴格保留暴率相等且其餘全面勝出者（不影響 critOverflow 平手排序）
      const sameCr = Math.abs(b.effCr - a.effCr) < 1e-9;
      const strictlyBetter =
        b.t.defPct > a.t.defPct + 1e-9 ||
        b.t.defFlat > a.t.defFlat + 1e-9 ||
        b.t.fireDmg > a.t.fireDmg + 1e-9 ||
        b.t.penRatio > a.t.penRatio + 1e-9 ||
        b.t.flatPen > a.t.flatPen + 1e-9;
      if (sameCr && strictlyBetter) {
        dominated = true;
        break;
      }
      if (sameCr && !strictlyBetter && j < i) {
        // 完全同有效詞條數值時保留較前者
        dominated = true;
        break;
      }
    }
    if (!dominated) {
      nonDominated.push(a.disc);
    }
  }
  return nonDominated;
}

function insertTopK(topList, candidate, topK, relTol) {
  topList.push(candidate);
  topList.sort((a, b) => compareBuildEvals(a, b, relTol));
  if (topList.length > topK) {
    topList.length = topK;
  }
}

/**
 * 排除 pending_review 盤後，分桶精確窮舉所有合法 4+2 組合並回傳 Top K、已裝備評估與缺槽位診斷。
 * @param {object[]} inventory
 * @param {object} options
 * @param {object} config
 * @param {number} [topK=3]
 * @returns {object}
 */
export function findTopBuilds(inventory, options, config, topK = 3) {
  const relTol = config.tieBreakerRelTol ?? 1e-6;
  const eligible = [];
  for (const rawDisc of inventory || []) {
    if (!rawDisc) continue;
    const v = rawDisc.validation || validateDisc(rawDisc, config);
    if (v.status === 'pending_review') continue;
    eligible.push({
      ...rawDisc,
      _cachedTotals: extractDiscStatTotals(rawDisc),
    });
  }

  if (options?.set2Id && options.set2Id !== 'auto' && options.set2Id === options.set4Id) {
    const dupSetName = getSet(options.set4Id, config)?.name || options.set4Id;
    return {
      ok: false,
      reasonCode: 'DUPLICATE_SET',
      reason: `2 件套與 4 件套不可同為《${dupSetName}》，無法觸發 4+2 雙套裝效果，請改選其他 2 件套或「自動挑選最優 2 件套」。`,
      topBuilds: [],
      equippedEval: null,
      diagnostics: {
        eligibleCount: eligible.length,
        missingSlots: [],
        set4Slots: [],
        set4SlotCount: 0,
        set2Id: options.set2Id,
        set2SlotsCount: 0,
        candidateTwoPieces: [],
      },
    };
  }

  // 計算「目前已裝備」基準（需剛好涵蓋 1～6 號位）
  const equippedBySlot = new Map();
  for (const d of eligible) {
    if (d.equipped && !equippedBySlot.has(d.slot)) {
      equippedBySlot.set(d.slot, d);
    }
  }
  let equippedEval = null;
  if (equippedBySlot.size === 6) {
    const equipped6 = [1, 2, 3, 4, 5, 6].map((s) => equippedBySlot.get(s));
    equippedEval = evaluateBuild(equipped6, { ...options, set4Id: null }, config);
  }

  const bySlot = { 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] };
  const setSlotsMap = new Map();
  for (const d of eligible) {
    if (bySlot[d.slot]) {
      bySlot[d.slot].push(d);
    }
    if (d.setId) {
      if (!setSlotsMap.has(d.setId)) setSlotsMap.set(d.setId, new Set());
      setSlotsMap.get(d.setId).add(d.slot);
    }
  }

  const missingSlots = [1, 2, 3, 4, 5, 6].filter((s) => bySlot[s].length === 0);
  const set4SlotsSet = setSlotsMap.get(options.set4Id) || new Set();
  const set4SlotCount = set4SlotsSet.size;

  // 決定候選 2 件套清單
  let candidateTwoPieces = [];
  if (options.set2Id && options.set2Id !== 'auto') {
    if (options.set2Id !== options.set4Id) {
      candidateTwoPieces = [options.set2Id];
    }
  } else {
    for (const sObj of config.discSets) {
      if (sObj.id === options.set4Id) continue;
      const slotsSet = setSlotsMap.get(sObj.id);
      if (slotsSet && slotsSet.size >= 2) {
        candidateTwoPieces.push(sObj.id);
      }
    }
  }

  const set4BySlot = {};
  for (let s = 1; s <= 6; s += 1) {
    set4BySlot[s] = pruneBucketIfLarge(bySlot[s].filter((d) => d.setId === options.set4Id));
  }

  const topBuilds = [];
  for (const s2Id of candidateTwoPieces) {
    const s2BySlot = {};
    for (let s = 1; s <= 6; s += 1) {
      s2BySlot[s] = pruneBucketIfLarge(bySlot[s].filter((d) => d.setId === s2Id));
    }

    for (const [p1, p2] of SLOT_PAIRS_15) {
      const b2a = s2BySlot[p1];
      const b2b = s2BySlot[p2];
      if (b2a.length === 0 || b2b.length === 0) continue;

      const fourSlots = [1, 2, 3, 4, 5, 6].filter((s) => s !== p1 && s !== p2);
      const b4a = set4BySlot[fourSlots[0]];
      const b4b = set4BySlot[fourSlots[1]];
      const b4c = set4BySlot[fourSlots[2]];
      const b4d = set4BySlot[fourSlots[3]];
      if (!b4a.length || !b4b.length || !b4c.length || !b4d.length) continue;

      for (const d1 of b4a) {
        for (const d2 of b4b) {
          for (const d3 of b4c) {
            for (const d4 of b4d) {
              for (const d5 of b2a) {
                for (const d6 of b2b) {
                  const result = evaluateBuild([d1, d2, d3, d4, d5, d6], options, config);
                  insertTopK(topBuilds, result, topK, relTol);
                }
              }
            }
          }
        }
      }
    }
  }

  if (equippedEval) {
    for (const build of topBuilds) {
      build.deltaPct =
        equippedEval.expectedDamage > 0
          ? ((build.expectedDamage - equippedEval.expectedDamage) / equippedEval.expectedDamage) * 100
          : 0;
    }
  }

  const set2SlotsCount =
    options.set2Id && options.set2Id !== 'auto'
      ? (setSlotsMap.get(options.set2Id)?.size || 0)
      : candidateTwoPieces.length;

  return {
    ok: topBuilds.length > 0,
    topBuilds,
    equippedEval,
    diagnostics: {
      eligibleCount: eligible.length,
      missingSlots,
      set4Slots: [...set4SlotsSet].sort((a, b) => a - b),
      set4SlotCount,
      set2Id: options.set2Id || 'auto',
      set2SlotsCount,
      candidateTwoPieces,
    },
  };
}

function getMainStatCandidatesForSlot(slot) {
  switch (slot) {
    case 1:
      return [{ type: 'hp_flat', value: 2200 }];
    case 2:
      return [{ type: 'atk_flat', value: 316 }];
    case 3:
      return [{ type: 'def_flat', value: 184 }];
    case 4:
      return [
        { type: 'crit_rate', value: 24 },
        { type: 'def_pct', value: 48 },
      ];
    case 5:
      return [
        { type: 'fire_dmg', value: 30 },
        { type: 'def_pct', value: 48 },
        { type: 'pen_ratio', value: 24 },
      ];
    case 6:
      return [{ type: 'def_pct', value: 48 }];
    default:
      return [];
  }
}

function buildMainStatPlans(newSlots) {
  let plans = [[]];
  for (const slot of newSlots) {
    const candidates = getMainStatCandidatesForSlot(slot);
    const nextPlans = [];
    for (const p of plans) {
      for (const m of candidates) {
        nextPlans.push([...p, { slot, mainStat: m }]);
      }
    }
    plans = nextPlans;
  }
  return plans;
}

/**
 * 將 (crRolls, defPctRolls, cdRolls) 實體化為符合 S+15 規則的虛擬驅動盤陣列。
 */
function allocateVirtualDiscs(mainPlan, setId, crRolls, defPctRolls, config, cdRolls = 0) {
  const stepCr = config.substatRolls.S.crit_rate;
  const stepCd = config.substatRolls.S.crit_dmg;
  const stepDef = config.substatRolls.S.def_pct;

  const states = mainPlan.map((item) => {
    const mType = item.mainStat.type;
    const capCr = mType === 'crit_rate' ? 0 : 6;
    const capDef = mType === 'def_pct' ? 0 : 6;
    const capCd = mType === 'crit_rate' ? 6 : 0;
    const capSum = mType === 'def_pct' ? 6 : 7;
    return {
      slot: item.slot,
      mainStat: item.mainStat,
      capCr,
      capDef,
      capCd,
      capSum,
      cr: 0,
      def: 0,
      cd: 0,
    };
  });

  // 1) 先將 crRolls 放入無法放 def_pct 的槽位，再平均分給可雙吃的槽位
  let remCr = crRolls;
  const crOnlySlots = states.filter((s) => s.capCr > 0 && s.capDef === 0);
  const bothSlots = states.filter((s) => s.capCr > 0 && s.capDef > 0);
  for (const st of crOnlySlots) {
    const take = Math.min(remCr, st.capCr);
    st.cr += take;
    remCr -= take;
  }
  if (remCr > 0 && bothSlots.length > 0) {
    let idx = 0;
    while (remCr > 0) {
      const st = bothSlots[idx % bothSlots.length];
      if (st.cr < st.capCr) {
        st.cr += 1;
        remCr -= 1;
      } else if (bothSlots.every((x) => x.cr >= x.capCr)) {
        break;
      }
      idx += 1;
    }
  }
  if (remCr > 0) return null;

  // 2) 若有指定 crit_dmg 跳數，分配給 crit_rate 主詞條槽位（如 4 號暴率盤）
  let remCd = cdRolls;
  const critMainSlots = states.filter((s) => s.capCd > 0);
  for (const st of critMainSlots) {
    const take = Math.min(remCd, st.capCd, st.capSum);
    st.cd += take;
    remCd -= take;
  }
  if (remCd > 0) return null;

  // 3) 先將 defPctRolls 放入無法放 cr 的槽位（含 4 號暴率盤），再放入可雙吃的槽位（不超過 capSum）
  let remDef = defPctRolls;
  const defOnlySlots = states.filter((s) => s.capDef > 0 && s.capCr === 0);
  for (const st of defOnlySlots) {
    const room = Math.min(st.capDef, st.capSum - st.cd);
    const take = Math.min(remDef, Math.max(0, room));
    st.def += take;
    remDef -= take;
  }
  for (const st of bothSlots) {
    const room = Math.min(st.capDef, st.capSum - st.cr);
    const take = Math.min(remDef, Math.max(0, room));
    st.def += take;
    remDef -= take;
  }
  if (remDef > 0) return null;

  const setObj = getSet(setId, config);
  return states.map((st) => {
    const substats = [];
    if (st.cr > 0) {
      substats.push({ type: 'crit_rate', value: Number((st.cr * stepCr).toFixed(2)) });
    }
    if (st.cd > 0) {
      substats.push({ type: 'crit_dmg', value: Number((st.cd * stepCd).toFixed(2)) });
    }
    if (st.def > 0) {
      substats.push({ type: 'def_pct', value: Number((st.def * stepDef).toFixed(2)) });
    }
    return {
      id: `virtual_${setId}_${st.slot}`,
      isDisc: true,
      setId,
      setName: setObj?.name || setId,
      slot: st.slot,
      rank: 'S',
      level: 15,
      mainStat: { ...st.mainStat },
      substats,
      equipped: false,
      source: 'virtual',
    };
  });
}

function quickScoreDiscForBase(disc) {
  const t = disc._cachedTotals || extractDiscStatTotals(disc);
  return t.critRate * 100 + t.critDmg * 35 + t.defPct * 50 + t.defFlat * 0.05 + t.fireDmg * 50 + t.penRatio * 40 + t.flatPen * 0.2;
}

function pickTopDiscsPerSlot(discs, limit = 3) {
  return [...discs].sort((a, b) => quickScoreDiscForBase(b) - quickScoreDiscForBase(a)).slice(0, limit);
}

/**
 * 切換至《荊棘玫瑰》4 件套或非《啄木鳥電音》2 件套時，保留現有盤庫最佳基底並反推新替換部位所需詞條門檻，
 * 同時將虛擬盤代回 evaluateBuild 驗證確實達標。
 * @param {object[]} inventory
 * @param {object} options
 * @param {object} baselineEval
 * @param {object} config
 * @returns {object}
 */
export function computeSwapSubstatTargets(inventory, options, baselineEval, config) {
  if (options?.set2Id && options.set2Id !== 'auto' && options.set2Id === options.set4Id) {
    const dupSetName = getSet(options.set4Id, config)?.name || options.set4Id;
    return {
      ok: false,
      reasonCode: 'DUPLICATE_SET',
      reason: `2 件套與 4 件套不可同為《${dupSetName}》，無法觸發 4+2 雙套裝效果，請改選其他 2 件套或「自動挑選最優 2 件套」。`,
    };
  }

  if (!baselineEval || !Number.isFinite(baselineEval.expectedDamage) || baselineEval.expectedDamage <= 0) {
    return {
      ok: false,
      reason: '缺少有效基準配裝傷害（需先有已裝備 6 盤或有效星碑＋啄木鳥基準組）',
    };
  }

  const eligible = [];
  for (const rawDisc of inventory || []) {
    if (!rawDisc) continue;
    const v = rawDisc.validation || validateDisc(rawDisc, config);
    if (v.status === 'pending_review') continue;
    eligible.push({
      ...rawDisc,
      _cachedTotals: extractDiscStatTotals(rawDisc),
    });
  }

  const bySlot = { 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] };
  for (const d of eligible) {
    if (bySlot[d.slot]) bySlot[d.slot].push(d);
  }

  const targetSet4Id = options.set4Id;
  const targetSet2Id = options.set2Id || 'auto';

  // 判斷此次反推是「換 4 件套（保留 2 件套基底）」還是「換 2 件套（保留 4 件套基底）」
  let swapKind = targetSet4Id === '34200' ? 'swap4' : 'swap2';
  const baseCandidates = [];
  const baselineDiscs = Array.isArray(baselineEval.discs) ? baselineEval.discs : [];
  const eligibleById = new Map(eligible.map((d) => [d.id, d]));

  if (swapKind === 'swap4') {
    const s2PoolIds =
      targetSet2Id !== 'auto' && targetSet2Id !== targetSet4Id
        ? [targetSet2Id]
        : config.discSets.map((s) => s.id).filter((id) => id !== targetSet4Id);

    // 優先將基準組原本屬於 2 件套基底的盤納入候選
    const baselineBySet = new Map();
    for (const bd of baselineDiscs) {
      if (!bd || !bd.setId || bd.setId === targetSet4Id) continue;
      if (targetSet2Id !== 'auto' && bd.setId !== targetSet2Id) continue;
      const mapped = eligibleById.get(bd.id) || { ...bd, _cachedTotals: extractDiscStatTotals(bd) };
      if (!baselineBySet.has(bd.setId)) baselineBySet.set(bd.setId, []);
      baselineBySet.get(bd.setId).push(mapped);
    }
    for (const [s2Id, list] of baselineBySet.entries()) {
      if (list.length >= 2) {
        for (let i = 0; i < list.length; i += 1) {
          for (let j = i + 1; j < list.length; j += 1) {
            const kept = [list[i], list[j]].sort((a, b) => a.slot - b.slot);
            const newSlots = [1, 2, 3, 4, 5, 6].filter((s) => s !== kept[0].slot && s !== kept[1].slot);
            baseCandidates.push({
              keptDiscs: kept,
              newSlots,
              newSetId: targetSet4Id,
              keptSetId: s2Id,
              isBaselineBase: true,
            });
          }
        }
      }
    }

    for (const s2Id of s2PoolIds) {
      const s2BySlot = {};
      for (let s = 1; s <= 6; s += 1) {
        s2BySlot[s] = pickTopDiscsPerSlot(bySlot[s].filter((d) => d.setId === s2Id), 2);
      }
      for (const [p1, p2] of SLOT_PAIRS_15) {
        for (const dA of s2BySlot[p1]) {
          for (const dB of s2BySlot[p2]) {
            const newSlots = [1, 2, 3, 4, 5, 6].filter((s) => s !== p1 && s !== p2);
            baseCandidates.push({
              keptDiscs: [dA, dB],
              newSlots,
              newSetId: targetSet4Id,
              keptSetId: s2Id,
              isBaselineBase: false,
            });
          }
        }
      }
    }

    // 若盤庫已有 4 顆荊棘玫瑰但無任何 2 件套基底，改反推 2 件套
    if (baseCandidates.length === 0 && targetSet2Id !== 'auto') {
      swapKind = 'swap2';
    }
  }

  if (swapKind === 'swap2') {
    const resolvedNewSet2Id = targetSet2Id === 'auto' ? config.recommendedTwoPieceId : targetSet2Id;

    // 強制優先納入基準組原本那 4 顆 4 件套盤組
    const baselineSet4Discs = baselineDiscs
      .filter((d) => d && d.setId === targetSet4Id)
      .map((d) => eligibleById.get(d.id) || { ...d, _cachedTotals: extractDiscStatTotals(d) });
    if (baselineSet4Discs.length >= 4) {
      // 若剛好 4 顆（常見 4+2 基準），直接作為最優先基底；若超過 4 顆則取各 4 槽組合
      const sorted4 = [...baselineSet4Discs].sort((a, b) => a.slot - b.slot);
      if (sorted4.length === 4) {
        const keptSet = new Set(sorted4.map((d) => d.slot));
        baseCandidates.push({
          keptDiscs: sorted4,
          newSlots: [1, 2, 3, 4, 5, 6].filter((s) => !keptSet.has(s)),
          newSetId: resolvedNewSet2Id,
          keptSetId: targetSet4Id,
          isBaselineBase: true,
        });
      }
    }

    const s4BySlot = {};
    for (let s = 1; s <= 6; s += 1) {
      s4BySlot[s] = pickTopDiscsPerSlot(bySlot[s].filter((d) => d.setId === targetSet4Id), 2);
    }
    for (const [p1, p2] of SLOT_PAIRS_15) {
      const fourSlots = [1, 2, 3, 4, 5, 6].filter((s) => s !== p1 && s !== p2);
      if (fourSlots.some((s) => s4BySlot[s].length === 0)) continue;
      // 取每組 4 槽位最優基底組合（最多 2^4=16）
      for (const d1 of s4BySlot[fourSlots[0]]) {
        for (const d2 of s4BySlot[fourSlots[1]]) {
          for (const d3 of s4BySlot[fourSlots[2]]) {
            for (const d4 of s4BySlot[fourSlots[3]]) {
              baseCandidates.push({
                keptDiscs: [d1, d2, d3, d4],
                newSlots: [p1, p2],
                newSetId: resolvedNewSet2Id,
                keptSetId: targetSet4Id,
                isBaselineBase: false,
              });
            }
          }
        }
      }
    }
  }

  if (baseCandidates.length === 0) {
    const needDesc =
      swapKind === 'swap4'
        ? `缺少可用之 2 件套基底盤（需至少 2 顆同套且不同槽位）`
        : `缺少可用之「${getSet(targetSet4Id, config)?.name || targetSet4Id}」4 件套基底盤（需至少 4 顆不同槽位）`;
    return {
      ok: false,
      unreachable: false,
      swapKind,
      reason: needDesc,
    };
  }

  // 優先保留基準組基底於最前列，其餘依評分排序去重取前 40 組
  const priorityBases = baseCandidates.filter((b) => b.isBaselineBase);
  const otherBases = baseCandidates
    .filter((b) => !b.isBaselineBase)
    .sort((a, b) => {
      const scoreA = a.keptDiscs.reduce((acc, d) => acc + quickScoreDiscForBase(d), 0);
      const scoreB = b.keptDiscs.reduce((acc, d) => acc + quickScoreDiscForBase(d), 0);
      return scoreB - scoreA;
    });

  const topBases = [];
  const seenBaseKeys = new Set();
  for (const b of [...priorityBases, ...otherBases]) {
    const key = `${b.newSetId}|${b.keptDiscs
      .map((d) => d.id || `${d.slot}:${d.setId}`)
      .sort()
      .join(',')}`;
    if (seenBaseKeys.has(key)) continue;
    seenBaseKeys.add(key);
    topBases.push(b);
    if (topBases.length >= 40) break;
  }

  let bestPlanA = null; // 滿暴零溢出且追平基準
  let bestPlanB = null; // 總詞條最少追平基準傷害
  let bestDamageCand = null; // 理論可達最高傷害（供 unreachable 時呈現極限差距）

  const evalGoal = { ...options, set4Id: targetSet4Id };

  for (const base of topBases) {
    const mainPlans = buildMainStatPlans(base.newSlots);
    for (const mainPlan of mainPlans) {
      const maxCr = mainPlan.reduce((acc, m) => acc + (m.mainStat.type === 'crit_rate' ? 0 : 6), 0);
      const maxDef = mainPlan.reduce((acc, m) => acc + (m.mainStat.type === 'def_pct' ? 0 : 6), 0);
      const hasCritRateMain = mainPlan.some((m) => m.mainStat.type === 'crit_rate');
      const maxCd = hasCritRateMain ? 6 : 0;
      const maxSum = mainPlan.reduce((acc, m) => acc + (m.mainStat.type === 'def_pct' ? 6 : 7), 0);

      for (let total = 0; total <= maxSum; total += 1) {
        const bestKnownMax = Math.max(
          bestPlanA ? bestPlanA.totalRolls : Infinity,
          bestPlanB ? bestPlanB.totalRolls : Infinity
        );
        if (bestPlanA && bestPlanB && total > bestKnownMax) break;

        for (let cd = 0; cd <= Math.min(maxCd, total); cd += 1) {
          const remAfterCd = total - cd;
          for (let cr = 0; cr <= Math.min(remAfterCd, maxCr); cr += 1) {
            const def = remAfterCd - cr;
            if (def > maxDef) continue;

            const virtualNew = allocateVirtualDiscs(mainPlan, base.newSetId, cr, def, config, cd);
            if (!virtualNew) continue;

            const combined6 = [...base.keptDiscs, ...virtualNew];
            const verified = evaluateBuild(combined6, evalGoal, config);
            const meetsBaseline = verified.expectedDamage >= baselineEval.expectedDamage - 1e-6;
            const meetsFullCrit = verified.inCritRateRaw >= config.agent.inCritRateCap - 1e-9;

            const cand = {
              crRolls: cr,
              cdRolls: cd,
              defPctRolls: def,
              totalRolls: total,
              keptDiscs: base.keptDiscs,
              newSlots: base.newSlots,
              newSetId: base.newSetId,
              newSetName: getSet(base.newSetId, config)?.name || base.newSetId,
              keptSetId: base.keptSetId,
              keptSetName: getSet(base.keptSetId, config)?.name || base.keptSetId,
              mainPlan,
              newDiscs: virtualNew,
              verified,
              meetsBaseline,
              meetsFullCrit,
            };

            if (!bestDamageCand || verified.expectedDamage > bestDamageCand.verified.expectedDamage + 1e-9) {
              bestDamageCand = cand;
            }

            if (meetsBaseline) {
              if (
                !bestPlanB ||
                total < bestPlanB.totalRolls ||
                (total === bestPlanB.totalRolls && verified.critOverflow < bestPlanB.verified.critOverflow - 1e-9) ||
                (total === bestPlanB.totalRolls &&
                  Math.abs(verified.critOverflow - bestPlanB.verified.critOverflow) <= 1e-9 &&
                  verified.expectedDamage > bestPlanB.verified.expectedDamage)
              ) {
                bestPlanB = cand;
              }
            }

            if (meetsFullCrit && meetsBaseline) {
              if (
                !bestPlanA ||
                verified.critOverflow < bestPlanA.verified.critOverflow - 1e-9 ||
                (Math.abs(verified.critOverflow - bestPlanA.verified.critOverflow) <= 1e-9 &&
                  total < bestPlanA.totalRolls) ||
                (Math.abs(verified.critOverflow - bestPlanA.verified.critOverflow) <= 1e-9 &&
                  total === bestPlanA.totalRolls &&
                  verified.expectedDamage > bestPlanA.verified.expectedDamage)
              ) {
                bestPlanA = cand;
              }
            }
          }
        }
      }
    }
  }

  // 計算替代詞條換算（以方案 B、方案 A 或極限可達點作邊際收益微擾）
  const refPoint = bestPlanB || bestPlanA || bestDamageCand;
  const critDmgPerCritRate = config.substatRolls.S.crit_rate / (config.agent.passiveCritDmgToCritRate * config.substatRolls.S.crit_dmg);
  let defPctToFlatPen = null;
  let defPctToDefFlat = null;
  if (refPoint) {
    const baseDiscs = [...refPoint.keptDiscs, ...refPoint.newDiscs];
    const baseDmg = refPoint.verified.expectedDamage;
    const probeAdd = (statType, value) => {
      const cloned = baseDiscs.map((d, i) =>
        i === 0
          ? {
              ...d,
              _cachedTotals: null,
              substats: [...(d.substats || []), { type: statType, value }],
            }
          : d
      );
      return evaluateBuild(cloned, evalGoal, config).expectedDamage - baseDmg;
    };
    const dDefPct = probeAdd('def_pct', config.substatRolls.S.def_pct);
    const dFlatPen = probeAdd('pen_flat', config.substatRolls.S.pen_flat);
    const dDefFlat = probeAdd('def_flat', config.substatRolls.S.def_flat);
    if (dFlatPen > 0) defPctToFlatPen = Number((dDefPct / dFlatPen).toFixed(2));
    if (dDefFlat > 0) defPctToDefFlat = Number((dDefPct / dDefFlat).toFixed(2));
  }

  const hasPlan = Boolean(bestPlanA || bestPlanB);
  const unreachable = !hasPlan;
  let reason = '';
  if (unreachable) {
    if (bestDamageCand) {
      const gapPct = (((bestDamageCand.verified.expectedDamage - baselineEval.expectedDamage) / baselineEval.expectedDamage) * 100).toFixed(2);
      const cdText = bestDamageCand.cdRolls > 0 ? `＋暴傷 ${bestDamageCand.cdRolls} 條` : '';
      reason = `即使新刷部位拉滿有效詞條（暴率 ${bestDamageCand.crRolls} 條＋大防禦 ${bestDamageCand.defPctRolls} 條${cdText}），期望值分數最高僅達 ${bestDamageCand.verified.expectedDamage.toFixed(1)}（仍較基準落後 ${gapPct}%），無法僅靠換此套裝反超目前盤庫最優。`;
    } else {
      reason = '無法找到合法換套組合';
    }
  }

  return {
    ok: hasPlan,
    unreachable,
    swapKind,
    baselineDamage: baselineEval.expectedDamage,
    baselineOutDef: baselineEval.outDef,
    baselineInCritRate: baselineEval.inCritRateRaw,
    planA: bestPlanA,
    planB: bestPlanB,
    maxAchievable: bestDamageCand,
    equivalents: {
      critDmgRollsPerCritRateRoll: Number(critDmgPerCritRate.toFixed(2)), // 1.43
      flatPenRollsPerDefPctRoll: defPctToFlatPen,
      defFlatRollsPerDefPctRoll: defPctToDefFlat,
    },
    reason,
  };
}
