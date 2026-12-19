import {
  analyzeUpgradePriorities,
  computeDiscSubstatMeta,
  computeEffectiveSubstats,
  computeSwapSubstatTargets,
  computeTargetOutCritRate,
  evaluateBuild,
  findTopBuilds,
  getDisplayMetrics,
} from './optimizer_core.js';
import {
  THEME_KEY,
  createDefaultAgentState,
  exportBackupJson,
  loadState,
  parseBackupJson,
  saveState,
} from './storage.js';
import { recognizeDiscFromFile } from './ocr_browser.js';
import { discFingerprint, normalizeDisc, validateDisc } from './validator.js';
import {
  LANG_KEY,
  SUPPORTED_LANGS,
  NATIVE_NAMES,
  applyStaticI18n,
  detectInitialLang,
  getBundle,
  getIntlLocale,
  getLang,
  getSetFourPieceSummary,
  getSetTwoPieceSummary,
  getTermAgent,
  getTermDiscSet,
  getTermStat,
  getTermStatShort,
  getTermWeapon,
  hasUi,
  initI18n,
  listJoin,
  resolveMsg,
  switchLanguage,
  t,
} from './i18n.js';

let CONFIG = null;
let DISCS_CONFIG = null;
let REGISTRY = null;
const AGENT_CONFIGS = {};

const state = {
  version: 2,
  activeAgentId: '1601-sunbringer',
  inventoryFilterMode: 'all',
  agentStates: {},
  discs: [],
  activeSlotTab: 'all',
  expandedId: null,
  ocrTasks: [],
  duplicateQueue: [],
  showManualForm: false,
  manualDraft: null,
  manualFeedback: '',
  editDraft: null,
  editDraftDiscId: null,
  // Ephemeral UI state: never persisted to localStorage.
  viewKey: 0,
  selectedSlot: 1,
  diagTab: 'upgrade',
  attrMode: 'total',
  get options() {
    return getActiveOptions();
  },
  set options(val) {
    const agState = getActiveAgentState();
    if (agState) agState.options = val;
  },
};

function getActiveAgentCfg() {
  return AGENT_CONFIGS[state.activeAgentId] || Object.values(AGENT_CONFIGS)[0] || null;
}

function getActiveAgentState() {
  if (!state.agentStates[state.activeAgentId]) {
    const cfg = getActiveAgentCfg();
    state.agentStates[state.activeAgentId] = createDefaultAgentState(cfg);
  }
  return state.agentStates[state.activeAgentId];
}

function getActiveOptions() {
  return getActiveAgentState().options;
}

function getActiveEquippedIds() {
  return getActiveAgentState().equippedIds;
}

function agentAvatarSrc(agentCfg) {
  const id = agentCfg?.agent?.id;
  return id ? `./assets/icons/agents/${id}.png` : '';
}

function normalizeSetOptionId(opt) {
  return typeof opt === 'string' ? opt : opt?.setId || '';
}

let lastSearchRes = null;
let lastSearchSig = null;
let lastSwapSig = null;
let lastSwapCache = null;
let heavyRenderTimer = null;
let storageSaveFailed = false;
let lastOcrDoneAt = 0;
let ocrToastTimer = null;
const sessionFiles = new Map();
const sessionPreviewUrls = new Map();
let pendingRescanDiscId = null;
let rescanFileInput = null;

function setSessionFile(discId, file) {
  if (!discId || !file) return;
  const oldUrl = sessionPreviewUrls.get(discId);
  if (oldUrl) {
    URL.revokeObjectURL(oldUrl);
    sessionPreviewUrls.delete(discId);
  }
  sessionFiles.set(discId, file);
}

function deleteSessionFile(discId) {
  sessionFiles.delete(discId);
  const oldUrl = sessionPreviewUrls.get(discId);
  if (oldUrl) {
    URL.revokeObjectURL(oldUrl);
    sessionPreviewUrls.delete(discId);
  }
}

function clearSessionFiles() {
  sessionFiles.clear();
  for (const url of sessionPreviewUrls.values()) {
    URL.revokeObjectURL(url);
  }
  sessionPreviewUrls.clear();
}

function getSessionPreviewUrl(discId) {
  const file = sessionFiles.get(discId);
  if (!file) return null;
  let url = sessionPreviewUrls.get(discId);
  if (!url) {
    url = URL.createObjectURL(file);
    sessionPreviewUrls.set(discId, url);
  }
  return url;
}

function openSourceImageLightbox(url) {
  if (!url) return;
  const dialog = document.getElementById('ocr-image-lightbox');
  const img = document.getElementById('ocr-lightbox-img');
  if (!dialog || !img) return;
  img.src = url;
  img.alt = t('ocr.sourceImageAlt');
  if (!dialog.open) dialog.showModal();
}

function closeSourceImageLightbox() {
  const dialog = document.getElementById('ocr-image-lightbox');
  if (dialog?.open) dialog.close();
}

function isChineseUiLang() {
  const lang = getLang();
  return lang === 'zh-tw' || lang === 'zh-cn';
}

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtPct(decimalVal, digits = 1) {
  return `${(decimalVal * 100).toFixed(digits)}%`;
}

function fmtNum(val, digits = 0) {
  return Number(val || 0).toLocaleString(getIntlLocale(), {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function statLabel(type) {
  if (!type) return t('common.unknown');
  const term = getTermStat(type);
  if (term && term !== String(type)) return term;
  return CONFIG?.stats?.[type]?.label || String(type);
}

function statShortLabel(type) {
  const short = getTermStatShort(type);
  if (short && short !== String(type)) return short;
  return CONFIG?.stats?.[type]?.short || statLabel(type);
}

function formatStatValue(type, value) {
  if (!Number.isFinite(value)) return '—';
  const suffix = CONFIG?.stats?.[type]?.isPct ? '%' : '';
  return `${value}${suffix}`;
}

function getSetName(setId) {
  if (!setId) return t('common.unknownSet');
  const term = getTermDiscSet(setId);
  if (term && term !== String(setId)) return term;
  return CONFIG?.discSets?.find((s) => s.id === setId)?.name || String(setId);
}

function getWeaponName(weapon) {
  if (!weapon) return '';
  const term = getTermWeapon(weapon.id);
  if (term && term !== String(weapon.id)) return term;
  return weapon.shortName || weapon.name || '';
}

/** 依當前語系讀取雙軌 warnings（warningItems 結構化優先，無 code 時回退中文字串）。 */
function warningTexts(validation) {
  if (Array.isArray(validation?.warningItems) && validation.warningItems.length > 0) {
    return validation.warningItems.map((item, i) => resolveMsg(item, (validation.warnings || [])[i] || ''));
  }
  return validation?.warnings || [];
}

function noticeTexts(validation) {
  if (Array.isArray(validation?.noticeItems) && validation.noticeItems.length > 0) {
    return validation.noticeItems.map((item, i) => resolveMsg(item, (validation.notices || [])[i] || ''));
  }
  return validation?.notices || [];
}

function renderEligibleLine() {
  const line = document.getElementById('eligible-line');
  if (!line) return;
  const count = Number(lastSearchRes?.diagnostics?.eligibleCount ?? state.discs.length);
  line.innerHTML = t('meta.eligible', { count: `<strong>${count}</strong>` });
}

function discIconSrc(setId) {
  return `./assets/icons/discs/${encodeURIComponent(setId || '')}.png`;
}

function weaponIconSrc(weaponId) {
  return `./assets/icons/w_engines/${encodeURIComponent(weaponId || '')}.png`;
}

function revalidateAllDiscs() {
  state.discs = state.discs.map((raw) => {
    const norm = normalizeDisc(raw, CONFIG);
    norm.validation = validateDisc(norm, CONFIG);
    return norm;
  });
}

function renderStorageAlert() {
  const banner = document.getElementById('storage-error-banner');
  if (!banner) return;
  if (!storageSaveFailed) {
    banner.textContent = '';
    banner.classList.add('hidden');
    return;
  }
  banner.textContent = t('dialog.storageSaveFailed');
  banner.classList.remove('hidden');
}

function saveStateWithAlert() {
  const ok = saveState(state);
  if (ok === false) storageSaveFailed = true;
  else if (ok === true && storageSaveFailed) storageSaveFailed = false;
  renderStorageAlert();
  return ok;
}

/** Coalesce expensive full re-renders (exhaustive search + swap reverse-lookup) during OCR batches. */
function scheduleHeavyRender(delay = 250) {
  if (heavyRenderTimer) clearTimeout(heavyRenderTimer);
  heavyRenderTimer = setTimeout(() => {
    heavyRenderTimer = null;
    renderAll();
  }, delay);
}

function flushHeavyRender() {
  if (!heavyRenderTimer) return;
  clearTimeout(heavyRenderTimer);
  heavyRenderTimer = null;
  renderAll();
}

function persistAndRender() {
  revalidateAllDiscs();
  saveStateWithAlert();
  renderAll();
}

function renderTopConditions() {
  const selWeapon = document.getElementById('sel-weapon');
  const selRef = document.getElementById('sel-refinement');
  const selSet4 = document.getElementById('sel-set4');
  const selSet2 = document.getElementById('sel-set2');

  selWeapon.value = state.options.weaponId;
  const weapon = (getActiveAgentCfg()?.weapons || []).find((w) => w.id === state.options.weaponId);
  if (weapon?.hasRefinement) {
    selRef.classList.remove('hidden');
    const currentRefinement = String(state.options.refinement || 1);
    selRef.innerHTML = [1, 2, 3, 4, 5]
      .map(
        (n) =>
          `<option value="${n}" ${String(n) === currentRefinement ? 'selected' : ''}>${escapeHtml(t('topbar.refinement', { n }))}</option>`
      )
      .join('');
    selRef.value = currentRefinement;
  } else {
    selRef.classList.add('hidden');
  }

  selSet4.value = state.options.set4Id;
  selSet2.value = state.options.set2Id;

  const targetOutCr = computeTargetOutCritRate(state.options, getActiveAgentCfg(), DISCS_CONFIG);
  const targetOutCrText = fmtPct(targetOutCr, 1);
  document.getElementById('target-cr-value').textContent = targetOutCrText;
  const tooltipVal = document.getElementById('target-cr-tooltip-val');
  if (tooltipVal) tooltipVal.textContent = targetOutCrText;
  const targetCrLabelEl = document.getElementById('target-cr-tooltip-label');
  const archKey = getActiveAgentCfg()?.archetype || 'sharp';
  if (targetCrLabelEl) {
    targetCrLabelEl.textContent = archKey === 'sharp' ? t('topbar.targetCr') : t('topbar.targetCrGeneric');
  }

  const set4Name = getSetName(state.options.set4Id);
  const weaponName = getWeaponName(weapon);
  let noteText = t('topbar.targetNote', { set: set4Name, weapon: weaponName });
  if (archKey === 'sharp' && state.options.set4Id === '34200') {
    noteText += `｜${t('topbar.needInitialDef')}`;
  }
  document.getElementById('target-cr-note').textContent = noteText;

  const dupAlert = document.getElementById('duplicate-set-alert');
  if (dupAlert) {
    const isDuplicateSet =
      Boolean(state.options.set2Id) &&
      state.options.set2Id !== 'auto' &&
      state.options.set2Id === state.options.set4Id;
    if (isDuplicateSet) {
      dupAlert.textContent = t('topbar.dupSet', { set: set4Name });
      dupAlert.classList.remove('hidden');
    } else {
      dupAlert.textContent = '';
      dupAlert.classList.add('hidden');
    }
  }
}

function getAgentDisplayName(agentCfg) {
  const termName = getTermAgent(agentCfg?.agent?.id);
  if (termName) return termName;
  return agentCfg?.agent?.name || agentCfg?.agent?.slug || '';
}

function getArchetypeLabel(archetype, agentCfg = null) {
  if (archetype && hasUi(`archetypes.${archetype}`)) return t(`archetypes.${archetype}`);
  return agentCfg?.agent?.specialty || archetype || '';
}

const ARCHETYPE_GROUP_ORDER = ['sharp', 'direct', 'sheer'];
let openAgentGroupArch = null;

function closeAgentPopover({ restoreFocus = false } = {}) {
  const prevArch = openAgentGroupArch;
  if (openAgentGroupArch === null) return;
  openAgentGroupArch = null;
  renderAgentSwitcher();
  if (restoreFocus && prevArch) {
    document.querySelector(`#agent-switcher [data-arch-trigger="${prevArch}"]`)?.focus();
  }
}

function toggleAgentPopover(arch) {
  if (!arch) return;
  openAgentGroupArch = openAgentGroupArch === arch ? null : arch;
  if (openAgentGroupArch !== null) closeLangMenu();
  renderAgentSwitcher();
}

function renderAgentSwitcher() {
  const nav = document.getElementById('agent-switcher');
  if (!nav || !REGISTRY) return;
  const entries = REGISTRY.agents || [];
  const groups = ARCHETYPE_GROUP_ORDER
    .map((arch) => ({
      arch,
      entries: entries.filter((e) => (e.archetype || AGENT_CONFIGS[e.id]?.archetype) === arch),
    }))
    .filter((g) => g.entries.length > 0);

  const activeCfg = getActiveAgentCfg();
  const activeArch = activeCfg?.archetype || activeCfg?.agent?.archetype;

  nav.innerHTML = groups
    .map((g) => {
      const groupLabel = getArchetypeLabel(g.arch);
      const isActiveGroup = g.arch === activeArch;
      const isOpen = openAgentGroupArch === g.arch;

      let activeInlineHtml = '';
      if (isActiveGroup && activeCfg) {
        const activeName = getAgentDisplayName(activeCfg);
        const activeAvatarUrl = agentAvatarSrc(activeCfg);
        const activeInitial = activeName ? activeName.slice(0, 1) : '?';
        activeInlineHtml = `
          <span class="agent-avatar-wrap">
            <img class="agent-avatar" src="${escapeHtml(activeAvatarUrl)}" alt="" loading="lazy" onerror="this.parentElement.classList.add('is-fallback')" />
            <span class="agent-avatar-fallback" aria-hidden="true">${escapeHtml(activeInitial)}</span>
          </span>
          <span class="agent-switch-name">${escapeHtml(activeName)}</span>`;
      }

      const buttonsHtml = g.entries
        .map((entry) => {
          const cfg = AGENT_CONFIGS[entry.id];
          const name = getAgentDisplayName(cfg);
          const isActive = state.activeAgentId === entry.id;
          const avatarUrl = agentAvatarSrc(cfg);
          const initial = name ? name.slice(0, 1) : '?';
          return `<button type="button" class="agent-switch-btn${isActive ? ' is-active' : ''}" role="menuitemradio" aria-checked="${isActive ? 'true' : 'false'}" data-agent-id="${escapeHtml(entry.id)}">
            <span class="agent-avatar-wrap">
              <img class="agent-avatar" src="${escapeHtml(avatarUrl)}" alt="${escapeHtml(name)}" loading="lazy" onerror="this.parentElement.classList.add('is-fallback')" />
              <span class="agent-avatar-fallback" aria-hidden="true">${escapeHtml(initial)}</span>
            </span>
            <span class="agent-switch-name">${escapeHtml(name)}</span>
          </button>`;
        })
        .join('');

      return `<div class="agent-group" data-archetype="${escapeHtml(g.arch)}">
        <button type="button" class="agent-group-trigger${isActiveGroup ? ' is-active-group' : ''}${isOpen ? ' is-open' : ''}" data-arch-trigger="${escapeHtml(g.arch)}" aria-haspopup="menu" aria-expanded="${isOpen ? 'true' : 'false'}">
          <span class="agent-group-label">${escapeHtml(groupLabel)}</span>${activeInlineHtml}
          <span class="agent-group-caret" aria-hidden="true">▾</span>
        </button>
        <div class="agent-popover${isOpen ? '' : ' hidden'}" role="menu" data-arch-menu="${escapeHtml(g.arch)}">
          ${buttonsHtml}
        </div>
      </div>`;
    })
    .join('');

  const pill = document.querySelector('.agent-pill');
  if (pill && activeCfg) {
    const specialty = getArchetypeLabel(activeCfg.archetype || activeCfg.agent?.archetype, activeCfg);
    const level = activeCfg.agent?.level ?? 60;
    pill.textContent = isChineseUiLang()
      ? `S 級${specialty} · Lv.${level}`
      : `S · ${specialty} · Lv.${level}`;
  }
}

function renderTeammateControls() {
  const container = document.getElementById('teammate-controls');
  const agentCfg = getActiveAgentCfg();
  if (!container || !agentCfg) return;
  const agentOptions = agentCfg.agentOptions || [];
  const teammates = agentCfg.teammates || [];
  const opts = getActiveOptions();
  const agOptState = opts.agentOptions || {};
  const tmState = opts.teammates || {};

  if (agentOptions.length === 0 && teammates.length === 0) {
    container.innerHTML = '';
    return;
  }

  const agentOptsHtml = agentOptions.length > 0
    ? `<div class="teammate-group">${agentOptions
        .map((opt) => {
          const optLabel = opt.labelKey && hasUi(opt.labelKey) ? t(opt.labelKey) : (opt.name || opt.id);
          const checked = agOptState[opt.id] ? 'checked' : '';
          const titleAttr = opt.note ? ` title="${escapeHtml(opt.note)}"` : '';
          return `<label class="inline-check"${titleAttr}><input type="checkbox" data-agent-opt="${escapeHtml(opt.id)}" ${checked} /><span>${escapeHtml(optLabel)}</span></label>`;
        })
        .join('')}</div>`
    : '';

  const teammatesHtml = teammates
    .map((tm) => {
      const cur = tmState[tm.id] || { enabled: false, subOptions: {} };
      const subState = cur.subOptions || {};
      const tmLabel = tm.agentId
        ? (getTermAgent(tm.agentId) || tm.name || tm.id)
        : (tm.nameKey && hasUi(tm.nameKey) ? t(tm.nameKey) : tm.name || tm.id);
      const subsHtml = (tm.subOptions || [])
        .map((sub) => {
          const base = sub.labelKey && hasUi(sub.labelKey) ? t(sub.labelKey) : (sub.name || sub.id);
          const weaponName = sub.weaponId ? getTermWeapon(sub.weaponId) : '';
          const subLabel =
            sub.weaponId && weaponName && weaponName !== String(sub.weaponId)
              ? `${base} · ${weaponName}`
              : base;
          const checked = subState[sub.id] ? 'checked' : '';
          const disabled = cur.enabled ? '' : 'disabled';
          return `<label class="inline-check"><input type="checkbox" data-tm-id="${escapeHtml(tm.id)}" data-tm-sub="${escapeHtml(sub.id)}" ${checked} ${disabled} /><span>${escapeHtml(subLabel)}</span></label>`;
        })
        .join('');
      return `<div class="teammate-group">
        <label class="inline-check"><input type="checkbox" data-tm-id="${escapeHtml(tm.id)}" data-tm-main="1" ${cur.enabled ? 'checked' : ''} /><span>${escapeHtml(tmLabel)}</span></label>
        ${subsHtml}
      </div>`;
    })
    .join('');

  container.innerHTML = `${agentOptsHtml}${teammatesHtml}`;
}

function switchActiveAgent(agentId) {
  if (!AGENT_CONFIGS[agentId] || state.activeAgentId === agentId) return;
  openAgentGroupArch = null;
  state.activeAgentId = agentId;
  lastSearchSig = null;
  lastSearchRes = null;
  lastSwapSig = null;
  lastSwapCache = null;
  saveStateWithAlert();
  renderAgentSwitcher();
  populateConditionSelects();
  renderTeammateControls();
  renderAll();
}

function populateConditionSelects() {
  const agentCfg = getActiveAgentCfg();
  if (!agentCfg || !DISCS_CONFIG) return;

  const selWeapon = document.getElementById('sel-weapon');
  selWeapon.innerHTML = (agentCfg.weapons || [])
    .map((w) => `<option value="${escapeHtml(w.id)}">${escapeHtml(getWeaponName(w))}</option>`)
    .join('');

  const selSet4 = document.getElementById('sel-set4');
  const fourPieceIds = (agentCfg.fourPieceOptions || []).map(normalizeSetOptionId).filter(Boolean);
  selSet4.innerHTML = fourPieceIds
    .map((id) => `<option value="${escapeHtml(id)}">${escapeHtml(getSetName(id))}</option>`)
    .join('');

  const selSet2 = document.getElementById('sel-set2');
  const rawTwo = Array.isArray(agentCfg.twoPieceOptions) ? agentCfg.twoPieceOptions : ['31000'];
  const twoPieceIds = rawTwo.map(normalizeSetOptionId).filter(Boolean);
  const twoPieceSets = twoPieceIds
    .map((id) => (DISCS_CONFIG.discSets || []).find((s) => s.id === id))
    .filter(Boolean);
  selSet2.innerHTML =
    `<option value="auto">${escapeHtml(t('topbar.autoSet2'))}</option>` +
    twoPieceSets
      .map((s) => {
        const desc = s.twoPiece?.label ? `（${setTwoPieceSummary(s.id, s.twoPiece.label)}）` : '';
        return `<option value="${escapeHtml(s.id)}">${escapeHtml(getSetName(s.id))}${escapeHtml(desc)}</option>`;
      })
      .join('');
}

function setTwoPieceSummary(setId, fallbackLabel) {
  if (hasUi(`setSummary.2_${setId}`)) return getSetTwoPieceSummary(setId);
  return fallbackLabel;
}

function setFourPieceSummary(setId, fallbackLabel) {
  if (hasUi(`setSummary.4_${setId}`)) return getSetFourPieceSummary(setId);
  return fallbackLabel;
}

function renderSlotTabs() {
  const counts = { all: state.discs.length, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 };
  for (const d of state.discs) {
    if (d.slot >= 1 && d.slot <= 6) counts[d.slot] += 1;
  }

  const tabsEl = document.getElementById('slot-tabs');
  const tabs = [
    { key: 'all', label: t('common.all', { count: counts.all }) },
    ...[1, 2, 3, 4, 5, 6].map((s) => ({ key: String(s), label: t('common.slotTab', { n: s, count: counts[s] }) })),
  ];
  tabsEl.innerHTML = tabs
    .map(
      (tab) =>
        `<button type="button" class="tab-btn ${state.activeSlotTab === tab.key ? 'active' : ''}" data-slot-tab="${tab.key}">${escapeHtml(tab.label)}</button>`
    )
    .join('');

  const invTitle = document.getElementById('inventory-title');
  if (invTitle) invTitle.textContent = t('drawer.inventoryTitle', { count: state.discs.length });
  const eqIds = getActiveEquippedIds();
  const equippedCount = [1, 2, 3, 4, 5, 6].filter((s) => {
    const id = eqIds[String(s)];
    return id && state.discs.some((d) => d.id === id && d.slot === s && d.validation?.status !== 'pending_review');
  }).length;
  document.getElementById('equipped-summary').textContent = t('common.equippedSummary', { count: equippedCount });
}

function buildMainStatOptionsHtml(slot, selectedType) {
  const allowed = CONFIG.slotMainStats?.[String(slot)]?.allowed || Object.keys(CONFIG.stats);
  return allowed
    .map(
      (k) =>
        `<option value="${escapeHtml(k)}" ${k === selectedType ? 'selected' : ''}>${escapeHtml(statLabel(k))}</option>`
    )
    .join('');
}

function buildSubstatOptionsHtml(selectedType) {
  const keys = Object.keys(CONFIG.substatRolls.S);
  return (
    `<option value="">${escapeHtml(t('common.none'))}</option>` +
    keys
      .map(
        (k) =>
          `<option value="${escapeHtml(k)}" ${k === selectedType ? 'selected' : ''}>${escapeHtml(statLabel(k))}</option>`
      )
      .join('')
  );
}

function getSubstatInputBounds(type) {
  const step = CONFIG?.substatRolls?.S?.[type];
  if (!Number.isFinite(step) || step <= 0) {
    return { step: '0.1', min: '', max: '' };
  }
  return {
    step: String(step),
    min: String(step),
    max: String(Number((step * 6).toFixed(1))),
  };
}

function applySubstatInputBounds(inputEl, type, { snapDefault = false } = {}) {
  if (!inputEl) return;
  const bounds = getSubstatInputBounds(type);
  inputEl.step = bounds.step;
  if (bounds.min) inputEl.min = bounds.min;
  else inputEl.removeAttribute('min');
  if (bounds.max) inputEl.max = bounds.max;
  else inputEl.removeAttribute('max');

  if (!type) {
    inputEl.value = '';
    return;
  }
  const step = Number(bounds.step);
  if (!snapDefault || !Number.isFinite(step) || step <= 0) return;

  const cur = Number(inputEl.value);
  const tol = CONFIG?.validation?.substatStepTolerance ?? 0.05;
  const nearest = Number.isFinite(cur) && cur > 0 ? Math.round(cur / step) : 0;
  const isLegal = nearest >= 1 && nearest <= 6 && Math.abs(cur - nearest * step) <= tol;
  if (!inputEl.value || !isLegal) {
    inputEl.value = String(step);
  }
}

function snapSubstatInputValue(inputEl, type, { onlyFloatNoise = false } = {}) {
  if (!inputEl || !type) return;
  const step = CONFIG?.substatRolls?.S?.[type];
  if (!Number.isFinite(step) || step <= 0) return;
  const rawStr = String(inputEl.value ?? '').trim();
  if (!rawStr) return;
  if (onlyFloatNoise) {
    const dotIdx = rawStr.indexOf('.');
    if (dotIdx === -1 || rawStr.length - dotIdx - 1 <= 2) return;
  }
  const num = Number(rawStr);
  if (!Number.isFinite(num) || num <= 0) return;
  const rolls = Math.max(1, Math.min(6, Math.round(num / step)));
  inputEl.value = String(Number((rolls * step).toFixed(1)));
}

function buildSetOptionsHtml(selectedSetId) {
  return (
    `<option value="">${escapeHtml(t('common.selectSet'))}</option>` +
    CONFIG.discSets
      .map(
        (s) =>
          `<option value="${escapeHtml(s.id)}" ${s.id === selectedSetId ? 'selected' : ''}>${escapeHtml(getSetName(s.id))}</option>`
      )
      .join('')
  );
}

const MAIN_STAT_PRIORITY = {
  4: ['crit_rate', 'crit_dmg', 'def_pct', 'atk_pct', 'hp_pct', 'anomaly_prof'],
  5: ['fire_dmg', 'elec_dmg', 'ice_dmg', 'wind_dmg', 'phys_dmg', 'ether_dmg', 'pen_ratio', 'def_pct', 'atk_pct', 'hp_pct', 'other_elem_dmg'],
  6: ['def_pct', 'atk_pct', 'hp_pct', 'impact', 'anomaly_mastery', 'energy_regen'],
};

function getEffectiveSubstatsForActiveAgent() {
  const cfg = getActiveAgentCfg();
  if (Array.isArray(cfg?.substatPriority) && cfg.substatPriority.length > 0) {
    return cfg.substatPriority;
  }
  const archKey = cfg?.archetype || 'sharp';
  if (archKey === 'direct') return ['crit_rate', 'crit_dmg', 'atk_pct', 'atk_flat', 'pen_flat'];
  if (archKey === 'sheer') return ['crit_rate', 'crit_dmg', 'hp_pct', 'atk_pct', 'hp_flat'];
  return ['crit_rate', 'crit_dmg', 'def_pct', 'def_flat', 'pen_flat'];
}

function getOtherSubstatsForActiveAgent() {
  const effSet = new Set(getEffectiveSubstatsForActiveAgent());
  return Object.keys(CONFIG?.substatRolls?.S || {}).filter((k) => !effSet.has(k));
}

function getQuickSetIds() {
  const cfg = getActiveAgentCfg();
  const ordered = [
    ...(cfg?.fourPieceOptions || []).map(normalizeSetOptionId),
    ...(cfg?.twoPieceOptions || []).map(normalizeSetOptionId),
  ].filter(Boolean);
  return [...new Set(ordered)].filter((id) => CONFIG.discSets.some((s) => s.id === id));
}

function getOrderedMainStats(slot) {
  const allowed = CONFIG.slotMainStats[String(slot)]?.allowed || [];
  const activeCfg = getActiveAgentCfg();
  const rec = activeCfg?.recommendedMainStats?.[String(slot)] || [];
  const elemKey = slot === 5 ? activeCfg?.agent?.elementKey : null;
  const elemPrefix = elemKey ? [`${elemKey}_dmg`] : [];
  const prio = [...elemPrefix, ...rec, ...(MAIN_STAT_PRIORITY[slot] || [])];
  if (prio.length === 0) return [...allowed];
  return [...allowed].sort((a, b) => {
    const ia = prio.indexOf(a);
    const ib = prio.indexOf(b);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });
}

function getDefaultMainForSlot(slot) {
  const ordered = getOrderedMainStats(slot);
  const type = ordered[0] || '';
  const val = CONFIG.slotMainStats[String(slot)]?.s15Values?.[type];
  return { type, value: val ?? '' };
}

function inferSubstatRolls(type, value) {
  const step = CONFIG?.substatRolls?.S?.[type];
  const num = Number(value);
  if (!Number.isFinite(step) || step <= 0 || !Number.isFinite(num) || num <= 0) return null;
  const rolls = Math.round(num / step);
  const tol = CONFIG?.validation?.substatStepTolerance ?? 0.05;
  if (rolls >= 1 && rolls <= 6 && Math.abs(num - rolls * step) <= tol) return rolls;
  return null;
}

function computeSubstatStepValue(type, rolls) {
  const step = CONFIG?.substatRolls?.S?.[type];
  if (!Number.isFinite(step) || step <= 0) return 0;
  const raw = rolls * step;
  return Number.isInteger(step) ? Math.round(raw) : Number(raw.toFixed(1));
}

function createDefaultManualDraft(overrides = {}) {
  const slot = overrides.slot ?? (state.activeSlotTab === 'all' ? 1 : Number(state.activeSlotTab));
  const defMain = getDefaultMainForSlot(slot);
  const cfg = getActiveAgentCfg();
  const defaultFour = normalizeSetOptionId(cfg?.fourPieceOptions?.[0]);
  return {
    setId: overrides.setId ?? (state.options.set4Id || defaultFour || '34300'),
    slot,
    level: 15,
    mainType: defMain.type,
    mainValue: defMain.value,
    substats: [],
    showAdvanced: false,
  };
}

function createEditDraftFromDisc(disc) {
  const slot = disc.slot >= 1 && disc.slot <= 6 ? disc.slot : 1;
  const level = Number.isInteger(disc.level) && disc.level >= 0 && disc.level <= 15 ? disc.level : 15;
  const allowed = CONFIG.slotMainStats[String(slot)]?.allowed || [];
  const rawMainType = disc.mainStat?.type || '';
  const mainType = allowed.includes(rawMainType) ? rawMainType : getDefaultMainForSlot(slot).type;
  const expectedMainVal = CONFIG.slotMainStats[String(slot)]?.s15Values?.[mainType];
  const mainValue = Number.isFinite(disc.mainStat?.value) ? disc.mainStat.value : expectedMainVal ?? '';

  let hasCustomVal =
    level !== 15 ||
    (Number.isFinite(expectedMainVal) && Number.isFinite(Number(mainValue)) && Math.abs(Number(mainValue) - expectedMainVal) > 0.1);

  const substats = (disc.substats || [])
    .slice(0, 4)
    .filter((s) => s?.type && CONFIG.substatRolls.S[s.type])
    .map((s) => {
      const rolls = inferSubstatRolls(s.type, s.value);
      if (rolls === null) hasCustomVal = true;
      return { type: s.type, rolls, value: s.value ?? '' };
    });

  return {
    setId: disc.setId || '',
    slot,
    level,
    mainType,
    mainValue,
    substats,
    showAdvanced: hasCustomVal,
  };
}

function ensureEditDraft(disc) {
  if (state.editDraftDiscId !== disc.id || !state.editDraft) {
    state.editDraftDiscId = disc.id;
    state.editDraft = createEditDraftFromDisc(disc);
  }
  return state.editDraft;
}

function applyKioskAction(draft, action, payload = {}) {
  if (!draft) return;
  if (action === 'setId') {
    draft.setId = String(payload.value || '');
    return;
  }
  if (action === 'slot') {
    const slot = Number(payload.value);
    if (!(slot >= 1 && slot <= 6)) return;
    draft.slot = slot;
    const allowed = CONFIG.slotMainStats[String(slot)]?.allowed || [];
    if (!allowed.includes(draft.mainType)) {
      const def = getDefaultMainForSlot(slot);
      draft.mainType = def.type;
      draft.mainValue = def.value;
    } else {
      const s15 = CONFIG.slotMainStats[String(slot)]?.s15Values?.[draft.mainType];
      if (s15 !== undefined && draft.level === 15) draft.mainValue = s15;
    }
    draft.substats = draft.substats.filter((s) => s.type !== draft.mainType);
    return;
  }
  if (action === 'mainType') {
    const type = String(payload.value || '');
    draft.mainType = type;
    const s15 = CONFIG.slotMainStats[String(draft.slot)]?.s15Values?.[type];
    if (s15 !== undefined) draft.mainValue = s15;
    draft.substats = draft.substats.filter((s) => s.type !== type);
    return;
  }
  if (action === 'toggleSub') {
    const type = String(payload.value || '');
    if (!type || type === draft.mainType) return;
    const existIdx = draft.substats.findIndex((s) => s.type === type);
    if (existIdx !== -1) {
      draft.substats.splice(existIdx, 1);
      return;
    }
    if (draft.substats.length >= 4) return;
    draft.substats.push({
      type,
      rolls: 1,
      value: computeSubstatStepValue(type, 1),
    });
    return;
  }
  if (action === 'setRoll') {
    const idx = Number(payload.idx);
    const rolls = Number(payload.rolls);
    const item = draft.substats[idx];
    if (!item || !(rolls >= 1 && rolls <= 6)) return;
    item.rolls = rolls;
    item.value = computeSubstatStepValue(item.type, rolls);
    return;
  }
  if (action === 'removeSub') {
    const idx = Number(payload.idx);
    if (idx >= 0 && idx < draft.substats.length) {
      draft.substats.splice(idx, 1);
    }
    return;
  }
  if (action === 'toggleAdvanced') {
    draft.showAdvanced = !draft.showAdvanced;
    return;
  }
  if (action === 'setLevel') {
    const lv = Math.max(0, Math.min(15, Math.trunc(Number(payload.value) || 0)));
    draft.level = lv;
    if (lv === 15) {
      const s15 = CONFIG.slotMainStats[String(draft.slot)]?.s15Values?.[draft.mainType];
      if (s15 !== undefined) draft.mainValue = s15;
    }
    return;
  }
  if (action === 'setMainValue') {
    const val = Number(payload.value);
    draft.mainValue = Number.isFinite(val) ? val : '';
    return;
  }
  if (action === 'setSubValue') {
    const idx = Number(payload.idx);
    const item = draft.substats[idx];
    if (!item) return;
    const val = Number(payload.value);
    item.value = Number.isFinite(val) ? val : '';
    item.rolls = inferSubstatRolls(item.type, val);
  }
}

function buildDiscRawFromDraft(draft, origDisc = null) {
  const substats = (draft.substats || [])
    .filter((s) => s.type && Number.isFinite(Number(s.value)) && Number(s.value) > 0)
    .map((s) => ({ type: s.type, value: Number(s.value) }));

  const base = origDisc
    ? {
        ...origDisc,
        isDisc: true,
        source: 'manual',
        note: '',
      }
    : {
        isDisc: true,
        rank: 'S',
        source: 'manual',
      };

  return {
    ...base,
    setId: draft.setId || '',
    slot: Number(draft.slot),
    level: Number.isFinite(Number(draft.level)) ? Number(draft.level) : 15,
    mainStat: {
      type: draft.mainType,
      value: Number(draft.mainValue),
    },
    substats,
  };
}

function renderDiscKioskHtml(draft, { mode, disc = null, issues = {}, previewUrl = null, feedback = '' } = {}) {
  const quickSets = getQuickSetIds();
  const effectiveSubstats = getEffectiveSubstatsForActiveAgent();
  const effectiveSubstatSet = new Set(effectiveSubstats);
  const otherSubstats = getOtherSubstatsForActiveAgent();
  const isFixedSlot = draft.slot >= 1 && draft.slot <= 3;
  const orderedMains = getOrderedMainStats(draft.slot);
  const pickedTypes = new Set(draft.substats.map((s) => s.type));
  const atMaxSubs = draft.substats.length >= 4;
  const maxUpgrades = Math.floor((Number(draft.level) || 0) / 3);
  const usedUpgrades = draft.substats.reduce((sum, s) => sum + Math.max(0, (s.rolls ?? 1) - 1), 0);
  const isOverUpgrades = usedUpgrades > maxUpgrades;
  const subIssueSet = new Set(issues.substats || []);

  const renderSubMenuChip = (statType, isEffective) => {
    const isActive = pickedTypes.has(statType);
    const isConflict = statType === draft.mainType;
    const isDisabled = isConflict || (!isActive && atMaxSubs);
    const step = CONFIG.substatRolls.S[statType];
    const stepStr = formatStatValue(statType, step);
    return `<button type="button" class="kiosk-chip ${isEffective ? 'is-effective' : 'is-other'} ${isActive ? 'is-active' : ''}" data-kiosk-action="toggleSub" data-kiosk-val="${escapeHtml(statType)}" ${isDisabled ? 'disabled' : ''} title="+${escapeHtml(stepStr)}">${escapeHtml(statLabel(statType))}</button>`;
  };

  const previewHtml =
    mode === 'edit' && previewUrl
      ? `<div class="ocr-source-preview">
          <div class="ocr-source-preview-head">${escapeHtml(t('ocr.sourceImageTitle'))}</div>
          <button type="button" class="ocr-source-thumb-btn" data-zoom-src="${escapeHtml(previewUrl)}" title="${escapeHtml(t('ocr.sourceImageTitle'))}">
            <img src="${escapeHtml(previewUrl)}" alt="${escapeHtml(t('ocr.sourceImageAlt'))}">
          </button>
        </div>`
      : '';

  const mainSectionHtml = isFixedSlot
    ? `<div class="kiosk-fixed-main">
        <span>${escapeHtml(statLabel(draft.mainType))}</span>
        <span class="kiosk-fixed-val">${escapeHtml(formatStatValue(draft.mainType, draft.mainValue))}</span>
        <span class="muted">${escapeHtml(t('drawer.fixedMainNote'))}</span>
      </div>`
    : `<div class="kiosk-chips ${issues.mainStat ? 'field-error' : ''}">
        ${orderedMains
          .map((mType) => {
            const isActive = draft.mainType === mType;
            const s15 = CONFIG.slotMainStats[String(draft.slot)]?.s15Values?.[mType];
            const valHint = s15 !== undefined ? ` ${formatStatValue(mType, s15)}` : '';
            return `<button type="button" class="kiosk-chip ${isActive ? 'is-active' : ''}" data-kiosk-action="mainType" data-kiosk-val="${escapeHtml(mType)}">${escapeHtml(statLabel(mType))}${escapeHtml(valHint)}</button>`;
          })
          .join('')}
      </div>`;

  const advancedHtml = draft.showAdvanced
    ? `<div class="kiosk-advanced-box editor-grid">
        <div class="field-group">
          <label>${escapeHtml(t('drawer.levelRange'))}</label>
          <input type="number" min="0" max="15" step="1" data-kiosk-input="level" class="${issues.level ? 'field-error' : ''}" value="${escapeHtml(draft.level)}">
        </div>
        <div class="field-group">
          <label>${escapeHtml(t('drawer.mainStatValue'))}</label>
          <input type="number" step="0.1" data-kiosk-input="mainValue" class="${issues.mainStat ? 'field-error' : ''}" value="${escapeHtml(draft.mainValue)}">
        </div>
      </div>`
    : '';

  const pickedRowsHtml =
    draft.substats.length === 0
      ? `<div class="kiosk-picked-empty">${escapeHtml(t('drawer.subPickedEmpty'))}</div>`
      : draft.substats
          .map((sub, idx) => {
            const isEff = effectiveSubstatSet.has(sub.type);
            const bounds = getSubstatInputBounds(sub.type);
            const hasErr = subIssueSet.has(idx);
            return `<div class="kiosk-picked-row ${isEff ? 'is-effective' : ''} ${hasErr ? 'field-error' : ''}">
              <div class="kiosk-picked-top">
                <span class="kiosk-picked-name">${escapeHtml(statLabel(sub.type))}</span>
                <div class="kiosk-picked-right">
                  ${
                    draft.showAdvanced
                      ? `<input type="number" class="kiosk-picked-custom" data-kiosk-sub-val="${idx}" step="${bounds.step}" ${bounds.min ? `min="${bounds.min}"` : ''} ${bounds.max ? `max="${bounds.max}"` : ''} value="${escapeHtml(sub.value)}">`
                      : `<span class="kiosk-picked-val">${escapeHtml(formatStatValue(sub.type, sub.value))}</span>`
                  }
                  <button type="button" class="kiosk-picked-remove" data-kiosk-action="removeSub" data-kiosk-idx="${idx}" title="${escapeHtml(t('drawer.clearSub'))}">✕</button>
                </div>
              </div>
              <div class="kiosk-roll-group">
                ${[0, 1, 2, 3, 4, 5]
                  .map((up) => {
                    const rolls = up + 1;
                    const active = sub.rolls === rolls;
                    const stepVal = formatStatValue(sub.type, computeSubstatStepValue(sub.type, rolls));
                    return `<button type="button" class="kiosk-roll-btn ${active ? 'is-active' : ''}" data-kiosk-action="setRoll" data-kiosk-idx="${idx}" data-kiosk-rolls="${rolls}" title="${escapeHtml(stepVal)}">+${up}</button>`;
                  })
                  .join('')}
              </div>
            </div>`;
          })
          .join('');

  const actionsHtml =
    mode === 'manual'
      ? `${feedback ? `<div class="kiosk-feedback">${escapeHtml(feedback)}</div>` : ''}
        <div class="inline-row">
          <button type="button" class="btn btn-sm btn-primary" data-manual-submit="next">${escapeHtml(t('drawer.addAndNext'))}</button>
          <button type="button" class="btn btn-sm" data-manual-submit="close">${escapeHtml(t('common.add'))}</button>
          <button type="button" class="btn btn-sm" data-manual-cancel="1">${escapeHtml(t('common.cancel'))}</button>
        </div>`
      : `<div class="inline-row">
          <button type="button" class="btn btn-sm btn-primary" data-save-disc="${escapeHtml(disc.id)}">${escapeHtml(t('common.save'))}</button>
          <button type="button" class="btn btn-sm" data-rescan-pick="${escapeHtml(disc.id)}">${escapeHtml(t('common.rescanChange'))}</button>
          <button type="button" class="btn btn-sm" data-cancel-edit="${escapeHtml(disc.id)}">${escapeHtml(t('common.collapse'))}</button>
        </div>
        ${
          Array.isArray(disc?.ocrRawRows) && disc.ocrRawRows.length > 0
            ? `<details class="ocr-raw-details" style="margin-top:4px;">
                <summary class="muted" style="cursor:pointer;">${escapeHtml(t('common.viewOcrRaw', { count: disc.ocrRawRows.length }))}</summary>
                <pre style="margin:6px 0 0;padding:8px;border-radius:6px;background:var(--surface);border:1px solid var(--border);font-family:var(--mono);font-size:0.75rem;white-space:pre-wrap;word-break:break-word;">${escapeHtml(disc.ocrRawRows.join('\n'))}</pre>
              </details>`
            : ''
        }`;

  return `
    <div class="kiosk-form" data-kiosk-mode="${escapeHtml(mode)}">
      ${previewHtml}

      <div class="kiosk-section">
        <div class="kiosk-section-head">
          <strong>${escapeHtml(t('drawer.set'))} · ${escapeHtml(t('drawer.quickSetLabel'))}</strong>
          <button type="button" class="kiosk-adv-toggle ${draft.showAdvanced ? 'is-open' : ''}" data-kiosk-action="toggleAdvanced">Lv.${escapeHtml(draft.level)} · ${escapeHtml(t('drawer.advancedToggle'))}</button>
        </div>
        <div class="kiosk-chips">
          ${quickSets
            .map(
              (setId) =>
                `<button type="button" class="kiosk-chip ${draft.setId === setId ? 'is-active' : ''}" data-kiosk-action="setId" data-kiosk-val="${escapeHtml(setId)}">${escapeHtml(getSetName(setId))}</button>`
            )
            .join('')}
        </div>
        <select class="kiosk-set-select ${issues.set ? 'field-error' : ''}" data-kiosk-select="setId" aria-label="${escapeHtml(t('drawer.allSetsPlaceholder'))}">
          ${buildSetOptionsHtml(draft.setId)}
        </select>
      </div>

      <div class="kiosk-section">
        <div class="kiosk-section-head">
          <strong>${escapeHtml(t('drawer.slot'))}</strong>
        </div>
        <div class="kiosk-slot-bar ${issues.slot ? 'field-error' : ''}">
          ${[1, 2, 3, 4, 5, 6]
            .map(
              (s) =>
                `<button type="button" class="kiosk-chip kiosk-slot-btn ${draft.slot === s ? 'is-active' : ''}" data-kiosk-action="slot" data-kiosk-val="${s}">${escapeHtml(t('common.slotShort', { n: s }))}</button>`
            )
            .join('')}
        </div>
      </div>

      <div class="kiosk-section">
        <div class="kiosk-section-head">
          <strong>${escapeHtml(t('drawer.mainStat'))}</strong>
        </div>
        ${mainSectionHtml}
      </div>

      ${advancedHtml}

      <div class="kiosk-section">
        <div class="kiosk-section-head">
          <strong>${escapeHtml(t('drawer.subGroupEffective'))}</strong>
          <span class="kiosk-rolls-counter ${isOverUpgrades ? 'is-over' : ''}">${escapeHtml(
            isOverUpgrades
              ? t('drawer.subRollsOver', { used: usedUpgrades, max: maxUpgrades })
              : t('drawer.subRollsCounter', { used: usedUpgrades, max: maxUpgrades })
          )}</span>
        </div>
        <div class="kiosk-chips">
          ${effectiveSubstats.map((st) => renderSubMenuChip(st, true)).join('')}
        </div>
        <div class="kiosk-sub-group-label">${escapeHtml(t('drawer.subGroupOther'))}</div>
        <div class="kiosk-chips">
          ${otherSubstats.map((st) => renderSubMenuChip(st, false)).join('')}
        </div>
        <div class="kiosk-picked-list">
          ${pickedRowsHtml}
        </div>
      </div>

      ${actionsHtml}
    </div>
  `;
}

function renderDiscEditorHtml(disc) {
  const v = disc.validation || {};
  const issues = v.fieldIssues || {};
  const draft = ensureEditDraft(disc);
  const previewUrl = getSessionPreviewUrl(disc.id);

  return `
    <div class="disc-editor" data-editor-id="${escapeHtml(disc.id)}">
      ${renderDiscKioskHtml(draft, { mode: 'edit', disc, issues, previewUrl })}
    </div>
  `;
}

function isDiscEquippedByAgent(disc, agentId = state.activeAgentId) {
  if (!disc?.id || !disc?.slot) return false;
  return state.agentStates?.[agentId]?.equippedIds?.[String(disc.slot)] === disc.id;
}

function getEquippedElsewhereAgents(disc) {
  if (!disc?.id || !disc?.slot) return [];
  const names = [];
  for (const [agId, agState] of Object.entries(state.agentStates || {})) {
    if (agId === state.activeAgentId) continue;
    if (agState?.equippedIds?.[String(disc.slot)] === disc.id) {
      const cfg = AGENT_CONFIGS[agId];
      names.push(getAgentDisplayName(cfg) || agId);
    }
  }
  return names;
}

function renderDiscList() {
  const listEl = document.getElementById('disc-list');
  const filtered = state.discs.filter((d) =>
    state.activeSlotTab === 'all' ? true : String(d.slot) === state.activeSlotTab
  );

  const priority = { pending_review: 0, warning: 1, ok: 2 };
  const sorted = [...filtered].sort((a, b) => {
    const pa = priority[a.validation?.status] ?? 2;
    const pb = priority[b.validation?.status] ?? 2;
    if (pa !== pb) return pa - pb;
    return (a.slot || 99) - (b.slot || 99);
  });

  if (sorted.length === 0) {
    listEl.innerHTML = `<p class="muted">${t('common.noDiscInSlot')}</p>`;
    return;
  }

  listEl.innerHTML = sorted
    .map((disc) => {
      const v = disc.validation || { status: 'ok', warnings: [], notices: [] };
      const statusBadge =
        v.status === 'pending_review'
          ? `<span class="badge badge-danger">${escapeHtml(t('drawer.pendingBadge'))}</span>`
          : v.status === 'warning'
            ? `<span class="badge badge-warn">${escapeHtml(t('drawer.warningBadge'))}</span>`
            : `<span class="badge badge-ok">${escapeHtml(t('drawer.okBadge'))}</span>`;
      const isEq = isDiscEquippedByAgent(disc);
      const eqBadge = isEq ? `<span class="badge badge-accent">${escapeHtml(t('drawer.equippedBadge'))}</span>` : '';
      const otherAgents = getEquippedElsewhereAgents(disc);
      const elsewhereBadge =
        otherAgents.length > 0
          ? `<span class="equipped-elsewhere-badge">${escapeHtml(t('inventory.equippedBy', { agent: listJoin(otherAgents) }))}</span>`
          : '';
      const slotLabel = disc.slot ? t('common.slotShort', { n: disc.slot }) : t('common.slotShort', { n: '?' });
      const lvlLabel = Number.isInteger(disc.level) ? `+${disc.level}` : '+?';
      const mainStr = disc.mainStat?.type
        ? `${statLabel(disc.mainStat.type)} ${formatStatValue(disc.mainStat.type, disc.mainStat.value)}`
        : t('common.mainMissing');
      const subStr = (disc.substats || [])
        .map((s) => `${statShortLabel(s.type)} ${formatStatValue(s.type, s.value)}`)
        .join(' / ');

      return `
        <div class="disc-item status-${escapeHtml(v.status)} ${isEq ? 'is-equipped' : ''}">
          <div class="disc-header" data-toggle-disc="${escapeHtml(disc.id)}">
            <div class="disc-title">
              <span class="badge badge-slot">${escapeHtml(slotLabel)}</span>
              <span>${escapeHtml(getSetName(disc.setId) || disc.setName || t('common.unidentifiedSet'))} ${escapeHtml(lvlLabel)}</span>
              ${statusBadge}
              ${eqBadge}
              ${elsewhereBadge}
            </div>
            <div class="inline-row">
              <button type="button" class="btn btn-sm" data-rescan-disc="${escapeHtml(disc.id)}" title="${escapeHtml(sessionFiles.has(disc.id) ? t('drawer.rescanWithOriginal') : t('drawer.rescanPickFile'))}">${escapeHtml(t('common.rescan'))}</button>
              ${
                v.status !== 'pending_review'
                  ? `<button type="button" class="btn btn-sm" data-toggle-equipped="${escapeHtml(disc.id)}">${escapeHtml(isEq ? t('common.unequip') : t('common.equip'))}</button>`
                  : ''
              }
              <button type="button" class="btn btn-sm btn-danger" data-delete-disc="${escapeHtml(disc.id)}">${escapeHtml(t('common.delete'))}</button>
            </div>
          </div>

          <div class="disc-subline">
            <span><strong>${escapeHtml(t('common.mainPrefix'))}</strong>${escapeHtml(mainStr)}</span>
            <span><strong>${escapeHtml(t('common.subPrefix'))}</strong>${escapeHtml(subStr || t('common.noData'))}</span>
            ${v.totalRolls !== null && v.totalRolls !== undefined ? `<span>${escapeHtml(t('common.countRolls', { n: v.totalRolls }))}</span>` : ''}
          </div>

          ${
            v.warnings?.length
              ? `<div class="disc-warnings">${warningTexts(v).map((w) => `⚠ ${escapeHtml(w)}`).join('<br>')}</div>`
              : ''
          }
          ${
            v.notices?.length
              ? `<div class="disc-notices">${noticeTexts(v).map((n) => `ℹ ${escapeHtml(n)}`).join('｜')}</div>`
              : ''
          }
          ${disc.note ? `<div class="muted">${escapeHtml(t('common.notePrefix'))}${escapeHtml(disc.note)}</div>` : ''}

          ${state.expandedId === disc.id ? renderDiscEditorHtml(disc) : ''}
        </div>
      `;
    })
    .join('');
}

function renderOcrLangGuidance() {
  const lead = document.getElementById('ocr-nonzh-lead');
  const dropzone = document.getElementById('dropzone');
  const isZh = isChineseUiLang();
  if (lead) lead.classList.toggle('hidden', isZh);
  if (dropzone) dropzone.classList.toggle('is-secondary', !isZh);
}

function renderManualForm() {
  const box = document.getElementById('manual-form-box');
  if (!state.showManualForm) {
    box.classList.add('hidden');
    box.innerHTML = '';
    return;
  }
  if (!state.manualDraft) {
    state.manualDraft = createDefaultManualDraft();
  }
  box.classList.remove('hidden');
  box.innerHTML = renderDiscKioskHtml(state.manualDraft, {
    mode: 'manual',
    feedback: state.manualFeedback,
  });
}

/** Stable fingerprint of everything the exhaustive search and swap reverse-lookup depend on. */
function buildComputeSignature(discs, options, activeAgentId = state.activeAgentId, equippedIds = getActiveEquippedIds()) {
  const discPart = (discs || [])
    .map((d) =>
      [
        d?.id ?? '',
        d?.slot ?? '',
        d?.setId ?? '',
        d?.level ?? '',
        d?.mainStat?.type ?? '',
        d?.mainStat?.value ?? '',
        (d?.substats || []).map((s) => `${s?.type ?? ''}:${s?.value ?? ''}`).join(','),
        d?.validation?.status ?? '',
      ].join('|')
    )
    .join(';');
  return `${activeAgentId}::${JSON.stringify(equippedIds || {})}::${JSON.stringify(options)}::${discPart}`;
}

function computeAndCacheSearch() {
  const equippedIds = getActiveEquippedIds();
  const sig = buildComputeSignature(state.discs, state.options, state.activeAgentId, equippedIds);
  if (sig === lastSearchSig && lastSearchRes) {
    renderEligibleLine();
    return lastSearchRes;
  }
  lastSearchSig = sig;
  lastSearchRes = findTopBuilds(state.discs, state.options, getActiveAgentCfg(), DISCS_CONFIG, 3, equippedIds);
  renderEligibleLine();
  return lastSearchRes;
}

function getViewEval() {
  const searchRes = lastSearchRes;
  if (!searchRes || !searchRes.ok) return null;
  const topBuilds = searchRes.topBuilds || [];
  let ev = state.viewKey === 'equipped' ? searchRes.equippedEval : topBuilds[state.viewKey];
  if (!ev) {
    if (searchRes.equippedEval) {
      state.viewKey = 'equipped';
      ev = searchRes.equippedEval;
    } else if (topBuilds[0]) {
      state.viewKey = 0;
      ev = topBuilds[0];
    }
  }
  return ev || null;
}

function critStatusHtml(ev) {
  if (ev.critOverflow > 1e-6) {
    return `<span class="badge badge-warn">${escapeHtml(t('stage.critOverflow', { value: fmtPct(ev.critOverflow, 1) }))}</span>`;
  }
  if (ev.isFullCrit) {
    return `<span class="badge badge-ok">${escapeHtml(t('stage.critOk'))}</span>`;
  }
  const critCap = getActiveAgentCfg()?.agent?.inCritRateCap ?? 1.0;
  const inCrRaw = ev.inCritRateRaw ?? ev.rawInCritRate ?? 0;
  return `<span class="badge badge-danger">${escapeHtml(t('stage.critShort', { value: fmtPct(Math.max(0, critCap - inCrRaw), 1) }))}</span>`;
}

function renderBuildTabs() {
  const container = document.getElementById('build-tabs');
  const searchRes = lastSearchRes || {};
  const topBuilds = searchRes.topBuilds || [];
  const equippedEval = searchRes.equippedEval || null;
  const views = [
    { key: 0, title: t('buildTabs.best') },
    { key: 1, title: t('buildTabs.alt2') },
    { key: 2, title: t('buildTabs.alt3') },
    { key: 'equipped', title: t('buildTabs.equipped') },
  ];

  container.innerHTML = views
    .map((view) => {
      const ev = view.key === 'equipped' ? equippedEval : topBuilds[view.key];
      const active = state.viewKey === view.key;
      const disabled = !ev;
      const score = ev ? fmtNum(ev.expectedDamage, 1) : '—';
      const delta =
        ev && typeof ev.deltaPct === 'number'
          ? ` <span class="build-tab-delta" style="color:${ev.deltaPct >= 0 ? 'var(--ok)' : 'var(--danger)'}">(${ev.deltaPct >= 0 ? '+' : ''}${ev.deltaPct.toFixed(2)}%)</span>`
          : '';
      const setCombo = ev
        ? t('buildTabs.combo', {
            set4: getSetName(ev.activeSet4Id || state.options.set4Id),
            set2: ev.secondarySet2Id ? getSetName(ev.secondarySet2Id) : t('buildTabs.loose'),
          })
        : t('buildTabs.noBuild');
      const status = ev ? critStatusHtml(ev) : '';
      return `
        <button type="button" class="build-tab ${active ? 'is-active' : ''}" data-view="${view.key}"
          role="tab" aria-selected="${active}" ${disabled ? 'disabled' : ''}>
          <span class="build-tab-head">
            <span class="build-tab-title">${escapeHtml(view.title)}</span>
            <span class="inline-row">${status}</span>
          </span>
          <span class="build-tab-line">
            <span class="build-tab-score">${score}${delta}</span>
            <span class="build-tab-sub">${escapeHtml(setCombo)}</span>
          </span>
        </button>
      `;
    })
    .join('');
}

function renderEffWell(ev) {
  const well = document.getElementById('eff-substat-well');
  const agentCfg = getActiveAgentCfg();
  const archKey = agentCfg?.archetype || ev.archetype || 'sharp';
  const eff = computeEffectiveSubstats(ev, agentCfg, DISCS_CONFIG);
  const noWaste = !eff || eff.wastedCdRolls + eff.wastedCrRolls < 1e-9;

  if (archKey !== 'sharp') {
    let wasteNote = t('stage.wasteZero');
    if (eff && !noWaste) {
      wasteNote = `${t('stage.critOverflow', { value: fmtPct(ev.critOverflow || 0, 1) })} (-${eff.wastedCrRolls.toFixed(1)} ${statShortLabel('crit_rate')})`;
    }
    const actual = eff ? eff.actualEffectiveRolls.toFixed(1) : '0.0';
    const formula = eff ? eff.formulaEquivalentRolls.toFixed(1) : '0.0';
    const chips = (eff?.statChips || []).map((c) => {
      const label = statShortLabel(c.statType);
      const diff = Math.abs((c.rawRolls || 0) - (c.effRolls || 0)) > 1e-6;
      return diff
        ? `${label} ${c.effRolls.toFixed(1)}/${c.rawRolls.toFixed(1)}`
        : `${label} ${c.rawRolls.toFixed(1)}`;
    });

    const penText =
      archKey === 'direct' && eff?.penBonus?.flatPen > 0
        ? t('stage.penText', { rolls: Number(eff.penBonus.rolls.toFixed(1)), flat: eff.penBonus.flatPen })
        : '';
    const formulaWeightNote =
      archKey === 'sheer'
        ? `${statShortLabel('crit_rate')} 1.0 / ${statShortLabel('crit_dmg')} 1.0 / ${statShortLabel('hp_pct')} 0.8 / ${statShortLabel('atk_pct')} 0.35`
        : `${statShortLabel('crit_rate')} 1.0 / ${statShortLabel('crit_dmg')} 1.0 / ${statShortLabel('atk_pct')} 0.75 / ${statShortLabel('atk_flat')} 0.2`;

    well.innerHTML = `
      <div class="eff-metrics">
        <div>
          <div class="eff-metric-label">${escapeHtml(t('stage.effActualLabel'))}</div>
          <div class="eff-metric-value">${escapeHtml(t('stage.effCount', { n: actual }))}</div>
          <div class="eff-metric-note ${noWaste ? '' : 'coral'}">${escapeHtml(wasteNote)}</div>
        </div>
        <div>
          <div class="eff-metric-label">${escapeHtml(t('stage.effFormulaLabel'))}</div>
          <div class="eff-metric-value secondary">${escapeHtml(t('stage.effCount', { n: formula }))}</div>
          <div class="eff-metric-note">${escapeHtml(formulaWeightNote)}</div>
        </div>
      </div>
      <div class="eff-foot">
        ${penText ? `<span>${escapeHtml(penText)}</span>` : '<span></span>'}
        <span class="eff-chips">${chips.map((c) => `<span class="eff-chip">${escapeHtml(c)}</span>`).join('')}</span>
      </div>
    `;
    return;
  }

  let wasteNote = t('stage.wasteZero');
  if (eff && !noWaste) {
    wasteNote = t('stage.wasteBase', { raw: eff.rawActualRolls.toFixed(1), cd: eff.wastedCdRolls.toFixed(1) });
    if (eff.wastedCrRolls > 1e-9) {
      wasteNote += t('stage.wasteCr', { cr: eff.wastedCrRolls.toFixed(1) });
    }
  }

  const actual = eff ? eff.actualEffectiveRolls.toFixed(1) : '0.0';
  const formula = eff ? eff.formulaEquivalentRolls.toFixed(1) : '0.0';
  const smallDefWeight = eff ? (eff.defFlatRatio * 0.7).toFixed(2) : '0.00';

  const chips = [];
  if (eff && !noWaste) {
    chips.push(t('stage.chipCr', { a: eff.effCrRolls.toFixed(1), b: eff.rawCrRolls.toFixed(1) }));
    chips.push(t('stage.chipCd', { a: eff.effCdRolls.toFixed(1), b: eff.rawCdRolls.toFixed(1) }));
  } else if (eff) {
    chips.push(t('stage.chipCrSingle', { a: eff.rawCrRolls.toFixed(1) }));
    chips.push(t('stage.chipCdSingle', { a: eff.rawCdRolls.toFixed(1) }));
  }
  if (eff) {
    chips.push(t('stage.chipDefPct', { a: eff.rawDefPctRolls.toFixed(1) }));
    chips.push(t('stage.chipDefFlat', { a: (eff.rawDefFlatRolls * eff.defFlatRatio).toFixed(1) }));
  }

  const penText = eff
    ? t('stage.penText', { rolls: Number(eff.penBonus.rolls.toFixed(1)), flat: eff.penBonus.flatPen })
    : t('stage.penText', { rolls: 0, flat: 0 });

  well.innerHTML = `
    <div class="eff-metrics">
      <div>
        <div class="eff-metric-label">${escapeHtml(t('stage.effActualLabel'))}</div>
        <div class="eff-metric-value">${escapeHtml(t('stage.effCount', { n: actual }))}</div>
        <div class="eff-metric-note ${noWaste ? '' : 'coral'}">${escapeHtml(wasteNote)}</div>
      </div>
      <div>
        <div class="eff-metric-label">${escapeHtml(t('stage.effFormulaLabel'))}</div>
        <div class="eff-metric-value secondary">${escapeHtml(t('stage.effCount', { n: formula }))}</div>
        <div class="eff-metric-note">${escapeHtml(t('stage.effNote', { w: smallDefWeight }))}</div>
      </div>
    </div>
    <div class="eff-foot">
      <span>${escapeHtml(penText)}</span>
      <span class="eff-chips">${chips.map((c) => `<span class="eff-chip">${escapeHtml(c)}</span>`).join('')}</span>
    </div>
  `;
}

function renderSetEffects(ev) {
  const well = document.getElementById('set-effects-well');
  const lines = [];
  const set4 = CONFIG.discSets.find((s) => s.id === ev.activeSet4Id);
  if (set4?.fourPiece) {
    lines.push(
      `<div class="set-effect-line"><span class="set-name">▸ ${escapeHtml(getSetName(set4.id))} [4/4]：</span>${escapeHtml(setFourPieceSummary(set4.id, set4.fourPiece.label || ''))}</div>`
    );
  }
  for (const setId of ev.activeTwoPieceIds || []) {
    const s = CONFIG.discSets.find((x) => x.id === setId);
    if (s?.twoPiece) {
      lines.push(
        `<div class="set-effect-line is-two"><span class="set-name">▸ ${escapeHtml(getSetName(s.id))} [2/4]：</span>${escapeHtml(setTwoPieceSummary(s.id, s.twoPiece.label || ''))}</div>`
      );
    }
  }
  well.innerHTML = `<div class="set-effects-title">${escapeHtml(t('stage.setEffectsTitle'))}</div>${lines.join('') || `<div class="set-effect-line">${escapeHtml(t('stage.noSetEffects'))}</div>`}`;
}

function renderStatGrid(ev) {
  const grid = document.getElementById('stat-grid');
  const agentCfg = getActiveAgentCfg();
  const archKey = agentCfg?.archetype || ev.archetype || 'sharp';

  if (archKey !== 'sharp') {
    const overflow = ev.critOverflow > 1e-6;
    const metrics = getDisplayMetrics(ev, agentCfg);
    const ag = agentCfg?.agent || {};
    let cells = [];
    if (state.attrMode === 'bonus') {
      const elemKey = ag.elementKey || (archKey === 'sheer' ? 'ether' : 'phys');
      const elemStatType = `${elemKey}_dmg`;
      const elemFromDiscs = (ev.discs || []).reduce(
        (sum, d) => sum + (d.mainStat?.type === elemStatType ? Number(d.mainStat.value || 0) / 100 : 0),
        0
      );
      if (archKey === 'direct') {
        cells = [
          { k: t('metrics.outAtk'), v: `+${fmtNum(Math.max(0, ev.outAtk - (ag.baseAtk || 0)), 0)}`, cls: 'is-gold' },
          { k: t('metrics.outCritRate'), v: `+${fmtPct(Math.max(0, ev.outCritRate - (ag.baseOutCritRate || 0)), 1)}`, cls: overflow ? 'is-coral' : '' },
          { k: t('metrics.effectiveInCritRate'), v: `${fmtPct(ev.rawInCritRate ?? ev.inCritRateRaw ?? 0, 1)} <small>(${escapeHtml(t('stage.effective', { value: fmtPct(ev.effectiveInCritRate ?? ev.inCritRateCapped ?? 0, 1) }))})</small>`, cls: '' },
          { k: t('stage.statBonusCritDmg'), v: `+${fmtPct(Math.max(0, ev.outCritDmg - (ag.baseOutCritDmg || 0)), 1)}`, cls: '' },
          { k: statLabel(elemStatType), v: `+${fmtPct(elemFromDiscs, 1)}`, cls: '' },
          { k: t('stage.statBonusPen'), v: ev.penRatio > 0 ? `+${fmtPct(ev.penRatio, 1)} + ${fmtNum(ev.flatPen, 0)}` : `+${fmtNum(ev.flatPen, 0)}`, cls: '' },
        ];
      } else {
        cells = [
          { k: t('metrics.outHp'), v: `+${fmtNum(Math.max(0, ev.outHp - (ag.baseHp || 0)), 0)}`, cls: 'is-gold' },
          { k: t('metrics.sheerForce'), v: fmtNum(ev.sheerForce, 0), cls: 'is-gold' },
          { k: t('metrics.outCritRate'), v: `+${fmtPct(Math.max(0, ev.outCritRate - (ag.baseOutCritRate || 0)), 1)}`, cls: overflow ? 'is-coral' : '' },
          { k: t('metrics.effectiveInCritRate'), v: `${fmtPct(ev.rawInCritRate ?? ev.inCritRateRaw ?? 0, 1)} <small>(${escapeHtml(t('stage.effective', { value: fmtPct(ev.effectiveInCritRate ?? ev.inCritRateCapped ?? 0, 1) }))})</small>`, cls: '' },
          { k: t('stage.statBonusCritDmg'), v: `+${fmtPct(Math.max(0, ev.outCritDmg - (ag.baseOutCritDmg || 0)), 1)}`, cls: '' },
          { k: statLabel(elemStatType), v: `+${fmtPct(elemFromDiscs, 1)}`, cls: '' },
        ];
      }
    } else {
      cells = (metrics.cards || []).map((item, idx) => ({
        k: hasUi(`metrics.${item.key}`) ? t(`metrics.${item.key}`) : item.key,
        v: item.unit === '%' ? `${item.value}%` : fmtNum(item.value, 0),
        cls: idx === 0 ? 'is-gold' : (item.key === 'effectiveInCritRate' && overflow ? 'is-coral' : ''),
      }));
      const elemKey = ag.elementKey || (archKey === 'sheer' ? 'ether' : 'phys');
      const elemStatType = `${elemKey}_dmg`;
      const elemFromDiscs = (ev.discs || []).reduce(
        (sum, d) => sum + (d.mainStat?.type === elemStatType ? Number(d.mainStat.value || 0) / 100 : 0),
        0
      );
      if (archKey === 'sheer') {
        cells.push({ k: t('metrics.outCritDmg'), v: fmtPct(ev.outCritDmg, 1), cls: '' });
        cells.push({ k: statLabel(elemStatType), v: fmtPct(elemFromDiscs, 1), cls: '' });
      } else {
        cells.push({ k: statLabel(elemStatType), v: fmtPct(elemFromDiscs, 1), cls: '' });
        cells.push({
          k: t('stage.statPen'),
          v: ev.penRatio > 0 ? `${fmtPct(ev.penRatio, 1)} + ${fmtNum(ev.flatPen, 0)}` : `${fmtNum(ev.flatPen, 0)}`,
          cls: '',
        });
      }
    }

    grid.innerHTML = cells
      .map((c) => `<div class="stat-cell"><span class="k">${escapeHtml(c.k)}</span><span class="v ${c.cls}">${c.v}</span></div>`)
      .join('');

    for (const btn of document.querySelectorAll('#attr-mode-toggle [data-attr-mode]')) {
      const active = btn.dataset.attrMode === state.attrMode;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    }

    const multParts = (metrics.multipliers || []).map((item) => {
      const label = hasUi(`metrics.${item.key}`) ? t(`metrics.${item.key}`) : item.key;
      return `${label} ${item.value}`;
    });
    document.getElementById('mult-line').textContent = multParts.join(' × ');
    return;
  }

  const activeAg = agentCfg?.agent || {};
  const elementKey = activeAg.elementKey || 'fire';
  const elemStatType = `${elementKey}_dmg`;
  const elemDmgProp = `${elementKey}Dmg`;
  const elemFromDiscs = (ev.discs || []).reduce(
    (sum, d) => sum + (d.mainStat?.type === elemStatType ? Number(d.mainStat.value || 0) / 100 : 0),
    0
  );
  const elemFromSets = (ev.activeTwoPieceIds || []).reduce((sum, id) => {
    const set = CONFIG.discSets.find((s) => s.id === id);
    return sum + (set?.twoPiece?.[elemDmgProp] || 0);
  }, 0);
  const outElemDmg = elemFromDiscs + elemFromSets;
  const elemStatLabel = getTermStat(elemStatType);
  const overflow = ev.critOverflow > 1e-6;
  const baseSelfDef = activeAg.baseDef || 0;
  const baseSelfCritDmg = activeAg.baseOutCritDmg || 0;
  const baseSelfEffCr =
    (activeAg.baseOutCritRate || 0) + baseSelfCritDmg * (activeAg.passiveCritDmgToCritRate || 0);

  const inCritCell = {
    k: t('stage.statInCrit'),
    v: `${fmtPct(ev.inCritRateRaw, 1)} <small>(${escapeHtml(t('stage.effective', { value: fmtPct(ev.inCritRateCapped, 1) }))})</small>`,
    cls: '',
  };
  const cells =
    state.attrMode === 'bonus'
      ? [
          { k: t('stage.statBonusDef'), v: `+${fmtNum(Math.max(0, ev.outDef - baseSelfDef), 1)}`, cls: 'is-gold' },
          {
            k: t('stage.statBonusEffCrit'),
            v: `+${fmtPct(Math.max(0, ev.outEffCritRate - baseSelfEffCr), 1)} / +${fmtPct(Math.max(0, ev.targetOutCritRate - baseSelfEffCr), 1)}`,
            cls: overflow ? 'is-coral' : '',
          },
          inCritCell,
          { k: t('stage.statBonusCritDmg'), v: `+${fmtPct(Math.max(0, ev.outCritDmg - baseSelfCritDmg), 1)}`, cls: '' },
          { k: hasUi('stage.statBonusElemDmg') ? t('stage.statBonusElemDmg', { stat: elemStatLabel }) : elemStatLabel, v: `+${fmtPct(outElemDmg, 1)}`, cls: '' },
          {
            k: t('stage.statBonusPen'),
            v: ev.penRatio > 0 ? `+${fmtPct(ev.penRatio, 1)} + ${fmtNum(ev.flatPen, 0)}` : `+${fmtNum(ev.flatPen, 0)}`,
            cls: '',
          },
        ]
      : [
          { k: t('stage.statOutDef'), v: fmtNum(ev.outDef, 1), cls: 'is-gold' },
          {
            k: t('stage.statOutEffCrit'),
            v: `${fmtPct(ev.outEffCritRate, 1)} / ${fmtPct(ev.targetOutCritRate, 1)}`,
            cls: overflow ? 'is-coral' : '',
          },
          inCritCell,
          { k: t('stage.statOutCritDmg'), v: fmtPct(ev.outCritDmg, 1), cls: '' },
          { k: hasUi('stage.statElemDmg') ? t('stage.statElemDmg', { stat: elemStatLabel }) : elemStatLabel, v: fmtPct(outElemDmg, 1), cls: '' },
          {
            k: t('stage.statPen'),
            v: ev.penRatio > 0 ? `${fmtPct(ev.penRatio, 1)} + ${fmtNum(ev.flatPen, 0)}` : `${fmtNum(ev.flatPen, 0)}`,
            cls: '',
          },
        ];

  grid.innerHTML = cells
    .map((c) => `<div class="stat-cell"><span class="k">${escapeHtml(c.k)}</span><span class="v ${c.cls}">${c.v}</span></div>`)
    .join('');

  for (const btn of document.querySelectorAll('#attr-mode-toggle [data-attr-mode]')) {
    const active = btn.dataset.attrMode === state.attrMode;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', String(active));
  }

  const m = ev.multipliers || {};
  const teamDef = ev.teamBuffs?.inDefFlat || 0;
  const defText =
    teamDef > 0
      ? t('stage.multDefWithTeam', {
          inDef: fmtNum(m.inDef ?? ev.inDef ?? 0, 1),
          outDef: fmtNum(m.outDef, 1),
          teamDef: fmtNum(teamDef, 1),
        })
      : fmtNum(m.outDef, 1);
  document.getElementById('mult-line').textContent = t('stage.multLine', {
    outDef: defText,
    dmg: Number(m.dmgMult || 0).toFixed(3),
    def: Number(m.defMult || 0).toFixed(4),
    crit: Number(m.critMult || 0).toFixed(4),
    rui: Number(m.ruiDmgMult || 0).toFixed(2),
  });
}

function renderWheel(ev) {
  const wheel = document.getElementById('disc-wheel');
  const bySlot = new Map((ev.discs || []).map((d) => [d.slot, d]));
  const weapon = (getActiveAgentCfg()?.weapons || []).find((w) => w.id === ev.weaponId);
  const hubText = weapon?.hasRefinement ? t('stage.hubRefine', { n: ev.refinement || 1 }) : t('stage.hubLevel');

  const nodes = [1, 2, 3, 4, 5, 6]
    .map((slot) => {
      const d = bySlot.get(slot);
      const selected = state.selectedSlot === slot ? ' is-selected' : '';
      const icon = d
        ? `<img src="${discIconSrc(d.setId)}" data-fallback="disc" alt="">`
        : '<span class="wheel-empty" aria-hidden="true">—</span>';
      return `
        <button type="button" class="wheel-node${selected}" data-slot="${slot}"
          title="${escapeHtml(d ? `${getSetName(d.setId)} ${t('common.slotShort', { n: slot })} +${d.level}` : `${t('common.slot', { n: slot })} ${t('stage.noDisc')}`)}"
          aria-label="${escapeHtml(t('common.slot', { n: slot }))}">
          <span class="slot-tag">[${slot}]</span>
          ${icon}
          <span class="node-name">${escapeHtml(d ? getSetName(d.setId) : t('stage.noDisc'))}</span>
        </button>
      `;
    })
    .join('');

  wheel.innerHTML = `
    <svg class="wheel-bg" viewBox="0 0 356 272" aria-hidden="true">
      <polygon points="178,34 274,85 274,187 178,238 82,187 82,85" fill="none" style="stroke:var(--border-strong)" stroke-width="1.2" stroke-opacity="0.45"></polygon>
      <circle cx="178" cy="136" r="106" fill="none" style="stroke:var(--border-strong)" stroke-width="1" stroke-dasharray="3 4" stroke-opacity="0.5"></circle>
    </svg>
    <div class="wheel-center">
      <img src="${weaponIconSrc(ev.weaponId)}" data-fallback="weapon" alt="${escapeHtml(weapon?.name || t('stage.weaponFallback'))}">
      <span class="hub-level">${escapeHtml(hubText)}</span>
    </div>
    ${nodes}
  `;

  const counts = new Map();
  for (const d of ev.discs || []) {
    if (d.setId) counts.set(d.setId, (counts.get(d.setId) || 0) + 1);
  }
  const summary = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([id, n]) => `${getSetName(id)} ×${n}`)
    .join(' · ');
  document.getElementById('wheel-set-summary').textContent = summary;
}

function renderDiscDetails(ev) {
  const grid = document.getElementById('disc-detail-grid');
  const bySlot = new Map((ev.discs || []).map((d) => [d.slot, d]));
  const agentCfg = getActiveAgentCfg();
  const recMains = agentCfg?.recommendedMainStats || {};
  const highlightMains = new Set(Object.values(recMains).flat().filter(Boolean));

  grid.innerHTML = [1, 2, 3, 4, 5, 6]
    .map((slot) => {
      const d = bySlot.get(slot);
      const selected = state.selectedSlot === slot ? ' is-selected' : '';
      if (!d) {
        return `<div class="detail-card${selected}" data-slot="${slot}"><div class="detail-title">${escapeHtml(t('common.slot', { n: slot }))}</div><div class="muted">${escapeHtml(t('stage.noDiscCard'))}</div></div>`;
      }
      const meta = computeDiscSubstatMeta(d, ev, agentCfg, DISCS_CONFIG);
      const rows = [...meta.substats].slice(0, 4);
      while (rows.length < 4) rows.push(null);
      const mainIsCore = highlightMains.has(d.mainStat?.type);
      return `
        <div class="detail-card${selected}" data-slot="${slot}">
          <div class="detail-card-head">
            <div>
              <div class="detail-title">${escapeHtml(getSetName(d.setId))}[${slot}]<span class="detail-rank">${escapeHtml(d.rank || 'S')} Lv.${d.level ?? 15}</span></div>
              <span class="detail-rolls">${escapeHtml(t('stage.detailRolls', { n: meta.actualRolls.toFixed(1) }))}</span>
            </div>
            <div class="detail-icon">
              <img src="${discIconSrc(d.setId)}" data-fallback="disc" alt="">
            </div>
          </div>
          <div class="detail-main ${mainIsCore ? 'is-core' : ''}">
            <span class="k">${escapeHtml(statLabel(d.mainStat?.type))}</span>
            <span class="v">${escapeHtml(formatStatValue(d.mainStat?.type, d.mainStat?.value))}</span>
          </div>
          <div class="detail-subs">
            ${rows
              .map((sub) => {
                if (!sub) return '<div class="detail-sub-row tier-other"><span class="k">—</span><span class="v">—</span></div>';
                const badge = sub.upgradeCount > 0 ? `<span class="upgrade-badge">+${sub.upgradeCount}</span>` : '';
                return `<div class="detail-sub-row tier-${escapeHtml(sub.tier)}"><span class="k">${escapeHtml(statLabel(sub.type))}${badge}</span><span class="v">${escapeHtml(formatStatValue(sub.type, sub.value))}</span></div>`;
              })
              .join('')}
          </div>
        </div>
      `;
    })
    .join('');
}

function renderStage() {
  const searchRes = lastSearchRes;
  const diagnostic = document.getElementById('stage-diagnostic');
  const stageGrid = document.querySelector('.stage-grid');
  const detailSection = document.getElementById('disc-detail-section');
  const tabsEl = document.getElementById('build-tabs');

  if (searchRes?.reasonCode === 'DUPLICATE_SET') {
    diagnostic.innerHTML = `
      <strong>${escapeHtml(t('stage.modeSetDuplicate'))}</strong>
      <p class="muted" style="margin:6px 0 0;">${escapeHtml(resolveMsg(searchRes.reasonMsg, searchRes.reason))}</p>
    `;
    diagnostic.classList.remove('hidden');
    stageGrid.classList.add('hidden');
    detailSection.classList.add('hidden');
    tabsEl.classList.add('hidden');
    return;
  }

  if (!searchRes?.ok) {
    const d = searchRes?.diagnostics || {};
    const hints = [];
    if (d.missingSlots?.length) {
      hints.push(t('stage.missingSlots', { slots: listJoin(d.missingSlots.map((s) => t('common.slotShort', { n: s }))) }));
    }
    if ((d.set4SlotCount || 0) < 4) {
      hints.push(
        t('stage.set4Slots', {
          set: getSetName(state.options.set4Id),
          count: d.set4SlotCount || 0,
          slots: (d.set4Slots || []).join(', ') || t('common.noData'),
        })
      );
    }
    if (state.options.set2Id !== 'auto' && (d.set2SlotsCount || 0) < 2) {
      hints.push(t('stage.set2Slots', { set: getSetName(state.options.set2Id), count: d.set2SlotsCount || 0 }));
    } else if (state.options.set2Id === 'auto' && (d.candidateTwoPieces || []).length === 0) {
      hints.push(t('stage.noTwoPiece'));
    }
    diagnostic.innerHTML = `
      <strong>${escapeHtml(t('stage.noLegalBuild'))}</strong>
      <p class="muted" style="margin:6px 0 0;">${hints.map(escapeHtml).join('<br>') || escapeHtml(t('stage.checkSlots'))}</p>
    `;
    diagnostic.classList.remove('hidden');
    stageGrid.classList.add('hidden');
    detailSection.classList.add('hidden');
    tabsEl.classList.add('hidden');
    return;
  }

  const ev = getViewEval();
  if (!ev) {
    diagnostic.innerHTML = `<strong>${escapeHtml(t('buildTabs.noAnalyze'))}</strong>`;
    diagnostic.classList.remove('hidden');
    stageGrid.classList.add('hidden');
    detailSection.classList.add('hidden');
    tabsEl.classList.add('hidden');
    return;
  }

  diagnostic.classList.add('hidden');
  stageGrid.classList.remove('hidden');
  detailSection.classList.remove('hidden');
  tabsEl.classList.remove('hidden');

  renderBuildTabs();
  renderEffWell(ev);
  renderSetEffects(ev);
  renderStatGrid(ev);
  renderWheel(ev);
  renderDiscDetails(ev);
}

function formatTargetRollsText(target) {
  if (!target) return '';
  if (target.rollsByStat && typeof target.rollsByStat === 'object') {
    const parts = [];
    for (const [statType, count] of Object.entries(target.rollsByStat)) {
      if (!count || count <= 0) continue;
      if (statType === 'crit_rate') parts.push(t('upgrade.targetCr', { n: count }));
      else if (statType === 'def_pct') parts.push(t('upgrade.targetDef', { n: count }));
      else if (statType === 'crit_dmg') parts.push(t('upgrade.targetCd', { n: count }));
      else parts.push(`${statShortLabel(statType)} ${count}`);
    }
    return parts.length > 0 ? listJoin(parts) : t('upgrade.zeroSubs');
  }
  const parts = [];
  if (target.crRolls > 0) parts.push(t('upgrade.targetCr', { n: target.crRolls }));
  if (target.defPctRolls > 0) parts.push(t('upgrade.targetDef', { n: target.defPctRolls }));
  if (target.cdRolls > 0) parts.push(t('upgrade.targetCd', { n: target.cdRolls }));
  return parts.length > 0 ? listJoin(parts) : t('upgrade.zeroSubs');
}

function renderUpgradeSection(searchRes) {
  const section = document.getElementById('upgrade-section');
  const subtitle = document.getElementById('upgrade-subtitle');
  const container = document.getElementById('upgrade-container');
  if (!section || !subtitle || !container) return;

  const isTop1 = Boolean(searchRes?.topBuilds?.[0]);
  const targetEval = searchRes?.topBuilds?.[0] || searchRes?.equippedEval || null;
  if (!targetEval) {
    section.classList.add('hidden');
    container.innerHTML = '';
    return;
  }

  const diag = analyzeUpgradePriorities(targetEval, state.options, getActiveAgentCfg(), DISCS_CONFIG);
  if (!diag.ok) {
    section.classList.add('hidden');
    container.innerHTML = '';
    return;
  }

  section.classList.remove('hidden');
  subtitle.textContent = t('upgrade.subtitle', {
    base: isTop1 ? t('upgrade.baseTop1') : t('upgrade.baseEquipped'),
    score: fmtNum(targetEval.expectedDamage, 1),
  });

  const verdictKeyByVerdict = {
    must_farm: 'upgrade.verdictMustFarm',
    recommended: 'upgrade.verdictRecommended',
    optional: 'upgrade.verdictOptional',
    stop: 'upgrade.verdictStop',
  };

  const verdictBadgeClass = (verdict) => {
    switch (verdict) {
      case 'must_farm':
        return 'badge-danger';
      case 'recommended':
        return 'badge-accent';
      case 'optional':
        return 'badge-warn';
      default:
        return 'badge-ok';
    }
  };

  const itemsHtml = diag.slots
    .map((s, idx) => {
      const pracGain = s.practicalTarget?.gainPct ?? 0;
      const rightGainHtml =
        pracGain >= 0.5
          ? `<span class="upgrade-gain">${escapeHtml(t('upgrade.practical', { n: pracGain.toFixed(2) }))}</span>`
          : `<span class="upgrade-gain is-capped">${escapeHtml(t('upgrade.capped'))}</span>`;

      const mainText = s.currentMainStat?.type
        ? `${statLabel(s.currentMainStat.type)} ${formatStatValue(s.currentMainStat.type, s.currentMainStat.value)}`
        : t('common.unknown');
      const wrongMainBadge = s.isWrongMainStat
        ? `<span class="badge badge-danger">${escapeHtml(t('upgrade.wrongMain'))}</span>`
        : '';
      const lowLvlBadge =
        s.currentLevel < 15 ? `<span class="badge badge-warn">${escapeHtml(t('upgrade.notMax'))}</span>` : '';

      let targetLineHtml = '';
      if (s.minUpgradeTarget) {
        const target = s.minUpgradeTarget;
        const rollsDesc = formatTargetRollsText(target);
        const mainChangeNote = target.mainChanged
          ? t('upgrade.changeMain', { stat: statLabel(target.mainStat.type) })
          : '';
        let pracExtra = '';
        if (s.practicalTarget && s.practicalTarget.gainPct > target.gainPct + 0.3) {
          pracExtra = t('upgrade.practicalExtra', {
            cap: s.practicalRollCap,
            target: formatTargetRollsText(s.practicalTarget),
            gain: s.practicalTarget.gainPct.toFixed(2),
          });
        }
        targetLineHtml = `
          <div>
            ${escapeHtml(
              t('upgrade.targetLine', {
                rolls: target.totalRolls,
                desc: rollsDesc,
                main: mainChangeNote,
                gain: target.gainPct.toFixed(2),
                extra: pracExtra,
              })
            )}
          </div>
        `;
      } else {
        targetLineHtml = `
          <div>
            ${escapeHtml(t('upgrade.maxLine', { gain: s.maxGainPct.toFixed(2) }))}
          </div>
        `;
      }

      const verdictLabel = verdictKeyByVerdict[s.verdict] ? t(verdictKeyByVerdict[s.verdict]) : s.verdictLabel;
      const substatSummary = Array.isArray(s.currentSubstatItems)
        ? listJoin(s.currentSubstatItems.map((item) => `${statShortLabel(item.type)} ${item.rolls}`)) || t('upgrade.zeroSubs')
        : s.currentSubstatSummary;

      return `
        <div class="upgrade-item is-${escapeHtml(s.verdict)}">
          <div class="upgrade-item-head">
            <div class="inline-row">
              <span class="badge badge-slot">#${idx + 1}</span>
              <strong>${escapeHtml(t('common.slotShort', { n: s.slot }))}｜${escapeHtml(getSetName(s.setId) || s.setName)} +${s.currentLevel}</strong>
              <span class="badge badge-slot">${escapeHtml(s.isFixedMain ? t('upgrade.fixedMain') : t('upgrade.randomMain'))}</span>
              <span class="badge ${verdictBadgeClass(s.verdict)}">${escapeHtml(verdictLabel)}</span>
            </div>
            ${rightGainHtml}
          </div>
          <div class="upgrade-meta">
            ${escapeHtml(
              t('upgrade.current', {
                main: mainText,
                count: s.currentCoreRolls,
                subs: substatSummary,
                badges: '',
              })
            )}${wrongMainBadge}${lowLvlBadge}
          </div>
          <div class="upgrade-meta">
            ${targetLineHtml}
          </div>
          <div class="upgrade-reason">${escapeHtml(resolveMsg(s.reasonMsg, s.reasonText))}</div>
        </div>
      `;
    })
    .join('');

  container.innerHTML = `
    <div class="upgrade-summary is-${escapeHtml(diag.overallVerdict)}">
      ${escapeHtml(resolveMsg(diag.summaryMsg, diag.summaryText))}
    </div>
    <div class="upgrade-list">${itemsHtml}</div>
  `;
}

function applyDiagnosticTabs() {
  const upgradeSection = document.getElementById('upgrade-section');
  const swapSection = document.getElementById('swap-section');
  for (const btn of document.querySelectorAll('[data-diag-tab]')) {
    const active = btn.dataset.diagTab === state.diagTab;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  }
  if (upgradeSection) {
    upgradeSection.classList.toggle('is-tab-inactive', state.diagTab !== 'upgrade');
  }
  if (swapSection) {
    swapSection.classList.toggle('is-tab-inactive', state.diagTab !== 'swap');
  }
}

function renderSwapSection(searchRes) {
  const swapSection = document.getElementById('swap-section');
  const swapContainer = document.getElementById('swap-container');
  const swapSubtitle = document.getElementById('swap-subtitle');
  const swapTabBtn = document.querySelector('[data-diag-tab="swap"]');
  const topBuilds = searchRes?.topBuilds || [];
  const equippedEval = searchRes?.equippedEval || null;

  const agentCfg = getActiveAgentCfg();
  const defaultSet4Id = normalizeSetOptionId(agentCfg?.fourPieceOptions?.[0]);
  const recSet2Id = agentCfg?.recommendedTwoPieceId || normalizeSetOptionId(agentCfg?.twoPieceOptions?.[0]);
  const top1Set2 = topBuilds[0]?.secondarySet2Id;
  const shouldShowSwap =
    (defaultSet4Id && state.options.set4Id !== defaultSet4Id) ||
    (recSet2Id &&
      state.options.set2Id !== recSet2Id &&
      (state.options.set2Id !== 'auto' || (top1Set2 && top1Set2 !== recSet2Id)));

  if (!shouldShowSwap) {
    state.diagTab = 'upgrade';
    if (swapTabBtn) swapTabBtn.classList.add('hidden');
    swapSection.classList.add('hidden');
    swapContainer.innerHTML = '';
    applyDiagnosticTabs();
    return;
  }
  if (swapTabBtn) swapTabBtn.classList.remove('hidden');
  swapSection.classList.remove('hidden');

  const equippedIds = getActiveEquippedIds();
  const swapSig = `${buildComputeSignature(state.discs, state.options, state.activeAgentId, equippedIds)}|${shouldShowSwap}|${getLang()}`;
  let baselineEval;
  let baselineLabel;
  let swapRes;
  if (lastSwapCache && swapSig === lastSwapSig) {
    ({ baselineEval, baselineLabel, swapRes } = lastSwapCache);
  } else {
    baselineEval = equippedEval;
    baselineLabel = t('swap.baseEquipped');
    if (!baselineEval) {
      const refRes = findTopBuilds(
        state.discs,
        {
          ...state.options,
          set4Id: defaultSet4Id || '34300',
          set2Id: recSet2Id || '31000',
        },
        agentCfg,
        DISCS_CONFIG,
        1,
        equippedIds
      );
      if (refRes.ok) {
        baselineEval = refRes.topBuilds[0];
        baselineLabel = t('swap.baseStar');
      }
    }
    if (!baselineEval) {
      lastSwapSig = null;
      lastSwapCache = null;
      swapSubtitle.textContent = t('swap.noBaseline');
      swapContainer.innerHTML = `<p class="muted">${escapeHtml(t('swap.noBaselineHint'))}</p>`;
      return;
    }
    swapRes = computeSwapSubstatTargets(state.discs, state.options, baselineEval, agentCfg, DISCS_CONFIG);
    lastSwapSig = swapSig;
    lastSwapCache = { baselineEval, baselineLabel, swapRes };
  }

  swapSubtitle.textContent = t('upgrade.subtitle', {
    base: baselineLabel,
    score: fmtNum(baselineEval.expectedDamage, 1),
  });

  const eq = swapRes.equivalents || {};
  const equivParts = [];
  if (eq.critDmgRollsPerCritRateRoll) {
    equivParts.push(`<code>${escapeHtml(t('swap.equivCr', { n: eq.critDmgRollsPerCritRateRoll }))}</code>`);
  }
  if (eq.flatPenRollsPerDefPctRoll) {
    equivParts.push(`<code>${escapeHtml(t('swap.equivPen', { n: eq.flatPenRollsPerDefPctRoll }))}</code>`);
  }
  if (eq.defFlatRollsPerDefPctRoll) {
    equivParts.push(`<code>${escapeHtml(t('swap.equivDef', { n: eq.defFlatRollsPerDefPctRoll }))}</code>`);
  }
  const equivalentsHtml = equivParts.length > 0
    ? `<div class="muted" style="margin-top:8px;"><strong>${escapeHtml(t('swap.equivalents'))}</strong> ${equivParts.join(' ')}</div>`
    : '';

  const formatRollSummaryHtml = (plan) => {
    const parts = [];
    const rollsMap = plan.rollsByStat || {
      crit_rate: plan.crRolls || 0,
      def_pct: plan.defPctRolls || 0,
      crit_dmg: plan.cdRolls || 0,
    };
    for (const [statType, count] of Object.entries(rollsMap)) {
      if (!count || count <= 0) continue;
      const step = CONFIG?.substatRolls?.S?.[statType] || 0;
      const pct = (count * step).toFixed(1);
      if (statType === 'crit_rate') {
        parts.push(`<strong>${escapeHtml(t('swap.rollCr', { n: count, pct }))}</strong>`);
      } else if (statType === 'def_pct') {
        parts.push(`<strong>${escapeHtml(t('swap.rollDef', { n: count, pct }))}</strong>`);
      } else if (statType === 'crit_dmg') {
        parts.push(`<strong>${escapeHtml(t('swap.rollCd', { n: count, pct }))}</strong>`);
      } else {
        parts.push(`<strong>${escapeHtml(`${statLabel(statType)} ${t('common.rolls', { n: count })} (+${pct}%)`)}</strong>`);
      }
    }
    if (parts.length === 0) {
      return escapeHtml(t('swap.noExtra')).replace(/0/, '<strong>0</strong>');
    }
    return `${parts.join(' ＋ ')}${escapeHtml(t('swap.totalRolls', { n: plan.totalRolls }))}`;
  };

  const renderRollLine = (key, plan) =>
    escapeHtml(t(key, { rolls: '__ROLLS_SLOT__' })).replace('__ROLLS_SLOT__', formatRollSummaryHtml(plan));

  const renderBalanceBadge = (plan) => {
    if (!plan || !plan.balanceTier) return '';
    if (plan.balanceTier === 'realistic') {
      return `<span class="badge badge-ok">${escapeHtml(t('swap.balanceRealistic'))}</span>`;
    }
    if (plan.balanceTier === 'high') {
      return `<span class="badge badge-accent">${escapeHtml(t('swap.balanceHigh'))}</span>`;
    }
    const maxRoll = Math.max(5, plan.maxSingleStat || 5);
    return `<span class="badge badge-warn">${escapeHtml(t('swap.balanceExtreme', { n: maxRoll - 1 }))}</span>`;
  };

  const formatDiscAllocationLine = (plan) => {
    const discs = [...(plan?.newDiscs || [])].sort((a, b) => a.slot - b.slot);
    if (discs.length === 0) return '';
    const pieces = discs.map((d) => {
      const subText = (d.substats || [])
        .map((s) => {
          const step = CONFIG.substatRolls?.S?.[s.type];
          const rolls = Number.isFinite(step) && step > 0 ? Math.round(s.value / step) : s.value;
          const shortName = statShortLabel(s.type);
          return `${shortName} ${rolls}`;
        })
        .join('、');
      const mainPrefix = d.slot >= 4 ? t('swap.mainSuffix', { stat: statLabel(d.mainStat.type) }) : '';
      return `${t('common.slotShort', { n: d.slot })}${mainPrefix}（${subText || t('swap.zeroEff')}）`;
    });
    const hasSlot4CritRate = (plan.mainPlan || []).some(
      (m) => m.slot === 4 && m.mainStat?.type === 'crit_rate'
    );
    const cdConvertNote =
      plan.cdRolls > 0 && hasSlot4CritRate ? t('swap.cdConvert') : '';
    return `<div class="swap-alloc-line">${escapeHtml(t('swap.allocation', { pieces: pieces.join('｜'), note: cdConvertNote }))}</div>`;
  };

  const keptBaseText = (plan) =>
    escapeHtml(
      t('swap.keptBase', {
        set: getSetName(plan.keptSetId) || plan.keptSetName,
        slots: (plan.keptDiscs || []).map((d) => t('common.slotShort', { n: d.slot })).join('、'),
        newSet: getSetName(plan.newSetId) || plan.newSetName,
        newSlots: (plan.newSlots || []).map((s) => t('common.slotShort', { n: s })).join('、'),
      })
    );

  const archKey = agentCfg?.archetype || 'sharp';
  const primaryLabel =
    archKey === 'sheer' ? t('metrics.sheerForce') : t('metrics.inAtk');
  const formatVerifyText = (verified, gapStr) => {
    const verifyPrimary = verified.outDef ?? verified.inAtk ?? verified.sheerForce ?? 0;
    const verifyCrit = verified.inCritRateRaw ?? verified.rawInCritRate ?? 0;
    if (archKey === 'sharp') {
      return t('swap.verify', {
        def: fmtNum(verifyPrimary, 1),
        crit: fmtPct(verifyCrit, 1),
        score: fmtNum(verified.expectedDamage, 1),
        gap: gapStr,
      });
    }
    return t('swap.verifyGeneric', {
      primaryLabel,
      primary: fmtNum(verifyPrimary, 1),
      crit: fmtPct(verifyCrit, 1),
      score: fmtNum(verified.expectedDamage, 1),
      gap: gapStr,
    });
  };

  const renderSlot4ComparisonHtml = (res) => {
    if (!res?.slot4Comparisons) return '';
    const routes = Object.values(res.slot4Comparisons).filter(Boolean);
    if (routes.length === 0) return '';

    const mainRecSlot4Type = res.planB?.mainPlan?.find((m) => m.slot === 4)?.mainStat?.type || null;

    const cardsHtml = routes
      .map((route) => {
        const isRec = Boolean(mainRecSlot4Type && mainRecSlot4Type === route.mainType);
        const recBadge = isRec ? `<span class="badge badge-accent">${escapeHtml(t('swap.recBadge'))}</span>` : '';
        const routeTitle = `${t('swap.slot4Route', { stat: route.mainMsg ? resolveMsg(route.mainMsg, route.mainLabel) : statLabel(route.mainType) })}`;

        if (route.ok) {
          const rp = route.planB || route.planA;
          const gapPct = (((rp.verified.expectedDamage - res.baselineDamage) / res.baselineDamage) * 100).toFixed(2);
          return `
            <div class="swap-slot4-card ${isRec ? 'is-recommended' : ''}">
              <h5>
                <span>${escapeHtml(routeTitle)}</span>
                ${recBadge}
                <span class="badge badge-ok">${escapeHtml(t('swap.catchUp'))}</span>
                ${renderBalanceBadge(rp)}
              </h5>
              <div class="muted">${keptBaseText(rp)}</div>
              <div style="margin-top:4px;">${renderRollLine('swap.atLeast', rp)}</div>
              ${formatDiscAllocationLine(rp)}
              <div class="muted" style="margin-top:4px;">
                ${escapeHtml(formatVerifyText(rp.verified, `${Number(gapPct) >= 0 ? '+' : ''}${gapPct}`))}
              </div>
            </div>
          `;
        }

        const m = route.maxAchievable;
        if (!m) {
          return `
            <div class="swap-slot4-card">
              <h5>
                <span>${escapeHtml(routeTitle)}</span>
                <span class="badge badge-warn">${escapeHtml(t('swap.noCombo'))}</span>
              </h5>
              <p class="muted" style="margin:4px 0 0;">${escapeHtml(t('swap.noComboHint'))}</p>
            </div>
          `;
        }
        const gapPct = (((m.verified.expectedDamage - res.baselineDamage) / res.baselineDamage) * 100).toFixed(2);
        const maxPrimary = m.verified.outDef ?? m.verified.inAtk ?? m.verified.sheerForce ?? 0;
        const maxCrit = m.verified.inCritRateRaw ?? m.verified.rawInCritRate ?? 0;
        return `
          <div class="swap-slot4-card">
            <h5>
              <span>${escapeHtml(routeTitle)}</span>
              <span class="badge badge-warn">${escapeHtml(t('swap.maxBelow'))}</span>
            </h5>
            <div class="muted">${keptBaseText(m)}</div>
            <div style="margin-top:4px;">${renderRollLine('swap.maxRolls', m)}</div>
            ${formatDiscAllocationLine(m)}
            <div class="muted" style="margin-top:4px;">
              ${escapeHtml(
                t('swap.maxScore', {
                  def: fmtNum(maxPrimary, 1),
                  crit: fmtPct(maxCrit, 1),
                  score: fmtNum(m.verified.expectedDamage, 1),
                  gap: gapPct,
                })
              )}
            </div>
          </div>
        `;
      })
      .join('');

    const routeLabels = routes.map((r) => (r.mainMsg ? resolveMsg(r.mainMsg, r.mainLabel) : statLabel(r.mainType)));
    const slot4TitleText =
      archKey === 'sharp'
        ? t('swap.slot4Title')
        : t('swap.slot4TitleGeneric', { a: routeLabels[0] || '', b: routeLabels[1] || '' });

    return `
      <div class="swap-slot4-section">
        <div class="swap-slot4-title">${escapeHtml(slot4TitleText)}</div>
        <div class="swap-slot4-grid">${cardsHtml}</div>
      </div>
    `;
  };

  if (!swapRes.ok) {
    if (swapRes.unreachable && swapRes.maxAchievable) {
      const m = swapRes.maxAchievable;
      const mainHint = listJoin(
        m.mainPlan
          .filter((item) => item.slot >= 4)
          .map((item) => t('swap.mainHintItem', { slot: item.slot, stat: statLabel(item.mainStat.type) }))
      );
      const gapPct = (((m.verified.expectedDamage - swapRes.baselineDamage) / swapRes.baselineDamage) * 100).toFixed(2);
      const maxPrimary = m.verified.outDef ?? m.verified.inAtk ?? m.verified.sheerForce ?? 0;
      const maxCrit = m.verified.inCritRateRaw ?? m.verified.rawInCritRate ?? 0;
      swapContainer.innerHTML = `
        <div class="swap-plan">
          <h4>${escapeHtml(t('swap.unreachable'))} <span class="badge badge-warn">${escapeHtml(t('swap.theoryBelow'))}</span></h4>
          <div>${keptBaseText(m)}</div>
          ${mainHint ? `<div class="muted">${escapeHtml(t('swap.extremeMain', { hint: mainHint }))}</div>` : ''}
          <div style="margin-top:4px;">
            ${renderRollLine('swap.maxRolls', m)}
          </div>
          ${formatDiscAllocationLine(m)}
          <div class="muted" style="margin-top:4px;">
            ${escapeHtml(
              t('swap.maxScore', {
                def: fmtNum(maxPrimary, 1),
                crit: fmtPct(maxCrit, 1),
                score: fmtNum(m.verified.expectedDamage, 1),
                gap: gapPct,
              })
            )}
          </div>
        </div>
        ${renderSlot4ComparisonHtml(swapRes)}
        ${equivalentsHtml}
      `;
      return;
    }
    swapContainer.innerHTML = `<p class="muted">${escapeHtml(resolveMsg(swapRes.reasonMsg, swapRes.reason || t('swap.noPlan')))}</p>`;
    return;
  }

  const renderPlanBlock = (title, plan) => {
    if (!plan) return '';
    const mainHint = listJoin(
      plan.mainPlan
        .filter((m) => m.slot >= 4)
        .map((m) => t('swap.mainHintItem', { slot: m.slot, stat: statLabel(m.mainStat.type) }))
    );
    const gapPct = (((plan.verified.expectedDamage - swapRes.baselineDamage) / swapRes.baselineDamage) * 100).toFixed(2);
    return `
      <div class="swap-plan">
        <h4><span>${escapeHtml(title)}</span> ${renderBalanceBadge(plan)}</h4>
        <div>${keptBaseText(plan)}</div>
        ${mainHint ? `<div class="muted">${escapeHtml(t('swap.suggestMain', { hint: mainHint }))}</div>` : ''}
        <div style="margin-top:4px;">
          ${renderRollLine('swap.atLeast', plan)}
        </div>
        ${formatDiscAllocationLine(plan)}
        <div class="muted" style="margin-top:4px;">
          ${escapeHtml(formatVerifyText(plan.verified, `${Number(gapPct) >= 0 ? '+' : ''}${gapPct}`))}
        </div>
      </div>
    `;
  };

  swapContainer.innerHTML = `
    ${renderPlanBlock(t('swap.planA'), swapRes.planA)}
    ${renderPlanBlock(t('swap.planB'), swapRes.planB)}
    ${renderSlot4ComparisonHtml(swapRes)}
    ${equivalentsHtml}
  `;
}

function renderDiagnostics() {
  renderUpgradeSection(lastSearchRes);
  renderSwapSection(lastSearchRes || {});
  applyDiagnosticTabs();
}

function updateDrawerCount() {
  const count = document.getElementById('drawer-disc-count');
  if (count) count.textContent = String(state.discs.length);
  const removeSamplesBtn = document.getElementById('btn-remove-samples');
  if (removeSamplesBtn) {
    removeSamplesBtn.disabled = !state.discs.some(isSampleDisc);
  }
}

function renderOcrTasks() {
  const container = document.getElementById('ocr-status-list');
  if (state.ocrTasks.length === 0) {
    container.innerHTML = '';
  } else {
    container.innerHTML = state.ocrTasks
      .slice(-8)
      .map((task) => {
        const cls =
          task.state === 'done'
            ? 'is-ok'
            : task.state === 'warning' || task.state === 'duplicate'
              ? 'is-warn'
              : task.state === 'error'
                ? 'is-err'
                : '';
        const labelText = task.labelCode
          ? resolveMsg({ code: task.labelCode, params: task.labelParams }, task.label)
          : task.label;
        const messageText = task.code
          ? resolveMsg({ code: task.code, params: task.params }, task.message)
          : task.message;
        return `
          <div class="ocr-status-item ${cls}">
            <span>${escapeHtml(labelText)}</span>
            <span class="muted">${escapeHtml(messageText)}</span>
          </div>
        `;
      })
      .join('');
  }
  renderOcrToast();
}

let sampleToastMessage = '';
let sampleToastTimer = null;

function showSampleLoadFeedback(message) {
  sampleToastMessage = message || '';
  const inlineEl = document.getElementById('sample-load-feedback');
  if (inlineEl) {
    inlineEl.textContent = sampleToastMessage;
    inlineEl.classList.toggle('hidden', !sampleToastMessage);
  }
  renderOcrToast();
  if (sampleToastTimer) clearTimeout(sampleToastTimer);
  if (sampleToastMessage) {
    sampleToastTimer = setTimeout(() => {
      sampleToastTimer = null;
      sampleToastMessage = '';
      const el = document.getElementById('sample-load-feedback');
      if (el) {
        el.textContent = '';
        el.classList.add('hidden');
      }
      renderOcrToast();
    }, 5000);
  }
}

function isSampleDisc(disc) {
  return Boolean(disc && (disc.source === 'sample' || String(disc.id || '').startsWith('sample-')));
}

async function loadSampleDiscs() {
  try {
    const resp = await fetch('./config/sample_discs.json', { cache: 'no-store' });
    if (!resp.ok) throw new Error(`sample_discs.json HTTP ${resp.status}`);
    const samples = await resp.json();
    if (!Array.isArray(samples)) throw new Error('Invalid sample_discs.json');

    const existingIds = new Set(state.discs.map((d) => d?.id).filter(Boolean));
    let added = 0;
    let skipped = 0;

    for (const raw of samples) {
      const id = typeof raw?.id === 'string' ? raw.id.trim() : '';
      if (id && existingIds.has(id)) {
        skipped += 1;
        continue;
      }
      const norm = normalizeDisc(raw, CONFIG);
      norm.source = 'sample';
      norm.validation = validateDisc(norm, CONFIG);
      state.discs.push(norm);
      if (norm.id) existingIds.add(norm.id);
      added += 1;
    }

    persistAndRender();
    showSampleLoadFeedback(t('drawer.loadSamplesDone', { added, skipped }));
  } catch (err) {
    alert(t('dialog.importFail', { error: err?.message || err }));
  }
}

function removeSampleDiscs() {
  const removedIds = new Set(state.discs.filter(isSampleDisc).map((d) => d.id));
  if (removedIds.size === 0) {
    showSampleLoadFeedback(t('drawer.removeSamplesNone'));
    return;
  }

  state.discs = state.discs.filter((d) => !isSampleDisc(d));
  for (const agState of Object.values(state.agentStates || {})) {
    if (!agState?.equippedIds) continue;
    for (const [slot, id] of Object.entries(agState.equippedIds)) {
      if (removedIds.has(id)) {
        delete agState.equippedIds[slot];
      }
    }
  }
  if (removedIds.has(state.expandedId)) state.expandedId = null;
  if (removedIds.has(state.editDraftDiscId)) {
    state.editDraft = null;
    state.editDraftDiscId = null;
  }

  persistAndRender();
  showSampleLoadFeedback(t('drawer.removeSamplesDone', { removed: removedIds.size }));
}

function renderOcrToast() {
  const toast = document.getElementById('ocr-toast');
  if (!toast) return;
  const drawer = document.getElementById('inventory-drawer');
  const active = state.ocrTasks.some((t) => t.state === 'queued' || t.state === 'running');
  const recent = Date.now() - lastOcrDoneAt < 5000;
  const hasDup = state.duplicateQueue.length > 0;

  if (drawer?.open || (!active && !recent && !hasDup && !sampleToastMessage)) {
    toast.classList.add('hidden');
    toast.innerHTML = '';
    return;
  }

  if (!active && !recent && !hasDup && sampleToastMessage) {
    toast.innerHTML = `<span>${escapeHtml(sampleToastMessage)}</span>`;
    toast.classList.remove('hidden');
    return;
  }

  const doneCount = state.ocrTasks.filter((task) => task.state === 'done').length;
  const dupCount = state.duplicateQueue.length;
  toast.innerHTML = `
    <span>${active ? escapeHtml(t('ocr.toastRunning')) : escapeHtml(t('ocr.toastDone', { count: doneCount }))}${hasDup ? `｜<span style="color:var(--warn)">${escapeHtml(t('ocr.toastDup', { count: dupCount }))}</span>` : ''}</span>
    <button type="button" class="btn btn-sm btn-accent" id="btn-toast-open-drawer">${escapeHtml(t('ocr.toastOpen'))}</button>
  `;
  toast.classList.remove('hidden');
  const openBtn = document.getElementById('btn-toast-open-drawer');
  if (openBtn) {
    openBtn.addEventListener('click', () => {
      drawer?.showModal();
      renderOcrToast();
    });
  }

  if (ocrToastTimer) clearTimeout(ocrToastTimer);
  ocrToastTimer = setTimeout(() => {
    ocrToastTimer = null;
    renderOcrToast();
  }, 5000);
}

function renderDuplicateBanner() {
  const container = document.getElementById('dup-banner-container');
  if (state.duplicateQueue.length === 0) {
    container.innerHTML = '';
    return;
  }
  const latest = state.duplicateQueue[0];
  container.innerHTML = `
    <div class="dup-banner">
      <span>${escapeHtml(
        t('ocr.dupDetected', {
          set: getSetName(latest.disc.setId) || latest.disc.setName || t('common.unknownSet'),
          slot: latest.disc.slot,
          level: latest.disc.level,
          count: state.duplicateQueue.length,
        })
      )}</span>
      <div class="inline-row">
        <button type="button" class="btn btn-sm" id="btn-dup-force">${escapeHtml(t('ocr.dupForce'))}</button>
        <button type="button" class="btn btn-sm" id="btn-dup-skip">${escapeHtml(t('ocr.dupSkip'))}</button>
      </div>
    </div>
  `;
  document.getElementById('btn-dup-force').addEventListener('click', () => {
    const item = state.duplicateQueue.shift();
    if (item) {
      state.discs.push(item.disc);
      if (item.file) setSessionFile(item.disc.id, item.file);
      persistAndRender();
    }
    renderDuplicateBanner();
    renderOcrToast();
  });
  document.getElementById('btn-dup-skip').addEventListener('click', () => {
    state.duplicateQueue.shift();
    renderDuplicateBanner();
    renderOcrToast();
  });
}

function renderAll({ recompute = true } = {}) {
  renderTopConditions();
  renderOcrLangGuidance();
  renderSlotTabs();
  renderDiscList();
  renderManualForm();
  if (recompute || !lastSearchRes) {
    computeAndCacheSearch();
  }
  renderBuildTabs();
  renderStage();
  renderDiagnostics();
  renderOcrTasks();
  renderDuplicateBanner();
  renderStorageAlert();
  updateDrawerCount();
}

function addDiscWithDedupe(normDisc, force = false, sourceFile = null) {
  const rank = String(normDisc?.rank || normDisc?.rarity || 'S').trim().toUpperCase();
  if (rank !== 'S') {
    return 'rejected_non_s';
  }
  const validated = validateDisc(normDisc, CONFIG);
  normDisc.validation = validated;
  if (!force && validated.status !== 'pending_review') {
    const fp = discFingerprint(normDisc);
    const exists = state.discs.some((d) => discFingerprint(d) === fp);
    if (exists) {
      state.duplicateQueue.push({ disc: normDisc, fp, file: sourceFile });
      return 'duplicate';
    }
  }
  state.discs.push(normDisc);
  if (sourceFile) setSessionFile(normDisc.id, sourceFile);
  return validated.status;
}

const ocrPendingQueue = [];
let ocrProcessing = false;

/** Keep only the newest tasks so a long session cannot grow memory without bound. */
function pushOcrTask(task) {
  state.ocrTasks.push(task);
  if (state.ocrTasks.length > 30) {
    state.ocrTasks.splice(0, state.ocrTasks.length - 30);
  }
}

function updateModelProgressBar(info) {
  const box = document.getElementById('ocr-model-progress');
  const label = document.getElementById('ocr-model-progress-label');
  const pctEl = document.getElementById('ocr-model-progress-pct');
  const bar = document.getElementById('ocr-model-progress-bar');
  if (!box || !label || !pctEl || !bar) return;

  if (!info || info.phase === 'ready') {
    box.classList.add('hidden');
    return;
  }
  if (info.cacheHit) {
    return;
  }

  const pct = Math.max(0, Math.min(100, Math.round((info.progress || 0) * 100)));
  box.classList.remove('hidden');
  label.textContent = resolveMsg({ code: info.code, params: info.params }, info.message) || t('ocr.modelProgress');
  pctEl.textContent = `${pct}%`;
  bar.style.width = `${pct}%`;
}

async function processOcrQueue() {
  if (ocrProcessing) return;
  ocrProcessing = true;
  try {
    while (ocrPendingQueue.length > 0) {
      const job = ocrPendingQueue.shift();
      try {
        job.task.state = 'running';
        job.task.message = t('ocr.recognizing');
        job.task.code = 'OCR_RECOGNIZING';
        job.task.params = {};
        renderOcrTasks();
        await new Promise((r) => setTimeout(r, 20));

        const res = await recognizeDiscFromFile(job.file, CONFIG, updateModelProgressBar);
        updateModelProgressBar({ phase: 'ready' });

        if (res.errorCode) {
          job.task.state = 'error';
          job.task.code = 'OCR_FAILED';
          job.task.params = {
            errorCode: res.errorCode,
            errorParams: res.errorParams,
            error: res.error || '',
          };
          job.task.message = resolveMsg({ code: job.task.code, params: job.task.params }, res.error || '');
          lastOcrDoneAt = Date.now();
          renderOcrTasks();
          continue;
        }

        const norm = res.disc;
        const outcome = addDiscWithDedupe(norm, false, job.file);
        if (outcome === 'duplicate') {
          job.task.state = 'duplicate';
          job.task.message = t('ocr.duplicateSkipped');
          job.task.code = 'OCR_DUPLICATE_SKIPPED';
          job.task.params = {};
        } else if (outcome === 'pending_review') {
          job.task.state = 'warning';
          job.task.message = t('ocr.pendingReview');
          job.task.code = 'OCR_PENDING_REVIEW';
          job.task.params = {};
        } else if (outcome === 'warning') {
          job.task.state = 'warning';
          job.task.message = t('ocr.importedWithIssues');
          job.task.code = 'OCR_IMPORTED_WITH_ISSUES';
          job.task.params = {};
        } else {
          job.task.state = 'done';
          job.task.code = 'OCR_IMPORTED';
          job.task.params = {
            setId: norm.setId,
            setFallback: norm.setName,
            slot: norm.slot,
            level: norm.level,
            roi: Boolean(res.usedRoi),
          };
          job.task.message = resolveMsg({ code: job.task.code, params: job.task.params }, '');
        }
        lastOcrDoneAt = Date.now();
        // Batch-friendly: refresh the light UI now, coalesce the expensive full render.
        revalidateAllDiscs();
        saveStateWithAlert();
        renderSlotTabs();
        renderDiscList();
        renderOcrTasks();
        renderDuplicateBanner();
        updateDrawerCount();
        scheduleHeavyRender(250);
        await new Promise((r) => setTimeout(r, 20));
      } catch (err) {
        // 單張失敗不中斷其餘圖片
        job.task.state = 'error';
        job.task.code = 'OCR_FAILED';
        job.task.params = {
          errorCode: err?.code,
          errorParams: err?.params,
          error: err?.message || String(err),
        };
        job.task.message = resolveMsg({ code: job.task.code, params: job.task.params }, err?.message || String(err));
        lastOcrDoneAt = Date.now();
        renderOcrTasks();
      }
    }
  } finally {
    ocrProcessing = false;
    if (ocrPendingQueue.length === 0) flushHeavyRender();
  }
}

function enqueueImageFiles(fileList) {
  const files = Array.from(fileList || []).filter((f) => f && f.type.startsWith('image/'));
  if (files.length === 0) return;
  for (const file of files) {
    const task = {
      id: `ocr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      label: file.name || t('ocr.clipboard'),
      state: 'queued',
      message: t('ocr.queued'),
      code: 'OCR_QUEUED',
      params: {},
    };
    pushOcrTask(task);
    ocrPendingQueue.push({ file, task });
  }
  renderOcrTasks();
  processOcrQueue();
}

async function rescanDiscWithFile(discId, file) {
  if (!file) return;
  const idx = state.discs.findIndex((d) => d.id === discId);
  if (idx === -1) return;

  setSessionFile(discId, file);
  const targetDisc = state.discs[idx];
  const task = {
    id: `rescan_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    label: t('ocr.rescanLabel', {
      name: file.name || getSetName(targetDisc.setId) || targetDisc.setName || t('ocr.screenshot'),
    }),
    labelCode: 'OCR_RESCAN_LABEL',
    labelParams: {
      name: file.name || '',
      setId: targetDisc.setId || '',
      setFallback: targetDisc.setName || '',
      nameFallbackKey: 'ocr.screenshot',
    },
    state: 'running',
    message: t('ocr.rescanning'),
    code: 'OCR_RESCANNING',
    params: {},
  };
  pushOcrTask(task);
  renderOcrTasks();

  try {
    const res = await recognizeDiscFromFile(file, CONFIG, updateModelProgressBar);
    updateModelProgressBar({ phase: 'ready' });

    if (res.errorCode) {
      task.state = 'error';
      task.code = 'OCR_RESCAN_FAILED';
      task.params = {
        errorCode: res.errorCode,
        errorParams: res.errorParams,
        error: res.error || '',
      };
      task.message = resolveMsg({ code: task.code, params: task.params }, res.error || '');
      lastOcrDoneAt = Date.now();
      renderOcrTasks();
      return;
    }

    const curIdx = state.discs.findIndex((d) => d.id === discId);
    if (curIdx === -1) {
      task.state = 'warning';
      task.code = 'OCR_RESCAN_DELETED';
      task.params = {};
      task.message = resolveMsg({ code: task.code, params: task.params }, t('ocr.rescanDeleted'));
      lastOcrDoneAt = Date.now();
      renderOcrTasks();
      return;
    }
    const prev = state.discs[curIdx];
    const updated = normalizeDisc(
      {
        ...res.disc,
        id: prev.id,
      },
      CONFIG
    );
    updated.validation = validateDisc(updated, CONFIG);
    state.discs[curIdx] = updated;
    if (state.editDraftDiscId === updated.id) {
      state.editDraft = null;
      state.editDraftDiscId = null;
    }

    if (updated.validation.status === 'pending_review') {
      task.state = 'warning';
      task.message = t('ocr.rescanPending');
      task.code = 'OCR_RESCAN_PENDING';
      task.params = {};
    } else if (updated.validation.status === 'warning') {
      task.state = 'warning';
      task.message = t('ocr.rescanIssues');
      task.code = 'OCR_RESCAN_ISSUES';
      task.params = {};
    } else {
      task.state = 'done';
      task.code = 'OCR_RESCAN_DONE';
      task.params = {
        setId: updated.setId,
        setFallback: updated.setName,
        slot: updated.slot,
        level: updated.level,
      };
      task.message = resolveMsg({ code: task.code, params: task.params }, '');
    }
    lastOcrDoneAt = Date.now();
    persistAndRender();
  } catch (err) {
    task.state = 'error';
    task.code = 'OCR_RESCAN_FAILED';
    task.params = {
      errorCode: err?.code,
      errorParams: err?.params,
      error: err?.message || String(err),
    };
    task.message = resolveMsg({ code: task.code, params: task.params }, err?.message || String(err));
    lastOcrDoneAt = Date.now();
    renderOcrTasks();
  }
}

function triggerRescanFilePicker(discId) {
  pendingRescanDiscId = discId;
  if (rescanFileInput) {
    rescanFileInput.value = '';
    rescanFileInput.click();
  }
}

function bindEvents() {
  document.getElementById('sel-weapon').addEventListener('change', (e) => {
    state.options.weaponId = e.target.value;
    persistAndRender();
  });
  document.getElementById('sel-refinement').addEventListener('change', (e) => {
    state.options.refinement = Number(e.target.value) || 1;
    persistAndRender();
  });
  document.getElementById('sel-set4').addEventListener('change', (e) => {
    state.options.set4Id = e.target.value;
    persistAndRender();
  });
  document.getElementById('sel-set2').addEventListener('change', (e) => {
    state.options.set2Id = e.target.value;
    persistAndRender();
  });
  const agentSwitcher = document.getElementById('agent-switcher');
  agentSwitcher?.addEventListener('click', (e) => {
    const trigger = e.target.closest('[data-arch-trigger]');
    if (trigger) {
      const arch = trigger.getAttribute('data-arch-trigger');
      toggleAgentPopover(arch);
      return;
    }
    const btn = e.target.closest('[data-agent-id]');
    if (!btn) return;
    const agentId = btn.getAttribute('data-agent-id');
    openAgentGroupArch = null;
    if (agentId && agentId !== state.activeAgentId) {
      switchActiveAgent(agentId);
    } else {
      renderAgentSwitcher();
    }
  });
  document.addEventListener('click', (e) => {
    if (openAgentGroupArch !== null && agentSwitcher && e.target.isConnected && !agentSwitcher.contains(e.target)) {
      closeAgentPopover();
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && openAgentGroupArch !== null) {
      closeAgentPopover({ restoreFocus: true });
    }
  });
  document.getElementById('teammate-controls')?.addEventListener('change', (e) => {
    const agentOptInput = e.target.closest('input[data-agent-opt]');
    if (agentOptInput) {
      const optId = agentOptInput.getAttribute('data-agent-opt');
      const agentCfg = getActiveAgentCfg();
      const optDefs = agentCfg?.agentOptions || [];
      const opts = getActiveOptions();
      if (!opts.agentOptions) opts.agentOptions = {};
      if (optId) {
        const checked = agentOptInput.checked;
        opts.agentOptions[optId] = checked;
        if (checked) {
          const def = optDefs.find((o) => o.id === optId);
          for (const reqId of def?.requires || []) {
            opts.agentOptions[reqId] = true;
          }
        } else {
          for (const o of optDefs) {
            if (Array.isArray(o.requires) && o.requires.includes(optId)) {
              opts.agentOptions[o.id] = false;
            }
          }
        }
        renderTeammateControls();
      }
      persistAndRender();
      return;
    }
    const input = e.target.closest('input[data-tm-id]');
    if (!input) return;
    const tmId = input.getAttribute('data-tm-id');
    const opts = getActiveOptions();
    if (!opts.teammates) opts.teammates = {};
    if (!opts.teammates[tmId]) opts.teammates[tmId] = { enabled: false, subOptions: {} };
    if (!opts.teammates[tmId].subOptions) opts.teammates[tmId].subOptions = {};
    if (input.hasAttribute('data-tm-main')) {
      opts.teammates[tmId].enabled = input.checked;
      renderTeammateControls();
    } else {
      const subId = input.getAttribute('data-tm-sub');
      if (subId) opts.teammates[tmId].subOptions[subId] = input.checked;
    }
    persistAndRender();
  });

  // Globe language switcher: toggle menu, pick a language, close on outside click / Escape.
  const langSwitcher = document.getElementById('lang-switcher');
  const langToggle = document.getElementById('btn-lang-toggle');
  const langMenu = document.getElementById('lang-menu');
  if (langSwitcher && langToggle && langMenu) {
    langToggle.addEventListener('click', () => {
      toggleLangMenu();
    });
    langMenu.addEventListener('click', async (e) => {
      const option = e.target.closest('.lang-option');
      if (!option) return;
      const nextLang = option.getAttribute('data-lang');
      if (nextLang && nextLang !== getLang()) {
        await switchLanguageUI(nextLang);
      }
      closeLangMenu();
      langToggle.focus();
    });
    document.addEventListener('click', (e) => {
      if (!langSwitcher.contains(e.target)) closeLangMenu();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeLangMenu();
    });
  }

  const drawer = document.getElementById('inventory-drawer');
  document.getElementById('btn-open-drawer').addEventListener('click', () => {
    drawer.showModal();
    renderOcrToast();
  });
  document.getElementById('btn-close-drawer').addEventListener('click', () => drawer.close());
  drawer.addEventListener('click', (e) => {
    if (e.target === drawer) drawer.close();
  });
  drawer.addEventListener('close', () => renderOcrToast());

  // Ranking tabs and slot highlights only redraw the main stage; no findTopBuilds re-run.
  document.getElementById('build-tabs').addEventListener('click', (e) => {
    const tab = e.target.closest('[data-view]');
    if (!tab || tab.disabled) return;
    const key = tab.dataset.view === 'equipped' ? 'equipped' : Number(tab.dataset.view);
    if (state.viewKey === key) return;
    state.viewKey = key;
    renderBuildTabs();
    renderStage();
  });

  // 原地切換總面板 / 屬性加成；只重繪 6 格，不重跑窮舉搜尋。
  document.getElementById('attr-mode-toggle').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-attr-mode]');
    if (!btn) return;
    const mode = btn.dataset.attrMode === 'bonus' ? 'bonus' : 'total';
    if (state.attrMode === mode) return;
    state.attrMode = mode;
    const ev = getViewEval();
    if (ev) renderStatGrid(ev);
  });

  const selectSlot = (slot) => {
    if (!Number.isInteger(slot) || slot < 1 || slot > 6 || state.selectedSlot === slot) return;
    state.selectedSlot = slot;
    renderStage();
  };
  document.getElementById('disc-wheel').addEventListener('click', (e) => {
    const node = e.target.closest('[data-slot]');
    if (node) selectSlot(Number(node.dataset.slot));
  });
  document.getElementById('disc-detail-grid').addEventListener('click', (e) => {
    const card = e.target.closest('[data-slot]');
    if (card) selectSlot(Number(card.dataset.slot));
  });

  document.querySelector('.diag-tabs').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-diag-tab]');
    if (!btn || btn.classList.contains('hidden')) return;
    state.diagTab = btn.dataset.diagTab;
    applyDiagnosticTabs();
  });

  // Local icons fail gracefully via a capture-phase listener (no inline onerror).
  document.addEventListener(
    'error',
    (e) => {
      const img = e.target;
      if (!(img instanceof HTMLImageElement)) return;
      const kind = img.dataset.fallback;
      if (!kind) return;
      const parent = img.parentElement;
      if (parent) parent.classList.add('icon-fallback', `icon-fallback-${kind}`);
    },
    true
  );

  const openManualKiosk = () => {
    state.showManualForm = true;
    state.manualFeedback = '';
    if (!state.manualDraft) state.manualDraft = createDefaultManualDraft();
    renderManualForm();
  };

  document.getElementById('btn-toggle-manual').addEventListener('click', () => {
    if (state.showManualForm) {
      state.showManualForm = false;
      state.manualFeedback = '';
      renderManualForm();
    } else {
      openManualKiosk();
    }
  });

  const nonZhOpenBtn = document.getElementById('btn-nonzh-open-manual');
  if (nonZhOpenBtn) {
    nonZhOpenBtn.addEventListener('click', openManualKiosk);
  }

  const lightbox = document.getElementById('ocr-image-lightbox');
  const lightboxCloseBtn = document.getElementById('btn-close-lightbox');
  if (lightboxCloseBtn) {
    lightboxCloseBtn.addEventListener('click', closeSourceImageLightbox);
  }
  if (lightbox) {
    lightbox.addEventListener('click', (e) => {
      if (e.target === lightbox) closeSourceImageLightbox();
    });
  }

  const handleKioskClick = (draft, target, rerender) => {
    const btn = target.closest('[data-kiosk-action]');
    if (!btn || !draft) return false;
    const action = btn.dataset.kioskAction;
    applyKioskAction(draft, action, {
      value: btn.dataset.kioskVal,
      idx: btn.dataset.kioskIdx,
      rolls: btn.dataset.kioskRolls,
    });
    rerender();
    return true;
  };

  const handleKioskChange = (draft, target, rerender) => {
    if (!draft) return false;
    if (target.matches('[data-kiosk-select="setId"]')) {
      applyKioskAction(draft, 'setId', { value: target.value });
      rerender();
      return true;
    }
    if (target.matches('[data-kiosk-input="level"]')) {
      applyKioskAction(draft, 'setLevel', { value: target.value });
      rerender();
      return true;
    }
    if (target.matches('[data-kiosk-input="mainValue"]')) {
      applyKioskAction(draft, 'setMainValue', { value: target.value });
      return true;
    }
    if (target.matches('[data-kiosk-sub-val]')) {
      const idx = Number(target.dataset.kioskSubVal);
      const item = draft.substats[idx];
      if (item) {
        snapSubstatInputValue(target, item.type);
        applyKioskAction(draft, 'setSubValue', { idx, value: target.value });
        rerender();
      }
      return true;
    }
    return false;
  };

  const handleKioskInput = (draft, target) => {
    if (!draft) return false;
    if (target.matches('[data-kiosk-input="level"]')) {
      const num = Number(target.value);
      if (Number.isFinite(num)) draft.level = Math.max(0, Math.min(15, Math.trunc(num)));
      return true;
    }
    if (target.matches('[data-kiosk-input="mainValue"]')) {
      applyKioskAction(draft, 'setMainValue', { value: target.value });
      return true;
    }
    if (target.matches('[data-kiosk-sub-val]')) {
      const idx = Number(target.dataset.kioskSubVal);
      const item = draft.substats[idx];
      if (item) {
        snapSubstatInputValue(target, item.type, { onlyFloatNoise: true });
        applyKioskAction(draft, 'setSubValue', { idx, value: target.value });
      }
      return true;
    }
    return false;
  };

  // Manual quick kiosk delegation
  const manualFormBox = document.getElementById('manual-form-box');
  manualFormBox.addEventListener('click', (e) => {
    if (e.target.closest('[data-manual-cancel]')) {
      state.showManualForm = false;
      state.manualFeedback = '';
      renderManualForm();
      return;
    }

    const submitBtn = e.target.closest('[data-manual-submit]');
    if (submitBtn && state.manualDraft) {
      const mode = submitBtn.dataset.manualSubmit;
      const raw = buildDiscRawFromDraft(state.manualDraft);
      const norm = normalizeDisc(raw, CONFIG);
      addDiscWithDedupe(norm, false);
      if (mode === 'next') {
        const nextSlot = (state.manualDraft.slot % 6) + 1;
        const setLabel = getSetName(norm.setId) || t('common.unknownSet');
        state.manualFeedback = t('drawer.addedToast', {
          set: setLabel,
          slot: norm.slot,
          level: norm.level,
        });
        state.manualDraft = createDefaultManualDraft({
          setId: state.manualDraft.setId,
          slot: nextSlot,
        });
      } else {
        state.showManualForm = false;
        state.manualFeedback = '';
        state.manualDraft = null;
      }
      persistAndRender();
      return;
    }

    handleKioskClick(state.manualDraft, e.target, () => {
      state.manualFeedback = '';
      renderManualForm();
    });
  });
  manualFormBox.addEventListener('change', (e) => {
    handleKioskChange(state.manualDraft, e.target, () => {
      state.manualFeedback = '';
      renderManualForm();
    });
  });
  manualFormBox.addEventListener('input', (e) => {
    handleKioskInput(state.manualDraft, e.target);
  });

  document.getElementById('slot-tabs').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-slot-tab]');
    if (!btn) return;
    state.activeSlotTab = btn.dataset.slotTab;
    renderSlotTabs();
    renderDiscList();
  });

  // 盤庫操作委派（展開編輯、刪除、重新掃描、已裝備互斥切換、點菜機編輯與原圖預覽）
  const discListEl = document.getElementById('disc-list');
  const rerenderExpandedEditor = (editorEl, discId) => {
    const disc = state.discs.find((d) => d.id === discId);
    if (!disc || !editorEl || !state.editDraft) return;
    const issues = disc.validation?.fieldIssues || {};
    const previewUrl = getSessionPreviewUrl(disc.id);
    editorEl.innerHTML = renderDiscKioskHtml(state.editDraft, {
      mode: 'edit',
      disc,
      issues,
      previewUrl,
    });
  };

  discListEl.addEventListener('click', (e) => {
    const zoomBtn = e.target.closest('[data-zoom-src]');
    if (zoomBtn) {
      e.stopPropagation();
      openSourceImageLightbox(zoomBtn.dataset.zoomSrc);
      return;
    }

    const rescanPickBtn = e.target.closest('[data-rescan-pick]');
    if (rescanPickBtn) {
      e.stopPropagation();
      triggerRescanFilePicker(rescanPickBtn.dataset.rescanPick);
      return;
    }

    const rescanBtn = e.target.closest('[data-rescan-disc]');
    if (rescanBtn) {
      e.stopPropagation();
      const id = rescanBtn.dataset.rescanDisc;
      const cachedFile = sessionFiles.get(id);
      if (cachedFile) {
        rescanDiscWithFile(id, cachedFile);
      } else {
        triggerRescanFilePicker(id);
      }
      return;
    }

    const delBtn = e.target.closest('[data-delete-disc]');
    if (delBtn) {
      e.stopPropagation();
      const id = delBtn.dataset.deleteDisc;
      deleteSessionFile(id);
      state.discs = state.discs.filter((d) => d.id !== id);
      for (const agState of Object.values(state.agentStates || {})) {
        for (const [slotKey, eqId] of Object.entries(agState?.equippedIds || {})) {
          if (eqId === id) delete agState.equippedIds[slotKey];
        }
      }
      if (state.expandedId === id) {
        state.expandedId = null;
        state.editDraft = null;
        state.editDraftDiscId = null;
      }
      persistAndRender();
      return;
    }

    const eqBtn = e.target.closest('[data-toggle-equipped]');
    if (eqBtn) {
      e.stopPropagation();
      const id = eqBtn.dataset.toggleEquipped;
      const target = state.discs.find((d) => d.id === id);
      if (target && target.slot >= 1 && target.slot <= 6) {
        const eqIds = getActiveEquippedIds();
        const slotKey = String(target.slot);
        if (eqIds[slotKey] === id) {
          delete eqIds[slotKey];
        } else {
          eqIds[slotKey] = id;
        }
        persistAndRender();
      }
      return;
    }

    const cancelBtn = e.target.closest('[data-cancel-edit]');
    if (cancelBtn) {
      state.expandedId = null;
      state.editDraft = null;
      state.editDraftDiscId = null;
      renderDiscList();
      return;
    }

    const saveBtn = e.target.closest('[data-save-disc]');
    if (saveBtn) {
      const id = saveBtn.dataset.saveDisc;
      const idx = state.discs.findIndex((d) => d.id === id);
      if (idx === -1) return;
      const orig = state.discs[idx];
      const draft = state.editDraftDiscId === id && state.editDraft ? state.editDraft : createEditDraftFromDisc(orig);
      const updatedRaw = buildDiscRawFromDraft(draft, orig);

      state.discs[idx] = normalizeDisc(updatedRaw, CONFIG);
      state.expandedId = null;
      state.editDraft = null;
      state.editDraftDiscId = null;
      persistAndRender();
      return;
    }

    const editorEl = e.target.closest('.disc-editor');
    if (editorEl) {
      const id = editorEl.dataset.editorId;
      const disc = state.discs.find((d) => d.id === id);
      if (disc) {
        const draft = ensureEditDraft(disc);
        if (handleKioskClick(draft, e.target, () => rerenderExpandedEditor(editorEl, id))) {
          return;
        }
      }
    }

    const header = e.target.closest('[data-toggle-disc]');
    if (header) {
      const id = header.dataset.toggleDisc;
      const nextExpanded = state.expandedId === id ? null : id;
      state.expandedId = nextExpanded;
      state.editDraft = null;
      state.editDraftDiscId = null;
      renderDiscList();
    }
  });

  discListEl.addEventListener('input', (e) => {
    const editorEl = e.target.closest('.disc-editor');
    if (!editorEl) return;
    const id = editorEl.dataset.editorId;
    const disc = state.discs.find((d) => d.id === id);
    if (!disc) return;
    handleKioskInput(ensureEditDraft(disc), e.target);
  });

  discListEl.addEventListener('change', (e) => {
    const editorEl = e.target.closest('.disc-editor');
    if (!editorEl) return;
    const id = editorEl.dataset.editorId;
    const disc = state.discs.find((d) => d.id === id);
    if (!disc) return;
    handleKioskChange(ensureEditDraft(disc), e.target, () => rerenderExpandedEditor(editorEl, id));
  });

  rescanFileInput = document.createElement('input');
  rescanFileInput.type = 'file';
  rescanFileInput.accept = 'image/*';
  rescanFileInput.className = 'hidden';
  document.body.appendChild(rescanFileInput);
  rescanFileInput.addEventListener('change', () => {
    const file = rescanFileInput.files?.[0];
    const targetId = pendingRescanDiscId;
    pendingRescanDiscId = null;
    rescanFileInput.value = '';
    if (file && targetId) {
      rescanDiscWithFile(targetId, file);
    }
  });

  // 截圖拖放與選檔
  const dropzone = document.getElementById('dropzone');
  const fileInput = document.getElementById('input-ocr-files');
  dropzone.addEventListener('click', (e) => {
    if (e.target === fileInput) return; // input.click() bubbles back here: guard against recursion
    fileInput.click();
  });
  dropzone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fileInput.click();
    }
  });
  fileInput.addEventListener('change', () => {
    enqueueImageFiles(fileInput.files);
    fileInput.value = '';
  });
  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('drag-over');
  });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('drag-over'));
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('drag-over');
    enqueueImageFiles(e.dataTransfer?.files);
  });

  // 全頁 Ctrl+V 連貼截圖
  window.addEventListener('paste', (e) => {
    const items = Array.from(e.clipboardData?.items || []);
    const imageFiles = items
      .filter((it) => it.kind === 'file' && it.type.startsWith('image/'))
      .map((it) => it.getAsFile())
      .filter(Boolean);
    if (imageFiles.length > 0) {
      e.preventDefault();
      enqueueImageFiles(imageFiles);
    }
  });

  // 備份匯出／匯入／清空／明暗切換
  document.getElementById('btn-export-json').addEventListener('click', () => {
    const jsonText = exportBackupJson(state);
    const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sunbringer_discs_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  });

  const importInput = document.getElementById('input-import-json');
  document.getElementById('btn-import-json').addEventListener('click', () => importInput.click());
  importInput.addEventListener('change', async () => {
    const file = importInput.files?.[0];
    importInput.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const imported = parseBackupJson(text);
      if (imported.options) {
        state.options = sanitizeOptions(imported.options, CONFIG);
      }
      let added = 0;
      let dupes = 0;
      for (const raw of imported.discs) {
        const outcome = addDiscWithDedupe(normalizeDisc(raw, CONFIG), false);
        if (outcome === 'rejected_non_s') continue;
        if (outcome === 'duplicate') dupes += 1;
        else added += 1;
      }
      persistAndRender();
      alert(
        t('dialog.importSuccess', {
          count: added,
          dupes: dupes > 0 ? t('dialog.importDupes', { count: dupes }) : '',
        })
      );
    } catch (err) {
      alert(t('dialog.importFail', { error: err.message || err }));
    }
  });

  document.getElementById('btn-load-samples')?.addEventListener('click', loadSampleDiscs);
  document.getElementById('btn-remove-samples')?.addEventListener('click', removeSampleDiscs);

  document.getElementById('btn-clear-all').addEventListener('click', () => {
    if (!window.confirm(t('dialog.clearConfirm'))) return;
    clearSessionFiles();
    state.discs = [];
    for (const agState of Object.values(state.agentStates || {})) {
      if (agState) agState.equippedIds = {};
    }
    state.duplicateQueue = [];
    state.expandedId = null;
    state.editDraft = null;
    state.editDraftDiscId = null;
    persistAndRender();
  });

  document.getElementById('btn-theme-toggle').addEventListener('click', () => {
    const explicit = document.documentElement.style.colorScheme;
    const isDarkNow =
      explicit === 'dark' ||
      (explicit !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    const next = isDarkNow ? 'light' : 'dark';
    document.documentElement.style.colorScheme = next;
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) meta.setAttribute('content', next);
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch {}
  });
}

function readSavedLang() {
  try {
    return localStorage.getItem(LANG_KEY);
  } catch {
    return null;
  }
}

function renderLanguageMenu() {
  const menu = document.getElementById('lang-menu');
  const toggle = document.getElementById('btn-lang-toggle');
  if (!menu || !toggle) return;
  const current = getLang();
  const optionsHtml = SUPPORTED_LANGS.map((lang) => {
    const isActive = lang === current;
    return `<button type="button" class="lang-option${isActive ? ' is-active' : ''}" role="menuitemradio" aria-checked="${isActive}" data-lang="${escapeHtml(lang)}">${escapeHtml(NATIVE_NAMES[lang] || lang)}</button>`;
  }).join('');
  menu.innerHTML = `
    <div class="lang-menu-head">
      <span>${escapeHtml(t('topbar.langLabel'))}</span>
      <span class="lang-menu-count">${SUPPORTED_LANGS.length}</span>
    </div>
    <div class="lang-options-grid">${optionsHtml}</div>
  `;
  const label = `${t('topbar.langLabel')}：${NATIVE_NAMES[current] || current}`;
  toggle.setAttribute('title', label);
  toggle.setAttribute('aria-label', label);
}

function openLangMenu() {
  const menu = document.getElementById('lang-menu');
  const toggle = document.getElementById('btn-lang-toggle');
  if (!menu || !toggle) return;
  menu.classList.remove('hidden');
  toggle.setAttribute('aria-expanded', 'true');
  toggle.classList.add('is-open');
}

function closeLangMenu() {
  const menu = document.getElementById('lang-menu');
  const toggle = document.getElementById('btn-lang-toggle');
  if (!menu || !toggle) return;
  menu.classList.add('hidden');
  toggle.setAttribute('aria-expanded', 'false');
  toggle.classList.remove('is-open');
}

function toggleLangMenu() {
  const menu = document.getElementById('lang-menu');
  if (!menu) return;
  if (menu.classList.contains('hidden')) openLangMenu();
  else closeLangMenu();
}

/** 切換語系：載入目標語系包 → 寫入 LANG_KEY → 重繪全部畫面（保留 state，不重跑窮舉）。 */
async function switchLanguageUI(nextLang) {
  await switchLanguage(nextLang);
  try {
    localStorage.setItem(LANG_KEY, getLang());
  } catch {}
  applyStaticI18n();
  renderAgentSwitcher();
  populateConditionSelects();
  renderTeammateControls();
  renderLanguageMenu();
  renderAll({ recompute: false });
}

/** Clamp persisted/imported options to values that exist in the current agent config. */
function sanitizeOptions(rawOptions, agentCfg) {
  const defaults = createDefaultAgentState(agentCfg).options;
  const src = rawOptions && typeof rawOptions === 'object' ? rawOptions : {};
  const opts = { ...defaults, ...src };

  const weaponIds = (agentCfg?.weapons || []).map((w) => w.id);
  if (weaponIds.length > 0 && !weaponIds.includes(opts.weaponId)) {
    opts.weaponId = weaponIds.includes(defaults.weaponId) ? defaults.weaponId : weaponIds[0];
  }

  const refinement = Math.trunc(Number(opts.refinement));
  opts.refinement = Number.isFinite(refinement) ? Math.min(5, Math.max(1, refinement)) : 1;

  const fourPieceIds = (agentCfg?.fourPieceOptions || []).map(normalizeSetOptionId).filter(Boolean);
  if (fourPieceIds.length > 0 && !fourPieceIds.includes(opts.set4Id)) {
    opts.set4Id = fourPieceIds.includes(defaults.set4Id) ? defaults.set4Id : fourPieceIds[0];
  }

  const twoPieceIds = (agentCfg?.twoPieceOptions || []).map(normalizeSetOptionId).filter(Boolean);
  const twoPieceAllowed = new Set(['auto', ...twoPieceIds]);
  if (!twoPieceAllowed.has(opts.set2Id)) {
    opts.set2Id = defaults.set2Id || 'auto';
  }

  const nextTeammates = { ...(defaults.teammates || {}) };
  if (src.teammates && typeof src.teammates === 'object') {
    for (const [tmId, tmVal] of Object.entries(src.teammates)) {
      if (nextTeammates[tmId] && tmVal && typeof tmVal === 'object') {
        nextTeammates[tmId] = { ...nextTeammates[tmId], ...tmVal };
      }
    }
  }
  opts.teammates = nextTeammates;

  const nextAgentOptions = {};
  for (const opt of agentCfg?.agentOptions || []) {
    const rawVal = src.agentOptions?.[opt.id];
    nextAgentOptions[opt.id] = rawVal !== undefined ? Boolean(rawVal) : Boolean(opt.defaultEnabled);
  }
  for (const opt of agentCfg?.agentOptions || []) {
    if (nextAgentOptions[opt.id] && Array.isArray(opt.requires)) {
      for (const reqId of opt.requires) {
        if (Object.prototype.hasOwnProperty.call(nextAgentOptions, reqId)) {
          nextAgentOptions[reqId] = true;
        }
      }
    }
  }
  opts.agentOptions = nextAgentOptions;
  return opts;
}

function initTopbarAutoCollapse() {
  const topbar = document.querySelector('.topbar');
  if (!topbar) return;
  const COLLAPSE_Y = 120;
  const EXPAND_Y = 24;
  let ticking = false;

  const update = () => {
    ticking = false;
    const y = window.scrollY;
    const collapsed = topbar.classList.contains('is-collapsed');
    if (!collapsed && y > COLLAPSE_Y) {
      topbar.classList.add('is-collapsed');
      closeAgentPopover();
    } else if (collapsed && y < EXPAND_Y) {
      topbar.classList.remove('is-collapsed');
    }
  };

  window.addEventListener(
    'scroll',
    () => {
      if (!ticking) {
        ticking = true;
        requestAnimationFrame(update);
      }
    },
    { passive: true }
  );
}

async function init() {
  const [discsResp, regResp] = await Promise.all([
    fetch('./config/discs.json', { cache: 'no-store' }),
    fetch('./config/registry.json', { cache: 'no-store' }),
  ]);
  if (!discsResp.ok) throw new Error(`discs.json HTTP ${discsResp.status}`);
  if (!regResp.ok) throw new Error(`registry.json HTTP ${regResp.status}`);

  DISCS_CONFIG = await discsResp.json();
  REGISTRY = await regResp.json();
  CONFIG = DISCS_CONFIG;

  const entries = REGISTRY.agents || [];
  const loadedAgents = await Promise.all(
    entries.map(async (entry) => {
      const resp = await fetch(entry.configPath, { cache: 'no-store' });
      if (!resp.ok) throw new Error(`${entry.configPath} HTTP ${resp.status}`);
      return [entry.id, await resp.json()];
    })
  );
  for (const [id, cfg] of loadedAgents) {
    AGENT_CONFIGS[id] = cfg;
  }

  const initialLang = detectInitialLang({
    search: window.location.search,
    saved: readSavedLang(),
    navigatorLanguages: Array.isArray(navigator.languages) ? [...navigator.languages] : [],
    navigatorLanguage: navigator.language || '',
  });
  await initI18n(initialLang);
  applyStaticI18n();

  const loaded = loadState(REGISTRY, AGENT_CONFIGS);
  state.version = loaded.version || 2;
  state.activeAgentId = AGENT_CONFIGS[loaded.activeAgentId]
    ? loaded.activeAgentId
    : (REGISTRY.defaultAgentId || entries[0]?.id);
  state.inventoryFilterMode = loaded.inventoryFilterMode || 'all';
  state.agentStates = {};
  for (const entry of entries) {
    const cfg = AGENT_CONFIGS[entry.id];
    const rawAg = loaded.agentStates?.[entry.id] || {};
    const defAg = createDefaultAgentState(cfg);
    state.agentStates[entry.id] = {
      options: sanitizeOptions(rawAg.options, cfg),
      equippedIds: { ...defAg.equippedIds, ...(rawAg.equippedIds || {}) },
    };
  }
  state.discs = Array.isArray(loaded.discs) ? loaded.discs : [];
  revalidateAllDiscs();

  renderAgentSwitcher();
  populateConditionSelects();
  renderTeammateControls();
  renderLanguageMenu();
  bindEvents();
  initTopbarAutoCollapse();
  renderAll();

  if (state.discs.length === 0) {
    document.getElementById('inventory-drawer').showModal();
  }
}

init().catch((err) => {
  console.error('init failed:', err);
  document.body.innerHTML = `<pre style="padding:20px;color:red;">${escapeHtml(t('dialog.initFail', { error: err.message || err }))}</pre>`;
});
