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
      // Index 0 is the highest out-DEF tier: config/sunbringer.json lists tiers in
      // descending minOutDef order, so [0] carries the full crit-rate bonus.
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
 * 解析隊友知更鳥的局內增益；主開關未勾選時，子選項一律不生效。
 * @param {object} options
 * @param {object} config
 * @returns {{inDefFlat: number, inDmg: number, defIgnore: number, additionalRuiCritDmg: number}}
 */
export function resolveTeamBuffs(options, config) {
  const noBuffs = { inDefFlat: 0, inDmg: 0, defIgnore: 0, additionalRuiCritDmg: 0 };
  const robin = config?.teammates?.robin;
  if (!options?.hasRobin || !robin) return noBuffs;
  const signature = options.robinSig ? robin.signature || {} : {};
  const m1 = options.robinM1 ? robin.m1 || {} : {};
  return {
    inDefFlat: robin.inDefFlat || 0,
    inDmg: (robin.inDmg || 0) + (signature.inDmg || 0),
    defIgnore: m1.defIgnore || 0,
    additionalRuiCritDmg: signature.additionalRuiCritDmg || 0,
  };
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
  const teamBuffs = resolveTeamBuffs(options, config);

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
  // 隊友提供的局內固定防禦只作用於傷害乘區，不影響 outDef 與《荊棘玫瑰》門檻判定。
  const inDef = outDef + teamBuffs.inDefFlat;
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

  const m = agent.baseRuiCritDmg + agent.additionalRuiCritDmg + teamBuffs.additionalRuiCritDmg;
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

  const dmgMult =
    1 + discFireDmg + set2FireDmg + (weapon.inFireDmg || 0) + bloodmarrowDmg + set4InDmg + teamBuffs.inDmg;
  const ruiDmgMult = 1 + (weapon.inFireRuiDmg || 0);

  const defIgnore = Math.min(1, agent.coreDefIgnore + set4DefIgnore + teamBuffs.defIgnore);
  const penRatio = discPenRatio + set2PenRatio;
  const effEnemyDef = Math.max(0, enemy.enemyBaseDef * (1 - defIgnore) * (1 - penRatio) - discFlatPen);
  const defMult = enemy.attackerLevelFactor / (effEnemyDef + enemy.attackerLevelFactor);

  const expectedDamage = inDef * dmgMult * defMult * critMult * ruiDmgMult;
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
    inDef,
    teamBuffs,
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
      inDef,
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
      reasonMsg: { code: 'ENGINE_DUPLICATE_SET', params: { setId: options.set4Id } },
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
 * 依主詞條與單詞條上限，計算新刷槽位各自的副詞條容量規格。
 */
function getSlotSpecs(mainPlan, maxPerStat = 6) {
  return mainPlan.map((item) => {
    const mType = item.mainStat.type;
    const capCr = mType === 'crit_rate' ? 0 : maxPerStat;
    const capDef = mType === 'def_pct' ? 0 : maxPerStat;
    const capCd = mType === 'crit_dmg' ? 0 : maxPerStat;
    const maxKinds = (capCr > 0 ? 1 : 0) + (capDef > 0 ? 1 : 0) + (capCd > 0 ? 1 : 0);
    // ZZZ S+15 規則：4 條副詞條共有 8~9 總跳（取上限 9 扣除非目標有效詞條各至少 1 跳）
    const capTotal = maxKinds > 0 ? Math.min(maxKinds + 5, capCr + capDef + capCd) : 0;
    return {
      slot: item.slot,
      mainStat: item.mainStat,
      capCr,
      capDef,
      capCd,
      capTotal,
    };
  });
}

function computeSuffixCapacities(slotSpecs) {
  const n = slotSpecs.length;
  const suffix = Array.from({ length: n + 1 }, () => ({ cr: 0, def: 0, cd: 0, total: 0 }));
  for (let i = n - 1; i >= 0; i -= 1) {
    const sp = slotSpecs[i];
    suffix[i] = {
      cr: suffix[i + 1].cr + sp.capCr,
      def: suffix[i + 1].def + sp.capDef,
      cd: suffix[i + 1].cd + sp.capCd,
      total: suffix[i + 1].total + sp.capTotal,
    };
  }
  return suffix;
}

function isValidSlotRollTuple(spec, cr, def, cd) {
  if (cr < 0 || cr > spec.capCr || def < 0 || def > spec.capDef || cd < 0 || cd > spec.capCd) {
    return false;
  }
  const sum = cr + def + cd;
  if (sum === 0) return true;
  const usedKinds = (cr > 0 ? 1 : 0) + (def > 0 ? 1 : 0) + (cd > 0 ? 1 : 0);
  return sum <= usedKinds + 5;
}

function buildCenteredOrder(minVal, maxVal, targetVal) {
  const vals = [];
  for (let v = minVal; v <= maxVal; v += 1) {
    vals.push(v);
  }
  vals.sort((a, b) => {
    const da = Math.abs(a - targetVal);
    const db = Math.abs(b - targetVal);
    return da !== db ? da - db : a - b;
  });
  return vals;
}

/**
 * O(1) 剪枝 + 簡短回溯檢查是否存在符合 S+15 規則的副詞條分配。
 */
function canAllocateSubstats(slotSpecs, crRolls, defPctRolls, cdRolls, suffixCap = null) {
  const suffix = suffixCap || computeSuffixCapacities(slotSpecs);
  const s0 = suffix[0];
  const totalReq = crRolls + defPctRolls + cdRolls;
  if (
    crRolls < 0 ||
    defPctRolls < 0 ||
    cdRolls < 0 ||
    crRolls > s0.cr ||
    defPctRolls > s0.def ||
    cdRolls > s0.cd ||
    totalReq > s0.total
  ) {
    return false;
  }
  const n = slotSpecs.length;
  if (n === 0) return totalReq === 0;

  const dfs = (idx, remCr, remDef, remCd) => {
    if (idx === n) {
      return remCr === 0 && remDef === 0 && remCd === 0;
    }
    const sp = slotSpecs[idx];
    const nx = suffix[idx + 1];
    const slotsLeft = n - idx;

    const minCr = Math.max(0, remCr - nx.cr);
    const maxCr = Math.min(sp.capCr, remCr);
    if (minCr > maxCr) return false;

    const crOrder = buildCenteredOrder(minCr, maxCr, Math.round(remCr / slotsLeft));
    for (const cr of crOrder) {
      const nextRemCr = remCr - cr;
      const minCd = Math.max(0, remCd - nx.cd);
      const maxCd = Math.min(sp.capCd, remCd);
      if (minCd > maxCd) continue;

      const cdOrder = buildCenteredOrder(minCd, maxCd, Math.round(remCd / slotsLeft));
      for (const cd of cdOrder) {
        const nextRemCd = remCd - cd;
        const minDef = Math.max(0, remDef - nx.def);
        const maxDef = Math.min(sp.capDef, remDef);
        if (minDef > maxDef) continue;

        const defOrder = buildCenteredOrder(minDef, maxDef, Math.round(remDef / slotsLeft));
        for (const def of defOrder) {
          if (!isValidSlotRollTuple(sp, cr, def, cd)) continue;
          const nextRemDef = remDef - def;
          if (nextRemCr + nextRemDef + nextRemCd > nx.total) continue;
          if (dfs(idx + 1, nextRemCr, nextRemDef, nextRemCd)) return true;
        }
      }
    }
    return false;
  };

  return dfs(0, crRolls, defPctRolls, cdRolls);
}

/**
 * 將 (crRolls, defPctRolls, cdRolls) 均衡且合法地實體化為符合 S+15 規則的虛擬驅動盤陣列。
 * 目標依序最小化：(maxSingleStat, maxSlotTotal, sumOfSquares)。
 */
function allocateVirtualDiscs(mainPlan, setId, crRolls, defPctRolls, config, cdRolls = 0, maxPerStat = 6) {
  const slotSpecs = getSlotSpecs(mainPlan, maxPerStat);
  const suffix = computeSuffixCapacities(slotSpecs);
  const s0 = suffix[0];
  const totalReq = crRolls + defPctRolls + cdRolls;

  if (
    crRolls < 0 ||
    defPctRolls < 0 ||
    cdRolls < 0 ||
    crRolls > s0.cr ||
    defPctRolls > s0.def ||
    cdRolls > s0.cd ||
    totalReq > s0.total
  ) {
    return null;
  }

  const n = slotSpecs.length;
  let bestAssign = null;
  let bestMaxSingle = Infinity;
  let bestMaxTotal = Infinity;
  let bestSumSq = Infinity;

  const curAssign = Array.from({ length: n }, () => ({ cr: 0, def: 0, cd: 0 }));

  const dfs = (idx, remCr, remDef, remCd, curMaxSingle, curMaxTotal, curSumSq) => {
    if (curMaxSingle > bestMaxSingle) return;
    if (curMaxSingle === bestMaxSingle && curMaxTotal > bestMaxTotal) return;
    if (curMaxSingle === bestMaxSingle && curMaxTotal === bestMaxTotal && curSumSq >= bestSumSq) return;

    if (idx === n) {
      if (remCr === 0 && remDef === 0 && remCd === 0) {
        bestMaxSingle = curMaxSingle;
        bestMaxTotal = curMaxTotal;
        bestSumSq = curSumSq;
        bestAssign = curAssign.map((x) => ({ ...x }));
      }
      return;
    }

    const sp = slotSpecs[idx];
    const nx = suffix[idx + 1];
    const slotsLeft = n - idx;

    const minCr = Math.max(0, remCr - nx.cr);
    const maxCr = Math.min(sp.capCr, remCr);
    if (minCr > maxCr) return;

    const crOrder = buildCenteredOrder(minCr, maxCr, Math.round(remCr / slotsLeft));
    for (const cr of crOrder) {
      const m1 = Math.max(curMaxSingle, cr);
      if (m1 > bestMaxSingle) continue;
      const nextRemCr = remCr - cr;

      const minCd = Math.max(0, remCd - nx.cd);
      const maxCd = Math.min(sp.capCd, remCd);
      if (minCd > maxCd) continue;

      const cdOrder = buildCenteredOrder(minCd, maxCd, Math.round(remCd / slotsLeft));
      for (const cd of cdOrder) {
        const m2 = Math.max(m1, cd);
        if (m2 > bestMaxSingle) continue;
        const nextRemCd = remCd - cd;

        const minDef = Math.max(0, remDef - nx.def);
        const maxDef = Math.min(sp.capDef, remDef);
        if (minDef > maxDef) continue;

        const defOrder = buildCenteredOrder(minDef, maxDef, Math.round(remDef / slotsLeft));
        for (const def of defOrder) {
          if (!isValidSlotRollTuple(sp, cr, def, cd)) continue;
          const nextRemDef = remDef - def;
          if (nextRemCr + nextRemDef + nextRemCd > nx.total) continue;

          const nextMaxSingle = Math.max(m2, def);
          const slotSum = cr + def + cd;
          const nextMaxTotal = Math.max(curMaxTotal, slotSum);
          const nextSumSq = curSumSq + cr * cr + def * def + cd * cd + slotSum * slotSum;

          if (nextMaxSingle > bestMaxSingle) continue;
          if (nextMaxSingle === bestMaxSingle && nextMaxTotal > bestMaxTotal) continue;
          if (nextMaxSingle === bestMaxSingle && nextMaxTotal === bestMaxTotal && nextSumSq >= bestSumSq) continue;

          curAssign[idx].cr = cr;
          curAssign[idx].def = def;
          curAssign[idx].cd = cd;
          dfs(idx + 1, nextRemCr, nextRemDef, nextRemCd, nextMaxSingle, nextMaxTotal, nextSumSq);
        }
      }
    }
  };

  dfs(0, crRolls, defPctRolls, cdRolls, 0, 0, 0);
  if (!bestAssign) return null;

  const stepCr = config.substatRolls.S.crit_rate;
  const stepCd = config.substatRolls.S.crit_dmg;
  const stepDef = config.substatRolls.S.def_pct;
  const setObj = getSet(setId, config);

  return slotSpecs.map((sp, i) => {
    const a = bestAssign[i];
    const substats = [];
    if (a.cr > 0) {
      substats.push({ type: 'crit_rate', value: Number((a.cr * stepCr).toFixed(2)) });
    }
    if (a.cd > 0) {
      substats.push({ type: 'crit_dmg', value: Number((a.cd * stepCd).toFixed(2)) });
    }
    if (a.def > 0) {
      substats.push({ type: 'def_pct', value: Number((a.def * stepDef).toFixed(2)) });
    }
    return {
      id: `virtual_${setId}_${sp.slot}`,
      isDisc: true,
      setId,
      setName: setObj?.name || setId,
      slot: sp.slot,
      rank: 'S',
      level: 15,
      mainStat: { ...sp.mainStat },
      substats,
      equipped: false,
      source: 'virtual',
    };
  });
}

function getAllocationStats(virtualDiscs, config) {
  let maxSingleStat = 0;
  const rollTable = config.substatRolls?.S || {};
  for (const disc of virtualDiscs || []) {
    for (const sub of disc.substats || []) {
      const step = rollTable[sub.type];
      if (!Number.isFinite(step) || step <= 0) continue;
      const rolls = Math.round(sub.value / step);
      if (rolls > maxSingleStat) maxSingleStat = rolls;
    }
  }
  const balanceTier = maxSingleStat <= 3 ? 'realistic' : maxSingleStat === 4 ? 'high' : 'extreme';
  return { maxSingleStat, balanceTier };
}

function createFastMainPlanEvaluator(keptDiscs, mainPlan, newSetId, evalGoal, config) {
  const zeroVirtual = allocateVirtualDiscs(mainPlan, newSetId, 0, 0, config, 0, 6);
  const baseEval = evaluateBuild([...keptDiscs, ...zeroVirtual], evalGoal, config);
  const teamBuffs = resolveTeamBuffs(evalGoal, config);

  const { agent } = config;
  const weapon = getWeapon(evalGoal.weaponId, config);
  const refinement = String(evalGoal.refinement || 1);
  const refSpec = weapon.refinements ? weapon.refinements[refinement] || weapon.refinements['1'] : null;

  const s4Obj = baseEval.activeSet4Id ? getSet(baseEval.activeSet4Id, config) : null;
  const fp = s4Obj?.fourPiece || null;
  const sortedDynamicSet4Tiers = Array.isArray(fp?.dynamicInCritRateByOutDef)
    ? [...fp.dynamicInCritRateByOutDef].sort((a, b) => b.minOutDef - a.minOutDef)
    : null;
  const constSet4InCr = sortedDynamicSet4Tiers ? 0 : fp?.inCritRate || 0;

  const stepCr = config.substatRolls.S.crit_rate / 100;
  const stepCd = config.substatRolls.S.crit_dmg / 100;
  const stepDef = config.substatRolls.S.def_pct / 100;

  const baseDef = baseEval.baseDef;
  const baseOutDef = baseEval.outDef;
  const baseOutCritDmg = baseEval.outCritDmg;
  const baseInCrNoSet4 =
    baseEval.outEffCritRate -
    baseOutCritDmg * agent.passiveCritDmgToCritRate +
    agent.coreInCritRate +
    (weapon.inCritRate || 0);
  const baseDmgMultNoBlood = baseEval.multipliers.dmgMult - baseEval.bloodmarrowDmg;
  const defMult = baseEval.multipliers.defMult;
  const ruiDmgMult = baseEval.multipliers.ruiDmgMult;
  const passiveRatio = agent.passiveCritDmgToCritRate;
  const inCap = agent.inCritRateCap;
  // dmgMult / defMult 已由 baseEval 帶入隊伍增益，這裡只補局內防禦與銳暴傷害加成。
  const m = agent.baseRuiCritDmg + agent.additionalRuiCritDmg + teamBuffs.additionalRuiCritDmg;

  return (crRolls, defPctRolls, cdRolls) => {
    const outDef = baseOutDef + baseDef * (defPctRolls * stepDef);
    const inDef = outDef + teamBuffs.inDefFlat;
    let set4InCr = constSet4InCr;
    if (sortedDynamicSet4Tiers) {
      set4InCr = 0;
      for (const tier of sortedDynamicSet4Tiers) {
        if (outDef >= tier.minOutDef) {
          set4InCr = tier.inCritRate;
          break;
        }
      }
    }

    const outCritDmg = baseOutCritDmg + cdRolls * stepCd;
    const inCritRateRaw = baseInCrNoSet4 + crRolls * stepCr + outCritDmg * passiveRatio + set4InCr;
    const inCritRateCapped = Math.min(inCap, Math.max(0, inCritRateRaw));
    const critOverflow = Math.max(0, inCritRateRaw - inCap);

    const critMult =
      inCritRateCapped <= 1 ? 1 + inCritRateCapped * m : (1 + m) * (1 + (inCritRateCapped - 1) * m);

    let bloodmarrowDmg = 0;
    if (refSpec) {
      const overflowAbove100Pct = Math.max(0, inCritRateCapped - 1) * 100;
      bloodmarrowDmg = Math.min(refSpec.cap, overflowAbove100Pct * refSpec.ratePer1Pct);
    }

    const dmgMult = baseDmgMultNoBlood + bloodmarrowDmg;
    const expectedDamage = inDef * dmgMult * defMult * critMult * ruiDmgMult;

    return {
      expectedDamage,
      inCritRateRaw,
      critOverflow,
      outDef,
      inDef,
    };
  };
}

function isBetterPlanB(cand, best) {
  if (!best) return true;
  if (cand.totalRolls !== best.totalRolls) return cand.totalRolls < best.totalRolls;
  if (cand.maxSingleStat !== best.maxSingleStat) return cand.maxSingleStat < best.maxSingleStat;
  if (Math.abs(cand.critOverflow - best.critOverflow) > 1e-9) {
    return cand.critOverflow < best.critOverflow;
  }
  return cand.expectedDamage > best.expectedDamage;
}

function isBetterPlanA(cand, best) {
  if (!best) return true;
  if (Math.abs(cand.critOverflow - best.critOverflow) > 1e-9) {
    return cand.critOverflow < best.critOverflow;
  }
  if (cand.totalRolls !== best.totalRolls) return cand.totalRolls < best.totalRolls;
  if (cand.maxSingleStat !== best.maxSingleStat) return cand.maxSingleStat < best.maxSingleStat;
  return cand.expectedDamage > best.expectedDamage;
}

function materializeSwapCandidate(cand, evalGoal, config) {
  if (!cand) return null;
  const { base, mainPlan, virtualNew, allocStats, capTier, cr, cd, def, total } = cand;
  const combined6 = [...base.keptDiscs, ...virtualNew];
  const verified = evaluateBuild(combined6, evalGoal, config);
  return {
    crRolls: cr,
    cdRolls: cd,
    defPctRolls: def,
    totalRolls: total,
    maxSingleStat: allocStats.maxSingleStat,
    balanceTier: allocStats.balanceTier,
    capTier,
    keptDiscs: base.keptDiscs,
    newSlots: base.newSlots,
    newSetId: base.newSetId,
    newSetName: getSet(base.newSetId, config)?.name || base.newSetId,
    keptSetId: base.keptSetId,
    keptSetName: getSet(base.keptSetId, config)?.name || base.keptSetId,
    mainPlan,
    newDiscs: virtualNew,
    verified,
    meetsBaseline: verified.expectedDamage >= cand.baselineDamage - 1e-6,
    meetsFullCrit: verified.inCritRateRaw >= config.agent.inCritRateCap - 1e-9,
  };
}

/**
 * 漸進式分級搜尋（capTier = 3 → 4 → 5 → 6），確保優先找出合理配平且均衡分配之方案。
 */
function searchBestPlansForFilter(topBases, evalGoal, baselineEval, config, mainPlanFilter = null) {
  const basePlans = [];
  for (const base of topBases) {
    const mainPlans = buildMainStatPlans(base.newSlots);
    for (const mainPlan of mainPlans) {
      if (mainPlanFilter && !mainPlanFilter(mainPlan)) continue;
      basePlans.push({
        base,
        mainPlan,
        fastEval: createFastMainPlanEvaluator(base.keptDiscs, mainPlan, base.newSetId, evalGoal, config),
      });
    }
  }

  if (basePlans.length === 0) {
    return { planA: null, planB: null, maxAchievable: null };
  }

  let lockedPlanA = null;
  let lockedPlanB = null;
  let bestDamageCand = null;

  for (const capTier of [3, 4, 5, 6]) {
    const needB = !lockedPlanB;
    const needA = !lockedPlanA;
    const needMaxDmg = capTier === 6 && !lockedPlanB && !lockedPlanA;
    if (!needB && !needA && !needMaxDmg) break;

    let tierBestB = null;
    let tierBestA = null;

    for (const bp of basePlans) {
      const specs = getSlotSpecs(bp.mainPlan, capTier);
      const suffix = computeSuffixCapacities(specs);
      const maxCr = suffix[0].cr;
      const maxDef = suffix[0].def;
      const maxCd = suffix[0].cd;
      const maxSum = suffix[0].total;

      for (let total = 0; total <= maxSum; total += 1) {
        if (!needMaxDmg) {
          if (needB && !needA && tierBestB && total > tierBestB.totalRolls) break;
          if (!needB && needA && tierBestA && tierBestA.critOverflow <= 1e-9 && total > tierBestA.totalRolls) break;
          if (
            needB &&
            needA &&
            tierBestB &&
            tierBestA &&
            tierBestA.critOverflow <= 1e-9 &&
            total > Math.max(tierBestB.totalRolls, tierBestA.totalRolls)
          ) {
            break;
          }
        }

        for (let cd = 0; cd <= Math.min(maxCd, total); cd += 1) {
          const remAfterCd = total - cd;
          for (let cr = 0; cr <= Math.min(maxCr, remAfterCd); cr += 1) {
            const def = remAfterCd - cr;
            if (def > maxDef) continue;

            const fast = bp.fastEval(cr, def, cd);
            const meetsBaseline = fast.expectedDamage >= baselineEval.expectedDamage - 1e-6;
            const meetsFullCrit = fast.inCritRateRaw >= config.agent.inCritRateCap - 1e-9;

            const wantForB = needB && meetsBaseline && (!tierBestB || total <= tierBestB.totalRolls);
            const wantForA =
              needA &&
              meetsFullCrit &&
              meetsBaseline &&
              (!tierBestA ||
                fast.critOverflow < tierBestA.critOverflow - 1e-9 ||
                (Math.abs(fast.critOverflow - tierBestA.critOverflow) <= 1e-9 && total <= tierBestA.totalRolls));
            const wantForMaxDmg =
              needMaxDmg && (!bestDamageCand || fast.expectedDamage > bestDamageCand.expectedDamage + 1e-9);

            if (!wantForB && !wantForA && !wantForMaxDmg) continue;
            if (!canAllocateSubstats(specs, cr, def, cd, suffix)) continue;

            const virtualNew = allocateVirtualDiscs(bp.mainPlan, bp.base.newSetId, cr, def, config, cd, capTier);
            if (!virtualNew) continue;
            const allocStats = getAllocationStats(virtualNew, config);

            const cand = {
              base: bp.base,
              mainPlan: bp.mainPlan,
              virtualNew,
              allocStats,
              capTier,
              cr,
              cd,
              def,
              totalRolls: total,
              total,
              maxSingleStat: allocStats.maxSingleStat,
              critOverflow: fast.critOverflow,
              expectedDamage: fast.expectedDamage,
              baselineDamage: baselineEval.expectedDamage,
            };

            if (wantForMaxDmg) {
              bestDamageCand = cand;
            }
            if (wantForB && isBetterPlanB(cand, tierBestB)) {
              tierBestB = cand;
            }
            if (wantForA && isBetterPlanA(cand, tierBestA)) {
              tierBestA = cand;
            }
          }
        }
      }
    }

    if (needB && tierBestB) {
      lockedPlanB = materializeSwapCandidate(tierBestB, evalGoal, config);
    }
    if (needA && tierBestA) {
      lockedPlanA = materializeSwapCandidate(tierBestA, evalGoal, config);
    }
  }

  const finalMaxAchievable =
    !lockedPlanA && !lockedPlanB && bestDamageCand
      ? materializeSwapCandidate(bestDamageCand, evalGoal, config)
      : null;

  return {
    planA: lockedPlanA,
    planB: lockedPlanB,
    maxAchievable: finalMaxAchievable,
  };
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
      reasonMsg: { code: 'ENGINE_DUPLICATE_SET', params: { setId: options.set4Id } },
    };
  }

  if (!baselineEval || !Number.isFinite(baselineEval.expectedDamage) || baselineEval.expectedDamage <= 0) {
    return {
      ok: false,
      reason: '缺少有效基準配裝傷害（需先有已裝備 6 盤或有效星碑＋啄木鳥基準組）',
      reasonMsg: { code: 'ENGINE_MISSING_BASELINE', params: {} },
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
      reasonMsg: {
        code: swapKind === 'swap4' ? 'ENGINE_MISSING_BASE_2PC' : 'ENGINE_MISSING_BASE_4PC',
        params: { setId: targetSet4Id },
      },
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

  const evalGoal = { ...options, set4Id: targetSet4Id };
  const globalRes = searchBestPlansForFilter(topBases, evalGoal, baselineEval, config);
  const bestPlanA = globalRes.planA;
  const bestPlanB = globalRes.planB;
  const bestDamageCand = globalRes.maxAchievable;

  // 若新刷部位包含 4 號位，額外產出「4號暴擊率」與「4號防禦力%」雙路線對比
  let slot4Comparisons = null;
  const primaryRefPlan = bestPlanB || bestPlanA || bestDamageCand;
  if (primaryRefPlan?.newSlots?.includes(4)) {
    const basesWithSlot4 = topBases.filter((b) => b.newSlots.includes(4));
    const critRateRoute = searchBestPlansForFilter(
      basesWithSlot4,
      evalGoal,
      baselineEval,
      config,
      (mp) => mp.some((m) => m.slot === 4 && m.mainStat.type === 'crit_rate')
    );
    const defPctRoute = searchBestPlansForFilter(
      basesWithSlot4,
      evalGoal,
      baselineEval,
      config,
      (mp) => mp.some((m) => m.slot === 4 && m.mainStat.type === 'def_pct')
    );
    slot4Comparisons = {
      crit_rate: {
        mainType: 'crit_rate',
        mainLabel: '暴擊率（+24%）',
        mainMsg: { code: 'ENGINE_SLOT4_CRIT_RATE', params: {} },
        ok: Boolean(critRateRoute.planA || critRateRoute.planB),
        unreachable: !critRateRoute.planA && !critRateRoute.planB,
        ...critRateRoute,
      },
      def_pct: {
        mainType: 'def_pct',
        mainLabel: '防禦力%（+48%）',
        mainMsg: { code: 'ENGINE_SLOT4_DEF_PCT', params: {} },
        ok: Boolean(defPctRoute.planA || defPctRoute.planB),
        unreachable: !defPctRoute.planA && !defPctRoute.planB,
        ...defPctRoute,
      },
    };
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
  let reasonMsg = null;
  if (unreachable) {
    if (bestDamageCand) {
      const gapPct = (((bestDamageCand.verified.expectedDamage - baselineEval.expectedDamage) / baselineEval.expectedDamage) * 100).toFixed(2);
      const cdText = bestDamageCand.cdRolls > 0 ? `＋暴傷 ${bestDamageCand.cdRolls} 條` : '';
      reason = `即使新刷部位拉滿有效詞條（暴率 ${bestDamageCand.crRolls} 條＋大防禦 ${bestDamageCand.defPctRolls} 條${cdText}），期望值分數最高僅達 ${bestDamageCand.verified.expectedDamage.toFixed(1)}（仍較基準落後 ${gapPct}%），無法僅靠換此套裝反超目前盤庫最優。`;
      reasonMsg = {
        code: 'ENGINE_UNREACHABLE_MAX',
        params: {
          cr: bestDamageCand.crRolls,
          def: bestDamageCand.defPctRolls,
          cd: bestDamageCand.cdRolls,
          score: bestDamageCand.verified.expectedDamage.toFixed(1),
          gap: gapPct,
        },
      };
    } else {
      reason = '無法找到合法換套組合';
      reasonMsg = { code: 'ENGINE_NO_PLAN', params: {} };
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
    slot4Comparisons,
    equivalents: {
      critDmgRollsPerCritRateRoll: Number(critDmgPerCritRate.toFixed(2)), // 1.43
      flatPenRollsPerDefPctRoll: defPctToFlatPen,
      defFlatRollsPerDefPctRoll: defPctToDefFlat,
    },
    reason,
    reasonMsg,
  };
}

const CORE_SUBSTAT_TYPES = new Set(['crit_rate', 'def_pct', 'crit_dmg']);
const SECONDARY_SUBSTAT_TYPES = new Set(['def_flat', 'pen_flat']);

function summarizeDiscSubstats(disc, config) {
  const rollTable = config.substatRolls?.[disc.rank] || config.substatRolls?.S || {};
  let currentCoreRolls = 0;
  let currentSecondaryRolls = 0;
  let currentCritRateRolls = 0;
  const parts = [];
  const items = [];

  for (const sub of disc.substats || []) {
    if (!sub || !sub.type) continue;
    const step = rollTable[sub.type];
    const rolls = Number.isFinite(step) && step > 0 ? Math.round(sub.value / step) : 0;
    if (CORE_SUBSTAT_TYPES.has(sub.type)) {
      currentCoreRolls += rolls;
      if (sub.type === 'crit_rate') currentCritRateRolls += rolls;
      const shortName = config.stats?.[sub.type]?.short || sub.type;
      parts.push(`${shortName} ${rolls}`);
      items.push({ type: sub.type, rolls });
    } else if (SECONDARY_SUBSTAT_TYPES.has(sub.type)) {
      currentSecondaryRolls += rolls;
      const shortName = config.stats?.[sub.type]?.short || sub.type;
      parts.push(`${shortName} ${rolls}`);
      items.push({ type: sub.type, rolls });
    }
  }

  return {
    currentCoreRolls,
    currentSecondaryRolls,
    currentCritRateRolls,
    currentSubstatSummary: parts.length > 0 ? parts.join('、') : '無有效副詞條',
    currentSubstatItems: items,
  };
}

function isBetterMinUpgradeCandidate(cand, best) {
  if (!best) return true;
  if (cand.totalRolls !== best.totalRolls) return cand.totalRolls < best.totalRolls;
  if (cand.maxSingleStat !== best.maxSingleStat) return cand.maxSingleStat < best.maxSingleStat;
  if (cand.mainChanged !== best.mainChanged) {
    if (!cand.mainChanged && best.mainChanged) {
      return best.gainPct - cand.gainPct < 1.0;
    }
    if (cand.mainChanged && !best.mainChanged) {
      return cand.gainPct - best.gainPct >= 1.0;
    }
  }
  return cand.gainPct > best.gainPct;
}

function isBetterPracticalCandidate(cand, best) {
  if (!best) return true;
  if (Math.abs(cand.gainPct - best.gainPct) > 1e-9) return cand.gainPct > best.gainPct;
  if (cand.totalRolls !== best.totalRolls) return cand.totalRolls < best.totalRolls;
  if (cand.mainChanged !== best.mainChanged) return !cand.mainChanged;
  return cand.maxSingleStat < best.maxSingleStat;
}

function verifySingleSlotTarget(cand, other5, setId, evalGoal, baseDamage, config) {
  if (!cand) return null;
  const virtualList = allocateVirtualDiscs(
    [{ slot: cand.slot, mainStat: cand.mainStat }],
    setId,
    cand.crRolls,
    cand.defPctRolls,
    config,
    cand.cdRolls,
    6
  );
  if (!virtualList || virtualList.length === 0) return null;
  const virtualDisc = virtualList[0];
  const verified = evaluateBuild([...other5, virtualDisc], evalGoal, config);
  const gainPct = ((verified.expectedDamage - baseDamage) / baseDamage) * 100;
  return {
    mainStat: cand.mainStat,
    mainChanged: cand.mainChanged,
    crRolls: cand.crRolls,
    defPctRolls: cand.defPctRolls,
    cdRolls: cand.cdRolls,
    totalRolls: cand.totalRolls,
    maxSingleStat: cand.maxSingleStat,
    newDisc: virtualDisc,
    newDamage: verified.expectedDamage,
    gainPct: Number(gainPct.toFixed(2)),
    newInCritRate: verified.inCritRateRaw,
    newOutDef: verified.outDef,
  };
}

/**
 * 針對目前配裝的 1～6 號位逐一診斷重刷性價比與優先順序，並依所需命中詞條數給出是否繼續刷的建議。
 * @param {object} buildEval
 * @param {object} options
 * @param {object} config
 * @returns {object}
 */
export function analyzeUpgradePriorities(buildEval, options, config) {
  if (
    !buildEval ||
    !Array.isArray(buildEval.discs) ||
    buildEval.discs.length !== 6 ||
    !Number.isFinite(buildEval.expectedDamage) ||
    buildEval.expectedDamage <= 0
  ) {
    return { ok: false, slots: [] };
  }

  const MIN_MEANINGFUL_GAIN_PCT = 0.5;
  const evalGoal = { ...options, set4Id: buildEval.activeSet4Id || options?.set4Id || null };
  const baseDamage = buildEval.expectedDamage;
  const slots = [];

  for (const disc of buildEval.discs) {
    const slot = disc.slot;
    const other5 = buildEval.discs.filter((d) => d.slot !== slot);
    const mainCandidates = getMainStatCandidatesForSlot(slot);
    const isFixedMain = slot <= 3;
    const practicalRollCap = isFixedMain ? 5 : 4;
    const isWrongMainStat = !mainCandidates.some((m) => m.type === disc.mainStat?.type);
    const currentLevel = Number.isInteger(disc.level) ? disc.level : 15;
    const { currentCoreRolls, currentSecondaryRolls, currentCritRateRolls, currentSubstatSummary, currentSubstatItems } =
      summarizeDiscSubstats(disc, config);

    let maxGainPct = 0;
    let bestPractical = null;
    const tierMinCandidates = { 3: null, 4: null, 5: null, 6: null };

    for (const mainCand of mainCandidates) {
      const mainPlan = [{ slot, mainStat: mainCand }];
      const mainChanged = disc.mainStat?.type !== mainCand.type;
      const fastEval = createFastMainPlanEvaluator(other5, mainPlan, disc.setId, evalGoal, config);

      const capCr = mainCand.type === 'crit_rate' ? 0 : 6;
      const capDef = mainCand.type === 'def_pct' ? 0 : 6;
      const capCd = mainCand.type === 'crit_dmg' ? 0 : 6;

      for (let cr = 0; cr <= capCr; cr += 1) {
        for (let def = 0; def <= capDef; def += 1) {
          for (let cd = 0; cd <= capCd; cd += 1) {
            const totalRolls = cr + def + cd;
            const usedKinds = (cr > 0 ? 1 : 0) + (def > 0 ? 1 : 0) + (cd > 0 ? 1 : 0);
            if (totalRolls > 0 && totalRolls > usedKinds + 5) continue;

            const maxSingleStat = Math.max(cr, def, cd);
            const fast = fastEval(cr, def, cd);
            const gainPct = ((fast.expectedDamage - baseDamage) / baseDamage) * 100;

            if (gainPct > maxGainPct) {
              maxGainPct = gainPct;
            }

            const cand = {
              slot,
              mainStat: mainCand,
              mainChanged,
              crRolls: cr,
              defPctRolls: def,
              cdRolls: cd,
              totalRolls,
              maxSingleStat,
              gainPct,
            };

            if (totalRolls <= practicalRollCap && maxSingleStat <= 3) {
              if (isBetterPracticalCandidate(cand, bestPractical)) {
                bestPractical = cand;
              }
            }

            if (gainPct >= MIN_MEANINGFUL_GAIN_PCT) {
              const minTier = Math.max(3, maxSingleStat);
              if (minTier <= 6 && isBetterMinUpgradeCandidate(cand, tierMinCandidates[minTier])) {
                tierMinCandidates[minTier] = cand;
              }
            }
          }
        }
      }
    }

    let chosenMinCand = null;
    for (const tier of [3, 4, 5, 6]) {
      if (tierMinCandidates[tier]) {
        chosenMinCand = tierMinCandidates[tier];
        break;
      }
    }

    const minUpgradeTarget = verifySingleSlotTarget(chosenMinCand, other5, disc.setId, evalGoal, baseDamage, config);
    const practicalTarget = verifySingleSlotTarget(bestPractical, other5, disc.setId, evalGoal, baseDamage, config);

    const needed = minUpgradeTarget ? minUpgradeTarget.totalRolls : Infinity;
    const minGain = minUpgradeTarget ? minUpgradeTarget.gainPct : 0;
    const pracGain = Math.max(0, practicalTarget ? practicalTarget.gainPct : 0);
    const refGain = Math.max(pracGain, minGain);

    let verdict = 'stop';
    if ((isWrongMainStat || currentLevel < 15) && minUpgradeTarget && needed <= 3 && minGain >= 1.5) {
      verdict = 'must_farm';
    } else if (isFixedMain) {
      if (needed <= 3 && refGain >= 1.5) verdict = 'must_farm';
      else if ((needed === 4 && refGain >= 1.0) || (needed <= 3 && refGain >= 0.8)) verdict = 'recommended';
      else if (needed <= 5 && refGain >= 0.5) verdict = 'optional';
      else verdict = 'stop';
    } else {
      if (needed <= 2 && refGain >= 1.5) verdict = 'must_farm';
      else if ((needed === 3 && refGain >= 1.0) || (needed <= 2 && refGain >= 0.8)) verdict = 'recommended';
      else if (needed <= 4 && refGain >= 0.5) verdict = 'optional';
      else verdict = 'stop';
    }

    const verdictLabels = {
      must_farm: '優先重刷',
      recommended: '建議改良',
      optional: '有空再補',
      stop: '已畢業／建議停手',
    };
    const verdictLabel = verdictLabels[verdict];

    const isOverflowHint =
      (buildEval.critOverflow || 0) > 0.02 &&
      currentCritRateRolls > 0 &&
      minUpgradeTarget &&
      minUpgradeTarget.defPctRolls > 0 &&
      minUpgradeTarget.crRolls < currentCritRateRolls;

    let reasonText = '';
    let reasonMsg = null;
    if (isWrongMainStat && minUpgradeTarget) {
      const targetMainLabel = config.stats?.[minUpgradeTarget.mainStat.type]?.label || minUpgradeTarget.mainStat.type;
      reasonText = `目前主詞條非推薦屬性，建議優先重刷換成「${targetMainLabel}」（僅需命中 ${needed} 條即可提升 +${minGain.toFixed(2)}%）。`;
      reasonMsg = {
        code: 'ENGINE_UPGRADE_WRONG_MAIN',
        params: { statType: minUpgradeTarget.mainStat.type, needed, gain: minGain.toFixed(2) },
      };
    } else if (currentLevel < 15 && minUpgradeTarget) {
      reasonText = `目前僅強化至 +${currentLevel}，建議先強化滿級或換 S+15 盤（僅需 ${needed} 條即提升 +${minGain.toFixed(2)}%）。`;
      reasonMsg = { code: 'ENGINE_UPGRADE_NOT_MAX_LEVEL', params: { level: currentLevel, needed, gain: minGain.toFixed(2) } };
    } else if (verdict === 'must_farm') {
      reasonText = isOverflowHint
        ? `目前局內暴率已溢出，改刷 ${needed} 條大防禦／暴傷詞條即可明顯提分（+${minGain.toFixed(2)}%），投資報酬率極高。`
        : `${isFixedMain ? '固定主詞條' : '隨機主詞條'}部位僅需命中 ${needed} 條即可明顯提分（+${minGain.toFixed(2)}%），刷取性價比極高。`;
      reasonMsg = isOverflowHint
        ? { code: 'ENGINE_UPGRADE_MUST_FARM_OVERFLOW', params: { needed, gain: minGain.toFixed(2) } }
        : { code: 'ENGINE_UPGRADE_MUST_FARM', params: { mainKind: isFixedMain ? 'fixed' : 'random', needed, gain: minGain.toFixed(2) } };
    } else if (verdict === 'recommended') {
      reasonText = isOverflowHint
        ? `目前局內暴率已溢出，改刷大防禦／暴傷僅需 ${needed} 條即可有效提分（+${minGain.toFixed(2)}%），建議列入改良目標。`
        : `${isFixedMain ? '固定主詞條' : '隨機主詞條'}僅需命中 ${needed} 條即可再提升 +${minGain.toFixed(2)}%，出貨難度可控，建議繼續改良。`;
      reasonMsg = isOverflowHint
        ? { code: 'ENGINE_UPGRADE_RECOMMENDED_OVERFLOW', params: { needed, gain: minGain.toFixed(2) } }
        : { code: 'ENGINE_UPGRADE_RECOMMENDED', params: { mainKind: isFixedMain ? 'fixed' : 'random', needed, gain: minGain.toFixed(2) } };
    } else if (verdict === 'optional') {
      reasonText = `需命中 ${needed} 條才能拉開約 +${minGain.toFixed(2)}% 差距，目前練度已屬可用，待高優部位畢業後再補即可。`;
      reasonMsg = { code: 'ENGINE_UPGRADE_OPTIONAL', params: { needed, gain: minGain.toFixed(2) } };
    } else if (!minUpgradeTarget) {
      reasonText = `目前有效詞條已接近理論上限（即使單盤拉滿 6 跳，最多僅再提升 +${Math.max(0, maxGainPct).toFixed(2)}%），強烈建議停手。`;
      reasonMsg = { code: 'ENGINE_UPGRADE_AT_CAP', params: { gain: Math.max(0, maxGainPct).toFixed(2) } };
    } else {
      reasonText = `須在${isFixedMain ? '固定主詞條' : '隨機主詞條'}槽位命中 ${needed} 條（且單盤難度高）才多出 +${minGain.toFixed(2)}%，體力性價比過低，建議停手。`;
      reasonMsg = { code: 'ENGINE_UPGRADE_STOP_LOW_ROI', params: { mainKind: isFixedMain ? 'fixed' : 'random', needed, gain: minGain.toFixed(2) } };
    }

    let roiScore = 0;
    if (minUpgradeTarget) {
      const slotCost = isFixedMain || (isWrongMainStat && needed <= 1) ? 1.0 : 2.2;
      const rollDifficulty = Math.pow(1.75, Math.max(0, needed - 2));
      roiScore = Number((refGain / (slotCost * rollDifficulty)).toFixed(3));
    }

    slots.push({
      slot,
      setId: disc.setId,
      setName: disc.setName || getSet(disc.setId, config)?.name || '未知套裝',
      isFixedMain,
      practicalRollCap,
      currentLevel,
      currentMainStat: disc.mainStat ? { ...disc.mainStat } : null,
      isWrongMainStat,
      currentCoreRolls,
      currentSecondaryRolls,
      currentSubstatSummary,
      currentSubstatItems,
      minUpgradeTarget,
      practicalTarget,
      maxGainPct: Number(Math.max(0, maxGainPct).toFixed(2)),
      verdict,
      verdictLabel,
      reasonText,
      reasonMsg,
      roiScore,
    });
  }

  const verdictRank = { must_farm: 0, recommended: 1, optional: 2, stop: 3 };
  slots.sort((a, b) => {
    const va = verdictRank[a.verdict] ?? 3;
    const vb = verdictRank[b.verdict] ?? 3;
    if (va !== vb) return va - vb;
    if (Math.abs(a.roiScore - b.roiScore) > 1e-9) return b.roiScore - a.roiScore;
    const pa = Math.max(0, a.practicalTarget?.gainPct ?? 0);
    const pb = Math.max(0, b.practicalTarget?.gainPct ?? 0);
    if (Math.abs(pa - pb) > 1e-9) return pb - pa;
    return a.slot - b.slot;
  });

  const overallVerdict = slots[0]?.verdict || 'stop';
  const topRecommendedSlots = slots
    .filter((s) => s.verdict === 'must_farm' || s.verdict === 'recommended')
    .slice(0, 3)
    .map((s) => s.slot);

  let summaryText = '';
  let summaryMsg = null;
  if (topRecommendedSlots.length > 0) {
    const slotListStr = topRecommendedSlots.map((s) => `${s} 號`).join('、');
    summaryText = `建議優先重刷 ${slotListStr}位，目前所需命中詞條數較低、體力投資報酬率最高。`;
    summaryMsg = { code: 'ENGINE_UPGRADE_SUMMARY_FARM', params: { slotList: topRecommendedSlots } };
  } else if (overallVerdict === 'optional') {
    summaryText = `目前配裝已有中上練度，可優先微調 ${slots[0].slot} 號位，其餘部位可暫緩。`;
    summaryMsg = { code: 'ENGINE_UPGRADE_SUMMARY_FIT', params: { slotText: slots[0].slot } };
  } else {
    summaryText = '目前 6 部位練度皆已接近畢業，往下提升需單盤高命中詞條、體力性價比低，建議停手。';
    summaryMsg = { code: 'ENGINE_UPGRADE_SUMMARY_CAP', params: {} };
  }

  return {
    ok: true,
    baselineDamage: Number(baseDamage.toFixed(1)),
    overallVerdict,
    topRecommendedSlots,
    summaryText,
    summaryMsg,
    slots,
  };
}

// ---- Effective substat analytics (display only; never affects damage or ranking) ----

const EFFECTIVE_TIER_BY_TYPE = Object.freeze({
  crit_rate: 'core',
  crit_dmg: 'core',
  def_pct: 'core',
  def_flat: 'secondary',
  pen_flat: 'bonus',
});

// Display-only conversion weights. Never used by the damage formula or build ranking.
export const FORMULA_WEIGHTS = Object.freeze({
  crit_rate: 1.0,
  crit_dmg: 0.7,
  def_pct: 0.7,
  def_flat_factor: 0.7,
});

export function computeDefFlatRatio(baseDef, config) {
  const sTable = config?.substatRolls?.S;
  if (!Number.isFinite(baseDef) || baseDef <= 0 || !sTable) return 0;
  const defPctGain = baseDef * (sTable.def_pct / 100);
  return defPctGain > 0 ? sTable.def_flat / defPctGain : 0;
}

export function computeDiscSubstatMeta(disc, baseDef, config) {
  const sTable = config?.substatRolls?.S || {};
  const rankTable = config?.substatRolls?.[disc?.rank] || sTable;
  const defFlatRatio = computeDefFlatRatio(baseDef, config);
  const acc = { cr: 0, cd: 0, defPct: 0, defFlat: 0, pen: 0 };
  const substats = [];

  for (const sub of disc?.substats || []) {
    if (!sub?.type || !Number.isFinite(sub.value)) continue;
    const sStep = sTable[sub.type];
    const sEquivRolls = Number.isFinite(sStep) && sStep > 0 ? sub.value / sStep : 0;
    const rankStep = rankTable[sub.type];
    const upgradeCount =
      Number.isFinite(rankStep) && rankStep > 0 ? Math.max(0, Math.round(sub.value / rankStep) - 1) : 0;
    const tier = EFFECTIVE_TIER_BY_TYPE[sub.type] || 'other';

    switch (sub.type) {
      case 'crit_rate':
        acc.cr += sEquivRolls;
        break;
      case 'crit_dmg':
        acc.cd += sEquivRolls;
        break;
      case 'def_pct':
        acc.defPct += sEquivRolls;
        break;
      case 'def_flat':
        acc.defFlat += sEquivRolls;
        break;
      case 'pen_flat':
        acc.pen += sEquivRolls;
        break;
      default:
        break;
    }

    substats.push({ type: sub.type, value: sub.value, sEquivRolls, upgradeCount, tier });
  }

  const actualRolls = acc.cr + acc.cd + acc.defPct + acc.defFlat * defFlatRatio;
  const formulaRolls =
    acc.cr * FORMULA_WEIGHTS.crit_rate +
    acc.cd * FORMULA_WEIGHTS.crit_dmg +
    acc.defPct * FORMULA_WEIGHTS.def_pct +
    acc.defFlat * defFlatRatio * FORMULA_WEIGHTS.def_flat_factor;

  return { actualRolls, formulaRolls, penRolls: acc.pen, defFlatRatio, substats };
}

export function computeEffectiveSubstats(buildEval, config) {
  if (!buildEval || !Array.isArray(buildEval.discs) || buildEval.discs.length === 0) return null;

  const sTable = config?.substatRolls?.S || {};
  let rawCrRolls = 0;
  let rawCdRolls = 0;
  let rawDefPctRolls = 0;
  let rawDefFlatRolls = 0;
  let penFlatTotal = 0;

  for (const disc of buildEval.discs) {
    for (const sub of disc?.substats || []) {
      if (!sub?.type || !Number.isFinite(sub.value)) continue;
      const step = sTable[sub.type];
      const sEquivRolls = Number.isFinite(step) && step > 0 ? sub.value / step : 0;
      switch (sub.type) {
        case 'crit_rate':
          rawCrRolls += sEquivRolls;
          break;
        case 'crit_dmg':
          rawCdRolls += sEquivRolls;
          break;
        case 'def_pct':
          rawDefPctRolls += sEquivRolls;
          break;
        case 'def_flat':
          rawDefFlatRolls += sEquivRolls;
          break;
        case 'pen_flat':
          penFlatTotal += sub.value;
          break;
        default:
          break;
      }
    }
  }

  const penStep = sTable.pen_flat;
  const penRolls = Number.isFinite(penStep) && penStep > 0 ? penFlatTotal / penStep : 0;
  const defFlatRatio = computeDefFlatRatio(buildEval.baseDef, config);
  const overflowCR = Math.max(0, buildEval.critOverflow || 0);

  const crStep = config.substatRolls.S.crit_rate / 100;
  const cdStepCr = (config.substatRolls.S.crit_dmg / 100) * config.agent.passiveCritDmgToCritRate;
  const cdCrContrib = rawCdRolls * cdStepCr;
  const wastedCdCr = Math.min(overflowCR, cdCrContrib);
  const wastedCdRolls = cdStepCr > 0 ? wastedCdCr / cdStepCr : 0;
  const effCdRolls = Math.max(0, rawCdRolls - wastedCdRolls);

  const remOverflowCR = Math.max(0, overflowCR - wastedCdCr);
  const crCrContrib = rawCrRolls * crStep;
  const wastedCrCr = Math.min(remOverflowCR, crCrContrib);
  const wastedCrRolls = crStep > 0 ? wastedCrCr / crStep : 0;
  const effCrRolls = Math.max(0, rawCrRolls - wastedCrRolls);

  const rawActualRolls = rawCrRolls + rawCdRolls + rawDefPctRolls + rawDefFlatRolls * defFlatRatio;
  const actualEffectiveRolls = effCrRolls + effCdRolls + rawDefPctRolls + rawDefFlatRolls * defFlatRatio;
  const formulaEquivalentRolls =
    effCrRolls * FORMULA_WEIGHTS.crit_rate +
    effCdRolls * FORMULA_WEIGHTS.crit_dmg +
    rawDefPctRolls * FORMULA_WEIGHTS.def_pct +
    rawDefFlatRolls * defFlatRatio * FORMULA_WEIGHTS.def_flat_factor;

  return {
    defFlatRatio,
    overflowCR,
    rawCrRolls,
    rawCdRolls,
    rawDefPctRolls,
    rawDefFlatRolls,
    effCrRolls,
    effCdRolls,
    wastedCdRolls,
    wastedCrRolls,
    rawActualRolls,
    actualEffectiveRolls,
    formulaEquivalentRolls,
    penBonus: { rolls: penRolls, flatPen: penFlatTotal },
  };
}
