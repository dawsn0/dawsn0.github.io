#!/usr/bin/env node
/**
 * Syncs original posts (`ORIGINAL_POST`) from Jike (即刻) into `src/data/jike-memos.json`
 * with incremental historical archiving.
 *
 * Channels:
 *   1. Primary: Jike mobile web public profile (`https://m.okjike.com/users/<uid>`) `__NEXT_DATA__` SSR payload
 *   2. Fallback: Optional RSS / RSSHub feed (`SITE.jike.rssUrl` or `JIKE_RSS_URL`)
 *
 * Flags:
 *   --dry-run        Run parser, repost filter, RSS fallback, and incremental merge self-tests
 *   --allow-offline  Preserve existing `src/data/jike-memos.json` if remote endpoints are unreachable
 *   --import <file>  Backfill & merge historical posts exported from Jike web API (`personalUpdate/single`)
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SITE_CONFIG_PATH = path.join(ROOT, 'src/site.config.ts');
const OUTPUT_JSON = path.join(ROOT, 'src/data/jike-memos.json');

const argv = process.argv.slice(2);
const args = new Set(argv);
const isDryRun = args.has('--dry-run');
const allowOffline = args.has('--allow-offline');

function resolveImportArg(list) {
  for (let i = 0; i < list.length; i += 1) {
    const token = list[i];
    if (token === '--import' && list[i + 1]) {
      return list[i + 1];
    }
    if (token.startsWith('--import=')) {
      return token.slice('--import='.length);
    }
  }
  return '';
}

const importFileArg = resolveImportArg(argv);

const BROWSER_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';

export function resolveJikeUserId(input) {
  const trimmed = String(input || '').trim();
  if (!trimmed) return '';
  const webMatch = trimmed.match(/okjike\.com\/(?:u|users)\/([A-Za-z0-9_-]+)/i);
  if (webMatch) return webMatch[1];
  const rssMatch = trimmed.match(/\/jike\/user\/([A-Za-z0-9_-]+)/i);
  if (rssMatch) return rssMatch[1];
  return trimmed.replace(/^\/+|\/+$/g, '');
}

export function normalizeMemoId(rawId) {
  const trimmed = String(rawId || '').trim();
  if (!trimmed) return '';
  return trimmed.startsWith('jike-') ? trimmed : `jike-${trimmed}`;
}

export function extractJikeConfigFromSource(tsSource) {
  const withoutComments = String(tsSource || '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');

  const blockMatch = withoutComments.match(/\bjike\s*:\s*\{([\s\S]*?)\}\s*,/);
  if (!blockMatch) {
    return { userId: '', rssUrl: '', hiddenIds: [] };
  }

  const block = blockMatch[1];
  const userIdMatch = block.match(/\buserId\s*:\s*(['"`])([^'"`]*)\1/);
  const rssUrlMatch = block.match(/\brssUrl\s*:\s*(['"`])([^'"`]*)\1/);
  const hiddenMatch = block.match(/\bhiddenIds\s*:\s*\[([\s\S]*?)\]/);

  const hiddenIds = [];
  if (hiddenMatch) {
    const itemRe = /(['"`])([^'"`]+)\1/g;
    let m;
    while ((m = itemRe.exec(hiddenMatch[1])) !== null) {
      if (m[2].trim()) hiddenIds.push(m[2].trim());
    }
  }

  return {
    userId: userIdMatch ? userIdMatch[2].trim() : '',
    rssUrl: rssUrlMatch ? rssUrlMatch[2].trim() : '',
    hiddenIds,
  };
}

async function loadJikeConfig() {
  let fileConfig = { userId: '', rssUrl: '', hiddenIds: [] };
  try {
    const raw = await fs.readFile(SITE_CONFIG_PATH, 'utf8');
    fileConfig = extractJikeConfigFromSource(raw);
  } catch {
    // Ignore missing config file and rely on env vars
  }

  const rawUser = process.env.JIKE_USER_ID || fileConfig.userId || '';
  const rssUrl = (process.env.JIKE_RSS_URL || fileConfig.rssUrl || '').trim();
  const userId = resolveJikeUserId(rawUser);

  const envHidden = (process.env.JIKE_HIDDEN_IDS || '')
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    userId,
    rssUrl,
    hiddenIds: [...new Set([...fileConfig.hiddenIds, ...envHidden])],
  };
}

function normalizeMediaUrl(url) {
  const trimmed = String(url || '').trim();
  if (!trimmed) return '';
  if (
    /^http:\/\/[^/]*(?:ruguoapp\.com|okjike\.com|jellow\.site|music\.126\.net|xiaoyuzhoufm\.com|hdslb\.com|qpic\.cn)\//i.test(
      trimmed
    )
  ) {
    return trimmed.replace(/^http:\/\//i, 'https://');
  }
  return /^https?:\/\//i.test(trimmed) ? trimmed : '';
}

const KNOWN_LINK_SOURCES = [
  [/(?:^|\.)xiaoyuzhoufm\.com$/i, '小宇宙'],
  [/(?:^|\.)(?:163cn\.tv|music\.163\.com)$/i, '网易云音乐'],
  [/(?:^|\.)(?:bilibili\.com|b23\.tv)$/i, 'Bilibili'],
  [/(?:^|\.)douban\.com$/i, '豆瓣'],
  [/(?:^|\.)github\.com$/i, 'GitHub'],
  [/(?:^|\.)mp\.weixin\.qq\.com$/i, '微信公众号'],
];

function safeHostname(url) {
  try {
    const host = new URL(url).hostname.replace(/^www\./i, '');
    for (const [pattern, label] of KNOWN_LINK_SOURCES) {
      if (pattern.test(host)) return label;
    }
    return host;
  } catch {
    return '外部链接';
  }
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function decodeXmlEntities(str) {
  return String(str || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function sanitizeHtml(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?>[\s\S]*?<\/style>/gi, '')
    .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
}

/**
 * Extract inline `#标签` or `#话题#` without matching URL fragments
 */
export function extractInlineHashtags(text) {
  const tags = new Set();
  const cleaned = String(text || '').replace(
    /(^|\s)#([\p{L}\p{N}_-]{1,24})#?(?=\s|$|[，。！？、,.!?;；:：])/gu,
    (_full, prefix, tag) => {
      tags.add(tag);
      return prefix;
    }
  );
  return {
    inlineTags: [...tags],
    textWithoutTags: cleaned.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim(),
  };
}

function renderJikePlainTextToHtml(text, urlsInText = []) {
  const trimmed = String(text || '').trim();
  if (!trimmed) return '';

  const urlMap = new Map();
  if (Array.isArray(urlsInText)) {
    for (const item of urlsInText) {
      if (item?.url) {
        urlMap.set(String(item.url).trim(), {
          href: String(item.originalUrl || item.url).trim(),
          title: String(item.title || item.originalUrl || item.url).trim(),
        });
      }
    }
  }

  const linkifyLine = (line) => {
    const urlRegex = /https?:\/\/[^\s<>"')]+/gi;
    let result = '';
    let lastIdx = 0;
    let match;
    while ((match = urlRegex.exec(line)) !== null) {
      result += escapeHtml(line.slice(lastIdx, match.index));
      const rawUrl = match[0];
      const mapped = urlMap.get(rawUrl);
      const href = mapped ? mapped.href : rawUrl;
      const label = mapped ? mapped.title : rawUrl;
      result += `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>`;
      lastIdx = match.index + rawUrl.length;
    }
    result += escapeHtml(line.slice(lastIdx));
    return result;
  };

  return trimmed
    .split(/\n{2,}/)
    .map((para) => {
      const inner = para
        .trim()
        .split('\n')
        .map((line) => linkifyLine(line))
        .join('<br />');
      return inner ? `<p>${inner}</p>` : '';
    })
    .filter(Boolean)
    .join('\n');
}

function buildPlainTextSummary(text, urlsInText = []) {
  let out = String(text || '');
  if (Array.isArray(urlsInText)) {
    for (const item of urlsInText) {
      if (item?.url && item?.title) {
        out = out.split(String(item.url)).join(String(item.title));
      }
    }
  }
  return out.replace(/\s+/g, ' ').trim();
}

const PRIVATE_TOPIC_IDS = new Set(['5be41ae2a666dd00172d6072']); // 即刻悄悄话（仅自己和@的人可见）

export function parseJikePostToMemo(post) {
  if (!post || post.type !== 'ORIGINAL_POST') return null;
  if (post.topic?.id && PRIVATE_TOPIC_IDS.has(String(post.topic.id))) return null;
  if (String(post.topic?.content || '').trim() === '即刻悄悄话') return null;

  const postId = String(post.id || '').trim();
  if (!postId) return null;

  const createdDate = new Date(post.createdAt);
  if (Number.isNaN(createdDate.getTime())) return null;

  const rawContent = String(post.content || '').replace(/\r\n/g, '\n').trim();
  const { inlineTags, textWithoutTags } = extractInlineHashtags(rawContent);

  const topicTag = post.topic?.content ? String(post.topic.content).trim() : '';
  const tags = [...new Set([...(topicTag ? [topicTag] : []), ...inlineTags])];

  const rawPictures = Array.isArray(post.pictures) ? post.pictures : [];
  const images = [
    ...new Set(
      rawPictures
        .map((pic) =>
          normalizeMediaUrl(
            typeof pic === 'string'
              ? pic
              : pic?.picUrl || pic?.largePicUrl || pic?.middlePicUrl || pic?.thumbnailUrl
          )
        )
        .filter(Boolean)
    ),
  ];

  let linkCard;
  if (post.linkInfo) {
    const rawLink = String(post.linkInfo.originalLinkUrl || post.linkInfo.linkUrl || '').trim();
    if (/^https?:\/\//i.test(rawLink)) {
      const cover = normalizeMediaUrl(
        post.linkInfo.pictureUrl ||
          post.linkInfo.audio?.image?.picUrl ||
          post.linkInfo.video?.image?.picUrl ||
          ''
      );
      const desc = post.linkInfo.abstract ? String(post.linkInfo.abstract).trim() : '';
      linkCard = {
        title: String(post.linkInfo.title || rawLink).trim(),
        url: rawLink,
        ...(desc ? { desc } : {}),
        source: String(post.linkInfo.source || safeHostname(rawLink)).trim(),
        ...(cover ? { cover } : {}),
      };
    }
  }

  const urlsInText = Array.isArray(post.urlsInText) ? post.urlsInText : [];
  const html = renderJikePlainTextToHtml(textWithoutTags, urlsInText);
  const plainText =
    buildPlainTextSummary(textWithoutTags, urlsInText) ||
    (linkCard ? linkCard.title : images.length > 0 ? '分享图片' : '');

  return {
    id: `jike-${postId}`,
    externalUrl: `https://web.okjike.com/originalPost/${postId}`,
    date: createdDate.toISOString(),
    tags,
    images,
    ...(linkCard ? { linkCard } : {}),
    html,
    plainText,
    source: 'jike',
  };
}

function findPostsArrayInNextData(nextData) {
  const pageProps = nextData?.props?.pageProps;
  if (!pageProps || typeof pageProps !== 'object') return null;
  if (Array.isArray(pageProps.posts)) return pageProps.posts;
  if (Array.isArray(pageProps.data?.posts)) return pageProps.data.posts;
  if (Array.isArray(pageProps.initialState?.posts)) return pageProps.initialState.posts;
  return null;
}

export function parseNextDataHtmlToMemos(html) {
  const match = String(html || '').match(
    /<script\b[^>]*\bid=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i
  );
  if (!match) {
    throw new Error('Missing __NEXT_DATA__ script payload in Jike profile HTML');
  }

  const nextData = JSON.parse(match[1]);
  const rawPosts = findPostsArrayInNextData(nextData);
  if (!rawPosts) {
    throw new Error('Missing pageProps.posts array in Jike __NEXT_DATA__');
  }

  const rawTimestamps = rawPosts
    .map((p) => (p?.createdAt ? new Date(p.createdAt).getTime() : Number.NaN))
    .filter((ms) => Number.isFinite(ms));

  const windowFloorMs =
    rawTimestamps.length >= 2 ? Math.min(...rawTimestamps) : Number.NaN;

  const memos = rawPosts.map((post) => parseJikePostToMemo(post)).filter(Boolean);

  return {
    memos,
    isAuthoritativeWindow: rawTimestamps.length >= 2,
    windowFloorMs,
  };
}

function extractXmlTag(block, tagName) {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, 'i');
  const m = block.match(re);
  return m ? decodeXmlEntities(m[1]).trim() : '';
}

function extractAllXmlTags(block, tagName) {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, 'gi');
  const results = [];
  let m;
  while ((m = re.exec(block)) !== null) {
    const val = decodeXmlEntities(m[1]).trim();
    if (val) results.push(val);
  }
  return results;
}

export function parseRssXmlToMemos(xml) {
  const rawXml = String(xml || '');
  const itemBlocks = [];
  const itemRe = /<(?:item|entry)\b[^>]*>([\s\S]*?)<\/(?:item|entry)>/gi;
  let m;
  while ((m = itemRe.exec(rawXml)) !== null) {
    itemBlocks.push(m[1]);
  }

  if (itemBlocks.length === 0 && !/<(?:rss|feed)\b/i.test(rawXml)) {
    throw new Error('Invalid RSS/Atom XML payload');
  }

  const memos = [];
  for (const block of itemBlocks) {
    const title = extractXmlTag(block, 'title');
    let link = extractXmlTag(block, 'link');
    if (!link) {
      const atomLinkMatch = block.match(/<link\b[^>]*\bhref=["']([^"']+)["'][^>]*\/?>/i);
      if (atomLinkMatch) link = decodeXmlEntities(atomLinkMatch[1]).trim();
    }
    const guid = extractXmlTag(block, 'guid') || extractXmlTag(block, 'id') || link;
    const rawDate =
      extractXmlTag(block, 'pubDate') ||
      extractXmlTag(block, 'published') ||
      extractXmlTag(block, 'updated');
    const rawDesc =
      extractXmlTag(block, 'content:encoded') ||
      extractXmlTag(block, 'description') ||
      extractXmlTag(block, 'content') ||
      extractXmlTag(block, 'summary');

    // Skip reposts in RSSHub / Jike RSS feeds
    if (
      /\/reposts?\//i.test(link) ||
      /\/reposts?\//i.test(guid) ||
      /rsshub-quote/i.test(rawDesc) ||
      /^转发(?:了|动态)/u.test(title)
    ) {
      continue;
    }

    const postIdMatch =
      link.match(/(?:originalPosts?|posts)\/([A-Za-z0-9_-]+)/i) ||
      guid.match(/(?:originalPosts?|posts)\/([A-Za-z0-9_-]+)/i);

    const fallbackSlug = (guid || link || rawDate)
      .replace(/^https?:\/\//i, '')
      .replace(/[^A-Za-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(-36);

    const postId = postIdMatch ? postIdMatch[1] : fallbackSlug;
    if (!postId) continue;

    const pubDate = rawDate ? new Date(rawDate) : new Date();
    if (Number.isNaN(pubDate.getTime())) continue;

    // Extract images from description HTML
    const images = [];
    let bodyHtml = sanitizeHtml(rawDesc).replace(
      /<img\b[^>]*?\bsrc=["']([^"']+)["'][^>]*\/?>/gi,
      (_imgTag, src) => {
        const normalized = normalizeMediaUrl(decodeXmlEntities(src));
        if (normalized) images.push(normalized);
        return '';
      }
    );

    // Strip leading/trailing <br> left behind after removing <img>
    bodyHtml = bodyHtml
      .replace(/(?:<br\s*\/?>|\s)+$/gi, '')
      .replace(/^(?:<br\s*\/?>|\s)+/gi, '')
      .trim();

    const textOnly = decodeXmlEntities(
      bodyHtml
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/p>/gi, '\n\n')
        .replace(/<[^>]+>/g, '')
    ).trim();

    const { inlineTags, textWithoutTags } = extractInlineHashtags(textOnly);
    const categoryTags = extractAllXmlTags(block, 'category').filter(
      (c) => c.toLowerCase() !== 'jike' && c.toLowerCase() !== 'memo'
    );
    const tags = [...new Set([...categoryTags, ...inlineTags])];

    const finalHtml = bodyHtml
      ? /<(?:p|div|ul|ol|blockquote)\b/i.test(bodyHtml)
        ? bodyHtml
        : renderJikePlainTextToHtml(textWithoutTags)
      : '';
    const plainText =
      textWithoutTags.replace(/\s+/g, ' ').trim() ||
      title.replace(/\s+/g, ' ').trim() ||
      (images.length > 0 ? '分享图片' : '');

    const externalUrl = postIdMatch
      ? `https://web.okjike.com/originalPost/${postId}`
      : /^https?:\/\//i.test(link)
        ? link
        : undefined;

    memos.push({
      id: `jike-${postId}`,
      ...(externalUrl ? { externalUrl } : {}),
      date: pubDate.toISOString(),
      tags,
      images: [...new Set(images)],
      html: finalHtml,
      plainText,
      source: 'jike',
    });
  }

  return {
    memos,
    isAuthoritativeWindow: false,
    windowFloorMs: Number.NaN,
  };
}

export function mergeIncrementalMemos(
  existingMemos,
  incomingMemos,
  { isAuthoritativeWindow = false, windowFloorMs = Number.NaN, hiddenIds = [] } = {}
) {
  const hiddenSet = new Set(hiddenIds.map((id) => normalizeMemoId(id)).filter(Boolean));
  const incomingMap = new Map();
  for (const memo of incomingMemos) {
    if (memo?.id && !hiddenSet.has(memo.id)) {
      incomingMap.set(memo.id, memo);
    }
  }

  const mergedMap = new Map();

  for (const prev of Array.isArray(existingMemos) ? existingMemos : []) {
    if (!prev?.id) continue;
    const normId = normalizeMemoId(prev.id);
    if (hiddenSet.has(normId)) continue;

    // Fresh incoming entry overrides previous snapshot
    if (incomingMap.has(normId)) continue;

    // If within the authoritative live window on Jike profile and missing -> deleted/hidden on Jike
    if (isAuthoritativeWindow && Number.isFinite(windowFloorMs)) {
      const prevMs = new Date(prev.date).getTime();
      if (Number.isFinite(prevMs) && prevMs > windowFloorMs) {
        continue;
      }
    }

    mergedMap.set(normId, { ...prev, id: normId, source: 'jike' });
  }

  for (const [id, memo] of incomingMap.entries()) {
    mergedMap.set(id, memo);
  }

  return Array.from(mergedMap.values()).sort(
    (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
  );
}

async function fetchTextWithTimeout(url, headers = {}, timeoutMs = 12000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': BROWSER_UA,
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
        ...headers,
      },
      redirect: 'follow',
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} from ${url}`);
    }
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchRemoteJikeMemos({ userId, rssUrl }) {
  const errors = [];

  if (userId) {
    const profileUrl = `https://m.okjike.com/users/${encodeURIComponent(userId)}`;
    try {
      const html = await fetchTextWithTimeout(profileUrl, {
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      });
      const parsed = parseNextDataHtmlToMemos(html);
      return { ...parsed, channel: `m.okjike.com (${userId})` };
    } catch (err) {
      errors.push(`Primary Jike web fetch failed: ${err.message}`);
    }
  }

  if (rssUrl) {
    try {
      const xml = await fetchTextWithTimeout(rssUrl, {
        Accept: 'application/rss+xml,application/atom+xml,application/xml,text/xml;q=0.9,*/*;q=0.8',
      });
      const parsed = parseRssXmlToMemos(xml);
      return { ...parsed, channel: `RSS fallback (${rssUrl})` };
    } catch (err) {
      errors.push(`RSS fallback fetch failed: ${err.message}`);
    }
  }

  throw new Error(errors.join(' | ') || 'No valid Jike source configured');
}

async function runDryRunSelfTest() {
  // 1. Config extraction & URL resolution test
  const sampleConfig = `
    export const SITE = {
      /** Example comment with userId: 'should-ignore' */
      jike: {
        userId: 'https://web.okjike.com/u/4DDA0425-DEMO-USER',
        rssUrl: 'https://rsshub.example.com/jike/user/4DDA0425-DEMO-USER',
        hiddenIds: ['hidden-post-1'],
      },
    };
  `;
  const extracted = extractJikeConfigFromSource(sampleConfig);
  const uid = resolveJikeUserId(extracted.userId);
  if (uid !== '4DDA0425-DEMO-USER' || extracted.hiddenIds[0] !== 'hidden-post-1') {
    throw new Error(`Config parser self-test failed: ${JSON.stringify({ extracted, uid })}`);
  }

  // 2. Jike __NEXT_DATA__ parsing (ORIGINAL_POST vs REPOST, topic, pictures, linkInfo, urlsInText)
  const mockNextPayload = {
    props: {
      pageProps: {
        posts: [
          {
            id: '676b9002',
            type: 'ORIGINAL_POST',
            createdAt: '2026-12-25T11:30:00.000Z',
            content: '傍晚散步听完了这期播客，晚风很舒服 https://jike.city/ep12 #散步 #思考#',
            topic: { content: '播客俱乐部' },
            urlsInText: [
              {
                url: 'https://jike.city/ep12',
                originalUrl: 'https://www.xiaoyuzhoufm.com/episode/12',
                title: '无人知晓 EP.12',
              },
            ],
            pictures: [
              { picUrl: 'http://cdnv2.ruguoapp.com/Fwalk1.jpg' },
              { largePicUrl: 'https://cdnv2.ruguoapp.com/Fsunset2.png' },
            ],
            linkInfo: {
              title: '无人知晓 EP.12 — 城市晚风',
              originalLinkUrl: 'https://www.xiaoyuzhoufm.com/episode/12',
              abstract: '关于冬夜散步与独处的对话。',
              source: '小宇宙播客',
              pictureUrl: 'http://cdnv2.ruguoapp.com/Fcover.jpg',
            },
          },
          {
            id: '676b8500',
            type: 'REPOST',
            createdAt: '2026-12-24T08:00:00.000Z',
            content: '转发一条别人的动态（应被自动过滤）',
          },
          {
            id: '676b8001',
            type: 'ORIGINAL_POST',
            createdAt: '2026-12-20T09:00:00.000Z',
            content: '窗口最旧的一条基准动态',
          },
        ],
      },
    },
  };

  const mockHtml = `<!doctype html><html><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(
    mockNextPayload
  )}</script></body></html>`;
  const webParsed = parseNextDataHtmlToMemos(mockHtml);

  if (webParsed.memos.length !== 2) {
    throw new Error(`Expected REPOST to be filtered out (got ${webParsed.memos.length} memos)`);
  }
  const first = webParsed.memos[0];
  if (
    first.id !== 'jike-676b9002' ||
    first.images.length !== 2 ||
    !first.images[0].startsWith('https://') ||
    !first.tags.includes('播客俱乐部') ||
    !first.tags.includes('散步') ||
    !first.tags.includes('思考') ||
    first.linkCard?.url !== 'https://www.xiaoyuzhoufm.com/episode/12' ||
    !first.html.includes('https://www.xiaoyuzhoufm.com/episode/12')
  ) {
    throw new Error(`Primary Jike post transformation failed: ${JSON.stringify(first)}`);
  }

  // 3. RSS fallback parser & ID alignment test
  const mockRss = `<?xml version="1.0" encoding="UTF-8"?>
    <rss version="2.0">
      <channel>
        <item>
          <title><![CDATA[傍晚散步听完了这期播客]]></title>
          <description><![CDATA[傍晚散步听完了这期播客 #散步<br><img src="https://cdnv2.ruguoapp.com/Fwalk1.jpg">]]></description>
          <pubDate>Fri, 25 Dec 2026 11:30:00 GMT</pubDate>
          <guid>https://m.okjike.com/originalPosts/676b9002</guid>
          <link>https://m.okjike.com/originalPosts/676b9002</link>
          <category>播客俱乐部</category>
        </item>
        <item>
          <title><![CDATA[转发了动态]]></title>
          <description><![CDATA[转发评论<div class="rsshub-quote">原帖</div>]]></description>
          <pubDate>Thu, 24 Dec 2026 08:00:00 GMT</pubDate>
          <link>https://m.okjike.com/reposts/676b8500</link>
        </item>
      </channel>
    </rss>`;
  const rssParsed = parseRssXmlToMemos(mockRss);
  if (rssParsed.memos.length !== 1 || rssParsed.memos[0].id !== 'jike-676b9002') {
    throw new Error(`RSS fallback ID alignment or repost filtering failed: ${JSON.stringify(rssParsed)}`);
  }

  // 4. Incremental archive merge + recent window deletion alignment + hiddenIds test
  const existingArchive = [
    {
      id: 'jike-deleted-recent',
      date: '2026-12-23T12:00:00.000Z', // Inside [2026-12-20, 2026-12-25] window -> should be pruned!
      tags: [],
      images: [],
      html: '<p>已在即刻删除的近期动态</p>',
      plainText: '已在即刻删除的近期动态',
      source: 'jike',
    },
    {
      id: 'jike-archived-old',
      date: '2026-10-01T10:00:00.000Z', // Older than 2026-12-20 window -> MUST be preserved!
      tags: ['旧时光'],
      images: [],
      html: '<p>早期历史动态</p>',
      plainText: '早期历史动态',
      source: 'jike',
    },
    {
      id: 'jike-hidden-old',
      date: '2026-09-15T10:00:00.000Z', // Listed in hiddenIds -> should be excluded
      tags: [],
      images: [],
      html: '<p>手动隐藏</p>',
      plainText: '手动隐藏',
      source: 'jike',
    },
  ];

  const merged = mergeIncrementalMemos(existingArchive, webParsed.memos, {
    isAuthoritativeWindow: webParsed.isAuthoritativeWindow,
    windowFloorMs: webParsed.windowFloorMs,
    hiddenIds: ['hidden-old'],
  });

  const mergedIds = merged.map((m) => m.id);
  if (
    !mergedIds.includes('jike-676b9002') ||
    !mergedIds.includes('jike-676b8001') ||
    !mergedIds.includes('jike-archived-old') ||
    mergedIds.includes('jike-deleted-recent') ||
    mergedIds.includes('jike-hidden-old')
  ) {
    throw new Error(`Incremental merge self-test failed: ${JSON.stringify(mergedIds)}`);
  }

  // 5. Historical JSON import payload test
  const imported = parseImportedJikePayload({
    data: mockNextPayload.props.pageProps.posts,
  });
  if (imported.memos.length !== 2 || imported.typeCounts.ORIGINAL_POST !== 2 || imported.typeCounts.REPOST !== 1) {
    throw new Error(`Import payload self-test failed: ${JSON.stringify(imported)}`);
  }

  console.log(
    '[sync-memos] Dry-run self-test passed (__NEXT_DATA__ parser, REPOST filter, RSSHub fallback ID alignment, incremental archive merge, and historical import verified).'
  );
}

export function parseImportedJikePayload(payload) {
  const rawList = Array.isArray(payload)
    ? payload
    : Array.isArray(payload?.data)
      ? payload.data
      : Array.isArray(payload?.posts)
        ? payload.posts
        : null;

  if (!rawList) {
    throw new Error('Imported JSON must be an array of Jike posts or an object with a `data`/`posts` array.');
  }

  const typeCounts = {};
  const memos = [];

  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const typeKey = String(item.type || (item.source === 'jike' ? 'NORMALIZED_MEMO' : 'UNKNOWN'));
    typeCounts[typeKey] = (typeCounts[typeKey] || 0) + 1;

    if (item.source === 'jike' && item.id && item.date && typeof item.html === 'string') {
      const d = new Date(item.date);
      if (!Number.isNaN(d.getTime())) {
        memos.push({
          ...item,
          id: normalizeMemoId(item.id),
          date: d.toISOString(),
          source: 'jike',
        });
      }
      continue;
    }

    const parsed = parseJikePostToMemo(item);
    if (parsed) memos.push(parsed);
  }

  return { memos, rawCount: rawList.length, typeCounts };
}

async function readExistingArchive() {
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
  const { raw: prevRaw, list: existingMemos } = await readExistingArchive();
  if (!prevRaw) {
    await fs.writeFile(OUTPUT_JSON, '[]\n', 'utf8');
  }

  const config = await loadJikeConfig();

  if (importFileArg) {
    const resolvedPath = path.resolve(process.cwd(), importFileArg);
    const importRaw = await fs.readFile(resolvedPath, 'utf8');
    const payload = JSON.parse(importRaw);
    const { memos, rawCount, typeCounts } = parseImportedJikePayload(payload);

    const merged = mergeIncrementalMemos(existingMemos, memos, {
      isAuthoritativeWindow: false,
      hiddenIds: config.hiddenIds,
    });

    const nextRaw = `${JSON.stringify(merged, null, 2)}\n`;
    if (nextRaw !== prevRaw) {
      await fs.writeFile(OUTPUT_JSON, nextRaw, 'utf8');
    }

    const addedCount = merged.length - existingMemos.length;
    console.log(
      `[sync-memos] Imported ${memos.length} original post(s) from ${rawCount} raw item(s) (${JSON.stringify(typeCounts)}); archive now holds ${merged.length} memo(s) (${addedCount >= 0 ? `+${addedCount}` : addedCount}) in src/data/jike-memos.json.`
    );
    return;
  }
  if (!config.userId && !config.rssUrl) {
    // Still apply hiddenIds cleanup if existing archive has entries
    if (existingMemos.length > 0 && config.hiddenIds.length > 0) {
      const cleaned = mergeIncrementalMemos(existingMemos, [], {
        isAuthoritativeWindow: false,
        hiddenIds: config.hiddenIds,
      });
      const nextRaw = `${JSON.stringify(cleaned, null, 2)}\n`;
      if (nextRaw !== prevRaw) {
        await fs.writeFile(OUTPUT_JSON, nextRaw, 'utf8');
      }
    }
    console.log(
      '[sync-memos] SITE.jike.userId is not configured yet in src/site.config.ts (or JIKE_USER_ID); preserving existing src/data/jike-memos.json.'
    );
    return;
  }

  let fetched;
  try {
    fetched = await fetchRemoteJikeMemos(config);
  } catch (err) {
    if (allowOffline) {
      console.log(
        `[sync-memos] Skipping remote Jike sync (${err.message}); preserving existing ${path.relative(ROOT, OUTPUT_JSON)}.`
      );
      return;
    }
    throw err;
  }

  const merged = mergeIncrementalMemos(existingMemos, fetched.memos, {
    isAuthoritativeWindow: fetched.isAuthoritativeWindow,
    windowFloorMs: fetched.windowFloorMs,
    hiddenIds: config.hiddenIds,
  });

  const nextRaw = `${JSON.stringify(merged, null, 2)}\n`;
  if (nextRaw === prevRaw) {
    console.log(
      `[sync-memos] Checked ${fetched.memos.length} post(s) via ${fetched.channel}; archive unchanged (${merged.length} total).`
    );
    return;
  }

  await fs.writeFile(OUTPUT_JSON, nextRaw, 'utf8');
  console.log(
    `[sync-memos] Synced ${fetched.memos.length} live original post(s) via ${fetched.channel}; archive now holds ${merged.length} memo(s) in src/data/jike-memos.json.`
  );
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  main().catch((err) => {
    console.error('[sync-memos] Error:', err);
    process.exit(1);
  });
}
