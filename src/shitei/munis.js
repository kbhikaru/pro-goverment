// 自治体マスタ（Wikidata の「全国地方公共団体コード」と「公式ウェブサイト」から作る）

import { UA } from './html.js';
import { PROFILE } from '../profile.js';

export const PREFS = [
  '', '北海道', '青森県', '岩手県', '宮城県', '秋田県', '山形県', '福島県', '茨城県', '栃木県', '群馬県',
  '埼玉県', '千葉県', '東京都', '神奈川県', '新潟県', '富山県', '石川県', '福井県', '山梨県', '長野県',
  '岐阜県', '静岡県', '愛知県', '三重県', '滋賀県', '京都府', '大阪府', '兵庫県', '奈良県', '和歌山県',
  '鳥取県', '島根県', '岡山県', '広島県', '山口県', '徳島県', '香川県', '愛媛県', '高知県', '福岡県',
  '佐賀県', '長崎県', '熊本県', '大分県', '宮崎県', '鹿児島県', '沖縄県',
];

/** 巡回の優先度: 0 北九州市 / 1 福岡県内 / 2 九州・沖縄・山口 / 3 その他 */
export function priorityOf(code, name) {
  const pref = code.slice(0, 2);
  if (name === PROFILE.homeCity) return 0;
  if (pref === PROFILE.homePrefCode) return 1;
  if (PROFILE.nearPrefCodes.includes(pref)) return 2;
  return 3;
}

const SPARQL = `SELECT ?item ?code ?label ?site WHERE {
  ?item wdt:P429 ?code; wdt:P856 ?site; rdfs:label ?label.
  FILTER(LANG(?label) = "ja")
  FILTER NOT EXISTS { ?item wdt:P576 ?end }
}`;

/** Wikidata から全国の自治体（都道府県・市区町村）と公式サイトを取る */
export async function fetchMunicipalities() {
  const res = await fetch(`https://query.wikidata.org/sparql?query=${encodeURIComponent(SPARQL)}`, {
    headers: { accept: 'application/sparql-results+json', 'user-agent': UA },
  });
  if (!res.ok) throw new Error(`Wikidata ${res.status}`);
  const json = await res.json();
  const byCode = new Map();
  for (const b of json.results.bindings) {
    const code = String(b.code.value).trim();
    const name = String(b.label.value).trim();
    const site = String(b.site.value).trim();
    if (!/^\d{6}$/.test(code)) continue;
    const pref = Number(code.slice(0, 2));
    if (!(pref >= 1 && pref <= 47)) continue;
    if (!/(都|道|府|県|市|町|村|区)$/.test(name)) continue;
    // 政令市の行政区（東京23区以外の「区」）は市のサイトに含まれるので除く
    if (/区$/.test(name) && pref !== 13) continue;
    if (!/^https?:\/\//.test(site)) continue;
    const cur = byCode.get(code);
    const score = (u) => (/\.lg\.jp/.test(u) ? 2 : 0) + (/^https:/.test(u) ? 1 : 0);
    if (!cur || score(site) > score(cur.url)) {
      byCode.set(code, { code, name, prefCode: code.slice(0, 2), prefName: PREFS[pref], url: site, priority: priorityOf(code, name) });
    }
  }
  return [...byCode.values()];
}
