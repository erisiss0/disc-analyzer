/**
 * 挽晝驅動盤分析器 — 驅動盤正規化、指紋去重與規則校驗層。
 * 純 ES Module，同時相容瀏覽器與 Node.js (`node --test`)。
 */

const STAT_ALIAS_MAP = {
  hp_flat: 'hp_flat',
  hp_pct: 'hp_pct',
  atk_flat: 'atk_flat',
  atk_pct: 'atk_pct',
  def_flat: 'def_flat',
  def_pct: 'def_pct',
  crit_rate: 'crit_rate',
  crit_dmg: 'crit_dmg',
  pen_flat: 'pen_flat',
  anomaly_prof: 'anomaly_prof',
  pen_ratio: 'pen_ratio',
  fire_dmg: 'fire_dmg',
  phys_dmg: 'phys_dmg',
  ether_dmg: 'ether_dmg',
  elec_dmg: 'elec_dmg',
  ice_dmg: 'ice_dmg',
  wind_dmg: 'wind_dmg',
  other_elem_dmg: 'other_elem_dmg',
  anomaly_mastery: 'anomaly_mastery',
  impact: 'impact',
  energy_regen: 'energy_regen',

  // 繁體／簡體／常見別名
  '小生': 'hp_flat',
  '固定生命值': 'hp_flat',
  '大生': 'hp_pct',
  '生命值%': 'hp_pct',
  '生命百分比': 'hp_pct',
  '小攻': 'atk_flat',
  '固定攻擊力': 'atk_flat',
  '固定攻击力': 'atk_flat',
  '大攻': 'atk_pct',
  '攻擊力%': 'atk_pct',
  '攻击力%': 'atk_pct',
  '攻擊百分比': 'atk_pct',
  '小防': 'def_flat',
  '固定防禦力': 'def_flat',
  '固定防御力': 'def_flat',
  '大防': 'def_pct',
  '防禦力%': 'def_pct',
  '防御力%': 'def_pct',
  '防禦百分比': 'def_pct',
  '暴擊率': 'crit_rate',
  '暴击率': 'crit_rate',
  '暴率': 'crit_rate',
  '暴擊傷害': 'crit_dmg',
  '暴击伤害': 'crit_dmg',
  '暴傷': 'crit_dmg',
  '穿透值': 'pen_flat',
  '異常精通': 'anomaly_prof',
  '异常精通': 'anomaly_prof',
  '精通': 'anomaly_prof',
  '穿透率': 'pen_ratio',
  '火屬性傷害加成': 'fire_dmg',
  '火屬性傷害': 'fire_dmg',
  '火属性伤害加成': 'fire_dmg',
  '火傷': 'fire_dmg',
  '火傷加成': 'fire_dmg',
  '其他屬性傷害加成': 'other_elem_dmg',
  '物理傷害加成': 'phys_dmg',
  '物理傷害': 'phys_dmg',
  '物理属性伤害加成': 'phys_dmg',
  '物傷': 'phys_dmg',
  '物伤': 'phys_dmg',
  '冰屬性傷害加成': 'ice_dmg',
  '冰屬性傷害': 'ice_dmg',
  '冰属性伤害加成': 'ice_dmg',
  '冰傷': 'ice_dmg',
  '冰伤': 'ice_dmg',
  '冰傷加成': 'ice_dmg',
  '電屬性傷害加成': 'elec_dmg',
  '電屬性傷害': 'elec_dmg',
  '电属性伤害加成': 'elec_dmg',
  '電傷': 'elec_dmg',
  '电伤': 'elec_dmg',
  '電傷加成': 'elec_dmg',
  '以太傷害加成': 'ether_dmg',
  '以太傷害': 'ether_dmg',
  '以太属性伤害加成': 'ether_dmg',
  '以太傷': 'ether_dmg',
  '以太伤': 'ether_dmg',
  '風屬性傷害加成': 'wind_dmg',
  '風屬性傷害': 'wind_dmg',
  '风属性伤害加成': 'wind_dmg',
  '風傷': 'wind_dmg',
  '风伤': 'wind_dmg',
  '風傷加成': 'wind_dmg',
  '流明傷害加成': 'other_elem_dmg',
  '異常掌控': 'anomaly_mastery',
  '异常掌控': 'anomaly_mastery',
  '掌控': 'anomaly_mastery',
  '衝擊力': 'impact',
  '冲击力': 'impact',
  '衝擊': 'impact',
  '能量自動回復': 'energy_regen',
  '能量自动回复': 'energy_regen',
  '回能': 'energy_regen',
};

const AMBIGUOUS_BASE_STATS = {
  '生命值': ['hp_flat', 'hp_pct'],
  '生命': ['hp_flat', 'hp_pct'],
  'hp': ['hp_flat', 'hp_pct'],
  '攻擊力': ['atk_flat', 'atk_pct'],
  '攻击力': ['atk_flat', 'atk_pct'],
  '攻擊': ['atk_flat', 'atk_pct'],
  'atk': ['atk_flat', 'atk_pct'],
  '防禦力': ['def_flat', 'def_pct'],
  '防御力': ['def_flat', 'def_pct'],
  '防禦': ['def_flat', 'def_pct'],
  'def': ['def_flat', 'def_pct'],
};

/** 向後相容雙軌：保留中文字串，同時平行記錄結構化訊息供 i18n 轉譯。 */
function pushWarning(warnings, warningItems, text, code, params = {}) {
  warnings.push(text);
  warningItems.push({ code, params });
}

function pushNotice(notices, noticeItems, text, code, params = {}) {
  notices.push(text);
  noticeItems.push({ code, params });
}

/**
 * 將原始詞條名稱與百分比旗標正規化為標準 key。
 * @param {string} rawType
 * @param {boolean|null} [isPct]
 * @returns {string|null}
 */
export function canonicalStatKey(rawType, isPct = null) {
  if (typeof rawType !== 'string') return null;
  const cleaned = rawType.trim().replace(/\s+/g, '');
  if (!cleaned) return null;

  const lower = cleaned.toLowerCase();
  if (STAT_ALIAS_MAP[cleaned]) return STAT_ALIAS_MAP[cleaned];
  if (STAT_ALIAS_MAP[lower]) return STAT_ALIAS_MAP[lower];

  const baseKey = AMBIGUOUS_BASE_STATS[cleaned] || AMBIGUOUS_BASE_STATS[lower];
  if (baseKey) {
    if (isPct === true) return baseKey[1];
    if (isPct === false) return baseKey[0];
    return null;
  }

  if (/物理.{0,4}傷害/.test(cleaned)) {
    return 'phys_dmg';
  }
  if (/(?:以太|乙太).{0,4}傷害/.test(cleaned)) {
    return 'ether_dmg';
  }
  if (/(?:電|电).{0,4}傷害/.test(cleaned)) {
    return 'elec_dmg';
  }
  if (/冰.{0,4}傷害/.test(cleaned)) {
    return 'ice_dmg';
  }
  if (/(?:風|风).{0,4}傷害/.test(cleaned)) {
    return 'wind_dmg';
  }
  if (/流明.{0,4}傷害/.test(cleaned)) {
    return 'other_elem_dmg';
  }
  if (/火.{0,4}傷害/.test(cleaned)) {
    return 'fire_dmg';
  }
  return null;
}

/**
 * 依 ID、官方繁中名稱或別名比對 32 套驅動盤白名單。
 * @param {string|null|undefined} rawSet
 * @param {object} config
 * @returns {object|null}
 */
export function resolveDiscSet(rawSet, config) {
  if (!rawSet || !config || !Array.isArray(config.discSets)) return null;
  const token = String(rawSet).trim();
  if (!token) return null;
  const norm = token.replace(/[《》「」\[\]\s·．.]/g, '').toLowerCase();

  for (const s of config.discSets) {
    if (s.id === token || s.name === token) return s;
    const candidates = [s.name, ...(s.aliases || [])];
    for (const c of candidates) {
      const cNorm = String(c).replace(/[《》「」\[\]\s·．.]/g, '').toLowerCase();
      if (cNorm === norm) return s;
    }
  }
  return null;
}

function toFiniteNumber(val) {
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  if (typeof val === 'string') {
    const cleaned = val.trim().replace(/[%+,]/g, '');
    if (!cleaned) return null;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/**
 * 產生驅動盤去重指紋，供匯入時偵測重複盤。
 * @param {object} disc
 * @returns {string}
 */
export function discFingerprint(disc) {
  const setId = disc?.setId || 'unknown';
  const slot = Number.isInteger(disc?.slot) ? disc.slot : 0;
  const level = Number.isInteger(disc?.level) ? disc.level : -1;
  const mainType = disc?.mainStat?.type || '';
  const mainVal = Number(disc?.mainStat?.value ?? 0).toFixed(2);
  const subs = Array.isArray(disc?.substats)
    ? [...disc.substats]
        .filter((s) => s && s.type)
        .map((s) => `${s.type}:${Number(s.value ?? 0).toFixed(2)}`)
        .sort()
        .join(',')
    : '';
  return `${setId}|${slot}|${level}|${mainType}:${mainVal}|${subs}`;
}

/**
 * 將 OCR 或手動輸入之原始驅動盤資料正規化為統一結構。
 * @param {object} raw
 * @param {object} config
 * @returns {object}
 */
export function normalizeDisc(raw, config) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const setObj =
    resolveDiscSet(src.setId, config) ||
    resolveDiscSet(src.setName, config) ||
    resolveDiscSet(src.set, config);

  const slotRaw = toFiniteNumber(src.slot);
  const slot = slotRaw !== null && Number.isInteger(slotRaw) && slotRaw >= 1 && slotRaw <= 6 ? slotRaw : null;

  const rankSource = src.rank ?? src.rarity;
  const rankRaw = typeof rankSource === 'string' ? rankSource.trim().toUpperCase() : '';
  const rank = rankRaw || 'S';

  const levelRaw = src.level === undefined || src.level === null || src.level === '' ? null : toFiniteNumber(src.level);
  const level = levelRaw !== null && Number.isInteger(levelRaw) ? levelRaw : null;

  let mainType = null;
  let mainValue = null;
  if (src.mainStat && typeof src.mainStat === 'object') {
    const rawValStr = String(src.mainStat.value ?? '');
    const hintPct = typeof src.mainStat.isPct === 'boolean' ? src.mainStat.isPct : rawValStr.includes('%') ? true : null;
    mainType = canonicalStatKey(src.mainStat.type, hintPct);
    mainValue = toFiniteNumber(src.mainStat.value);
  }

  const rawSubs = Array.isArray(src.substats) ? src.substats : [];
  const substats = [];
  for (const item of rawSubs) {
    if (!item || typeof item !== 'object') continue;
    const rawValStr = String(item.value ?? '');
    const hintPct = typeof item.isPct === 'boolean' ? item.isPct : rawValStr.includes('%') ? true : null;
    const type = canonicalStatKey(item.type, hintPct);
    const value = toFiniteNumber(item.value);
    if (!type && value === null) continue;
    substats.push({
      type: type || String(item.type || '').trim(),
      value,
    });
  }

  const normalized = {
    id: typeof src.id === 'string' && src.id.trim() ? src.id.trim() : `disc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    isDisc: src.isDisc !== false,
    setId: setObj ? setObj.id : null,
    setName: setObj ? setObj.name : (typeof src.setName === 'string' ? src.setName.trim() : ''),
    slot,
    rank,
    level,
    mainStat: {
      type: mainType,
      value: mainValue,
    },
    substats,
    equipped: Boolean(src.equipped),
    source: typeof src.source === 'string' && src.source.trim() ? src.source.trim() : 'manual',
    note: typeof src.note === 'string' ? src.note.trim() : '',
  };
  if (Array.isArray(src.ocrRawRows)) {
    normalized.ocrRawRows = src.ocrRawRows.map((row) => String(row));
  }
  return normalized;
}

/**
 * 依規則校驗正規化後的驅動盤：
 * - 非驅動盤或必要欄位缺失 → `pending_review`（排除於計算）
 * - 非 +15 盤僅附帶 `notices` 提示未滿級，不誤報為異常
 * - 數值或結構異常 → `warning` 並標註具體原因與欄位
 * @param {object} disc
 * @param {object} config
 * @returns {object}
 */
export function validateDisc(disc, config) {
  const warnings = [];
  const notices = [];
  const warningItems = [];
  const noticeItems = [];
  const fieldIssues = {
    set: false,
    slot: false,
    level: false,
    mainStat: false,
    substats: [],
  };

  if (!disc || disc.isDisc === false) {
    return {
      status: 'pending_review',
      isMaxLevel: false,
      warnings: ['非驅動盤截圖或無法辨識為驅動盤'],
      notices: [],
      warningItems: [{ code: 'VALIDATOR_NOT_DISC', params: {} }],
      noticeItems: [],
      fieldIssues,
      totalRolls: null,
      substatRolls: [],
    };
  }

  if (disc.rank && disc.rank !== 'S') {
    return {
      status: 'pending_review',
      isMaxLevel: false,
      warnings: ['僅支援 S 級驅動盤，已略過非 S 級（A/B 級）驅動盤'],
      notices: [],
      warningItems: [{ code: 'VALIDATOR_NON_S_RANK', params: { rank: disc.rank } }],
      noticeItems: [],
      fieldIssues,
      totalRolls: null,
      substatRolls: [],
    };
  }

  const maxLevel = config?.validation?.maxLevelByRank?.[disc.rank] ?? 15;
  const setObj = resolveDiscSet(disc.setId || disc.setName, config);
  let missingCritical = false;

  if (!setObj) {
    missingCritical = true;
    fieldIssues.set = true;
    pushWarning(warnings, warningItems, '缺少或無法對應驅動盤套裝（須為 32 套白名單之一）', 'VALIDATOR_MISSING_SET');
  }
  if (!Number.isInteger(disc.slot) || disc.slot < 1 || disc.slot > 6) {
    missingCritical = true;
    fieldIssues.slot = true;
    pushWarning(warnings, warningItems, '缺少或無效的槽位（須為 1～6 號位）', 'VALIDATOR_MISSING_SLOT');
  }
  if (!Number.isInteger(disc.level) || disc.level < 0 || disc.level > maxLevel) {
    missingCritical = true;
    fieldIssues.level = true;
    pushWarning(warnings, warningItems, `缺少或無效的強化等級（須為 0～${maxLevel}）`, 'VALIDATOR_MISSING_LEVEL', { max: maxLevel });
  }
  if (!disc.mainStat?.type || !config?.stats?.[disc.mainStat.type] || !Number.isFinite(disc.mainStat.value) || disc.mainStat.value <= 0) {
    missingCritical = true;
    fieldIssues.mainStat = true;
    pushWarning(warnings, warningItems, '缺少主詞條類型或數值', 'VALIDATOR_MISSING_MAIN');
  }
  if (!Array.isArray(disc.substats) || disc.substats.length === 0) {
    if (disc.source === 'ocr') {
      missingCritical = true;
      pushWarning(warnings, warningItems, '缺少副詞條資料', 'VALIDATOR_MISSING_SUBS');
    } else {
      pushNotice(notices, noticeItems, '未填寫副詞條（以 0 副詞條參與計算）', 'VALIDATOR_EMPTY_SUBS');
    }
  }

  if (missingCritical) {
    return {
      status: 'pending_review',
      isMaxLevel: false,
      warnings,
      notices,
      warningItems,
      noticeItems,
      fieldIssues,
      totalRolls: null,
      substatRolls: [],
    };
  }

  const isMaxLevel = disc.level === maxLevel;
  if (!isMaxLevel) {
    pushNotice(notices, noticeItems, `未滿級（+${disc.level}）`, 'VALIDATOR_NOT_MAX_LEVEL', { level: disc.level });
  }

  // 主詞條槽位合法性與 S+15 白名單檢查
  const slotRule = config.slotMainStats?.[String(disc.slot)];
  if (!slotRule || !slotRule.allowed.includes(disc.mainStat.type)) {
    fieldIssues.mainStat = true;
    pushWarning(
      warnings,
      warningItems,
      `${disc.slot} 號位不支援主詞條「${config.stats[disc.mainStat.type]?.label || disc.mainStat.type}」`,
      'VALIDATOR_SLOT_NOT_ALLOWED',
      { slot: disc.slot, statType: disc.mainStat.type }
    );
  } else if (disc.rank === 'S' && disc.level === 15) {
    const expectedMain = slotRule.s15Values?.[disc.mainStat.type];
    const mainTol = config.validation?.mainStatTolerance ?? 0.1;
    if (Number.isFinite(expectedMain) && Math.abs(disc.mainStat.value - expectedMain) > mainTol) {
      fieldIssues.mainStat = true;
      const suffix = config.stats[disc.mainStat.type]?.isPct ? '%' : '';
      pushWarning(
        warnings,
        warningItems,
        `S+15 ${disc.slot} 號位主詞條數值異常（應為 ${expectedMain}${suffix}，實為 ${disc.mainStat.value}${suffix}）`,
        'VALIDATOR_S15_MAIN_ABNORMAL',
        { slot: disc.slot, expected: expectedMain, suffix, actual: disc.mainStat.value }
      );
    }
  }

  // 副詞條檢查
  const maxSubstats = config.validation?.maxSubstatsCount ?? 4;
  if (disc.substats.length > maxSubstats) {
    pushWarning(warnings, warningItems, `副詞條數量超過 ${maxSubstats} 條`, 'VALIDATOR_TOO_MANY_SUBS', { max: maxSubstats });
  } else if (disc.rank === 'S' && disc.level === 15 && disc.source === 'ocr' && disc.substats.length < maxSubstats) {
    pushWarning(
      warnings,
      warningItems,
      `S+15 驅動盤應有 ${maxSubstats} 條副詞條，目前僅辨識到 ${disc.substats.length} 條，請檢查是否漏讀`,
      'VALIDATOR_S15_MISSING_SUBS',
      { max: maxSubstats, count: disc.substats.length }
    );
  }

  const rollTable = config.substatRolls?.[disc.rank] || config.substatRolls?.S || {};
  const stepTol = config.validation?.substatStepTolerance ?? 0.05;
  const minRollsPerSub = config.validation?.minRollsPerSubstat ?? 1;
  const maxRollsPerSub = config.validation?.maxRollsPerSubstat ?? 6;
  const seenSubTypes = new Set();
  const substatRolls = [];
  let totalRolls = 0;
  let allSubStepsValid = true;

  disc.substats.forEach((sub, idx) => {
    const statMeta = config.stats?.[sub.type];
    const step = rollTable[sub.type];
    if (!statMeta || !Number.isFinite(step) || !Number.isFinite(sub.value) || sub.value <= 0) {
      allSubStepsValid = false;
      fieldIssues.substats.push(idx);
      substatRolls.push(null);
      pushWarning(warnings, warningItems, `第 ${idx + 1} 條副詞條無法辨識或數值無效`, 'VALIDATOR_INVALID_SUB', { idx: idx + 1 });
      return;
    }

    if (sub.type === disc.mainStat.type) {
      fieldIssues.substats.push(idx);
      pushWarning(
        warnings,
        warningItems,
        `副詞條「${statMeta.label}」不可與主詞條完全相同`,
        'VALIDATOR_SUB_SAME_AS_MAIN',
        { statType: sub.type }
      );
    }
    if (seenSubTypes.has(sub.type)) {
      fieldIssues.substats.push(idx);
      pushWarning(
        warnings,
        warningItems,
        `副詞條「${statMeta.label}」重複出現`,
        'VALIDATOR_SUB_DUPLICATE',
        { statType: sub.type }
      );
    }
    seenSubTypes.add(sub.type);

    const nearestRolls = Math.round(sub.value / step);
    const diff = Math.abs(sub.value - nearestRolls * step);
    if (nearestRolls < minRollsPerSub || nearestRolls > maxRollsPerSub || diff > stepTol) {
      allSubStepsValid = false;
      fieldIssues.substats.push(idx);
      substatRolls.push(null);
      const suffix = statMeta.isPct ? '%' : '';
      pushWarning(
        warnings,
        warningItems,
        `副詞條「${statMeta.label} ${sub.value}${suffix}」非標準檔位（單跳 ${step}${suffix}，1～${maxRollsPerSub} 跳）`,
        'VALIDATOR_SUB_NON_STANDARD',
        { statType: sub.type, value: sub.value, suffix, step, max: maxRollsPerSub }
      );
      return;
    }

    substatRolls.push(nearestRolls);
    totalRolls += nearestRolls;
  });

  if (allSubStepsValid && substatRolls.length > 0) {
    const upgrades = Math.floor(disc.level / 3);
    const maxTotal = 4 + upgrades;
    if (disc.rank === 'S' && disc.level === 15) {
      if (disc.source === 'ocr') {
        if (totalRolls < 8 || totalRolls > 9) {
          pushWarning(
            warnings,
            warningItems,
            `S+15 副詞條總跳數為 ${totalRolls} 跳，不在合法區間 8～9 跳內`,
            'VALIDATOR_S15_TOTAL_ROLLS',
            { total: totalRolls }
          );
        }
      } else {
        const maxS15 = config.validation?.s15TotalRollsRange?.[1] ?? 9;
        if (totalRolls > maxS15) {
          pushWarning(
            warnings,
            warningItems,
            `S+15 副詞條總跳數為 ${totalRolls} 跳，超過上限 ${maxS15} 跳`,
            'VALIDATOR_S15_TOTAL_ROLLS_OVER',
            { total: totalRolls, max: maxS15 }
          );
        }
      }
    } else if (totalRolls > maxTotal) {
      pushWarning(
        warnings,
        warningItems,
        `+${disc.level} 副詞條總跳數為 ${totalRolls} 跳，超過上限 ${maxTotal} 跳`,
        'VALIDATOR_TOTAL_ROLLS_OVER',
        { level: disc.level, total: totalRolls, max: maxTotal }
      );
    }
  }

  return {
    status: warnings.length > 0 ? 'warning' : 'ok',
    isMaxLevel,
    warnings,
    notices,
    warningItems,
    noticeItems,
    fieldIssues,
    totalRolls: allSubStepsValid ? totalRolls : null,
    substatRolls,
  };
}
