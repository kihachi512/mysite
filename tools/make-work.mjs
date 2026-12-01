#!/usr/bin/env node
/**
 * 短歌の連作から、縦書きの作品ページを作ります。
 *
 *   node tools/make-work.mjs <テキストファイル> [YYYYMMDD] [--zine "掲載誌名" --url "掲載誌のURL"] [--kind 短歌] [--card 7]
 *
 * ページのファイル名は作成日（YYYYMMDD.html）です。日付を省くと今日の日付になります。
 *
 * 連作として扱うのが既定です（ページに「短歌連作」と書き、一覧には 連作「〜」と出します）。
 * 連作ではない作品は --kind 短歌 を付けると、「短歌」とだけ書きます。
 * カード画像に載せる歌は一首目が既定です。--card 7 のように何首目かを指定できます。
 *
 * 例：
 *   node tools/make-work.mjs ~/goniji.txt \
 *     --zine "東京文芸部ZINE vol.2（テーマ「滲」）" --url "https://booth.pm/ja/items/8322103"
 *
 * テキストファイルの書き方（文字コードは UTF-8 でも Shift-JIS でも構いません）:
 *
 *   1行目  連作のタイトル
 *   2行目  作者名
 *   3行目以降  一首につき一行（空行と ＊ だけの行は読み飛ばします）
 *
 * 出力先は apps/frontend/public/works/<YYYYMMDD>.html です。
 * 作成後、sitemap.xml の更新とカード画像の作成は自動で行います。
 * 最後に表示される WORKS の一項目を、index.html に貼り付ければ一覧に並びます。
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = 'https://momongacarnival.com';

const argv = process.argv.slice(2);
const flags = {};
const positional = [];
for (let i = 0; i < argv.length; i += 1) {
  if (argv[i].startsWith('--')) {
    flags[argv[i].slice(2)] = argv[i + 1] ?? '';
    i += 1;
  } else {
    positional.push(argv[i]);
  }
}

const [source, dateArg] = positional;
if (!source) {
  console.error('使い方: node tools/make-work.mjs <テキストファイル> [YYYYMMDD] [--zine 掲載誌名] [--url 掲載誌URL] [--kind 短歌] [--card 何首目]');
  process.exit(1);
}

/* ファイル名は作成日。省略したら今日の日付を使います */
const today = new Date();
const slug = dateArg
  ?? [today.getFullYear(),
      String(today.getMonth() + 1).padStart(2, '0'),
      String(today.getDate()).padStart(2, '0')].join('');

if (!/^\d{8}$/.test(slug)) {
  console.error(`日付は YYYYMMDD の8桁で指定してください（受け取った値: ${slug}）`);
  process.exit(1);
}

/** UTF-8 として読めなければ Shift-JIS とみなします */
function readText(file) {
  const buf = fs.readFileSync(file);
  const utf8 = new TextDecoder('utf-8', { fatal: false }).decode(buf);
  if (!utf8.includes('�')) return utf8;
  return new TextDecoder('shift_jis').decode(buf);
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));

const lines = readText(source).split(/\r?\n/).map((l) => l.trim());
const title = lines[0];
const author = lines[1];
const body = lines.slice(2).filter((l) => l && l !== '＊');
const count = body.length;

if (!title || !author || count === 0) {
  console.error('テキストの形式が違うようです。1行目にタイトル、2行目に作者名、3行目以降に一首ずつ書いてください。');
  process.exit(1);
}

const zine = flags.zine ?? '';
const zineUrl = flags.url ?? '';

/* 連作かどうか。省くと「短歌連作」、--kind 短歌 なら「短歌」とだけ書きます */
const kind = flags.kind ?? '短歌連作';
const isSequence = kind === '短歌連作';

/* 縦書きの本文に出す首数は漢数字にします（例：26 → 二十六） */
function kansuji(n) {
  const digits = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
  if (n < 10) return digits[n];
  if (n < 100) {
    const tens = Math.floor(n / 10);
    const ones = n % 10;
    return `${tens > 1 ? digits[tens] : ''}十${ones ? digits[ones] : ''}`;
  }
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  return `${hundreds > 1 ? digits[hundreds] : ''}百${rest ? kansuji(rest) : ''}`;
}

/* 縦書きの奥付では、年月日の数字を漢数字にします（2026年10月号 → 二〇二六年十月号）。
   vol.2 のような年月日でない数字はそのまま残します */
function kanjiNumbers(text) {
  const digit = ['〇', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
  return text.replace(/\d+(?=[年月日])/g, (n) => (n.length === 4
    ? [...n].map((c) => digit[Number(c)]).join('')
    : Number(n) === 0 ? '〇' : kansuji(Number(n))));
}

const columns = body
  .map((l) => `      <p>${esc(l)}</p>`)
  .join('\n');

const template = fs.readFileSync(path.join(root, 'tools', 'work-template.html'), 'utf8');

const html = template
  .replaceAll('{{TITLE}}', esc(title))
  .replaceAll('{{AUTHOR}}', esc(author))
  .replaceAll('{{SLUG}}', slug)
  .replaceAll('{{KIND}}', esc(kind))
  .replaceAll('{{COUNT_KANJI}}', kansuji(count))
  .replaceAll('{{COUNT}}', String(count))
  .replaceAll('{{SITE}}', SITE)
  .replaceAll('{{COLUMNS}}', columns)
  .replaceAll('{{ZINE}}', esc(zine))
  .replaceAll('{{COLOPHON}}', zine ? `    <p class="colophon">${esc(kanjiNumbers(zine))}寄稿</p>\n` : '')
  .replaceAll('{{ZINE_JSONLD}}', zine
    ? `,\n        "isPartOf": { "@type": "Book", "name": "${esc(zine)}"${zineUrl ? `, "url": "${esc(zineUrl)}"` : ''} }`
    : '')
  .replaceAll('{{ZINE_LINK}}', zineUrl
    ? `<a class="back" href="${esc(zineUrl)}" target="_blank" rel="noopener noreferrer">掲載誌を見る</a>`
    : '<span></span>');

const out = path.join(root, 'apps/frontend/public/works', `${slug}.html`);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, html);

console.log(`作成しました: ${path.relative(root, out)}（${count}首）`);

/* sitemap.xml とカード画像は自動で用意します */
const runTool = (script, args, label) => {
  try {
    const log = execFileSync(process.execPath, [path.join(root, 'tools', script), ...args], { encoding: 'utf8' });
    process.stdout.write(log);
  } catch (e) {
    console.warn(`${label}は自動作成できませんでした。手動で実行してください:`);
    console.warn(`  node tools/${script} ${args.join(' ')}`);
    const detail = (e.stderr ?? e.message ?? '').toString().trim();
    if (detail) console.warn(detail.split('\n').map((l) => `  ${l}`).join('\n'));
  }
};

runTool('make-sitemap.mjs', [], 'sitemap.xml');
runTool('make-card.mjs', flags.card ? [slug, flags.card] : [slug], 'カード画像');

/* 一覧に並べるための一項目を、そのまま貼れる形で出します */
const jsq = (v) => `'${String(v).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
console.log('\nindex.html の WORKS の先頭に、次を貼り付けてください:\n');
console.log(`      {
        year: ${jsq(slug.slice(0, 4))},
        title: ${jsq(`${isSequence ? '連作' : ''}「${title}」${count}首`)},
        venue: ${jsq(zine || 'Web発表')},
        result: '',
        excerpt: '',
        note: '',
        read: ${jsq(`works/${slug}.html`)},
        url: ${jsq(zineUrl)}
      },`);
