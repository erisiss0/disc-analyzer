/**
 * 挽晝驅動盤分析器 — 純前端 i18n 核心（原生 ES Module，零外部相依）。
 * 匯入時不触碰 DOM，故可直接於 Node.js `node --test` 中測試純函式。
 */

export const SUPPORTED_LANGS = [
  'zh-tw', 'zh-cn', 'de-de', 'en-us', 'es-es', 'fr-fr', 'id-id',
  'ja-jp', 'ko-kr', 'pt-pt', 'ru-ru', 'th-th', 'vi-vn',
];

export const LANG_KEY = 'zzz_sunbringer_lang_v1';
export const DEFAULT_LANG = 'zh-tw';

const LOCALE_ALIASES = {
  'zh-tw': 'zh-tw', 'zh-hant': 'zh-tw', 'zh-hk': 'zh-tw', 'zh-mo': 'zh-tw',
  'zh-cn': 'zh-cn', 'zh-hans': 'zh-cn', 'zh-sg': 'zh-cn',
  'de-de': 'de-de', 'en-us': 'en-us', 'en-gb': 'en-us', 'en-au': 'en-us',
  'es-es': 'es-es', 'es-mx': 'es-es', 'es-419': 'es-es',
  'fr-fr': 'fr-fr', 'id-id': 'id-id', 'ja-jp': 'ja-jp', 'ja': 'ja-jp',
  'ko-kr': 'ko-kr', 'pt-pt': 'pt-pt', 'pt-br': 'pt-pt',
  'ru-ru': 'ru-ru', 'th-th': 'th-th', 'vi-vn': 'vi-vn',
};

const HTML_LANG = {
  'zh-tw': 'zh-Hant',
  'zh-cn': 'zh-Hans',
};

/** 各語母語自稱（語系選單選項文案）。 */
export const NATIVE_NAMES = {
  'zh-tw': '繁體中文',
  'zh-cn': '简体中文',
  'de-de': 'Deutsch',
  'en-us': 'English',
  'es-es': 'Español',
  'fr-fr': 'Français',
  'id-id': 'Bahasa Indonesia',
  'ja-jp': '日本語',
  'ko-kr': '한국어',
  'pt-pt': 'Português',
  'ru-ru': 'Русский',
  'th-th': 'ไทย',
  'vi-vn': 'Tiếng Việt',
};

const LIST_SEPARATORS = { 'zh-tw': '、', 'zh-cn': '、', 'ja-jp': '・' };

const INTL_LOCALE = {
  'zh-tw': 'zh-TW',
  'zh-cn': 'zh-CN',
  'de-de': 'de-DE',
  'en-us': 'en-US',
  'es-es': 'es-ES',
  'fr-fr': 'fr-FR',
  'id-id': 'id-ID',
  'ja-jp': 'ja-JP',
  'ko-kr': 'ko-KR',
  'pt-pt': 'pt-PT',
  'ru-ru': 'ru-RU',
  'th-th': 'th-TH',
  'vi-vn': 'vi-VN',
};

const bundleCache = new Map();
let currentLang = DEFAULT_LANG;
let currentBundle = null;
let fallbackBundle = null;

/** 小寫化、底線轉連字號、區域別名與前綴回退；無效輸入回 DEFAULT_LANG。 */
export function normalizeLang(raw) {
  if (typeof raw !== 'string') return DEFAULT_LANG;
  const value = raw.trim().toLowerCase().replace(/_/g, '-');
  if (!value) return DEFAULT_LANG;
  if (Object.prototype.hasOwnProperty.call(LOCALE_ALIASES, value)) {
    return LOCALE_ALIASES[value];
  }
  if (SUPPORTED_LANGS.includes(value)) return value;
  const prefix = value.split('-')[0];
  const matched = SUPPORTED_LANGS.find((lang) => lang.split('-')[0] === prefix);
  return matched || DEFAULT_LANG;
}

/**
 * 語系偵測優先序：?lang= → localStorage → 瀏覽器語系 → 預設 zh-tw。
 * 所有參數皆為注入值，方便 Node 測試；搜尋字串可為 '?lang=ja' 或 URLSearchParams。
 */
export function detectInitialLang({
  search = '',
  saved = null,
  navigatorLanguages = [],
  navigatorLanguage = '',
} = {}) {
  let fromQuery = '';
  if (search) {
    if (typeof search === 'string') {
      try {
        const idx = search.indexOf('?');
        const params = new URLSearchParams(idx >= 0 ? search.slice(idx + 1) : search);
        fromQuery = params.get('lang') || '';
      } catch {
        fromQuery = '';
      }
    } else if (typeof search.get === 'function') {
      fromQuery = search.get('lang') || '';
    }
  }
  if (fromQuery) return normalizeLang(fromQuery);
  if (saved) return normalizeLang(saved);
  const list = Array.isArray(navigatorLanguages) ? navigatorLanguages : [];
  for (const item of list) {
    if (typeof item === 'string' && item.trim()) return normalizeLang(item);
  }
  if (navigatorLanguage) return normalizeLang(navigatorLanguage);
  return DEFAULT_LANG;
}

function defaultFetcher(lang) {
  const url = `./i18n/${encodeURIComponent(lang)}.json`;
  return globalThis.fetch(url).then((resp) => {
    if (!resp || !resp.ok) throw new Error(`i18n fetch failed: ${url} (${resp?.status})`);
    return resp.json();
  });
}

function normalizeBundle(raw, lang) {
  const bundle = raw && typeof raw === 'object' ? raw : {};
  return {
    lang: bundle.lang || lang,
    nativeName: bundle.nativeName || lang,
    terms: {
      agent: bundle.terms?.agent || '',
      claret: bundle.terms?.claret || '',
      agents: bundle.terms?.agents || {},
      weapons: bundle.terms?.weapons || {},
      discSets: bundle.terms?.discSets || {},
      stats: bundle.terms?.stats || {},
    },
    ui: bundle.ui && typeof bundle.ui === 'object' ? bundle.ui : {},
  };
}

/** 相對路徑懶載入並快取；目標語下載失敗時才回退 zh-tw（正常首屏僅 1 次 fetch）。 */
export async function loadLocaleBundle(lang, fetcher = defaultFetcher) {
  const normalized = normalizeLang(lang);
  if (bundleCache.has(normalized)) return bundleCache.get(normalized);

  try {
    const raw = await fetcher(normalized);
    const bundle = normalizeBundle(raw, normalized);
    bundleCache.set(normalized, bundle);
    return bundle;
  } catch (err) {
    if (normalized === DEFAULT_LANG) {
      const empty = normalizeBundle(null, DEFAULT_LANG);
      bundleCache.set(DEFAULT_LANG, empty);
      return empty;
    }
    // 僅於下載失敗時額外請求 zh-tw 作為安全網。
    const fallback = await loadLocaleBundle(DEFAULT_LANG, fetcher);
    bundleCache.set(normalized, fallback);
    return fallback;
  }
}

/** 明確載入 zh-tw 回退字典（供 t() 缺鍵時使用；正常流程不呼叫以維持單檔載入）。 */
export async function ensureFallbackBundle(fetcher = defaultFetcher) {
  if (!fallbackBundle) fallbackBundle = await loadLocaleBundle(DEFAULT_LANG, fetcher);
  return fallbackBundle;
}

export function setLangState(lang, bundle) {
  currentLang = normalizeLang(lang);
  currentBundle = normalizeBundle(bundle, currentLang);
}

export function getLang() {
  return currentLang;
}

export async function initI18n(lang, fetcher = defaultFetcher) {
  const normalized = normalizeLang(lang);
  const bundle = await loadLocaleBundle(normalized, fetcher);
  setLangState(normalized, bundle);
  return bundle;
}

export async function switchLanguage(lang, fetcher = defaultFetcher) {
  return initI18n(lang, fetcher);
}

/** 唯讀存取目前語系包（供 app.js 取得 terms）。 */
export function getBundle() {
  return currentBundle || normalizeBundle(null, currentLang);
}

function lookupUi(bundle, key) {
  if (!bundle || !bundle.ui || !key) return undefined;
  let node = bundle.ui;
  for (const part of String(key).split('.')) {
    if (node === null || typeof node !== 'object' || !Object.prototype.hasOwnProperty.call(node, part)) {
      return undefined;
    }
    node = node[part];
  }
  return node === null || node === undefined ? undefined : String(node);
}

function humanizeKey(key) {
  return String(key).split('.').pop().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/** 檢查目前語系包（含 zh-tw 回退）是否存在指定鍵，供呼叫端決定 fallback 文案。 */
export function hasUi(key) {
  if (lookupUi(currentBundle, key) !== undefined) return true;
  if (fallbackBundle && fallbackBundle !== currentBundle) {
    return lookupUi(fallbackBundle, key) !== undefined;
  }
  return false;
}

/** 以目前語系的清單分隔符串接項目（繁中/簡中用頓號、日文用中點，其餘用西式逗號）。 */
export function listJoin(items) {
  const sep = LIST_SEPARATORS[currentLang] || ', ';
  return (items || []).join(sep);
}

/** 以 {param} 插值；遺漏參數保留空字串，絕不回傳 undefined。 */
export function interpolate(template, params = {}) {
  return String(template ?? '').replace(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (whole, name) => {
    if (Object.prototype.hasOwnProperty.call(params, name)) {
      const value = params[name];
      return value === null || value === undefined ? '' : String(value);
    }
    return whole;
  });
}

/** 取得文案；缺鍵依序查目標語 → zh-tw 快取 → 安全關鍵字，永不露出 undefined。 */
export function t(key, params = {}) {
  let value = lookupUi(currentBundle, key);
  if (value === undefined && fallbackBundle && fallbackBundle !== currentBundle) {
    value = lookupUi(fallbackBundle, key);
  }
  if (value === undefined) value = humanizeKey(key);
  return interpolate(value, params);
}

const MSG_CODE_TO_KEY = {
  VALIDATOR_NOT_DISC: 'validator.notDisc',
  VALIDATOR_NON_S_RANK: 'validator.nonSRank',
  VALIDATOR_MISSING_SET: 'validator.missingSet',
  VALIDATOR_MISSING_SLOT: 'validator.missingSlot',
  VALIDATOR_MISSING_LEVEL: 'validator.missingLevel',
  VALIDATOR_MISSING_MAIN: 'validator.missingMain',
  VALIDATOR_MISSING_SUBS: 'validator.missingSubs',
  VALIDATOR_EMPTY_SUBS: 'validator.emptySubs',
  VALIDATOR_NOT_MAX_LEVEL: 'validator.notMaxLevel',
  VALIDATOR_SLOT_NOT_ALLOWED: 'validator.slotNotAllowed',
  VALIDATOR_S15_MAIN_ABNORMAL: 'validator.s15MainAbnormal',
  VALIDATOR_TOO_MANY_SUBS: 'validator.tooManySubs',
  VALIDATOR_S15_MISSING_SUBS: 'validator.s15MissingSubs',
  VALIDATOR_INVALID_SUB: 'validator.invalidSub',
  VALIDATOR_SUB_SAME_AS_MAIN: 'validator.subSameAsMain',
  VALIDATOR_SUB_DUPLICATE: 'validator.subDuplicate',
  VALIDATOR_SUB_NON_STANDARD: 'validator.subNonStandard',
  VALIDATOR_S15_TOTAL_ROLLS: 'validator.s15TotalRolls',
  VALIDATOR_S15_TOTAL_ROLLS_OVER: 'validator.s15TotalRollsOver',
  VALIDATOR_TOTAL_ROLLS_OVER: 'validator.totalRollsOver',
  STORAGE_INVALID_BACKUP: 'storage.invalidBackup',
  OCR_CACHE_HIT: 'ocr.cacheHit',
  OCR_RECOGNIZING: 'ocr.recognizing',
  OCR_RESCANNING: 'ocr.rescanning',
  OCR_QUEUED: 'ocr.queued',
  OCR_DUPLICATE_SKIPPED: 'ocr.duplicateSkipped',
  OCR_PENDING_REVIEW: 'ocr.pendingReview',
  OCR_IMPORTED_WITH_ISSUES: 'ocr.importedWithIssues',
  OCR_IMPORTED: 'ocr.imported',
  OCR_RESCAN_PENDING: 'ocr.rescanPending',
  OCR_RESCAN_ISSUES: 'ocr.rescanIssues',
  OCR_RESCAN_DONE: 'ocr.rescanDone',
  OCR_RESCAN_DELETED: 'ocr.rescanDeleted',
  OCR_RESCAN_LABEL: 'ocr.rescanLabel',
  OCR_FAILED: 'ocr.failed',
  OCR_RESCAN_FAILED: 'ocr.rescanFailed',
  OCR_CONFIG_MISSING_CDN: 'ocr.errMissingCdn',
  OCR_ENGINE_BAD_MODULE: 'ocr.errBadModule',
  OCR_IMAGE_DECODE_FAILED: 'ocr.errImageDecode',
  OCR_RECOGNIZE_FAILED: 'ocr.errRecognizeFailed',
  OCR_PARSE_NO_TEXT: 'ocr.parseNoText',
  OCR_PARSE_VALUE_MISSING: 'ocr.parseValueMissing',
  OCR_PARSE_SINGLE_MISSING: 'ocr.parseSingleMissing',
  OCR_PARSE_CORRECTED: 'ocr.parseCorrected',
  OCR_PARSE_LEVEL_DEFAULTED: 'ocr.parseLevelDefaulted',
  OCR_PARSE_MAIN_RESCUE: 'ocr.parseMainRescue',
  OCR_PARSE_SLOT_INFERRED: 'ocr.parseSlotInferred',
  OCR_ENGINE_LOADING: 'ocr.modelProgress',
  OCR_MODEL_DOWNLOADING: 'ocr.modelProgress',
  OCR_WASM_INITIALIZING: 'ocr.progressInitializing',
  OCR_ENGINE_READY: 'ocr.progressReady',
};

function localizeParams(params) {
  if (!params || typeof params !== 'object') return {};
  const out = { ...params };
  if (params.statType !== undefined) out.stat = getTermStat(params.statType);
  if (params.setId !== undefined) {
    const term = getTermDiscSet(params.setId);
    out.set = term && term !== String(params.setId) ? term : (params.setFallback || term);
  }
  if (params.weaponId !== undefined) out.weapon = getTermWeapon(params.weaponId);
  if (params.agentId !== undefined) out.agent = getTermAgent(params.agentId);
  if (params.roi !== undefined && typeof params.roi === 'boolean') {
    out.roi = params.roi ? t('ocr.roi') : '';
  }
  if (params.errorCode !== undefined) {
    out.error = resolveMsg({ code: params.errorCode, params: params.errorParams }, params.error || '');
  }
  if (params.nameFallbackKey !== undefined && !params.name) {
    out.name = params.setId
      ? (getTermDiscSet(params.setId) || params.setFallback || t(params.nameFallbackKey))
      : t(params.nameFallbackKey);
  }
  if (params.slotText !== undefined) {
    const n = params.slotText === null ? '' : String(params.slotText).trim();
    out.slotText = n ? t('common.slot', { n }) : '';
  }
  if (params.slotList !== undefined && Array.isArray(params.slotList)) {
    out.slots = params.slotList
      .map((n) => t('common.slotShort', { n }))
      .join(', ');
  }
  if (params.mainKind !== undefined) {
    out.mainKind = params.mainKind === 'fixed' ? t('upgrade.fixedMain') : t('upgrade.randomMain');
  }
  return out;
}

/**
 * 解析邏輯層雙軌訊息：結構化 `{ code, params }` 優先用 i18n 轉譯，
 * 舊字串或無對應 code 時回退原文字（向後相容既有中文欄位）。
 */
export function resolveMsg(msgObj, fallbackText = '') {
  if (msgObj === null || msgObj === undefined) return fallbackText || '';
  if (typeof msgObj === 'string') return msgObj || fallbackText || '';
  if (typeof msgObj !== 'object') return fallbackText || '';
  const { code, params } = msgObj;
  if (!code) return fallbackText || '';

  let key = MSG_CODE_TO_KEY[code];
  if (!key && code.startsWith('ENGINE_')) key = `engine.${code.slice('ENGINE_'.length)}`;
  if (!key && code.startsWith('VALIDATOR_')) {
    key = `validator.${code.slice('VALIDATOR_'.length).toLowerCase()}`;
  }
  if (!key) return fallbackText || '';

  const localized = lookupUi(currentBundle, key);
  if (localized === undefined && fallbackBundle && fallbackBundle !== currentBundle) {
    const fb = lookupUi(fallbackBundle, key);
    return fb === undefined ? fallbackText || '' : interpolate(fb, localizeParams(params));
  }
  if (localized === undefined) return fallbackText || '';
  return interpolate(localized, localizeParams(params));
}

function termLookup(group, id) {
  const row = getBundle().terms?.[group]?.[id];
  if (typeof row === 'string') return row || String(id ?? '');
  if (!row || typeof row !== 'object') return String(id ?? '');
  return row[currentLang] || row[DEFAULT_LANG] || String(id ?? '');
}

export const getTermDiscSet = (setId) => termLookup('discSets', setId);
export const getTermWeapon = (weaponId) => termLookup('weapons', weaponId);
export const getTermStat = (statType) => termLookup('stats', statType);

export function getTermStatShort(statType) {
  const value = lookupUi(currentBundle, `statShort.${statType}`);
  if (value !== undefined) return value;
  if (fallbackBundle) {
    const fb = lookupUi(fallbackBundle, `statShort.${statType}`);
    if (fb !== undefined) return fb;
  }
  return getTermStat(statType);
}

export function getTermAgent(agentId) {
  const id = agentId === null || agentId === undefined ? '' : String(agentId).trim();
  if (id) {
    const mapped = termLookup('agents', id);
    if (mapped && mapped !== id) return mapped;
  }
  if (id === '1611') return getBundle().terms?.claret || '';
  if (!id || id === '1601') return getBundle().terms?.agent || '';
  return '';
}

export function getSetTwoPieceSummary(setId) {
  return t(`setSummary.2_${setId}`);
}

export function getSetFourPieceSummary(setId) {
  return t(`setSummary.4_${setId}`);
}

/** 依目前語系格式化數字（取代 app.js 寫死的 toLocaleString('zh-TW')）。 */
export function formatNumber(value, digits = 0) {
  const locale = INTL_LOCALE[currentLang] || INTL_LOCALE[DEFAULT_LANG];
  return Number(value || 0).toLocaleString(locale, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function getIntlLocale() {
  return INTL_LOCALE[currentLang] || INTL_LOCALE[DEFAULT_LANG];
}

function getHtmlLang(lang) {
  return HTML_LANG[lang] || lang;
}

/** 掃描 data-i18n* 屬性套用靜態翻譯，並同步 <html lang> 與文件標題。 */
export function applyStaticI18n(root = typeof document !== 'undefined' ? document : null) {
  if (!root || typeof root.querySelectorAll !== 'function') return;
  for (const el of root.querySelectorAll('[data-i18n]')) {
    el.textContent = t(el.getAttribute('data-i18n'));
  }
  for (const el of root.querySelectorAll('[data-i18n-html]')) {
    el.innerHTML = t(el.getAttribute('data-i18n-html'));
  }
  for (const el of root.querySelectorAll('[data-i18n-aria]')) {
    el.setAttribute('aria-label', t(el.getAttribute('data-i18n-aria')));
  }
  for (const el of root.querySelectorAll('[data-i18n-title]')) {
    el.setAttribute('title', t(el.getAttribute('data-i18n-title')));
  }
  if (typeof document !== 'undefined') {
    document.documentElement.lang = getHtmlLang(currentLang);
    document.title = t('meta.title');
  }
}
