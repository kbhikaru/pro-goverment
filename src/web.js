// 社内用の閲覧サイト（指定管理の募集速報・施設DB・巡回状況）

import { escapeHtml as h, fmtJst, jstDate } from './util.js';
import { CATEGORIES, estimateNextRecruit } from './shitei/extract.js';
import { PREFS } from './shitei/munis.js';
import { ensureSchema } from './shitei/db.js';
import { aiPageBody, AI_CSS } from './ai.js';

const COOKIE = 'gw_session';
const CAT_NAMES = [...CATEGORIES.map((c) => c[0]), 'その他'];
const PAGE_SIZE = 100;

// ---------------- 認証 ----------------

async function sessionValue(env) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.RUN_TOKEN), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`ui:${env.UI_PASSWORD}`));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function isLoggedIn(request, env) {
  if (!env.UI_PASSWORD || !env.RUN_TOKEN) return false;
  const c = request.headers.get('cookie') || '';
  const v = (c.match(new RegExp(`${COOKIE}=([0-9a-f]+)`)) || [])[1];
  return !!v && v === (await sessionValue(env));
}

function timingSafeEqual(a, b) {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let d = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) d |= (x[i] || 0) ^ (y[i] || 0);
  return d === 0;
}

// ---------------- レイアウト ----------------

const CSS = `
*{box-sizing:border-box}body{margin:0;font-family:-apple-system,BlinkMacSystemFont,"Hiragino Sans","Noto Sans JP",sans-serif;color:#1f2328;background:#f6f7f9;font-size:14px;line-height:1.6}
a{color:#1a4fd6;text-decoration:none}a:hover{text-decoration:underline}
header{background:#13294b;color:#fff}header .in{max-width:1180px;margin:0 auto;padding:10px 16px;display:flex;gap:18px;align-items:center;flex-wrap:wrap}
header b{font-size:15px;letter-spacing:.04em}header nav a{color:#cfd8e8;padding:4px 2px;border-bottom:2px solid transparent}header nav a.on{color:#fff;border-color:#f0b429}
header nav{display:flex;gap:16px;flex-wrap:wrap}header .sp{flex:1}header .out{color:#9fb0cc;font-size:12px}
main{max-width:1180px;margin:0 auto;padding:16px}
h1{font-size:19px;margin:4px 0 4px}.lead{color:#59636e;font-size:13px;margin:0 0 14px}
form.f{display:flex;gap:8px;flex-wrap:wrap;align-items:center;background:#fff;border:1px solid #e1e4e8;border-radius:10px;padding:10px 12px;margin-bottom:12px}
form.f select,form.f input{font:inherit;padding:5px 8px;border:1px solid #d0d7de;border-radius:6px;background:#fff}
form.f button{font:inherit;padding:5px 14px;border:0;border-radius:6px;background:#1a4fd6;color:#fff;cursor:pointer}
.cnt{color:#59636e;font-size:12px;margin:0 0 8px}
table.t{width:100%;border-collapse:collapse;background:#fff;border:1px solid #e1e4e8;border-radius:10px;overflow:hidden}
.t th{background:#f0f2f5;text-align:left;font-weight:600;font-size:12px;color:#444;padding:8px 10px;white-space:nowrap}
.t td{border-top:1px solid #eef0f2;padding:8px 10px;vertical-align:top}.t tr:hover td{background:#fafbfc}
.b{display:inline-block;padding:0 7px;border-radius:9px;font-size:11px;border:1px solid #c9d1d9;color:#444;margin:0 3px 2px 0;white-space:nowrap}
.b.open{border-color:#0b7a3e;color:#0b7a3e}.b.closed{border-color:#999;color:#888}.b.unknown{border-color:#a06a00;color:#a06a00}
.b.fit{background:#fff4d6;border-color:#f0b429;color:#7a5200}.b.soon{border-color:#b3261e;color:#b3261e}
.muted{color:#6e7781;font-size:12px}.nw{white-space:nowrap}
.card{background:#fff;border:1px solid #e1e4e8;border-radius:10px;padding:14px 16px;margin-bottom:12px}
dl.kv{display:grid;grid-template-columns:120px 1fr;gap:6px 12px;margin:0}dl.kv dt{color:#59636e}dl.kv dd{margin:0}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:10px;margin-bottom:14px}
.stat{background:#fff;border:1px solid #e1e4e8;border-radius:10px;padding:10px 12px}.stat .n{font-size:22px;font-weight:700}.stat .l{color:#59636e;font-size:12px}
.pager{margin:12px 0;display:flex;gap:12px}
${AI_CSS}
@media(max-width:720px){.hide-sm{display:none}dl.kv{grid-template-columns:90px 1fr}}
`;

function layout(title, active, body) {
  const nav = [
    ['/app', '募集速報', 'rec'],
    ['/app/facilities', '施設DB', 'fac'],
    ['/app/ai', 'AI活用', 'ai'],
    ['/app/status', '巡回状況', 'st'],
    ['/app/latest', '最新の通知メール', 'mail'],
  ]
    .map(([href, label, key]) => `<a href="${href}" class="${key === active ? 'on' : ''}">${label}</a>`)
    .join('');
  return new Response(
    `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${h(title)}｜案件ウォッチ</title><style>${CSS}</style></head><body>
<header><div class="in"><b>案件ウォッチ</b><nav>${nav}</nav><span class="sp"></span><a class="out" href="/logout">ログアウト</a></div></header>
<main>${body}</main></body></html>`,
    { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } },
  );
}

function options(list, selected, allLabel) {
  return `<option value="">${allLabel}</option>${list.map(([v, l]) => `<option value="${h(v)}"${v === selected ? ' selected' : ''}>${h(l)}</option>`).join('')}`;
}

const PREF_OPTIONS = [
  ['kyushu', '九州・沖縄・山口'],
  ...PREFS.slice(1).map((p, i) => [String(i + 1).padStart(2, '0'), p]),
];
const KYUSHU = ['35', '40', '41', '42', '43', '44', '45', '46', '47'];

function prefWhere(pref, col, binds) {
  if (pref === 'kyushu') return `${col} IN (${KYUSHU.map((c) => `'${c}'`).join(',')})`;
  if (/^\d{2}$/.test(pref)) {
    binds.push(pref);
    return `${col} = ?${binds.length}`;
  }
  return null;
}

function d(iso) {
  return iso ? fmtJst(`${iso}T00:00:00+09:00`) : '';
}

function daysLeft(iso) {
  if (!iso) return null;
  return Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${jstDate()}T00:00:00Z`)) / 86400000);
}

const STATUS_LABEL = { open: '募集中', closed: '終了', unknown: '時期要確認' };

function pager(url, offset, n) {
  const p = [];
  const mk = (o) => {
    const u = new URL(url);
    u.searchParams.set('offset', String(o));
    return u.pathname + u.search;
  };
  if (offset > 0) p.push(`<a href="${h(mk(Math.max(0, offset - PAGE_SIZE)))}">← 前へ</a>`);
  if (n > PAGE_SIZE) p.push(`<a href="${h(mk(offset + PAGE_SIZE))}">次へ →</a>`);
  return p.length ? `<div class="pager">${p.join('')}</div>` : '';
}

// ---------------- 募集速報 ----------------

async function recruitList(url, env) {
  const q = url.searchParams;
  const pref = q.get('pref') ?? 'kyushu';
  const cat = q.get('cat') || '';
  const status = q.get('status') ?? 'active';
  const kw = (q.get('q') || '').trim();
  const sort = q.get('sort') || 'new';
  const offset = Math.max(0, Number(q.get('offset') || 0));
  const binds = [];
  const where = [];
  const pw = prefWhere(pref, 'm.pref_code', binds);
  if (pw) where.push(pw);
  if (cat) {
    binds.push(cat);
    where.push(`r.category = ?${binds.length}`);
  }
  if (status === 'active') where.push(`r.status != 'closed'`);
  else if (status === 'open') where.push(`r.status = 'open'`);
  if (kw) {
    binds.push(`%${kw}%`);
    where.push(`(r.title LIKE ?${binds.length} OR r.facility LIKE ?${binds.length} OR m.name LIKE ?${binds.length} OR r.summary LIKE ?${binds.length})`);
  }
  const order =
    sort === 'deadline' ? `CASE WHEN r.deadline IS NULL THEN 1 ELSE 0 END, r.deadline` : sort === 'region' ? `m.priority, r.found_at DESC` : `r.found_at DESC`;
  const rows = (
    await env.DB.prepare(
      `SELECT r.*, m.name AS muni_name, m.pref_name FROM recruitments r JOIN municipalities m ON m.code = r.muni_code
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY ${order} LIMIT ${PAGE_SIZE + 1} OFFSET ${offset}`,
    )
      .bind(...binds)
      .all()
  ).results;

  const form = `<form class="f" method="get">
<select name="pref">${options(PREF_OPTIONS, pref, '全国')}</select>
<select name="cat">${options(CAT_NAMES.map((c) => [c, c]), cat, 'すべての施設カテゴリ')}</select>
<select name="status">${options([['active', '募集中＋時期要確認'], ['open', '募集中のみ']], status, 'すべて（終了含む）')}</select>
<select name="sort">${[['new', '新着順'], ['deadline', '締切が近い順'], ['region', '地域優先（北九州→福岡→九州）']].map(([v, l]) => `<option value="${v}"${v === sort ? ' selected' : ''}>${l}</option>`).join('')}</select>
<input name="q" value="${h(kw)}" placeholder="施設名・自治体名・キーワード" size="22"><button>絞り込む</button></form>`;

  const tr = rows
    .slice(0, PAGE_SIZE)
    .map((r) => {
      const left = daysLeft(r.deadline);
      const fit = r.fit ? r.fit.split('、').map((x) => `<span class="b fit">${h(x)}</span>`).join('') : '';
      return `<tr>
<td class="nw">${h(fmtJst(r.found_at))}</td>
<td><span class="b ${h(r.status)}">${STATUS_LABEL[r.status] || ''}</span><a href="/app/r/${r.id}"><b>${h(r.title)}</b></a><br>${fit}<span class="muted">${h((r.summary || "").slice(0, 90))}</span></td>
<td class="nw">${h(r.pref_name)}<br>${h(r.muni_name)}</td>
<td class="nw hide-sm">${h(r.category || '')}</td>
<td class="nw">${r.deadline ? `${h(d(r.deadline))}${left !== null && left >= 0 && left <= 14 ? `<br><span class="b soon">あと${left}日</span>` : ''}` : '<span class="muted">記載なし</span>'}</td>
<td class="nw hide-sm">${h(d(r.briefing))}</td></tr>`;
    })
    .join('');
  return layout(
    '指定管理 募集速報',
    'rec',
    `<h1>指定管理 募集速報</h1><p class="lead">自治体サイトの「指定管理者の募集」ページを毎日巡回して集めています。締切・説明会日はページの文章から自動で読み取った目安なので、応募前に必ず原文と募集要項を確認してください。<span class="b fit">カフェ</span>などの黄色いラベルは自社と相性が良さそうな語です。</p>
${form}<p class="cnt">${rows.length > PAGE_SIZE ? `${PAGE_SIZE}件以上` : `${rows.length}件`}</p>
<table class="t"><tr><th>検知日</th><th>募集</th><th>自治体</th><th class="hide-sm">カテゴリ</th><th>締切</th><th class="hide-sm">説明会</th></tr>${tr || '<tr><td colspan="6" class="muted">該当する募集はまだありません（巡回が進むと増えます）</td></tr>'}</table>
${pager(url, offset, rows.length)}`,
  );
}

async function recruitDetail(id, env) {
  const r = await env.DB.prepare(
    `SELECT r.*, m.name AS muni_name, m.pref_name, m.url AS muni_url FROM recruitments r JOIN municipalities m ON m.code = r.muni_code WHERE r.id = ?1`,
  )
    .bind(id)
    .first();
  if (!r) return new Response('not found', { status: 404 });
  const att = JSON.parse(r.attachments || '[]');
  const related = r.facility
    ? (
        await env.DB.prepare(`SELECT * FROM facilities WHERE muni_code = ?1 AND (name LIKE ?2 OR ?3 LIKE '%' || name || '%') LIMIT 5`)
          .bind(r.muni_code, `%${r.facility}%`, r.facility)
          .all()
      ).results
    : [];
  return layout(
    r.title,
    'rec',
    `<p class="muted"><a href="/app">← 募集速報</a></p><h1>${h(r.title)}</h1>
<div class="card"><dl class="kv">
<dt>状態</dt><dd><span class="b ${h(r.status)}">${STATUS_LABEL[r.status] || ''}</span>${r.fit ? r.fit.split('、').map((x) => `<span class="b fit">${h(x)}</span>`).join('') : ''}</dd>
<dt>自治体</dt><dd>${h(r.pref_name)} ${h(r.muni_name)}</dd>
<dt>施設</dt><dd>${h(r.facility || '（ページ名から読み取れず）')}<span class="muted">　${h(r.category || '')}</span></dd>
<dt>締切（目安）</dt><dd>${h(d(r.deadline)) || '<span class="muted">読み取れず</span>'}</dd>
<dt>説明会（目安）</dt><dd>${h(d(r.briefing)) || '<span class="muted">読み取れず</span>'}</dd>
<dt>指定期間</dt><dd>${r.period_end ? `${h(d(r.period_start))} ～ ${h(d(r.period_end))}` : '<span class="muted">読み取れず</span>'}</dd>
<dt>ページ更新日</dt><dd>${h(d(r.updated))}</dd>
<dt>検知日</dt><dd>${h(fmtJst(r.found_at, true))}</dd>
<dt>原文</dt><dd><a href="${h(r.url)}" target="_blank" rel="noopener">${h(r.url)}</a></dd>
</dl></div>
${r.summary ? `<div class="card"><b>ページの要点（抜粋）</b><p>${h(r.summary)}</p></div>` : ''}
${att.length ? `<div class="card"><b>添付資料</b><ul>${att.map((a) => `<li><a href="${h(a.url)}" target="_blank" rel="noopener">${h(a.name || a.url)}</a></li>`).join('')}</ul></div>` : ''}
<div class="card"><b>提案書づくりにAIを使う</b><div class="muted">この募集の施設名・自治体・期間を差し込んだプロンプト集を開きます。</div><a href="/app/ai?r=${r.id}">この募集用のAIプロンプトを見る →</a></div>
${related.length ? `<div class="card"><b>施設DBの登録内容</b><ul>${related.map((f) => `<li><a href="/app/f/${f.id}">${h(f.name)}</a>　現在の指定管理者: ${h(f.manager || '不明')}　指定期間: ${h(d(f.period_start))}～${h(d(f.period_end))}</li>`).join('')}</ul></div>` : ''}`,
  );
}

// ---------------- 施設DB ----------------

async function facilityList(url, env) {
  const q = url.searchParams;
  const pref = q.get('pref') ?? 'kyushu';
  const cat = q.get('cat') || '';
  const kw = (q.get('q') || '').trim();
  const sort = q.get('sort') || 'end';
  const soon = q.get('soon') || '';
  const offset = Math.max(0, Number(q.get('offset') || 0));
  const binds = [];
  const where = [];
  const pw = prefWhere(pref, 'm.pref_code', binds);
  if (pw) where.push(pw);
  if (cat) {
    binds.push(cat);
    where.push(`f.category = ?${binds.length}`);
  }
  if (kw) {
    binds.push(`%${kw}%`);
    where.push(`(f.name LIKE ?${binds.length} OR f.manager LIKE ?${binds.length} OR m.name LIKE ?${binds.length})`);
  }
  const today = jstDate();
  if (soon) {
    // 次の募集が近い（指定期間の終了が今日から soon か月以内）
    const months = Number(soon) || 18;
    binds.push(today, new Date(Date.parse(`${today}T00:00:00Z`) + months * 30.5 * 86400000).toISOString().slice(0, 10));
    where.push(`f.period_end >= ?${binds.length - 1} AND f.period_end <= ?${binds.length}`);
  }
  const order =
    sort === 'name' ? 'm.priority, m.code, f.name' : sort === 'region' ? 'm.priority, f.period_end' : `CASE WHEN f.period_end IS NULL OR f.period_end < '${today}' THEN 1 ELSE 0 END, f.period_end`;
  const rows = (
    await env.DB.prepare(
      `SELECT f.*, m.name AS muni_name, m.pref_name FROM facilities f JOIN municipalities m ON m.code = f.muni_code
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY ${order} LIMIT ${PAGE_SIZE + 1} OFFSET ${offset}`,
    )
      .bind(...binds)
      .all()
  ).results;
  const total = await env.DB.prepare('SELECT COUNT(*) AS n FROM facilities').first();
  const form = `<form class="f" method="get">
<select name="pref">${options(PREF_OPTIONS, pref, '全国')}</select>
<select name="cat">${options(CAT_NAMES.map((c) => [c, c]), cat, 'すべてのカテゴリ')}</select>
<select name="soon">${options([['12', '1年以内に期間満了'], ['18', '1年半以内に期間満了'], ['30', '2年半以内に期間満了']], soon, '期間満了: 指定なし')}</select>
<select name="sort">${[['end', '期間満了が近い順'], ['region', '地域優先'], ['name', '自治体・施設名順']].map(([v, l]) => `<option value="${v}"${v === sort ? ' selected' : ''}>${l}</option>`).join('')}</select>
<input name="q" value="${h(kw)}" placeholder="施設名・事業者名・自治体名" size="22"><button>絞り込む</button></form>`;
  const tr = rows
    .slice(0, PAGE_SIZE)
    .map((f) => {
      const est = estimateNextRecruit(f.period_end);
      const nowYm = today.slice(0, 7);
      const estLabel = est ? (est.to < nowYm ? (f.period_end >= today ? '<span class="b soon">募集中か直前の可能性</span>' : '<span class="muted">期間満了（更新情報なし）</span>') : `${est.from.replace('-', '年')}月～${est.to.replace('-', '年')}月頃`) : '<span class="muted">—</span>';
      return `<tr><td><a href="/app/f/${f.id}"><b>${h(f.name)}</b></a></td>
<td class="nw">${h(f.pref_name)}<br>${h(f.muni_name)}</td><td class="nw hide-sm">${h(f.category || '')}</td>
<td>${h(f.manager || '')}</td>
<td class="nw">${f.period_end ? `${h(d(f.period_start))}<br>～ ${h(d(f.period_end))}` : `<span class="muted">${h(f.period_text || '不明')}</span>`}</td>
<td class="nw">${estLabel}</td></tr>`;
    })
    .join('');
  return layout(
    '指定管理施設DB',
    'fac',
    `<h1>指定管理施設DB</h1><p class="lead">自治体サイトの「指定管理者制度導入施設一覧」などの表から、施設・現在の指定管理者・指定期間を集めています（全${total.n.toLocaleString('ja-JP')}件）。次回募集の予想は「指定期間の終了の約10～6か月前」という一般的な傾向からの目安です。PDF・Excelでしか公開していない自治体は、まだ取り込めていません。</p>
${form}<p class="cnt">${rows.length > PAGE_SIZE ? `${PAGE_SIZE}件以上` : `${rows.length}件`}</p>
<table class="t"><tr><th>施設</th><th>自治体</th><th class="hide-sm">カテゴリ</th><th>現在の指定管理者</th><th>指定期間</th><th>次回募集の予想</th></tr>${tr || '<tr><td colspan="6" class="muted">該当なし（巡回が進むと増えます）</td></tr>'}</table>
${pager(url, offset, rows.length)}`,
  );
}

async function facilityDetail(id, env) {
  const f = await env.DB.prepare(
    `SELECT f.*, m.name AS muni_name, m.pref_name FROM facilities f JOIN municipalities m ON m.code = f.muni_code WHERE f.id = ?1`,
  )
    .bind(id)
    .first();
  if (!f) return new Response('not found', { status: 404 });
  const est = estimateNextRecruit(f.period_end);
  const recs = (
    await env.DB.prepare(`SELECT * FROM recruitments WHERE muni_code = ?1 AND (title LIKE ?2 OR facility LIKE ?2) ORDER BY found_at DESC LIMIT 10`)
      .bind(f.muni_code, `%${f.name}%`)
      .all()
  ).results;
  const same = (await env.DB.prepare(`SELECT id, name, manager, period_end FROM facilities WHERE muni_code = ?1 AND id != ?2 ORDER BY period_end LIMIT 30`).bind(f.muni_code, f.id).all()).results;
  return layout(
    f.name,
    'fac',
    `<p class="muted"><a href="/app/facilities">← 施設DB</a></p><h1>${h(f.name)}</h1>
<div class="card"><dl class="kv">
<dt>自治体</dt><dd>${h(f.pref_name)} ${h(f.muni_name)}</dd>
<dt>カテゴリ</dt><dd>${h(f.category || '')}</dd>
<dt>指定管理者</dt><dd>${h(f.manager || '不明')}</dd>
<dt>指定期間</dt><dd>${f.period_end ? `${h(d(f.period_start))} ～ ${h(d(f.period_end))}` : h(f.period_text || '不明')}</dd>
<dt>次回募集の予想</dt><dd>${est ? `${h(est.from.replace('-', '年'))}月～${h(est.to.replace('-', '年'))}月頃（目安）` : '—'}</dd>
<dt>出典</dt><dd><a href="${h(f.source_url)}" target="_blank" rel="noopener">${h(f.source_url)}</a>　<span class="muted">取得 ${h(fmtJst(f.updated_at))}</span></dd>
</dl></div>
${recs.length ? `<div class="card"><b>この施設の募集ページ</b><ul>${recs.map((r) => `<li><a href="/app/r/${r.id}">${h(r.title)}</a> <span class="muted">${STATUS_LABEL[r.status] || ''} ${h(d(r.deadline))}</span></li>`).join('')}</ul></div>` : ''}
${same.length ? `<div class="card"><b>${h(f.muni_name)}のほかの指定管理施設</b><ul>${same.map((s) => `<li><a href="/app/f/${s.id}">${h(s.name)}</a> <span class="muted">${h(s.manager || '')}　～${h(d(s.period_end))}</span></li>`).join('')}</ul></div>` : ''}`,
  );
}

// ---------------- 巡回状況 ----------------

async function statusPage(env) {
  const prefs = (
    await env.DB.prepare(
      `SELECT m.pref_code, m.pref_name, COUNT(*) AS munis,
        SUM(m.status = 'ok') AS ok, SUM(m.status = 'new') AS waiting, SUM(m.status = 'nohub') AS nohub, SUM(m.status = 'error') AS err,
        (SELECT COUNT(*) FROM facilities f JOIN municipalities x ON x.code = f.muni_code WHERE x.pref_code = m.pref_code) AS fac,
        (SELECT COUNT(*) FROM recruitments r JOIN municipalities x ON x.code = r.muni_code WHERE x.pref_code = m.pref_code) AS rec
       FROM municipalities m GROUP BY m.pref_code ORDER BY MIN(m.priority), m.pref_code`,
    ).all()
  ).results;
  const sum = (k) => prefs.reduce((a, p) => a + (p[k] || 0), 0);
  const recent = (
    await env.DB.prepare(`SELECT name, pref_name, status, hubs, error, checked_at FROM municipalities WHERE checked_at IS NOT NULL ORDER BY checked_at DESC LIMIT 15`).all()
  ).results;
  const SL = { ok: '指定管理ページあり', nohub: '見つからず（30日後に再挑戦）', error: '接続できず（7日後に再挑戦）', new: '未探索' };
  return layout(
    '巡回状況',
    'st',
    `<h1>巡回状況</h1><p class="lead">10分ごとに数自治体ずつ、九州・山口（北九州市・福岡県が先頭）から順に全国の自治体サイトを探索しています。指定管理のページが見つかった自治体は、毎日（九州・山口以外は3日ごと）更新を確認します。</p>
<div class="grid">
<div class="stat"><div class="n">${sum('munis').toLocaleString('ja-JP')}</div><div class="l">自治体（都道府県・市区町村）</div></div>
<div class="stat"><div class="n">${(sum('munis') - sum('waiting')).toLocaleString('ja-JP')}</div><div class="l">探索済み</div></div>
<div class="stat"><div class="n">${sum('ok').toLocaleString('ja-JP')}</div><div class="l">指定管理ページを発見</div></div>
<div class="stat"><div class="n">${sum('fac').toLocaleString('ja-JP')}</div><div class="l">施設DBの件数</div></div>
<div class="stat"><div class="n">${sum('rec').toLocaleString('ja-JP')}</div><div class="l">募集ページの件数</div></div>
</div>
<table class="t"><tr><th>都道府県</th><th>自治体</th><th>探索済み</th><th>ページあり</th><th class="hide-sm">見つからず</th><th class="hide-sm">接続エラー</th><th>施設</th><th>募集</th></tr>
${prefs.map((p) => `<tr><td>${h(p.pref_name)}</td><td>${p.munis}</td><td>${p.munis - p.waiting}</td><td>${p.ok}</td><td class="hide-sm">${p.nohub}</td><td class="hide-sm">${p.err}</td><td>${p.fac}</td><td>${p.rec}</td></tr>`).join('') || '<tr><td colspan="8" class="muted">まだ自治体の一覧を読み込んでいません（最初の巡回で自動で読み込みます）</td></tr>'}
</table>
<h1 style="margin-top:20px;font-size:16px;">最近探索した自治体</h1>
<table class="t"><tr><th>日時</th><th>自治体</th><th>結果</th></tr>${recent.map((m) => `<tr><td class="nw">${h(fmtJst(m.checked_at, true))}</td><td>${h(m.pref_name)} ${h(m.name)}</td><td>${h(SL[m.status] || m.status)}${m.hubs ? `（${m.hubs}ページ）` : ''}${m.error ? ` <span class="muted">${h(m.error)}</span>` : ''}</td></tr>`).join('')}</table>`,
  );
}

// ---------------- 入口 ----------------

function loginPage(msg = '') {
  return new Response(
    `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>ログイン｜案件ウォッチ</title><style>${CSS}
.box{max-width:340px;margin:12vh auto;background:#fff;border:1px solid #e1e4e8;border-radius:12px;padding:24px}.box input{width:100%;font:inherit;padding:8px 10px;border:1px solid #d0d7de;border-radius:6px;margin:10px 0}.box button{width:100%;font:inherit;padding:8px;border:0;border-radius:6px;background:#13294b;color:#fff}</style></head>
<body><form class="box" method="post" action="/login"><b style="font-size:16px;">案件ウォッチ</b><div class="muted">社内用。パスワードを入力してください。</div>
<input type="password" name="password" autofocus autocomplete="current-password">${msg ? `<div style="color:#b3261e;font-size:12px;margin-bottom:8px;">${h(msg)}</div>` : ''}<button>ログイン</button></form></body></html>`,
    { status: msg ? 401 : 200, headers: { 'content-type': 'text/html; charset=utf-8' } },
  );
}

/** サイトへのリクエストならレスポンスを返す。担当外なら null */
export async function handleWeb(request, env) {
  const url = new URL(request.url);
  const p = url.pathname;
  if (p === '/login' && request.method === 'POST') {
    const form = await request.formData();
    const pw = String(form.get('password') || '');
    if (!env.UI_PASSWORD || !timingSafeEqual(pw, env.UI_PASSWORD)) return loginPage('パスワードが違います');
    return new Response(null, {
      status: 303,
      headers: { location: '/app', 'set-cookie': `${COOKIE}=${await sessionValue(env)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${60 * 60 * 24 * 60}` },
    });
  }
  if (p === '/login') return loginPage();
  if (p === '/logout') return new Response(null, { status: 303, headers: { location: '/login', 'set-cookie': `${COOKIE}=; Path=/; Max-Age=0` } });
  if (p === '/') return Response.redirect(new URL('/app', url).toString(), 302);
  if (!p.startsWith('/app')) return null;
  if (!(await isLoggedIn(request, env))) return Response.redirect(new URL('/login', url).toString(), 302);

  await ensureSchema(env);
  if (p === '/app' || p === '/app/') return recruitList(url, env);
  if (p === '/app/facilities') return facilityList(url, env);
  if (p === '/app/status') return statusPage(env);
  if (p === '/app/ai') {
    const rid = Number(url.searchParams.get('r') || 0);
    const r = rid
      ? await env.DB.prepare(`SELECT r.*, m.name AS muni_name, m.pref_name FROM recruitments r JOIN municipalities m ON m.code = r.muni_code WHERE r.id = ?1`).bind(rid).first()
      : null;
    return layout(r ? `AIプロンプト：${r.title}` : '指定管理AI活用', 'ai', aiPageBody(r));
  }
  if (p === '/app/latest') {
    const html = await env.STATE.get('digest:last');
    return new Response(html || 'まだ送信履歴がありません', { headers: { 'content-type': 'text/html; charset=utf-8' } });
  }
  let m = p.match(/^\/app\/r\/(\d+)$/);
  if (m) return recruitDetail(Number(m[1]), env);
  m = p.match(/^\/app\/f\/(\d+)$/);
  if (m) return facilityDetail(Number(m[1]), env);
  return new Response('not found', { status: 404 });
}
