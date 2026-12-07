import {
  analyzeUpgradePriorities,
  computeDiscSubstatMeta,
  computeEffectiveSubstats,
  computeSwapSubstatTargets,
  computeTargetOutCritRate,
  evaluateBuild,
  findTopBuilds,
} from './engine.js';
import {
  DEFAULT_OPTIONS,
  THEME_KEY,
  exportBackupJson,
  loadState,
  parseBackupJson,
  saveState,
} from './storage.js';
import { recognizeDiscFromFile } from './ocr_browser.js';
import { discFingerprint, normalizeDisc, validateDisc } from './validator.js';

let CONFIG = null;

const state = {
  options: { ...DEFAULT_OPTIONS },
  discs: [],
  activeSlotTab: 'all',
  expandedId: null,
  ocrTasks: [],
  duplicateQueue: [],
  showManualForm: false,
  // Ephemeral UI state: never persisted to localStorage.
  viewKey: 0,
  selectedSlot: 1,
  diagTab: 'upgrade',
};

let lastSearchRes = null;
let lastOcrDoneAt = 0;
let ocrToastTimer = null;
const sessionFiles = new Map();
let pendingRescanDiscId = null;
let rescanFileInput = null;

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
  return Number(val || 0).toLocaleString('zh-TW', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function statLabel(type) {
  return CONFIG?.stats?.[type]?.label || type || '未知';
}

function formatStatValue(type, value) {
  if (!Number.isFinite(value)) return '—';
  const suffix = CONFIG?.stats?.[type]?.isPct ? '%' : '';
  return `${value}${suffix}`;
}

function getSetName(setId) {
  return CONFIG?.discSets?.find((s) => s.id === setId)?.name || setId || '未知套裝';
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

function persistAndRender() {
  revalidateAllDiscs();
  saveState(state);
  renderAll();
}

function renderTopConditions() {
  const selWeapon = document.getElementById('sel-weapon');
  const selRef = document.getElementById('sel-refinement');
  const selSet4 = document.getElementById('sel-set4');
  const selSet2 = document.getElementById('sel-set2');

  selWeapon.value = state.options.weaponId;
  const weapon = CONFIG.weapons.find((w) => w.id === state.options.weaponId);
  if (weapon?.hasRefinement) {
    selRef.classList.remove('hidden');
    selRef.value = String(state.options.refinement || 1);
  } else {
    selRef.classList.add('hidden');
  }

  selSet4.value = state.options.set4Id;
  selSet2.value = state.options.set2Id;

  const targetOutCr = computeTargetOutCritRate(state.options, CONFIG);
  document.getElementById('target-cr-value').textContent = fmtPct(targetOutCr, 1);

  const set4Name = getSetName(state.options.set4Id);
  const noteParts = [`${set4Name} 4`, weapon?.shortName || weapon?.name || ''];
  if (state.options.set4Id === '34200') {
    noteParts.push('需初始防 ≥1800 吃滿 +16% 暴率');
  }
  document.getElementById('target-cr-note').textContent = noteParts.join('｜');

  const dupAlert = document.getElementById('duplicate-set-alert');
  if (dupAlert) {
    const isDuplicateSet =
      Boolean(state.options.set2Id) &&
      state.options.set2Id !== 'auto' &&
      state.options.set2Id === state.options.set4Id;
    if (isDuplicateSet) {
      dupAlert.textContent = `⚠ 2 件套與 4 件套不可同為《${set4Name}》，無法觸發 4+2 雙套裝效果，請改選其他 2 件套或「自動挑選最優 2 件套」。`;
      dupAlert.classList.remove('hidden');
    } else {
      dupAlert.textContent = '';
      dupAlert.classList.add('hidden');
    }
  }
}

function populateConditionSelects() {
  const selWeapon = document.getElementById('sel-weapon');
  selWeapon.innerHTML = CONFIG.weapons
    .map((w) => `<option value="${escapeHtml(w.id)}">${escapeHtml(w.shortName || w.name)}</option>`)
    .join('');

  const selSet4 = document.getElementById('sel-set4');
  selSet4.innerHTML = CONFIG.fourPieceOptions
    .map((id) => `<option value="${escapeHtml(id)}">${escapeHtml(getSetName(id))}</option>`)
    .join('');

  const selSet2 = document.getElementById('sel-set2');
  const twoPieceIds = Array.isArray(CONFIG.twoPieceOptions) ? CONFIG.twoPieceOptions : ['31000'];
  const twoPieceSets = twoPieceIds
    .map((id) => CONFIG.discSets.find((s) => s.id === id))
    .filter(Boolean);
  selSet2.innerHTML =
    `<option value="auto">自動挑選最優 2 件套</option>` +
    twoPieceSets
      .map((s) => {
        const desc = s.twoPiece?.label ? `（${s.twoPiece.label}）` : '';
        return `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)}${escapeHtml(desc)}</option>`;
      })
      .join('');
}

function renderSlotTabs() {
  const counts = { all: state.discs.length, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 };
  for (const d of state.discs) {
    if (d.slot >= 1 && d.slot <= 6) counts[d.slot] += 1;
  }

  const tabsEl = document.getElementById('slot-tabs');
  const tabs = [
    { key: 'all', label: `全部 (${counts.all})` },
    ...[1, 2, 3, 4, 5, 6].map((s) => ({ key: String(s), label: `${s} 號 (${counts[s]})` })),
  ];
  tabsEl.innerHTML = tabs
    .map(
      (t) =>
        `<button type="button" class="tab-btn ${state.activeSlotTab === t.key ? 'active' : ''}" data-slot-tab="${t.key}">${escapeHtml(t.label)}</button>`
    )
    .join('');

  document.getElementById('inventory-count').textContent = String(state.discs.length);
  const equippedSlots = new Set(
    state.discs.filter((d) => d.equipped && d.validation?.status !== 'pending_review').map((d) => d.slot)
  );
  document.getElementById('equipped-summary').textContent = `已裝備：${equippedSlots.size} / 6`;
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
    `<option value="">-- 無 --</option>` +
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
    `<option value="">-- 選擇套裝 --</option>` +
    CONFIG.discSets
      .map(
        (s) =>
          `<option value="${escapeHtml(s.id)}" ${s.id === selectedSetId ? 'selected' : ''}>${escapeHtml(s.name)}</option>`
      )
      .join('')
  );
}

function renderDiscEditorHtml(disc) {
  const v = disc.validation || {};
  const issues = v.fieldIssues || {};
  const subs = [...(disc.substats || [])];
  while (subs.length < 4) subs.push({ type: '', value: '' });

  return `
    <div class="disc-editor" data-editor-id="${escapeHtml(disc.id)}">
      <div class="editor-grid">
        <div class="field-group">
          <label>套裝</label>
          <select data-field="setId" class="${issues.set ? 'field-error' : ''}">
            ${buildSetOptionsHtml(disc.setId || '')}
          </select>
        </div>
        <div class="field-group">
          <label>槽位</label>
          <select data-field="slot" class="${issues.slot ? 'field-error' : ''}">
            ${[1, 2, 3, 4, 5, 6]
              .map((s) => `<option value="${s}" ${disc.slot === s ? 'selected' : ''}>${s} 號位</option>`)
              .join('')}
          </select>
        </div>
        <div class="field-group">
          <label>等級 (+0~+15)</label>
          <input type="number" min="0" max="15" step="1" data-field="level" class="${issues.level ? 'field-error' : ''}" value="${disc.level ?? 15}">
        </div>
      </div>

      <div class="editor-grid">
        <div class="field-group">
          <label>主詞條</label>
          <select data-field="mainType" class="${issues.mainStat ? 'field-error' : ''}">
            ${buildMainStatOptionsHtml(disc.slot || 1, disc.mainStat?.type || '')}
          </select>
        </div>
        <div class="field-group">
          <label>主詞條數值</label>
          <input type="number" step="0.1" data-field="mainValue" class="${issues.mainStat ? 'field-error' : ''}" value="${disc.mainStat?.value ?? ''}">
        </div>
      </div>

      <div class="field-group">
        <label>副詞條（按單跳步進調整；百分比填如 9.6，固定值填如 15）</label>
        ${subs
          .slice(0, 4)
          .map((sub, idx) => {
            const bounds = getSubstatInputBounds(sub.type);
            return `
          <div class="substat-row">
            <select data-sub-type="${idx}" class="${(issues.substats || []).includes(idx) ? 'field-error' : ''}">
              ${buildSubstatOptionsHtml(sub.type || '')}
            </select>
            <input type="number" step="${bounds.step}" ${bounds.min ? `min="${bounds.min}"` : ''} ${bounds.max ? `max="${bounds.max}"` : ''} data-sub-val="${idx}" class="${(issues.substats || []).includes(idx) ? 'field-error' : ''}" value="${sub.value ?? ''}" placeholder="數值">
            <button type="button" class="btn btn-sm" data-clear-sub="${idx}" title="清除此副詞條">✕</button>
          </div>`;
          })
          .join('')}
      </div>

      <div class="inline-row">
        <button type="button" class="btn btn-sm btn-primary" data-save-disc="${escapeHtml(disc.id)}">儲存並重算</button>
        <button type="button" class="btn btn-sm" data-rescan-pick="${escapeHtml(disc.id)}">更換截圖重掃</button>
        <button type="button" class="btn btn-sm" data-cancel-edit="${escapeHtml(disc.id)}">收合</button>
      </div>
      ${
        Array.isArray(disc.ocrRawRows) && disc.ocrRawRows.length > 0
          ? `<details class="ocr-raw-details" style="margin-top:6px;">
              <summary class="muted" style="cursor:pointer;">查看 OCR 原始辨識文字（${disc.ocrRawRows.length} 行）</summary>
              <pre style="margin:6px 0 0;padding:8px;border-radius:6px;background:var(--surface);border:1px solid var(--border);font-family:var(--mono);font-size:0.75rem;white-space:pre-wrap;word-break:break-word;">${escapeHtml(disc.ocrRawRows.join('\n'))}</pre>
            </details>`
          : ''
      }
    </div>
  `;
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
    listEl.innerHTML = `<p class="muted">目前此槽位尚無驅動盤。可拖曳截圖、<code>Ctrl+V</code> 貼上或點擊「＋ 手動新增」。</p>`;
    return;
  }

  listEl.innerHTML = sorted
    .map((disc) => {
      const v = disc.validation || { status: 'ok', warnings: [], notices: [] };
      const statusBadge =
        v.status === 'pending_review'
          ? '<span class="badge badge-danger">待確認（不計入）</span>'
          : v.status === 'warning'
            ? '<span class="badge badge-warn">異常待修</span>'
            : '<span class="badge badge-ok">正常</span>';
      const eqBadge = disc.equipped ? '<span class="badge badge-accent">已裝備</span>' : '';
      const slotLabel = disc.slot ? `${disc.slot} 號` : '? 號';
      const lvlLabel = Number.isInteger(disc.level) ? `+${disc.level}` : '+?';
      const mainStr = disc.mainStat?.type
        ? `${statLabel(disc.mainStat.type)} ${formatStatValue(disc.mainStat.type, disc.mainStat.value)}`
        : '主詞條缺失';
      const subStr = (disc.substats || [])
        .map((s) => `${CONFIG.stats[s.type]?.short || statLabel(s.type)} ${formatStatValue(s.type, s.value)}`)
        .join(' / ');

      return `
        <div class="disc-item status-${escapeHtml(v.status)} ${disc.equipped ? 'is-equipped' : ''}">
          <div class="disc-header" data-toggle-disc="${escapeHtml(disc.id)}">
            <div class="disc-title">
              <span class="badge badge-slot">${escapeHtml(slotLabel)}</span>
              <span>${escapeHtml(disc.setName || '未辨識套裝')} ${escapeHtml(lvlLabel)}</span>
              ${statusBadge}
              ${eqBadge}
            </div>
            <div class="inline-row">
              <button type="button" class="btn btn-sm" data-rescan-disc="${escapeHtml(disc.id)}" title="${sessionFiles.has(disc.id) ? '使用原截圖重新辨識' : '選擇截圖重新掃描'}">重新掃描</button>
              ${
                v.status !== 'pending_review'
                  ? `<button type="button" class="btn btn-sm" data-toggle-equipped="${escapeHtml(disc.id)}">${disc.equipped ? '卸下' : '設為已裝備'}</button>`
                  : ''
              }
              <button type="button" class="btn btn-sm btn-danger" data-delete-disc="${escapeHtml(disc.id)}">刪除</button>
            </div>
          </div>

          <div class="disc-subline">
            <span><strong>主：</strong>${escapeHtml(mainStr)}</span>
            <span><strong>副：</strong>${escapeHtml(subStr || '無')}</span>
            ${v.totalRolls !== null && v.totalRolls !== undefined ? `<span>(${v.totalRolls} 跳)</span>` : ''}
          </div>

          ${
            v.warnings?.length
              ? `<div class="disc-warnings">${v.warnings.map((w) => `⚠ ${escapeHtml(w)}`).join('<br>')}</div>`
              : ''
          }
          ${
            v.notices?.length
              ? `<div class="disc-notices">${v.notices.map((n) => `ℹ ${escapeHtml(n)}`).join('｜')}</div>`
              : ''
          }
          ${disc.note ? `<div class="muted">備註：${escapeHtml(disc.note)}</div>` : ''}

          ${state.expandedId === disc.id ? renderDiscEditorHtml(disc) : ''}
        </div>
      `;
    })
    .join('');
}

function renderManualForm() {
  const box = document.getElementById('manual-form-box');
  if (!state.showManualForm) {
    box.classList.add('hidden');
    box.innerHTML = '';
    return;
  }
  box.classList.remove('hidden');
  const defaultSlot = state.activeSlotTab === 'all' ? 4 : Number(state.activeSlotTab);
  const defaultMain = CONFIG.slotMainStats[String(defaultSlot)].allowed[0];
  const defaultVal = CONFIG.slotMainStats[String(defaultSlot)].s15Values[defaultMain];

  box.innerHTML = `
    <div class="editor-grid">
      <div class="field-group">
        <label>套裝</label>
        <select id="man-set">${buildSetOptionsHtml(state.options.set4Id)}</select>
      </div>
      <div class="field-group">
        <label>槽位</label>
        <select id="man-slot">
          ${[1, 2, 3, 4, 5, 6]
            .map((s) => `<option value="${s}" ${s === defaultSlot ? 'selected' : ''}>${s} 號位</option>`)
            .join('')}
        </select>
      </div>
      <div class="field-group">
        <label>等級</label>
        <input id="man-level" type="number" min="0" max="15" value="15">
      </div>
    </div>
    <div class="editor-grid" style="margin-top:8px;">
      <div class="field-group">
        <label>主詞條</label>
        <select id="man-main-type">${buildMainStatOptionsHtml(defaultSlot, defaultMain)}</select>
      </div>
      <div class="field-group">
        <label>主詞條數值</label>
        <input id="man-main-val" type="number" step="0.1" value="${defaultVal}">
      </div>
    </div>
    <div class="field-group" style="margin-top:8px;">
      <label>副詞條（按單跳步進調整）</label>
      ${[0, 1, 2, 3]
        .map((i) => {
          const defType = i === 0 ? 'crit_rate' : i === 1 ? 'def_pct' : '';
          const defVal = i === 0 ? '4.8' : i === 1 ? '9.6' : '';
          const bounds = getSubstatInputBounds(defType);
          return `
        <div class="substat-row">
          <select id="man-sub-type-${i}">${buildSubstatOptionsHtml(defType)}</select>
          <input id="man-sub-val-${i}" type="number" step="${bounds.step}" ${bounds.min ? `min="${bounds.min}"` : ''} ${bounds.max ? `max="${bounds.max}"` : ''} value="${defVal}" placeholder="數值">
          <span></span>
        </div>`;
        })
        .join('')}
    </div>
    <div class="inline-row" style="margin-top:10px;">
      <button id="btn-man-submit" type="button" class="btn btn-sm btn-primary">加入盤庫</button>
      <button id="btn-man-cancel" type="button" class="btn btn-sm">取消</button>
    </div>
  `;

  const manSlot = document.getElementById('man-slot');
  const manMainType = document.getElementById('man-main-type');
  const manMainVal = document.getElementById('man-main-val');

  manSlot.addEventListener('change', () => {
    const slot = Number(manSlot.value);
    const allowed = CONFIG.slotMainStats[String(slot)].allowed;
    manMainType.innerHTML = buildMainStatOptionsHtml(slot, allowed[0]);
    const val = CONFIG.slotMainStats[String(slot)].s15Values[allowed[0]];
    if (val !== undefined) manMainVal.value = String(val);
  });

  manMainType.addEventListener('change', () => {
    const slot = Number(manSlot.value);
    const val = CONFIG.slotMainStats[String(slot)].s15Values[manMainType.value];
    if (val !== undefined) manMainVal.value = String(val);
  });

  for (let i = 0; i < 4; i += 1) {
    const subTypeEl = document.getElementById(`man-sub-type-${i}`);
    const subValEl = document.getElementById(`man-sub-val-${i}`);
    subTypeEl.addEventListener('change', () => {
      applySubstatInputBounds(subValEl, subTypeEl.value, { snapDefault: true });
    });
    subValEl.addEventListener('input', () => {
      snapSubstatInputValue(subValEl, subTypeEl.value, { onlyFloatNoise: true });
    });
    subValEl.addEventListener('change', () => {
      snapSubstatInputValue(subValEl, subTypeEl.value);
    });
  }

  document.getElementById('btn-man-cancel').addEventListener('click', () => {
    state.showManualForm = false;
    renderManualForm();
  });

  document.getElementById('btn-man-submit').addEventListener('click', () => {
    const substats = [];
    for (let i = 0; i < 4; i += 1) {
      const t = document.getElementById(`man-sub-type-${i}`).value;
      const v = Number(document.getElementById(`man-sub-val-${i}`).value);
      if (t && Number.isFinite(v) && v > 0) {
        substats.push({ type: t, value: v });
      }
    }
    const raw = {
      setId: document.getElementById('man-set').value,
      slot: Number(manSlot.value),
      level: Number(document.getElementById('man-level').value),
      rank: 'S',
      mainStat: {
        type: manMainType.value,
        value: Number(manMainVal.value),
      },
      substats,
      source: 'manual',
    };
    const norm = normalizeDisc(raw, CONFIG);
    addDiscWithDedupe(norm, false);
    state.showManualForm = false;
    persistAndRender();
  });
}

function computeAndCacheSearch() {
  lastSearchRes = findTopBuilds(state.discs, state.options, CONFIG, 3);
  const eligible = document.getElementById('eligible-count');
  if (eligible) {
    eligible.textContent = String(lastSearchRes?.diagnostics?.eligibleCount ?? state.discs.length);
  }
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
    return `<span class="badge badge-warn">溢出 +${fmtPct(ev.critOverflow, 1)}</span>`;
  }
  if (ev.isFullCrit) {
    return `<span class="badge badge-ok">滿暴達標</span>`;
  }
  return `<span class="badge badge-danger">未滿暴（差 ${fmtPct(2.0 - ev.inCritRateRaw, 1)}）</span>`;
}

function renderBuildTabs() {
  const container = document.getElementById('build-tabs');
  const searchRes = lastSearchRes || {};
  const topBuilds = searchRes.topBuilds || [];
  const equippedEval = searchRes.equippedEval || null;
  const views = [
    { key: 0, title: '#1 最佳配裝' },
    { key: 1, title: '#2 備選' },
    { key: 2, title: '#3 備選' },
    { key: 'equipped', title: '目前已裝備' },
  ];

  container.innerHTML = views
    .map((view) => {
      const ev = view.key === 'equipped' ? equippedEval : topBuilds[view.key];
      const active = state.viewKey === view.key;
      const disabled = !ev;
      const score = ev ? fmtNum(ev.expectedDamage, 1) : '—';
      const delta =
        ev && typeof ev.deltaPct === 'number'
          ? `<span class="build-tab-score" style="color:${ev.deltaPct >= 0 ? 'var(--ok)' : 'var(--danger)'}">${ev.deltaPct >= 0 ? '+' : ''}${ev.deltaPct.toFixed(2)}%</span>`
          : '';
      const setCombo = ev
        ? `${getSetName(ev.activeSet4Id || state.options.set4Id)} 4 ＋ ${ev.secondarySet2Id ? getSetName(ev.secondarySet2Id) : '散件'} 2`
        : '尚無可用配裝';
      const status = ev ? critStatusHtml(ev) : '';
      return `
        <button type="button" class="build-tab ${active ? 'is-active' : ''}" data-view="${view.key}"
          role="tab" aria-selected="${active}" ${disabled ? 'disabled' : ''}>
          <span class="build-tab-body">
            <span class="build-tab-title">${escapeHtml(view.title)} · ${score}</span>
            <span class="build-tab-sub">${escapeHtml(setCombo)}</span>
          </span>
          <span class="inline-row">${delta}${status}</span>
        </button>
      `;
    })
    .join('');
}

function renderEffWell(ev) {
  const well = document.getElementById('eff-substat-well');
  const eff = computeEffectiveSubstats(ev, CONFIG);
  const noWaste = !eff || eff.wastedCdRolls + eff.wastedCrRolls < 1e-9;
  let wasteNote = '零溢出';
  if (eff && !noWaste) {
    wasteNote = `原 ${eff.rawActualRolls.toFixed(1)} 條 · 超出 200% 先扣暴傷 -${eff.wastedCdRolls.toFixed(1)} 條`;
    if (eff.wastedCrRolls > 1e-9) {
      wasteNote += `，再扣暴率 -${eff.wastedCrRolls.toFixed(1)} 條`;
    }
  }

  const actual = eff ? eff.actualEffectiveRolls.toFixed(1) : '0.0';
  const formula = eff ? eff.formulaEquivalentRolls.toFixed(1) : '0.0';
  const smallDefWeight = eff ? (eff.defFlatRatio * 0.7).toFixed(2) : '0.00';

  const chips = [];
  if (eff && !noWaste) {
    chips.push(`暴率 ${eff.effCrRolls.toFixed(1)}/${eff.rawCrRolls.toFixed(1)}`);
    chips.push(`暴傷 ${eff.effCdRolls.toFixed(1)}/${eff.rawCdRolls.toFixed(1)}`);
  } else if (eff) {
    chips.push(`暴率 ${eff.rawCrRolls.toFixed(1)}`);
    chips.push(`暴傷 ${eff.rawCdRolls.toFixed(1)}`);
  }
  if (eff) {
    chips.push(`大防 ${eff.rawDefPctRolls.toFixed(1)}`);
    chips.push(`小防 ${(eff.rawDefFlatRolls * eff.defFlatRatio).toFixed(1)}`);
  }

  const penText = eff
    ? `穿透值加分項：+${Number(eff.penBonus.rolls.toFixed(1))} 條（+${eff.penBonus.flatPen} 穿透值）· 不計入主總分`
    : '穿透值加分項：+0 條（+0 穿透值）· 不計入主總分';

  well.innerHTML = `
    <div class="eff-metrics">
      <div>
        <div class="eff-metric-label">實得有效副詞條（去溢出）</div>
        <div class="eff-metric-value">${actual} 條</div>
        <div class="eff-metric-note ${noWaste ? '' : 'coral'}">${escapeHtml(wasteNote)}</div>
      </div>
      <div>
        <div class="eff-metric-label">公式換算等效詞條</div>
        <div class="eff-metric-value secondary">${formula} 條</div>
        <div class="eff-metric-note">等價暴率條｜暴率 1.0 / 暴傷 0.7 / 大防 0.7 / 小防 ${smallDefWeight}</div>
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
      `<div class="set-effect-line"><span class="set-name">▸ ${escapeHtml(set4.name)} [4/4]：</span>${escapeHtml(set4.fourPiece.label || '')}</div>`
    );
  }
  for (const setId of ev.activeTwoPieceIds || []) {
    const s = CONFIG.discSets.find((x) => x.id === setId);
    if (s?.twoPiece) {
      lines.push(
        `<div class="set-effect-line is-two"><span class="set-name">▸ ${escapeHtml(s.name)} [2/4]：</span>${escapeHtml(s.twoPiece.label || '')}</div>`
      );
    }
  }
  well.innerHTML = `<div class="set-effects-title">套裝啟用效果</div>${lines.join('') || '<div class="set-effect-line">無启用套裝效果</div>'}`;
}

function renderStatGrid(ev) {
  const grid = document.getElementById('stat-grid');
  const fireFromDiscs = (ev.discs || []).reduce(
    (sum, d) => sum + (d.mainStat?.type === 'fire_dmg' ? Number(d.mainStat.value || 0) / 100 : 0),
    0
  );
  const fireFromSets = (ev.activeTwoPieceIds || []).reduce((sum, id) => {
    const set = CONFIG.discSets.find((s) => s.id === id);
    return sum + (set?.twoPiece?.fireDmg || 0);
  }, 0);
  const outFireDmg = fireFromDiscs + fireFromSets;
  const overflow = ev.critOverflow > 1e-6;

  const cells = [
    { k: '局外初始防禦', v: fmtNum(ev.outDef, 1), cls: 'is-gold' },
    {
      k: '局外等效暴率',
      v: `${fmtPct(ev.outEffCritRate, 1)} / ${fmtPct(ev.targetOutCritRate, 1)}`,
      cls: overflow ? 'is-coral' : '',
    },
    {
      k: '局內暴率',
      v: `${fmtPct(ev.inCritRateRaw, 1)} <small>(有效 ${fmtPct(ev.inCritRateCapped, 1)})</small>`,
      cls: '',
    },
    { k: '局外暴傷', v: fmtPct(ev.outCritDmg, 1), cls: '' },
    { k: '火屬性傷害加成', v: fmtPct(outFireDmg, 1), cls: '' },
    {
      k: '穿透值 / 穿透率',
      v: ev.penRatio > 0 ? `${fmtPct(ev.penRatio, 1)} + ${fmtNum(ev.flatPen, 0)}` : `${fmtNum(ev.flatPen, 0)}`,
      cls: '',
    },
  ];

  grid.innerHTML = cells
    .map((c) => `<div class="stat-cell"><span class="k">${c.k}</span><span class="v ${c.cls}">${c.v}</span></div>`)
    .join('');

  const m = ev.multipliers || {};
  document.getElementById('mult-line').textContent =
    `乘區：防禦 ${fmtNum(m.outDef, 1)} × 增傷 ${Number(m.dmgMult || 0).toFixed(3)} × 防禦區 ${Number(m.defMult || 0).toFixed(4)} × 銳暴區 ${Number(m.critMult || 0).toFixed(4)} × 銳化區 ${Number(m.ruiDmgMult || 0).toFixed(2)}`;
}

function renderWheel(ev) {
  const wheel = document.getElementById('disc-wheel');
  const bySlot = new Map((ev.discs || []).map((d) => [d.slot, d]));
  const weapon = CONFIG.weapons.find((w) => w.id === ev.weaponId);
  const hubText = weapon?.hasRefinement ? `Lv.60 · 精${ev.refinement || 1}` : 'Lv.60';

  const nodes = [1, 2, 3, 4, 5, 6]
    .map((slot) => {
      const d = bySlot.get(slot);
      const selected = state.selectedSlot === slot ? ' is-selected' : '';
      const icon = d
        ? `<img src="${discIconSrc(d.setId)}" data-fallback="disc" alt="">`
        : '<span class="wheel-empty" aria-hidden="true">—</span>';
      return `
        <button type="button" class="wheel-node${selected}" data-slot="${slot}"
          title="${escapeHtml(d ? `${getSetName(d.setId)} ${slot}號 +${d.level}` : `${slot} 號位無盤`)}"
          aria-label="${slot} 號位">
          <span class="slot-tag">[${slot}]</span>
          ${icon}
          <span class="node-name">${escapeHtml(d ? getSetName(d.setId) : '無盤')}</span>
        </button>
      `;
    })
    .join('');

  wheel.innerHTML = `
    <svg class="wheel-bg" viewBox="0 0 296 272" aria-hidden="true">
      <polygon points="148,34 244,85 244,187 148,238 52,187 52,85" fill="none" style="stroke:var(--border-strong)" stroke-width="1.2" stroke-opacity="0.45"></polygon>
      <circle cx="148" cy="136" r="106" fill="none" style="stroke:var(--border-strong)" stroke-width="1" stroke-dasharray="3 4" stroke-opacity="0.5"></circle>
    </svg>
    <div class="wheel-center">
      <img src="${weaponIconSrc(ev.weaponId)}" data-fallback="weapon" alt="${escapeHtml(weapon?.name || '音擎')}">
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
  const highlightMains = new Set(['fire_dmg', 'crit_rate', 'def_pct', 'pen_ratio']);

  grid.innerHTML = [1, 2, 3, 4, 5, 6]
    .map((slot) => {
      const d = bySlot.get(slot);
      const selected = state.selectedSlot === slot ? ' is-selected' : '';
      if (!d) {
        return `<div class="detail-card${selected}" data-slot="${slot}"><div class="detail-title">${slot} 號位</div><div class="muted">尚無驅動盤</div></div>`;
      }
      const meta = computeDiscSubstatMeta(d, ev.baseDef, CONFIG);
      const rows = [...meta.substats].slice(0, 4);
      while (rows.length < 4) rows.push(null);
      const mainIsCore = highlightMains.has(d.mainStat?.type);
      return `
        <div class="detail-card${selected}" data-slot="${slot}">
          <div class="detail-card-head">
            <div>
              <div class="detail-title">${escapeHtml(getSetName(d.setId))}[${slot}]<span class="detail-rank">${escapeHtml(d.rank || 'S')} Lv.${d.level ?? 15}</span></div>
              <span class="detail-rolls">有效 ${meta.actualRolls.toFixed(1)} 條</span>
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
      <strong>4+2 套裝條件重複</strong>
      <p class="muted" style="margin:6px 0 0;">${escapeHtml(searchRes.reason)}</p>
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
      hints.push(`盤庫缺少槽位：${d.missingSlots.map((s) => `${s} 號`).join('、')}`);
    }
    if ((d.set4SlotCount || 0) < 4) {
      hints.push(
        `《${getSetName(state.options.set4Id)}》僅有 ${d.set4SlotCount || 0} 個槽位（${(d.set4Slots || []).join(', ') || '無'}），無法湊齊 4 件套`
      );
    }
    if (state.options.set2Id !== 'auto' && (d.set2SlotsCount || 0) < 2) {
      hints.push(`《${getSetName(state.options.set2Id)}》僅有 ${d.set2SlotsCount || 0} 個槽位，無法湊齊 2 件套`);
    } else if (state.options.set2Id === 'auto' && (d.candidateTwoPieces || []).length === 0) {
      hints.push('盤庫尚無任何異於 4 件套且達 2 個以上槽位之 2 件套');
    }
    diagnostic.innerHTML = `
      <strong>尚無法組成合法 4+2 配裝</strong>
      <p class="muted" style="margin:6px 0 0;">${hints.map(escapeHtml).join('<br>') || '請確認各槽位皆有合法驅動盤且非處於待確認狀態。'}</p>
    `;
    diagnostic.classList.remove('hidden');
    stageGrid.classList.add('hidden');
    detailSection.classList.add('hidden');
    tabsEl.classList.add('hidden');
    return;
  }

  const ev = getViewEval();
  if (!ev) {
    diagnostic.innerHTML = '<strong>尚無可分析的配裝</strong>';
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
  const parts = [];
  if (target.crRolls > 0) parts.push(`暴率 ${target.crRolls}`);
  if (target.defPctRolls > 0) parts.push(`大防 ${target.defPctRolls}`);
  if (target.cdRolls > 0) parts.push(`暴傷 ${target.cdRolls}`);
  return parts.length > 0 ? parts.join('、') : '0 副詞條';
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

  const diag = analyzeUpgradePriorities(targetEval, state.options, CONFIG);
  if (!diag.ok) {
    section.classList.add('hidden');
    container.innerHTML = '';
    return;
  }

  section.classList.remove('hidden');
  subtitle.textContent = `基準：${isTop1 ? '#1 最優配裝' : '目前已裝備 6 盤'}（期望值分數 ${fmtNum(targetEval.expectedDamage, 1)}）`;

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
          ? `<span class="upgrade-gain">實戰潛力 +${pracGain.toFixed(2)}%</span>`
          : `<span class="upgrade-gain is-capped">已近上限</span>`;

      const mainText = s.currentMainStat?.type
        ? `${statLabel(s.currentMainStat.type)} ${formatStatValue(s.currentMainStat.type, s.currentMainStat.value)}`
        : '未知';
      const wrongMainBadge = s.isWrongMainStat
        ? `<span class="badge badge-danger">主詞條不推薦</span>`
        : '';
      const lowLvlBadge =
        s.currentLevel < 15 ? `<span class="badge badge-warn">未滿 +15</span>` : '';

      let targetLineHtml = '';
      if (s.minUpgradeTarget) {
        const t = s.minUpgradeTarget;
        const rollsDesc = formatTargetRollsText(t);
        const mainChangeNote = t.mainChanged
          ? `、改主詞條為「${escapeHtml(statLabel(t.mainStat.type))}」`
          : '';
        let pracExtra = '';
        if (s.practicalTarget && s.practicalTarget.gainPct > t.gainPct + 0.3) {
          pracExtra = `｜實戰畢業參考（${s.practicalRollCap} 條內：${escapeHtml(formatTargetRollsText(s.practicalTarget))}）：可再提升 <strong>+${s.practicalTarget.gainPct.toFixed(2)}%</strong>`;
        }
        targetLineHtml = `
          <div>
            提分門檻：需中 <strong>${t.totalRolls} 條</strong>（${escapeHtml(rollsDesc)}${mainChangeNote}）→ 期望值分數 <strong>+${t.gainPct.toFixed(2)}%</strong>${pracExtra}
          </div>
        `;
      } else {
        targetLineHtml = `
          <div>
            提分門檻：即使拉滿理論極限單盤，總分最多僅再 <strong>+${s.maxGainPct.toFixed(2)}%</strong>
          </div>
        `;
      }

      return `
        <div class="upgrade-item is-${escapeHtml(s.verdict)}">
          <div class="upgrade-item-head">
            <div class="inline-row">
              <span class="badge badge-slot">#${idx + 1}</span>
              <strong>${s.slot} 號｜${escapeHtml(s.setName)} +${s.currentLevel}</strong>
              <span class="badge badge-slot">${s.isFixedMain ? '固定主詞條' : '隨機主詞條'}</span>
              <span class="badge ${verdictBadgeClass(s.verdict)}">${escapeHtml(s.verdictLabel)}</span>
            </div>
            ${rightGainHtml}
          </div>
          <div class="upgrade-meta">
            目前：主 ${escapeHtml(mainText)}｜有效副詞條 ${s.currentCoreRolls} 條（${escapeHtml(s.currentSubstatSummary)}）${wrongMainBadge}${lowLvlBadge}
          </div>
          <div class="upgrade-meta">
            ${targetLineHtml}
          </div>
          <div class="upgrade-reason">${escapeHtml(s.reasonText)}</div>
        </div>
      `;
    })
    .join('');

  container.innerHTML = `
    <div class="upgrade-summary is-${escapeHtml(diag.overallVerdict)}">
      ${escapeHtml(diag.summaryText)}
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

  const top1Set2 = topBuilds[0]?.secondarySet2Id;
  const shouldShowSwap =
    state.options.set4Id === '34200' ||
    (state.options.set2Id !== '31000' &&
      (state.options.set2Id !== 'auto' || (top1Set2 && top1Set2 !== '31000')));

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

  // Baseline damage: prefer "currently equipped", otherwise a star-monument build from inventory.
  let baselineEval = equippedEval;
  let baselineLabel = '目前已裝備（6 盤）';
  if (!baselineEval) {
    const refRes = findTopBuilds(
      state.discs,
      { ...state.options, set4Id: '34300', set2Id: '31000' },
      CONFIG,
      1
    );
    if (refRes.ok) {
      baselineEval = refRes.topBuilds[0];
      baselineLabel = '星之碑 4 ＋ 啄木鳥 2（盤庫最優）';
    }
  }

  if (!baselineEval) {
    swapSubtitle.textContent = '尚無基準配裝';
    swapContainer.innerHTML = `<p class="muted">請先標記 6 顆「目前已裝備」盤子，或保留一組可成形的《星之碑 4 ＋ 啄木鳥 2》作為基準。</p>`;
    return;
  }

  swapSubtitle.textContent = `基準：${baselineLabel}（期望值分數 ${fmtNum(baselineEval.expectedDamage, 1)}）`;
  const swapRes = computeSwapSubstatTargets(state.discs, state.options, baselineEval, CONFIG);

  const eq = swapRes.equivalents || {};
  const equivalentsHtml = `
    <div class="muted" style="margin-top:8px;">
      <strong>替代詞條換算：</strong>
      未滿暴時 <code>1 條暴率 = ${eq.critDmgRollsPerCritRateRoll ?? 1.43} 條局外暴傷</code>
      ${eq.flatPenRollsPerDefPctRoll ? `｜當前點位 <code>1 條大防禦 ≈ ${eq.flatPenRollsPerDefPctRoll} 條穿透值</code>` : ''}
      ${eq.defFlatRollsPerDefPctRoll ? ` / <code>${eq.defFlatRollsPerDefPctRoll} 條小防禦</code>` : ''}
    </div>
  `;

  const formatRollSummaryHtml = (plan) => {
    const parts = [];
    if (plan.crRolls > 0) {
      parts.push(`<strong>暴率 ${plan.crRolls} 條（+${(plan.crRolls * 2.4).toFixed(1)}%）</strong>`);
    }
    if (plan.defPctRolls > 0) {
      parts.push(`<strong>大防禦 ${plan.defPctRolls} 條（+${(plan.defPctRolls * 4.8).toFixed(1)}%）</strong>`);
    }
    if (plan.cdRolls > 0) {
      parts.push(`<strong>暴傷 ${plan.cdRolls} 條（+${(plan.cdRolls * 4.8).toFixed(1)}%）</strong>`);
    }
    if (parts.length === 0) {
      return `無需額外有效副詞條（合計 <strong>0 條</strong>）`;
    }
    return `${parts.join(' ＋ ')}（合計 <strong>${plan.totalRolls} 條</strong>）`;
  };

  const renderBalanceBadge = (plan) => {
    if (!plan || !plan.balanceTier) return '';
    if (plan.balanceTier === 'realistic') {
      return `<span class="badge badge-ok">合理配平（單詞條 ≤3）</span>`;
    }
    if (plan.balanceTier === 'high') {
      return `<span class="badge badge-accent">進階配平（單詞條 ≤4）</span>`;
    }
    const maxRoll = Math.max(5, plan.maxSingleStat || 5);
    return `<span class="badge badge-warn">極限詞條（需單條 +${maxRoll - 1}，較難刷）</span>`;
  };

  const formatDiscAllocationLine = (plan) => {
    const discs = [...(plan?.newDiscs || [])].sort((a, b) => a.slot - b.slot);
    if (discs.length === 0) return '';
    const pieces = discs.map((d) => {
      const subText = (d.substats || [])
        .map((s) => {
          const step = CONFIG.substatRolls?.S?.[s.type];
          const rolls = Number.isFinite(step) && step > 0 ? Math.round(s.value / step) : s.value;
          const shortName = CONFIG.stats?.[s.type]?.short || statLabel(s.type);
          return `${shortName} ${rolls}`;
        })
        .join('、');
      const mainPrefix = d.slot >= 4 ? ` ${statLabel(d.mainStat.type)}主` : '';
      return `${d.slot}號${mainPrefix}（${subText || '0 有效詞條'}）`;
    });
    const hasSlot4CritRate = (plan.mainPlan || []).some(
      (m) => m.slot === 4 && m.mainStat?.type === 'crit_rate'
    );
    const cdConvertNote =
      plan.cdRolls > 0 && hasSlot4CritRate ? '（已自動以暴傷轉換配平 4 號位暴率缺口）' : '';
    return `<div class="swap-alloc-line">各盤參考分攤：${escapeHtml(pieces.join('｜'))}${escapeHtml(cdConvertNote)}</div>`;
  };

  const renderSlot4ComparisonHtml = (res) => {
    if (!res?.slot4Comparisons) return '';
    const routes = [res.slot4Comparisons.crit_rate, res.slot4Comparisons.def_pct].filter(Boolean);
    if (routes.length === 0) return '';

    const mainRecSlot4Type = res.planB?.mainPlan?.find((m) => m.slot === 4)?.mainStat?.type || null;

    const cardsHtml = routes
      .map((route) => {
        const isRec = Boolean(mainRecSlot4Type && mainRecSlot4Type === route.mainType);
        const recBadge = isRec ? '<span class="badge badge-accent">★ 主推</span>' : '';

        if (route.ok) {
          const rp = route.planB || route.planA;
          const gapPct = (((rp.verified.expectedDamage - res.baselineDamage) / res.baselineDamage) * 100).toFixed(2);
          return `
            <div class="swap-slot4-card ${isRec ? 'is-recommended' : ''}">
              <h5>
                <span>4 號 ${escapeHtml(route.mainLabel)}</span>
                ${recBadge}
                <span class="badge badge-ok">可追平</span>
                ${renderBalanceBadge(rp)}
              </h5>
              <div class="muted">保留基底：${escapeHtml(rp.keptSetName)}（${rp.keptDiscs.map((d) => `${d.slot}號`).join('、')}）→ 新刷 ${escapeHtml(rp.newSetName)}（${rp.newSlots.map((s) => `${s}號`).join('、')}）</div>
              <div style="margin-top:4px;">至少須刷出：${formatRollSummaryHtml(rp)}</div>
              ${formatDiscAllocationLine(rp)}
              <div class="muted" style="margin-top:4px;">
                代回驗證：局外防禦 ${fmtNum(rp.verified.outDef, 1)}｜局內暴率 ${fmtPct(rp.verified.inCritRateRaw, 1)}｜期望值分數 ${fmtNum(rp.verified.expectedDamage, 1)}（較基準 ${Number(gapPct) >= 0 ? '+' : ''}${gapPct}%）
              </div>
            </div>
          `;
        }

        const m = route.maxAchievable;
        if (!m) {
          return `
            <div class="swap-slot4-card">
              <h5>
                <span>4 號 ${escapeHtml(route.mainLabel)}</span>
                <span class="badge badge-warn">無可用組合</span>
              </h5>
              <p class="muted" style="margin:4px 0 0;">此主詞條路線在目前基底下無可用組合。</p>
            </div>
          `;
        }
        const gapPct = (((m.verified.expectedDamage - res.baselineDamage) / res.baselineDamage) * 100).toFixed(2);
        return `
          <div class="swap-slot4-card">
            <h5>
              <span>4 號 ${escapeHtml(route.mainLabel)}</span>
              <span class="badge badge-warn">極限低於基準</span>
            </h5>
            <div class="muted">保留基底：${escapeHtml(m.keptSetName)}（${m.keptDiscs.map((d) => `${d.slot}號`).join('、')}）→ 新刷 ${escapeHtml(m.newSetName)}（${m.newSlots.map((s) => `${s}號`).join('、')}）</div>
            <div style="margin-top:4px;">新盤拉滿極限詞條：${formatRollSummaryHtml(m)}</div>
            ${formatDiscAllocationLine(m)}
            <div class="muted" style="margin-top:4px;">
              最高可達分數：局外防禦 ${fmtNum(m.verified.outDef, 1)}｜局內暴率 ${fmtPct(m.verified.inCritRateRaw, 1)}｜期望值分數 ${fmtNum(m.verified.expectedDamage, 1)}（較基準 ${gapPct}%）
            </div>
          </div>
        `;
      })
      .join('');

    return `
      <div class="swap-slot4-section">
        <div class="swap-slot4-title">4 號位主詞條路線對比（暴擊率 vs 防禦力%）</div>
        <div class="swap-slot4-grid">${cardsHtml}</div>
      </div>
    `;
  };

  if (!swapRes.ok) {
    if (swapRes.unreachable && swapRes.maxAchievable) {
      const m = swapRes.maxAchievable;
      const mainHint = m.mainPlan
        .filter((item) => item.slot >= 4)
        .map((item) => `${item.slot}號 ${statLabel(item.mainStat.type)}`)
        .join('、');
      const gapPct = (((m.verified.expectedDamage - swapRes.baselineDamage) / swapRes.baselineDamage) * 100).toFixed(2);
      swapContainer.innerHTML = `
        <div class="swap-plan">
          <h4>無法僅靠換套反超目前盤庫最優 <span class="badge badge-warn">理論極限仍低於基準</span></h4>
          <div>保留基底：<strong>${escapeHtml(m.keptSetName)}</strong>（${m.keptDiscs.map((d) => `${d.slot}號`).join('、')}）→ 新刷 <strong>${escapeHtml(m.newSetName)}</strong>（${m.newSlots.map((s) => `${s}號`).join('、')}）</div>
          ${mainHint ? `<div class="muted">極限主詞條：${escapeHtml(mainHint)}</div>` : ''}
          <div style="margin-top:4px;">
            新盤拉滿極限詞條：${formatRollSummaryHtml(m)}
          </div>
          ${formatDiscAllocationLine(m)}
          <div class="muted" style="margin-top:4px;">
            最高可達分數：局外防禦 ${fmtNum(m.verified.outDef, 1)}｜局內暴率 ${fmtPct(m.verified.inCritRateRaw, 1)}｜期望值分數 ${fmtNum(m.verified.expectedDamage, 1)}（較基準 ${gapPct}%）
          </div>
        </div>
        ${renderSlot4ComparisonHtml(swapRes)}
        ${equivalentsHtml}
      `;
      return;
    }
    swapContainer.innerHTML = `<p class="muted">${escapeHtml(swapRes.reason || '無法計算換套門檻')}</p>`;
    return;
  }

  const renderPlanBlock = (title, plan) => {
    if (!plan) return '';
    const mainHint = plan.mainPlan
      .filter((m) => m.slot >= 4)
      .map((m) => `${m.slot}號 ${statLabel(m.mainStat.type)}`)
      .join('、');
    const gapPct = (((plan.verified.expectedDamage - swapRes.baselineDamage) / swapRes.baselineDamage) * 100).toFixed(2);
    return `
      <div class="swap-plan">
        <h4><span>${escapeHtml(title)}</span> ${renderBalanceBadge(plan)}</h4>
        <div>保留基底：<strong>${escapeHtml(plan.keptSetName)}</strong>（${plan.keptDiscs.map((d) => `${d.slot}號`).join('、')}）→ 新刷 <strong>${escapeHtml(plan.newSetName)}</strong>（${plan.newSlots.map((s) => `${s}號`).join('、')}）</div>
        ${mainHint ? `<div class="muted">建議主詞條：${escapeHtml(mainHint)}</div>` : ''}
        <div style="margin-top:4px;">
          至少須刷出：${formatRollSummaryHtml(plan)}
        </div>
        ${formatDiscAllocationLine(plan)}
        <div class="muted" style="margin-top:4px;">
          代回驗證：局外防禦 ${fmtNum(plan.verified.outDef, 1)}｜局內暴率 ${fmtPct(plan.verified.inCritRateRaw, 1)}｜期望值分數 ${fmtNum(plan.verified.expectedDamage, 1)}（較基準 ${Number(gapPct) >= 0 ? '+' : ''}${gapPct}%）
        </div>
      </div>
    `;
  };

  swapContainer.innerHTML = `
    ${renderPlanBlock('方案 A：滿暴零溢出達標', swapRes.planA)}
    ${renderPlanBlock('方案 B：最低總詞條追平基準傷害', swapRes.planB)}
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
}

function renderOcrTasks() {
  const container = document.getElementById('ocr-status-list');
  if (state.ocrTasks.length === 0) {
    container.innerHTML = '';
  } else {
    container.innerHTML = state.ocrTasks
      .slice(-8)
      .map((t) => {
        const cls =
          t.state === 'done'
            ? 'is-ok'
            : t.state === 'warning' || t.state === 'duplicate'
              ? 'is-warn'
              : t.state === 'error'
                ? 'is-err'
                : '';
        return `
          <div class="ocr-status-item ${cls}">
            <span>${escapeHtml(t.label)}</span>
            <span class="muted">${escapeHtml(t.message)}</span>
          </div>
        `;
      })
      .join('');
  }
  renderOcrToast();
}

function renderOcrToast() {
  const toast = document.getElementById('ocr-toast');
  if (!toast) return;
  const drawer = document.getElementById('inventory-drawer');
  const active = state.ocrTasks.some((t) => t.state === 'queued' || t.state === 'running');
  const recent = Date.now() - lastOcrDoneAt < 5000;
  const hasDup = state.duplicateQueue.length > 0;

  if (drawer?.open || (!active && !recent && !hasDup)) {
    toast.classList.add('hidden');
    toast.innerHTML = '';
    return;
  }

  const doneCount = state.ocrTasks.filter((t) => t.state === 'done').length;
  const dupCount = state.duplicateQueue.length;
  toast.innerHTML = `
    <span>${active ? '本地 OCR 辨識中...' : `辨識完成 ${doneCount} 張`}${hasDup ? `｜<span style="color:var(--warn)">${dupCount} 筆重複盤待處理</span>` : ''}</span>
    <button type="button" class="btn btn-sm btn-accent" id="btn-toast-open-drawer">開啟抽屜處理</button>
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
      <span>偵測到重複驅動盤（${escapeHtml(latest.disc.setName)} ${latest.disc.slot}號 +${latest.disc.level}），預設已略過匯入（剩餘 ${state.duplicateQueue.length} 筆）。</span>
      <div class="inline-row">
        <button type="button" class="btn btn-sm" id="btn-dup-force">仍要強制加入</button>
        <button type="button" class="btn btn-sm" id="btn-dup-skip">略過</button>
      </div>
    </div>
  `;
  document.getElementById('btn-dup-force').addEventListener('click', () => {
    const item = state.duplicateQueue.shift();
    if (item) {
      state.discs.push(item.disc);
      if (item.file) sessionFiles.set(item.disc.id, item.file);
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

function renderAll() {
  renderTopConditions();
  renderSlotTabs();
  renderDiscList();
  renderManualForm();
  computeAndCacheSearch();
  renderBuildTabs();
  renderStage();
  renderDiagnostics();
  renderOcrTasks();
  renderDuplicateBanner();
  updateDrawerCount();
}

function addDiscWithDedupe(normDisc, force = false, sourceFile = null) {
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
  if (sourceFile) sessionFiles.set(normDisc.id, sourceFile);
  return validated.status;
}

const ocrPendingQueue = [];
let ocrProcessing = false;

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
  if (info.message && info.message.includes('快取命中')) {
    return;
  }

  const pct = Math.max(0, Math.min(100, Math.round((info.progress || 0) * 100)));
  box.classList.remove('hidden');
  label.textContent = info.message || '正在下載本地 OCR 模型...';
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
        job.task.message = '瀏覽器本地辨識中...';
        renderOcrTasks();
        await new Promise((r) => setTimeout(r, 20));

        const res = await recognizeDiscFromFile(job.file, CONFIG, updateModelProgressBar);
        updateModelProgressBar({ phase: 'ready' });

        const norm = res.disc;
        const outcome = addDiscWithDedupe(norm, false, job.file);
        if (outcome === 'duplicate') {
          job.task.state = 'duplicate';
          job.task.message = '偵測到重複盤（已略過）';
        } else if (outcome === 'pending_review') {
          job.task.state = 'warning';
          job.task.message = '非驅動盤或無法辨識，已標記「待確認」';
        } else if (outcome === 'warning') {
          job.task.state = 'warning';
          job.task.message = '已匯入（有欄位異常待微調）';
        } else {
          job.task.state = 'done';
          job.task.message = `已匯入：${norm.setName} ${norm.slot}號 +${norm.level}${res.usedRoi ? '（ROI）' : ''}`;
        }
        lastOcrDoneAt = Date.now();
        persistAndRender();
        await new Promise((r) => setTimeout(r, 20));
      } catch (err) {
        // 單張失敗不中斷其餘圖片
        job.task.state = 'error';
        job.task.message = `辨識失敗：${err?.message || String(err)}`;
        lastOcrDoneAt = Date.now();
        renderOcrTasks();
      }
    }
  } finally {
    ocrProcessing = false;
  }
}

function enqueueImageFiles(fileList) {
  const files = Array.from(fileList || []).filter((f) => f && f.type.startsWith('image/'));
  if (files.length === 0) return;
  for (const file of files) {
    const task = {
      id: `ocr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      label: file.name || '剪貼簿截圖',
      state: 'queued',
      message: '排隊等待中...',
    };
    state.ocrTasks.push(task);
    ocrPendingQueue.push({ file, task });
  }
  renderOcrTasks();
  processOcrQueue();
}

async function rescanDiscWithFile(discId, file) {
  if (!file) return;
  const idx = state.discs.findIndex((d) => d.id === discId);
  if (idx === -1) return;

  sessionFiles.set(discId, file);
  const task = {
    id: `rescan_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    label: `重掃：${file.name || state.discs[idx].setName || '截圖'}`,
    state: 'running',
    message: '本地重新辨識中...',
  };
  state.ocrTasks.push(task);
  renderOcrTasks();

  try {
    const res = await recognizeDiscFromFile(file, CONFIG, updateModelProgressBar);
    updateModelProgressBar({ phase: 'ready' });

    const curIdx = state.discs.findIndex((d) => d.id === discId);
    if (curIdx === -1) return;
    const prev = state.discs[curIdx];
    const updated = normalizeDisc(
      {
        ...res.disc,
        id: prev.id,
        equipped: Boolean(prev.equipped),
      },
      CONFIG
    );
    updated.validation = validateDisc(updated, CONFIG);
    state.discs[curIdx] = updated;

    if (updated.validation.status === 'pending_review') {
      task.state = 'warning';
      task.message = '重新掃描完成：標記「待確認」';
    } else if (updated.validation.status === 'warning') {
      task.state = 'warning';
      task.message = '重新掃描完成（仍有異常待微調）';
    } else {
      task.state = 'done';
      task.message = `重掃完成：${updated.setName} ${updated.slot}號 +${updated.level}`;
    }
    lastOcrDoneAt = Date.now();
    persistAndRender();
  } catch (err) {
    task.state = 'error';
    task.message = `重掃失敗：${err?.message || String(err)}`;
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

  document.getElementById('btn-toggle-manual').addEventListener('click', () => {
    state.showManualForm = !state.showManualForm;
    renderManualForm();
  });

  document.getElementById('slot-tabs').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-slot-tab]');
    if (!btn) return;
    state.activeSlotTab = btn.dataset.slotTab;
    renderSlotTabs();
    renderDiscList();
  });

  // 盤庫操作委派（展開編輯、刪除、重新掃描、已裝備互斥切換、儲存編輯）
  document.getElementById('disc-list').addEventListener('click', (e) => {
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
      sessionFiles.delete(id);
      state.discs = state.discs.filter((d) => d.id !== id);
      if (state.expandedId === id) state.expandedId = null;
      persistAndRender();
      return;
    }

    const eqBtn = e.target.closest('[data-toggle-equipped]');
    if (eqBtn) {
      e.stopPropagation();
      const id = eqBtn.dataset.toggleEquipped;
      const target = state.discs.find((d) => d.id === id);
      if (target) {
        const nextVal = !target.equipped;
        if (nextVal) {
          for (const d of state.discs) {
            if (d.slot === target.slot) d.equipped = false;
          }
        }
        target.equipped = nextVal;
        persistAndRender();
      }
      return;
    }

    const clearSubBtn = e.target.closest('[data-clear-sub]');
    if (clearSubBtn) {
      const editor = clearSubBtn.closest('.disc-editor');
      const idx = clearSubBtn.dataset.clearSub;
      editor.querySelector(`[data-sub-type="${idx}"]`).value = '';
      applySubstatInputBounds(editor.querySelector(`[data-sub-val="${idx}"]`), '');
      return;
    }

    const cancelBtn = e.target.closest('[data-cancel-edit]');
    if (cancelBtn) {
      state.expandedId = null;
      renderDiscList();
      return;
    }

    const saveBtn = e.target.closest('[data-save-disc]');
    if (saveBtn) {
      const id = saveBtn.dataset.saveDisc;
      const editor = saveBtn.closest('.disc-editor');
      const idx = state.discs.findIndex((d) => d.id === id);
      if (idx === -1) return;
      const orig = state.discs[idx];

      const substats = [];
      for (let i = 0; i < 4; i += 1) {
        const t = editor.querySelector(`[data-sub-type="${i}"]`).value;
        const v = Number(editor.querySelector(`[data-sub-val="${i}"]`).value);
        if (t && Number.isFinite(v) && v > 0) {
          substats.push({ type: t, value: v });
        }
      }

      const updatedRaw = {
        ...orig,
        isDisc: true,
        setId: editor.querySelector('[data-field="setId"]').value,
        slot: Number(editor.querySelector('[data-field="slot"]').value),
        level: Number(editor.querySelector('[data-field="level"]').value),
        mainStat: {
          type: editor.querySelector('[data-field="mainType"]').value,
          value: Number(editor.querySelector('[data-field="mainValue"]').value),
        },
        substats,
        note: '',
      };

      state.discs[idx] = normalizeDisc(updatedRaw, CONFIG);
      state.expandedId = null;
      persistAndRender();
      return;
    }

    const header = e.target.closest('[data-toggle-disc]');
    if (header) {
      const id = header.dataset.toggleDisc;
      state.expandedId = state.expandedId === id ? null : id;
      renderDiscList();
    }
  });

  // 槽位切換時更新編輯器主詞條清單；副詞條類型/數值單跳步進連動
  const discListEl = document.getElementById('disc-list');
  discListEl.addEventListener('input', (e) => {
    if (e.target.matches('[data-sub-val]')) {
      const editor = e.target.closest('.disc-editor');
      const idx = e.target.dataset.subVal;
      const typeSel = editor?.querySelector(`[data-sub-type="${idx}"]`);
      snapSubstatInputValue(e.target, typeSel?.value, { onlyFloatNoise: true });
    }
  });
  discListEl.addEventListener('change', (e) => {
    if (e.target.matches('[data-field="slot"]')) {
      const editor = e.target.closest('.disc-editor');
      const slot = Number(e.target.value);
      const mainSel = editor.querySelector('[data-field="mainType"]');
      const mainVal = editor.querySelector('[data-field="mainValue"]');
      const allowed = CONFIG.slotMainStats[String(slot)].allowed;
      mainSel.innerHTML = buildMainStatOptionsHtml(slot, allowed[0]);
      const defVal = CONFIG.slotMainStats[String(slot)].s15Values[allowed[0]];
      if (defVal !== undefined) mainVal.value = String(defVal);
    } else if (e.target.matches('[data-sub-type]')) {
      const editor = e.target.closest('.disc-editor');
      const idx = e.target.dataset.subType;
      const valInput = editor?.querySelector(`[data-sub-val="${idx}"]`);
      applySubstatInputBounds(valInput, e.target.value, { snapDefault: true });
    } else if (e.target.matches('[data-sub-val]')) {
      const editor = e.target.closest('.disc-editor');
      const idx = e.target.dataset.subVal;
      const typeSel = editor?.querySelector(`[data-sub-type="${idx}"]`);
      snapSubstatInputValue(e.target, typeSel?.value);
    }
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
  dropzone.addEventListener('click', () => fileInput.click());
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
        state.options = { ...DEFAULT_OPTIONS, ...imported.options };
      }
      let added = 0;
      let dupes = 0;
      for (const raw of imported.discs) {
        const outcome = addDiscWithDedupe(normalizeDisc(raw, CONFIG), false);
        if (outcome === 'duplicate') dupes += 1;
        else added += 1;
      }
      persistAndRender();
      alert(`已匯入 ${added} 顆驅動盤${dupes ? `（略過 ${dupes} 顆重複盤）` : ''}。`);
    } catch (err) {
      alert(`匯入失敗：${err.message || err}`);
    }
  });

  document.getElementById('btn-clear-all').addEventListener('click', () => {
    if (!window.confirm('確定要清空全部驅動盤庫嗎？（建議先匯出 JSON 備份）')) return;
    sessionFiles.clear();
    state.discs = [];
    state.duplicateQueue = [];
    state.expandedId = null;
    persistAndRender();
  });

  document.getElementById('btn-theme-toggle').addEventListener('click', () => {
    const meta = document.querySelector('meta[name="color-scheme"]');
    const current = meta?.getAttribute('content') || 'light dark';
    const next = current === 'dark' ? 'light' : 'dark';
    if (meta) meta.setAttribute('content', next);
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch {}
  });
}

async function init() {
  const resp = await fetch('./config/sunbringer.json', { cache: 'no-store' });
  CONFIG = await resp.json();

  const loaded = loadState();
  state.options = loaded.options;
  const allowedTwoPieces = new Set(['auto', ...(CONFIG.twoPieceOptions || [])]);
  if (!allowedTwoPieces.has(state.options.set2Id)) {
    state.options.set2Id = CONFIG.recommendedTwoPieceId || '31000';
  }
  state.discs = loaded.discs;
  revalidateAllDiscs();

  populateConditionSelects();
  bindEvents();
  renderAll();

  if (state.discs.length === 0) {
    document.getElementById('inventory-drawer').showModal();
  }
}

init().catch((err) => {
  console.error('初始化失敗:', err);
  document.body.innerHTML = `<pre style="padding:20px;color:red;">初始化失敗：${escapeHtml(err.message || err)}</pre>`;
});
