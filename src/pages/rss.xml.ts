import rss from '@astrojs/rss';
import type { APIContext } from 'astro';
import { SITE } from '../site.config';
import { getAllPosts, getAllMemos, getPostSlug, getPostExcerpt } from '../lib/content';
import { formatDateTime } from '../lib/format';

export async function GET(context: APIContext) {
  const [posts, memos] = await Promise.all([getAllPosts(), getAllMemos()]);

  const postItems = posts.map((post) => ({
    title: post.data.title,
    pubDate: post.data.date,
    description: getPostExcerpt(post, 160) || post.data.title,
    link: `/posts/${getPostSlug(post)}/`,
    categories: post.data.tags.length > 0 ? [...post.data.tags] : ['post'],
  }));

  const memoItems = memos.slice(0, 15).map((memo) => ({
    title: `Memo · ${formatDateTime(memo.date)}`,
    pubDate: memo.date,
    description: memo.plainText.slice(0, 200),
    link: `/memos/#${memo.id}`,
    categories: ['memo', ...memo.tags],
  }));

  const items = [...postItems, ...memoItems].sort(
    (a, b) => b.pubDate.getTime() - a.pubDate.getTime()
  );

  return rss({
    title: SITE.title,
    description: SITE.description,
    site: context.site || SITE.siteUrl,
    items,
  });
}
