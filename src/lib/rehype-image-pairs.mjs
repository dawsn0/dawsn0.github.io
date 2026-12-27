import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const MIN_RATIO = 0.35;
const MAX_RATIO = 3.5;

function isWhitespaceText(node) {
  return node?.type === 'text' && /^\s*$/.test(node.value || '');
}

function isImageElement(node) {
  return node?.type === 'element' && node.tagName === 'img';
}

function getLinkedImageElement(node) {
  if (node?.type !== 'element' || node.tagName !== 'a') return null;
  const meaningful = (node.children || []).filter((child) => !isWhitespaceText(child));
  if (meaningful.length === 1 && isImageElement(meaningful[0])) {
    return meaningful[0];
  }
  return null;
}

function extractImagesFromParagraph(node) {
  if (node?.type !== 'element' || node.tagName !== 'p') return null;
  const items = [];
  for (const child of node.children || []) {
    if (isWhitespaceText(child)) continue;
    if (child.type === 'element' && child.tagName === 'br') continue;
    if (isImageElement(child)) {
      items.push({ wrapper: child, img: child });
      continue;
    }
    const linkedImg = getLinkedImageElement(child);
    if (linkedImg) {
      items.push({ wrapper: child, img: linkedImg });
      continue;
    }
    return null;
  }
  return items.length > 0 ? items : null;
}

function resolveVFilePath(file) {
  const raw = file?.path || file?.history?.[0];
  if (!raw || typeof raw !== 'string') return null;
  if (raw.startsWith('file://')) {
    try {
      return fileURLToPath(raw);
    } catch {
      return null;
    }
  }
  return raw;
}

function resolveLocalImagePath(src, markdownFilePath) {
  if (!src || typeof src !== 'string') return null;
  if (/^(https?:)?\/\//i.test(src) || src.startsWith('data:')) return null;

  const cleanSrc = decodeURI(src.split(/[?#]/)[0]);
  if (!cleanSrc) return null;

  if (cleanSrc.startsWith('/')) {
    const publicPath = path.resolve(process.cwd(), 'public', cleanSrc.slice(1));
    return fs.existsSync(publicPath) ? publicPath : null;
  }

  if (markdownFilePath) {
    const relativePath = path.resolve(path.dirname(markdownFilePath), cleanSrc);
    if (fs.existsSync(relativePath)) return relativePath;
  }

  return null;
}

const ratioCache = new Map();

async function getImageAspectRatio(imgNode, markdownFilePath) {
  const props = imgNode?.properties || {};
  const attrW = Number(props.width);
  const attrH = Number(props.height);
  if (Number.isFinite(attrW) && attrW > 0 && Number.isFinite(attrH) && attrH > 0) {
    return clampRatio(attrW / attrH);
  }

  const localPath = resolveLocalImagePath(props.src, markdownFilePath);
  if (!localPath) return null;

  if (ratioCache.has(localPath)) {
    return ratioCache.get(localPath);
  }

  try {
    const meta = await sharp(localPath).metadata();
    if (meta.width && meta.height) {
      const swapped = Boolean(meta.orientation && meta.orientation >= 5 && meta.orientation <= 8);
      const w = swapped ? meta.height : meta.width;
      const h = swapped ? meta.width : meta.height;
      const ratio = clampRatio(w / h);
      ratioCache.set(localPath, ratio);
      return ratio;
    }
  } catch {
    // Ignore unreadable images and fall back to runtime sizing
  }

  ratioCache.set(localPath, null);
  return null;
}

function clampRatio(ratio) {
  const clamped = Math.min(MAX_RATIO, Math.max(MIN_RATIO, ratio));
  return Number(clamped.toFixed(4));
}

async function buildImagePairNode(pair, markdownFilePath) {
  const ratios = await Promise.all(
    pair.map((item) => getImageAspectRatio(item.img, markdownFilePath))
  );
  const allKnown = ratios.every((r) => typeof r === 'number' && Number.isFinite(r));
  const rowRatio = allKnown
    ? Number(ratios.reduce((sum, r) => sum + r, 0).toFixed(4))
    : null;

  const itemNodes = pair.map((item, idx) => {
    const ratio = ratios[idx];
    const properties = {
      className: ['prose-img-item'],
    };
    if (typeof ratio === 'number') {
      properties.style = `--img-ratio: ${ratio};`;
    } else {
      properties['data-img-ratio-pending'] = 'true';
    }
    return {
      type: 'element',
      tagName: 'div',
      properties,
      children: [item.wrapper],
    };
  });

  const rowProperties = {
    className: ['prose-img-row'],
  };
  if (typeof rowRatio === 'number') {
    rowProperties.style = `--row-ratio: ${rowRatio};`;
  } else {
    rowProperties['data-row-ratio-pending'] = 'true';
  }

  return {
    type: 'element',
    tagName: 'div',
    properties: rowProperties,
    children: itemNodes,
  };
}

async function transformChildren(parent, markdownFilePath) {
  if (!Array.isArray(parent?.children) || parent.children.length === 0) return;

  // Recurse into nested containers (e.g. blockquote, li) first
  for (const child of parent.children) {
    if (child?.type === 'element' && Array.isArray(child.children) && child.tagName !== 'p') {
      await transformChildren(child, markdownFilePath);
    }
  }

  const nextChildren = [];
  const children = parent.children;
  let i = 0;

  while (i < children.length) {
    const firstImages = extractImagesFromParagraph(children[i]);
    if (!firstImages) {
      nextChildren.push(children[i]);
      i += 1;
      continue;
    }

    const runNodes = [children[i]];
    const runImages = [...firstImages];
    let j = i + 1;

    while (j < children.length) {
      let probe = j;
      while (probe < children.length && isWhitespaceText(children[probe])) {
        probe += 1;
      }
      if (probe >= children.length) break;
      const nextImages = extractImagesFromParagraph(children[probe]);
      if (!nextImages) break;

      runNodes.push(children[probe]);
      runImages.push(...nextImages);
      j = probe + 1;
    }

    if (runImages.length < 2) {
      nextChildren.push(children[i]);
      i += 1;
      continue;
    }

    for (let k = 0; k < runImages.length; k += 2) {
      if (k + 1 < runImages.length) {
        const pairNode = await buildImagePairNode(
          [runImages[k], runImages[k + 1]],
          markdownFilePath
        );
        nextChildren.push(pairNode);
      } else {
        // Odd trailing image remains a standalone paragraph
        nextChildren.push({
          type: 'element',
          tagName: 'p',
          properties: {},
          children: [runImages[k].wrapper],
        });
      }
    }

    i = j;
  }

  parent.children = nextChildren;
}

export function rehypeImagePairs() {
  return async function transformer(tree, file) {
    const markdownFilePath = resolveVFilePath(file);
    await transformChildren(tree, markdownFilePath);
  };
}
