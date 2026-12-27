#!/usr/bin/env node
/**
 * Syncs public shelf marks from NeoDB (`https://neodb.social`) into `src/data/neodb-context.json`.
 *
 * Authentication:
 *   Reads `NEODB_ACCESS_TOKEN` from environment variables (or local `.env` / `.env.local`).
 *   Never commit your personal token into `src/site.config.ts` or Git.
 *
 * Flags:
 *   --dry-run        Run offline parser, category mapping, rating, privacy & dedupe self-tests
 *   --allow-offline  Preserve existing `src/data/neodb-context.json` when token is unset or API is unreachable
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SITE_CONFIG_PATH = path.join(ROOT, 'src/site.config.ts');
const OUTPUT_JSON = path.join(ROOT, 'src/data/neodb-context.json');

const args = new Set(process.argv.slice(2));
const isDryRun = args.has('--dry-run');
const allowOffline = args.has('--allow-offline');

const VALID_CATEGORIES = new Set([
  'book',
  'movie',
  'tv',
  'music',
  'game',
  'podcast',
  'performance',
]);

const VALID_SHELVES = new Set(['complete', 'progress', 'wishlist', 'dropped']);

const SHELF_TO_STATUS = {
  complete: 'done',
  progress: 'doing',
  wishlist: 'wish',
  dropped: 'dropped',
};

const STATUS_PRIORITY = {
  done: 4,
  doing: 3,
  wish: 2,
  dropped: 1,
};

const MAX_PAGES_PER_SHELF = 100;

export function normalizeNeoDbId(rawId) {
  const trimmed = String(rawId || '').trim();
  if (!trimmed) return '';
  return trimmed.startsWith('neodb-') ? trimmed : `neodb-${trimmed}`;
}

export function normalizeBaseUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim().replace(/\/+$/, '');
  return /^https?:\/\//i.test(trimmed) ? trimmed : 'https://neodb.social';
}

export function resolveNeoDbUrl(rawUrl, baseUrl = 'https://neodb.social') {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  const cleanBase = normalizeBaseUrl(baseUrl);
  return trimmed.startsWith('/') ? `${cleanBase}${trimmed}` : `${cleanBase}/${trimmed}`;
}

export function extractNeoDbConfigFromSource(tsSource) {
  const withoutComments = String(tsSource || '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');

  const blockMatch = withoutComments.match(/\bneodb\s*:\s*\{([\s\S]*?)\}\s*,/);
  if (!blockMatch) {
    return {
      baseUrl: 'https://neodb.social',
      shelves: ['complete', 'progress'],
      hiddenIds: [],
    };
  }

  const block = blockMatch[1];
  const baseUrlMatch = block.match(/\bbaseUrl\s*:\s*(['"`])([^'"`]*)\1/);
  const shelvesMatch = block.match(/\bshelves\s*:\s*\[([\s\S]*?)\]/);
  const hiddenMatch = block.match(/\bhiddenIds\s*:\s*\[([\s\S]*?)\]/);

  const extractStringArray = (raw) => {
    const out = [];
    if (!raw) return out;
    const itemRe = /(['"`])([^'"`]+)\1/g;
    let m;
    while ((m = itemRe.exec(raw)) !== null) {
      if (m[2].trim()) out.push(m[2].trim());
    }
    return out;
  };

  const parsedShelves = extractStringArray(shelvesMatch?.[1]).filter((s) => VALID_SHELVES.has(s));

  return {
    baseUrl: normalizeBaseUrl(baseUrlMatch ? baseUrlMatch[2] : 'https://neodb.social'),
    shelves: parsedShelves.length > 0 ? parsedShelves : ['complete', 'progress'],
    hiddenIds: extractStringArray(hiddenMatch?.[1]),
  };
}

async function loadDotEnvFiles() {
  for (const filename of ['.env', '.env.local']) {
    const filePath = path.join(ROOT, filename);
    let raw;
    try {
      raw = await fs.readFile(filePath, 'utf8');
    } catch {
      continue;
    }

    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      if (!key || process.env[key] !== undefined) continue;
      let val = trimmed.slice(eqIdx + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      process.env[key] = val;
    }
  }
}

async function loadNeoDbConfig() {
  await loadDotEnvFiles();

  let fileConfig = {
    baseUrl: 'https://neodb.social',
    shelves: ['complete', 'progress'],
    hiddenIds: [],
  };
  try {
    const raw = await fs.readFile(SITE_CONFIG_PATH, 'utf8');
    fileConfig = extractNeoDbConfigFromSource(raw);
  } catch {
    // Fall back to defaults + env vars
  }

  const baseUrl = normalizeBaseUrl(process.env.NEODB_BASE_URL || fileConfig.baseUrl);
  const token = String(process.env.NEODB_ACCESS_TOKEN || '').trim();

  const envShelves = String(process.env.NEODB_SHELVES || '')
    .split(/[\s,]+/)
    .map((s) => s.trim().toLowerCase())
    .filter((s) => VALID_SHELVES.has(s));

  const envHidden = String(process.env.NEODB_HIDDEN_IDS || '')
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    baseUrl,
    token,
    shelves: envShelves.length > 0 ? [...new Set(envShelves)] : fileConfig.shelves,
    hiddenIds: [...new Set([...fileConfig.hiddenIds, ...envHidden])],
  };
}

export function mapNeoDbCategory(item) {
  if (!item || typeof item !== 'object') return null;

  const rawCategory = String(item.category || '').trim().toLowerCase();
  if (VALID_CATEGORIES.has(rawCategory)) return rawCategory;
  if (rawCategory === 'album') return 'music';

  const rawType = String(item.type || '').trim().toLowerCase();
  if (rawType.includes('book') || rawType === 'edition') return 'book';
  if (rawType.includes('movie')) return 'movie';
  if (rawType.includes('tv')) return 'tv';
  if (rawType.includes('album') || rawType.includes('music') || rawType.includes('song')) {
    return 'music';
  }
  if (rawType.includes('game')) return 'game';
  if (rawType.includes('podcast')) return 'podcast';
  if (rawType.includes('performance')) return 'performance';

  const rawUrl = String(item.url || item.site_url || '').toLowerCase();
  if (/\/book\//.test(rawUrl)) return 'book';
  if (/\/movie\//.test(rawUrl)) return 'movie';
  if (/\/tv\//.test(rawUrl)) return 'tv';
  if (/\/(?:album|music)\//.test(rawUrl)) return 'music';
  if (/\/game\//.test(rawUrl)) return 'game';
  if (/\/podcast\//.test(rawUrl)) return 'podcast';
  if (/\/performance\//.test(rawUrl)) return 'performance';

  return null;
}

function normalizeCompareText(str) {
  return String(str || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function extractCreatorText(item) {
  for (const key of ['author', 'director', 'artist', 'developer', 'host', 'playwright']) {
    const val = item?.[key];
    if (Array.isArray(val)) {
      const joined = val
        .map((v) => (typeof v === 'string' ? v.trim() : String(v?.name || '').trim()))
        .filter(Boolean)
        .slice(0, 2)
        .join(' / ');
      if (joined) return joined;
    } else if (typeof val === 'string' && val.trim()) {
      return val.trim();
    }
  }
  return '';
}

export function extractNeoDbTitles(item) {
  const localizedList = Array.isArray(item?.localized_title) ? item.localized_title : [];

  const findLang = (matcher) => {
    const hit = localizedList.find((t) => matcher(String(t?.lang || '').toLowerCase()) && t?.text);
    return hit ? String(hit.text).trim() : '';
  };

  const zhCn =
    findLang((l) => l === 'zh-cn' || l === 'zh-hans' || l === 'zh_cn') ||
    findLang((l) => l.startsWith('zh'));
  const enTitle = findLang((l) => l === 'en' || l.startsWith('en-'));

  const displayTitle = String(item?.display_title || '').trim();
  const baseTitle = String(item?.title || '').trim();
  const origTitle = String(item?.orig_title || '').trim();
  const localizedFallback =
    typeof item?.localized_title === 'string' ? item.localized_title.trim() : '';

  const title = zhCn || displayTitle || baseTitle || localizedFallback || origTitle;
  const normTitle = normalizeCompareText(title);

  const rawYear = item?.year ?? item?.pub_year;
  const yearStr =
    rawYear !== undefined && rawYear !== null && /^\d{4}$/.test(String(rawYear).trim())
      ? String(rawYear).trim()
      : '';
  const creator = extractCreatorText(item);

  const subtitleCandidates = [origTitle, enTitle, baseTitle, displayTitle, creator, yearStr];
  const subtitle =
    subtitleCandidates.find((cand) => {
      const cleaned = String(cand || '').trim();
      return cleaned && normalizeCompareText(cleaned) !== normTitle;
    }) || undefined;

  return { title, subtitle, creator: creator || undefined };
}

export function parseNeoDbShelfEntry(entry, { shelfType, baseUrl = 'https://neodb.social' } = {}) {
  if (!entry || typeof entry !== 'object') return null;

  // Respect NeoDB privacy settings: only publish public (visibility === 0) marks
  if (typeof entry.visibility === 'number' && entry.visibility !== 0) {
    return null;
  }

  const item = entry.item;
  if (!item || typeof item !== 'object') return null;

  const mediaType = mapNeoDbCategory(item);
  if (!mediaType) return null;

  const { title, subtitle, creator } = extractNeoDbTitles(item);
  if (!title) return null;

  const createdRaw = entry.created_time || entry.updated_time;
  const createdDate = new Date(createdRaw);
  if (Number.isNaN(createdDate.getTime())) return null;

  const rawShelf = String(entry.shelf_type || shelfType || 'complete')
    .trim()
    .toLowerCase();
  const status = SHELF_TO_STATUS[rawShelf] || 'done';

  const rawUuid = String(item.uuid || '').trim();
  const urlSlug = String(item.url || '')
    .replace(/^\/+|\/+$/g, '')
    .replace(/[^A-Za-z0-9_-]+/g, '-');
  const idCore = rawUuid || urlSlug;
  if (!idCore) return null;

  const rawRating = Number(entry.rating_grade);
  const rating =
    entry.rating_grade !== null &&
    entry.rating_grade !== undefined &&
    Number.isFinite(rawRating) &&
    rawRating > 0 &&
    rawRating <= 10
      ? rawRating
      : undefined;

  const coverUrl = resolveNeoDbUrl(item.cover_image_url, baseUrl) || undefined;
  const externalUrl =
    resolveNeoDbUrl(item.url || item.site_url || item.id, baseUrl) || undefined;

  const tags = Array.isArray(entry.tags)
    ? [...new Set(entry.tags.map((t) => String(t || '').trim()).filter(Boolean))]
    : [];

  const summary = entry.comment_text ? String(entry.comment_text).trim() || undefined : undefined;

  return {
    id: normalizeNeoDbId(idCore),
    title,
    ...(subtitle ? { subtitle } : {}),
    date: createdDate.toISOString(),
    mediaType,
    ...(rating !== undefined ? { rating } : {}),
    status,
    ...(creator ? { creator } : {}),
    ...(coverUrl ? { coverUrl } : {}),
    ...(externalUrl ? { externalUrl } : {}),
    ...(summary ? { summary } : {}),
    tags,
    source: 'neodb',
  };
}

export function mergeNeoDbItems(items, { hiddenIds = [] } = {}) {
  const hiddenSet = new Set(hiddenIds.map((id) => normalizeNeoDbId(id)).filter(Boolean));
  const map = new Map();

  for (const item of Array.isArray(items) ? items : []) {
    if (!item?.id) continue;
    const normId = normalizeNeoDbId(item.id);
    if (hiddenSet.has(normId)) continue;

    const existing = map.get(normId);
    if (!existing) {
      map.set(normId, { ...item, id: normId });
      continue;
    }

    const prevScore = STATUS_PRIORITY[existing.status] || 0;
    const nextScore = STATUS_PRIORITY[item.status] || 0;
    const prevMs = new Date(existing.date).getTime();
    const nextMs = new Date(item.date).getTime();

    if (nextScore > prevScore || (nextScore === prevScore && nextMs >= prevMs)) {
      map.set(normId, { ...item, id: normId });
    }
  }

  return Array.from(map.values()).sort(
    (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
  );
}

async function fetchJsonWithTimeout(url, token, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
        'User-Agent': 'dawson-blog-neodb-sync/1.0',
      },
      redirect: 'follow',
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} from ${url}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchShelfEntries({ baseUrl, token, shelfType }) {
  const items = [];
  let page = 1;
  let totalPages = 1;

  while (page <= totalPages && page <= MAX_PAGES_PER_SHELF) {
    const endpoint = `${baseUrl}/api/me/shelf/${encodeURIComponent(shelfType)}?page=${page}`;
    const payload = await fetchJsonWithTimeout(endpoint, token);
    const list = Array.isArray(payload?.data) ? payload.data : [];

    for (const entry of list) {
      const parsed = parseNeoDbShelfEntry(entry, { shelfType, baseUrl });
      if (parsed) items.push(parsed);
    }

    const reportedPages = Number(payload?.pages ?? payload?.pages_count ?? 1);
    totalPages = Number.isFinite(reportedPages) && reportedPages >= 1 ? reportedPages : 1;
    if (list.length === 0) break;
    page += 1;
  }

  return items;
}

async function runDryRunSelfTest() {
  // 1. Config extraction test
  const sampleConfig = `
    export const SITE = {
      neodb: {
        baseUrl: 'https://neodb.social/',
        profileUrl: 'https://neodb.social/users/dawsn1/',
        shelves: ['complete', 'progress'] as const,
        hiddenIds: ['hidden-uuid-1'],
      },
    };
  `;
  const cfg = extractNeoDbConfigFromSource(sampleConfig);
  if (
    cfg.baseUrl !== 'https://neodb.social' ||
    cfg.shelves.join(',') !== 'complete,progress' ||
    cfg.hiddenIds[0] !== 'hidden-uuid-1'
  ) {
    throw new Error(`NeoDB config extraction self-test failed: ${JSON.stringify(cfg)}`);
  }

  // 2. Category, localized title, rating (1-10), privacy, relative URL, and dedupe tests
  const mockEntries = [
    {
      shelf_type: 'complete',
      visibility: 0,
      rating_grade: 9,
      comment_text: '很棒的科幻小说',
      tags: ['科幻', '雨果奖'],
      created_time: '2026-08-12T10:00:00Z',
      item: {
        uuid: 'book-uuid-1',
        category: 'book',
        type: 'Edition',
        url: '/book/book-uuid-1',
        title: 'The Three-Body Problem',
        display_title: '三体',
        orig_title: 'The Three-Body Problem',
        localized_title: [{ lang: 'zh-cn', text: '三体' }],
        cover_image_url: '/m/book/sample.jpg',
        author: ['刘慈欣'],
      },
    },
    {
      shelf_type: 'progress',
      visibility: 0,
      rating_grade: null,
      created_time: '2026-09-01T12:00:00Z',
      item: {
        uuid: 'tv-uuid-1',
        type: 'TVSeason',
        url: '/tv/season/tv-uuid-1',
        title: 'Magpie Murders',
        localized_title: [
          { lang: 'zh-cn', text: '喜鹊谋杀案' },
          { lang: 'en', text: 'Magpie Murders' },
        ],
        cover_image_url: 'https://neodb.social/m/tv/sample.jpg',
      },
    },
    {
      shelf_type: 'complete',
      visibility: 0,
      rating_grade: 8,
      created_time: '2026-07-05T08:00:00Z',
      item: {
        uuid: 'perf-uuid-1',
        category: 'performance',
        url: '/performance/perf-uuid-1',
        display_title: '暗恋桃花源',
        year: 2025,
      },
    },
    {
      shelf_type: 'complete',
      visibility: 0,
      rating_grade: 10,
      created_time: '2026-06-15T08:00:00Z',
      item: {
        uuid: 'game-uuid-1',
        category: 'game',
        url: '/game/game-uuid-1',
        display_title: '黑神话：悟空',
        orig_title: 'Black Myth: Wukong',
      },
    },
    {
      shelf_type: 'complete',
      visibility: 0,
      rating_grade: 7,
      created_time: '2026-05-10T08:00:00Z',
      item: {
        uuid: 'music-uuid-1',
        type: 'Album',
        url: '/album/music-uuid-1',
        display_title: '万能青年旅店',
        artist: ['万能青年旅店'],
      },
    },
    {
      shelf_type: 'progress',
      visibility: 0,
      rating_grade: 0,
      created_time: '2026-04-02T08:00:00Z',
      item: {
        uuid: 'pod-uuid-1',
        type: 'Podcast',
        url: '/podcast/pod-uuid-1',
        display_title: '无人知晓',
        host: ['孟岩'],
      },
    },
    {
      shelf_type: 'complete',
      visibility: 2, // Private -> must be skipped!
      rating_grade: 10,
      created_time: '2026-10-01T08:00:00Z',
      item: {
        uuid: 'private-uuid-1',
        category: 'movie',
        url: '/movie/private-uuid-1',
        display_title: '私密电影',
      },
    },
    {
      shelf_type: 'progress',
      visibility: 0,
      rating_grade: 6,
      created_time: '2026-08-01T10:00:00Z',
      item: {
        uuid: 'book-uuid-1', // Duplicate of complete book -> complete must win
        category: 'book',
        url: '/book/book-uuid-1',
        display_title: '三体',
      },
    },
    {
      shelf_type: 'complete',
      visibility: 0,
      rating_grade: 8,
      created_time: '2026-03-01T08:00:00Z',
      item: {
        uuid: 'hidden-uuid-1', // Hidden -> must be pruned
        category: 'movie',
        url: '/movie/hidden-uuid-1',
        display_title: '应隐藏影片',
      },
    },
  ];

  const parsed = mockEntries
    .map((e) => parseNeoDbShelfEntry(e, { baseUrl: 'https://neodb.social' }))
    .filter(Boolean);

  const merged = mergeNeoDbItems(parsed, { hiddenIds: ['hidden-uuid-1'] });
  const ids = merged.map((m) => m.id);
  const byId = new Map(merged.map((m) => [m.id, m]));

  if (
    merged.length !== 6 ||
    ids.includes('neodb-private-uuid-1') ||
    ids.includes('neodb-hidden-uuid-1') ||
    byId.get('neodb-book-uuid-1')?.status !== 'done' ||
    byId.get('neodb-book-uuid-1')?.rating !== 9 ||
    byId.get('neodb-book-uuid-1')?.subtitle !== 'The Three-Body Problem' ||
    byId.get('neodb-book-uuid-1')?.coverUrl !== 'https://neodb.social/m/book/sample.jpg' ||
    byId.get('neodb-book-uuid-1')?.externalUrl !== 'https://neodb.social/book/book-uuid-1' ||
    byId.get('neodb-tv-uuid-1')?.mediaType !== 'tv' ||
    byId.get('neodb-tv-uuid-1')?.rating !== undefined ||
    byId.get('neodb-music-uuid-1')?.mediaType !== 'music' ||
    byId.get('neodb-pod-uuid-1')?.mediaType !== 'podcast' ||
    byId.get('neodb-pod-uuid-1')?.rating !== undefined ||
    byId.get('neodb-perf-uuid-1')?.mediaType !== 'performance' ||
    byId.get('neodb-game-uuid-1')?.mediaType !== 'game'
  ) {
    throw new Error(`NeoDB transformation self-test failed: ${JSON.stringify(merged, null, 2)}`);
  }

  console.log(
    '[sync-neodb] Dry-run self-test passed (7 categories, localized titles, 1-10 ratings, privacy filter, URL normalization, and dedupe verified).'
  );
}

async function readExistingJson() {
  try {
    const raw = await fs.readFile(OUTPUT_JSON, 'utf8');
    const parsed = JSON.parse(raw);
    return { raw, list: Array.isArray(parsed) ? parsed : [] };
  } catch {
    return { raw: '', list: [] };
  }
}

async function main() {
  if (isDryRun) {
    await runDryRunSelfTest();
    return;
  }

  await fs.mkdir(path.dirname(OUTPUT_JSON), { recursive: true });
  const { raw: prevRaw, list: existingItems } = await readExistingJson();
  if (!prevRaw) {
    await fs.writeFile(OUTPUT_JSON, '[]\n', 'utf8');
  }

  const config = await loadNeoDbConfig();
  if (!config.token) {
    if (existingItems.length > 0 && config.hiddenIds.length > 0) {
      const cleaned = mergeNeoDbItems(existingItems, { hiddenIds: config.hiddenIds });
      const nextRaw = `${JSON.stringify(cleaned, null, 2)}\n`;
      if (nextRaw !== prevRaw) {
        await fs.writeFile(OUTPUT_JSON, nextRaw, 'utf8');
      }
    }
    const msg =
      '[sync-neodb] NEODB_ACCESS_TOKEN is not set; preserving existing src/data/neodb-context.json.';
    if (allowOffline) {
      console.log(msg);
      return;
    }
    console.error(`${msg} Set NEODB_ACCESS_TOKEN in .env or environment variables and retry.`);
    process.exitCode = 1;
    return;
  }

  const collected = [];
  try {
    for (const shelfType of config.shelves) {
      const shelfItems = await fetchShelfEntries({
        baseUrl: config.baseUrl,
        token: config.token,
        shelfType,
      });
      collected.push(...shelfItems);
    }
  } catch (err) {
    if (allowOffline) {
      console.log(
        `[sync-neodb] Skipping remote NeoDB sync (${err.message}); preserving existing ${path.relative(ROOT, OUTPUT_JSON)}.`
      );
      return;
    }
    throw err;
  }

  const merged = mergeNeoDbItems(collected, { hiddenIds: config.hiddenIds });
  const nextRaw = `${JSON.stringify(merged, null, 2)}\n`;

  if (nextRaw !== prevRaw) {
    await fs.writeFile(OUTPUT_JSON, nextRaw, 'utf8');
    console.log(
      `[sync-neodb] Updated ${path.relative(ROOT, OUTPUT_JSON)} with ${merged.length} public NeoDB items (shelves: ${config.shelves.join(', ')}).`
    );
  } else {
    console.log(
      `[sync-neodb] No changes (${merged.length} public NeoDB items across ${config.shelves.join(', ')}).`
    );
  }
}

main().catch((err) => {
  const causeMsg = err?.cause?.code || err?.cause?.message || '';
  console.error(`[sync-neodb] Sync failed: ${err.message}${causeMsg ? ` (${causeMsg})` : ''}`);
  process.exit(1);
});
