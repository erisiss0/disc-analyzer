/**
 * 挽晝驅動盤分析器 — localStorage 自動持久化與 JSON 匯入／匯出備份。
 */

export const STORAGE_KEY = 'zzz_sunbringer_analyzer_v1';
export const THEME_KEY = 'zzz_sunbringer_theme_v1';
export { LANG_KEY } from './i18n.js';

export const DEFAULT_OPTIONS = {
  weaponId: '14160',
  refinement: 1,
  set4Id: '34300',
  set2Id: '31000',
  hasRobin: false,
  robinSig: false,
  robinM1: false,
};

export function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return { options: { ...DEFAULT_OPTIONS }, discs: [] };
    }
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      return { options: { ...DEFAULT_OPTIONS }, discs: [] };
    }
    return {
      options: {
        ...DEFAULT_OPTIONS,
        ...(parsed.options && typeof parsed.options === 'object' ? parsed.options : {}),
      },
      discs: Array.isArray(parsed.discs) ? parsed.discs : [],
    };
  } catch {
    return { options: { ...DEFAULT_OPTIONS }, discs: [] };
  }
}

export function saveState(state) {
  try {
    const payload = {
      version: 1,
      updatedAt: new Date().toISOString(),
      options: state.options,
      discs: state.discs.map((d) => {
        const clean = { ...d };
        delete clean.validation;
        delete clean._cachedTotals;
        return clean;
      }),
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

export function exportBackupJson(state) {
  const payload = {
    app: 'zzz_sunbringer_analyzer',
    version: 1,
    exportedAt: new Date().toISOString(),
    options: state.options,
    discs: state.discs.map((d) => {
      const clean = { ...d };
      delete clean.validation;
      delete clean._cachedTotals;
      return clean;
    }),
  };
  return JSON.stringify(payload, null, 2);
}

export function parseBackupJson(jsonText) {
  const parsed = JSON.parse(jsonText);
  if (Array.isArray(parsed)) {
    return { options: null, discs: parsed };
  }
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.discs)) {
    const err = new Error('備份檔格式無效（缺少 discs 陣列）');
    err.code = 'STORAGE_INVALID_BACKUP';
    throw err;
  }
  return {
    options: parsed.options && typeof parsed.options === 'object' ? parsed.options : null,
    discs: parsed.discs,
  };
}
