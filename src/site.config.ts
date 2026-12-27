export interface NavItem {
  label: string;
  href: string;
}

export function isNavActive(href: string, pathname: string): boolean {
  const cleanPath = pathname === '/' ? '/' : pathname.replace(/\/+$/, '');
  const cleanHref = href === '/' ? '/' : href.replace(/\/+$/, '');
  if (cleanHref === '/') {
    return cleanPath === '/' || cleanPath === '/posts' || cleanPath.startsWith('/posts/');
  }
  return cleanPath === cleanHref || cleanPath.startsWith(`${cleanHref}/`);
}

export function resolveJikeUserId(input: string): string {
  const trimmed = (input || '').trim();
  if (!trimmed) return '';
  const match = trimmed.match(/okjike\.com\/(?:u|users)\/([A-Za-z0-9_-]+)/i);
  if (match) return match[1];
  return trimmed.replace(/^\/+|\/+$/g, '');
}

export function getJikeProfileUrl(input: string): string {
  const uid = resolveJikeUserId(input);
  return uid ? `https://web.okjike.com/u/${uid}` : '';
}

export const NEODB_CATEGORIES = [
  'book',
  'movie',
  'tv',
  'music',
  'game',
  'podcast',
  'performance',
] as const;

export type ContextMediaType = (typeof NEODB_CATEGORIES)[number];
export type ContextStatus = 'done' | 'doing' | 'wish' | 'dropped';

const STATUS_LABELS_BY_TYPE: Record<ContextMediaType, Record<ContextStatus, string>> = {
  book: { done: '已读', doing: '在读', wish: '想读', dropped: '搁置' },
  movie: { done: '已看', doing: '在看', wish: '想看', dropped: '搁置' },
  tv: { done: '已看', doing: '在看', wish: '想看', dropped: '搁置' },
  music: { done: '已听', doing: '在听', wish: '想听', dropped: '搁置' },
  game: { done: '已通关', doing: '在玩', wish: '想玩', dropped: '搁置' },
  podcast: { done: '已听', doing: '在听', wish: '想听', dropped: '搁置' },
  performance: { done: '已看', doing: '在看', wish: '想看', dropped: '搁置' },
};

export function getContextStatusLabel(mediaType: string, status: string): string {
  const typeMap =
    STATUS_LABELS_BY_TYPE[mediaType as ContextMediaType] || STATUS_LABELS_BY_TYPE.book;
  return typeMap[status as ContextStatus] || typeMap.done;
}

export const SITE = {
  title: "Dawson's Blog",
  author: 'dawson',
  alias: '无上魔龙大帝',
  description: 'Personal blog for Posts, Memos, and Context.',
  motto: '步履不停，如实记录生活的切面与回响。',
  siteUrl: 'https://dawsn0.github.io',
  email: 'dong2172go@gmail.com',
  github: 'https://github.com/dawsn0',
  jike: {
    /** 即刻用户 ID 或主页链接（如 "https://web.okjike.com/u/xxxx"），留空时跳过远端同步 */
    userId: 'https://web.okjike.com/u/36947418-09ce-41f6-a042-30c16f0caf21',
    /** 可选：RSSHub / RSS 兜底订阅源（如 "https://rsshub.app/jike/user/xxxx"） */
    rssUrl: '',
    /** 可选：需在博客隐藏的即刻动态 ID 列表（带或不带 "jike-" 前缀均可） */
    hiddenIds: [] as string[],
  },
  neodb: {
    /** NeoDB 实例地址 */
    baseUrl: 'https://neodb.social',
    /** 个人 NeoDB 主页链接（展示在 Context 页头右上角） */
    profileUrl: 'https://neodb.social/users/dawsn1/',
    /** 同步的书架类型：仅同步已完成与进行中（不含想看与搁置） */
    shelves: ['complete', 'progress'] as const,
    /** 可选：需隐藏的 NeoDB 条目 UUID（带或不带 "neodb-" 前缀均可） */
    hiddenIds: [] as string[],
  },
  nav: [
    { label: 'Posts', href: '/' },
    { label: 'Memos', href: '/memos' },
    { label: 'Context', href: '/context' },
    { label: 'Archive', href: '/archive' },
    { label: 'About', href: '/about' },
  ] satisfies NavItem[],
  mediaSubtypes: {
    book: 'Book',
    movie: 'Movie',
    tv: 'TV',
    music: 'Music',
    game: 'Game',
    podcast: 'Podcast',
    performance: 'Performance',
  } as Record<string, string>,
  mediaSubtypesZh: {
    book: '书籍',
    movie: '电影',
    tv: '剧集',
    music: '音乐',
    game: '游戏',
    podcast: '播客',
    performance: '演出',
  } as Record<string, string>,
} as const;
