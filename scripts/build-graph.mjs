import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parse } from 'parse5';

const DEFAULT_INTERNAL_HOSTS = new Set([
  'shitao5.org',
  'www.shitao5.org',
  'shitao.netlify.app',
]);

const PRIMARY_SECTIONS = new Set(['about', 'posts', 'summary', 'moments', 'excerpt']);
const EXCLUDED_PATHS = new Set([
  '/',
  '/search/',
  '/graph/',
  '/chat/',
  '/404.html',
  '/posts/',
  '/summary/',
  '/excerpt/',
  '/paper/',
  '/categories/',
  '/tags/',
]);
const EXCLUDED_PREFIXES = ['/categories/', '/tags/', '/reports/'];
const ASSET_EXT_RE = /\.(?:png|jpe?g|gif|webp|avif|svg|ico|pdf|xlsx?|docx?|pptx?|zip|tar|gz|mp3|mp4|mov|webm|xml|json|css|js|txt)$/i;
const BLOCK_TAGS = new Set(['p', 'li', 'blockquote', 'td', 'th', 'dd', 'dt', 'figcaption']);

function walk(node, visit, parent = null) {
  const descend = visit(node, parent);
  if (descend === false) return;
  for (const child of node.childNodes ?? []) walk(child, visit, node);
  if (node.content) walk(node.content, visit, node);
}

function getAttribute(node, name) {
  return node.attrs?.find((attribute) => attribute.name === name)?.value;
}

function hasClass(node, className) {
  const value = getAttribute(node, 'class');
  return value ? value.split(/\s+/u).includes(className) : false;
}

function addEnvironmentHost(hosts, value) {
  if (!value) return;
  try {
    hosts.add(new URL(value).host);
  } catch {
    // Ignore malformed optional environment variables.
  }
}

function internalHosts() {
  const hosts = new Set(DEFAULT_INTERNAL_HOSTS);
  addEnvironmentHost(hosts, process.env.URL);
  addEnvironmentHost(hosts, process.env.DEPLOY_PRIME_URL);
  addEnvironmentHost(hosts, process.env.DEPLOY_URL);
  return hosts;
}

async function listHtmlFiles(directory) {
  const files = [];

  async function visit(current) {
    const entries = await readdir(current, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const absolute = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'index_files' || entry.name === 'libs' || entry.name === 'reports') {
          continue;
        }
        await visit(absolute);
      } else if (entry.isFile() && entry.name.endsWith('.html')) {
        files.push(absolute);
      }
    }
  }

  await visit(directory);
  return files;
}

export function canonicalUrlPath(publicDirectory, file) {
  let relative = path.relative(publicDirectory, file).split(path.sep).join('/');
  if (relative === 'index.html') return '/';
  if (relative.endsWith('/index.html')) {
    relative = relative.slice(0, -'index.html'.length);
  }
  return `/${relative}`;
}

export function canonicalizePathname(pathname) {
  let normalized = pathname.replace(/\/{2,}/g, '/');
  if (!normalized.startsWith('/')) normalized = `/${normalized}`;
  if (normalized === '/index.html') return '/';
  if (normalized.endsWith('/index.html')) {
    return normalized.slice(0, -'index.html'.length);
  }
  if (!normalized.endsWith('/') && path.posix.extname(normalized) === '') {
    return `${normalized}/`;
  }
  return normalized;
}

export function parseRedirects(content) {
  const rules = [];
  for (const rawLine of content.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/\s+/u);
    if (parts.length < 2) continue;

    let fromPath = parts[0];
    let toPath = parts[1];
    try {
      if (/^https?:\/\//i.test(fromPath)) fromPath = new URL(fromPath).pathname;
      if (/^https?:\/\//i.test(toPath)) toPath = new URL(toPath).pathname;
    } catch {
      continue;
    }

    if (fromPath.endsWith('/*') && toPath.includes(':splat')) {
      rules.push({
        kind: 'splat',
        fromPrefix: fromPath.slice(0, -1),
        toTemplate: toPath,
      });
    } else {
      rules.push({
        kind: 'exact',
        from: canonicalizePathname(fromPath),
        to: canonicalizePathname(toPath),
      });
    }
  }
  return rules;
}

export function applyRedirectRules(pathname, rules) {
  let current = canonicalizePathname(pathname);
  for (const rule of rules) {
    if (rule.kind === 'splat' && current.startsWith(rule.fromPrefix)) {
      const splat = current.slice(rule.fromPrefix.length);
      current = canonicalizePathname(rule.toTemplate.replace(':splat', splat));
      break;
    }
    if (rule.kind === 'exact' && current === rule.from) {
      current = rule.to;
      break;
    }
  }
  return current;
}

function normalizeWhitespace(text) {
  return text.replace(/[\u200B\uFEFF]/gu, '').replace(/\s+/gu, ' ').trim();
}

function shouldSkipTextSubtree(node, contextBlock) {
  if (!node.tagName) return false;
  const tag = node.tagName.toLowerCase();
  if (tag === 'script' || tag === 'style' || tag === 'noscript') return true;
  if (hasClass(node, 'anchor') || hasClass(node, 'hash-note')) return true;
  if (getAttribute(node, 'aria-hidden') === 'true') return true;
  // When extracting a <li> block, skip nested sub-lists so quotes stay focused on the item's own text.
  if (contextBlock?.tagName === 'li' && (tag === 'ul' || tag === 'ol')) return true;
  return false;
}

function extractPlainText(root, contextBlock = null) {
  let out = '';
  function visit(node) {
    if (shouldSkipTextSubtree(node, contextBlock)) return;
    if (node.nodeName === '#text') {
      out += node.value;
      return;
    }
    if (node.tagName === 'br') {
      out += ' ';
      return;
    }
    for (const child of node.childNodes ?? []) visit(child);
  }
  visit(root);
  return normalizeWhitespace(out);
}

/**
 * Extracts normalized plain text from `blockNode` while recording the exact
 * character span `[start, end]` of `targetAnchorNode` within that normalized text.
 */
export function extractBlockQuote(blockNode, targetAnchorNode) {
  const pieces = [];

  function visit(node, inTarget) {
    if (shouldSkipTextSubtree(node, blockNode)) return;
    const active = inTarget || node === targetAnchorNode;
    if (node.nodeName === '#text') {
      pieces.push({ text: node.value, inTarget: active });
      return;
    }
    if (node.tagName === 'br') {
      pieces.push({ text: ' ', inTarget: active });
      return;
    }
    for (const child of node.childNodes ?? []) visit(child, active);
  }

  visit(blockNode, false);

  let text = '';
  let start = -1;
  let end = -1;
  let pendingSpace = false;

  for (const piece of pieces) {
    const cleaned = piece.text.replace(/[\u200B\uFEFF]/gu, '');
    for (const ch of cleaned) {
      if (/\s/u.test(ch)) {
        if (text.length > 0) pendingSpace = true;
        continue;
      }
      if (pendingSpace) {
        if (piece.inTarget && start !== -1) {
          text += ' ';
          end = text.length;
        } else {
          text += ' ';
        }
        pendingSpace = false;
      }
      const pos = text.length;
      text += ch;
      if (piece.inTarget) {
        if (start === -1) start = pos;
        end = text.length;
      }
    }
  }

  const anchor = start !== -1 && end > start ? text.slice(start, end) : '';
  return { text, anchor, start, end };
}

function classifySection(urlPath) {
  if (urlPath === '/about/') return 'about';
  if (urlPath === '/moments/') return 'moments';
  if (urlPath.startsWith('/posts/')) return 'posts';
  if (urlPath.startsWith('/summary/')) return 'summary';
  if (urlPath.startsWith('/excerpt/')) return 'excerpt';
  return 'other';
}

function findBody(document) {
  let body = null;
  walk(document, (node) => {
    if (node.tagName === 'body') {
      body = node;
      return false;
    }
  });
  return body;
}

function findRedirectMeta(document) {
  let target = null;
  walk(document, (node) => {
    if (node.tagName === 'meta' && getAttribute(node, 'http-equiv')?.toLowerCase() === 'refresh') {
      const content = getAttribute(node, 'content') ?? '';
      const match = content.match(/url=(.+)$/i);
      if (match) target = match[1].trim();
      return false;
    }
  });
  return target;
}

function extractPageInfo(html, urlPath) {
  const document = parse(html);
  const redirectTarget = findRedirectMeta(document);
  if (redirectTarget) {
    return { kind: 'alias', urlPath, redirectTarget };
  }

  const body = findBody(document);
  if (!body) return null;

  const isSingle = hasClass(body, 'single');
  let h1Title = '';
  let docTitle = '';
  let date = '';
  let mainNode = null;

  walk(document, (node) => {
    if (!docTitle && node.tagName === 'title') {
      docTitle = extractPlainText(node);
    }
    if (!h1Title && node.tagName === 'h1' && hasClass(node, 'title')) {
      h1Title = extractPlainText(node);
    }
    if (!date && node.tagName === 'span' && hasClass(node, 'date')) {
      date = extractPlainText(node);
    }
    if (!mainNode && node.tagName === 'div' && hasClass(node, 'main')) {
      mainNode = node;
    }
  });

  const cleanDocTitle = docTitle.replace(/\s*-\s*Shitao Wu\s*\|\s*吴诗涛\s*$/u, '').trim();
  const title = h1Title || cleanDocTitle || urlPath;
  const section = classifySection(urlPath);

  if (!isSingle && section !== 'other') {
    return null;
  }

  // Extract moment entries if this is /moments/
  const momentEntries = [];
  if (urlPath === '/moments/' && mainNode) {
    walk(mainNode, (node) => {
      if (node.tagName === 'article' && hasClass(node, 'moment-entry')) {
        const entryId = getAttribute(node, 'id');
        const entryDay = getAttribute(node, 'data-moment-day') ?? '';
        let entryTitle = '';
        let entryBody = null;

        walk(node, (child) => {
          if (!entryTitle && child.tagName === 'h2' && hasClass(child, 'moment-entry__title')) {
            entryTitle = extractPlainText(child);
          }
          if (!entryBody && child.tagName === 'div' && hasClass(child, 'moment-entry__body')) {
            entryBody = child;
          }
        });

        const plainBody = entryBody ? extractPlainText(entryBody) : '';
        if (!entryTitle) {
          const snippet = plainBody.length > 22 ? `${plainBody.slice(0, 22)}…` : plainBody;
          entryTitle = snippet || entryDay || entryId;
        }

        if (entryId) {
          momentEntries.push({
            id: `/moments/#${entryId}`,
            fragment: entryId,
            url: `/moments/#${entryId}`,
            title: entryTitle,
            section: 'moments',
            date: entryDay,
            isMomentEntry: true,
            bodyNode: entryBody,
          });
        }
        return false;
      }
    });
  }

  return {
    kind: 'page',
    id: urlPath,
    url: urlPath,
    title,
    section,
    date,
    isSingle,
    mainNode,
    momentEntries,
  };
}

function collectAnchorsInSubtree(root) {
  const anchors = [];
  const stack = [];

  function visit(node) {
    if (node.tagName) {
      const tag = node.tagName.toLowerCase();
      if (tag === 'script' || tag === 'style' || tag === 'noscript') return;
      if (getAttribute(node, 'id') === 'TableOfContents') return;
      if (hasClass(node, 'post-nav') || hasClass(node, 'comments') || hasClass(node, 'moment-entry__permalink')) {
        return;
      }
      if (tag === 'a') {
        const href = getAttribute(node, 'href');
        if (href) {
          let block = null;
          for (let i = stack.length - 1; i >= 0; i -= 1) {
            const candidate = stack[i];
            if (candidate.tagName && BLOCK_TAGS.has(candidate.tagName.toLowerCase())) {
              block = candidate;
              break;
            }
          }
          anchors.push({ anchorNode: node, href: href.trim(), blockNode: block ?? root });
        }
        return;
      }
    }

    stack.push(node);
    for (const child of node.childNodes ?? []) visit(child);
    stack.pop();
  }

  visit(root);
  return anchors;
}

function resolveTarget(href, currentPagePath, { hosts, redirectRules, aliasMap, pageMap, momentMap }) {
  if (!href || href.startsWith('#') || /^(?:mailto:|tel:|javascript:)/i.test(href)) {
    return null;
  }

  const isAbsolute = /^[a-zA-Z][a-zA-Z\d+.-]*:/.test(href) || href.startsWith('//');
  let parsed;
  try {
    parsed = new URL(href, `https://shitao-graph.invalid${currentPagePath}`);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (isAbsolute && parsed.host !== 'shitao-graph.invalid' && !hosts.has(parsed.host)) {
    return null;
  }

  let pathname = canonicalizePathname(parsed.pathname);
  if (ASSET_EXT_RE.test(pathname)) return null;

  pathname = applyRedirectRules(pathname, redirectRules);
  if (aliasMap.has(pathname)) {
    pathname = aliasMap.get(pathname);
  }

  // Resolve anchor target inside /moments/ to specific moment entry node when present.
  if (pathname === '/moments/' && parsed.hash && parsed.hash.length > 1) {
    let fragment = parsed.hash.slice(1);
    try {
      fragment = decodeURIComponent(fragment);
    } catch {
      // Keep raw fragment if malformed.
    }
    const momentKey = `/moments/#${fragment}`;
    if (momentMap.has(momentKey)) {
      return momentKey;
    }
  }

  if (EXCLUDED_PATHS.has(pathname)) return null;
  if (EXCLUDED_PREFIXES.some((prefix) => pathname.startsWith(prefix))) return null;
  if (!pageMap.has(pathname)) return null;

  return pathname;
}

export async function buildGraphData(publicDirectory, options = {}) {
  const resolvedPublic = path.resolve(publicDirectory);
  if (!(await stat(resolvedPublic)).isDirectory()) {
    throw new Error(`Not a directory: ${resolvedPublic}`);
  }

  const hosts = options.hosts ?? internalHosts();
  let redirectRules = options.redirectRules ?? [];
  if (!options.redirectRules) {
    const candidateRedirectFiles = [
      path.join(resolvedPublic, '_redirects'),
      path.resolve(resolvedPublic, '..', 'static', '_redirects'),
    ];
    for (const file of candidateRedirectFiles) {
      try {
        const text = await readFile(file, 'utf8');
        redirectRules = parseRedirects(text);
        break;
      } catch {
        // Optional redirects file.
      }
    }
  }

  const files = await listHtmlFiles(resolvedPublic);
  const pageMap = new Map();
  const momentMap = new Map();
  const aliasMap = new Map();

  for (const file of files) {
    const urlPath = canonicalUrlPath(resolvedPublic, file);
    if (EXCLUDED_PATHS.has(urlPath)) continue;
    if (EXCLUDED_PREFIXES.some((prefix) => urlPath.startsWith(prefix))) continue;

    const html = await readFile(file, 'utf8');
    const info = extractPageInfo(html, urlPath);
    if (!info) continue;

    if (info.kind === 'alias') {
      try {
        const resolved = new URL(info.redirectTarget, `https://shitao-graph.invalid${urlPath}`);
        aliasMap.set(urlPath, canonicalizePathname(resolved.pathname));
      } catch {
        // Ignore malformed alias URL.
      }
      continue;
    }

    pageMap.set(info.id, info);
    for (const entry of info.momentEntries) {
      momentMap.set(entry.id, entry);
    }
  }

  const edgeMap = new Map();

  function recordCitation(sourceId, targetId, quote) {
    if (!targetId || sourceId === targetId) return;
    if (!quote.text) return;

    const key = `${sourceId}\0${targetId}`;
    let edge = edgeMap.get(key);
    if (!edge) {
      edge = { source: sourceId, target: targetId, quotes: [] };
      edgeMap.set(key, edge);
    }

    // Deduplicate identical quote + anchor pairs on the same edge.
    const duplicate = edge.quotes.some(
      (existing) => existing.text === quote.text && existing.start === quote.start && existing.end === quote.end,
    );
    if (!duplicate) {
      edge.quotes.push(quote);
    }
  }

  const resolverCtx = { hosts, redirectRules, aliasMap, pageMap, momentMap };

  for (const page of pageMap.values()) {
    if (!page.mainNode) continue;

    if (page.id === '/moments/') {
      for (const entry of page.momentEntries) {
        if (!entry.bodyNode) continue;
        const anchors = collectAnchorsInSubtree(entry.bodyNode);
        for (const { anchorNode, href, blockNode } of anchors) {
          const targetId = resolveTarget(href, page.id, resolverCtx);
          if (!targetId) continue;
          const quote = extractBlockQuote(blockNode, anchorNode);
          recordCitation(entry.id, targetId, quote);
        }
      }
      continue;
    }

    const anchors = collectAnchorsInSubtree(page.mainNode);
    for (const { anchorNode, href, blockNode } of anchors) {
      const targetId = resolveTarget(href, page.id, resolverCtx);
      if (!targetId) continue;
      const quote = extractBlockQuote(blockNode, anchorNode);
      recordCitation(page.id, targetId, quote);
    }
  }

  const inDegree = new Map();
  const outDegree = new Map();
  for (const edge of edgeMap.values()) {
    outDegree.set(edge.source, (outDegree.get(edge.source) ?? 0) + 1);
    inDegree.set(edge.target, (inDegree.get(edge.target) ?? 0) + 1);
  }

  const nodes = [];

  for (const page of pageMap.values()) {
    const incoming = inDegree.get(page.id) ?? 0;
    const outgoing = outDegree.get(page.id) ?? 0;
    const degree = incoming + outgoing;

    // Keep all primary-section pages; keep `other` pages (paper/slides) only when linked.
    if (!PRIMARY_SECTIONS.has(page.section) && degree === 0) continue;

    nodes.push({
      id: page.id,
      url: page.url,
      title: page.title,
      section: page.section,
      date: page.date,
      inDegree: incoming,
      outDegree: outgoing,
      degree,
    });
  }

  // Include only moment entries that participate in at least one citation.
  for (const entry of momentMap.values()) {
    const incoming = inDegree.get(entry.id) ?? 0;
    const outgoing = outDegree.get(entry.id) ?? 0;
    const degree = incoming + outgoing;
    if (degree === 0) continue;

    nodes.push({
      id: entry.id,
      url: entry.url,
      title: entry.title,
      section: 'moments',
      date: entry.date,
      isMomentEntry: true,
      inDegree: incoming,
      outDegree: outgoing,
      degree,
    });
  }

  const includedIds = new Set(nodes.map((node) => node.id));
  const edges = [];
  for (const edge of edgeMap.values()) {
    if (!includedIds.has(edge.source) || !includedIds.has(edge.target)) continue;
    const reverseKey = `${edge.target}\0${edge.source}`;
    edges.push({
      source: edge.source,
      target: edge.target,
      quotes: edge.quotes,
      bidirectional: edgeMap.has(reverseKey),
    });
  }

  nodes.sort((a, b) => b.degree - a.degree || a.id.localeCompare(b.id));
  edges.sort((a, b) => a.source.localeCompare(b.source) || a.target.localeCompare(b.target));

  const connectedNodes = nodes.filter((node) => node.degree > 0).length;

  return {
    meta: {
      totalNodes: nodes.length,
      connectedNodes,
      isolatedNodes: nodes.length - connectedNodes,
      totalEdges: edges.length,
      totalCitations: edges.reduce((sum, edge) => sum + edge.quotes.length, 0),
    },
    nodes,
    edges,
  };
}

async function main() {
  const publicDirectory = path.resolve(process.argv[2] ?? 'public');
  const outputPath = path.join(publicDirectory, 'graph-data.json');
  const data = await buildGraphData(publicDirectory);
  await writeFile(outputPath, `${JSON.stringify(data)}\n`, 'utf8');
  console.log(
    `Knowledge graph: ${data.meta.totalNodes} nodes ` +
      `(${data.meta.connectedNodes} connected, ${data.meta.isolatedNodes} isolated), ` +
      `${data.meta.totalEdges} edges (${data.meta.totalCitations} citations) -> ${path.relative(process.cwd(), outputPath)}`,
  );
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
