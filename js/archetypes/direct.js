function getWeapon(weaponId, agentCfg) {
  return agentCfg.weapons.find((w) => w.id === weaponId) || agentCfg.weapons[0];
}

function getWeaponRefinementEffects(weapon, refinement) {
  if (weapon?.hasRefinement && weapon.refinements) {
    return weapon.refinements[String(refinement || 1)] || weapon.refinements['1'] || {};
  }
  return {};
}

export function resolveAgentOptionBuffs(options, agentCfg) {
  const acc = {
    inAtkPct: 0,
    inAtkFlat: 0,
    inCritRate: 0,
    inCritDmg: 0,
    inDmg: 0,
    defIgnore: 0,
    inPenRatio: 0,
    resIgnore: 0,
  };
  const optState = options?.agentOptions || {};
  for (const opt of agentCfg?.agentOptions || []) {
    const enabled = Object.prototype.hasOwnProperty.call(optState, opt.id)
      ? Boolean(optState[opt.id])
      : Boolean(opt.defaultEnabled);
    if (!enabled) continue;
    acc.inAtkPct += opt.effects?.inAtkPct || 0;
    acc.inAtkFlat += opt.effects?.inAtkFlat || 0;
    acc.inCritRate += opt.effects?.inCritRate || 0;
    acc.inCritDmg += opt.effects?.inCritDmg || 0;
    acc.inDmg += opt.effects?.inDmg || 0;
    acc.defIgnore += opt.effects?.defIgnore || 0;
    acc.inPenRatio += opt.effects?.inPenRatio || 0;
    acc.resIgnore += opt.effects?.resIgnore || 0;
  }
  return acc;
}

function getOptionEffects(options, agentCfg) {
  const set4 = agentCfg.fourPieceOptions?.find((o) => o.setId === options.set4Id);
  const set2 = agentCfg.twoPieceOptions?.find((o) => o.setId === options.set2Id);
  return {
    set4Effects: set4?.effects || {},
    set2Effects: set2?.effects || {},
  };
}

function getSubstatStep(discsCfg, statType, rank = 'S') {
  return (
    discsCfg?.substatRolls?.[rank || 'S']?.[statType] ??
    discsCfg?.substatRolls?.S?.[statType] ??
    discsCfg?.substatRolls?.[statType]?.mid ??
    null
  );
}

export function resolveTeamBuffs(options, agentCfg) {
  const acc = {
    inAtkPct: 0,
    inAtkFlat: 0,
    inCritRate: 0,
    inCritDmg: 0,
    inDmg: 0,
    defIgnore: 0,
    inPenRatio: 0,
    resIgnore: 0,
  };
  const teammatesState = options?.teammates || {};
  for (const tm of agentCfg?.teammates || []) {
    const st = teammatesState[tm.id];
    if (!st || !st.enabled) continue;
    acc.inAtkPct += tm.effects?.inAtkPct || 0;
    acc.inAtkFlat += tm.effects?.inAtkFlat || 0;
    acc.inCritRate += tm.effects?.inCritRate || 0;
    acc.inCritDmg += tm.effects?.inCritDmg || 0;
    acc.inDmg += tm.effects?.inDmg || 0;
    acc.defIgnore += tm.effects?.defIgnore || 0;
    acc.inPenRatio += tm.effects?.inPenRatio || 0;
    acc.resIgnore += tm.effects?.resIgnore || 0;

    for (const sub of tm.subOptions || []) {
      if (!st.subOptions?.[sub.id]) continue;
      acc.inAtkPct += sub.effects?.inAtkPct || 0;
      acc.inAtkFlat += sub.effects?.inAtkFlat || 0;
      acc.inCritRate += sub.effects?.inCritRate || 0;
      acc.inCritDmg += sub.effects?.inCritDmg || 0;
      acc.inDmg += sub.effects?.inDmg || 0;
      acc.defIgnore += sub.effects?.defIgnore || 0;
      acc.inPenRatio += sub.effects?.inPenRatio || 0;
      acc.resIgnore += sub.effects?.resIgnore || 0;
    }
  }
  return acc;
}

export function computeTargetOutCritRate(options, agentCfg, discsCfg, explicitSet4InCr = null) {
  const { agent } = agentCfg;
  const weapon = getWeapon(options.weaponId, agentCfg);
  const refEff = getWeaponRefinementEffects(weapon, options.refinement);
  const { set4Effects } = getOptionEffects(options, agentCfg);
  const teamBuffs = resolveTeamBuffs(options, agentCfg);
  const agentOptBuffs = resolveAgentOptionBuffs(options, agentCfg);
  const set4InCr = typeof explicitSet4InCr === 'number' ? explicitSet4InCr : (set4Effects.inCritRate || 0);
  const cap = agent.inCritRateCap ?? 1.0;
  return (
    cap -
    (agent.coreInCritRate || 0) -
    (weapon.inCritRate || 0) -
    (refEff.inCritRate || 0) -
    agentOptBuffs.inCritRate -
    set4InCr -
    teamBuffs.inCritRate
  );
}

function extractDiscStatTotals(disc, elementKey) {
  const totals = {
    atkPct: 0,
    atkFlat: 0,
    critRate: 0,
    critDmg: 0,
    elemDmg: 0,
    penRatio: 0,
    penFlat: 0,
  };
  const elemType = `${elementKey}_dmg`;
  const applyStat = (stat) => {
    if (!stat || !stat.type || !Number.isFinite(stat.value)) return;
    switch (stat.type) {
      case 'atk_pct': totals.atkPct += stat.value / 100; break;
      case 'atk_flat': totals.atkFlat += stat.value; break;
      case 'crit_rate': totals.critRate += stat.value / 100; break;
      case 'crit_dmg': totals.critDmg += stat.value / 100; break;
      case 'pen_ratio': totals.penRatio += stat.value / 100; break;
      case 'pen_flat': totals.penFlat += stat.value; break;
      default:
        if (stat.type === elemType) {
          totals.elemDmg += stat.value / 100;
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
  const weapon = getWeapon(options.weaponId, agentCfg);
  const refEff = getWeaponRefinementEffects(weapon, options.refinement);
  const teamBuffs = resolveTeamBuffs(options, agentCfg);
  const agentOptBuffs = resolveAgentOptionBuffs(options, agentCfg);

  const statTotals = {
    atkPct: 0,
    atkFlat: 0,
    critRate: 0,
    critDmg: 0,
    elemDmg: 0,
    penRatio: 0,
    penFlat: 0,
  };
  const setCounts = new Map();
  for (const disc of discs6) {
    const t = extractDiscStatTotals(disc, agent.elementKey || 'phys');
    statTotals.atkPct += t.atkPct;
    statTotals.atkFlat += t.atkFlat;
    statTotals.critRate += t.critRate;
    statTotals.critDmg += t.critDmg;
    statTotals.elemDmg += t.elemDmg;
    statTotals.penRatio += t.penRatio;
    statTotals.penFlat += t.penFlat;
    if (disc.setId) {
      setCounts.set(disc.setId, (setCounts.get(disc.setId) || 0) + 1);
    }
  }

  let twoOutAtkPct = 0;
  let twoOutCr = 0;
  let twoOutCd = 0;
  let twoOutElemDmg = 0;
  let twoPenRatio = 0;
  let set4InCr = 0;
  let set4InCd = 0;
  let set4InAtkPct = 0;
  let set4InDmg = 0;
  let set4DefIgnore = 0;
  let set4ResIgnore = 0;
  let activeFourPiece = null;
  let activeSet4Id = null;
  const activeTwoPieces = [];
  const activeTwoPieceIds = [];

  for (const [setId, count] of setCounts.entries()) {
    if (count >= 4 && (!activeSet4Id || options.set4Id === setId)) {
      activeSet4Id = setId;
    }
  }

  for (const [setId, count] of setCounts.entries()) {
    const twoOpt = agentCfg.twoPieceOptions?.find((o) => o.setId === setId);
    if (count >= 2) {
      activeTwoPieceIds.push(setId);
      if (twoOpt && setId !== activeSet4Id) {
        const eff = twoOpt.effects || {};
        twoOutAtkPct += eff.outAtkPct || 0;
        twoOutCr += eff.outCritRate || 0;
        twoOutCd += eff.outCritDmg || 0;
        twoOutElemDmg += eff.outElemDmg || 0;
        twoPenRatio += eff.penRatio || 0;
        activeTwoPieces.push({ setId, name: twoOpt.name, ...eff });
      }
    }
  }

  if (activeSet4Id) {
    const fourOpt = agentCfg.fourPieceOptions?.find((o) => o.setId === activeSet4Id);
    if (fourOpt) {
      const eff = fourOpt.effects || {};
      set4InCr = eff.inCritRate || 0;
      set4InCd = eff.inCritDmg || 0;
      set4InAtkPct = eff.inAtkPct || 0;
      set4InDmg = eff.inDmg || 0;
      set4DefIgnore = eff.defIgnore || 0;
      set4ResIgnore = eff.resIgnore || 0;
      twoOutAtkPct += eff.outAtkPct || 0;
      twoOutCr += eff.outCritRate || 0;
      twoOutCd += eff.outCritDmg || 0;
      twoOutElemDmg += eff.outElemDmg || 0;
      twoPenRatio += eff.penRatio || 0;
      activeFourPiece = { setId: activeSet4Id, name: fourOpt.name, ...eff };
    }
  }

  const outCritRate = agent.baseOutCritRate + (weapon.outCritRate || 0) + twoOutCr + statTotals.critRate;
  const outCritDmg = agent.baseOutCritDmg + (weapon.outCritDmg || 0) + twoOutCd + statTotals.critDmg;

  const cap = agent.inCritRateCap ?? 1.0;
  const rawInCritRate =
    outCritRate +
    (agent.coreInCritRate || 0) +
    (weapon.inCritRate || 0) +
    (refEff.inCritRate || 0) +
    set4InCr +
    teamBuffs.inCritRate +
    agentOptBuffs.inCritRate;
  const effectiveInCritRate = Math.min(cap, Math.max(0, rawInCritRate));
  const critOverflow = Math.max(0, rawInCritRate - cap);

  let critToAtkBonus = 0;
  if (agent.critRateToInAtkFlat) {
    const perPct = agent.critRateToInAtkFlat.perPct || 0;
    const maxCritRate = agent.critRateToInAtkFlat.maxCritRate ?? 1.0;
    const cappedCrForAtk = Math.min(Math.max(0, rawInCritRate), maxCritRate);
    critToAtkBonus = cappedCrForAtk * 100 * perPct;
  }

  const baseAtk = agent.baseAtk + (weapon.baseAtk || 0);
  const outAtkPct = (weapon.outAtkPct || 0) + twoOutAtkPct + statTotals.atkPct;
  const outAtk = baseAtk * (1 + outAtkPct) + statTotals.atkFlat;
  const inAtkPct =
    (weapon.inAtkPct || 0) +
    (refEff.inAtkPct || 0) +
    set4InAtkPct +
    teamBuffs.inAtkPct +
    agentOptBuffs.inAtkPct;
  const inAtk =
    outAtk * (1 + inAtkPct) +
    (agent.coreInAtkFlat || 0) +
    teamBuffs.inAtkFlat +
    agentOptBuffs.inAtkFlat +
    critToAtkBonus;

  const totalCritDmg =
    outCritDmg +
    (agent.coreInCritDmg || 0) +
    (weapon.inCritDmg || 0) +
    (refEff.inCritDmg || 0) +
    set4InCd +
    teamBuffs.inCritDmg +
    agentOptBuffs.inCritDmg;
  const critMultiplier = 1 + effectiveInCritRate * totalCritDmg;

  const targetOutCritRate = computeTargetOutCritRate(options, agentCfg, discsCfg, set4InCr);
  const critRateGapToCap = rawInCritRate - cap;

  const penRatio = Math.min(1, Math.max(0, twoPenRatio + statTotals.penRatio + teamBuffs.inPenRatio + agentOptBuffs.inPenRatio));
  const flatPen = statTotals.penFlat;
  const totalDefIgnore = Math.min(
    1,
    Math.max(
      0,
      (agent.coreDefIgnore || 0) +
        (weapon.defIgnore || 0) +
        (refEff.defIgnore || 0) +
        set4DefIgnore +
        teamBuffs.defIgnore +
        agentOptBuffs.defIgnore
    )
  );
  const effectiveEnemyDef = Math.max(0, enemy.enemyBaseDef * (1 - totalDefIgnore) * (1 - penRatio) - flatPen);
  const defMultiplier = enemy.attackerLevelFactor / (enemy.attackerLevelFactor + effectiveEnemyDef);

  const dmgPct =
    (agent.coreInDmg || 0) +
    (weapon.inDmg || 0) +
    (weapon.inElemDmg || 0) +
    (refEff.inDmg || 0) +
    twoOutElemDmg +
    statTotals.elemDmg +
    set4InDmg +
    teamBuffs.inDmg +
    agentOptBuffs.inDmg;
  const dmgMultiplier = 1 + dmgPct;

  const resIgnore =
    (weapon.resIgnore || 0) +
    (refEff.resIgnore || 0) +
    set4ResIgnore +
    teamBuffs.resIgnore +
    agentOptBuffs.resIgnore;
  const resMultiplier = 1 + resIgnore;

  const expectedDamage = inAtk * critMultiplier * dmgMultiplier * defMultiplier * resMultiplier;
  const secondarySet2Id = activeTwoPieceIds.find((sid) => sid !== activeSet4Id) || null;

  return {
    archetype: 'direct',
    expectedDamage,
    weaponId: weapon.id,
    refinement: Number(options.refinement || 1),
    activeSet4Id,
    secondarySet2Id,
    activeTwoPieceIds,
    baseAtk,
    outAtk,
    inAtk,
    critToAtkBonus,
    outCritRate,
    outCritDmg,
    totalCritDmg,
    rawInCritRate,
    effectiveInCritRate,
    inCritRateRaw: rawInCritRate,
    inCritRateCapped: effectiveInCritRate,
    isFullCrit: rawInCritRate >= cap - 1e-9,
    critOverflow,
    critRateGapToCap,
    targetOutCritRate,
    critMultiplier,
    dmgPct,
    dmgMultiplier,
    penRatio,
    flatPen,
    totalDefIgnore,
    defMultiplier,
    resIgnore,
    resMultiplier,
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
  if (Math.abs(a.inAtk - b.inAtk) > 1e-6) {
    return b.inAtk - a.inAtk;
  }
  if (Math.abs(a.totalCritDmg - b.totalCritDmg) > 1e-6) {
    return b.totalCritDmg - a.totalCritDmg;
  }
  if (Math.abs(a.critOverflow - b.critOverflow) > 1e-6) {
    return a.critOverflow - b.critOverflow;
  }
  return b.expectedDamage - a.expectedDamage;
}

export function computeEffectiveSubstats(buildEval, agentCfg, discsCfg) {
  const { critOverflow = 0 } = buildEval;
  const totals = { crit_rate: 0, crit_dmg: 0, atk_pct: 0, atk_flat: 0, pen_flat: 0 };
  const perDisc = [];
  let rawCrRolls = 0;
  let rawCdRolls = 0;
  let rawAtkPctRolls = 0;
  let rawAtkFlatRolls = 0;
  let penFlatTotal = 0;

  for (const disc of buildEval.discs || []) {
    const counts = { crit_rate: 0, crit_dmg: 0, atk_pct: 0, atk_flat: 0, pen_flat: 0 };
    let upgradeCount = 0;
    const rank = disc.rank || disc.rarity || 'S';

    for (const sub of disc.substats || []) {
      if (!sub?.type || !Number.isFinite(sub.value)) continue;
      const sStep = getSubstatStep(discsCfg, sub.type, 'S');
      const rankStep = getSubstatStep(discsCfg, sub.type, rank) || sStep;
      if (sStep && sStep > 0) {
        const sEquivRolls = sub.value / sStep;
        switch (sub.type) {
          case 'crit_rate': rawCrRolls += sEquivRolls; break;
          case 'crit_dmg': rawCdRolls += sEquivRolls; break;
          case 'atk_pct': rawAtkPctRolls += sEquivRolls; break;
          case 'atk_flat': rawAtkFlatRolls += sEquivRolls; break;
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

    const rawScore = counts.crit_rate + counts.crit_dmg + counts.atk_pct * 0.75 + counts.pen_flat * 0.25 + counts.atk_flat * 0.2;
    perDisc.push({
      slot: disc.slot,
      discId: disc.id,
      counts,
      upgradeCount,
      rawScore: Number(rawScore.toFixed(2)),
    });
  }

  const crMid = getSubstatStep(discsCfg, 'crit_rate', 'S') || 2.4;
  const penStep = getSubstatStep(discsCfg, 'pen_flat', 'S') || 9;
  const penRolls = penStep > 0 ? penFlatTotal / penStep : 0;

  const crStepDec = crMid / 100;
  const wastedCrRollsFloat = Math.min(rawCrRolls, crStepDec > 0 ? Math.max(0, critOverflow) / crStepDec : 0);
  const effCrRolls = Math.max(0, rawCrRolls - wastedCrRollsFloat);
  const effCdRolls = rawCdRolls;

  const wastedCrInt = Math.min(totals.crit_rate, Math.round(wastedCrRollsFloat));
  const effCr = Math.max(0, totals.crit_rate - wastedCrInt);
  const rawTotalScore = totals.crit_rate + totals.crit_dmg + totals.atk_pct * 0.75 + totals.pen_flat * 0.25 + totals.atk_flat * 0.2;
  const effectiveTotalScore = effCr + totals.crit_dmg + totals.atk_pct * 0.75 + totals.pen_flat * 0.25 + totals.atk_flat * 0.2;

  const rawActualRolls = rawCrRolls + rawCdRolls + rawAtkPctRolls + rawAtkFlatRolls * 0.2;
  const actualEffectiveRolls = effCrRolls + effCdRolls + rawAtkPctRolls + rawAtkFlatRolls * 0.2;
  const formulaEquivalentRolls =
    effCrRolls * 1.0 +
    effCdRolls * 1.0 +
    rawAtkPctRolls * 0.75 +
    rawAtkFlatRolls * 0.2 +
    penRolls * 0.25;

  return {
    rawTotals: totals,
    effectiveTotals: { ...totals, crit_rate: effCr },
    wastedCrRolls: wastedCrRollsFloat,
    wastedCdRolls: 0,
    rawTotalScore: Number(rawTotalScore.toFixed(2)),
    effectiveTotalScore: Number(effectiveTotalScore.toFixed(2)),
    perDisc,
    defFlatRatio: 0,
    overflowCR: Math.max(0, critOverflow),
    rawCrRolls,
    rawCdRolls,
    rawDefPctRolls: 0,
    rawDefFlatRolls: 0,
    effCrRolls,
    effCdRolls,
    rawActualRolls,
    actualEffectiveRolls,
    formulaEquivalentRolls,
    penBonus: { rolls: penRolls, flatPen: penFlatTotal },
    statChips: [
      { statType: 'crit_rate', rawRolls: rawCrRolls, effRolls: effCrRolls },
      { statType: 'crit_dmg', rawRolls: rawCdRolls, effRolls: effCdRolls },
      { statType: 'atk_pct', rawRolls: rawAtkPctRolls, effRolls: rawAtkPctRolls },
      { statType: 'atk_flat', rawRolls: rawAtkFlatRolls, effRolls: rawAtkFlatRolls },
    ],
  };
}

export function getSwapSearchAxes(agentCfg) {
  return {
    mainStatCandidates: agentCfg.recommendedMainStats || {
      4: ['crit_dmg', 'atk_pct', 'crit_rate'],
      5: ['pen_ratio', 'phys_dmg', 'atk_pct'],
      6: ['atk_pct'],
    },
    slot4ComparisonTypes: ['crit_dmg', 'crit_rate'],
    primarySubstat: 'crit_rate',
    secondarySubstat: 'crit_dmg',
    fallbackSubstat: 'atk_pct',
    substatCandidates: ['crit_rate', 'crit_dmg', 'atk_pct'],
    coreSubstatTypes: ['crit_rate', 'crit_dmg', 'atk_pct'],
    secondarySubstatTypes: ['atk_flat', 'pen_flat'],
    scoreSubstats(substats) {
      return substats.crit_rate * 1.0 + substats.crit_dmg * 1.0 + substats.atk_pct * 0.75;
    },
  };
}

export function getDisplayMetrics(buildEval) {
  return {
    cards: [
      { key: 'outAtk', value: Math.round(buildEval.outAtk), unit: '' },
      { key: 'outCritRate', value: (buildEval.outCritRate * 100).toFixed(1), unit: '%' },
      { key: 'outCritDmg', value: (buildEval.outCritDmg * 100).toFixed(1), unit: '%' },
      { key: 'effectiveInCritRate', value: (buildEval.effectiveInCritRate * 100).toFixed(1), unit: '%' },
    ],
    multipliers: [
      { key: 'inAtk', value: Math.round(buildEval.inAtk).toLocaleString('en-US') },
      { key: 'critMultiplier', value: `×${buildEval.critMultiplier.toFixed(3)}` },
      { key: 'dmgMultiplier', value: `×${buildEval.dmgMultiplier.toFixed(3)}` },
      { key: 'defMultiplier', value: `×${buildEval.defMultiplier.toFixed(4)}` },
    ],
  };
}
