import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { parseOcrBoxesToDisc } from '../js/disc_parser.js';
import { discFingerprint, normalizeDisc, validateDisc } from '../js/validator.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONFIG = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '../config/sunbringer.json'), 'utf8')
);

function box(x1, y1, x2, y2) {
  return [
    [x1, y1],
    [x2, y1],
    [x2, y2],
    [x1, y2],
  ];
}

test('標準繁中＋簡中混合 OCR 文字框解析與左右欄配對（valid）', () => {
  const ocrItems = [
    { text: '荆棘玫瑰 [4]', mean: 0.96, box: box(20, 20, 220, 50) },
    { text: 'Lv.15/15', mean: 0.95, box: box(20, 60, 120, 84) },
    { text: '主属性', mean: 0.94, box: box(20, 100, 100, 124) },
    { text: '暴击伤害', mean: 0.97, box: box(20, 134, 120, 158) },
    { text: '48%', mean: 0.98, box: box(260, 134, 320, 158) },
    { text: '副属性', mean: 0.95, box: box(20, 174, 100, 198) },
    { text: '防御力', mean: 0.96, box: box(20, 210, 110, 234) },
    { text: '9.6%', mean: 0.97, box: box(260, 210, 320, 234) },
    { text: '暴击率+2', mean: 0.95, box: box(20, 246, 130, 270) },
    { text: '7.2%', mean: 0.96, box: box(260, 246, 320, 270) },
    { text: '生命值', mean: 0.94, box: box(20, 282, 110, 306) },
    { text: '3%', mean: 0.96, box: box(260, 282, 320, 306) },
    { text: '穿透值', mean: 0.95, box: box(20, 318, 110, 342) },
    { text: '18', mean: 0.95, box: box(280, 318, 320, 342) },
    { text: '2件套：防御力提升16%。', mean: 0.93, box: box(20, 365, 300, 390) },
  ];

  const res = parseOcrBoxesToDisc(ocrItems, CONFIG);
  assert.equal(res.isDriveDisc, true);
  assert.equal(res.validation.status, 'ok');
  assert.equal(res.disc.setId, '34200');
  assert.equal(res.disc.setName, '荊棘玫瑰');
  assert.equal(res.disc.slot, 4);
  assert.equal(res.disc.level, 15);
  assert.deepEqual(res.disc.mainStat, { type: 'crit_dmg', value: 48 });
  assert.deepEqual(res.disc.substats, [
    { type: 'def_pct', value: 9.6 },
    { type: 'crit_rate', value: 7.2 },
    { type: 'hp_pct', value: 3 },
    { type: 'pen_flat', value: 18 },
  ]);
});

test('漏看 % 的防禦力副詞條靠檔位指紋區分大防 (14.4) 與小防 (30)', () => {
  const ocrItems = [
    { text: '星之碑 (5)', mean: 0.95, box: box(20, 20, 180, 48) },
    { text: 'Lv.15/15', mean: 0.95, box: box(20, 56, 110, 80) },
    { text: '主屬性', mean: 0.95, box: box(20, 96, 100, 120) },
    { text: '火屬性傷害加成', mean: 0.94, box: box(20, 130, 180, 154) },
    { text: '30%', mean: 0.97, box: box(260, 130, 320, 154) },
    { text: '副屬性', mean: 0.95, box: box(20, 170, 100, 194) },
    { text: '防禦力', mean: 0.96, box: box(20, 206, 110, 230) },
    { text: '14.4', mean: 0.95, box: box(260, 206, 320, 230) },
    { text: '防禦力', mean: 0.95, box: box(20, 242, 110, 266) },
    { text: '30', mean: 0.96, box: box(260, 242, 320, 266) },
    { text: '暴擊率', mean: 0.96, box: box(20, 278, 110, 302) },
    { text: '2.4%', mean: 0.96, box: box(260, 278, 320, 302) },
    { text: '生命值', mean: 0.95, box: box(20, 314, 110, 338) },
    { text: '6%', mean: 0.96, box: box(260, 314, 320, 338) },
  ];

  const res = parseOcrBoxesToDisc(ocrItems, CONFIG);
  assert.equal(res.validation.status, 'ok');
  assert.equal(res.disc.setId, '34300');
  assert.equal(res.disc.slot, 5);
  assert.equal(res.disc.mainStat.type, 'fire_dmg');
  assert.deepEqual(res.disc.substats, [
    { type: 'def_pct', value: 14.4 },
    { type: 'def_flat', value: 30 },
    { type: 'crit_rate', value: 2.4 },
    { type: 'hp_pct', value: 6 },
  ]);
});

test('強化次數 +2 校正漏小數點（暴擊率+2 72% -> 7.2%）與模糊套裝名救回', () => {
  const ocrItems = [
    { text: '啄木烏電音 [6]', mean: 0.9, box: box(20, 20, 200, 48) },
    { text: 'Lv.15/15', mean: 0.95, box: box(20, 56, 110, 80) },
    { text: '主屬性', mean: 0.95, box: box(20, 96, 100, 120) },
    { text: '防禦力', mean: 0.95, box: box(20, 130, 110, 154) },
    { text: '48', mean: 0.96, box: box(260, 130, 320, 154) },
    { text: '副屬性', mean: 0.95, box: box(20, 170, 100, 194) },
    { text: '暴擊率+2', mean: 0.95, box: box(20, 206, 120, 230) },
    { text: '72%', mean: 0.92, box: box(260, 206, 320, 230) },
    { text: '暴擊傷害+1', mean: 0.95, box: box(20, 242, 130, 266) },
    { text: '9.6%', mean: 0.95, box: box(260, 242, 320, 266) },
    { text: '攻擊力+1', mean: 0.95, box: box(20, 278, 120, 302) },
    { text: '6%', mean: 0.95, box: box(260, 278, 320, 302) },
    { text: '生命值', mean: 0.95, box: box(20, 314, 110, 338) },
    { text: '3%', mean: 0.95, box: box(260, 314, 320, 338) },
  ];

  const res = parseOcrBoxesToDisc(ocrItems, CONFIG);
  assert.equal(res.validation.status, 'ok');
  assert.equal(res.disc.setId, '31000');
  assert.equal(res.disc.slot, 6);
  assert.deepEqual(res.disc.mainStat, { type: 'def_pct', value: 48 });
  assert.deepEqual(res.disc.substats, [
    { type: 'crit_rate', value: 7.2 },
    { type: 'crit_dmg', value: 9.6 },
    { type: 'atk_pct', value: 6 },
    { type: 'hp_pct', value: 3 },
  ]);
  assert.ok(res.parseNotes.some((n) => n.includes('7.2%')));
});

test('缺槽位標籤時，1/2/3 號固定主詞條自動反推槽位', () => {
  const cases = [
    { mainName: '生命值', mainVal: '2200', expectedSlot: 1, expectedType: 'hp_flat' },
    { mainName: '攻擊力', mainVal: '316', expectedSlot: 2, expectedType: 'atk_flat' },
    { mainName: '防禦力', mainVal: '184', expectedSlot: 3, expectedType: 'def_flat' },
  ];

  for (const tc of cases) {
    const ocrItems = [
      { text: '炎狱重金属', mean: 0.95, box: box(20, 20, 160, 48) },
      { text: 'Lv.15/15', mean: 0.95, box: box(20, 56, 110, 80) },
      { text: '主屬性', mean: 0.95, box: box(20, 96, 100, 120) },
      { text: tc.mainName, mean: 0.95, box: box(20, 130, 110, 154) },
      { text: tc.mainVal, mean: 0.96, box: box(260, 130, 320, 154) },
      { text: '副屬性', mean: 0.95, box: box(20, 170, 100, 194) },
      { text: '暴擊率', mean: 0.95, box: box(20, 206, 110, 230) },
      { text: '4.8%', mean: 0.95, box: box(260, 206, 320, 230) },
      { text: '暴擊傷害', mean: 0.95, box: box(20, 242, 120, 266) },
      { text: '9.6%', mean: 0.95, box: box(260, 242, 320, 266) },
      { text: '穿透值', mean: 0.95, box: box(20, 278, 110, 302) },
      { text: '18', mean: 0.95, box: box(280, 278, 320, 302) },
      { text: '生命值', mean: 0.95, box: box(20, 314, 110, 338) },
      { text: '6%', mean: 0.95, box: box(260, 314, 320, 338) },
    ];
    const res = parseOcrBoxesToDisc(ocrItems, CONFIG);
    assert.equal(res.validation.status, 'ok');
    assert.equal(res.disc.setId, '32200');
    assert.equal(res.disc.slot, tc.expectedSlot);
    assert.equal(res.disc.mainStat.type, tc.expectedType);
  }
});

test('非驅動盤圖片（空白或雜訊）安全標記為 pending_review', () => {
  const emptyRes = parseOcrBoxesToDisc([], CONFIG);
  assert.equal(emptyRes.isDriveDisc, false);
  assert.equal(emptyRes.validation.status, 'pending_review');

  const noiseItems = [
    { text: 'Google 搜尋', mean: 0.9, box: box(10, 10, 140, 40) },
    { text: '今日天氣晴朗 28 度', mean: 0.88, box: box(10, 50, 240, 80) },
    { text: '設定 說明 登入', mean: 0.91, box: box(10, 90, 200, 120) },
  ];
  const noiseRes = parseOcrBoxesToDisc(noiseItems, CONFIG);
  assert.equal(noiseRes.isDriveDisc, false);
  assert.equal(noiseRes.validation.status, 'pending_review');
});

test('實機回歸 1（6 號啄木鳥）：暴/擊字遭 OCR 損毀（景系傷害+1 / 暴季率+3）仍還原 4 條 8 跳 ok', () => {
  const ocrItems = [
    { text: '啄木鳥電音 [6]', mean: 0.94, box: box(20, 20, 220, 56) },
    { text: 'Lv.15/15', mean: 0.95, box: box(20, 66, 120, 88) },
    { text: '主屬性', mean: 0.94, box: box(20, 102, 100, 124) },
    { text: '防禦力', mean: 0.96, box: box(20, 134, 110, 158) },
    { text: '48%', mean: 0.97, box: box(260, 134, 320, 158) },
    { text: '副屬性', mean: 0.95, box: box(20, 174, 100, 198) },
    { text: '攻擊力', mean: 0.96, box: box(20, 210, 110, 234) },
    { text: '3%', mean: 0.97, box: box(260, 210, 320, 234) },
    { text: '景系傷害 +1', mean: 0.88, box: box(20, 246, 145, 270) },
    { text: '9.6% ·', mean: 0.93, box: box(260, 246, 330, 270) },
    { text: '暴季率 +3', mean: 0.87, box: box(20, 282, 135, 306) },
    { text: '9.6%', mean: 0.95, box: box(260, 282, 320, 306) },
    { text: '生命值', mean: 0.95, box: box(20, 318, 110, 342) },
    { text: '3%', mean: 0.96, box: box(260, 318, 320, 342) },
  ];

  const res = parseOcrBoxesToDisc(ocrItems, CONFIG);
  assert.equal(res.validation.status, 'ok');
  assert.equal(res.validation.totalRolls, 8);
  assert.equal(res.disc.setId, '31000');
  assert.equal(res.disc.slot, 6);
  assert.deepEqual(res.disc.mainStat, { type: 'def_pct', value: 48 });
  assert.deepEqual(res.disc.substats, [
    { type: 'atk_pct', value: 3 },
    { type: 'crit_dmg', value: 9.6 },
    { type: 'crit_rate', value: 9.6 },
    { type: 'hp_pct', value: 3 },
  ]);
});

test('實機回歸 2（4 號啄木鳥）：主詞條左欄糊掉僅讀到景系 24%，救回 crit_rate 且不讓副詞條搶主詞條', () => {
  const ocrItems = [
    { text: '啄木鳥電音 [4]', mean: 0.95, box: box(20, 20, 220, 56) },
    { text: 'Lv.15/15', mean: 0.95, box: box(20, 66, 120, 88) },
    { text: '主屬性', mean: 0.95, box: box(20, 102, 100, 124) },
    { text: '景系', mean: 0.72, box: box(20, 134, 90, 158) },
    { text: '24%', mean: 0.97, box: box(260, 134, 320, 158) },
    { text: '副屬性', mean: 0.95, box: box(20, 174, 100, 198) },
    { text: '暴擊傷害 +1', mean: 0.93, box: box(20, 210, 145, 234) },
    { text: '9.6%', mean: 0.95, box: box(260, 210, 320, 234) },
    { text: '生命值 十1', mean: 0.91, box: box(20, 246, 135, 270) },
    { text: '6%', mean: 0.96, box: box(260, 246, 320, 270) },
    { text: '防禦力 +1', mean: 0.94, box: box(20, 282, 130, 306) },
    { text: '9.6%', mean: 0.96, box: box(260, 282, 320, 306) },
    { text: '攻擊力 +1', mean: 0.95, box: box(20, 318, 130, 342) },
    { text: '38', mean: 0.95, box: box(270, 318, 320, 342) },
  ];

  const res = parseOcrBoxesToDisc(ocrItems, CONFIG);
  assert.equal(res.validation.status, 'ok');
  assert.equal(res.validation.totalRolls, 8);
  assert.deepEqual(res.disc.mainStat, { type: 'crit_rate', value: 24 });
  assert.equal(res.disc.substats.length, 4);
  assert.equal(res.disc.substats[0].type, 'crit_dmg');
  assert.equal(res.disc.substats[1].type, 'hp_pct');

  // 若主詞條完全漏讀只剩副詞條，絕不可讓暴擊傷害 9.6% 搶佔主詞條位置
  const missingMainItems = ocrItems.filter((_, idx) => idx !== 3 && idx !== 4);
  const missingMainRes = parseOcrBoxesToDisc(missingMainItems, CONFIG);
  assert.equal(missingMainRes.disc.mainStat.type, null);
  assert.equal(missingMainRes.validation.status, 'pending_review');
});

test('實機回歸 3（1 號啄木鳥漏讀 2 條副詞條）：OCR S+15 僅剩 2 條（4 跳）必須標為 warning', () => {
  const ocrItems = [
    { text: '啄木鳥電音 [1]', mean: 0.95, box: box(20, 20, 220, 56) },
    { text: 'Lv.15/15', mean: 0.95, box: box(20, 66, 120, 88) },
    { text: '主屬性', mean: 0.95, box: box(20, 102, 100, 124) },
    { text: '生命值', mean: 0.96, box: box(20, 134, 110, 158) },
    { text: '2200', mean: 0.97, box: box(250, 134, 320, 158) },
    { text: '副屬性', mean: 0.95, box: box(20, 174, 100, 198) },
    { text: '防禦力 +1', mean: 0.95, box: box(20, 210, 130, 234) },
    { text: '9.6%', mean: 0.96, box: box(260, 210, 320, 234) },
    { text: '防禦力 +1', mean: 0.95, box: box(20, 246, 130, 270) },
    { text: '30', mean: 0.95, box: box(270, 246, 320, 270) },
  ];

  const res = parseOcrBoxesToDisc(ocrItems, CONFIG);
  assert.equal(res.validation.status, 'warning');
  assert.ok(res.validation.warnings.some((w) => w.includes('4 條副詞條')));
  assert.ok(res.validation.warnings.some((w) => w.includes('8～9')));
});

test('實機回歸 4：source=manual 僅填 1～2 條副詞條維持寬容不誤報，且 ocrRawRows 不影響指紋', () => {
  const manualDisc = normalizeDisc(
    {
      setId: '31000',
      slot: 1,
      rank: 'S',
      level: 15,
      mainStat: { type: 'hp_flat', value: 2200 },
      substats: [
        { type: 'crit_rate', value: 4.8 },
        { type: 'def_pct', value: 9.6 },
      ],
      source: 'manual',
    },
    CONFIG
  );
  const vManual = validateDisc(manualDisc, CONFIG);
  assert.equal(vManual.status, 'ok');

  const withRawRows = normalizeDisc(
    {
      ...manualDisc,
      ocrRawRows: ['啄木鳥電音 [1]', 'Lv.15/15'],
    },
    CONFIG
  );
  assert.deepEqual(withRawRows.ocrRawRows, ['啄木鳥電音 [1]', 'Lv.15/15']);
  assert.equal(discFingerprint(manualDisc), discFingerprint(withRawRows));
});

test('實機回歸 5（實機 OCR 原始文字）：近形誤字＋漏檢單字 9 自動補 1 跳（9 跳 ok）', () => {
  const ocrItems = [
    { text: '啄木息電音[6]', mean: 0.91, box: box(20, 20, 220, 56) },
    { text: 'Lv.15/15', mean: 0.95, box: box(20, 66, 120, 88) },
    { text: '主屬性', mean: 0.94, box: box(20, 102, 100, 124) },
    { text: '防絮力', mean: 0.91, box: box(20, 134, 110, 158) },
    { text: '48%', mean: 0.97, box: box(260, 134, 320, 158) },
    { text: '副屬性', mean: 0.95, box: box(20, 174, 100, 198) },
    { text: '穿透值', mean: 0.95, box: box(20, 210, 110, 234) },
    { text: '暴擎傷害+3', mean: 0.9, box: box(20, 246, 145, 270) },
    { text: '19.2%', mean: 0.96, box: box(255, 246, 320, 270) },
    { text: '暴撃率+2', mean: 0.92, box: box(20, 282, 135, 306) },
    { text: '7.2%', mean: 0.96, box: box(260, 282, 320, 306) },
    { text: '巽常精通', mean: 0.89, box: box(20, 318, 120, 342) },
  ];

  const res = parseOcrBoxesToDisc(ocrItems, CONFIG);
  assert.equal(res.validation.status, 'ok');
  assert.equal(res.validation.totalRolls, 9);
  assert.equal(res.disc.setId, '31000');
  assert.equal(res.disc.setName, '啄木鳥電音');
  assert.equal(res.disc.slot, 6);
  assert.equal(res.disc.level, 15);
  assert.deepEqual(res.disc.mainStat, { type: 'def_pct', value: 48 });
  assert.deepEqual(res.disc.substats, [
    { type: 'pen_flat', value: 9 },
    { type: 'crit_dmg', value: 19.2 },
    { type: 'crit_rate', value: 7.2 },
    { type: 'anomaly_prof', value: 9 },
  ]);
  assert.ok(res.parseNotes.some((n) => n.includes('自動補 1 跳')));
});

test('matchDiscSetFromRows 解除中文硬限制：英文套裝名可辨識、短英文噪音不誤判', () => {
  const ocrItems = [
    { text: 'Woodpecker Electro [6]', mean: 0.95, box: box(20, 20, 240, 56) },
    { text: 'Lv.15/15', mean: 0.95, box: box(20, 66, 120, 88) },
    { text: 'Main Stat', mean: 0.94, box: box(20, 102, 120, 124) },
    { text: 'DEF%', mean: 0.97, box: box(20, 134, 110, 158) },
    { text: '48%', mean: 0.97, box: box(260, 134, 320, 158) },
  ];

  const res = parseOcrBoxesToDisc(ocrItems, CONFIG);
  assert.equal(res.disc.setId, '31000');
  assert.equal(res.disc.slot, 6);
});

test('雙軌結構化訊息：validation.warningItems 與 parseNoteItems 結構正確', () => {
  const ocrItems = [
    { text: '荊棘玫瑰 [4]', mean: 0.96, box: box(20, 20, 220, 50) },
    { text: 'Lv.15/15', mean: 0.95, box: box(20, 60, 120, 84) },
    { text: '主屬性', mean: 0.94, box: box(20, 100, 100, 124) },
    { text: '衝擊傷害', mean: 0.91, box: box(20, 134, 110, 158) },
    { text: '48%', mean: 0.97, box: box(260, 134, 320, 158) },
    { text: '副屬性', mean: 0.95, box: box(20, 174, 100, 198) },
    { text: '穿透值', mean: 0.95, box: box(20, 210, 110, 234) },
    { text: '19', mean: 0.95, box: box(280, 210, 320, 234) },
    { text: '暴擊傷害', mean: 0.9, box: box(20, 246, 120, 270) },
    { text: '19.2%', mean: 0.96, box: box(260, 246, 320, 270) },
    { text: '異常精通', mean: 0.89, box: box(20, 282, 120, 306) },
    { text: '9', mean: 0.96, box: box(280, 282, 320, 306) },
  ];

  const res = parseOcrBoxesToDisc(ocrItems, CONFIG);
  const v = res.validation;
  assert.ok(Array.isArray(v.warningItems), '缺 warningItems');
  for (const item of v.warningItems) {
    assert.ok(typeof item.code === 'string' && item.code.startsWith('VALIDATOR_'));
    assert.ok(item.params && typeof item.params === 'object');
  }
  assert.ok(Array.isArray(v.warnings), '中文 warnings 保留');
  assert.equal(v.warnings.length, v.warningItems.length);

  assert.ok(Array.isArray(res.parseNotes), '中文 parseNotes 保留');
  assert.ok(Array.isArray(res.parseNoteItems), '缺 parseNoteItems');
  if (res.parseNotes.length > 0) {
    assert.equal(res.parseNotes.length, res.parseNoteItems.length);
    for (const item of res.parseNoteItems) {
      assert.ok(typeof item.code === 'string' && item.code.startsWith('OCR_PARSE_'));
      assert.ok(item.params && typeof item.params === 'object');
    }
  }

  // 手動驗證路徑：validateDisc 對無效盤回結構化 warningItems
  const invalid = normalizeDisc(
    {
      setId: '99999',
      slot: 9,
      level: 99,
      rank: 'S',
      mainStat: { type: 'def_pct', value: 48 },
      substats: [],
      source: 'ocr',
    },
    CONFIG
  );
  const iv = validateDisc(invalid, CONFIG);
  assert.ok(Array.isArray(iv.warningItems) && iv.warningItems.length > 0);
  assert.ok(iv.warningItems.every((item) => typeof item.code === 'string'));
  assert.equal(iv.warnings.length, iv.warningItems.length);
});

test('缺少等級文字：預設 +15 並記錄 OCR_PARSE_LEVEL_DEFAULTED 雙軌提示', () => {
  const ocrItems = [
    { text: '星之碑 (5)', mean: 0.95, box: box(20, 20, 180, 48) },
    { text: '主屬性', mean: 0.95, box: box(20, 96, 100, 120) },
    { text: '火屬性傷害加成', mean: 0.94, box: box(20, 130, 180, 154) },
    { text: '30%', mean: 0.97, box: box(260, 130, 320, 154) },
    { text: '副屬性', mean: 0.95, box: box(20, 170, 100, 194) },
    { text: '防禦力', mean: 0.96, box: box(20, 206, 110, 230) },
    { text: '9.6%', mean: 0.97, box: box(260, 206, 320, 230) },
    { text: '暴擊率', mean: 0.96, box: box(20, 242, 110, 266) },
    { text: '4.8%', mean: 0.96, box: box(260, 242, 320, 266) },
    { text: '暴擊傷害', mean: 0.96, box: box(20, 278, 110, 302) },
    { text: '9.6%', mean: 0.96, box: box(260, 278, 320, 302) },
    { text: '穿透值', mean: 0.95, box: box(20, 314, 110, 338) },
    { text: '18', mean: 0.95, box: box(280, 314, 320, 338) },
  ];

  const res = parseOcrBoxesToDisc(ocrItems, CONFIG);
  assert.equal(res.disc.level, 15);
  assert.ok(res.parseNotes.some((n) => n.includes('預設為 +15')), '中文 parseNotes 應含預設等級提示');
  assert.ok(
    res.parseNoteItems.some((item) => item.code === 'OCR_PARSE_LEVEL_DEFAULTED'),
    'parseNoteItems 應含 OCR_PARSE_LEVEL_DEFAULTED'
  );
});

test('HoYoLAB 網頁版卡片（繁／簡中）：基礎屬性/隨機屬性標題與橫向多詞條膠囊拆解', () => {
  const ocrItems = [
    { text: '啄木鳥電音[2]', mean: 0.96, box: box(80, 18, 220, 42) },
    { text: 'Lv.15', mean: 0.96, box: box(80, 46, 130, 68) },
    { text: '基礎屬性', mean: 0.96, box: box(16, 94, 96, 116) },
    { text: '攻擊力 316', mean: 0.97, box: box(24, 128, 130, 152) },
    { text: '隨機屬性', mean: 0.96, box: box(16, 174, 96, 196) },
    { text: '生命值 112', mean: 0.96, box: box(24, 208, 120, 232) },
    { text: '防禦力 14.4%', mean: 0.96, box: box(142, 208, 258, 232) },
    { text: '暴擊率 4.8%', mean: 0.96, box: box(280, 208, 390, 232) },
    { text: '防禦力 30', mean: 0.96, box: box(24, 246, 110, 270) },
  ];

  const res = parseOcrBoxesToDisc(ocrItems, CONFIG);
  assert.equal(res.validation.status, 'ok');
  assert.equal(res.disc.setId, '31000');
  assert.equal(res.disc.slot, 2);
  assert.equal(res.disc.level, 15);
  assert.deepEqual(res.disc.mainStat, { type: 'atk_flat', value: 316 });
  assert.equal(res.disc.substats.length, 4);
  assert.deepEqual(
    res.disc.substats.map((s) => [s.type, s.value]),
    [
      ['hp_flat', 112],
      ['def_pct', 14.4],
      ['crit_rate', 4.8],
      ['def_flat', 30],
    ]
  );

  // Simplified Chinese HoYoLAB headers ("基础属性" / "随机属性") also parse cleanly.
  const scItems = [
    { text: '荆棘玫瑰[4]', mean: 0.95, box: box(80, 18, 220, 42) },
    { text: 'Lv.15', mean: 0.96, box: box(80, 46, 130, 68) },
    { text: '基础属性', mean: 0.95, box: box(16, 94, 96, 116) },
    { text: '暴击率 24%', mean: 0.96, box: box(24, 128, 130, 152) },
    { text: '随机属性', mean: 0.95, box: box(16, 174, 96, 196) },
    { text: '防御力 9.6%', mean: 0.96, box: box(24, 208, 120, 232) },
    { text: '暴击伤害 14.4%', mean: 0.96, box: box(142, 208, 268, 232) },
    { text: '防御力 15', mean: 0.96, box: box(280, 208, 370, 232) },
    { text: '穿透值 18', mean: 0.96, box: box(24, 246, 110, 270) },
  ];
  const scRes = parseOcrBoxesToDisc(scItems, CONFIG);
  assert.equal(scRes.validation.status, 'ok');
  assert.equal(scRes.disc.setId, '34200');
  assert.equal(scRes.disc.slot, 4);
  assert.equal(scRes.disc.mainStat.type, 'crit_rate');
  assert.equal(scRes.disc.substats.length, 4);
});
