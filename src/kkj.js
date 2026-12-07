// 官公需情報ポータルサイト（中小企業庁）検索API
// 仕様: https://www.kkj.go.jp/doc/ja/api_guide.pdf

import { PROFILE, FIT_RULES, NG_RULES, GRADE } from './profile.js';
import { applyRulesWeighted, decodeEntities, extractBudgetYen, extractDeadlineSnippet, toHalfWidth } from './util.js';

const KKJ_API = 'https://www.kkj.go.jp/api/';
export const KKJ_QUERY = 'プロポーザル OR 企画競争 OR 企画提案 OR サウンディング';

// 公告文が長い案件もあるので、判定に使うのは先頭だけ（要点はたいてい冒頭にある）
const DESC_LIMIT = 12000;

export async function fetchKkj({ since, query = KKJ_QUERY, count = 1000 }) {
  const url = new URL(KKJ_API);
  url.searchParams.set('Query', query);
  url.searchParams.set('CFT_Issue_Date', `${since}/`);
  url.searchParams.set('Count', String(count));
  const res = await fetch(url, { headers: { 'User-Agent': 'gov-watch/1.0' } });
  if (!res.ok) throw new Error(`kkj HTTP ${res.status}`);
  const xml = await res.text();
  const err = xml.match(/<Error>([\s\S]*?)<\/Error>/);
  if (err) throw new Error(`kkj error: ${err[1]}`);
  return parseKkjXml(xml);
}

function tag(block, name) {
  const m = block.match(new RegExp(`<${name}>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?</${name}>`));
  return m ? decodeEntities(m[1]).trim() : '';
}

export function parseKkjXml(xml) {
  const items = [];
  const parts = xml.split('<SearchResult>').slice(1);
  for (const raw of parts) {
    const block = raw.slice(0, raw.indexOf('</SearchResult>'));
    const attachments = [];
    for (const a of block.matchAll(/<Attachment>([\s\S]*?)<\/Attachment>/g)) {
      attachments.push({ name: tag(a[1], 'Name'), uri: tag(a[1], 'Uri') });
    }
    items.push({
      key: tag(block, 'Key'),
      url: tag(block, 'ExternalDocumentURI'),
      title: tag(block, 'ProjectName'),
      fetchedAt: tag(block, 'Date'),
      lgCode: tag(block, 'LgCode'),
      pref: tag(block, 'PrefectureName'),
      city: tag(block, 'CityName'),
      org: tag(block, 'OrganizationName'),
      issuedAt: tag(block, 'CftIssueDate'),
      category: tag(block, 'Category'),
      procedure: tag(block, 'ProcedureType'),
      certification: tag(block, 'Certification'),
      description: tag(block, 'ProjectDescription').slice(0, DESC_LIMIT),
      attachments: attachments.slice(0, 5),
    });
  }
  return items;
}

/** 参加資格（入札参加資格者名簿など）の要否を公告文から推定 */
export function detectQualification(text) {
  const t = toHalfWidth(text).replace(/\s+/g, '');
  const noQual = [
    /(入札参加資格|競争入札参加資格|競争参加資格|参加資格者名簿|有資格者名簿)[^。]{0,40}(有無を問わない|有無は問わない|不要|求めない|必要としない|要しない)/,
    /(名簿|資格者名簿)に(登載|登録)されていない(者|事業者)[^。]{0,60}(参加|申込|申請|提出)(できる|が可能|可能|することができる)/,
    /資格を有(しない|していない)(者|事業者)[^。]{0,40}(参加|申込)(できる|可能)/,
    /登録の有無(を|は)問わない/,
  ];
  const concurrent = /(名簿|資格)[^。]{0,40}(登録|登載)されていない[^。]{0,60}(同時|併せて|あわせて|までに)[^。]{0,30}(申請|登録|提出)/;
  const required = [
    /全省庁統一資格/,
    /(入札参加資格|競争入札参加資格|競争参加資格)[^。]{0,40}(を有する|を有している|に登録|の認定|名簿に登載|名簿に登録|を受けている)/,
    /有資格者名簿に(登載|登録)/,
    /資格者名簿に(登載|登録)されている/,
  ];
  if (noQual.some((re) => re.test(t))) return 'none';
  if (concurrent.test(t)) return 'concurrent';
  if (required.some((re) => re.test(t))) return 'required';
  return 'unknown';
}

export const QUAL_LABEL = {
  none: '入札資格なしで応募可',
  unknown: '資格要件の記載なし（要確認）',
  concurrent: '未登録でも同時申請で応募可',
  required: '入札参加資格が必要',
};
const QUAL_POINTS = { none: 15, unknown: 5, concurrent: -3, required: -10 };
export const QUAL_ORDER = { none: 0, unknown: 1, concurrent: 2, required: 3 };

function detectRegionRestriction(text) {
  const t = toHalfWidth(text).replace(/\s+/g, '');
  const m = t.match(/(市内|県内|町内|村内|区内|府内|都内|道内)に(本店|本社|主たる事務所|主たる営業所|事業所|営業所|支店)/) ||
    t.match(/(本店|本社|主たる事務所|事業所)(を|が)(市内|県内|町内|村内|区内|府内|都内|道内)/);
  if (!m) return null;
  const scope = (m[0].match(/市内|県内|町内|村内|区内|府内|都内|道内/) || [''])[0];
  return scope;
}

function detectExperienceRequirement(text) {
  const t = toHalfWidth(text).replace(/\s+/g, '');
  return /(同種|類似|同様)(の)?(業務|事業)[^。]{0,20}実績/.test(t) || /実績を有(する|している)(者|こと)/.test(t);
}

export function classifyProcedure(item) {
  const s = `${item.title} ${item.procedure}`;
  if (/サウンディング/.test(s)) return 'サウンディング（対話・提案）';
  if (/プロポーザル/.test(s)) return 'プロポーザル';
  if (/企画競争|企画提案|コンペ/.test(s)) return '企画競争';
  return item.procedure || '公募';
}

/** 企画提案型の公募かどうか（価格だけで決まる一般競争入札は対象外） */
export function isProposalType(item) {
  const head = `${item.title} ${item.procedure} ${item.description.slice(0, 1500)}`;
  if (/プロポーザル|企画競争|企画提案|サウンディング|コンペ方式/.test(head)) return true;
  return false;
}

export function scoreKkj(item) {
  const body = item.description.slice(0, 4000);
  const fit = applyRulesWeighted(item.title, body, FIT_RULES);
  const ng = applyRulesWeighted(item.title, '', NG_RULES); // 本文の語では減点しない
  const reasons = [...fit.titleLabels, ...fit.bodyLabels.map((l) => `${l}（本文）`)];
  const flags = [];
  let score = fit.score + ng.score;
  if (ng.titleLabels.length) flags.push(...ng.titleLabels.map((l) => `注意: ${l}`));
  if (!isProposalType(item)) {
    score -= 50;
    flags.push('価格競争の入札（企画提案ではない）');
  }

  // 地域
  let region = 'national';
  if (item.lgCode === PROFILE.homePrefCode || item.pref === PROFILE.homePrefName) {
    region = item.city && item.city.includes('北九州') ? 'home-city' : 'home-pref';
  } else if (PROFILE.nearPrefCodes.includes(item.lgCode) || PROFILE.nearPrefNames.includes(item.pref)) {
    region = 'near';
  } else if (item.lgCode) {
    region = 'other';
  }
  const regionPoints = { 'home-city': 30, 'home-pref': 20, near: 12, national: 5, other: 0 }[region];
  score += regionPoints;

  // 地域要件（市内に本店 など）
  const restriction = detectRegionRestriction(item.description);
  if (restriction) {
    const ok =
      (region === 'home-city') ||
      (region === 'home-pref' && restriction === '県内');
    if (!ok) {
      score -= 30;
      flags.push(`地域要件あり（${restriction}に事業所）→ 対象外の可能性`);
    } else {
      reasons.push(`地域要件（${restriction}）を満たす見込み`);
    }
  }

  // 参加資格
  const qual = detectQualification(item.description);
  score += QUAL_POINTS[qual];

  // 実績要件（2026年3月設立のため注意）
  if (detectExperienceRequirement(item.description)) flags.push('同種業務の実績要件あり（個人事業時代の実績で足りるか確認）');

  // 規模感
  const budget = extractBudgetYen(item.description);
  if (budget) {
    if (budget > 30000000) {
      score -= 15;
      flags.push('予算規模が大きい（体制要件に注意）');
    } else if (budget <= 5000000) {
      score += 5;
    }
  }

  if (item.category === '工事') score -= 50;
  if (/オンライン|Web会議|ウェブ会議|リモート|電子メールにより提出|メールで提出/.test(item.description)) {
    if (region === 'national' || region === 'other') reasons.push('遠方でもオンライン対応の記載あり');
    score += 3;
  }

  const th = GRADE.proposal;
  let grade = 'C';
  // A は件名で合うものだけ。本文だけで合うものは最高でも B
  if (fit.titleScore > 0 && score >= th.A) grade = 'A';
  else if (fit.score >= 10 && score >= th.B) grade = 'B';

  return {
    source: 'kkj',
    id: item.key,
    grade,
    score,
    qual,
    region,
    type: classifyProcedure(item),
    title: item.title,
    url: item.url,
    org: item.org,
    pref: item.pref,
    city: item.city,
    issuedAt: item.issuedAt,
    budget,
    deadline: extractDeadlineSnippet(item.description),
    reasons,
    flags,
    attachments: item.attachments,
  };
}

/** 同一案件の重複公告（同じ件名・同じ機関）をまとめる */
export function dedupeKkj(items) {
  const seen = new Set();
  const out = [];
  for (const it of items) {
    const k = `${it.org}|${it.title.replace(/\s+/g, '')}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(it);
  }
  return out;
}
