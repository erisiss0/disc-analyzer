import { validateDisc } from './validator.js';
import { getArchetype } from './archetypes/index.js';

const SLOT_PAIRS_15 = (() => {
  const pairs = [];
  for (let a = 1; a <= 6; a += 1) {
    for (let b = a + 1; b <= 6; b += 1) {
      pairs.push([a, b]);
    }
  }
  return pairs;
})();

function normalizeSetId(opt) {
  return typeof opt === 'string' ? opt : opt?.setId || '';
}

function getSet(setId, discsCfg) {
  return discsCfg?.discSets?.find((s) => s.id === setId) || null;
}

function getSubstatStep(discsCfg, statType, rank = 'S') {
  return (
    discsCfg?.substatRolls?.[rank || 'S']?.[statType] ??
    discsCfg?.substatRolls?.S?.[statType] ??
    discsCfg?.substatRolls?.[statType]?.mid ??
    null
  );
}

function getMainStatValue(slot, mainType, discsCfg) {
  const slotRule = discsCfg?.slotMainStats?.[String(slot)];
  if (!slotRule) return 0;
  if (Array.isArray(slotRule)) {
    const found = slotRule.find((m) => m.type === mainType) || slotRule[0];
    return found?.value ?? 0;
  }
  if (slotRule.s15Values && Number.isFinite(slotRule.s15Values[mainType])) {
    return slotRule.s15Values[mainType];
  }
  const fallbackType = slotRule.allowed?.[0];
  return (fallbackType && slotRule.s15Values?.[fallbackType]) ?? 0;
}

function getMainStatCandidatesForSlot(slot, axes, agentCfg, discsCfg) {
  if (slot === 1) return [{ type: 'hp_flat', value: getMainStatValue(1, 'hp_flat', discsCfg) || 2200 }];
  if (slot === 2) return [{ type: 'atk_flat', value: getMainStatValue(2, 'atk_flat', discsCfg) || 316 }];
  if (slot === 3) return [{ type: 'def_flat', value: getMainStatValue(3, 'def_flat', discsCfg) || 184 }];
  const types =
    axes?.mainStatCandidates?.[slot] ||
    axes?.mainStatCandidates?.[String(slot)] ||
    agentCfg?.recommendedMainStats?.[String(slot)] ||
    discsCfg?.slotMainStats?.[String(slot)]?.allowed ||
    [];
  const seen = new Set();
  const list = [];
  for (const t of types) {
    if (!t || seen.has(t)) continue;
    seen.add(t);
    list.push({ type: t, value: getMainStatValue(slot, t, discsCfg) });
  }
  return list;
}

export function computeTargetOutCritRate(options, agentCfg, discsCfg, explicitSet4InCr = null) {
  return getArchetype(agentCfg.archetype).computeTargetOutCritRate(options, agentCfg, discsCfg, explicitSet4InCr);
}

export function evaluateBuild(discs6, options, agentCfg, discsCfg) {
  return getArchetype(agentCfg.archetype).evaluateBuild(discs6, options, agentCfg, discsCfg);
}

export function computeEffectiveSubstats(buildEval, agentCfg, discsCfg) {
  return getArchetype(agentCfg.archetype).computeEffectiveSubstats(buildEval, agentCfg, discsCfg);
}

export function getDisplayMetrics(buildEval, agentCfg) {
  return getArchetype(agentCfg.archetype).getDisplayMetrics(buildEval);
}

const TIER_BY_ARCHETYPE = {
  sharp: {
    crit_rate: 'core',
    crit_dmg: 'core',
    def_pct: 'core',
    def_flat: 'secondary',
    pen_flat: 'pen',
  },
  direct: {
    crit_rate: 'core',
    crit_dmg: 'core',
    atk_pct: 'core',
    atk_flat: 'secondary',
    pen_flat: 'pen',
  },
  sheer: {
    crit_rate: 'core',
    crit_dmg: 'core',
    hp_pct: 'core',
    atk_pct: 'secondary',
    hp_flat: 'secondary',
    pen_flat: 'other',
  },
};

export function computeDiscSubstatMeta(disc, buildEval, agentCfg, discsCfg) {
  const archKey = agentCfg?.archetype || buildEval?.archetype || 'sharp';
  const tierMap = TIER_BY_ARCHETYPE[archKey] || TIER_BY_ARCHETYPE.sharp;
  const baseDef =
    typeof buildEval === 'number'
      ? buildEval
      : (buildEval?.baseDef || agentCfg?.agent?.baseDef || 0);
  const rank = disc?.rank || disc?.rarity || 'S';

  const sDefFlat = getSubstatStep(discsCfg, 'def_flat', 'S') || 15;
  const sDefPct = getSubstatStep(discsCfg, 'def_pct', 'S') || 4.8;
  const defFlatRatio =
    archKey === 'sharp' && baseDef > 0 && sDefPct > 0
      ? sDefFlat / (baseDef * (sDefPct / 100))
      : 0;

  const acc = {
    crit_rate: 0,
    crit_dmg: 0,
    def_pct: 0,
    def_flat: 0,
    atk_pct: 0,
    atk_flat: 0,
    hp_pct: 0,
    hp_flat: 0,
    pen_flat: 0,
  };
  const substats = [];

  for (const sub of disc?.substats || []) {
    if (!sub?.type || !Number.isFinite(sub.value)) continue;
    const sStep = getSubstatStep(discsCfg, sub.type, 'S');
    const rolls = Number.isFinite(sStep) && sStep > 0 ? sub.value / sStep : 0;
    const rankStep = getSubstatStep(discsCfg, sub.type, rank) || sStep;
    const upgradeCount =
      Number.isFinite(rankStep) && rankStep > 0 ? Math.max(0, Math.round(sub.value / rankStep) - 1) : 0;
    const tier = tierMap[sub.type] || 'other';

    if (Object.prototype.hasOwnProperty.call(acc, sub.type)) {
      acc[sub.type] += rolls;
    }

    substats.push({
      type: sub.type,
      value: sub.value,
      rolls,
      sEquivRolls: rolls,
      upgradeCount,
      tier,
    });
  }

  let actualRolls = 0;
  if (archKey === 'sharp') {
    actualRolls = acc.crit_rate + acc.crit_dmg + acc.def_pct + acc.def_flat * defFlatRatio;
  } else if (archKey === 'direct') {
    actualRolls = acc.crit_rate + acc.crit_dmg + acc.atk_pct + acc.atk_flat * 0.2;
  } else if (archKey === 'sheer') {
    actualRolls = acc.crit_rate + acc.crit_dmg + acc.hp_pct + acc.atk_pct * 0.35 + acc.hp_flat * 0.25;
  }

  return {
    actualRolls,
    penRolls: archKey === 'sheer' ? 0 : acc.pen_flat,
    defFlatRatio,
    substats,
  };
}

function makeSubstatDisc(slot, setId, mainType, substatCounts, discsCfg, idPrefix = 'synth') {
  const slotRule = discsCfg?.slotMainStats?.[String(slot)];
  let resolvedMainType = mainType;
  if (slotRule && Array.isArray(slotRule.allowed) && !slotRule.allowed.includes(mainType)) {
    resolvedMainType = slotRule.allowed[0] || mainType;
  }
  const mainVal = getMainStatValue(slot, resolvedMainType, discsCfg);
  const substats = [];
  for (const [type, count] of Object.entries(substatCounts || {})) {
    if (!count || count <= 0) continue;
    const step = getSubstatStep(discsCfg, type, 'S');
    if (!Number.isFinite(step) || step <= 0) continue;
    substats.push({
      type,
      value: Number((step * count).toFixed(2)),
    });
  }
  return {
    id: `${idPrefix}_s${slot}_${setId}_${resolvedMainType}`,
    isDisc: true,
    slot,
    setId,
    level: 15,
    rank: 'S',
    rarity: 'S',
    source: 'synthetic',
    mainStat: { type: resolvedMainType, value: mainVal },
    substats,
  };
}

function extractGenericDiscVector(disc, elementKey) {
  const vec = {
    hp_pct: 0,
    hp_flat: 0,
    atk_pct: 0,
    atk_flat: 0,
    def_pct: 0,
    def_flat: 0,
    crit_rate: 0,
    crit_dmg: 0,
    pen_ratio: 0,
    pen_flat: 0,
    elem_dmg: 0,
  };
  const elemType = `${elementKey}_dmg`;
  const apply = (s) => {
    if (!s || !s.type || !Number.isFinite(s.value)) return;
    if (s.type === elemType) {
      vec.elem_dmg += s.value / 100;
      return;
    }
    if (Object.prototype.hasOwnProperty.call(vec, s.type)) {
      const isFlat = s.type.endsWith('_flat');
      vec[s.type] += isFlat ? s.value : s.value / 100;
    }
  };
  apply(disc.mainStat);
  for (const sub of disc.substats || []) apply(sub);
  return vec;
}

function pruneBucketIfLarge(discs, agentCfg, maxKeep = 12) {
  if (discs.length <= maxKeep) return discs;
  const archKey = agentCfg?.archetype || 'sharp';
  const elementKey = agentCfg?.agent?.elementKey || 'fire';
  const passiveRatio = agentCfg?.agent?.passiveCritDmgToCritRate || 0;

  const enriched = discs.map((d) => {
    const v = extractGenericDiscVector(d, elementKey);
    const critAxis = archKey === 'sharp' ? v.crit_rate + v.crit_dmg * passiveRatio : v.crit_rate;
    const keys =
      archKey === 'sharp'
        ? ['def_pct', 'def_flat', 'elem_dmg', 'pen_ratio', 'pen_flat']
        : archKey === 'sheer'
          ? ['hp_pct', 'hp_flat', 'atk_pct', 'atk_flat', 'elem_dmg', 'crit_dmg']
          : ['atk_pct', 'atk_flat', 'elem_dmg', 'pen_ratio', 'pen_flat', 'crit_dmg'];
    return { disc: d, v, critAxis, keys };
  });

  const nonDominated = [];
  for (let i = 0; i < enriched.length; i += 1) {
    const a = enriched[i];
    let dominated = false;
    for (let j = 0; j < enriched.length; j += 1) {
      if (i === j) continue;
      const b = enriched[j];
      if (Math.abs(b.critAxis - a.critAxis) >= 1e-9) continue;
      let geAll = true;
      let strictlyBetter = false;
      for (const k of a.keys) {
        if (b.v[k] < a.v[k] - 1e-9) {
          geAll = false;
          break;
        }
        if (b.v[k] > a.v[k] + 1e-9) strictlyBetter = true;
      }
      if (!geAll) continue;
      if (strictlyBetter || (!strictlyBetter && j < i)) {
        dominated = true;
        break;
      }
    }
    if (!dominated) nonDominated.push(a.disc);
  }
  return nonDominated;
}

function insertTopK(topList, candidate, topK, compareFn) {
  topList.push(candidate);
  topList.sort(compareFn);
  if (topList.length > topK) {
    topList.length = topK;
  }
}

export function findTopBuilds(inventory, options, agentCfg, discsCfg, topK = 3, equippedIds = null) {
  const arch = getArchetype(agentCfg.archetype);
  const relTol = discsCfg?.tieBreakerRelTol ?? 1e-6;
  const opts = options || {};

  const eligible = [];
  for (const rawDisc of inventory || []) {
    if (!rawDisc) continue;
    const v = rawDisc.validation || validateDisc(rawDisc, discsCfg);
    if (v.status === 'pending_review') continue;
    eligible.push(rawDisc);
  }

  if (opts.set2Id && opts.set2Id !== 'auto' && opts.set2Id === opts.set4Id) {
    const dupSetName = getSet(opts.set4Id, discsCfg)?.name || opts.set4Id;
    return {
      ok: false,
      reasonCode: 'DUPLICATE_SET',
      errorCode: 'DUPLICATE_SET',
      reason: `2 件套與 4 件套不可同為《${dupSetName}》，無法觸發 4+2 雙套裝效果，請改選其他 2 件套或「自動挑選最優 2 件套」。`,
      reasonMsg: { code: 'ENGINE_DUPLICATE_SET', params: { setId: opts.set4Id } },
      topBuilds: [],
      builds: [],
      equippedEval: null,
      totalEvaluated: 0,
      diagnostics: {
        eligibleCount: eligible.length,
        missingSlots: [],
        set4Slots: [],
        set4SlotCount: 0,
        set2Id: opts.set2Id,
        set2SlotsCount: 0,
        candidateTwoPieces: [],
      },
    };
  }

  let equipped6 = null;
  if (equippedIds && typeof equippedIds === 'object') {
    const eligibleById = new Map(eligible.map((d) => [d.id, d]));
    const list = [];
    for (let s = 1; s <= 6; s += 1) {
      const id = equippedIds[String(s)];
      const found = id ? eligibleById.get(id) : null;
      if (found && found.slot === s) list.push(found);
    }
    if (list.length === 6) equipped6 = list;
  }
  if (!equipped6) {
    const equippedBySlot = new Map();
    for (const d of eligible) {
      if (d.equipped && d.slot >= 1 && d.slot <= 6 && !equippedBySlot.has(d.slot)) {
        equippedBySlot.set(d.slot, d);
      }
    }
    if (equippedBySlot.size === 6) {
      equipped6 = [1, 2, 3, 4, 5, 6].map((s) => equippedBySlot.get(s));
    }
  }

  let equippedEval = null;
  if (equipped6) {
    equippedEval = arch.evaluateBuild(equipped6, { ...opts, set4Id: null }, agentCfg, discsCfg);
  }

  const bySlot = { 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] };
  const setSlotsMap = new Map();
  for (const d of eligible) {
    if (bySlot[d.slot]) bySlot[d.slot].push(d);
    if (d.setId) {
      if (!setSlotsMap.has(d.setId)) setSlotsMap.set(d.setId, new Set());
      setSlotsMap.get(d.setId).add(d.slot);
    }
  }

  const missingSlots = [1, 2, 3, 4, 5, 6].filter((s) => bySlot[s].length === 0);
  const set4SlotsSet = setSlotsMap.get(opts.set4Id) || new Set();
  const set4SlotCount = set4SlotsSet.size;

  let candidateTwoPieces = [];
  if (opts.set2Id && opts.set2Id !== 'auto') {
    if (opts.set2Id !== opts.set4Id) {
      candidateTwoPieces = [opts.set2Id];
    }
  } else {
    for (const sObj of discsCfg?.discSets || []) {
      if (sObj.id === opts.set4Id) continue;
      const slotsSet = setSlotsMap.get(sObj.id);
      if (slotsSet && slotsSet.size >= 2) {
        candidateTwoPieces.push(sObj.id);
      }
    }
  }

  const set4BySlot = {};
  for (let s = 1; s <= 6; s += 1) {
    set4BySlot[s] = pruneBucketIfLarge(
      bySlot[s].filter((d) => d.setId === opts.set4Id),
      agentCfg
    );
  }

  const topBuilds = [];
  let totalEvaluated = 0;
  const cmp = (a, b) => arch.compareBuilds(a, b, relTol);

  for (const s2Id of candidateTwoPieces) {
    const s2BySlot = {};
    for (let s = 1; s <= 6; s += 1) {
      s2BySlot[s] = pruneBucketIfLarge(
        bySlot[s].filter((d) => d.setId === s2Id),
        agentCfg
      );
    }

    for (const [p1, p2] of SLOT_PAIRS_15) {
      const b2a = s2BySlot[p1];
      const b2b = s2BySlot[p2];
      if (!b2a.length || !b2b.length) continue;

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
                  totalEvaluated += 1;
                  const result = arch.evaluateBuild([d1, d2, d3, d4, d5, d6], opts, agentCfg, discsCfg);
                  insertTopK(topBuilds, result, topK, cmp);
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
    opts.set2Id && opts.set2Id !== 'auto'
      ? (setSlotsMap.get(opts.set2Id)?.size || 0)
      : candidateTwoPieces.length;

  const ok = topBuilds.length > 0;
  return {
    ok,
    topBuilds,
    builds: topBuilds,
    equippedEval,
    totalEvaluated,
    reasonCode: null,
    errorCode: ok ? null : (missingSlots.length > 0 ? 'MISSING_SLOTS' : 'NO_4_PLUS_2_MATCH'),
    reason: ok ? null : '現有盤庫無法湊齊指定 4+2 套裝',
    reasonMsg: ok ? null : { code: 'ENGINE_NO_4_PLUS_2_MATCH', params: {} },
    diagnostics: {
      eligibleCount: eligible.length,
      missingSlots,
      set4Slots: [...set4SlotsSet].sort((a, b) => a - b),
      set4SlotCount,
      set2Id: opts.set2Id || 'auto',
      set2SlotsCount,
      candidateTwoPieces,
    },
  };
}

// ---- Swap threshold reverse-calculation (3-archetype generalized) ----

function buildMainStatPlans(newSlots, axes, agentCfg, discsCfg) {
  let plans = [[]];
  for (const slot of newSlots) {
    const candidates = getMainStatCandidatesForSlot(slot, axes, agentCfg, discsCfg);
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

function getSlotSpecs(mainPlan, axes, maxPerStat = 6) {
  const pKey = axes.primarySubstat;
  const sKey = axes.secondarySubstat;
  const fKey = axes.fallbackSubstat;
  return mainPlan.map((item) => {
    const mType = item.mainStat.type;
    const capP = mType === pKey ? 0 : maxPerStat;
    const capS = mType === sKey ? 0 : maxPerStat;
    const capF = mType === fKey ? 0 : maxPerStat;
    const maxKinds = (capP > 0 ? 1 : 0) + (capS > 0 ? 1 : 0) + (capF > 0 ? 1 : 0);
    const capTotal = maxKinds > 0 ? Math.min(maxKinds + 5, capP + capS + capF) : 0;
    return {
      slot: item.slot,
      mainStat: item.mainStat,
      capP,
      capS,
      capF,
      capTotal,
    };
  });
}

function computeSuffixCapacities(slotSpecs) {
  const n = slotSpecs.length;
  const suffix = Array.from({ length: n + 1 }, () => ({ p: 0, s: 0, f: 0, total: 0 }));
  for (let i = n - 1; i >= 0; i -= 1) {
    const sp = slotSpecs[i];
    suffix[i] = {
      p: suffix[i + 1].p + sp.capP,
      s: suffix[i + 1].s + sp.capS,
      f: suffix[i + 1].f + sp.capF,
      total: suffix[i + 1].total + sp.capTotal,
    };
  }
  return suffix;
}

function isValidSlotRollTuple(spec, p, s, f) {
  if (p < 0 || p > spec.capP || s < 0 || s > spec.capS || f < 0 || f > spec.capF) {
    return false;
  }
  const sum = p + s + f;
  if (sum === 0) return true;
  const usedKinds = (p > 0 ? 1 : 0) + (s > 0 ? 1 : 0) + (f > 0 ? 1 : 0);
  return sum <= usedKinds + 5;
}

function buildCenteredOrder(minVal, maxVal, targetVal) {
  const vals = [];
  for (let v = minVal; v <= maxVal; v += 1) vals.push(v);
  vals.sort((a, b) => {
    const da = Math.abs(a - targetVal);
    const db = Math.abs(b - targetVal);
    return da !== db ? da - db : a - b;
  });
  return vals;
}

function canAllocateSubstats(slotSpecs, pRolls, sRolls, fRolls, suffixCap = null) {
  const suffix = suffixCap || computeSuffixCapacities(slotSpecs);
  const s0 = suffix[0];
  const totalReq = pRolls + sRolls + fRolls;
  if (
    pRolls < 0 ||
    sRolls < 0 ||
    fRolls < 0 ||
    pRolls > s0.p ||
    sRolls > s0.s ||
    fRolls > s0.f ||
    totalReq > s0.total
  ) {
    return false;
  }
  const n = slotSpecs.length;
  if (n === 0) return totalReq === 0;

  const dfs = (idx, remP, remS, remF) => {
    if (idx === n) return remP === 0 && remS === 0 && remF === 0;
    const sp = slotSpecs[idx];
    const nx = suffix[idx + 1];
    const slotsLeft = n - idx;

    const minP = Math.max(0, remP - nx.p);
    const maxP = Math.min(sp.capP, remP);
    if (minP > maxP) return false;

    for (const p of buildCenteredOrder(minP, maxP, Math.round(remP / slotsLeft))) {
      const nextRemP = remP - p;
      const minS = Math.max(0, remS - nx.s);
      const maxS = Math.min(sp.capS, remS);
      if (minS > maxS) continue;

      for (const s of buildCenteredOrder(minS, maxS, Math.round(remS / slotsLeft))) {
        const nextRemS = remS - s;
        const minF = Math.max(0, remF - nx.f);
        const maxF = Math.min(sp.capF, remF);
        if (minF > maxF) continue;

        for (const f of buildCenteredOrder(minF, maxF, Math.round(remF / slotsLeft))) {
          if (!isValidSlotRollTuple(sp, p, s, f)) continue;
          const nextRemF = remF - f;
          if (nextRemP + nextRemS + nextRemF > nx.total) continue;
          if (dfs(idx + 1, nextRemP, nextRemS, nextRemF)) return true;
        }
      }
    }
    return false;
  };

  return dfs(0, pRolls, sRolls, fRolls);
}

function allocateVirtualDiscs(mainPlan, setId, pRolls, sRolls, fRolls, axes, discsCfg, maxPerStat = 6) {
  const slotSpecs = getSlotSpecs(mainPlan, axes, maxPerStat);
  const suffix = computeSuffixCapacities(slotSpecs);
  const s0 = suffix[0];
  const totalReq = pRolls + sRolls + fRolls;

  if (
    pRolls < 0 ||
    sRolls < 0 ||
    fRolls < 0 ||
    pRolls > s0.p ||
    sRolls > s0.s ||
    fRolls > s0.f ||
    totalReq > s0.total
  ) {
    return null;
  }

  const n = slotSpecs.length;
  let bestAssign = null;
  let bestMaxSingle = Infinity;
  let bestMaxTotal = Infinity;
  let bestSumSq = Infinity;

  const curAssign = Array.from({ length: n }, () => ({ p: 0, s: 0, f: 0 }));

  const dfs = (idx, remP, remS, remF, curMaxSingle, curMaxTotal, curSumSq) => {
    if (curMaxSingle > bestMaxSingle) return;
    if (curMaxSingle === bestMaxSingle && curMaxTotal > bestMaxTotal) return;
    if (curMaxSingle === bestMaxSingle && curMaxTotal === bestMaxTotal && curSumSq >= bestSumSq) return;

    if (idx === n) {
      if (remP === 0 && remS === 0 && remF === 0) {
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

    const minP = Math.max(0, remP - nx.p);
    const maxP = Math.min(sp.capP, remP);
    if (minP > maxP) return;

    for (const p of buildCenteredOrder(minP, maxP, Math.round(remP / slotsLeft))) {
      const m1 = Math.max(curMaxSingle, p);
      if (m1 > bestMaxSingle) continue;
      const nextRemP = remP - p;

      const minS = Math.max(0, remS - nx.s);
      const maxS = Math.min(sp.capS, remS);
      if (minS > maxS) continue;

      for (const s of buildCenteredOrder(minS, maxS, Math.round(remS / slotsLeft))) {
        const m2 = Math.max(m1, s);
        if (m2 > bestMaxSingle) continue;
        const nextRemS = remS - s;

        const minF = Math.max(0, remF - nx.f);
        const maxF = Math.min(sp.capF, remF);
        if (minF > maxF) continue;

        for (const f of buildCenteredOrder(minF, maxF, Math.round(remF / slotsLeft))) {
          if (!isValidSlotRollTuple(sp, p, s, f)) continue;
          const nextRemF = remF - f;
          if (nextRemP + nextRemS + nextRemF > nx.total) continue;

          const nextMaxSingle = Math.max(m2, f);
          const slotSum = p + s + f;
          const nextMaxTotal = Math.max(curMaxTotal, slotSum);
          const nextSumSq = curSumSq + p * p + s * s + f * f + slotSum * slotSum;

          if (nextMaxSingle > bestMaxSingle) continue;
          if (nextMaxSingle === bestMaxSingle && nextMaxTotal > bestMaxTotal) continue;
          if (nextMaxSingle === bestMaxSingle && nextMaxTotal === bestMaxTotal && nextSumSq >= bestSumSq) continue;

          curAssign[idx].p = p;
          curAssign[idx].s = s;
          curAssign[idx].f = f;
          dfs(idx + 1, nextRemP, nextRemS, nextRemF, nextMaxSingle, nextMaxTotal, nextSumSq);
        }
      }
    }
  };

  dfs(0, pRolls, sRolls, fRolls, 0, 0, 0);
  if (!bestAssign) return null;

  const setObj = getSet(setId, discsCfg);
  const pKey = axes.primarySubstat;
  const sKey = axes.secondarySubstat;
  const fKey = axes.fallbackSubstat;
  const stepP = getSubstatStep(discsCfg, pKey, 'S') || 2.4;
  const stepS = getSubstatStep(discsCfg, sKey, 'S') || 4.8;
  const stepF = getSubstatStep(discsCfg, fKey, 'S') || 3.0;

  return slotSpecs.map((sp, i) => {
    const a = bestAssign[i];
    const substats = [];
    if (a.p > 0) substats.push({ type: pKey, value: Number((a.p * stepP).toFixed(2)) });
    if (a.s > 0) substats.push({ type: sKey, value: Number((a.s * stepS).toFixed(2)) });
    if (a.f > 0) substats.push({ type: fKey, value: Number((a.f * stepF).toFixed(2)) });
    return {
      id: `virtual_${setId}_${sp.slot}`,
      isDisc: true,
      setId,
      setName: setObj?.name || setId,
      slot: sp.slot,
      rank: 'S',
      rarity: 'S',
      level: 15,
      mainStat: { ...sp.mainStat },
      substats,
      source: 'virtual',
    };
  });
}

function getAllocationStats(virtualDiscs, discsCfg) {
  let maxSingleStat = 0;
  for (const disc of virtualDiscs || []) {
    for (const sub of disc.substats || []) {
      const step = getSubstatStep(discsCfg, sub.type, 'S');
      if (!Number.isFinite(step) || step <= 0) continue;
      const rolls = Math.round(sub.value / step);
      if (rolls > maxSingleStat) maxSingleStat = rolls;
    }
  }
  const balanceTier = maxSingleStat <= 3 ? 'realistic' : maxSingleStat === 4 ? 'high' : 'extreme';
  return { maxSingleStat, balanceTier };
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

function materializeSwapCandidate(cand, axes, evalGoal, agentCfg, discsCfg) {
  if (!cand) return null;
  const arch = getArchetype(agentCfg.archetype);
  const { base, mainPlan, virtualNew, allocStats, capTier, p, s, f, total } = cand;
  const combined6 = [...base.keptDiscs, ...virtualNew];
  const verified = arch.evaluateBuild(combined6, evalGoal, agentCfg, discsCfg);
  const rollsByStat = {
    [axes.primarySubstat]: p,
    [axes.secondarySubstat]: s,
    [axes.fallbackSubstat]: f,
  };
  const critCap = agentCfg?.agent?.inCritRateCap ?? 1.0;
  const inCr = verified.inCritRateRaw ?? verified.rawInCritRate ?? 0;

  return {
    rollsByStat,
    substats: rollsByStat,
    crRolls: rollsByStat.crit_rate || 0,
    cdRolls: rollsByStat.crit_dmg || 0,
    defPctRolls: rollsByStat.def_pct || 0,
    atkPctRolls: rollsByStat.atk_pct || 0,
    hpPctRolls: rollsByStat.hp_pct || 0,
    totalRolls: total,
    maxSingleStat: allocStats.maxSingleStat,
    balanceTier: allocStats.balanceTier,
    capTier,
    keptDiscs: base.keptDiscs,
    newSlots: base.newSlots,
    newSetId: base.newSetId,
    newSetName: getSet(base.newSetId, discsCfg)?.name || base.newSetId,
    keptSetId: base.keptSetId,
    keptSetName: getSet(base.keptSetId, discsCfg)?.name || base.keptSetId,
    mainPlan,
    newDiscs: virtualNew,
    verified,
    meetsBaseline: verified.expectedDamage >= cand.baselineDamage - 1e-6,
    meetsFullCrit: inCr >= critCap - 1e-9,
  };
}

function searchBestPlansForFilter(topBases, evalGoal, baselineEval, axes, agentCfg, discsCfg, mainPlanFilter = null) {
  const arch = getArchetype(agentCfg.archetype);
  const critCap = agentCfg?.agent?.inCritRateCap ?? 1.0;
  const pKey = axes.primarySubstat;
  const sKey = axes.secondarySubstat;
  const fKey = axes.fallbackSubstat;
  const stepP = getSubstatStep(discsCfg, pKey, 'S') || 2.4;
  const stepS = getSubstatStep(discsCfg, sKey, 'S') || 4.8;
  const stepF = getSubstatStep(discsCfg, fKey, 'S') || 3.0;

  const basePlans = [];
  for (const base of topBases) {
    const mainPlans = buildMainStatPlans(base.newSlots, axes, agentCfg, discsCfg);
    for (const mainPlan of mainPlans) {
      if (mainPlanFilter && !mainPlanFilter(mainPlan)) continue;
      const synthShell = mainPlan.map((mp) => ({
        id: `probe_${base.newSetId}_${mp.slot}`,
        isDisc: true,
        setId: base.newSetId,
        slot: mp.slot,
        rank: 'S',
        level: 15,
        mainStat: { ...mp.mainStat },
        substats: [],
      }));
      basePlans.push({
        base,
        mainPlan,
        synthShell,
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
      const specs = getSlotSpecs(bp.mainPlan, axes, capTier);
      const suffix = computeSuffixCapacities(specs);
      const maxP = suffix[0].p;
      const maxS = suffix[0].s;
      const maxF = suffix[0].f;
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

        for (let s = 0; s <= Math.min(maxS, total); s += 1) {
          const remAfterS = total - s;
          for (let p = 0; p <= Math.min(maxP, remAfterS); p += 1) {
            const f = remAfterS - p;
            if (f > maxF) continue;
            if (!canAllocateSubstats(specs, p, s, f, suffix)) continue;

            // Evaluate via virtual discs placed into synthShell[0] for fast check,
            // Wait: dynamic set4 threshold or crit cap depends only on total stats across the slots!
            // Placing into allocated slots ensures 100% exact per-disc behavior.
            const virtualNew = allocateVirtualDiscs(
              bp.mainPlan,
              bp.base.newSetId,
              p,
              s,
              f,
              axes,
              discsCfg,
              capTier
            );
            if (!virtualNew) continue;

            const fast = arch.evaluateBuild([...bp.base.keptDiscs, ...virtualNew], evalGoal, agentCfg, discsCfg);
            const inCr = fast.inCritRateRaw ?? fast.rawInCritRate ?? 0;
            const meetsBaseline = fast.expectedDamage >= baselineEval.expectedDamage - 1e-6;
            const meetsFullCrit = inCr >= critCap - 1e-9;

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

            const allocStats = getAllocationStats(virtualNew, discsCfg);
            const cand = {
              base: bp.base,
              mainPlan: bp.mainPlan,
              virtualNew,
              allocStats,
              capTier,
              p,
              s,
              f,
              totalRolls: total,
              total,
              maxSingleStat: allocStats.maxSingleStat,
              critOverflow: fast.critOverflow,
              expectedDamage: fast.expectedDamage,
              baselineDamage: baselineEval.expectedDamage,
            };

            if (wantForMaxDmg) bestDamageCand = cand;
            if (wantForB && isBetterPlanB(cand, tierBestB)) tierBestB = cand;
            if (wantForA && isBetterPlanA(cand, tierBestA)) tierBestA = cand;
          }
        }
      }
    }

    if (needB && tierBestB) {
      lockedPlanB = materializeSwapCandidate(tierBestB, axes, evalGoal, agentCfg, discsCfg);
    }
    if (needA && tierBestA) {
      lockedPlanA = materializeSwapCandidate(tierBestA, axes, evalGoal, agentCfg, discsCfg);
    }
  }

  const finalMaxAchievable =
    !lockedPlanA && !lockedPlanB && bestDamageCand
      ? materializeSwapCandidate(bestDamageCand, axes, evalGoal, agentCfg, discsCfg)
      : null;

  return {
    planA: lockedPlanA,
    planB: lockedPlanB,
    maxAchievable: finalMaxAchievable,
  };
}

function quickScoreDiscForBase(disc, axes, elementKey, agentCfg = null) {
  const vec = extractGenericDiscVector(disc, elementKey);
  const p = axes.primarySubstat;
  const s = axes.secondarySubstat;
  const f = axes.fallbackSubstat;
  const hasCrToAtk = Boolean(agentCfg?.agent?.critRateToInAtkFlat);
  const pWeight = p === 'crit_rate' && hasCrToAtk ? 135 : 100;
  return (
    (vec[p] || 0) * pWeight +
    (vec[s] || 0) * 45 +
    (vec[f] || 0) * 50 +
    vec.elem_dmg * 50 +
    vec.pen_ratio * 40 +
    vec.pen_flat * 0.2
  );
}

function pickTopDiscsPerSlot(discs, axes, elementKey, limit = 2, agentCfg = null) {
  return [...discs]
    .sort((a, b) => quickScoreDiscForBase(b, axes, elementKey, agentCfg) - quickScoreDiscForBase(a, axes, elementKey, agentCfg))
    .slice(0, limit);
}

export function computeSwapSubstatTargets(inventory, options, baselineEval, agentCfg, discsCfg) {
  const opts = options || {};
  if (opts.set2Id && opts.set2Id !== 'auto' && opts.set2Id === opts.set4Id) {
    const dupSetName = getSet(opts.set4Id, discsCfg)?.name || opts.set4Id;
    return {
      ok: false,
      reasonCode: 'DUPLICATE_SET',
      errorCode: 'DUPLICATE_SET',
      reason: `2 件套與 4 件套不可同為《${dupSetName}》，無法觸發 4+2 雙套裝效果，請改選其他 2 件套或「自動挑選最優 2 件套」。`,
      reasonMsg: { code: 'ENGINE_DUPLICATE_SET', params: { setId: opts.set4Id } },
      baselineDamage: baselineEval?.expectedDamage ?? null,
      equivalents: {},
      planA: null,
      planB: null,
      slot4Comparisons: null,
      totalRollsNeeded: null,
      substats: null,
      evalRes: null,
    };
  }

  if (!baselineEval || !Number.isFinite(baselineEval.expectedDamage) || baselineEval.expectedDamage <= 0) {
    return {
      ok: false,
      reasonCode: 'MISSING_BASELINE',
      errorCode: 'MISSING_BASELINE',
      reason: '缺少有效基準配裝傷害（需先有已裝備 6 盤或有效基準組）',
      reasonMsg: { code: 'ENGINE_MISSING_BASELINE', params: {} },
      baselineDamage: null,
      equivalents: {},
      planA: null,
      planB: null,
      slot4Comparisons: null,
      totalRollsNeeded: null,
      substats: null,
      evalRes: null,
    };
  }

  const arch = getArchetype(agentCfg.archetype);
  const axes = arch.getSwapSearchAxes(agentCfg, opts);
  const elementKey = agentCfg?.agent?.elementKey || 'fire';

  const eligible = [];
  for (const rawDisc of inventory || []) {
    if (!rawDisc) continue;
    const v = rawDisc.validation || validateDisc(rawDisc, discsCfg);
    if (v.status === 'pending_review') continue;
    eligible.push(rawDisc);
  }

  const bySlot = { 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] };
  for (const d of eligible) {
    if (bySlot[d.slot]) bySlot[d.slot].push(d);
  }

  const targetSet4Id = opts.set4Id;
  const targetSet2Id = opts.set2Id || 'auto';
  const defaultSet4Id = normalizeSetId(agentCfg?.fourPieceOptions?.[0]);
  let swapKind = targetSet4Id && defaultSet4Id && targetSet4Id !== defaultSet4Id
    ? 'swap4'
    : 'swap2';

  const baseCandidates = [];
  const baselineDiscs = Array.isArray(baselineEval.discs) ? baselineEval.discs : [];
  const eligibleById = new Map(eligible.map((d) => [d.id, d]));

  if (swapKind === 'swap4') {
    const s2PoolIds =
      targetSet2Id !== 'auto' && targetSet2Id !== targetSet4Id
        ? [targetSet2Id]
        : (discsCfg?.discSets || []).map((s) => s.id).filter((id) => id !== targetSet4Id);

    const baselineBySet = new Map();
    for (const bd of baselineDiscs) {
      if (!bd || !bd.setId || bd.setId === targetSet4Id) continue;
      if (targetSet2Id !== 'auto' && bd.setId !== targetSet2Id) continue;
      const mapped = eligibleById.get(bd.id) || bd;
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
        s2BySlot[s] = pickTopDiscsPerSlot(bySlot[s].filter((d) => d.setId === s2Id), axes, elementKey, 2, agentCfg);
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

    if (baseCandidates.length === 0 && targetSet2Id !== 'auto') {
      swapKind = 'swap2';
    }
  }

  if (swapKind === 'swap2') {
    const resolvedNewSet2Id =
      targetSet2Id === 'auto'
        ? (agentCfg?.recommendedTwoPieceId || normalizeSetId(agentCfg?.twoPieceOptions?.[0]) || '31000')
        : targetSet2Id;

    const baselineSet4Discs = baselineDiscs
      .filter((d) => d && d.setId === targetSet4Id)
      .map((d) => eligibleById.get(d.id) || d);
    if (baselineSet4Discs.length === 4) {
      const sorted4 = [...baselineSet4Discs].sort((a, b) => a.slot - b.slot);
      const keptSet = new Set(sorted4.map((d) => d.slot));
      baseCandidates.push({
        keptDiscs: sorted4,
        newSlots: [1, 2, 3, 4, 5, 6].filter((s) => !keptSet.has(s)),
        newSetId: resolvedNewSet2Id,
        keptSetId: targetSet4Id,
        isBaselineBase: true,
      });
    }

    const s4BySlot = {};
    for (let s = 1; s <= 6; s += 1) {
      s4BySlot[s] = pickTopDiscsPerSlot(bySlot[s].filter((d) => d.setId === targetSet4Id), axes, elementKey, 2, agentCfg);
    }
    for (const [p1, p2] of SLOT_PAIRS_15) {
      const fourSlots = [1, 2, 3, 4, 5, 6].filter((s) => s !== p1 && s !== p2);
      if (fourSlots.some((s) => s4BySlot[s].length === 0)) continue;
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
        ? '缺少可用之 2 件套基底盤（需至少 2 顆同套且不同槽位）'
        : `缺少可用之「${getSet(targetSet4Id, discsCfg)?.name || targetSet4Id}」4 件套基底盤（需至少 4 顆不同槽位）`;
    return {
      ok: false,
      unreachable: false,
      swapKind,
      baselineDamage: baselineEval.expectedDamage,
      equivalents: {},
      planA: null,
      planB: null,
      slot4Comparisons: null,
      totalRollsNeeded: null,
      substats: null,
      evalRes: null,
      reason: needDesc,
      reasonMsg: {
        code: swapKind === 'swap4' ? 'ENGINE_MISSING_BASE_2PC' : 'ENGINE_MISSING_BASE_4PC',
        params: { setId: targetSet4Id },
      },
    };
  }

  const priorityBases = baseCandidates.filter((b) => b.isBaselineBase);
  const otherBases = baseCandidates
    .filter((b) => !b.isBaselineBase)
    .sort((a, b) => {
      const scoreA = a.keptDiscs.reduce((acc, d) => acc + quickScoreDiscForBase(d, axes, elementKey, agentCfg), 0);
      const scoreB = b.keptDiscs.reduce((acc, d) => acc + quickScoreDiscForBase(d, axes, elementKey, agentCfg), 0);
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
    if (topBases.length >= 10) break;
  }

  const evalGoal = { ...opts, set4Id: targetSet4Id };
  const globalRes = searchBestPlansForFilter(topBases, evalGoal, baselineEval, axes, agentCfg, discsCfg);
  const bestPlanA = globalRes.planA;
  const bestPlanB = globalRes.planB;
  const bestDamageCand = globalRes.maxAchievable;

  let slot4Comparisons = null;
  const primaryRefPlan = bestPlanB || bestPlanA || bestDamageCand;
  if (primaryRefPlan?.newSlots?.includes(4)) {
    const basesWithSlot4 = topBases.filter((b) => b.newSlots.includes(4));
    const slot4Types = (axes.slot4ComparisonTypes || axes.mainStatCandidates?.[4] || ['crit_rate', 'crit_dmg']).slice(0, 2);
    slot4Comparisons = {};
    for (const s4Type of slot4Types) {
      const route = searchBestPlansForFilter(
        basesWithSlot4,
        evalGoal,
        baselineEval,
        axes,
        agentCfg,
        discsCfg,
        (mp) => mp.some((m) => m.slot === 4 && m.mainStat.type === s4Type)
      );
      const s4MsgCode =
        s4Type === 'crit_rate'
          ? 'ENGINE_SLOT4_CRIT_RATE'
          : s4Type === 'def_pct'
            ? 'ENGINE_SLOT4_DEF_PCT'
            : null;
      slot4Comparisons[s4Type] = {
        mainType: s4Type,
        mainLabel: discsCfg?.stats?.[s4Type]?.label || s4Type,
        mainMsg: s4MsgCode ? { code: s4MsgCode, params: {} } : null,
        ok: Boolean(route.planA || route.planB),
        unreachable: !route.planA && !route.planB,
        ...route,
      };
    }
  }

  const refPoint = bestPlanB || bestPlanA || bestDamageCand;
  const passiveRate = agentCfg?.agent?.passiveCritDmgToCritRate || 0;
  const stepCr = getSubstatStep(discsCfg, 'crit_rate', 'S') || 2.4;
  const stepCd = getSubstatStep(discsCfg, 'crit_dmg', 'S') || 4.8;
  const critDmgPerCritRate = passiveRate > 0 ? stepCr / (passiveRate * stepCd) : null;

  let fallbackToFlatPen = null;
  let fallbackToFlatBase = null;
  const fbKey = axes.fallbackSubstat;
  const flatBaseKey = fbKey === 'def_pct' ? 'def_flat' : fbKey === 'hp_pct' ? 'hp_flat' : 'atk_flat';

  if (refPoint) {
    const baseDiscs = [...refPoint.keptDiscs, ...refPoint.newDiscs];
    const baseDmg = refPoint.verified.expectedDamage;
    const probeAdd = (statType, value) => {
      if (!Number.isFinite(value) || value <= 0) return 0;
      const cloned = baseDiscs.map((d, i) =>
        i === 0
          ? {
              ...d,
              substats: [...(d.substats || []), { type: statType, value }],
            }
          : d
      );
      return arch.evaluateBuild(cloned, evalGoal, agentCfg, discsCfg).expectedDamage - baseDmg;
    };
    const dFb = probeAdd(fbKey, getSubstatStep(discsCfg, fbKey, 'S'));
    const dFlatPen = agentCfg.archetype === 'sheer' ? 0 : probeAdd('pen_flat', getSubstatStep(discsCfg, 'pen_flat', 'S'));
    const dFlatBase = probeAdd(flatBaseKey, getSubstatStep(discsCfg, flatBaseKey, 'S'));
    if (dFlatPen > 0 && dFb > 0) fallbackToFlatPen = Number((dFb / dFlatPen).toFixed(2));
    if (dFlatBase > 0 && dFb > 0) fallbackToFlatBase = Number((dFb / dFlatBase).toFixed(2));
  }

  const hasPlan = Boolean(bestPlanA || bestPlanB);
  const unreachable = !hasPlan;
  let reason = '';
  let reasonMsg = null;
  if (unreachable) {
    if (bestDamageCand) {
      const gapPct = (((bestDamageCand.verified.expectedDamage - baselineEval.expectedDamage) / baselineEval.expectedDamage) * 100).toFixed(2);
      reason = `即使新刷部位拉滿有效詞條，期望值分數最高僅達 ${bestDamageCand.verified.expectedDamage.toFixed(1)}（仍較基準 ${gapPct}%），無法僅靠換此套裝反超目前盤庫最優。`;
      reasonMsg = {
        code: 'ENGINE_UNREACHABLE_MAX',
        params: {
          cr: bestDamageCand.crRolls,
          def: bestDamageCand.defPctRolls || bestDamageCand.atkPctRolls || bestDamageCand.hpPctRolls || 0,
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

  const chosen = bestPlanB || bestPlanA || bestDamageCand;
  return {
    ok: hasPlan,
    unreachable,
    swapKind,
    baselineDamage: baselineEval.expectedDamage,
    baselineOutDef: baselineEval.outDef ?? null,
    baselineInCritRate: baselineEval.inCritRateRaw ?? baselineEval.rawInCritRate ?? 0,
    planA: bestPlanA,
    planB: bestPlanB,
    maxAchievable: bestDamageCand,
    slot4Comparisons,
    totalRollsNeeded: chosen?.totalRolls ?? null,
    substats: chosen?.substats ?? null,
    evalRes: chosen?.verified ?? null,
    equivalents: {
      critDmgRollsPerCritRateRoll: critDmgPerCritRate ? Number(critDmgPerCritRate.toFixed(2)) : null,
      flatPenRollsPerDefPctRoll: fallbackToFlatPen,
      defFlatRollsPerDefPctRoll: fallbackToFlatBase,
      flatPenRollsPerFallbackRoll: fallbackToFlatPen,
      flatBaseRollsPerFallbackRoll: fallbackToFlatBase,
    },
    reason,
    reasonMsg,
  };
}

// ---- Upgrade priority diagnostics (3-archetype generalized) ----

function summarizeDiscSubstats(disc, axes, discsCfg) {
  const rank = disc.rank || disc.rarity || 'S';
  const coreSet = new Set(axes.coreSubstatTypes || ['crit_rate', 'crit_dmg', axes.fallbackSubstat]);
  const secSet = new Set(axes.secondarySubstatTypes || []);
  let currentCoreRolls = 0;
  let currentSecondaryRolls = 0;
  let currentCritRateRolls = 0;
  const parts = [];
  const items = [];

  for (const sub of disc.substats || []) {
    if (!sub || !sub.type) continue;
    const step = getSubstatStep(discsCfg, sub.type, rank) || getSubstatStep(discsCfg, sub.type, 'S');
    const rolls = Number.isFinite(step) && step > 0 ? Math.round(sub.value / step) : 0;
    if (coreSet.has(sub.type)) {
      currentCoreRolls += rolls;
      if (sub.type === 'crit_rate') currentCritRateRolls += rolls;
      const shortName = discsCfg?.stats?.[sub.type]?.short || sub.type;
      parts.push(`${shortName} ${rolls}`);
      items.push({ type: sub.type, rolls });
    } else if (secSet.has(sub.type)) {
      currentSecondaryRolls += rolls;
      const shortName = discsCfg?.stats?.[sub.type]?.short || sub.type;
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
    if (!cand.mainChanged && best.mainChanged) return best.gainPct - cand.gainPct < 1.0;
    if (cand.mainChanged && !best.mainChanged) return cand.gainPct - best.gainPct >= 1.0;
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

function formatVerifiedSingleTarget(cand) {
  if (!cand) return null;
  return {
    mainStat: cand.mainStat,
    mainChanged: cand.mainChanged,
    rollsByStat: cand.rollsByStat,
    crRolls: cand.crRolls,
    defPctRolls: cand.defPctRolls,
    cdRolls: cand.cdRolls,
    atkPctRolls: cand.atkPctRolls,
    hpPctRolls: cand.hpPctRolls,
    totalRolls: cand.totalRolls,
    maxSingleStat: cand.maxSingleStat,
    newDisc: cand.virtualDisc,
    newDamage: cand.verified.expectedDamage,
    gainPct: Number(cand.gainPct.toFixed(2)),
    newInCritRate: cand.verified.inCritRateRaw ?? cand.verified.rawInCritRate ?? 0,
    newOutDef: cand.verified.outDef ?? null,
  };
}

export function analyzeUpgradePriorities(buildEval, options, agentCfg, discsCfg) {
  if (
    !buildEval ||
    !Array.isArray(buildEval.discs) ||
    buildEval.discs.length !== 6 ||
    !Number.isFinite(buildEval.expectedDamage) ||
    buildEval.expectedDamage <= 0
  ) {
    return { ok: false, slots: [], priorities: [], effectiveSummary: null, summaryMsg: null };
  }

  const arch = getArchetype(agentCfg.archetype);
  const axes = arch.getSwapSearchAxes(agentCfg, options || {});
  const eff = arch.computeEffectiveSubstats(buildEval, agentCfg, discsCfg);
  const MIN_MEANINGFUL_GAIN_PCT = 0.5;
  const evalGoal = { ...(options || {}), set4Id: buildEval.activeSet4Id || options?.set4Id || null };
  const baseDamage = buildEval.expectedDamage;
  const slots = [];

  const pKey = axes.primarySubstat;
  const sKey = axes.secondarySubstat;
  const fKey = axes.fallbackSubstat;

  for (const disc of buildEval.discs) {
    const slot = disc.slot;
    const other5 = buildEval.discs.filter((d) => d.slot !== slot);
    const mainCandidates = getMainStatCandidatesForSlot(slot, axes, agentCfg, discsCfg);
    const isFixedMain = slot <= 3;
    const practicalRollCap = isFixedMain ? 5 : 4;
    const isWrongMainStat = !mainCandidates.some((m) => m.type === disc.mainStat?.type);
    const currentLevel = Number.isInteger(disc.level) ? disc.level : 15;
    const {
      currentCoreRolls,
      currentSecondaryRolls,
      currentCritRateRolls,
      currentSubstatSummary,
      currentSubstatItems,
    } = summarizeDiscSubstats(disc, axes, discsCfg);
    const discMeta = computeDiscSubstatMeta(disc, buildEval, agentCfg, discsCfg);

    let maxGainPct = 0;
    let bestPractical = null;
    const tierMinCandidates = { 3: null, 4: null, 5: null, 6: null };

    for (const mainCand of mainCandidates) {
      const mainChanged = disc.mainStat?.type !== mainCand.type;
      const capP = mainCand.type === pKey ? 0 : 6;
      const capS = mainCand.type === sKey ? 0 : 6;
      const capF = mainCand.type === fKey ? 0 : 6;

      for (let p = 0; p <= capP; p += 1) {
        for (let s = 0; s <= capS; s += 1) {
          for (let f = 0; f <= capF; f += 1) {
            const totalRolls = p + s + f;
            const usedKinds = (p > 0 ? 1 : 0) + (s > 0 ? 1 : 0) + (f > 0 ? 1 : 0);
            if (totalRolls > 0 && totalRolls > usedKinds + 5) continue;

            const maxSingleStat = Math.max(p, s, f);
            const rollsByStat = { [pKey]: p, [sKey]: s, [fKey]: f };
            const virtualDisc = makeSubstatDisc(slot, disc.setId, mainCand.type, rollsByStat, discsCfg, 'upg');
            const verified = arch.evaluateBuild([...other5, virtualDisc], evalGoal, agentCfg, discsCfg);
            const gainPct = ((verified.expectedDamage - baseDamage) / baseDamage) * 100;

            if (gainPct > maxGainPct) maxGainPct = gainPct;

            const cand = {
              slot,
              mainStat: mainCand,
              mainChanged,
              rollsByStat,
              crRolls: rollsByStat.crit_rate || 0,
              cdRolls: rollsByStat.crit_dmg || 0,
              defPctRolls: rollsByStat.def_pct || 0,
              atkPctRolls: rollsByStat.atk_pct || 0,
              hpPctRolls: rollsByStat.hp_pct || 0,
              totalRolls,
              maxSingleStat,
              gainPct,
              verified,
              virtualDisc,
            };

            if (totalRolls <= practicalRollCap && maxSingleStat <= 3) {
              if (isBetterPracticalCandidate(cand, bestPractical)) bestPractical = cand;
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

    const minUpgradeTarget = formatVerifiedSingleTarget(chosenMinCand);
    const practicalTarget = formatVerifiedSingleTarget(bestPractical);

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
      (minUpgradeTarget.rollsByStat?.[fKey] || 0) > 0 &&
      minUpgradeTarget.crRolls < currentCritRateRolls;

    let reasonText = '';
    let reasonMsg = null;
    if (isWrongMainStat && minUpgradeTarget) {
      const targetMainLabel = discsCfg?.stats?.[minUpgradeTarget.mainStat.type]?.label || minUpgradeTarget.mainStat.type;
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
        ? `目前局內暴率已溢出，改刷 ${needed} 條輸出／暴傷詞條即可明顯提分（+${minGain.toFixed(2)}%），投資報酬率極高。`
        : `${isFixedMain ? '固定主詞條' : '隨機主詞條'}部位僅需命中 ${needed} 條即可明顯提分（+${minGain.toFixed(2)}%），刷取性價比極高。`;
      reasonMsg = isOverflowHint
        ? { code: 'ENGINE_UPGRADE_MUST_FARM_OVERFLOW', params: { needed, gain: minGain.toFixed(2) } }
        : { code: 'ENGINE_UPGRADE_MUST_FARM', params: { mainKind: isFixedMain ? 'fixed' : 'random', needed, gain: minGain.toFixed(2) } };
    } else if (verdict === 'recommended') {
      reasonText = isOverflowHint
        ? `目前局內暴率已溢出，改刷輸出／暴傷僅需 ${needed} 條即可有效提分（+${minGain.toFixed(2)}%），建議列入改良目標。`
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

    const roundedMaxGain = Number(Math.max(0, maxGainPct).toFixed(2));
    slots.push({
      slot,
      discId: disc.id,
      setId: disc.setId,
      setName: disc.setName || getSet(disc.setId, discsCfg)?.name || '未知套裝',
      isFixedMain,
      practicalRollCap,
      currentLevel,
      currentMainStat: disc.mainStat ? { ...disc.mainStat } : null,
      isWrongMainStat,
      currentCoreRolls,
      currentSecondaryRolls,
      currentEffRolls: Number(discMeta.actualRolls.toFixed(2)),
      currentSubstatSummary,
      currentSubSummary: currentSubstatSummary,
      currentSubstatItems,
      minUpgradeTarget,
      practicalTarget,
      maxGainPct: roundedMaxGain,
      maxPossibleGainPct: roundedMaxGain,
      verdict,
      verdictLabel,
      reasonText,
      reasonMsg,
      roiScore,
      priorityScore: roiScore,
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
    priorities: slots,
    effectiveSummary: eff,
  };
}
