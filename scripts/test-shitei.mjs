// 指定管理の抽出ルールの簡単なテスト: node scripts/test-shitei.mjs
import assert from 'node:assert/strict';
import { findDates, parsePeriod } from '../src/shitei/jpdate.js';
import { extractTables, extractLinks, pageTitle, htmlToText, decodeBody } from '../src/shitei/html.js';
import { facilitiesFromTables, extractRecruitment, isRecruitText, categorize, estimateNextRecruit } from '../src/shitei/extract.js';

assert.deepEqual(findDates('令和８年３月１日から５月３１日まで').map((d) => d.iso), ['2026-03-01', '2026-05-31']);
assert.deepEqual(findDates('R7.4.1～R12.3.31').map((d) => d.iso), ['2025-04-01', '2030-03-31']);
assert.deepEqual(findDates('2026年12月25日（金）午後5時').map((d) => d.iso), ['2026-12-25']);
assert.deepEqual(findDates('令和元年10月1日').map((d) => d.iso), ['2019-10-01']);
assert.deepEqual(findDates('令和8年12月1日から1月15日').map((d) => d.iso), ['2026-12-01', '2027-01-15']);
assert.deepEqual(parsePeriod('令和9年4月1日から令和14年3月31日まで（5年間）'), { start: '2027-04-01', end: '2032-03-31' });
assert.deepEqual(parsePeriod('令和7年度～令和11年度'), { start: '2025-04-01', end: '2030-03-31' });
assert.deepEqual(parsePeriod('令和9年4月1日から5年間'), { start: '2027-04-01', end: '2032-03-31' });

assert.equal(isRecruitText('北九州市立総合体育館の指定管理者を募集します'), true);
assert.equal(isRecruitText('指定管理者の公募について'), true);
assert.equal(isRecruitText('指定管理者の選定結果について'), false);
assert.equal(isRecruitText('指定管理者制度の運用指針'), false);
assert.equal(isRecruitText('〇〇公園の管理運営者を募集します'), true);

assert.equal(categorize('北九州市立総合体育館'), 'スポーツ');
assert.equal(categorize('中央図書館'), '図書館');
assert.equal(categorize('響灘緑地'), '公園・緑地');
assert.equal(categorize('道の駅むなかた'), '観光・宿泊・物産');
assert.equal(categorize('市民会館'), '文化・ホール');
assert.equal(categorize('〇〇市民センター'), '公民館・コミュニティ');

const listHtml = `<table><tr><th>No</th><th>施設名</th><th>指定管理者</th><th>指定期間</th></tr>
<tr><td>1</td><td>総合体育館</td><td>（公財）北九州市芸術文化振興財団</td><td>令和5年4月1日～令和10年3月31日</td></tr>
<tr><td>2</td><td>市民会館</td><td>株式会社ABC</td><td>R6.4.1～R11.3.31</td></tr>
<tr><td>3</td><td>東公園</td><td>NPO法人みどり</td><td>令和7年度～令和11年度</td></tr></table>`;
const fac = facilitiesFromTables(extractTables(listHtml), 2026);
assert.equal(fac.length, 3);
assert.deepEqual([fac[0].name, fac[0].manager, fac[0].periodEnd, fac[0].category], ['総合体育館', '（公財）北九州市芸術文化振興財団', '2028-03-31', 'スポーツ']);
assert.equal(fac[1].periodEnd, '2029-03-31');
assert.equal(fac[2].periodEnd, '2030-03-31');

const splitHtml = `<table><tr><th>施設の名称</th><th>管理者名</th><th>指定開始日</th><th>指定終了日</th></tr>
<tr><td>青少年の家</td><td>A社</td><td>平成31年4月1日</td><td>令和9年3月31日</td></tr></table>`;
const fac2 = facilitiesFromTables(extractTables(splitHtml), 2026);
assert.deepEqual([fac2[0].name, fac2[0].periodStart, fac2[0].periodEnd], ['青少年の家', '2019-04-01', '2027-03-31']);

const rsHtml = `<table><tr><th>施設名</th><th>指定管理者</th><th>指定期間</th></tr>
<tr><td>A公園</td><td rowspan="2">B共同事業体</td><td rowspan="2">令和6年4月1日～令和11年3月31日</td></tr>
<tr><td>C公園</td></tr></table>`;
const fac3 = facilitiesFromTables(extractTables(rsHtml), 2026);
assert.deepEqual(fac3.map((f) => [f.name, f.manager, f.periodEnd]), [['A公園', 'B共同事業体', '2029-03-31'], ['C公園', 'B共同事業体', '2029-03-31']]);

const recHtml = `<html><head><title>北九州市立〇〇交流センターの指定管理者を募集します｜北九州市</title></head><body>
<h1>北九州市立〇〇交流センターの指定管理者を募集します</h1>
<p>更新日：2026年11月20日</p>
<p>北九州市立〇〇交流センターの指定管理者を次のとおり募集します。カフェスペースの運営を含みます。</p>
<h2>募集説明会</h2><p>令和8年12月10日（木）14時から 申込期限：12月7日</p>
<h2>申請書類の受付期間</h2><p>令和8年12月15日から令和9年1月20日まで</p>
<h2>指定期間</h2><p>令和9年4月1日から令和14年3月31日まで</p>
<a href="/files/youkou.pdf">募集要項（PDF:300KB）</a></body></html>`;
const r = extractRecruitment({ html: recHtml, text: htmlToText(recHtml), title: pageTitle(recHtml), url: 'https://www.city.kitakyushu.lg.jp/x/1.html', refYear: 2026, today: '2026-12-10' });
assert.equal(r.title, '北九州市立〇〇交流センターの指定管理者を募集します');
assert.equal(r.facility, '北九州市立〇〇交流センター');
assert.equal(r.deadline, '2027-01-20');
assert.equal(r.briefing, '2026-12-10');
assert.equal(r.periodEnd, '2032-03-31');
assert.equal(r.updated, '2026-11-20');
assert.equal(r.status, 'open');
assert.equal(r.category, '公民館・コミュニティ');
assert.equal(r.attachments[0].url, 'https://www.city.kitakyushu.lg.jp/files/youkou.pdf');
assert.ok(r.fit.includes('カフェ'));

const links = extractLinks(`<a href="/a.html">指定管理者制度</a><a href='b.html'><img alt="入札・契約"></a><a href="#top">x</a>`, 'https://www.town.x.lg.jp/dir/index.html');
assert.deepEqual(links, [{ url: 'https://www.town.x.lg.jp/a.html', text: '指定管理者制度' }, { url: 'https://www.town.x.lg.jp/dir/b.html', text: '入札・契約' }]);

assert.deepEqual(estimateNextRecruit('2028-03-31'), { from: '2027-06', to: '2027-10' });

// Shift_JIS のデコード（Node の TextDecoder が対応していれば）
const sj = new Uint8Array([0x8e, 0x77, 0x92, 0xe8]); // 指定
try { assert.equal(decodeBody(sj.buffer, 'text/html; charset=Shift_JIS'), '指定'); } catch (e) { console.log('sjis skip', e.message); }
const r2html = `<h1>旧安川邸の指定管理者を募集します</h1><p>現在の指定期間が令和9年3月31日で終了することに伴い公募します。</p><p>指定管理期間 令和9年4月1日から令和14年3月31日（5年間の予定）</p><p>募集要項等の配布 配布期間 令和8年8月6日（木曜日）から令和8年8月24日（月曜日）</p><p>募集説明会 開催日時 令和8年8月17日（月曜日）</p>`;
const r2 = extractRecruitment({ html: r2html, text: htmlToText(r2html), title: pageTitle(r2html), url: 'https://x/', refYear: 2026, today: '2026-12-10' });
assert.deepEqual([r2.deadline, r2.deadlineApprox, r2.periodStart, r2.periodEnd, r2.briefing, r2.status], ['2026-08-24', true, '2027-04-01', '2032-03-31', '2026-08-17', 'closed']);
import('../src/shitei/extract.js').then(({ facilityFromTitle, selectionResult }) => {
  assert.equal(facilityFromTitle('次期指定管理者の募集について（北九州市立西部斎場）'), '北九州市立西部斎場');
  assert.equal(facilityFromTitle('令和6年度 新門司地区スポーツ施設指定管理者候補の選定結果について'), '新門司地区スポーツ施設');
  assert.equal(facilityFromTitle('北九州市立思永中学校温水プールの指定管理者を募集します'), '北九州市立思永中学校温水プール');
  assert.equal(facilityFromTitle('指定管理者の募集予定施設のお知らせ（令和8年度）'), '');
  assert.deepEqual(selectionResult('令和6年度 新門司地区スポーツ施設指定管理者候補の選定結果について', '選定結果\n指定管理者候補者\n株式会社ABCスポーツ\n所在地 北九州市'), { facility: '新門司地区スポーツ施設', manager: '株式会社ABCスポーツ' });
  assert.equal(facilityFromTitle('豊前市公式ホームページ／質問回答豊前市関係人口交流拠点施設(通称 ZigZag)の指定管理者募集'), '豊前市関係人口交流拠点施設(通称 ZigZag)');
  assert.equal(facilityFromTitle('スポーツ施設の指定管理者の募集について'), '');
  assert.equal(facilityFromTitle('豊前市設置施設の指定管理者の募集'), '');
  console.log('all ok');
});
