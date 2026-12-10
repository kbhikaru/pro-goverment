// 自治体サイトの巡回
//  1) 探索: トップページから「指定管理」「入札・契約」などのリンクをたどって、指定管理のページ（ハブ）を見つける
//  2) 監視: ハブを毎日（九州・山口以外は3日ごと）見に行き、新しい募集ページと施設一覧を読む
// 1回の実行で外部アクセスは budget 件まで（無料プランの上限 50 件に収める）

import { decodeBody, htmlToText, pageTitle, extractLinks, extractTables, sameSite, parseRobots, robotsAllows, UA } from './html.js';
import { isRecruitText, isFacilityListText, linkPriority, facilitiesFromTables, extractRecruitment, windowAfter, DEADLINE_KEYS, selectionResult, categorize } from './extract.js';
import { normalizeJa } from './jpdate.js';
import { fetchMunicipalities } from './munis.js';
import { ensureSchema } from './db.js';
import { jstDate } from '../util.js';

const DAY = 86400000;
const DISCOVERY_FETCHES = 18; // 1自治体の探索で読むページ数の上限
const MAX_HUBS = 8;
const MAX_CANDIDATES_PER_HUB = 15;
const MAX_BYTES = 2_500_000;

class Fetcher {
  constructor(budget) {
    this.left = budget;
    this.used = 0;
  }
  async page(url, robots) {
    if (this.left <= 0) throw new Error('budget');
    if (robots && !robotsAllows(robots, url)) return { ok: false, status: 'robots' };
    this.left--;
    this.used++;
    try {
      const res = await fetch(url, {
        headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5', 'accept-language': 'ja' },
        redirect: 'follow',
        signal: AbortSignal.timeout(15000),
      });
      const ct = res.headers.get('content-type') || '';
      if (!res.ok) return { ok: false, status: res.status, url: res.url };
      if (!/html|xml|text\/plain/i.test(ct)) {
        res.body?.cancel();
        return { ok: false, status: 'not-html', url: res.url };
      }
      let buf = await res.arrayBuffer();
      if (buf.byteLength > MAX_BYTES) buf = buf.slice(0, MAX_BYTES);
      const html = decodeBody(buf, ct);
      return { ok: true, url: res.url || url, html };
    } catch (e) {
      return { ok: false, status: e.name === 'TimeoutError' ? 'timeout' : String(e.message).slice(0, 80) };
    }
  }
}

async function sha1(s) {
  const d = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function monitorInterval(priority) {
  return priority <= 2 ? DAY : 3 * DAY;
}

// ---------------- DB helpers ----------------

async function savePage(env, { url, muni, kind, title = null, nextCheck = 0 }) {
  await env.DB.prepare(
    `INSERT INTO pages (url, muni_code, kind, title, next_check) VALUES (?1, ?2, ?3, ?4, ?5)
     ON CONFLICT(url) DO NOTHING`,
  )
    .bind(url, muni, kind, title, nextCheck)
    .run();
}

async function saveFacilities(env, muni, list, sourceUrl) {
  if (!list.length) return 0;
  const now = new Date().toISOString();
  const stmt = env.DB.prepare(
    `INSERT INTO facilities (muni_code, name, category, manager, period_start, period_end, period_text, source_url, updated_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
     ON CONFLICT(muni_code, name) DO UPDATE SET
       category = excluded.category,
       manager = COALESCE(NULLIF(excluded.manager, ''), facilities.manager),
       period_start = COALESCE(excluded.period_start, facilities.period_start),
       period_end = COALESCE(excluded.period_end, facilities.period_end),
       period_text = COALESCE(NULLIF(excluded.period_text, ''), facilities.period_text),
       source_url = excluded.source_url, updated_at = excluded.updated_at`,
  );
  for (let i = 0; i < list.length; i += 50) {
    await env.DB.batch(
      list.slice(i, i + 50).map((f) => stmt.bind(muni, f.name, f.category, f.manager, f.periodStart, f.periodEnd, f.periodText, sourceUrl, now)),
    );
  }
  return list.length;
}

// ---------------- ページの読み方 ----------------

/** ハブ（指定管理のページ）を読んで、募集ページ候補・施設一覧ページ・施設表を登録する */
async function readHub(env, muni, page, { initial }) {
  const links = extractLinks(page.html, page.url).filter((l) => sameSite(l.url, page.url) || /\.lg\.jp|\.go\.jp/.test(l.url));
  const stats = { cands: 0, lists: 0, facilities: 0 };
  const recruit = links.filter((l) => isRecruitText(l.text) && !/\.(pdf|docx?|xlsx?|zip)$/i.test(l.url)).slice(0, MAX_CANDIDATES_PER_HUB);
  for (const l of recruit) {
    const exists = await env.DB.prepare('SELECT 1 FROM pages WHERE url = ?1 UNION SELECT 1 FROM recruitments WHERE url = ?1').bind(l.url).first();
    if (exists) continue;
    await savePage(env, { url: l.url, muni: muni.code, kind: initial ? 'cand-initial' : 'cand-new', title: l.text.slice(0, 120) });
    stats.cands++;
  }
  for (const l of links.filter((x) => isFacilityListText(x.text) && !/\.(pdf|docx?|xlsx?|zip)$/i.test(x.url)).slice(0, 4)) {
    await savePage(env, { url: l.url, muni: muni.code, kind: 'list', title: l.text.slice(0, 120) });
    stats.lists++;
  }
  stats.facilities = await saveFacilities(env, muni.code, facilitiesFromTables(extractTables(page.html), refYear()), page.url);
  return stats;
}

function refYear() {
  return Number(jstDate().slice(0, 4));
}

async function readRecruitPage(env, muni, page, { kind }) {
  const today = jstDate();
  const text = htmlToText(page.html);
  const title = pageTitle(page.html);
  // 募集ページへのリンクがいくつも並んでいるなら、それ自体が一覧（ハブ）
  const inner = extractLinks(page.html, page.url).filter((l) => isRecruitText(l.text) && l.url !== page.url && sameSite(l.url, page.url));
  if (inner.length >= 2 && !/募集要項/.test(title)) return { hub: true };

  const r = extractRecruitment({ html: page.html, text, title, url: page.url, refYear: refYear(), today });
  // 一度も通知しないもの: 締切済み／初回探索で見つけた古い・時期不明のもの
  const silent = r.status === 'closed' || (kind === 'cand-initial' && r.status !== 'open');
  await env.DB.prepare(
    `INSERT INTO recruitments (url, muni_code, title, facility, category, status, deadline, briefing, period_start, period_end, updated, summary, fit, attachments, found_at, notified)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)
     ON CONFLICT(url) DO UPDATE SET title = excluded.title, status = excluded.status, deadline = COALESCE(excluded.deadline, recruitments.deadline),
       briefing = COALESCE(excluded.briefing, recruitments.briefing), period_start = COALESCE(excluded.period_start, recruitments.period_start),
       period_end = COALESCE(excluded.period_end, recruitments.period_end), updated = COALESCE(excluded.updated, recruitments.updated),
       summary = excluded.summary, fit = excluded.fit, attachments = excluded.attachments`,
  )
    .bind(
      page.url,
      muni.code,
      r.title,
      r.facility,
      r.category,
      r.status,
      r.deadline,
      r.briefing,
      r.periodStart,
      r.periodEnd,
      r.updated,
      r.summary,
      r.fit.join('、'),
      JSON.stringify(r.attachments),
      new Date().toISOString(),
      silent ? 1 : 0,
    )
    .run();
  // 募集ページの「指定期間」から施設DBにも登録（指定管理者は選定結果ページで埋まる）
  if (r.facility && r.periodEnd) {
    await saveFacilities(env, muni.code, [{ name: r.facility, manager: '', periodStart: r.periodStart, periodEnd: r.periodEnd, periodText: '', category: r.category }], page.url);
  }
  return { hub: false, recruitment: r };
}

// ---------------- 探索 ----------------

export async function discover(env, muni, f, log = console.log) {
  const limit = Math.min(DISCOVERY_FETCHES, f.left);
  const startUsed = f.used;
  let robots = [];
  try {
    const origin = new URL(muni.url).origin;
    if (f.left > 0) {
      f.left--;
      f.used++;
      const r = await fetch(`${origin}/robots.txt`, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(8000) });
      if (r.ok && /text\/plain/.test(r.headers.get('content-type') || '')) robots = parseRobots(await r.text());
    }
  } catch {}

  const queue = [{ url: muni.url, prio: 1000, depth: 0 }];
  const seen = new Set([muni.url]);
  const hubs = [];
  let topUrl = null;
  let lastError = null;
  let facilities = 0;

  while (queue.length && f.used - startUsed < limit && f.left > 0 && hubs.length < MAX_HUBS) {
    queue.sort((a, b) => b.prio - a.prio || a.depth - b.depth);
    const next = queue.shift();
    // ハブが見つかった後は「指定管理」を含むリンクだけ追う
    if (hubs.length && next.prio < 80) break;
    const page = await f.page(next.url, robots);
    if (!page.ok) {
      if (next.depth === 0) lastError = `top ${page.status}`;
      continue;
    }
    if (next.depth === 0) topUrl = page.url;
    const title = pageTitle(page.html);
    const links = extractLinks(page.html, page.url).filter((l) => sameSite(l.url, topUrl || page.url));
    const shiteiLinks = links.filter((l) => /指定管理/.test(l.text));
    const isHub = next.depth > 0 && (/指定管理/.test(title) || shiteiLinks.length >= 2);
    if (isHub && isRecruitText(title)) {
      // 個別の募集ページに直接たどり着いた
      await savePage(env, { url: page.url, muni: muni.code, kind: 'cand-initial', title });
    } else if (isHub) {
      hubs.push(page.url);
      await env.DB.prepare(
        `INSERT INTO pages (url, muni_code, kind, title, next_check, checked_at) VALUES (?1, ?2, 'hub', ?3, ?4, ?5)
         ON CONFLICT(url) DO UPDATE SET kind = 'hub'`,
      )
        .bind(page.url, muni.code, title.slice(0, 120), Date.now() + monitorInterval(muni.priority), new Date().toISOString())
        .run();
      const s = await readHub(env, muni, page, { initial: true });
      facilities += s.facilities;
      log(`[shitei] hub ${muni.name} ${title} cand=${s.cands} list=${s.lists} fac=${s.facilities}`);
    } else if (/指定管理/.test(htmlToText(page.html).slice(0, 20000))) {
      // 指定管理の施設表がそのまま載っているページ
      const fac = facilitiesFromTables(extractTables(page.html), refYear());
      if (fac.length >= 2) facilities += await saveFacilities(env, muni.code, fac, page.url);
    }
    if (next.depth >= 3) continue;
    for (const l of links) {
      if (seen.has(l.url) || /\.(pdf|docx?|xlsx?|zip|jpe?g|png|gif)$/i.test(l.url)) continue;
      const p = linkPriority(l.text, l.url);
      if (p <= 0) continue;
      seen.add(l.url);
      queue.push({ url: l.url, prio: p - next.depth * 5, depth: next.depth + 1 });
    }
  }

  const fetches = f.used - startUsed;
  const status = hubs.length ? 'ok' : lastError ? 'error' : 'nohub';
  const nextTry = status === 'ok' ? 0 : Date.now() + (status === 'error' ? 7 : 30) * DAY;
  await env.DB.prepare(
    `UPDATE municipalities SET status = ?2, next_try = ?3, robots = ?4, hubs = ?5, fetches = fetches + ?6, error = ?7, discovered_at = ?8, checked_at = ?8 WHERE code = ?1`,
  )
    .bind(muni.code, status, nextTry, JSON.stringify(robots), hubs.length, fetches, lastError, new Date().toISOString())
    .run();
  log(`[shitei] discover ${muni.name}: ${status} hubs=${hubs.length} fac=${facilities} fetches=${fetches}`);
  return { status, hubs, facilities, fetches };
}

// ---------------- 監視 ----------------

export async function checkPage(env, row, f, log = console.log) {
  const muni = { code: row.muni_code, name: row.muni_name, priority: row.priority };
  const robots = row.robots ? JSON.parse(row.robots) : [];
  const page = await f.page(row.url, robots);
  const nowIso = new Date().toISOString();
  if (!page.ok) {
    const fails = row.fails + 1;
    // 何度も読めないページは間隔を空ける（募集ページは10回で諦める）
    const next = Date.now() + Math.min(30, 2 ** fails) * DAY;
    if (row.kind.startsWith('cand') && fails >= 10) await env.DB.prepare('DELETE FROM pages WHERE url = ?1').bind(row.url).run();
    else await env.DB.prepare('UPDATE pages SET fails = ?2, next_check = ?3, checked_at = ?4 WHERE url = ?1').bind(row.url, fails, next, nowIso).run();
    return { url: row.url, error: page.status };
  }
  let kind = row.kind;
  let result = {};
  if (kind.startsWith('cand') || kind === 'recruit') {
    const r = await readRecruitPage(env, muni, page, { kind });
    if (r.hub) kind = 'hub';
    else {
      result = { recruitment: r.recruitment.title, status: r.recruitment.status, deadline: r.recruitment.deadline };
      // 募集中は3日ごとに締切などを読み直し、終わったものは見に行かない
      const next = r.recruitment.status === 'closed' ? Date.now() + 3650 * DAY : Date.now() + 3 * DAY;
      await env.DB.prepare(`UPDATE pages SET kind = 'recruit', fails = 0, next_check = ?2, checked_at = ?3 WHERE url = ?1`).bind(row.url, next, nowIso).run();
      return { url: row.url, ...result };
    }
  }
  if (kind === 'hub') {
    const hash = await sha1(htmlToText(page.html));
    if (hash !== row.hash) result = await readHub(env, muni, page, { initial: false });
    await env.DB.prepare(`UPDATE pages SET kind = 'hub', hash = ?2, fails = 0, next_check = ?3, checked_at = ?4 WHERE url = ?1`)
      .bind(row.url, hash, Date.now() + monitorInterval(row.priority), nowIso)
      .run();
  } else if (kind === 'list') {
    const fac = facilitiesFromTables(extractTables(page.html), refYear());
    const sel = selectionResult(pageTitle(page.html), htmlToText(page.html));
    if (sel) fac.push({ name: sel.facility, manager: sel.manager, periodStart: null, periodEnd: null, periodText: '', category: categorize(sel.facility) });
    result.facilities = await saveFacilities(env, muni.code, fac, page.url);
    await env.DB.prepare(`UPDATE pages SET fails = 0, next_check = ?2, checked_at = ?3 WHERE url = ?1`).bind(row.url, Date.now() + 7 * DAY, nowIso).run();
  }
  log(`[shitei] check ${row.muni_name} ${row.kind} ${row.url} ${JSON.stringify(result)}`);
  return { url: row.url, kind, ...result };
}

// ---------------- 1回分の実行 ----------------

export async function seedIfEmpty(env, f, log = console.log) {
  const c = await env.DB.prepare('SELECT COUNT(*) AS n FROM municipalities').first();
  if (c.n > 0) return 0;
  f.left--;
  f.used++;
  const list = await fetchMunicipalities();
  const stmt = env.DB.prepare(
    `INSERT INTO municipalities (code, name, pref_code, pref_name, url, priority) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
     ON CONFLICT(code) DO UPDATE SET name = excluded.name, url = excluded.url, priority = excluded.priority`,
  );
  for (let i = 0; i < list.length; i += 100) {
    await env.DB.batch(list.slice(i, i + 100).map((m) => stmt.bind(m.code, m.name, m.prefCode, m.prefName, m.url, m.priority)));
  }
  log(`[shitei] seeded ${list.length} municipalities`);
  return list.length;
}

export async function crawl(env, { budget = Number(env.CRAWL_BUDGET || 40), log = console.log, only = null } = {}) {
  await ensureSchema(env);
  const f = new Fetcher(budget);
  const out = { seeded: 0, checked: [], discovered: [], errors: [] };
  try {
    out.seeded = await seedIfEmpty(env, f, log);
  } catch (e) {
    out.errors.push(`seed: ${e.message}`);
    return out;
  }
  const now = Date.now();

  // 監視（予算の6割まで）。募集ページ候補 → ハブ → 一覧 の順
  if (!only) {
    const due = await env.DB.prepare(
      `SELECT p.*, m.name AS muni_name, m.priority, m.robots FROM pages p JOIN municipalities m ON m.code = p.muni_code
       WHERE p.next_check <= ?1
       ORDER BY CASE WHEN p.kind LIKE 'cand%' THEN 0 WHEN p.kind = 'hub' THEN 1 ELSE 2 END, m.priority, p.next_check LIMIT 40`,
    )
      .bind(now)
      .all();
    const monitorBudget = Math.ceil(budget * 0.6);
    for (const row of due.results) {
      if (f.used >= monitorBudget || f.left <= 0) break;
      try {
        out.checked.push(await checkPage(env, row, f, log));
      } catch (e) {
        if (e.message === 'budget') break;
        out.errors.push(`${row.url}: ${e.message}`);
      }
    }
  }

  // 探索（残りの予算で、優先度の高い自治体から）
  while (f.left >= 6) {
    const muni = only
      ? await env.DB.prepare('SELECT * FROM municipalities WHERE code = ?1 OR name = ?1').bind(only).first()
      : await env.DB.prepare(
          `SELECT * FROM municipalities WHERE status = 'new' OR (status IN ('error', 'nohub') AND next_try <= ?1)
           ORDER BY priority, CASE WHEN status = 'new' THEN 0 ELSE 1 END, code LIMIT 1`,
        )
          .bind(now)
          .first();
    if (!muni) break;
    try {
      out.discovered.push({ name: muni.name, ...(await discover(env, muni, f, log)) });
    } catch (e) {
      out.errors.push(`${muni.name}: ${e.message}`);
      await env.DB.prepare(`UPDATE municipalities SET status = 'error', error = ?2, next_try = ?3 WHERE code = ?1`)
        .bind(muni.code, String(e.message).slice(0, 200), now + 7 * DAY)
        .run();
    }
    if (only) break;
  }
  out.fetches = f.used;
  return out;
}

// ---------------- メール用 ----------------

export async function pendingRecruitments(env) {
  await ensureSchema(env);
  const today = jstDate();
  const rows = await env.DB.prepare(
    `SELECT r.*, m.name AS muni_name, m.pref_name, m.priority FROM recruitments r JOIN municipalities m ON m.code = r.muni_code
     WHERE r.notified = 0 ORDER BY m.priority, r.deadline`,
  ).all();
  return rows.results.filter((r) => !r.deadline || r.deadline >= today);
}

export async function markNotified(env, ids) {
  // 締切が過ぎて送らなかったものも通知済みにする
  await env.DB.prepare(`UPDATE recruitments SET notified = 1 WHERE notified = 0 AND deadline < ?1`).bind(jstDate()).run();
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    await env.DB.prepare(`UPDATE recruitments SET notified = 1 WHERE id IN (${chunk.map(() => '?').join(',')})`).bind(...chunk).run();
  }
}

/** 調整用: 募集ページのうち「締切」「説明会」「期間」の語の周辺だけを返す */
export async function inspectRecruitment(url) {
  const page = await new Fetcher(1).page(url);
  if (!page.ok) return { error: page.status };
  const t = normalizeJa(htmlToText(page.html));
  const around = (re) => [...t.matchAll(new RegExp(re, 'g'))].slice(0, 8).map((m) => t.slice(Math.max(0, m.index - 15), m.index + 70));
  return {
    title: pageTitle(page.html),
    deadlineWindows: windowAfter(t, DEADLINE_KEYS.source),
    around: { 締切: around('締切|締め切り|期限'), 受付: around('受付|提出'), 説明会: around('説明会'), 期間: around('期間') },
    result: extractRecruitment({ html: page.html, text: htmlToText(page.html), title: pageTitle(page.html), url: page.url, refYear: refYear(), today: jstDate() }),
  };
}
