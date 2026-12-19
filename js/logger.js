/**
 * AI-readable structured logger for zzz_disc_analyzer.
 *
 * - Produces compact single-line records: { ts, lvl, mod, act, ctx?, traceId?, err? }.
 * - Silent by default for DEBUG/INFO in production console; WARN/ERROR always emit.
 * - Enable verbose console output via `?debug=1` or `window.__ZZZ_DEBUG__ = true`.
 * - Maintains an in-memory ring buffer (default 100 entries) exposed on `window.__ZZZ_LOGS__`
 *   so users or Playwright can dump recent runtime state as JSONL for AI debugging.
 */

const LEVELS = { DEBUG: 10, INFO: 20, WARN: 30, ERROR: 40 };
const SENSITIVE_RE = /(password|passwd|token|secret|cookie|api_?key|authorization)/i;
const MAX_STR_LEN = 300;
const MAX_ARRAY_LEN = 8;
const MAX_OBJECT_KEYS = 24;
const MAX_DEPTH = 4;
const DEFAULT_RING_SIZE = 100;

let ringCapacity = DEFAULT_RING_SIZE;
const ringBuffer = [];

export function newTraceId() {
  return Math.random().toString(36).slice(2, 10);
}

export function isDebugEnabled() {
  if (typeof globalThis !== 'undefined' && globalThis.__ZZZ_DEBUG__ === true) {
    return true;
  }
  try {
    if (typeof location !== 'undefined' && location?.search) {
      const params = new URLSearchParams(location.search);
      return params.get('debug') === '1' || params.get('debug') === 'true';
    }
  } catch (_) {}
  return false;
}

export function sanitizeValue(value, depth = 0) {
  if (value === null || value === undefined) return value;
  const t = typeof value;
  if (t === 'boolean' || t === 'number') return value;
  if (t === 'string') {
    return value.length > MAX_STR_LEN
      ? `${value.slice(0, MAX_STR_LEN)}...<len=${value.length}>`
      : value;
  }
  if (value instanceof Error) {
    return formatError(value);
  }
  if (depth >= MAX_DEPTH) {
    return `<${Array.isArray(value) ? 'Array' : t}>`;
  }
  if (Array.isArray(value)) {
    if (value.length > MAX_ARRAY_LEN) {
      return {
        _truncated: 'array',
        len: value.length,
        sample: value.slice(0, 3).map((v) => sanitizeValue(v, depth + 1)),
      };
    }
    return value.map((v) => sanitizeValue(v, depth + 1));
  }
  if (t === 'object') {
    const keys = Object.keys(value);
    const out = {};
    const limit = Math.min(keys.length, MAX_OBJECT_KEYS);
    for (let i = 0; i < limit; i += 1) {
      const k = keys[i];
      out[k] = SENSITIVE_RE.test(k) ? '<REDACTED>' : sanitizeValue(value[k], depth + 1);
    }
    if (keys.length > MAX_OBJECT_KEYS) {
      out._omittedKeys = keys.length - MAX_OBJECT_KEYS;
    }
    return out;
  }
  return String(value);
}

export function formatError(err) {
  if (!err) return undefined;
  if (err instanceof Error) {
    const stackLines = typeof err.stack === 'string'
      ? err.stack.split('\n').slice(0, 4).map((s) => s.trim())
      : undefined;
    return {
      type: err.name || 'Error',
      msg: sanitizeValue(err.message || ''),
      ...(stackLines ? { stack: stackLines } : {}),
    };
  }
  return { type: typeof err, msg: sanitizeValue(String(err)) };
}

function pushRing(entry) {
  ringBuffer.push(entry);
  if (ringBuffer.length > ringCapacity) {
    ringBuffer.splice(0, ringBuffer.length - ringCapacity);
  }
}

export function getLogEntries({ limit, level, mod } = {}) {
  const minLvl = level ? (LEVELS[level] || 0) : 0;
  let items = ringBuffer;
  if (minLvl || mod) {
    items = items.filter((e) => {
      if (minLvl && (LEVELS[e.lvl] || 0) < minLvl) return false;
      if (mod && e.mod !== mod) return false;
      return true;
    });
  }
  if (typeof limit === 'number' && limit > 0 && items.length > limit) {
    return items.slice(-limit);
  }
  return items.slice();
}

export function dumpLogsJsonl(options = {}) {
  return getLogEntries(options).map((e) => JSON.stringify(e)).join('\n');
}

export function clearLogs() {
  ringBuffer.length = 0;
}

export function setRingCapacity(size) {
  if (Number.isInteger(size) && size > 0) {
    ringCapacity = size;
    if (ringBuffer.length > ringCapacity) {
      ringBuffer.splice(0, ringBuffer.length - ringCapacity);
    }
  }
}

function shouldEmitConsole(lvl) {
  if (lvl === 'WARN' || lvl === 'ERROR') return true;
  return isDebugEnabled();
}

export function createLogger(mod, { sink } = {}) {
  function emit(lvl, act, ctx, opts = {}) {
    const entry = {
      ts: new Date().toISOString(),
      lvl,
      mod,
      act,
    };
    if (opts.traceId) entry.traceId = opts.traceId;
    if (ctx && typeof ctx === 'object' && Object.keys(ctx).length > 0) {
      entry.ctx = sanitizeValue(ctx);
    }
    if (opts.err !== undefined) {
      entry.err = formatError(opts.err);
    }

    pushRing(entry);

    if (typeof sink === 'function') {
      sink(entry);
    } else if (shouldEmitConsole(lvl)) {
      const line = JSON.stringify(entry);
      if (lvl === 'ERROR') console.error(line);
      else if (lvl === 'WARN') console.warn(line);
      else console.log(line);
    }
    return entry;
  }

  return {
    debug: (act, ctx, opts) => emit('DEBUG', act, ctx, opts),
    info: (act, ctx, opts) => emit('INFO', act, ctx, opts),
    warn: (act, ctx, opts) => emit('WARN', act, ctx, opts),
    error: (act, ctx, err, opts) => emit('ERROR', act, ctx, { ...opts, err }),
  };
}

if (typeof globalThis !== 'undefined') {
  const api = {
    getEntries: getLogEntries,
    dumpJsonl: dumpLogsJsonl,
    clear: clearLogs,
    enableDebug(flag = true) {
      globalThis.__ZZZ_DEBUG__ = Boolean(flag);
    },
  };
  if (!globalThis.__ZZZ_LOGS__) globalThis.__ZZZ_LOGS__ = api;
  if (!globalThis.__APP_LOGS__) globalThis.__APP_LOGS__ = api;
}
