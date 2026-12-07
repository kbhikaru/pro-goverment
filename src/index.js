// gov-watch: 官公需のプロポーザルと補助金を毎朝チェックして、合うものをGmailに通知する

import { fetchKkj, scoreKkj, dedupeKkj } from './kkj.js';
import { listSubsidies, getSubsidy, prefilterListItem, scoreSubsidy, JG_KEYWORDS, JG_AREAS } from './jgrants.js';
import { buildDigest } from './email.js';
import { jstDate } from './util.js';

const KV_KEYS = {
  kkjSeen: 'state:kkj:seen',
  jgSeen: 'state:jg:seen',
  jgQueue: 'state:jg:queue',
  pending: 'digest:pending',
  last: 'digest:last',
  lastRun: 'state:lastrun',
};

// 無料プランの1回あたりの外部アクセス上限（50件）に収まるようにする
const DETAIL_LIMIT_PER_RUN = 10;
const KKJ_LOOKBACK_DAYS = 3;
const SEEN_TTL_DAYS = 60;

async function getJson(env, key, fallback) {
  const v = await env.STATE.get(key, 'json');
  return v ?? fallback;
}

function prune(obj, olderThan) {
  for (const [k, d] of Object.entries(obj)) if (d < olderThan) delete obj[k];
  return obj;
}

export async function collect(env, { now = Date.now(), log = console.log, lookbackDays = KKJ_LOOKBACK_DAYS } = {}) {
  const today = jstDate(0, now);
  const stats = { kkjFetched: 0, kkjNew: 0, jgListed: 0, jgScored: 0, jgQueue: 0, errors: [] };
  const pending = await getJson(env, KV_KEYS.pending, { proposals: [], subsidies: [] });

  // ---- 1. プロポーザル（官公需ポータル） ----
  const kkjSeen = prune(await getJson(env, KV_KEYS.kkjSeen, {}), jstDate(-SEEN_TTL_DAYS, now));
  try {
    const items = dedupeKkj(await fetchKkj({ since: jstDate(-lookbackDays, now) }));
    stats.kkjFetched = items.length;
    for (const it of items) {
      if (!it.key || kkjSeen[it.key]) continue;
      kkjSeen[it.key] = today;
      stats.kkjNew++;
      const r = scoreKkj(it);
      log(`[kkj] ${r.grade} ${r.score} ${r.qual} ${r.title}`);
      if (r.grade !== 'C' && !pending.proposals.some((p) => p.id === r.id)) pending.proposals.push(r);
    }
  } catch (e) {
    stats.errors.push(`官公需ポータル: ${e.message}`);
  }

  // ---- 2. 補助金（Jグランツ） ----
  const jgSeen = prune(await getJson(env, KV_KEYS.jgSeen, {}), jstDate(-1, now));
  let queue = await getJson(env, KV_KEYS.jgQueue, []);
  try {
    const listed = new Map();
    const calls = [];
    for (const area of JG_AREAS) for (const keyword of JG_KEYWORDS) calls.push({ area, keyword });
    // Jグランツに負荷をかけないよう同時3件まで
    const results = [];
    for (let i = 0; i < calls.length; i += 3) {
      results.push(...(await Promise.allSettled(calls.slice(i, i + 3).map((c) => listSubsidies(c)))));
    }
    for (const r of results) {
      if (r.status !== 'fulfilled') continue;
      for (const it of r.value) listed.set(it.id, it);
    }
    stats.jgListed = listed.size;
    if (results.every((r) => r.status === 'rejected')) throw new Error(results[0]?.reason?.message || 'list failed');

    const queued = new Set(queue.map((q) => q.id));
    for (const it of listed.values()) {
      if (jgSeen[it.id] || queued.has(it.id)) continue;
      const pre = prefilterListItem(it, now);
      if (pre === null) {
        // 応募できないものは締切まで二度と見ない
        jgSeen[it.id] = (it.acceptance_end_datetime || '').slice(0, 10) || jstDate(30, now);
        continue;
      }
      queue.push({ id: it.id, pre, end: it.acceptance_end_datetime });
    }
    // 事前スコアが高い順・締切が近い順に詳細を取りに行く
    queue = queue.filter((q) => !q.end || Date.parse(q.end) > now);
    queue.sort((a, b) => b.pre - a.pre || Date.parse(a.end) - Date.parse(b.end));
    const batch = queue.splice(0, DETAIL_LIMIT_PER_RUN);
    for (const q of batch) {
      try {
        const s = await getSubsidy(q.id);
        jgSeen[q.id] = (q.end || '').slice(0, 10) || jstDate(30, now);
        if (!s) continue;
        const r = scoreSubsidy(s, now);
        stats.jgScored++;
        if (r.excluded) {
          log(`[jg] 除外 ${s.title}: ${r.excluded}`);
          continue;
        }
        log(`[jg] ${r.grade} ${r.score} ${r.title}`);
        if (r.grade !== 'C' && !pending.subsidies.some((p) => p.id === r.id)) pending.subsidies.push(r);
      } catch (e) {
        queue.push(q); // 失敗したら次回に回す
        stats.errors.push(`Jグランツ詳細 ${q.id}: ${e.message}`);
      }
    }
    stats.jgQueue = queue.length;
  } catch (e) {
    stats.errors.push(`Jグランツ: ${e.message}`);
  }

  await Promise.all([
    env.STATE.put(KV_KEYS.kkjSeen, JSON.stringify(kkjSeen)),
    env.STATE.put(KV_KEYS.jgSeen, JSON.stringify(jgSeen)),
    env.STATE.put(KV_KEYS.jgQueue, JSON.stringify(queue)),
    env.STATE.put(KV_KEYS.pending, JSON.stringify(pending)),
  ]);
  return { stats, pending };
}

export async function sendDigest(env, { stats, pending, now = Date.now(), force = false }) {
  const d = new Date(now + 9 * 3600000);
  const date = `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
  // 締切が過ぎた補助金は送らない
  pending.subsidies = pending.subsidies.filter((s) => !s.end || Date.parse(s.end) > now);
  const digest = buildDigest({ proposals: pending.proposals, subsidies: pending.subsidies, stats, date });
  const isMonday = d.getUTCDay() === 1;
  if (digest.total === 0 && !force && !isMonday) return { sent: false, reason: 'no items' };

  const errorNote = stats.errors.length ? `\n\n[取得エラー]\n${stats.errors.join('\n')}` : '';
  await env.EMAIL.send({
    from: { email: env.MAIL_FROM, name: '案件ウォッチ（KIKKAKE）' },
    to: env.MAIL_TO,
    subject: digest.total === 0 ? `【案件ウォッチ】${date} 今週は新着の該当なし（稼働中）` : digest.subject,
    html: digest.html.replace('</body>', stats.errors.length ? `<pre style="font-size:11px;color:#b3261e;">${errorNote}</pre></body>` : '</body>'),
    text: digest.text + errorNote,
  });
  await env.STATE.put(KV_KEYS.last, digest.html);
  await env.STATE.put(KV_KEYS.pending, JSON.stringify({ proposals: [], subsidies: [] }));
  return { sent: true, subject: digest.subject, total: digest.total };
}

async function run(env, { email, force = false }) {
  const startedAt = new Date().toISOString();
  const { stats, pending } = await collect(env);
  let mail = { sent: false, reason: 'collect only' };
  if (email) mail = await sendDigest(env, { stats, pending, force });
  const summary = { startedAt, stats, mail, pending: { proposals: pending.proposals.length, subsidies: pending.subsidies.length } };
  await env.STATE.put(KV_KEYS.lastRun, JSON.stringify(summary));
  return summary;
}

export default {
  // cron: 6:17 JST は収集だけ、7:17 JST は収集＋メール送信
  async scheduled(event, env, ctx) {
    const email = event.cron === env.EMAIL_CRON;
    ctx.waitUntil(run(env, { email }).then((s) => console.log(JSON.stringify(s))));
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    const authorized = env.RUN_TOKEN && url.searchParams.get('token') === env.RUN_TOKEN;
    if (!authorized) return new Response('gov-watch is running', { status: 200 });

    if (url.pathname === '/run') {
      const email = url.searchParams.get('email') === '1';
      const force = url.searchParams.get('force') === '1';
      const summary = await run(env, { email, force });
      return Response.json(summary);
    }
    if (url.pathname === '/latest') {
      const html = await env.STATE.get(KV_KEYS.last);
      return new Response(html || 'まだ送信履歴がありません', { headers: { 'content-type': 'text/html; charset=utf-8' } });
    }
    if (url.pathname === '/status') {
      return Response.json({
        lastRun: await getJson(env, KV_KEYS.lastRun, null),
        pending: await getJson(env, KV_KEYS.pending, null),
        queue: (await getJson(env, KV_KEYS.jgQueue, [])).length,
      });
    }
    return new Response('not found', { status: 404 });
  },
};
