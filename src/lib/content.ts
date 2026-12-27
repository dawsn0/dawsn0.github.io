import { getCollection, type CollectionEntry } from 'astro:content';
import { marked, type Token } from 'marked';
import jikeMemosRaw from '../data/jike-memos.json';
import neodbContextRaw from '../data/neodb-context.json';
import {
  NEODB_CATEGORIES,
  SITE,
  type ContextMediaType,
  type ContextStatus,
} from '../site.config';
import { formatDate, formatDateTime, formatMonthDay, getYear } from './format';

marked.setOptions({ gfm: true, breaks: true });

export interface LinkCardData {
  title: string;
  url: string;
  desc?: string;
  source?: string;
  cover?: string;
}

export interface UnifiedMemo {
  id: string;
  date: Date;
  tags: string[];
  images: string[];
  linkCard?: LinkCardData;
  html: string;
  plainText: string;
  source: 'local' | 'jike';
  externalUrl?: string;
}

export interface UnifiedContextItem {
  id: string;
  title: string;
  subtitle?: string;
  date: Date;
  mediaType: ContextMediaType;
  rating?: number;
  status: ContextStatus;
  creator?: string;
  show?: string;
  episode?: string;
  duration?: string;
  coverUrl?: string;
  externalUrl?: string;
  summary?: string;
  tags: string[];
  source: 'local' | 'neodb';
}

export function getPostSlug(post: CollectionEntry<'posts'>): string {
  return post.id.replace(/\/index$/, '');
}

export async function getAllPosts(): Promise<CollectionEntry<'posts'>[]> {
  const entries = await getCollection('posts', ({ data }) => !data.draft);
  return entries.sort((a, b) => b.data.date.getTime() - a.data.date.getTime());
}

function decodeBasicEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function extractInlinePlainText(tokens?: Token[]): string {
  if (!tokens?.length) return '';
  return tokens
    .map((tok) => {
      if (tok.type === 'image' || tok.type === 'html') return '';
      if (tok.type === 'br') return ' ';
      if ('tokens' in tok && Array.isArray(tok.tokens)) {
        return extractInlinePlainText(tok.tokens);
      }
      if ('text' in tok && typeof tok.text === 'string') {
        return decodeBasicEntities(tok.text);
      }
      return '';
    })
    .join('');
}

export function getPostExcerpt(post: CollectionEntry<'posts'>, maxLength = 120): string {
  const tokens = marked.lexer(post.body || '');
  let rawParagraph = '';

  for (const token of tokens) {
    if (token.type === 'paragraph') {
      const plain = extractInlinePlainText(token.tokens).replace(/\s+/g, ' ').trim();
      if (plain) {
        rawParagraph = plain;
        break;
      }
    }
  }

  // Fallback when an article has no top-level paragraph (e.g. only blockquote/list)
  if (!rawParagraph) {
    for (const token of tokens) {
      if (token.type === 'blockquote' && 'tokens' in token && Array.isArray(token.tokens)) {
        const plain = extractInlinePlainText(token.tokens).replace(/\s+/g, ' ').trim();
        if (plain) {
          rawParagraph = plain;
          break;
        }
      }
      if (token.type === 'list' && 'items' in token && Array.isArray(token.items) && token.items[0]) {
        const plain = extractInlinePlainText(token.items[0].tokens).replace(/\s+/g, ' ').trim();
        if (plain) {
          rawParagraph = plain;
          break;
        }
      }
    }
  }

  if (!rawParagraph) return '';
  const chars = Array.from(rawParagraph);
  if (chars.length <= maxLength) return rawParagraph;
  return `${chars.slice(0, maxLength).join('').trimEnd()}...`;
}

const VALID_CONTEXT_TYPES = new Set<string>(NEODB_CATEGORIES);
const VALID_CONTEXT_STATUSES = new Set<string>(['done', 'doing', 'wish', 'dropped']);

function normalizeContextType(raw: unknown): ContextMediaType {
  const val = String(raw || '').trim().toLowerCase();
  return VALID_CONTEXT_TYPES.has(val) ? (val as ContextMediaType) : 'book';
}

function normalizeContextStatus(raw: unknown): ContextStatus {
  const val = String(raw || '').trim().toLowerCase();
  return VALID_CONTEXT_STATUSES.has(val) ? (val as ContextStatus) : 'done';
}

export async function getAllContext(): Promise<UnifiedContextItem[]> {
  const localEntries = await getCollection('context');
  const localItems: UnifiedContextItem[] = localEntries.map((entry) => ({
    id: `local-${entry.id}`,
    title: entry.data.title,
    subtitle: entry.data.subtitle,
    date: entry.data.date,
    mediaType: entry.data.mediaType,
    rating: entry.data.rating,
    status: entry.data.status,
    creator: entry.data.creator,
    show: entry.data.show,
    episode: entry.data.episode,
    duration: entry.data.duration,
    coverUrl: entry.data.cover ? entry.data.cover.src : entry.data.coverUrl,
    externalUrl: entry.data.externalUrl,
    summary: entry.data.summary,
    tags: entry.data.tags || [],
    source: 'local',
  }));

  const hiddenSet = new Set(
    SITE.neodb.hiddenIds
      .map((raw) => raw.trim())
      .filter(Boolean)
      .map((id) => (id.startsWith('neodb-') ? id : `neodb-${id}`))
  );

  const neodbItems: UnifiedContextItem[] = (neodbContextRaw as Array<Record<string, unknown>>)
    .map((item) => {
      const rawId = String(item.id || '').trim();
      const id = rawId.startsWith('neodb-') ? rawId : `neodb-${rawId}`;
      const rawRating = typeof item.rating === 'number' ? item.rating : Number.NaN;
      const rating =
        Number.isFinite(rawRating) && rawRating > 0 && rawRating <= 10 ? rawRating : undefined;
      return {
        id,
        title: String(item.title || '').trim(),
        subtitle: item.subtitle ? String(item.subtitle).trim() : undefined,
        date: new Date(String(item.date)),
        mediaType: normalizeContextType(item.mediaType),
        rating,
        status: normalizeContextStatus(item.status),
        creator: item.creator ? String(item.creator).trim() : undefined,
        show: item.show ? String(item.show).trim() : undefined,
        episode: item.episode ? String(item.episode).trim() : undefined,
        duration: item.duration ? String(item.duration).trim() : undefined,
        coverUrl: item.coverUrl ? String(item.coverUrl).trim() : undefined,
        externalUrl: item.externalUrl ? String(item.externalUrl).trim() : undefined,
        summary: item.summary ? String(item.summary).trim() : undefined,
        tags: Array.isArray(item.tags) ? item.tags.map((t) => String(t).trim()).filter(Boolean) : [],
        source: 'neodb' as const,
      };
    })
    .filter(
      (item) =>
        Boolean(item.id) &&
        Boolean(item.title) &&
        !Number.isNaN(item.date.getTime()) &&
        !hiddenSet.has(item.id)
    );

  return [...neodbItems, ...localItems].sort((a, b) => b.date.getTime() - a.date.getTime());
}

function stripMarkdown(md: string): string {
  return md
    .replace(/!\[[^\]]*]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)]\([^)]*\)/g, '$1')
    .replace(/[*_`>#~-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function getAllMemos(): Promise<UnifiedMemo[]> {
  const localEntries = await getCollection('memos');
  const localMemos: UnifiedMemo[] = localEntries.map((entry) => {
    const rawBody = (entry.body || '').trim();
    const html = rawBody ? String(marked.parse(rawBody)) : '';
    return {
      id: `local-${entry.id}`,
      date: entry.data.date,
      tags: entry.data.tags,
      images: entry.data.images,
      linkCard: entry.data.linkCard,
      html,
      plainText: stripMarkdown(rawBody),
      source: 'local',
    };
  });

  const hiddenSet = new Set(
    SITE.jike.hiddenIds
      .map((raw) => raw.trim())
      .filter(Boolean)
      .map((id) => (id.startsWith('jike-') ? id : `jike-${id}`))
  );

  const jikeMemos: UnifiedMemo[] = (jikeMemosRaw as Array<Record<string, unknown>>)
    .map((item) => {
      const rawId = String(item.id || '').trim();
      const id = rawId.startsWith('jike-') ? rawId : `jike-${rawId}`;
      return {
        id,
        date: new Date(String(item.date)),
        tags: Array.isArray(item.tags) ? (item.tags as string[]) : [],
        images: Array.isArray(item.images) ? (item.images as string[]) : [],
        linkCard: item.linkCard as LinkCardData | undefined,
        html: String(item.html || ''),
        plainText: String(item.plainText || ''),
        source: 'jike' as const,
        externalUrl: item.externalUrl ? String(item.externalUrl) : undefined,
      };
    })
    .filter((memo) => Boolean(memo.id) && !Number.isNaN(memo.date.getTime()) && !hiddenSet.has(memo.id));

  const merged = [...jikeMemos, ...localMemos];
  return merged.sort((a, b) => b.date.getTime() - a.date.getTime());
}

export interface HeatmapCell {
  dateStr: string;
  count: number;
  level: 0 | 1 | 2 | 3 | 4;
  isToday: boolean;
  isFuture: boolean;
}

export interface HeatmapMonth {
  year: number;
  month: number;
  label: string;
  leadingSpacers: number;
  weeks: number;
  cells: HeatmapCell[];
}

export async function getActivityHeatmap(monthsCount = 3): Promise<{
  months: HeatmapMonth[];
  totalActiveCount: number;
}> {
  const [posts, memos, contextItems] = await Promise.all([
    getAllPosts(),
    getAllMemos(),
    getAllContext(),
  ]);

  const counts = new Map<string, number>();
  const bump = (d: Date) => {
    const key = formatDate(d);
    counts.set(key, (counts.get(key) || 0) + 1);
  };

  posts.forEach((p) => bump(p.data.date));
  memos.forEach((m) => bump(m.date));
  contextItems.forEach((c) => bump(c.date));

  const todayStr = formatDate(new Date());
  const [todayYear, todayMonth] = todayStr.split('-').map(Number);

  const months: HeatmapMonth[] = [];
  let totalActiveCount = 0;

  for (let offset = -(monthsCount - 1); offset <= 0; offset += 1) {
    const firstOfMonth = new Date(Date.UTC(todayYear, todayMonth - 1 + offset, 1));
    const year = firstOfMonth.getUTCFullYear();
    const month = firstOfMonth.getUTCMonth() + 1;
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const leadingSpacers = firstOfMonth.getUTCDay();
    const weeks = Math.ceil((leadingSpacers + daysInMonth) / 7);

    const cells: HeatmapCell[] = [];
    for (let day = 1; day <= daysInMonth; day += 1) {
      const dateStr = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const count = counts.get(dateStr) || 0;
      totalActiveCount += count;

      let level: 0 | 1 | 2 | 3 | 4 = 0;
      if (count === 1) level = 1;
      else if (count === 2) level = 2;
      else if (count === 3) level = 3;
      else if (count >= 4) level = 4;

      cells.push({
        dateStr,
        count,
        level,
        isToday: dateStr === todayStr,
        isFuture: dateStr > todayStr,
      });
    }

    months.push({
      year,
      month,
      label: `${month}月`,
      leadingSpacers,
      weeks,
      cells,
    });
  }

  return { months, totalActiveCount };
}

export type ArchiveItemType = 'post' | 'memo' | 'context';

export interface ArchiveEntry {
  id: string;
  type: ArchiveItemType;
  typeLabel: string;
  title: string;
  date: Date;
  dateStr: string;
  monthDay: string;
  year: string;
  timestamp: number;
  url: string;
}

export interface YearlyHeatmapCell {
  dateStr: string;
  count: number;
  level: 0 | 1 | 2 | 3 | 4;
  titles: string[];
}

export interface YearlyHeatmapMonth {
  label: string;
  col: number;
}

export interface YearlyHeatmapData {
  year: number;
  weeks: number;
  leadingSpacers: number;
  trailingSpacers: number;
  cells: YearlyHeatmapCell[];
  months: YearlyHeatmapMonth[];
  totalCount: number;
  activeDays: number;
}

const MONTH_LABELS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

function getMemoArchiveTitle(memo: UnifiedMemo): string {
  const text = memo.plainText.replace(/\s+/g, ' ').trim();
  if (text && text !== '分享图片') {
    return text.length > 56 ? `${text.slice(0, 56)}…` : text;
  }
  if (memo.linkCard?.title?.trim()) {
    return memo.linkCard.title.trim();
  }
  if (memo.images.length > 0) {
    return `${memo.images.length} ${memo.images.length === 1 ? 'photo' : 'photos'}`;
  }
  return `Memo · ${formatDateTime(memo.date)}`;
}

function buildYearlyHeatmap(
  year: number,
  entriesByDate: Map<string, ArchiveEntry[]>
): YearlyHeatmapData {
  const isLeap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const totalDays = isLeap ? 366 : 365;
  const jan1 = new Date(Date.UTC(year, 0, 1));
  const leadingSpacers = jan1.getUTCDay();
  const weeks = Math.ceil((leadingSpacers + totalDays) / 7);
  const trailingSpacers = weeks * 7 - (leadingSpacers + totalDays);

  const cells: YearlyHeatmapCell[] = [];
  const months: YearlyHeatmapMonth[] = [];
  let totalCount = 0;
  let activeDays = 0;

  for (let dayOffset = 0; dayOffset < totalDays; dayOffset += 1) {
    const cur = new Date(Date.UTC(year, 0, 1 + dayOffset));
    const m = cur.getUTCMonth();
    const d = cur.getUTCDate();
    const dateStr = `${year}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

    if (d === 1) {
      months.push({
        label: MONTH_LABELS[m],
        col: Math.floor((leadingSpacers + dayOffset) / 7) + 1,
      });
    }

    const dayEntries = entriesByDate.get(dateStr) || [];
    const count = dayEntries.length;
    totalCount += count;
    if (count > 0) activeDays += 1;

    let level: 0 | 1 | 2 | 3 | 4 = 0;
    if (count === 1) level = 1;
    else if (count === 2) level = 2;
    else if (count === 3) level = 3;
    else if (count >= 4) level = 4;

    cells.push({
      dateStr,
      count,
      level,
      titles: dayEntries.map((e) => `${e.typeLabel} · ${e.title}`),
    });
  }

  return {
    year,
    weeks,
    leadingSpacers,
    trailingSpacers,
    cells,
    months,
    totalCount,
    activeDays,
  };
}

export async function getArchiveData(): Promise<{
  entries: ArchiveEntry[];
  yearGroups: Array<{ year: string; entries: ArchiveEntry[] }>;
  heatmaps: YearlyHeatmapData[];
  countsByType: Record<ArchiveItemType, number>;
}> {
  const [posts, memos, contextItems] = await Promise.all([
    getAllPosts(),
    getAllMemos(),
    getAllContext(),
  ]);

  const entries: ArchiveEntry[] = [
    ...posts.map((post): ArchiveEntry => {
      const slug = getPostSlug(post);
      return {
        id: `post-${slug}`,
        type: 'post',
        typeLabel: 'Post',
        title: post.data.title,
        date: post.data.date,
        dateStr: formatDate(post.data.date),
        monthDay: formatMonthDay(post.data.date),
        year: getYear(post.data.date),
        timestamp: post.data.date.getTime(),
        url: `/posts/${slug}`,
      };
    }),
    ...memos.map((memo): ArchiveEntry => ({
      id: memo.id,
      type: 'memo',
      typeLabel: 'Memo',
      title: getMemoArchiveTitle(memo),
      date: memo.date,
      dateStr: formatDate(memo.date),
      monthDay: formatMonthDay(memo.date),
      year: getYear(memo.date),
      timestamp: memo.date.getTime(),
      url: `/memos#${memo.id}`,
    })),
    ...contextItems.map((item): ArchiveEntry => ({
      id: `context-${item.id}`,
      type: 'context',
      typeLabel: SITE.mediaSubtypes[item.mediaType] || 'Context',
      title:
        item.mediaType === 'podcast' && item.show
          ? `${item.show} · ${item.title}`
          : item.title,
      date: item.date,
      dateStr: formatDate(item.date),
      monthDay: formatMonthDay(item.date),
      year: getYear(item.date),
      timestamp: item.date.getTime(),
      url: `/context?tab=${encodeURIComponent(item.mediaType)}`,
    })),
  ].sort((a, b) => b.timestamp - a.timestamp);

  const groupedByYear = new Map<string, ArchiveEntry[]>();
  const entriesByDate = new Map<string, ArchiveEntry[]>();

  for (const entry of entries) {
    if (!groupedByYear.has(entry.year)) groupedByYear.set(entry.year, []);
    groupedByYear.get(entry.year)!.push(entry);

    if (!entriesByDate.has(entry.dateStr)) entriesByDate.set(entry.dateStr, []);
    entriesByDate.get(entry.dateStr)!.push(entry);
  }

  const yearGroups = Array.from(groupedByYear.entries())
    .sort((a, b) => Number(b[0]) - Number(a[0]))
    .map(([year, yearEntries]) => ({ year, entries: yearEntries }));

  const years =
    yearGroups.length > 0
      ? yearGroups.map((g) => Number(g.year))
      : [Number(getYear(new Date()))];

  const heatmaps = years.map((yr) => buildYearlyHeatmap(yr, entriesByDate));

  return {
    entries,
    yearGroups,
    heatmaps,
    countsByType: {
      post: posts.length,
      memo: memos.length,
      context: contextItems.length,
    },
  };
}
