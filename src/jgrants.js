// Jグランツ（デジタル庁）公開API
// 参考: https://github.com/digital-go-jp/jgrants-mcp-server

import { PROFILE, FIT_RULES, GRADE, SUBSIDY_PURPOSE_RULES, SUBSIDY_PURPOSE_MAX, SUBSIDY_NG_RULES, FOUNDING_REQUIREMENT } from './profile.js';
import { applyRules, applyRulesWeighted, stripHtml } from './util.js';

const JG_API = 'https://api.jgrants-portal.go.jp/exp/v1/public';

// 募集中の補助金を広く拾うための検索語（Jグランツはキーワード必須・2文字以上）
export const JG_KEYWORDS = ['事業', '補助', '支援', '助成', '奨励', 'デジタル', 'DX', 'IT', '創業', '販路', '小規模'];
export const JG_AREAS = ['全国', PROFILE.homePrefName, '九州・沖縄地方'];

export async function listSubsidies({ keyword, area }) {
  const url = new URL(`${JG_API}/subsidies`);
  url.searchParams.set('keyword', keyword);
  url.searchParams.set('sort', 'created_date');
  url.searchParams.set('order', 'DESC');
  url.searchParams.set('acceptance', '1');
  if (area) url.searchParams.set('target_area_search', area);
  const res = await fetch(url, { headers: { 'User-Agent': 'gov-watch/1.0' } });
  if (!res.ok) throw new Error(`jgrants list HTTP ${res.status}`);
  const data = await res.json();
  return data.result || [];
}

export async function getSubsidy(id) {
  const res = await fetch(`${JG_API}/subsidies/id/${encodeURIComponent(id)}`, { headers: { 'User-Agent': 'gov-watch/1.0' } });
  if (!res.ok) throw new Error(`jgrants detail HTTP ${res.status}`);
  const data = await res.json();
  const r = Array.isArray(data.result) ? data.result[0] : data.result;
  if (!r) return null;
  // 添付ファイル（base64）は重いので名前だけ残す
  const names = (arr) => (Array.isArray(arr) ? arr.map((f) => f.name || f.file_name).filter(Boolean) : []);
  return {
    id: r.id,
    title: r.title,
    catch: r.subsidy_catch_phrase,
    detail: stripHtml(r.detail || '').slice(0, 8000),
    usePurpose: r.use_purpose || '',
    industry: r.industry || '',
    area: r.target_area_search || '',
    areaDetail: r.target_area_detail || '',
    employees: r.target_number_of_employees || '',
    rate: r.subsidy_rate || '',
    maxLimit: r.subsidy_max_limit || 0,
    start: r.acceptance_start_datetime,
    end: r.acceptance_end_datetime,
    url: r.front_subsidy_detail_page_url || `https://www.jgrants-portal.go.jp/subsidy/${r.id}`,
    institution: r.institution_name || '',
    files: [...names(r.application_guidelines), ...names(r.outline_of_grant)].slice(0, 5),
  };
}

const MUNI_IN_TITLE = /^[【［\[]?([^\s【】［］\[\]（）()・]{1,8}?(市|町|村|区))[】］\]]?/;

/** 件名が「◯◯市」「【◯◯市】」で始まり、それが北九州市以外なら true */
export function otherMunicipality(title) {
  const m = String(title || '').replace(/^【?(令和|平成)[^】]*】/, '').match(MUNI_IN_TITLE);
  if (!m) return false;
  const name = m[1].replace(/^(福岡県|.{2,3}[都道府県])/, '');
  if (name.length < 2 || /^(都市|市町|町村)$/.test(name)) return false;
  return !name.includes(PROFILE.homeCity.replace('市', ''));
}

// 採択後の手続き用の掲載（新規の募集ではない）
const NOT_NEW_APPLICATION = /交付申請|共同申請|申請練習|実績報告|事前着手|変更申請|事業化状況報告/;

/**
 * 一覧の情報だけで「そもそも応募できない」ものを落とす。
 * 戻り値: null（対象外）または 事前スコア
 */
export function prefilterListItem(it, now = Date.now()) {
  const area = it.target_area_search || '';
  const inArea =
    area.includes('全国') ||
    area.includes(PROFILE.homePrefName) ||
    area.includes('九州・沖縄地方');
  if (!inArea) return null;
  if (otherMunicipality(it.title)) return null;
  if (NOT_NEW_APPLICATION.test(it.title || '')) return null;
  if ((it.target_number_of_employees || '').includes('901名以上')) return null;
  const end = Date.parse(it.acceptance_end_datetime);
  if (Number.isFinite(end) && end < now + 2 * 86400000) return null;
  return applyRules(it.title || '', FIT_RULES).score;
}

export function scoreSubsidy(s, now = Date.now()) {
  const reasons = [];
  const flags = [];

  // 対象地域の詳細（例: 久留米市）
  if (otherMunicipality(s.title)) return { excluded: '他の市町村の補助金' };
  if (s.areaDetail && !/北九州|全域|全国/.test(s.areaDetail) && s.area.includes(PROFILE.homePrefName) && !s.area.includes('全国')) {
    return { excluded: `対象地域が${s.areaDetail}` };
  }
  // 業種の指定があるのに自社の業種が含まれない
  if (s.industry && !PROFILE.industries.some((ind) => s.industry.includes(ind))) {
    return { excluded: `対象業種外（${s.industry.slice(0, 40)}）` };
  }

  const fit = applyRulesWeighted(`${s.title}\n${s.catch || ''}`, s.detail.slice(0, 4000), FIT_RULES);
  const purposeCount = s.usePurpose ? s.usePurpose.split('/').length : 0;
  const purpose = purposeCount > 0 && purposeCount <= SUBSIDY_PURPOSE_MAX ? applyRules(s.usePurpose, SUBSIDY_PURPOSE_RULES) : { score: 0, labels: [] };
  const ng = applyRules(s.title, SUBSIDY_NG_RULES);
  reasons.push(...fit.titleLabels, ...fit.bodyLabels.map((l) => `${l}（本文）`), ...purpose.labels.map((l) => `目的: ${l}`));
  flags.push(...ng.labels.map((l) => `注意: ${l}`));
  if (FOUNDING_REQUIREMENT.test(s.detail)) flags.push('設立・創業からの年数要件あり（2026年3月設立）');
  let score = fit.score + purpose.score + ng.score;

  let region = 'national';
  if (/北九州/.test(s.areaDetail) || /【北九州/.test(s.title)) {
    region = 'home-city';
    score += 20;
  } else if (s.area.includes(PROFILE.homePrefName) && !s.area.includes('全国')) {
    region = 'home-pref';
    score += 15;
  } else if (s.area.includes('九州・沖縄地方') && !s.area.includes('全国')) {
    region = 'near';
    score += 10;
  }

  const end = Date.parse(s.end);
  const daysLeft = Number.isFinite(end) ? Math.floor((end - now) / 86400000) : null;
  if (daysLeft !== null && daysLeft <= 14) flags.push(`締切まで残り${daysLeft}日`);

  const th = GRADE.subsidy;
  let grade = 'C';
  if (fit.titleScore > 0 && score >= th.A) grade = 'A';
  else if (fit.score >= 8 && score >= th.B) grade = 'B';

  return {
    source: 'jgrants',
    id: s.id,
    grade,
    score,
    region,
    title: s.title,
    url: s.url,
    area: s.areaDetail ? `${s.area}（${s.areaDetail}）` : s.area,
    maxLimit: s.maxLimit,
    rate: s.rate,
    end: s.end,
    daysLeft,
    employees: s.employees,
    reasons,
    flags,
    files: s.files,
  };
}
