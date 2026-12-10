// 自治体サイトのHTMLを読むための軽い道具（DOMパーサを使わず正規表現で済ませる）

import { decodeEntities } from '../util.js';

export const UA = 'Mozilla/5.0 (compatible; gov-watch/1.0; internal research crawler for public tender notices)';

/** 文字コードを判定してデコード（Shift_JIS / EUC-JP の古いサイト対策） */
export function decodeBody(buf, contentType = '') {
  const bytes = new Uint8Array(buf);
  let cs = (contentType.match(/charset=["']?([\w-]+)/i) || [])[1];
  if (!cs) {
    const head = new TextDecoder('latin1').decode(bytes.subarray(0, 2048));
    cs = (head.match(/<meta[^>]+charset=["']?([\w-]+)/i) || [])[1];
  }
  cs = (cs || 'utf-8').toLowerCase();
  if (/^(x-)?sjis$|shift[-_]?jis|windows-31j|cp932|ms932/.test(cs)) cs = 'shift_jis';
  if (/euc[-_]?jp/.test(cs)) cs = 'euc-jp';
  try {
    return new TextDecoder(cs).decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

/** HTMLの本文部分からタグを抜いたテキスト */
export function htmlToText(html) {
  return decodeEntities(
    String(html)
      .replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<(br|\/p|\/div|\/li|\/tr|\/h\d|\/dt|\/dd|\/th|\/td)\b[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/[ \t 　]+/g, ' ')
    .replace(/\n\s*/g, '\n')
    .trim();
}

export function pageTitle(html) {
  const h1 = (String(html).match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i) || [])[1];
  const t = (String(html).match(/<title\b[^>]*>([\s\S]*?)<\/title>/i) || [])[1];
  const clean = (s) => htmlToText(s || '').replace(/\s+/g, ' ').trim();
  const h1t = clean(h1);
  if (h1t && h1t.length >= 4 && !/^(ホーム|トップ|本文)/.test(h1t)) return h1t;
  // 「ページ名｜北九州市」「ページ名 - ○○町ホームページ」の後ろを落とす
  return clean(t).split(/\s*[|｜]\s*|\s+[-－–]\s+/)[0];
}

/** リンク一覧 {url, text}（ナビゲーションも含む。重複URLは最初のものだけ） */
export function extractLinks(html, baseUrl) {
  const out = [];
  const seen = new Set();
  const re = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  for (const m of String(html).matchAll(re)) {
    const href = (m[1].match(/href\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i) || [])
      .slice(2)
      .find((x) => x !== undefined);
    if (!href || /^(#|javascript:|mailto:|tel:)/i.test(href.trim())) continue;
    let url;
    try {
      url = new URL(decodeEntities(href.trim()), baseUrl);
    } catch {
      continue;
    }
    if (!/^https?:$/.test(url.protocol)) continue;
    url.hash = '';
    const key = url.toString();
    let text = htmlToText(m[2]).replace(/\s+/g, ' ').trim();
    if (!text) text = ((m[2].match(/alt\s*=\s*"([^"]*)"/i) || [])[1] || '').trim();
    if (!text) text = ((m[1].match(/title\s*=\s*"([^"]*)"/i) || [])[1] || '').trim();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ url: key, text });
  }
  return out;
}

/** <table> を行×セルの二次元配列にする（rowspan は直前行の値で埋める） */
export function extractTables(html) {
  const tables = [];
  for (const tm of String(html).matchAll(/<table\b[\s\S]*?<\/table>/gi)) {
    const rows = [];
    const carry = []; // rowspan の持ち越し [{col, text, left}]
    for (const rm of tm[0].matchAll(/<tr\b[\s\S]*?<\/tr>/gi)) {
      const cells = [];
      let col = 0;
      const pending = carry.filter((c) => c.left > 0).sort((a, b) => a.col - b.col);
      const fill = () => {
        for (const c of pending) {
          if (c.col === col && c.left > 0) {
            cells.push(c.text);
            c.left--;
            col++;
          }
        }
      };
      for (const cm of rm[0].matchAll(/<(td|th)\b([^>]*)>([\s\S]*?)<\/\1>/gi)) {
        fill();
        const text = htmlToText(cm[3]).replace(/\s+/g, ' ').trim();
        const rs = Number((cm[2].match(/rowspan\s*=\s*"?(\d+)/i) || [])[1] || 1);
        const cs = Number((cm[2].match(/colspan\s*=\s*"?(\d+)/i) || [])[1] || 1);
        for (let i = 0; i < Math.min(cs, 10); i++) {
          if (rs > 1) carry.push({ col, text, left: rs - 1 });
          cells.push(text);
          col++;
        }
      }
      fill();
      if (cells.length) rows.push(cells);
      for (let i = carry.length - 1; i >= 0; i--) if (carry[i].left <= 0) carry.splice(i, 1);
    }
    if (rows.length) tables.push(rows);
  }
  return tables;
}

/** 同じサイトとみなすホスト（www. の有無は同一視） */
export function sameSite(a, b) {
  const h = (u) => new URL(u).hostname.replace(/^www\./, '');
  try {
    return h(a) === h(b);
  } catch {
    return false;
  }
}

/** robots.txt の User-agent: * の Disallow を取り出す */
export function parseRobots(txt) {
  const dis = [];
  let applies = false;
  for (const raw of String(txt).split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    const m = line.match(/^([\w-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const k = m[1].toLowerCase();
    if (k === 'user-agent') applies = m[2].trim() === '*' || /gov-watch/i.test(m[2]);
    else if (k === 'disallow' && applies && m[2].trim()) dis.push(m[2].trim());
  }
  return dis.slice(0, 100);
}

export function robotsAllows(disallow, url) {
  if (!disallow?.length) return true;
  const p = new URL(url).pathname;
  return !disallow.some((d) => (d.endsWith('$') ? p === d.slice(0, -1) : p.startsWith(d.replace(/\*.*$/, ''))));
}
