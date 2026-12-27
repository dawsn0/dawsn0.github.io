import { defineCollection, z } from 'astro:content';
import { glob } from 'astro/loaders';

const emptyToUndefined = (val: unknown) => {
  if (val === null || val === undefined) return undefined;
  if (typeof val === 'string' && val.trim() === '') return undefined;
  return val;
};

/**
 * Normalize naive date/datetime strings (e.g. "2026-12-27" or "2026-12-27T22:00"
 * saved by Pages CMS) to Asia/Shanghai (+08:00) so UTC CI builds never shift dates.
 */
const normalizeDateInput = (val: unknown) => {
  const cleaned = emptyToUndefined(val);
  if (cleaned === undefined) return undefined;
  if (typeof cleaned === 'string') {
    const trimmed = cleaned.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      return `${trimmed}T00:00:00+08:00`;
    }
    if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2})?$/.test(trimmed)) {
      return `${trimmed.replace(' ', 'T')}+08:00`;
    }
  }
  return cleaned;
};

const requiredDate = z.preprocess(normalizeDateInput, z.coerce.date());
const optionalDate = z.preprocess(normalizeDateInput, z.coerce.date().optional());
const optionalString = z.preprocess(emptyToUndefined, z.string().optional());
const optionalUrl = z.preprocess(emptyToUndefined, z.string().url().optional());
const optionalRating = z.preprocess(
  emptyToUndefined,
  z.coerce.number().min(0).max(10).optional()
);
const stringList = z.preprocess(
  (val) => (Array.isArray(val) ? val : []),
  z
    .array(z.string())
    .default([])
    .transform((list) => Array.from(new Set(list.map((t) => t.trim()).filter(Boolean))))
);

const posts = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/posts' }),
  schema: ({ image }) =>
    z.object({
      title: z.string(),
      date: requiredDate,
      updated: optionalDate,
      tags: stringList,
      summary: optionalString,
      cover: z.preprocess(emptyToUndefined, image().optional()),
      draft: z.preprocess((v) => (v === null || v === undefined ? false : v), z.boolean().default(false)),
    }),
});

const pages = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/pages' }),
  schema: z.object({
    title: z.string(),
    description: optionalString,
    updated: optionalDate,
  }),
});

const memos = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/memos' }),
  schema: z.object({
    date: requiredDate,
    tags: stringList,
    images: stringList,
    linkCard: z
      .object({
        title: z.string(),
        url: z.string().url(),
        desc: optionalString,
        source: optionalString,
        cover: optionalString,
      })
      .optional(),
  }),
});

const context = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/context' }),
  schema: ({ image }) =>
    z.object({
      title: z.string(),
      subtitle: optionalString,
      date: requiredDate,
      category: z.preprocess(emptyToUndefined, z.literal('media').optional()),
      mediaType: z
        .enum(['book', 'movie', 'tv', 'music', 'game', 'podcast', 'performance'])
        .default('book'),
      rating: optionalRating,
      status: z.enum(['done', 'doing', 'wish', 'dropped']).default('done'),
      creator: optionalString,
      show: optionalString,
      episode: optionalString,
      duration: optionalString,
      cover: z.preprocess(emptyToUndefined, image().optional()),
      coverUrl: optionalString,
      externalUrl: optionalUrl,
      summary: optionalString,
      tags: stringList,
    }),
});

export const collections = { posts, pages, memos, context };
