// 和暦・西暦の日付を文章から拾う（令和7年4月1日／R7.4.1／2025年4月1日／令和7年度 など）

import { toHalfWidth } from '../util.js';

const ERA_BASE = { 令和: 2018, R: 2018, 平成: 1988, H: 1988 };

function iso(y, m, d) {
  if (!(y > 1990 && y < 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** 全角を半角にし、漢数字の「元年」を 1年 にそろえる */
export function normalizeJa(text) {
  return toHalfWidth(text)
    .replace(/[〜～∼]/g, '~')
    .replace(/元年/g, '1年')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n\s*/g, '\n');
}

const RE_ERA = /(令和|平成|R|H)\s?(\d{1,2})\s?[年.．\/]\s?(\d{1,2})\s?[月.．\/]\s?(\d{1,2})\s?日?/g;
const RE_AD = /(20\d{2})\s?[年.．\/-]\s?(\d{1,2})\s?[月.．\/-]\s?(\d{1,2})\s?日?/g;
const RE_MD = /(?<![\d年.\/])(\d{1,2})\s?月\s?(\d{1,2})\s?日/g;
const RE_FY = /(令和|平成|R|H)\s?(\d{1,2})\s?年度|(20\d{2})\s?年度/g;

/**
 * 文章中の日付を出てきた順に返す。年のない「8月29日」は直前に出た年（なければ refYear）で補う。
 * @returns {{iso:string, index:number, end:number}[]}
 */
export function findDates(text, refYear = new Date().getUTCFullYear()) {
  const t = normalizeJa(text);
  const out = [];
  const taken = [];
  const push = (index, end, value) => {
    if (!value) return;
    if (taken.some(([s, e]) => index < e && end > s)) return;
    taken.push([index, end]);
    out.push({ iso: value, index, end });
  };
  for (const m of t.matchAll(RE_ERA)) push(m.index, m.index + m[0].length, iso(ERA_BASE[m[1]] + Number(m[2]), Number(m[3]), Number(m[4])));
  for (const m of t.matchAll(RE_AD)) push(m.index, m.index + m[0].length, iso(Number(m[1]), Number(m[2]), Number(m[3])));
  out.sort((a, b) => a.index - b.index);
  // 年のない日付
  const md = [];
  for (const m of t.matchAll(RE_MD)) {
    if (taken.some(([s, e]) => m.index < e && m.index + m[0].length > s)) continue;
    const prev = [...out].reverse().find((d) => d.index < m.index);
    let y = prev ? Number(prev.iso.slice(0, 4)) : refYear;
    // 「令和8年3月1日から5月31日」のように前の日付より月が戻ったら翌年
    if (prev && Number(m[1]) < Number(prev.iso.slice(5, 7))) y += 1;
    const v = iso(y, Number(m[1]), Number(m[2]));
    if (v) md.push({ iso: v, index: m.index, end: m.index + m[0].length });
  }
  return [...out, ...md].sort((a, b) => a.index - b.index);
}

/** 「令和7年度～令和11年度」の年度表記を期間に直す */
export function findFiscalRange(text) {
  const t = normalizeJa(text);
  const ys = [];
  for (const m of t.matchAll(RE_FY)) ys.push(m[3] ? Number(m[3]) : ERA_BASE[m[1]] + Number(m[2]));
  if (!ys.length) return null;
  const start = Math.min(...ys);
  const end = Math.max(...ys);
  return { start: `${start}-04-01`, end: `${end + 1}-03-31` };
}

/** 期間の文字列から開始日・終了日を取る（「指定期間 R7.4.1～R12.3.31」「令和7年度から5年間」など） */
export function parsePeriod(text, refYear) {
  const ds = findDates(text, refYear);
  if (ds.length >= 2) return { start: ds[0].iso, end: ds[ds.length - 1].iso };
  const fy = findFiscalRange(text);
  const t = normalizeJa(text);
  const years = t.match(/(\d{1,2})\s?(年間|か年|カ年|ヶ年|箇年)/);
  if (ds.length === 1 && years) {
    const s = ds[0].iso;
    const y = Number(s.slice(0, 4)) + Number(years[1]);
    const end = new Date(Date.UTC(y, Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10)) - 1)).toISOString().slice(0, 10);
    return { start: s, end };
  }
  if (fy) {
    if (years && fy.start.slice(0, 4) === String(Number(fy.end.slice(0, 4)) - 1)) {
      const endY = Number(fy.start.slice(0, 4)) + Number(years[1]);
      return { start: fy.start, end: `${endY}-03-31` };
    }
    return fy;
  }
  if (ds.length === 1) return { start: null, end: ds[0].iso };
  return null;
}
