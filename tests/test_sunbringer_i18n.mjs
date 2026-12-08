import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  DEFAULT_LANG,
  LANG_KEY,
  SUPPORTED_LANGS,
  detectInitialLang,
  interpolate,
  normalizeLang,
  resolveMsg,
  setLangState,
  t,
} from '../js/i18n.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const I18N_DIR = path.resolve(__dirname, '../i18n');

function makeBundle(ui) {
  return { lang: 'zh-tw', nativeName: '繁體中文', terms: {}, ui };
}

test('normalizeLang: 13 語直映與別名正規化', () => {
  for (const lang of SUPPORTED_LANGS) {
    assert.equal(normalizeLang(lang), lang);
    assert.equal(normalizeLang(lang.toUpperCase()), lang);
    assert.equal(normalizeLang(lang.replace('-', '_')), lang);
  }
  assert.equal(normalizeLang('zh-hk'), 'zh-tw');
  assert.equal(normalizeLang('zh-mo'), 'zh-tw');
  assert.equal(normalizeLang('zh-hant'), 'zh-tw');
  assert.equal(normalizeLang('zh-sg'), 'zh-cn');
  assert.equal(normalizeLang('zh-hans'), 'zh-cn');
  assert.equal(normalizeLang('en-gb'), 'en-us');
  assert.equal(normalizeLang('en-au'), 'en-us');
  assert.equal(normalizeLang('pt-br'), 'pt-pt');
  assert.equal(normalizeLang('es-mx'), 'es-es');
  assert.equal(normalizeLang('es-419'), 'es-es');
  assert.equal(normalizeLang('ja'), 'ja-jp');
  assert.equal(normalizeLang('JA_TW'), 'ja-jp');
  // 無效代碼回退 zh-tw
  assert.equal(normalizeLang('it-it'), 'zh-tw');
  assert.equal(normalizeLang('xx-yy'), 'zh-tw');
  assert.equal(normalizeLang(''), 'zh-tw');
  assert.equal(normalizeLang(null), 'zh-tw');
  assert.equal(normalizeLang(42), 'zh-tw');
  // 前綴回退
  assert.equal(normalizeLang('fr-CA'), 'fr-fr');
});

test('detectInitialLang: ?lang= > localStorage > navigator.languages > zh-tw', () => {
  assert.equal(detectInitialLang({ search: '?lang=ja', saved: 'de-de' }), 'ja-jp');
  assert.equal(detectInitialLang({ search: '?lang=zh-hk', saved: 'de-de' }), 'zh-tw');
  assert.equal(detectInitialLang({ search: '?lang=it-it', saved: 'de-de' }), 'zh-tw');
  assert.equal(detectInitialLang({ search: '', saved: 'de-de' }), 'de-de');
  assert.equal(
    detectInitialLang({ search: '', saved: null, navigatorLanguages: ['fr', 'en-US'] }),
    'fr-fr'
  );
  assert.equal(
    detectInitialLang({ search: '', saved: null, navigatorLanguages: ['pt-BR'] }),
    'pt-pt'
  );
  assert.equal(detectInitialLang({ search: '', saved: null, navigatorLanguage: 'ko' }), 'ko-kr');
  assert.equal(detectInitialLang({}), DEFAULT_LANG);
});

test('LANG_KEY 常數符合持久化契約', () => {
  assert.equal(LANG_KEY, 'zzz_sunbringer_lang_v1');
});

test('interpolate: {param} 插值與遺漏參數行為', () => {
  assert.equal(interpolate('Slot {n} +{level}', { n: 4, level: 15 }), 'Slot 4 +15');
  assert.equal(interpolate('Value {missing}', {}), 'Value {missing}');
  assert.equal(interpolate('Null {x}', { x: null }), 'Null ');
});

test('t(): 缺鍵回退不露出 undefined 或原始鍵名', () => {
  setLangState('en-us', makeBundle({ meta: { title: 'Analyzer {v}' } }));
  assert.equal(t('meta.title', { v: 'X' }), 'Analyzer X');
  // 缺鍵時回退安全文字（非 undefined / 非原始 key）
  const missing = t('no.such.key');
  assert.notEqual(missing, undefined);
  assert.ok(typeof missing === 'string' && missing.length > 0);
});

test('t(): 回退字典（fallbackBundle）於缺鍵時生效', async () => {
  const { ensureFallbackBundle } = await import('../js/i18n.js');
  const localBundle = makeBundle({ a: { b: '現語系文案' } });
  setLangState('ja-jp', localBundle);
  await ensureFallbackBundle(() =>
    Promise.resolve(makeBundle({ only: { in: { fallback: 'FALLBACK_TEXT' } } }))
  );
  assert.equal(t('only.in.fallback'), 'FALLBACK_TEXT');
});

test('resolveMsg(): 結構化訊息轉譯與 fallback', () => {
  setLangState(
    'en-us',
    makeBundle({
      engine: { DUPLICATE_SET: 'Dup set {set}' },
      validator: { missingLevel: 'Bad level, max {max}' },
    })
  );
  assert.equal(resolveMsg({ code: 'ENGINE_DUPLICATE_SET', params: { setId: '34300' } }, 'fb'), 'Dup set 34300');
  assert.equal(resolveMsg({ code: 'VALIDATOR_MISSING_LEVEL', params: { max: 15 } }, 'fb'), 'Bad level, max 15');
  // 無對應 code → fallbackText
  assert.equal(resolveMsg({ code: 'UNKNOWN_CODE', params: {} }, 'fallback text'), 'fallback text');
  assert.equal(resolveMsg(null, 'kept'), 'kept');
  assert.equal(resolveMsg('plain string', ''), 'plain string');
});

test('13 份前端語系包：語系、terms、UI 鍵值與佔位符 100% 對齊 zh-tw', () => {
  const CONFIG = JSON.parse(
    fs.readFileSync(path.resolve(__dirname, '../config/sunbringer.json'), 'utf8')
  );
  const bundles = {};
  for (const lang of SUPPORTED_LANGS) {
    const file = path.join(I18N_DIR, `${lang}.json`);
    assert.ok(fs.existsSync(file), `缺少前端語系包 ${lang}.json`);
    bundles[lang] = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(bundles[lang].lang, lang);
    assert.ok(String(bundles[lang].nativeName).trim());
  }

  // zh-tw 為基準的 UI 鍵集合
  function flatten(obj, prefix = '') {
    const out = {};
    if (obj && typeof obj === 'object') {
      for (const [k, v] of Object.entries(obj)) {
        Object.assign(out, flatten(v, prefix ? `${prefix}.${k}` : k));
      }
    } else {
      out[prefix] = String(obj ?? '');
    }
    return out;
  }

  const baseline = flatten(bundles['zh-tw'].ui);
  assert.ok(Object.keys(baseline).length > 200, 'zh-tw UI 鍵數過少');

  const placeholderRe = /\{([A-Za-z_][A-Za-z0-9_]*)\}/g;
  for (const lang of SUPPORTED_LANGS) {
    const bundle = bundles[lang];
    const flat = flatten(bundle.ui);
    const missing = Object.keys(baseline).filter((k) => !(k in flat));
    const extra = Object.keys(flat).filter((k) => !(k in baseline));
    assert.deepEqual(missing, [], `[${lang}] 缺鍵`);
    assert.deepEqual(extra, [], `[${lang}] 多餘鍵`);
    for (const key of Object.keys(baseline)) {
      const ph = (s) => new Set([...String(s).matchAll(placeholderRe)].map((m) => m[1])).size;
      assert.equal(ph(baseline[key]), ph(flat[key]), `[${lang}] 佔位符不一致: ${key}`);
    }

    // terms 結構（單語扁平）：32 套盤、3 把武器、16 個詞條、代理人詞條
    assert.equal(Object.keys(bundle.terms.discSets).length, CONFIG.discSets.length, `[${lang}] discSets 數量`);
    assert.equal(Object.keys(bundle.terms.weapons).length, CONFIG.weapons.length, `[${lang}] weapons 應僅含核心音擎`);
    for (const w of CONFIG.weapons) {
      const val = bundle.terms.weapons[w.id];
      assert.equal(typeof val, 'string', `[${lang}] 武器 ${w.id} 應為單語字串`);
      assert.ok(val.trim(), `[${lang}] 缺武器 ${w.id}`);
    }
    const statKeys = [
      'hp_flat', 'hp_pct', 'atk_flat', 'atk_pct', 'def_flat', 'def_pct',
      'crit_rate', 'crit_dmg', 'pen_flat', 'anomaly_prof', 'pen_ratio',
      'fire_dmg', 'other_elem_dmg', 'anomaly_mastery', 'impact', 'energy_regen',
    ];
    for (const key of statKeys) {
      const val = bundle.terms.stats[key];
      assert.equal(typeof val, 'string', `[${lang}] 詞條 ${key} 應為單語字串`);
      assert.ok(val.trim(), `[${lang}] 缺詞條 ${key}`);
    }
    assert.ok(String(bundle.terms.agent || '').trim(), `[${lang}] 缺 agent`);
    assert.ok(String(bundle.terms.claret || '').trim(), `[${lang}] 缺 claret`);
  }
});
