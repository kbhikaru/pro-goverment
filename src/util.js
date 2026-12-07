// 共通の小さな道具

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** JSTの YYYY-MM-DD（daysOffset 日ずらす） */
export function jstDate(daysOffset = 0, base = Date.now()) {
  return new Date(base + JST_OFFSET_MS + daysOffset * 86400000).toISOString().slice(0, 10);
}

/** ISO日時 → JSTの「M/D(曜) HH:MM」 */
export function fmtJst(iso, withTime = false) {
  if (!iso) return '';
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return String(iso);
  const d = new Date(t + JST_OFFSET_MS);
  const wd = '日月火水木金土'[d.getUTCDay()];
  const s = `${d.getUTCFullYear()}/${d.getUTCMonth() + 1}/${d.getUTCDate()}(${wd})`;
  if (!withTime) return s;
  return `${s} ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}

/** 全角英数字・記号を半角に */
export function toHalfWidth(s) {
  return String(s ?? '')
    .replace(/[０-９Ａ-Ｚａ-ｚ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[，]/g, ',')
    .replace(/　/g, ' ');
}

export function decodeEntities(s) {
  return String(s ?? '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

export function stripHtml(s) {
  return decodeEntities(String(s ?? '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n').replace(/<[^>]+>/g, ''));
}

export function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** ルール表 [regex, points, label] を当てて {score, labels} を返す */
export function applyRules(text, rules) {
  let score = 0;
  const labels = [];
  for (const [re, pts, label] of rules) {
    if (re.test(text) && !labels.includes(label)) {
      score += pts;
      labels.push(label);
    }
  }
  return { score, labels };
}

/**
 * 件名は満点、本文だけに出てくる語は 1/3 点（合計 bodyCap 点まで）で数える。
 * 本文には案件と関係ない語（広報・研修など）が紛れやすいため。
 */
export function applyRulesWeighted(title, body, rules, bodyCap = 15) {
  const t = applyRules(title, rules);
  let bodyScore = 0;
  const bodyLabels = [];
  for (const [re, pts, label] of rules) {
    if (t.labels.includes(label) || bodyLabels.includes(label)) continue;
    if (re.test(body)) {
      bodyLabels.push(label);
      bodyScore += Math.round(pts / 3);
    }
  }
  if (bodyScore > 0) bodyScore = Math.min(bodyScore, bodyCap);
  else bodyScore = Math.max(bodyScore, -bodyCap);
  return { titleScore: t.score, bodyScore, score: t.score + bodyScore, titleLabels: t.labels, bodyLabels };
}

/** 公告文から予算上限らしき金額（円）を探す */
export function extractBudgetYen(text) {
  const t = toHalfWidth(text);
  const re = /(提案上限額|上限額|限度額|予算額|予算規模|見積限度額|委託料の上限|委託上限額|契約上限額|予定価格|事業費)[^0-9。]{0,30}?([0-9][0-9,]{2,})\s*(千円|万円|円)/;
  const m = t.match(re);
  if (!m) return null;
  let n = Number(m[2].replace(/,/g, ''));
  if (m[3] === '千円') n *= 1000;
  if (m[3] === '万円') n *= 10000;
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function fmtYen(n) {
  if (!n) return '';
  if (n >= 100000000) return `${(n / 100000000).toFixed(n % 100000000 ? 1 : 0)}億円`;
  if (n >= 10000) return `${Math.round(n / 10000).toLocaleString('ja-JP')}万円`;
  return `${n.toLocaleString('ja-JP')}円`;
}

/** 公告文から締切に関する一文を抜き出す（日付の解釈まではしない） */
export function extractDeadlineSnippet(text) {
  const t = toHalfWidth(text).replace(/\s+/g, ' ');
  const re = /(参加(申込|申請|表明)書?|提案書|企画提案書|応募書類|申込書)[^。]{0,25}?(提出)?(期限|締切|締め切り|期日|受付期間|提出期間)[^。]{0,60}/;
  const m = t.match(re);
  return m ? m[0].slice(0, 110) : '';
}
