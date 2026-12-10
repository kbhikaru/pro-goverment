// 通知メールの組み立て

import { QUAL_LABEL, QUAL_ORDER } from './kkj.js';
import { escapeHtml as h, fmtJst, fmtYen } from './util.js';

const REGION_LABEL = {
  'home-city': '北九州市',
  'home-pref': '福岡県',
  near: '九州・山口',
  national: '国・全国',
  other: '',
};
const GRADE_COLOR = { A: '#0b7a3e', B: '#a06a00', C: '#777' };
const QUAL_COLOR = { none: '#0b7a3e', unknown: '#555', concurrent: '#a06a00', required: '#b3261e' };

function badge(text, color) {
  return `<span style="display:inline-block;padding:1px 8px;margin:0 4px 4px 0;border:1px solid ${color};color:${color};border-radius:10px;font-size:12px;">${h(text)}</span>`;
}

export function sortProposals(list) {
  const regionOrder = { 'home-city': 0, 'home-pref': 1, near: 2, national: 3, other: 4 };
  return [...list].sort(
    (a, b) =>
      a.grade.localeCompare(b.grade) ||
      QUAL_ORDER[a.qual] - QUAL_ORDER[b.qual] ||
      regionOrder[a.region] - regionOrder[b.region] ||
      b.score - a.score,
  );
}

/** 同じ補助金の別回（20次締切・第2回 など）は締切が一番近いものだけ残す */
export function dedupeRounds(list) {
  const norm = (t) => String(t).replace(/[（(【\[][^）)】\]]*(次|回|期)[^）)】\]]*[）)】\]]/g, '').replace(/第?[0-9０-９]+(次|回)(締切|公募|募集)?/g, '').replace(/\s+/g, '');
  const best = new Map();
  for (const s of list) {
    const k = norm(s.title);
    const cur = best.get(k);
    if (!cur || Date.parse(s.end) < Date.parse(cur.end)) best.set(k, s);
  }
  return [...best.values()];
}

export function sortSubsidies(list) {
  return dedupeRounds(list).sort((a, b) => a.grade.localeCompare(b.grade) || b.score - a.score || (a.daysLeft ?? 999) - (b.daysLeft ?? 999));
}

function proposalCard(p) {
  const place = [p.pref, p.city].filter(Boolean).join(' ') || '国の機関など';
  const lines = [];
  lines.push(`<div style="margin:0 0 6px;">${badge(p.grade, GRADE_COLOR[p.grade])}${badge(QUAL_LABEL[p.qual], QUAL_COLOR[p.qual])}${badge(p.type, '#3b5bdb')}${REGION_LABEL[p.region] ? badge(REGION_LABEL[p.region], '#555') : ''}</div>`);
  lines.push(`<div style="font-size:15px;font-weight:bold;margin:0 0 4px;"><a href="${h(p.url)}" style="color:#1a4fd6;">${h(p.title)}</a></div>`);
  const orgLine = p.org && p.org.includes(p.city || p.pref || '\u0000') ? h(p.org) : `${h(p.org)}（${h(place)}）`;
  lines.push(`<div style="font-size:13px;color:#333;">${orgLine}／公告 ${h(fmtJst(p.issuedAt))}${p.budget ? `／予算 ${h(fmtYen(p.budget))}` : ''}</div>`);
  if (p.deadline) lines.push(`<div style="font-size:12px;color:#555;margin-top:2px;">期限の記載: ${h(p.deadline)}…</div>`);
  if (p.reasons.length) lines.push(`<div style="font-size:12px;color:#0b7a3e;margin-top:4px;">合う理由: ${h(p.reasons.join('、'))}</div>`);
  if (p.flags.length) lines.push(`<div style="font-size:12px;color:#b3261e;margin-top:2px;">確認事項: ${h(p.flags.join('／'))}</div>`);
  if (p.attachments?.length) {
    lines.push(`<div style="font-size:12px;margin-top:2px;">資料: ${p.attachments.map((a) => `<a href="${h(a.uri)}">${h(a.name || '添付')}</a>`).join(' ・ ')}</div>`);
  }
  return `<div style="border:1px solid #ddd;border-radius:8px;padding:10px 12px;margin:0 0 10px;">${lines.join('')}</div>`;
}

function subsidyCard(s) {
  const lines = [];
  lines.push(`<div style="margin:0 0 6px;">${badge(s.grade, GRADE_COLOR[s.grade])}${REGION_LABEL[s.region] ? badge(REGION_LABEL[s.region], '#555') : ''}${s.daysLeft !== null && s.daysLeft <= 14 ? badge(`締切まで${s.daysLeft}日`, '#b3261e') : ''}</div>`);
  lines.push(`<div style="font-size:15px;font-weight:bold;margin:0 0 4px;"><a href="${h(s.url)}" style="color:#1a4fd6;">${h(s.title)}</a></div>`);
  const money = [s.maxLimit ? `上限 ${fmtYen(s.maxLimit)}` : '', s.rate ? `補助率 ${s.rate}` : ''].filter(Boolean).join('・');
  lines.push(`<div style="font-size:13px;color:#333;">締切 ${h(fmtJst(s.end, true))}${money ? `／${h(money)}` : ''}／対象 ${h(s.area)}${s.employees ? `・${h(s.employees)}` : ''}</div>`);
  if (s.reasons.length) lines.push(`<div style="font-size:12px;color:#0b7a3e;margin-top:4px;">合う理由: ${h(s.reasons.join('、'))}</div>`);
  if (s.flags.length) lines.push(`<div style="font-size:12px;color:#b3261e;margin-top:2px;">確認事項: ${h(s.flags.join('／'))}</div>`);
  return `<div style="border:1px solid #ddd;border-radius:8px;padding:10px 12px;margin:0 0 10px;">${lines.join('')}</div>`;
}

const SHITEI_STATUS = { open: ['募集中', '#0b7a3e'], unknown: ['時期要確認', '#a06a00'] };

function shiteiCard(r, siteUrl) {
  const [label, color] = SHITEI_STATUS[r.status] || ['', '#555'];
  const lines = [];
  const fit = r.fit ? r.fit.split('、').map((x) => badge(x, '#7a5200')).join('') : '';
  lines.push(`<div style="margin:0 0 6px;">${label ? badge(label, color) : ''}${badge(r.category || 'その他', '#555')}${fit}</div>`);
  lines.push(`<div style="font-size:15px;font-weight:bold;margin:0 0 4px;"><a href="${h(r.url)}" style="color:#1a4fd6;">${h(r.title)}</a></div>`);
  const dates = [r.deadline ? `締切 ${fmtJst(`${r.deadline}T00:00:00+09:00`)}` : '締切は原文で確認', r.briefing ? `説明会 ${fmtJst(`${r.briefing}T00:00:00+09:00`)}` : ''].filter(Boolean).join('／');
  lines.push(`<div style="font-size:13px;color:#333;">${h(r.pref_name)} ${h(r.muni_name)}／${h(dates)}</div>`);
  if (r.summary) lines.push(`<div style="font-size:12px;color:#555;margin-top:2px;">${h(r.summary.slice(0, 120))}</div>`);
  if (siteUrl) lines.push(`<div style="font-size:12px;margin-top:4px;"><a href="${h(siteUrl)}/app/r/${r.id}">サイトで詳細を見る</a></div>`);
  return `<div style="border:1px solid #ddd;border-radius:8px;padding:10px 12px;margin:0 0 10px;">${lines.join('')}</div>`;
}

function count(list, g) {
  return list.filter((x) => x.grade === g).length;
}

export function buildDigest({ proposals, subsidies, shitei = [], stats, date, siteUrl = '' }) {
  const P = sortProposals(proposals);
  const S = sortSubsidies(subsidies);
  const noQual = P.filter((p) => p.qual === 'none' || p.qual === 'unknown');
  const needQual = P.filter((p) => !(p.qual === 'none' || p.qual === 'unknown'));

  const subject = `【案件ウォッチ】${date} プロポーザル A${count(P, 'A')}/B${count(P, 'B')}・補助金 A${count(S, 'A')}/B${count(S, 'B')}${shitei.length ? `・指定管理 ${shitei.length}` : ''}`;

  const section = (title, note, body) =>
    `<h2 style="font-size:16px;border-left:4px solid #1a4fd6;padding-left:8px;margin:22px 0 6px;">${h(title)}</h2>` +
    (note ? `<div style="font-size:12px;color:#666;margin:0 0 8px;">${h(note)}</div>` : '') +
    (body || '<div style="font-size:13px;color:#888;">新着はありません</div>');

  const html = `<!DOCTYPE html><html><body style="font-family:-apple-system,'Hiragino Sans','Noto Sans JP',sans-serif;max-width:720px;margin:0 auto;padding:12px;color:#222;">
<div style="font-size:18px;font-weight:bold;">官公需・補助金ウォッチ（${h(date)}）</div>
<div style="font-size:13px;color:#555;margin-top:4px;">A＝すぐ検討／B＝条件次第。C判定は省略しています。判定はキーワードと公告文の記載からの自動推定なので、応募前に必ず原文を確認してください。</div>
${section('① 入札資格なしで出せそうなプロポーザル', '「資格不要」と明記、または資格要件の記載が見つからないもの', noQual.map(proposalCard).join(''))}
${section('② 補助金・助成金（募集中）', 'Jグランツ掲載分。対象地域・業種で応募できないものは除外済み', S.map(subsidyCard).join(''))}
${section('③ 指定管理者の募集（自治体サイト巡回）', '新しく見つけた募集ページ。締切・説明会は本文からの自動読み取りなので原文で確認を', shitei.map((r) => shiteiCard(r, siteUrl)).join(''))}
${section('④ 入札参加資格の登録が必要なプロポーザル', '資格を取れば狙える案件。登録の検討材料に', needQual.map(proposalCard).join(''))}
<div style="font-size:11px;color:#888;margin-top:24px;border-top:1px solid #eee;padding-top:8px;">
今回の取得: 公告 ${stats.kkjFetched}件（新着 ${stats.kkjNew}件）・補助金 ${stats.jgListed}件（新規判定 ${stats.jgScored}件、判定待ち ${stats.jgQueue}件）<br>
出典: 官公需情報ポータルサイト（中小企業庁）検索API／Jグランツ（デジタル庁）公開API／各自治体ウェブサイト${siteUrl ? `<br>一覧サイト: <a href="${h(siteUrl)}/app">${h(siteUrl)}/app</a>` : ''}<br>
gov-watch（Cloudflare Workers）から自動送信
</div></body></html>`;

  const text = [
    subject,
    '',
    '■ 入札資格なしで出せそうなプロポーザル',
    ...noQual.map((p) => `[${p.grade}] ${p.title}（${p.org}）${p.url}`),
    '',
    '■ 補助金・助成金',
    ...S.map((s) => `[${s.grade}] ${s.title}（締切 ${fmtJst(s.end)}）${s.url}`),
    '',
    '■ 指定管理者の募集',
    ...shitei.map((r) => `${r.pref_name}${r.muni_name} ${r.title}（締切 ${r.deadline || '要確認'}）${r.url}`),
    '',
    '■ 入札参加資格が必要なプロポーザル',
    ...needQual.map((p) => `[${p.grade}] ${p.title}（${p.org}）${p.url}`),
  ].join('\n');

  return { subject, html, text, total: P.length + S.length + shitei.length };
}
