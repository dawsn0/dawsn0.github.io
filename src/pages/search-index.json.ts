import type { APIRoute } from 'astro';
import { SITE } from '../site.config';
import { getAllPosts, getAllMemos, getAllContext, getPostSlug, getPostExcerpt } from '../lib/content';
import { formatDate, formatDateTime } from '../lib/format';

export const GET: APIRoute = async () => {
  const [posts, memos, contextItems] = await Promise.all([
    getAllPosts(),
    getAllMemos(),
    getAllContext(),
  ]);

  const index = [
    ...posts.map((post) => ({
      type: 'post',
      typeLabel: 'Post',
      title: post.data.title,
      excerpt: getPostExcerpt(post, 140),
      date: formatDate(post.data.date),
      timestamp: post.data.date.getTime(),
      tags: post.data.tags,
      url: `/posts/${getPostSlug(post)}`,
    })),
    ...memos.map((memo) => ({
      type: 'memo',
      typeLabel: 'Memo',
      title: memo.plainText.slice(0, 42) || `Memo · ${formatDateTime(memo.date)}`,
      excerpt: memo.plainText.slice(0, 160),
      date: formatDate(memo.date),
      timestamp: memo.date.getTime(),
      tags: memo.tags,
      url: `/memos#${memo.id}`,
    })),
    ...contextItems.map((item) => ({
      type: 'context',
      typeLabel: SITE.mediaSubtypes[item.mediaType] || 'Context',
      title: item.title,
      excerpt: [item.subtitle, item.show, item.episode, item.creator, item.summary]
        .filter(Boolean)
        .join(' · '),
      date: formatDate(item.date),
      timestamp: item.date.getTime(),
      tags: Array.from(new Set([item.mediaType, item.show, ...item.tags].filter(Boolean))),
      url: `/context?tab=${encodeURIComponent(item.mediaType)}`,
    })),
  ].sort((a, b) => b.timestamp - a.timestamp);

  return new Response(JSON.stringify(index), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
    },
  });
};
