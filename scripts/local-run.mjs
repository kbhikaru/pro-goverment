// ローカルで本物のAPIを叩いて判定結果とメール本文を確認するためのスクリプト
// 使い方: node scripts/local-run.mjs [出力先ディレクトリ] [回数]
import { writeFileSync, mkdirSync } from 'node:fs';
import { collect, sendDigest } from '../src/index.js';

const outDir = process.argv[2] || './out';
const runs = Number(process.argv[3] || 1);
mkdirSync(outDir, { recursive: true });

const store = new Map();
const env = {
  MAIL_FROM: 'noreply@mail.kikkake.group',
  MAIL_TO: 'test@example.com',
  STATE: {
    async get(k, type) { const v = store.get(k); return v == null ? null : type === 'json' ? JSON.parse(v) : v; },
    async put(k, v) { store.set(k, v); },
  },
  EMAIL: {
    async send(msg) {
      writeFileSync(`${outDir}/digest.html`, msg.html);
      writeFileSync(`${outDir}/digest.txt`, `${msg.subject}\n\n${msg.text}`);
      console.log('MAIL subject:', msg.subject);
    },
  },
};

let last;
for (let i = 0; i < runs; i++) {
  last = await collect(env, { log: (s) => console.log(s), lookbackDays: Number(process.env.LOOKBACK || 3) });
  console.log('stats', JSON.stringify(last.stats));
}
console.log(JSON.stringify(await sendDigest(env, { ...last, force: true })));
