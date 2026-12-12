/**
 * 挽晝驅動盤分析器 — 絕區零驅動盤專用 OCR 文字框解析器。
 * 純 ES Module，同時相容瀏覽器與 Node.js (`node --test`)。
 */

import { normalizeDisc, validateDisc } from './validator.js';

// 常見 PP-OCRv4 簡體字與誤識字元轉繁體對照（涵蓋 32 套盤名、16 詞條與 UI 標籤）
const S2T_CHAR_MAP = {
  鸟: '鳥',
  电: '電',
  狱: '獄',
  属: '屬',
  灵: '靈',
  摇: '搖',
  滚: '滾',
  摆: '擺',
  蓝: '藍',
  调: '調',
  庞: '龐',
  荆: '荊',
  剑: '劍',
  静: '靜',
  听: '聽',
  随: '隨',
  机: '機',
  云: '雲',
  岿: '巋',
  晓: '曉',
  骑: '騎',
  颂: '頌',
  沧: '滄',
  咏: '詠',
  叹: '嘆',
  梦: '夢',
  游: '遊',
  记: '記',
  啸: '嘯',
  龙: '龍',
  纪: '紀',
  谶: '讖',
  御: '禦',
  击: '擊',
  撃: '擊',
  伤: '傷',
  异: '異',
  巽: '異',
  冲: '衝',
  复: '復',
  动: '動',
  号: '號',
  级: '級',
  强: '強',
  盘: '盤',
  驱: '驅',
  条: '條',
  词: '詞',
  装: '裝',
  备: '備',
  组: '組',
  两: '兩',
  满: '滿',
  极: '極',
  风: '風',
  护: '護',
  铁: '鐵',
  战: '戰',
  绝: '絕',
  区: '區',
  响: '響',
  韵: '韻',
  诗: '詩',
  处: '處',
  显: '顯',
  实: '實',
  额: '額',
  触: '觸',
  发: '發',
  套: '套',
  数: '數',
  据: '據',
  点: '點',
  位: '位',
  槽: '槽',
  个: '個',
  无: '無',
  为: '為',
  与: '與',
  对: '對',
  总: '總',
  计: '計',
  义: '義',
  专: '專',
  业: '業',
  华: '華',
  万: '萬',
  千: '千',
  百: '百',
  亿: '億',
  线: '線',
  间: '間',
  时: '時',
  后: '後',
  进: '進',
  退: '退',
  选: '選',
  择: '擇',
  确: '確',
  认: '認',
  删: '刪',
  除: '除',
  增: '增',
  加: '加',
  减: '減',
  少: '少',
  多: '多',
  高: '高',
  低: '低',
  红: '紅',
  绿: '綠',
  黄: '黃',
  黑: '黑',
  白: '白',
  灰: '灰',
  银: '銀',
  金: '金',
  铜: '銅',
  钢: '鋼',
  钻: '鑽',
  石: '石',
  玉: '玉',
  矿: '礦',
  环: '環',
  节: '節',
  链: '鏈',
  锁: '鎖',
  钟: '鐘',
  声: '聲',
  乐: '樂',
  剧: '劇',
  场: '場',
  界: '界',
  标: '標',
  准: '準',
  统: '統',
  系: '系',
  态: '態',
  状: '狀',
  况: '況',
  细: '細',
  详: '詳',
  情: '情',
  报: '報',
  错: '錯',
  误: '誤',
  警: '警',
  示: '示',
  提: '提',
  醒: '醒',
  帮: '幫',
  助: '助',
  说: '說',
  明: '明',
  简: '簡',
  繁: '繁',
  体: '體',
  字: '字',
  符: '符',
  转: '轉',
  换: '換',
  替: '替',
  代: '代',
  效: '效',
  果: '果',
  产: '產',
  生: '生',
  成: '成',
  功: '功',
  败: '敗',
  失: '失',
  验: '驗',
  证: '證',
  测: '測',
  试: '試',
  算: '算',
  法: '法',
  规: '規',
  则: '則',
  优: '優',
  化: '化',
  推: '推',
  荐: '薦',
  参: '參',
  考: '考',
  基: '基',
  础: '礎',
  面: '面',
  板: '板',
  栏: '欄',
  列: '列',
  行: '行',
  格: '格',
  表: '表',
  单: '單',
  双: '雙',
  三: '三',
  四: '四',
  五: '五',
  六: '六',
  七: '七',
  八: '八',
  九: '九',
  十: '十',
  零: '零',
};

const CANONICAL_STATS = [
  { key: 'fire_dmg', label: '火屬性傷害加成', aliases: ['火屬性傷害', '火傷加成', '火傷'], baseKind: null },
  { key: 'phys_dmg', label: '物理傷害加成', aliases: ['物理傷害', '物傷加成', '物傷'], baseKind: null },
  { key: 'ether_dmg', label: '以太傷害加成', aliases: ['以太傷害', '乙太傷害加成', '乙太傷害', '以太傷'], baseKind: null },
  { key: 'elec_dmg', label: '電屬性傷害加成', aliases: ['電屬性傷害', '電傷加成', '電傷'], baseKind: null },
  { key: 'ice_dmg', label: '冰屬性傷害加成', aliases: ['冰屬性傷害', '冰傷加成', '冰傷'], baseKind: null },
  { key: 'wind_dmg', label: '風屬性傷害加成', aliases: ['風屬性傷害', '風傷加成', '風傷'], baseKind: null },
  {
    key: 'other_elem_dmg',
    label: '其他屬性傷害加成',
    aliases: ['流明傷害加成', '流明傷害'],
    baseKind: null,
  },
  { key: 'crit_rate', label: '暴擊率', aliases: ['暴率'], baseKind: null },
  { key: 'crit_dmg', label: '暴擊傷害', aliases: ['暴傷'], baseKind: null },
  { key: 'pen_ratio', label: '穿透率', aliases: [], baseKind: null },
  { key: 'pen_flat', label: '穿透值', aliases: [], baseKind: null },
  { key: 'anomaly_prof', label: '異常精通', aliases: ['精通'], baseKind: null },
  { key: 'anomaly_mastery', label: '異常掌控', aliases: ['掌控'], baseKind: null },
  { key: 'impact', label: '衝擊力', aliases: ['衝擊'], baseKind: null },
  { key: 'energy_regen', label: '能量自動回復', aliases: ['回能'], baseKind: null },
  { key: 'hp_ambig', label: '生命值', aliases: ['生命'], baseKind: 'hp' },
  { key: 'atk_ambig', label: '攻擊力', aliases: ['攻擊'], baseKind: 'atk' },
  { key: 'def_ambig', label: '防禦力', aliases: ['防禦'], baseKind: 'def' },
];

const ROMAN_SLOT_MAP = {
  I: 1,
  II: 2,
  III: 3,
  IV: 4,
  V: 5,
  VI: 6,
};

/**
 * 將 PP-OCRv4 常見簡體字、全形符號與誤識字元正規化為標準繁體字串。
 * @param {string} text
 * @returns {string}
 */
export function toTraditionalNormalized(text) {
  if (typeof text !== 'string') return '';
  let out = '';
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code === 0x3000) {
      out += ' ';
      continue;
    }
    if (code >= 0xff01 && code <= 0xff5e) {
      out += String.fromCharCode(code - 0xfee0);
      continue;
    }
    const ch = text[i];
    out += S2T_CHAR_MAP[ch] || ch;
  }
  return out
    .replace(/([暴攻])擎/g, '$1擊')
    .replace(/防絮/g, '防禦')
    .replace(/啄木[息烏]/g, '啄木鳥')
    .replace(/[【〔]/g, '[')
    .replace(/[】〕]/g, ']')
    .replace(/[•·]/g, '·')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractBoxMetrics(box, fallbackIdx) {
  if (Array.isArray(box) && box.length >= 4 && Array.isArray(box[0])) {
    const xs = box.map((p) => Number(p[0])).filter(Number.isFinite);
    const ys = box.map((p) => Number(p[1])).filter(Number.isFinite);
    if (xs.length > 0 && ys.length > 0) {
      const xMin = Math.min(...xs);
      const xMax = Math.max(...xs);
      const yMin = Math.min(...ys);
      const yMax = Math.max(...ys);
      const h = Math.max(1, yMax - yMin);
      return { cx: (xMin + xMax) / 2, cy: (yMin + yMax) / 2, h, xMin, xMax };
    }
  }
  if (Array.isArray(box) && box.length === 4 && typeof box[0] === 'number') {
    const [xMin, yMin, xMax, yMax] = box;
    const h = Math.max(1, yMax - yMin);
    return { cx: (xMin + xMax) / 2, cy: (yMin + yMax) / 2, h, xMin, xMax };
  }
  if (box && typeof box === 'object' && Number.isFinite(box.x) && Number.isFinite(box.y)) {
    const w = Number.isFinite(box.width) ? box.width : 100;
    const h = Math.max(1, Number.isFinite(box.height) ? box.height : 24);
    return { cx: box.x + w / 2, cy: box.y + h / 2, h, xMin: box.x, xMax: box.x + w };
  }
  const y = fallbackIdx * 32;
  return { cx: 100, cy: y + 12, h: 24, xMin: 0, xMax: 200 };
}

/**
 * 依四點座標將 OCR 文字框聚類為視覺同行並由左至右排序。
 * @param {Array<{text: string, mean?: number, box?: any}>} ocrItems
 * @returns {Array<{cy: number, items: any[], text: string}>}
 */
export function clusterIntoRows(ocrItems) {
  const prepared = [];
  (Array.isArray(ocrItems) ? ocrItems : []).forEach((item, idx) => {
    if (!item || typeof item.text !== 'string') return;
    const normText = toTraditionalNormalized(item.text);
    if (!normText) return;
    const geom = extractBoxMetrics(item.box, idx);
    prepared.push({
      ...geom,
      rawText: item.text,
      normText,
      mean: Number.isFinite(item.mean) ? item.mean : 1,
    });
  });

  if (prepared.length === 0) return [];

  const sorted = [...prepared].sort((a, b) => a.cy - b.cy || a.xMin - b.xMin);
  const rows = [];
  for (const item of sorted) {
    let matchedRow = null;
    let bestDist = Infinity;
    for (const row of rows) {
      const tol = Math.max(0.65 * Math.min(item.h, row.avgH), 0.55 * Math.max(item.h, row.avgH));
      const dist = Math.abs(item.cy - row.cy);
      if (dist <= tol && dist < bestDist) {
        bestDist = dist;
        matchedRow = row;
      }
    }
    if (matchedRow) {
      matchedRow.items.push(item);
      matchedRow.cy = matchedRow.items.reduce((acc, it) => acc + it.cy, 0) / matchedRow.items.length;
      matchedRow.avgH = matchedRow.items.reduce((acc, it) => acc + it.h, 0) / matchedRow.items.length;
    } else {
      rows.push({ cy: item.cy, avgH: item.h, items: [item] });
    }
  }

  return rows
    .sort((a, b) => a.cy - b.cy)
    .map((row) => {
      const items = [...row.items].sort((a, b) => a.xMin - b.xMin);
      return {
        cy: row.cy,
        items,
        text: items.map((it) => it.normText).join(' '),
      };
    });
}

function levenshtein(a, b) {
  const la = a.length;
  const lb = b.length;
  if (la === 0) return lb;
  if (lb === 0) return la;
  const prev = Array.from({ length: lb + 1 }, (_, j) => j);
  const curr = new Array(lb + 1);
  for (let i = 1; i <= la; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= lb; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= lb; j += 1) prev[j] = curr[j];
  }
  return prev[lb];
}

function charOverlapScore(a, b) {
  if (!a || !b) return 0;
  const countMap = new Map();
  for (const ch of a) countMap.set(ch, (countMap.get(ch) || 0) + 1);
  let shared = 0;
  for (const ch of b) {
    const c = countMap.get(ch) || 0;
    if (c > 0) {
      shared += 1;
      countMap.set(ch, c - 1);
    }
  }
  return (2 * shared) / (a.length + b.length);
}

function stringSimilarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const maxLen = Math.max(a.length, b.length);
  const distScore = 1 - levenshtein(a, b) / maxLen;
  const overlap = charOverlapScore(a, b);
  return 0.5 * overlap + 0.5 * distScore;
}

function stripSetDecorations(text) {
  return text
    .replace(/Lv\.?\s*\d{1,2}(?:\s*\/\s*\d{1,2})?/gi, '')
    .replace(/\[\s*[1-6]\s*\]/g, '')
    .replace(/\(\s*[1-6]\s*\)/g, '')
    .replace(/[1-6]\s*號位?/g, '')
    .replace(/\+\s*\d{1,2}/g, '')
    .replace(/\b(?:VI|IV|III|II|I|V)\b/g, '')
    .replace(/[《》「」\[\]()（）:：·．.\-\s0-9]/g, '')
    .trim();
}

function matchDiscSetFromRows(topRows, config) {
  if (!config || !Array.isArray(config.discSets)) return null;
  let bestMatch = null;
  let bestScore = 0;

  for (let rowIdx = 0; rowIdx < topRows.length; rowIdx += 1) {
    const row = topRows[rowIdx];
    const candidates = [stripSetDecorations(row.text), ...row.items.map((it) => stripSetDecorations(it.normText))];
    for (const rawCand of candidates) {
      const cand = toTraditionalNormalized(rawCand).toLowerCase();
      if (!cand) continue;
      // CJK 候選維持 2 字門檻；非 CJK（多語別名）需 4 字元以上避免短雜訊誤配。
      const minLen = /[\u4e00-\u9fff]/.test(cand) ? 2 : 4;
      if (cand.length < minLen) continue;
      if (/^(?:主屬性|副屬性|基礎屬性|隨機屬性|驅動盤|已裝備|待確認)/.test(cand)) continue;

      for (const s of config.discSets) {
        const names = [s.name, ...(s.aliases || [])]
          .map((n) => toTraditionalNormalized(String(n)).toLowerCase().replace(/[《》「」\[\]()（）\s·．.]/g, ''))
          .filter((n) => n.length >= (/[\u4e00-\u9fff]/.test(n) ? 2 : 4));

        for (const target of names) {
          let score = 0;
          if (cand === target) {
            score = target === s.name ? 1.0 : 0.96;
          } else if (cand.includes(target)) {
            score = target === s.name ? 0.95 : 0.88;
          } else {
            score = stringSimilarity(cand, target);
          }
          // 若是完整正式名稱比別名略高權重
          if (target === s.name) score += 0.01;
          // 越靠上方的行優先
          const weighted = score - rowIdx * 0.005;
          if (score >= 0.5 && weighted > bestScore) {
            bestScore = weighted;
            bestMatch = s;
          }
        }
      }
    }
  }
  return bestMatch;
}

function extractSlotFromTopRows(topRows) {
  for (const row of topRows) {
    const t = row.text;
    const bracketed = t.match(/[\[\(]\s*([1-6])\s*[\]\)]/);
    if (bracketed) return Number(bracketed[1]);

    const hao = t.match(/([1-6])\s*號位?/);
    if (hao) return Number(hao[1]);
  }

  for (const row of topRows) {
    const cleaned = row.text
      .replace(/Lv\.?\s*\d{1,2}(?:\s*\/\s*\d{1,2})?/gi, ' ')
      .replace(/\d{1,2}\s*\/\s*\d{1,2}/g, ' ')
      .replace(/\+\s*\d{1,2}/g, ' ');
    const standaloneNum = cleaned.match(/(?:^|\s)([1-6])(?:\s|$)/);
    if (standaloneNum) return Number(standaloneNum[1]);

    const roman = cleaned.match(/(?:^|\s)(VI|IV|III|II|I|V)(?:\s|$)/);
    if (roman && ROMAN_SLOT_MAP[roman[1]]) return ROMAN_SLOT_MAP[roman[1]];
  }
  return null;
}

function extractLevelFromTopRows(topRows) {
  for (const row of topRows) {
    const t = row.text;
    const lvMatch = t.match(/Lv\.?\s*(\d{1,2})(?:\s*\/\s*\d{1,2})?/i);
    if (lvMatch) {
      const lv = Number(lvMatch[1]);
      if (lv >= 0 && lv <= 15) return lv;
    }
    const fracMatch = t.match(/(\d{1,2})\s*\/\s*(?:15|12|9)\b/);
    if (fracMatch) {
      const lv = Number(fracMatch[1]);
      if (lv >= 0 && lv <= 15) return lv;
    }
  }
  for (const row of topRows) {
    const plusLv = row.text.match(/(?:^|\s)\+(\d{1,2})(?:\s|$)/);
    if (plusLv) {
      const lv = Number(plusLv[1]);
      if (lv >= 0 && lv <= 15) return lv;
    }
  }
  return null;
}

function matchStatName(rawName, context = {}) {
  const cleaned = toTraditionalNormalized(rawName)
    .replace(/[+:：%％\d\s.,()\[\]·|>/]/g, '')
    .trim();
  if (!cleaned) return null;

  if (/火.{0,4}傷/.test(cleaned)) {
    return { fixedType: 'fire_dmg', baseKind: null, label: '火屬性傷害加成', score: 1 };
  }
  if (/物理.{0,4}傷/.test(cleaned)) {
    return { fixedType: 'phys_dmg', baseKind: null, label: '物理傷害加成', score: 1 };
  }
  if (/(?:以太|乙太).{0,4}傷/.test(cleaned)) {
    return { fixedType: 'ether_dmg', baseKind: null, label: '以太傷害加成', score: 1 };
  }
  if (/(?:電|电).{0,4}傷/.test(cleaned)) {
    return { fixedType: 'elec_dmg', baseKind: null, label: '電屬性傷害加成', score: 1 };
  }
  if (/冰.{0,4}傷/.test(cleaned)) {
    return { fixedType: 'ice_dmg', baseKind: null, label: '冰屬性傷害加成', score: 1 };
  }
  if (/(?:風|风).{0,4}傷/.test(cleaned)) {
    return { fixedType: 'wind_dmg', baseKind: null, label: '風屬性傷害加成', score: 1 };
  }
  if (/流明.{0,4}傷/.test(cleaned)) {
    return { fixedType: 'other_elem_dmg', baseKind: null, label: '其他屬性傷害加成', score: 1 };
  }

  for (const spec of CANONICAL_STATS) {
    const targets = [spec.label, ...spec.aliases];
    if (targets.includes(cleaned)) {
      return {
        fixedType: spec.baseKind ? null : spec.key,
        baseKind: spec.baseKind,
        label: spec.label,
        score: 1.0,
      };
    }
  }

  // 加強「暴擊率 / 暴擊傷害」抗缺字匹配（ppocr_keys_v1 無繁體「擊」字，常誤識為 系/季/華/擎/摯 等）
  const hasElemWord = /(?:火|物理|冰|電|以太|乙太|風|流明)/.test(cleaned);
  if (cleaned.includes('暴') && (cleaned.includes('傷') || cleaned.includes('害')) && !hasElemWord) {
    return { fixedType: 'crit_dmg', baseKind: null, label: '暴擊傷害', score: 0.95 };
  }
  if (cleaned.includes('暴') && cleaned.includes('率')) {
    return { fixedType: 'crit_rate', baseKind: null, label: '暴擊率', score: 0.95 };
  }
  if (cleaned.length >= 2 && cleaned.length <= 4 && cleaned.endsWith('率') && !/[穿透]/.test(cleaned)) {
    return { fixedType: 'crit_rate', baseKind: null, label: '暴擊率', score: 0.92 };
  }
  if ((cleaned.includes('傷') || cleaned.includes('害')) && !hasElemWord && !/(?:屬性|加成)/.test(cleaned)) {
    return { fixedType: 'crit_dmg', baseKind: null, label: '暴擊傷害', score: 0.92 };
  }
  if (cleaned.includes('暴')) {
    const k = context.plusCount;
    const val = context.numValue;
    if (k !== null && k >= 1 && k <= 5 && Number.isFinite(val)) {
      if (Math.abs(val - 2.4 * (1 + k)) <= 0.15) {
        return { fixedType: 'crit_rate', baseKind: null, label: '暴擊率', score: 0.9 };
      }
      if (Math.abs(val - 4.8 * (1 + k)) <= 0.15) {
        return { fixedType: 'crit_dmg', baseKind: null, label: '暴擊傷害', score: 0.9 };
      }
    }
    const isSubContext = context.section === 'sub' || k !== null || (Number.isFinite(val) && val < 20);
    if (isSubContext && Number.isFinite(val)) {
      if ([2.4, 7.2, 12.0].some((v) => Math.abs(val - v) <= 0.15)) {
        return { fixedType: 'crit_rate', baseKind: null, label: '暴擊率', score: 0.88 };
      }
      if (context.existingTypes instanceof Set) {
        if (context.existingTypes.has('crit_rate') && !context.existingTypes.has('crit_dmg')) {
          return { fixedType: 'crit_dmg', baseKind: null, label: '暴擊傷害', score: 0.86 };
        }
        if (context.existingTypes.has('crit_dmg') && !context.existingTypes.has('crit_rate')) {
          return { fixedType: 'crit_rate', baseKind: null, label: '暴擊率', score: 0.86 };
        }
      }
    }
  }

  let best = null;
  let bestScore = 0;

  for (const spec of CANONICAL_STATS) {
    const targets = [spec.label, ...spec.aliases];
    for (const target of targets) {
      let score = 0;
      if (cleaned === target) {
        score = 1.0;
      } else if (cleaned.includes(target) || target.includes(cleaned)) {
        score = Math.min(cleaned.length, target.length) / Math.max(cleaned.length, target.length) >= 0.5 ? 0.9 : 0;
      } else {
        score = stringSimilarity(cleaned, target);
      }
      if (score >= 0.55 && score > bestScore) {
        bestScore = score;
        best = {
          fixedType: spec.baseKind ? null : spec.key,
          baseKind: spec.baseKind,
          label: spec.label,
          score,
        };
      }
    }
  }

  return best;
}

function parseRowNumber(row) {
  const text = row.text.trim();
  if (!text) return null;

  // 允許數值尾部存在非數字雜訊（如 % 後方誤識出 · / | > 等）
  const cleanedEnd = text.replace(/[\s·•/|>,;。`'"~\\]+$/, '');
  // 若尾端僅為強化標記 +1~+5 / 十1~十5（無右側數值），交由漏檢補救處理
  if (/[+十]\s*[1-5]$/.test(cleanedEnd)) return null;
  const valMatch = cleanedEnd.match(/([0-9][0-9,]*(?:\.[0-9]+)?)\s*(%)?$/);
  if (!valMatch) return null;

  const rawNumStr = valMatch[1].replace(/,/g, '');
  const numValue = Number(rawNumStr);
  if (!Number.isFinite(numValue) || numValue <= 0) return null;

  const hasPct = Boolean(valMatch[2]);
  const hasDot = rawNumStr.includes('.');

  let leftPart = cleanedEnd.slice(0, valMatch.index).trim();
  let plusCount = null;
  const plusMatch = leftPart.match(/[+十]\s*([1-5])\s*$/);
  if (plusMatch) {
    plusCount = Number(plusMatch[1]);
    leftPart = leftPart.slice(0, plusMatch.index).trim();
  }

  const nameHasPct = leftPart.includes('%');
  return {
    leftPart,
    plusCount,
    numValue,
    hasPct: hasPct || nameHasPct,
    hasDot,
    rawRowText: text,
  };
}

function parseStatRow(row, context = {}) {
  const rowNum = parseRowNumber(row);
  if (!rowNum) return null;

  const matched = matchStatName(rowNum.leftPart, {
    ...context,
    plusCount: rowNum.plusCount,
    numValue: rowNum.numValue,
    hasPct: rowNum.hasPct,
  });
  if (!matched) return null;

  return {
    ...matched,
    plusCount: rowNum.plusCount,
    numValue: rowNum.numValue,
    hasPct: rowNum.hasPct,
    hasDot: rowNum.hasDot,
    rawRowText: rowNum.rawRowText,
  };
}

/**
 * Isolated fallback for horizontal multi-stat rows (e.g. HoYoLAB web pill cards
 * where 2-3 substats share one visual line). Triggers only when >= 2 high-confidence
 * Chinese stat+value pairs are extracted cleanly from the same row.
 */
function parseMultiStatRow(row, context = {}) {
  const text = (row?.text || '').trim();
  if (!text || /Lv\.?|件套/i.test(text)) return null;

  const pairRe = /([^\d%]+?)\s*(?:([+十]\s*[1-5])\s*)?([0-9][0-9,]*(?:\.[0-9]+)?)\s*(%)?/g;
  const results = [];
  let match;

  while ((match = pairRe.exec(text)) !== null) {
    const rawName = match[1].trim();
    const plusRaw = match[2] || '';
    const rawNumStr = match[3].replace(/,/g, '');
    const numValue = Number(rawNumStr);
    if (!rawName || !Number.isFinite(numValue) || numValue <= 0) continue;

    const plusCount = plusRaw ? Number(plusRaw.replace(/[+十\s]/g, '')) : null;
    const hasPct = Boolean(match[4]);
    const hasDot = rawNumStr.includes('.');
    const matched = matchStatName(rawName, {
      ...context,
      plusCount,
      numValue,
      hasPct,
    });
    if (!matched || matched.score < 0.85) continue;

    results.push({
      ...matched,
      plusCount,
      numValue,
      hasPct,
      hasDot,
      rawRowText: match[0].trim(),
    });
  }

  return results.length >= 2 ? results : null;
}

const UNAMBIGUOUS_SUBSTAT_TYPES = new Set(['pen_flat', 'anomaly_prof', 'crit_rate', 'crit_dmg']);

/** 向後相容雙軌：保留 parseNotes 中文字串，同時平行記錄結構化訊息。 */
function pushParseNote(parseNotes, parseNoteItems, text, code, params = {}) {
  parseNotes.push(text);
  parseNoteItems.push({ code, params });
}

function rescueMissingNumberSubstatRow(row, config, parseNotes, parseNoteItems, existingTypes) {
  const raw = (row?.text || '').replace(/[\s·•/|>,;。`'"~\\]+$/, '').trim();
  if (!raw) return null;
  if (parseRowNumber({ text: raw })) return null;

  let plusCount = null;
  let namePart = raw;
  const plusMatch = raw.match(/[+十]\s*([1-5])\s*$/);
  if (plusMatch) {
    plusCount = Number(plusMatch[1]);
    namePart = raw.slice(0, plusMatch.index).trim();
  }

  const matched = matchStatName(namePart, {
    section: 'sub',
    plusCount,
    existingTypes,
  });
  if (!matched || !UNAMBIGUOUS_SUBSTAT_TYPES.has(matched.fixedType)) return null;

  const step = config?.substatRolls?.S?.[matched.fixedType];
  if (!Number.isFinite(step) || step <= 0) return null;

  const isPct = Boolean(config?.stats?.[matched.fixedType]?.isPct);
  const suffix = isPct ? '%' : '';
  const value = plusCount !== null ? Number(((1 + plusCount) * step).toFixed(2)) : step;
  const label = config?.stats?.[matched.fixedType]?.label || matched.label || matched.fixedType;

  if (plusCount !== null) {
    pushParseNote(
      parseNotes,
      parseNoteItems,
      `「${label} +${plusCount}」右側數值漏檢，自動補值 ${value}${suffix}`,
      'OCR_PARSE_VALUE_MISSING',
      { statType: matched.fixedType, count: plusCount, value, suffix }
    );
  } else {
    pushParseNote(
      parseNotes,
      parseNoteItems,
      `「${label}」右側單字漏檢，依未強化自動補 1 跳（${value}${suffix}）`,
      'OCR_PARSE_SINGLE_MISSING',
      { statType: matched.fixedType, value, suffix }
    );
  }

  return {
    ...matched,
    plusCount,
    numValue: value,
    hasPct: isPct,
    hasDot: String(value).includes('.'),
    rawRowText: row.text,
    rescuedMissingValue: true,
  };
}

function rescueMainStatByValue(rowNum, slot) {
  if (!rowNum || rowNum.plusCount !== null) return null;
  if (/Lv\.?|\/|件套/i.test(rowNum.rawRowText)) return null;
  const { numValue, hasPct, hasDot } = rowNum;

  let fixedType = null;
  if ((slot === 1 || !slot) && !hasPct && Math.abs(numValue - 2200) <= 5) {
    fixedType = 'hp_flat';
  } else if ((slot === 2 || !slot) && !hasPct && Math.abs(numValue - 316) <= 3) {
    fixedType = 'atk_flat';
  } else if ((slot === 3 || !slot) && !hasPct && Math.abs(numValue - 184) <= 3) {
    fixedType = 'def_flat';
  } else if (slot === 4 && hasPct && Math.abs(numValue - 24) <= 0.5) {
    fixedType = 'crit_rate';
  } else if (slot === 4 && !hasPct && Math.abs(numValue - 92) <= 2) {
    fixedType = 'anomaly_prof';
  } else if (slot === 5 && hasPct && Math.abs(numValue - 24) <= 0.5) {
    fixedType = 'pen_ratio';
  } else if (slot === 6 && hasPct && Math.abs(numValue - 18) <= 0.5) {
    fixedType = 'impact';
  } else if (slot === 6 && hasPct && Math.abs(numValue - 60) <= 1) {
    fixedType = 'energy_regen';
  }

  if (!fixedType) return null;
  return {
    fixedType,
    baseKind: null,
    label: fixedType,
    score: 0.85,
    plusCount: null,
    numValue,
    hasPct,
    hasDot,
    rawRowText: rowNum.rawRowText,
    rescuedByValue: true,
  };
}

function getMainS15ReferenceValue(statType, slot, config) {
  if (!statType || !config?.slotMainStats) return null;
  if (slot && config.slotMainStats[String(slot)]?.s15Values?.[statType] !== undefined) {
    return config.slotMainStats[String(slot)].s15Values[statType];
  }
  for (const rule of Object.values(config.slotMainStats)) {
    if (rule?.s15Values?.[statType] !== undefined) {
      return rule.s15Values[statType];
    }
  }
  return null;
}

function isLikelySubstatNotMain(parsed, slot, level, config) {
  if (!parsed) return false;
  if (parsed.plusCount !== null) return true;
  if (parsed.fixedType === 'pen_flat') return true;
  if (level !== null && level < 12) return false;

  const sRolls = config?.substatRolls?.S || {};
  if (parsed.fixedType) {
    const subStep = sRolls[parsed.fixedType];
    const s15Val = getMainS15ReferenceValue(parsed.fixedType, slot, config);
    if (
      Number.isFinite(subStep) &&
      Number.isFinite(s15Val) &&
      parsed.numValue <= subStep * 6 + 0.2 &&
      parsed.numValue < s15Val * 0.65
    ) {
      return true;
    }
    return false;
  }

  if (parsed.baseKind) {
    const pctKey = `${parsed.baseKind}_pct`;
    const flatKey = `${parsed.baseKind}_flat`;
    const pctStep = sRolls[pctKey];
    const flatStep = sRolls[flatKey];
    const pctMain = getMainS15ReferenceValue(pctKey, slot, config);
    const flatMain = getMainS15ReferenceValue(flatKey, slot, config);

    if (parsed.hasPct || parsed.hasDot) {
      return Number.isFinite(pctStep) && Number.isFinite(pctMain) && parsed.numValue <= pctStep * 6 + 0.2 && parsed.numValue < pctMain * 0.65;
    }
    if (slot >= 4 && slot <= 6) {
      if (Number.isFinite(pctMain) && Math.abs(parsed.numValue - pctMain) <= 0.5) return false;
      if (Number.isFinite(flatStep) && parsed.numValue <= flatStep * 6 + 0.2) return true;
    }
    if (Number.isFinite(flatStep) && Number.isFinite(flatMain) && parsed.numValue <= flatStep * 6 + 0.2 && parsed.numValue < flatMain * 0.65) {
      return true;
    }
  }

  return false;
}

function resolveAmbiguousMainStat(baseKind, numValue, hasPct, hasDot, slot) {
  if (hasPct || hasDot) return `${baseKind}_pct`;
  if (slot >= 1 && slot <= 3) return `${baseKind}_flat`;
  if (slot >= 4 && slot <= 6) return `${baseKind}_pct`;

  // 槽位未知時依主詞條數值級距判定
  if (baseKind === 'hp') return numValue >= 100 ? 'hp_flat' : 'hp_pct';
  if (baseKind === 'atk') return numValue >= 50 ? 'atk_flat' : 'atk_pct';
  if (baseKind === 'def') {
    if (Math.abs(numValue - 48) <= 2 || numValue < 40) return 'def_pct';
    return 'def_flat';
  }
  return `${baseKind}_flat`;
}

function minRollDistance(value, step) {
  let best = Infinity;
  for (let k = 1; k <= 6; k += 1) {
    const diff = Math.abs(value - k * step) / Math.max(step, 1);
    if (diff < best) best = diff;
  }
  return best;
}

function resolveSubstatTypeAndValue(parsed, config, parseNotes, parseNoteItems) {
  let statType = parsed.fixedType;
  let value = parsed.numValue;
  const sRolls = config?.substatRolls?.S || {};
  const stepTol = config?.validation?.substatStepTolerance ?? 0.05;

  if (!statType && parsed.baseKind) {
    const pctKey = `${parsed.baseKind}_pct`;
    const flatKey = `${parsed.baseKind}_flat`;
    const pctStep = sRolls[pctKey];
    const flatStep = sRolls[flatKey];

    if (parsed.hasPct || parsed.hasDot) {
      statType = pctKey;
    } else if (parsed.plusCount !== null) {
      const rolls = 1 + parsed.plusCount;
      const expectedPct = rolls * pctStep;
      const expectedFlat = rolls * flatStep;
      const pctErr = Math.min(Math.abs(value - expectedPct), Math.abs(value / 10 - expectedPct)) / pctStep;
      const flatErr = Math.abs(value - expectedFlat) / flatStep;
      statType = pctErr <= flatErr ? pctKey : flatKey;
    } else {
      const pctDist = minRollDistance(value, pctStep);
      const flatDist = minRollDistance(value, flatStep);
      statType = pctDist <= flatDist ? pctKey : flatKey;
    }
  }

  // 強化次數 (+1~+5) 雙重交叉校正（例如小數點漏掉 7.2% -> 72%）
  if (statType && parsed.plusCount !== null && parsed.plusCount >= 1 && parsed.plusCount <= 5) {
    const step = sRolls[statType];
    if (Number.isFinite(step) && step > 0) {
      const expected = Number(((1 + parsed.plusCount) * step).toFixed(2));
      if (Math.abs(value - expected) > Math.max(stepTol, 0.1)) {
        const label = config?.stats?.[statType]?.label || parsed.label || statType;
        const suffix = config?.stats?.[statType]?.isPct ? '%' : '';
        pushParseNote(
          parseNotes,
          parseNoteItems,
          `依 +${parsed.plusCount} 校正「${label}」：${value}${suffix} → ${expected}${suffix}`,
          'OCR_PARSE_CORRECTED',
          { statType, count: parsed.plusCount, value, expected, suffix }
        );
        value = expected;
      }
    }
  }

  return { type: statType, value };
}

/**
 * 將 esearch-ocr 回傳文字框陣列解析為標準化並經規則校驗之驅動盤物件。
 * @param {Array<{text: string, mean?: number, box?: any}>} ocrItems
 * @param {object} config
 * @returns {{ disc: object, validation: object, isDriveDisc: boolean, parseNotes: string[], rawLineCount: number }}
 */
export function parseOcrBoxesToDisc(ocrItems, config) {
  const rows = clusterIntoRows(ocrItems);
  const parseNotes = [];
  const parseNoteItems = [];

  if (rows.length === 0) {
    const emptyDisc = normalizeDisc({ isDisc: false, source: 'ocr', ocrRawRows: [] }, config);
    const validation = validateDisc(emptyDisc, config);
    emptyDisc.validation = validation;
    return {
      disc: emptyDisc,
      validation,
      isDriveDisc: false,
      parseNotes: ['未偵測到任何文字'],
      parseNoteItems: [{ code: 'OCR_PARSE_NO_TEXT', params: {} }],
      rawLineCount: 0,
      ocrRawRows: [],
    };
  }

  const ocrRawRows = rows.map((r) => r.text);
  let mainHeaderIdx = -1;
  let subHeaderIdx = -1;
  let setEffectIdx = rows.length;

  for (let i = 0; i < rows.length; i += 1) {
    const t = rows[i].text.replace(/\s+/g, '');
    if (mainHeaderIdx === -1 && /^(?:主屬性|基礎屬性)/.test(t)) {
      mainHeaderIdx = i;
    } else if (subHeaderIdx === -1 && /^(?:副屬性|隨機屬性)/.test(t)) {
      subHeaderIdx = i;
    } else if (/^(?:[24二四]件套|套裝效果)/.test(t)) {
      setEffectIdx = i;
      break;
    }
  }

  const statStopIdx = setEffectIdx;
  let firstStatIdx = statStopIdx;
  for (let i = 0; i < statStopIdx; i += 1) {
    if (parseStatRow(rows[i])) {
      firstStatIdx = i;
      break;
    }
  }

  const topLimitIdx = mainHeaderIdx !== -1 ? mainHeaderIdx : Math.min(firstStatIdx, 6);
  const topRows = rows.slice(0, Math.max(1, topLimitIdx));

  const setObj = matchDiscSetFromRows(topRows, config);
  let slot = extractSlotFromTopRows(topRows);
  const extractedLevel = extractLevelFromTopRows(topRows);
  const level = extractedLevel ?? 15;
  if (extractedLevel === null) {
    pushParseNote(
      parseNotes,
      parseNoteItems,
      '未偵測到強化等級文字，預設為 +15',
      'OCR_PARSE_LEVEL_DEFAULTED',
      { level: 15 }
    );
  }

  let section = 'top';
  let mainParsed = null;
  const subParsedList = [];
  const existingSubTypes = new Set();

  for (let i = 0; i < statStopIdx; i += 1) {
    const compact = rows[i].text.replace(/\s+/g, '');
    if (/^(?:主屬性|基礎屬性)/.test(compact)) {
      section = 'main';
      continue;
    }
    if (/^(?:副屬性|隨機屬性)/.test(compact)) {
      section = 'sub';
      continue;
    }
    // 跳過套裝名稱與等級行
    if (i < topLimitIdx && setObj && stripSetDecorations(rows[i].text).includes(setObj.name)) {
      continue;
    }

    const rowNum = parseRowNumber(rows[i]);
    let parsed = parseStatRow(rows[i], { section, existingTypes: existingSubTypes });
    const shouldTryMulti = !parsed || (rowNum && /\d/.test(rowNum.leftPart));
    if (shouldTryMulti) {
      const multiParsed = parseMultiStatRow(rows[i], { section, existingTypes: existingSubTypes });
      if (multiParsed) {
        for (const item of multiParsed) {
          if (section === 'sub') {
            if (subParsedList.length < 4) {
              subParsedList.push(item);
              if (item.fixedType) existingSubTypes.add(item.fixedType);
            }
          } else if (!mainParsed && !isLikelySubstatNotMain(item, slot, level, config)) {
            mainParsed = item;
          } else if (subParsedList.length < 4) {
            subParsedList.push(item);
            if (item.fixedType) existingSubTypes.add(item.fixedType);
          }
        }
        continue;
      }
    }

    if (!parsed && !mainParsed && (section === 'main' || (mainHeaderIdx === -1 && section === 'top'))) {
      parsed = rescueMainStatByValue(rowNum, slot);
      if (parsed) {
        pushParseNote(
          parseNotes,
          parseNoteItems,
          `主詞條左欄缺字，依 ${slot ? `${slot}號位` : ''}數值 ${parsed.numValue}${parsed.hasPct ? '%' : ''} 救回`,
          'OCR_PARSE_MAIN_RESCUE',
          { slotText: slot ?? null, value: parsed.numValue, pct: parsed.hasPct ? '%' : '' }
        );
      }
    }
    if (!parsed && section === 'sub') {
      parsed = rescueMissingNumberSubstatRow(rows[i], config, parseNotes, parseNoteItems, existingSubTypes);
    }
    if (!parsed) continue;

    if (section === 'sub') {
      if (subParsedList.length < 4) {
        subParsedList.push(parsed);
        if (parsed.fixedType) existingSubTypes.add(parsed.fixedType);
      }
    } else if (!mainParsed && !isLikelySubstatNotMain(parsed, slot, level, config)) {
      mainParsed = parsed;
    } else if (subParsedList.length < 4) {
      subParsedList.push(parsed);
      if (parsed.fixedType) existingSubTypes.add(parsed.fixedType);
    }
  }

  let mainStat = null;
  if (mainParsed) {
    let mainType = mainParsed.fixedType;
    if (!mainType && mainParsed.baseKind) {
      mainType = resolveAmbiguousMainStat(
        mainParsed.baseKind,
        mainParsed.numValue,
        mainParsed.hasPct,
        mainParsed.hasDot,
        slot
      );
    }
    if (mainType) {
      mainStat = {
        type: mainType,
        value: mainParsed.numValue,
        isPct: Boolean(config?.stats?.[mainType]?.isPct),
      };
    }
  }

  // 若漏抓槽位，依 1/2/3 號固定主詞條反推補齊
  if (!slot && mainStat) {
    if (mainStat.type === 'hp_flat') {
      slot = 1;
      pushParseNote(parseNotes, parseNoteItems, '依主詞條「固定生命值」自動推斷為 1 號位', 'OCR_PARSE_SLOT_INFERRED', { statType: 'hp_flat', slotText: 1 });
    } else if (mainStat.type === 'atk_flat') {
      slot = 2;
      pushParseNote(parseNotes, parseNoteItems, '依主詞條「固定攻擊力」自動推斷為 2 號位', 'OCR_PARSE_SLOT_INFERRED', { statType: 'atk_flat', slotText: 2 });
    } else if (mainStat.type === 'def_flat') {
      slot = 3;
      pushParseNote(parseNotes, parseNoteItems, '依主詞條「固定防禦力」自動推斷為 3 號位', 'OCR_PARSE_SLOT_INFERRED', { statType: 'def_flat', slotText: 3 });
    }
  }

  const substats = subParsedList.map((sp) => resolveSubstatTypeAndValue(sp, config, parseNotes, parseNoteItems)).filter((s) => s.type);

  const hasAnyStructure = Boolean(setObj || slot || mainStat);
  const isDriveDisc = hasAnyStructure && substats.length > 0;

  const rawDisc = {
    isDisc: isDriveDisc,
    setId: setObj?.id || null,
    setName: setObj?.name || '',
    slot,
    rank: 'S',
    level,
    mainStat: mainStat || undefined,
    substats,
    source: 'ocr',
    note: parseNotes.join('；'),
    ocrRawRows,
  };

  const disc = normalizeDisc(rawDisc, config);
  const validation = validateDisc(disc, config);
  disc.validation = validation;

  return {
    disc,
    validation,
    isDriveDisc,
    parseNotes,
    parseNoteItems,
    rawLineCount: rows.length,
    ocrRawRows,
  };
}
