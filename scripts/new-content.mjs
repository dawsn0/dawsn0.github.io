#!/usr/bin/env node
/**
 * Quick CLI generator for creating a new Post, Memo, or Context item locally.
 * Usage:
 *   npm run new:post "Post Title"
 *   npm run new:memo
 *   npm run new:context "Book or Movie Title"
 *   npm run new:podcast "Episode Title" "Show Name"
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const [kind = 'post', rawTitle = '', rawExtra = ''] = process.argv.slice(2);
const now = new Date();
const pad = (n) => String(n).padStart(2, '0');
const dateStamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
const isoLocal = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}:00+08:00`;

function slugify(input, fallback) {
  const s = input
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
  return s || fallback;
}

async function main() {
  if (kind === 'post') {
    const title = rawTitle || `${dateStamp} Post`;
    const slug = slugify(rawTitle, dateStamp);
    const target = path.join(ROOT, 'src/content/posts', slug, 'index.md');
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(
      target,
      `---\ntitle: ${title}\ndate: ${isoLocal}\n---\n\n在这里开始写作...\n`,
      { flag: 'wx' }
    );
    console.log(`Created new post: ${path.relative(ROOT, target)}`);
  } else if (kind === 'memo') {
    const id = `${dateStamp}-${pad(now.getHours())}${pad(now.getMinutes())}`;
    const target = path.join(ROOT, 'src/content/memos', `${id}.md`);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(
      target,
      `---\ndate: ${isoLocal}\ntags:\n  - 日常\nimages: []\n---\n\n记录当下的感受...\n`,
      { flag: 'wx' }
    );
    console.log(`Created new local memo: ${path.relative(ROOT, target)}`);
  } else if (kind === 'context') {
    const title = rawTitle || 'New Context Item';
    const slug = slugify(rawTitle, `context-${dateStamp}`);
    const target = path.join(ROOT, 'src/content/context', `${slug}.md`);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(
      target,
      `---\ntitle: ${title}\ndate: ${isoLocal}\nmediaType: book\nrating: 8.5\nstatus: done\ncreator: 作者 / 导演\nsummary: 简短记录你的体验与想法...\n---\n`,
      { flag: 'wx' }
    );
    console.log(`Created new context item: ${path.relative(ROOT, target)}`);
  } else if (kind === 'podcast') {
    const title = rawTitle || 'New Podcast Episode';
    const show = rawExtra || 'Podcast Show';
    const slug = slugify(`${rawExtra ? `${rawExtra}-` : ''}${rawTitle}`, `podcast-${dateStamp}`);
    const target = path.join(ROOT, 'src/content/context', `${slug}.md`);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(
      target,
      `---\ntitle: ${title}\ndate: ${isoLocal}\nmediaType: podcast\nshow: ${show}\n# episode: EP.01\n# duration: 60m\nrating: 8.5\nstatus: done\n# creator: 主播 / 嘉宾\n# coverUrl: /images/covers/...\n# externalUrl: https://www.xiaoyuzhoufm.com/episode/...\n---\n`,
      { flag: 'wx' }
    );
    console.log(`Created new podcast episode: ${path.relative(ROOT, target)}`);
  } else {
    console.error(`Unknown content type "${kind}". Expected post | memo | context | podcast.`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
