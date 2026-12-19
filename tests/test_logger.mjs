import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearLogs,
  createLogger,
  dumpLogsJsonl,
  getLogEntries,
  newTraceId,
  sanitizeValue,
  setRingCapacity,
} from '../js/logger.js';

test('logger 產出固定鍵值結構化紀錄並保留於環形緩衝區', () => {
  clearLogs();
  const captured = [];
  const log = createLogger('storage', { sink: (e) => captured.push(e) });
  const tid = newTraceId();

  log.info('loadState', { agentId: '1601-sunbringer', discCount: 12 }, { traceId: tid });
  log.error('parseBackup', { source: 'file' }, new Error('Invalid JSON'), { traceId: tid });

  assert.equal(captured.length, 2);
  assert.equal(captured[0].lvl, 'INFO');
  assert.equal(captured[0].mod, 'storage');
  assert.equal(captured[0].act, 'loadState');
  assert.equal(captured[0].traceId, tid);
  assert.deepEqual(captured[0].ctx, { agentId: '1601-sunbringer', discCount: 12 });

  assert.equal(captured[1].lvl, 'ERROR');
  assert.equal(captured[1].err.type, 'Error');
  assert.equal(captured[1].err.msg, 'Invalid JSON');

  const jsonl = dumpLogsJsonl();
  const lines = jsonl.split('\n');
  assert.equal(lines.length, 2);
  assert.equal(JSON.parse(lines[1]).act, 'parseBackup');
});

test('sanitizeValue 會截斷長字串、大陣列並遮蔽機敏欄位', () => {
  const bigArr = Array.from({ length: 50 }, (_, i) => ({ id: `d-${i}` }));
  const longStr = 'x'.repeat(500);
  const res = sanitizeValue({
    discs: bigArr,
    raw: longStr,
    apiToken: 'secret-123',
    cookie: 'abc=1',
  });

  assert.equal(res.discs._truncated, 'array');
  assert.equal(res.discs.len, 50);
  assert.equal(res.discs.sample.length, 3);
  assert.ok(res.raw.endsWith('...<len=500>'));
  assert.equal(res.apiToken, '<REDACTED>');
  assert.equal(res.cookie, '<REDACTED>');
});

test('環形緩衝區遵守容量上限且支援篩選', () => {
  clearLogs();
  setRingCapacity(3);
  const logA = createLogger('modA', { sink: () => {} });
  const logB = createLogger('modB', { sink: () => {} });

  logA.info('a1');
  logB.warn('b1');
  logA.error('a2', {}, new Error('boom'));
  logB.info('b2');

  const all = getLogEntries();
  assert.equal(all.length, 3);
  assert.deepEqual(all.map((e) => e.act), ['b1', 'a2', 'b2']);
  assert.deepEqual(getLogEntries({ level: 'WARN' }).map((e) => e.act), ['b1', 'a2']);
  assert.deepEqual(getLogEntries({ mod: 'modA' }).map((e) => e.act), ['a2']);

  setRingCapacity(100);
  clearLogs();
});

test('全域別名 __APP_LOGS__ 與 __ZZZ_LOGS__ 指向同一緩衝區', () => {
  clearLogs();
  const log = createLogger('aliasMod', { sink: () => {} });
  log.warn('aliasCheck', { n: 1 });
  assert.ok(globalThis.__APP_LOGS__, '__APP_LOGS__ 應存在');
  assert.equal(globalThis.__APP_LOGS__, globalThis.__ZZZ_LOGS__);
  const viaGlobal = globalThis.__APP_LOGS__.dumpJsonl();
  assert.equal(JSON.parse(viaGlobal).act, 'aliasCheck');
  globalThis.__APP_LOGS__.clear();
  assert.deepEqual(globalThis.__APP_LOGS__.getEntries(), []);
});
