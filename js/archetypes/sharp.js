function getWeapon(weaponId, agentCfg) {
  return agentCfg.weapons.find((w) => w.id === weaponId) || agentCfg.weapons[0];
}

function getSet(setId, discsCfg) {
  return discsCfg.discSets.find((s) => s.id === setId) || null;
}

function getSubstatStep(discsCfg, statType, rank = 'S') {
  return (
    discsCfg?.substatRolls?.[rank || 'S']?.[statType] ??
    discsCfg?.substatRolls?.S?.[statType] ??
    discsCfg?.substatRolls?.[statType]?.mid ??
    null
  );
}

export function resolveAgentOptionBuffs(options, agentCfg) {
  const acc = {
    inDefFlat: 0,
    inDefPct: 0,
    inCritRate: 0,
    inDmg: 0,
    defIgnore: 0,
    inPenRatio: 0,
    resIgnore: 0,
    additionalRuiCritDmg: 0,
  };
  const optState = options?.agentOptions || {};
  for (const opt of agentCfg?.agentOptions || []) {
    const enabled = Object.prototype.hasOwnProperty.call(optState, opt.id)
      ? Boolean(optState[opt.id])
      : Boolean(opt.defaultEnabled);
    if (!enabled) continue;
    acc.inDefFlat += opt.effects?.inDefFlat || 0;
    acc.inDefPct += opt.effects?.inDefPct || 0;
    acc.inCritRate += opt.effects?.inCritRate || 0;
    acc.inDmg += opt.effects?.inDmg || 0;
    acc.defIgnore += opt.effects?.defIgnore || 0;
    acc.inPenRatio += opt.effects?.inPenRatio || 0;
    acc.resIgnore += opt.effects?.resIgnore || 0;
    acc.additionalRuiCritDmg += opt.effects?.additionalRuiCritDmg || 0;
  }
  return acc;
}

export function resolveTeamBuffs(options, agentCfg) {
  const acc = {
    inDefFlat: 0,
    inCritRate: 0,
    inDmg: 0,
    defIgnore: 0,
    inPenRatio: 0,
    resIgnore: 0,
    additionalRuiCritDmg: 0,
  };
  const teammatesState = options?.teammates || {};
  for (const tm of agentCfg?.teammates || []) {
    const st = teammatesState[tm.id];
    const enabled = st ? Boolean(st.enabled) : (tm.id === 'robin' ? Boolean(options?.hasRobin) : false);
    if (!enabled) continue;
    acc.inDefFlat += tm.effects?.inDefFlat || 0;
    acc.inCritRate += tm.effects?.inCritRate || 0;
    acc.inDmg += tm.effects?.inDmg || 0;
    acc.defIgnore += tm.effects?.defIgnore || 0;
    acc.inPenRatio += tm.effects?.inPenRatio || 0;
    acc.resIgnore += tm.effects?.resIgnore || 0;
    acc.additionalRuiCritDmg += tm.effects?.additionalRuiCritDmg || 0;

    for (const sub of tm.subOptions || []) {
      const subEnabled = st?.subOptions
        ? Boolean(st.subOptions[sub.id])
        : (tm.id === 'robin' && sub.id === 'signature'
            ? Boolean(options?.robinSig)
            : tm.id === 'robin' && sub.id === 'm1'
              ? Boolean(options?.robinM1)
              : false);
      if (!subEnabled) continue;
      acc.inDefFlat += sub.effects?.inDefFlat || 0;
      acc.inCritRate += sub.effects?.inCritRate || 0;
      acc.inDmg += sub.effects?.inDmg || 0;
      acc.defIgnore += sub.effects?.defIgnore || 0;
      acc.inPenRatio += sub.effects?.inPenRatio || 0;
      acc.resIgnore += sub.effects?.resIgnore || 0;
      acc.additionalRuiCritDmg += sub.effects?.additionalRuiCritDmg || 0;
    }
  }
  return acc;
}

export function computeTargetOutCritRate(options, agentCfg, discsCfg, explicitSet4InCr = null) {
  const { agent } = agentCfg;
  const weapon = getWeapon(options.weaponId, agentCfg);
  const set4Obj = getSet(options.set4Id, discsCfg);
  const teamBuffs = resolveTeamBuffs(options, agentCfg);
  const agentOptBuffs = resolveAgentOptionBuffs(options, agentCfg);
  let set4InCr = 0;

  if (typeof explicitSet4InCr === 'number') {
    set4InCr = explicitSet4InCr;
  } else if (set4Obj?.fourPiece) {
    if (Array.isArray(set4Obj.fourPiece.dynamicInCritRateByOutDef)) {
      const sortedTiers = [...set4Obj.fourPiece.dynamicInCritRateByOutDef].sort((a, b) => b.minOutDef - a.minOutDef);
      set4InCr = sortedTiers[0]?.inCritRate || 0;
    } else {
      set4InCr = set4Obj.fourPiece.inCritRate || 0;
    }
  }

  return (
    agent.inCritRateCap -
    (agent.coreInCritRate || 0) -
    (weapon.inCritRate || 0) -
    set4InCr -
    teamBuffs.inCritRate -
    agentOptBuffs.inCritRate
  );
}

export function extractDiscStatTotals(disc, elementKey = 'fire') {
  const totals = {
    defPct: 0,
    defFlat: 0,
    critRate: 0,
    critDmg: 0,
    elemDmg: 0,
    fireDmg: 0,
    penRatio: 0,
    flatPen: 0,
  };
  const elemType = `${elementKey}_dmg`;
  const applyStat = (stat) => {
    if (!stat || !stat.type || !Number.isFinite(stat.value)) return;
    switch (stat.type) {
      case 'def_pct': totals.defPct += stat.value / 100; break;
      case 'def_flat': totals.defFlat += stat.value; break;
      case 'crit_rate': totals.critRate += stat.value / 100; break;
      case 'crit_dmg': totals.critDmg += stat.value / 100; break;
      case 'pen_ratio': totals.penRatio += stat.value / 100; break;
      case 'pen_flat': totals.flatPen += stat.value; break;
      default:
        if (stat.type === elemType) {
          totals.elemDmg += stat.value / 100;
          totals.fireDmg = totals.elemDmg;
        }
        break;
    }
  };
  applyStat(disc.mainStat);
  if (Array.isArray(disc.substats)) {
    for (const sub of disc.substats) applyStat(sub);
  }
  return totals;
}

export function evaluateBuild(discs6, options, agentCfg, discsCfg) {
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

  const { agent } = agentCfg;
  const { enemy } = discsCfg;
  const elementKey = agent.elementKey || 'fire';
  const elemDmgProp = `${elementKey}Dmg`;
  const weapon = getWeapon(options.weaponId, agentCfg);
  const refinement = String(options.refinement || 1);
  const teamBuffs = resolveTeamBuffs(options, agentCfg);
  const agentOptBuffs = resolveAgentOptionBuffs(options, agentCfg);

  const statTotals = {
    defPct: 0,
    defFlat: 0,
    critRate: 0,
    critDmg: 0,
    elemDmg: 0,
    penRatio: 0,
    flatPen: 0,
  };

  const setCounts = new Map();
  for (const disc of discs6) {
    const t = extractDiscStatTotals(disc, elementKey);
    statTotals.defPct += t.defPct;
    statTotals.defFlat += t.defFlat;
    statTotals.critRate += t.critRate;
    statTotals.critDmg += t.critDmg;
    statTotals.elemDmg += t.elemDmg;
    statTotals.penRatio += t.penRatio;
    statTotals.flatPen += t.flatPen;
    if (disc.setId) {
      setCounts.set(disc.setId, (setCounts.get(disc.setId) || 0) + 1);
    }
  }

  const activeTwoPieces = [];
  const activeTwoPieceIds = [];
  let set2OutDefPct = 0;
  let set2OutCr = 0;
  let set2OutCd = 0;
  let set2ElemDmg = 0;
  let set2PenRatio = 0;

  for (const [setId, count] of setCounts.entries()) {
    if (count >= 2) {
      const setObj = getSet(setId, discsCfg);
      if (setObj) {
        activeTwoPieceIds.push(setId);
        const tp = setObj.twoPiece || {};
        activeTwoPieces.push({ setId, name: setObj.name, ...tp });
        set2OutDefPct += tp.outDefPct || 0;
        set2OutCr += tp.outCritRate || 0;
        set2OutCd += tp.outCritDmg || 0;
        set2ElemDmg += tp[elemDmgProp] || (elementKey === 'fire' ? (tp.outFireDmg || 0) : 0);
        set2PenRatio += tp.penRatio || 0;
      }
    }
  }

  const baseDef = agent.baseDef + weapon.baseDef;
  const outDefPct = (weapon.outDefPct || 0) + set2OutDefPct + statTotals.defPct;
  const outDef = baseDef * (1 + outDefPct) + statTotals.defFlat;
  const inDefPct = (weapon.inDefPct || 0) + agentOptBuffs.inDefPct;
  const inDef = outDef * (1 + inDefPct) + teamBuffs.inDefFlat + agentOptBuffs.inDefFlat;

  const outCritRate = agent.baseOutCritRate + (weapon.outCritRate || 0) + set2OutCr + statTotals.critRate;
  const outCritDmg = agent.baseOutCritDmg + set2OutCd + statTotals.critDmg;
  const passiveCrFromCd = outCritDmg * agent.passiveCritDmgToCritRate;
  const outEffCritRate = outCritRate + passiveCrFromCd;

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

  let activeFourPiece = null;
  let set4InCr = 0;
  let set4InDmg = 0;
  let set4DefIgnore = 0;
  let set4ThresholdNote = null;

  if (activeSet4Id) {
    const s4 = getSet(activeSet4Id, discsCfg);
    const fp = s4?.fourPiece;
    if (fp) {
      activeFourPiece = { setId: activeSet4Id, name: s4.name, ...fp };
      set4InDmg = fp.inDmg || fp.inFireDmg || 0;
      set4DefIgnore = fp.defIgnore || 0;
      if (Array.isArray(fp.dynamicInCritRateByOutDef)) {
        const sortedTiers = [...fp.dynamicInCritRateByOutDef].sort((a, b) => b.minOutDef - a.minOutDef);
        let matchedTier = false;
        for (const tier of sortedTiers) {
          if (outDef >= tier.minOutDef) {
            set4InCr = tier.inCritRate;
            set4ThresholdNote = tier.label || `初始防禦 ≥ ${tier.minOutDef}（+${Math.round(tier.inCritRate * 100)}% 局內暴率）`;
            matchedTier = true;
            break;
          }
        }
        if (!matchedTier) {
          set4ThresholdNote = '未達 1000 防禦門檻（+0% 局內暴率）';
        }
      } else {
        set4InCr = fp.inCritRate || 0;
      }
    }
  }

  const inCritRateRaw =
    outEffCritRate +
    (agent.coreInCritRate || 0) +
    (weapon.inCritRate || 0) +
    set4InCr +
    teamBuffs.inCritRate +
    agentOptBuffs.inCritRate;
  const inCritRateCapped = Math.min(agent.inCritRateCap, Math.max(0, inCritRateRaw));
  const critOverflow = Math.max(0, inCritRateRaw - agent.inCritRateCap);

  const m =
    agent.baseRuiCritDmg +
    agent.additionalRuiCritDmg +
    teamBuffs.additionalRuiCritDmg +
    agentOptBuffs.additionalRuiCritDmg;
  const critMult =
    inCritRateCapped <= 1
      ? 1 + inCritRateCapped * m
      : (1 + m) * (1 + (inCritRateCapped - 1) * m);

  let bloodmarrowDmg = 0;
  if (weapon.hasRefinement && weapon.refinements) {
    const refCfg = weapon.refinements[refinement] || weapon.refinements['1'];
    if (refCfg) {
      const pctOver100 = Math.max(0, inCritRateCapped - 1.0) * 100;
      bloodmarrowDmg = Math.min(refCfg.cap, pctOver100 * refCfg.ratePer1Pct);
    }
  }

  const weaponElemDmg = weapon.inElemDmg ?? (elementKey === 'fire' ? (weapon.inFireDmg || 0) : 0);
  const weaponElemRuiDmg = weapon.inElemRuiDmg ?? (elementKey === 'fire' ? (weapon.inFireRuiDmg || 0) : 0);

  const dmgMult =
    1 +
    statTotals.elemDmg +
    set2ElemDmg +
    weaponElemDmg +
    bloodmarrowDmg +
    set4InDmg +
    teamBuffs.inDmg +
    agentOptBuffs.inDmg;
  const ruiDmgMult = 1 + weaponElemRuiDmg;

  const defIgnore = Math.min(1, Math.max(0, (agent.coreDefIgnore || 0) + set4DefIgnore + teamBuffs.defIgnore + agentOptBuffs.defIgnore));
  const penRatio = Math.min(1, Math.max(0, set2PenRatio + statTotals.penRatio + teamBuffs.inPenRatio + agentOptBuffs.inPenRatio));
  const flatPen = statTotals.flatPen;
  const effEnemyDef = Math.max(0, enemy.enemyBaseDef * (1 - defIgnore) * (1 - penRatio) - flatPen);
  const defMult = enemy.attackerLevelFactor / (effEnemyDef + enemy.attackerLevelFactor);

  const resIgnore = (weapon.resIgnore || 0) + teamBuffs.resIgnore + agentOptBuffs.resIgnore;
  const resMultiplier = 1 + resIgnore;

  const expectedDamage = inDef * dmgMult * defMult * critMult * ruiDmgMult * resMultiplier;
  const targetOutCritRate = computeTargetOutCritRate(options, agentCfg, discsCfg, set4InCr);
  const critRateGapToCap = inCritRateRaw - agent.inCritRateCap;
  const secondarySet2Id = activeTwoPieceIds.find((sid) => sid !== activeSet4Id) || null;

  return {
    archetype: 'sharp',
    expectedDamage,
    weaponId: weapon.id,
    refinement: Number(refinement),
    activeSet4Id,
    secondarySet2Id,
    activeTwoPieceIds,
    baseDef,
    outDef,
    inDef,
    outDefPct,
    outCritRate,
    outCritDmg,
    outEffCritRate,
    passiveCrFromCd,
    set4InCr,
    set4ThresholdNote,
    inCritRateRaw,
    inCritRateCapped,
    rawInCritRate: inCritRateRaw,
    effectiveInCritRate: inCritRateCapped,
    critOverflow,
    critRateGapToCap,
    targetOutCritRate,
    isFullCrit: inCritRateRaw >= agent.inCritRateCap - 1e-9,
    normalCritChance: Math.min(inCritRateCapped, 1.0),
    ruiCritChance: Math.max(0, inCritRateCapped - 1.0),
    ruiCritDmg: m,
    elemDmg: statTotals.elemDmg + set2ElemDmg,
    bloodmarrowDmg,
    weaponRefinementDmg: bloodmarrowDmg,
    critMultiplier: critMult,
    dmgMultiplier: dmgMult,
    defMultiplier: defMult,
    penRatio,
    flatPen,
    defIgnore,
    resIgnore,
    resMultiplier,
    effEnemyDef,
    multipliers: {
      outDef,
      inDef,
      dmgMult,
      defMult,
      critMult,
      ruiDmgMult,
      resMult: resMultiplier,
    },
    teamBuffs,
    agentOptBuffs,
    activeTwoPieces,
    activeFourPiece,
    setCounts: Object.fromEntries(setCounts),
    discs: [...discs6].sort((a, b) => a.slot - b.slot),
  };
}

export function compareBuilds(a, b, relTol = 1e-6) {
  void relTol;
  if (!a && !b) return 0;
  if (!a) return 1;
  if (!b) return -1;
  // Quantize expectedDamage into fixed buckets to preserve strict weak ordering.
  const dmgBucket = (v) => Math.round((Number.isFinite(v) ? v : 0) * 1e3);
  const bucketDiff = dmgBucket(b.expectedDamage) - dmgBucket(a.expectedDamage);
  if (bucketDiff !== 0) {
    return bucketDiff;
  }
  if (Math.abs(a.outDef - b.outDef) > 1e-6) {
    return b.outDef - a.outDef;
  }
  if (Math.abs(a.flatPen - b.flatPen) > 1e-6) {
    return b.flatPen - a.flatPen;
  }
  if (Math.abs(a.critOverflow - b.critOverflow) > 1e-6) {
    return a.critOverflow - b.critOverflow;
  }
  return b.expectedDamage - a.expectedDamage;
}

const FORMULA_WEIGHTS = Object.freeze({
  crit_rate: 1.0,
  crit_dmg: 0.7,
  def_pct: 0.7,
  def_flat_factor: 0.7,
});

export function computeEffectiveSubstats(buildEval, agentCfg, discsCfg) {
  const { baseDef, critOverflow = 0 } = buildEval;
  const defFlatRoll = getSubstatStep(discsCfg, 'def_flat', 'S') || 15;
  const defPctRoll = getSubstatStep(discsCfg, 'def_pct', 'S') || 4.8;
  const defFlatRatio = baseDef > 0 ? defFlatRoll / (baseDef * (defPctRoll / 100)) : 0;

  const crWeight = FORMULA_WEIGHTS.crit_rate;
  const cdWeight = FORMULA_WEIGHTS.crit_dmg;
  const defPctWeight = FORMULA_WEIGHTS.def_pct;
  const defFlatWeight = Number((FORMULA_WEIGHTS.def_flat_factor * defFlatRatio).toFixed(4));

  const totals = { crit_rate: 0, crit_dmg: 0, def_pct: 0, def_flat: 0, pen_flat: 0 };
  const perDisc = [];

  let rawCrRolls = 0;
  let rawCdRolls = 0;
  let rawDefPctRolls = 0;
  let rawDefFlatRolls = 0;
  let penFlatTotal = 0;

  for (const disc of buildEval.discs || []) {
    const subs = disc.substats || [];
    const counts = { crit_rate: 0, crit_dmg: 0, def_pct: 0, def_flat: 0, pen_flat: 0 };
    let upgradeCount = 0;
    const rank = disc.rank || disc.rarity || 'S';

    for (const sub of subs) {
      if (!sub?.type || !Number.isFinite(sub.value)) continue;
      const sStep = getSubstatStep(discsCfg, sub.type, 'S');
      const rankStep = getSubstatStep(discsCfg, sub.type, rank) || sStep;
      if (sStep && sStep > 0) {
        const sEquivRolls = sub.value / sStep;
        switch (sub.type) {
          case 'crit_rate': rawCrRolls += sEquivRolls; break;
          case 'crit_dmg': rawCdRolls += sEquivRolls; break;
          case 'def_pct': rawDefPctRolls += sEquivRolls; break;
          case 'def_flat': rawDefFlatRolls += sEquivRolls; break;
          case 'pen_flat': penFlatTotal += sub.value; break;
          default: break;
        }
      }
      if (!rankStep || rankStep <= 0) continue;
      const jumps = Math.max(1, Math.round((sub.value || 0) / rankStep));
      if (Object.prototype.hasOwnProperty.call(counts, sub.type)) {
        counts[sub.type] += jumps;
        totals[sub.type] += jumps;
      }
      upgradeCount += Math.max(0, jumps - 1);
    }

    const rawScore =
      counts.crit_rate * crWeight +
      counts.crit_dmg * cdWeight +
      counts.def_pct * defPctWeight +
      counts.def_flat * defFlatWeight;
    perDisc.push({
      slot: disc.slot,
      discId: disc.id,
      counts,
      upgradeCount,
      rawScore: Number(rawScore.toFixed(2)),
      penFlatCount: counts.pen_flat,
    });
  }

  const penStep = getSubstatStep(discsCfg, 'pen_flat', 'S');
  const penRolls = Number.isFinite(penStep) && penStep > 0 ? penFlatTotal / penStep : 0;

  const crMid = getSubstatStep(discsCfg, 'crit_rate', 'S') || 2.4;
  const cdMid = getSubstatStep(discsCfg, 'crit_dmg', 'S') || 4.8;
  const passiveRate = agentCfg?.agent?.passiveCritDmgToCritRate ?? 0.35;

  const overflowCR = Math.max(0, critOverflow);
  const crStepDec = crMid / 100;
  const cdStepCr = (cdMid / 100) * passiveRate;
  const cdCrContrib = rawCdRolls * cdStepCr;
  const wastedCdCr = Math.min(overflowCR, cdCrContrib);
  const wastedCdRollsFloat = cdStepCr > 0 ? wastedCdCr / cdStepCr : 0;
  const effCdRolls = Math.max(0, rawCdRolls - wastedCdRollsFloat);

  const remOverflowCR = Math.max(0, overflowCR - wastedCdCr);
  const crCrContrib = rawCrRolls * crStepDec;
  const wastedCrCr = Math.min(remOverflowCR, crCrContrib);
  const wastedCrRollsFloat = crStepDec > 0 ? wastedCrCr / crStepDec : 0;
  const effCrRolls = Math.max(0, rawCrRolls - wastedCrRollsFloat);

  const rawActualRolls = rawCrRolls + rawCdRolls + rawDefPctRolls + rawDefFlatRolls * defFlatRatio;
  const actualEffectiveRolls = effCrRolls + effCdRolls + rawDefPctRolls + rawDefFlatRolls * defFlatRatio;
  const formulaEquivalentRolls =
    effCrRolls * FORMULA_WEIGHTS.crit_rate +
    effCdRolls * FORMULA_WEIGHTS.crit_dmg +
    rawDefPctRolls * FORMULA_WEIGHTS.def_pct +
    rawDefFlatRolls * defFlatRatio * FORMULA_WEIGHTS.def_flat_factor;

  const wastedCdInt = Math.min(totals.crit_dmg, Math.round(wastedCdRollsFloat));
  const wastedCrInt = Math.min(totals.crit_rate, Math.round(wastedCrRollsFloat));
  const effCr = Math.max(0, totals.crit_rate - wastedCrInt);
  const effCd = Math.max(0, totals.crit_dmg - wastedCdInt);
  const rawTotalScore =
    totals.crit_rate * crWeight +
    totals.crit_dmg * cdWeight +
    totals.def_pct * defPctWeight +
    totals.def_flat * defFlatWeight;
  const effectiveTotalScore =
    effCr * crWeight +
    effCd * cdWeight +
    totals.def_pct * defPctWeight +
    totals.def_flat * defFlatWeight;

  return {
    rawTotals: totals,
    effectiveTotals: { ...totals, crit_rate: effCr, crit_dmg: effCd },
    wastedCrRolls: wastedCrRollsFloat,
    wastedCdRolls: wastedCdRollsFloat,
    rawTotalScore: Number(rawTotalScore.toFixed(2)),
    effectiveTotalScore: Number(effectiveTotalScore.toFixed(2)),
    perDisc,
    defFlatRatio,
    overflowCR,
    rawCrRolls,
    rawCdRolls,
    rawDefPctRolls,
    rawDefFlatRolls,
    effCrRolls,
    effCdRolls,
    rawActualRolls,
    actualEffectiveRolls,
    formulaEquivalentRolls,
    penBonus: { rolls: penRolls, flatPen: penFlatTotal },
    statChips: [
      { statType: 'crit_rate', rawRolls: rawCrRolls, effRolls: effCrRolls },
      { statType: 'crit_dmg', rawRolls: rawCdRolls, effRolls: effCdRolls },
      { statType: 'def_pct', rawRolls: rawDefPctRolls, effRolls: rawDefPctRolls },
      { statType: 'def_flat', rawRolls: rawDefFlatRolls, effRolls: rawDefFlatRolls * defFlatRatio },
    ],
  };
}

export function getSwapSearchAxes(agentCfg) {
  const elementKey = agentCfg?.agent?.elementKey || 'fire';
  return {
    mainStatCandidates: agentCfg?.recommendedMainStats || {
      4: ['crit_rate', 'def_pct'],
      5: [`${elementKey}_dmg`, 'def_pct', 'pen_ratio'],
      6: ['def_pct'],
    },
    slot4ComparisonTypes: ['crit_rate', 'def_pct'],
    primarySubstat: 'crit_rate',
    secondarySubstat: 'crit_dmg',
    fallbackSubstat: 'def_pct',
    substatCandidates: ['crit_rate', 'crit_dmg', 'def_pct'],
    coreSubstatTypes: ['crit_rate', 'crit_dmg', 'def_pct'],
    secondarySubstatTypes: ['def_flat', 'pen_flat'],
    scoreSubstats(substats) {
      return substats.crit_rate * 1.0 + substats.crit_dmg * 1.0 + substats.def_pct * 0.85;
    },
  };
}

export function getDisplayMetrics(buildEval) {
  return {
    cards: [
      { key: 'outDef', value: Math.round(buildEval.outDef), unit: '' },
      { key: 'outCritRate', value: (buildEval.outCritRate * 100).toFixed(1), unit: '%' },
      { key: 'outCritDmg', value: (buildEval.outCritDmg * 100).toFixed(1), unit: '%' },
      { key: 'effectiveInCritRate', value: (buildEval.effectiveInCritRate * 100).toFixed(1), unit: '%' },
    ],
    multipliers: [
      { key: 'inDef', value: Math.round(buildEval.inDef).toLocaleString('en-US') },
      { key: 'critMultiplier', value: `×${buildEval.critMultiplier.toFixed(3)}` },
      { key: 'dmgMultiplier', value: `×${buildEval.dmgMultiplier.toFixed(3)}` },
      { key: 'defMultiplier', value: `×${buildEval.defMultiplier.toFixed(4)}` },
    ],
  };
}
