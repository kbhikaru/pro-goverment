// 指定管理の「施設一覧」と「募集ページ」から必要な項目を抜き出すルール

import { findDates, parsePeriod, normalizeJa } from './jpdate.js';

// ---- 施設カテゴリ（上から順に判定） ----
export const CATEGORIES = [
  ['駐車場・駐輪場', /駐車場|駐輪場|パーキング/],
  ['図書館', /図書館|図書室/],
  ['斎場・墓地', /斎場|火葬|霊園|墓地|葬祭/],
  ['医療・保健', /病院|診療所|保健センター|保健福祉センター|休日急患/],
  ['住宅', /住宅|団地|アパート/],
  ['福祉・子育て', /福祉|老人|高齢|障害|障がい|児童|保育|子ども|こども|子育て|デイサービス|介護|母子|放課後|ふれあいの家/],
  ['スポーツ', /体育館|運動|プール|競技場|野球場|武道館|スポーツ|テニス|グラウンド|グランド|球場|アリーナ|トレーニング|弓道|相撲|陸上|サッカー|ゴルフ|スケート|体育施設/],
  ['観光・宿泊・物産', /観光|物産|道の駅|温泉|宿泊|キャンプ|ロッジ|海水浴|国民宿舎|保養|ふるさと村|直売所|交流館|ビジター|展望|遊覧|ホテル|旅館|オートキャンプ/],
  ['産業・創業', /産業|工業|インキュベーション|起業|創業|ビジネス|勤労|労働|農業|漁業|市場|情報センター|テレワーク|コワーキング|商工/],
  ['公民館・コミュニティ', /公民館|コミュニティ|市民センター|町民センター|村民センター|交流センター|集会所|地区館|生涯学習|地域センター|ふれあいセンター|会議所|青少年|女性センター|男女共同/],
  ['文化・ホール', /文化|ホール|会館|劇場|美術館|博物館|資料館|記念館|音楽|芸術|歴史|郷土館|天文|科学館|ミュージアム/],
  ['公園・緑地', /公園|緑地|庭園|動物園|植物園|広場|水族館|森林|緑化/],
];

export function categorize(name) {
  const n = normalizeJa(name);
  for (const [label, re] of CATEGORIES) if (re.test(n)) return label;
  return 'その他';
}

// 自社（KIKKAKE）が組めそうな施設・業務のヒント
const FIT_RE = /カフェ|喫茶|飲食|レストラン|交流|創業|起業|インキュベーション|コワーキング|テレワーク|観光|情報発信|物産|道の駅|まちづくり|にぎわい|賑わい|ビジネス支援/;
export function fitHint(text) {
  const m = normalizeJa(text).match(new RegExp(FIT_RE, 'g'));
  return m ? [...new Set(m)].slice(0, 4) : [];
}

// ---- サイト内の探索で、どのリンクを先にたどるか ----
export function linkPriority(text, url) {
  const t = `${text} ${decodeURIComponentSafe(url)}`;
  if (/指定管理/.test(t)) return 100;
  if (/shitei|sitei/i.test(url)) return 80;
  if (/入札|契約|調達/.test(text)) return 45;
  if (/事業者|ビジネス|産業・仕事|しごと・産業|産業・ビジネス/.test(text)) return 35;
  if (/公募|募集|プロポーザル/.test(text)) return 30;
  if (/サイトマップ/.test(text)) return 25;
  if (/行政経営|行財政|行政改革|行革|公共施設/.test(text)) return 25;
  if (/(市政|町政|村政|県政|区政)(情報)?|行政情報|まちの情報/.test(text)) return 15;
  return 0;
}

function decodeURIComponentSafe(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

// ---- 募集（公募）へのリンクか ----
const RECRUIT_RE = /(指定管理|管理運営(者|事業者)|管理者|運営事業者|運営者).{0,30}(募集|公募|申請受付|応募)|(募集|公募).{0,20}指定管理/;
const NOT_RECRUIT_RE = /結果|決定|選定委員会|会議録|議事|評価|モニタリング|実績|報告|指針|ガイドライン|制度の概要|制度について$|基本方針|運用|条例|規則|募集終了|終了しました/;
export function isRecruitText(text) {
  const t = normalizeJa(text);
  return RECRUIT_RE.test(t) && !NOT_RECRUIT_RE.test(t);
}

/** 施設一覧へのリンクらしいか */
export function isFacilityListText(text) {
  return /指定管理/.test(text) && /(一覧|導入施設|導入状況|施設|状況)/.test(text) && !isRecruitText(text);
}

// ---- 施設一覧の表から施設・指定管理者・指定期間を拾う ----
const H_NAME = /施設名|施設の名称|名称|施設/;
const H_MANAGER = /指定管理者|管理者名|管理者|団体名|事業者名|法人名|受託者|管理団体|事業者/;
const H_PERIOD = /指定期間|管理期間|期間|指定の期間/;
const H_START = /開始|始期|指定日|から/;
const H_END = /終了|終期|満了|まで/;

export function facilitiesFromTables(tables, refYear) {
  const out = [];
  for (const rows of tables) {
    // 見出し行を探す
    let hi = -1;
    let cols = null;
    for (let i = 0; i < Math.min(rows.length, 4); i++) {
      const r = rows[i];
      const name = r.findIndex((c) => H_NAME.test(c) && c.length < 20 && !H_MANAGER.test(c.replace(/施設/, '')));
      const manager = r.findIndex((c, j) => j !== name && H_MANAGER.test(c) && c.length < 20);
      const period = r.findIndex((c, j) => j !== name && j !== manager && H_PERIOD.test(c) && c.length < 20);
      const start = r.findIndex((c, j) => j !== name && j !== manager && H_START.test(c) && /期|日|年/.test(c) && c.length < 20);
      const end = r.findIndex((c, j) => j !== name && j !== manager && j !== start && H_END.test(c) && /期|日|年/.test(c) && c.length < 20);
      if (name >= 0 && (manager >= 0 || period >= 0 || end >= 0)) {
        hi = i;
        cols = { name, manager, period, start, end };
        break;
      }
    }
    if (!cols) continue;
    for (const r of rows.slice(hi + 1)) {
      const name = (r[cols.name] || '').replace(/^\d+\s*/, '').trim();
      if (!name || name.length > 60 || name === rows[hi][cols.name]) continue;
      if (/^(合計|計|備考|注)/.test(name)) continue;
      const manager = cols.manager >= 0 ? (r[cols.manager] || '').trim().slice(0, 80) : '';
      let period = null;
      let periodText = '';
      if (cols.period >= 0 && r[cols.period]) {
        periodText = r[cols.period];
        period = parsePeriod(periodText, refYear);
      } else if (cols.end >= 0) {
        periodText = [r[cols.start] || '', r[cols.end] || ''].filter(Boolean).join('～');
        const s = cols.start >= 0 ? findDates(r[cols.start] || '', refYear)[0]?.iso : null;
        const e = findDates(r[cols.end] || '', refYear).pop()?.iso || parsePeriod(r[cols.end] || '', refYear)?.end;
        if (s || e) period = { start: s || null, end: e || null };
      }
      // 期間の欄がなくても行のどこかに期間らしき記載があれば拾う
      if (!period) {
        const joined = r.join(' ');
        if (/(年|\.)/.test(joined)) {
          const p = parsePeriod(joined.replace(name, ''), refYear);
          if (p?.end) {
            period = p;
            periodText = periodText || '';
          }
        }
      }
      out.push({
        name: name.replace(/\s+/g, ' '),
        manager: manager.replace(/\s+/g, ' '),
        periodStart: period?.start || null,
        periodEnd: period?.end || null,
        periodText: periodText.slice(0, 80),
        category: categorize(name),
      });
    }
  }
  // 同じ施設名は最後のもの（新しい表が下にあることが多い）を残す
  const m = new Map();
  for (const f of out) m.set(f.name, f);
  return [...m.values()].slice(0, 400);
}

// ---- 募集ページの中身を読む ----
export function windowAfter(t, re, len = 90) {
  const out = [];
  for (const m of t.matchAll(new RegExp(re, 'g'))) {
    // 見出しの直後の改行はまたいで、日付が出てきた行（文）の終わりまでを見る
    const rest = t.slice(m.index + m[0].length, m.index + m[0].length + len);
    let w = m[0];
    for (const seg of rest.split(/(?<=[。\n])/)) {
      w += seg;
      if (/\d{1,2}\s?日/.test(seg) || w.length > len) break;
    }
    out.push(w);
  }
  return out;
}

export const DEADLINE_KEYS = /(申請|応募|提案|参加|申込|申し込み|提出)[^。\n]{0,14}(期限|締切|締め切り|期間|期日|受付)|受付(期間|期限)|募集期間|提出期限|締切日?/;
const BRIEFING_KEYS = /(募集|現地|施設)?(説明会|見学会)/;
const PERIOD_KEYS = /指定(の)?期間|管理(の)?期間/;

export function extractRecruitment({ html, text, title, url, refYear, today }) {
  const t = normalizeJa(text);
  // 締切: 申請・応募に関する箇所の日付のうち一番遅いもの（指定期間の日付は除く）
  let deadline = null;
  for (const w of windowAfter(t, DEADLINE_KEYS.source)) {
    const cut = w.slice(1).search(PERIOD_KEYS);
    const ds = findDates(cut >= 0 ? w.slice(0, cut + 1) : w, refYear);
    if (ds.length) {
      const d = ds[ds.length - 1].iso;
      if (!deadline || d > deadline) deadline = d;
    }
  }
  // 本文に申請期限がない（募集要項PDFにだけある）ときは、要項の配布・募集期間の終わりを目安にする
  let deadlineApprox = false;
  if (!deadline) {
    for (const w of windowAfter(t, '(要項|資料|様式)?(の)?(配布|配付|公開|公募|募集)期間', 70)) {
      const ds = findDates(w, refYear);
      if (ds.length) {
        deadline = ds[ds.length - 1].iso;
        deadlineApprox = true;
        break;
      }
    }
  }
  // 説明会
  let briefing = null;
  for (const w of windowAfter(t, BRIEFING_KEYS.source, 60)) {
    if (/申込|申し込み/.test(w.slice(0, 8))) continue;
    const ds = findDates(w, refYear);
    if (ds.length) {
      briefing = ds[0].iso;
      break;
    }
  }
  // 指定期間
  // 「現在の指定期間が令和9年3月31日で終了」より「令和9年4月1日から令和14年3月31日」を優先
  let period = null;
  for (const w of windowAfter(t, PERIOD_KEYS.source, 70)) {
    const p = parsePeriod(w, refYear);
    if (!p?.end || (p.start && p.start >= p.end)) continue;
    if (p.start) {
      period = p;
      break;
    }
    if (!period) period = p;
  }
  if (period && !period.start) period = null;
  const tt = normalizeJa(title);
  const facility = facilityFromTitle(tt);
  // 掲載日・更新日
  const upd = (t.match(/(更新日|掲載日|公開日|登録日|最終更新)[:：\s]*([^\n]{6,24})/) || [])[2];
  const updated = upd ? findDates(upd, refYear)[0]?.iso || null : null;
  // 添付（募集要項など）
  const attachments = [];
  for (const m of String(html).matchAll(/<a\b[^>]*href\s*=\s*["']([^"']+\.(pdf|docx?|xlsx?|zip))["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    try {
      const u = new URL(m[1], url).toString();
      const name = m[3].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim().slice(0, 60);
      if (!attachments.some((a) => a.url === u)) attachments.push({ url: u, name });
    } catch {}
    if (attachments.length >= 12) break;
  }
  // 要約: 本文から「募集」「施設」を含む最初の数行
  const summary = t
    .split('\n')
    .map((s) => s.trim())
    .filter((s) => s.length >= 15 && /募集|施設|指定管理|管理運営/.test(s) && !/Copyright|JavaScript|ページの先頭|ナビゲーション/.test(s))
    .slice(0, 3)
    .join(' ')
    .slice(0, 240);

  let status = 'unknown';
  if (deadline) status = deadline >= today ? 'open' : 'closed';
  else if (period?.start && period.start < today) status = 'closed';
  else if (briefing && briefing < shiftDays(today, -45)) status = 'closed';
  if (status === 'unknown' && /募集は行っていません|現在(、)?募集(して|は|を)?(い|行ってい|おこなってい)ません|非公募/.test(`${tt}\n${t.slice(0, 3000)}`)) status = 'closed';
  else if (updated && updated < shiftDays(today, -240)) status = 'closed';
  return {
    title: tt.slice(0, 120),
    facility: facility.slice(0, 60),
    category: categorize(`${facility} ${tt}`),
    deadline,
    deadlineApprox,
    briefing,
    periodStart: period?.start || null,
    periodEnd: period?.end || null,
    updated,
    attachments,
    summary,
    fit: fitHint(`${tt} ${summary}`),
    status,
  };
}

/** 「○○の指定管理者を募集します」「次期指定管理者の募集について（○○）」「○○指定管理者候補の選定結果」の ○○ */
export function facilityFromTitle(title) {
  // 「○○市公式ホームページ／ページ名」のサイト名部分を落とす
  const tt = normalizeJa(title).trim().replace(/^[^／/]*(ホームページ|公式サイト|ウェブサイト)\s*[／/]\s*/, '').replace(/^質問回答\s*/, '').replace(/^(令和|平成)?\s?\d+年\s?\d+月\s?\d+日\s?(から|以降)の?/, '');
  let f = (tt.match(/^(.{2,60}?)(における|の)?(次期)?指定管理者/) || [])[1] || '';
  f = f.replace(/^(令和|平成)?\s?\d+年度?\s?/, '').replace(/^(次期)?/, '').trim();
  if (!f || /^(指定管理|公の施設|施設|次期|募集|について)$/.test(f)) {
    f = (tt.match(/[（(]([^）)]{2,60})[）)]\s*$/) || [])[1] || '';
  }
  f = f.replace(/^(からの|以降の|質問回答|【[^】]*】)\s*/, '').replace(/[「『【]|[」』】]/g, '').replace(/\s+/g, ' ').trim();
  if (/^(令和|平成)?\d+年度?$|募集|選定|結果/.test(f)) f = '';
  // 「スポーツ施設」「市設置施設」のような総称は施設名として使わない
  if (/^(\S{0,4}(市|町|村|県)?(設置|所管)?(スポーツ|公共|公の|体育|文化)?施設(等|群)?)$/.test(f)) f = '';
  return f.slice(0, 60);
}

/** 選定結果のページから「施設名」と「選ばれた団体（指定管理者候補）」を読む */
export function selectionResult(title, text) {
  const tt = normalizeJa(title);
  if (!/選定|決定|結果/.test(tt)) return null;
  const facility = facilityFromTitle(tt);
  if (!facility) return null;
  const t = normalizeJa(text);
  const ORG = /株式会社|有限会社|合同会社|財団|法人|協会|事業団|共同(事業)?体|グループ|組合|社会福祉協議会|協議会|JV|\(株\)|\(公財\)|\(一財\)|\(特非\)/;
  let manager = '';
  for (const m of t.matchAll(/(指定管理者(の)?候補(者|団体)?|候補(者|団体)|選定(された)?(団体|事業者)|指定管理者)(名|名称)?[ :：]*\n?(?<v>[^\n]{3,60})/g)) {
    const v = m.groups.v.replace(/^[ :：)）」』]+/, '').trim();
    if (ORG.test(v) && !/選定|募集|について|審査/.test(v)) {
      manager = v.slice(0, 50);
      break;
    }
  }
  return manager ? { facility, manager } : null;
}

export function shiftDays(isoDate, days) {
  return new Date(Date.parse(`${isoDate}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
}

/**
 * 次回募集の時期の目安。指定期間が年度末に切れる施設は、前年の夏～秋（終了の約7～10か月前）に
 * 公募されることが多いため、その幅を返す。
 */
export function estimateNextRecruit(periodEnd) {
  if (!periodEnd) return null;
  const from = shiftDays(periodEnd, -300).slice(0, 7);
  const to = shiftDays(periodEnd, -180).slice(0, 7);
  return { from, to };
}
