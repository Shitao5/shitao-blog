(() => {
  const RETURN_KEY = 'shitao-graph-return';
  const GRAPH_PATH = '/graph/';
  const ENTER_DURATION_MS = 420;
  const EXIT_DURATION_MS = 340;
  const STANDALONE_EXIT_DURATION_MS = 240;
  const DIVE_DURATION_MS = 220;

  const SECTION_META = {
    about: { label: '关于', order: 1, light: '#9e4738', dark: '#d97c6c' },
    posts: { label: '日志', order: 2, light: '#2d4a5a', dark: '#7ea6be' },
    summary: { label: '总结', order: 3, light: '#2f6853', dark: '#6cb496' },
    moments: { label: '此刻', order: 4, light: '#b07632', dark: '#e0a960' },
    excerpt: { label: '书摘', order: 5, light: '#6d4d73', dark: '#b08bb8' },
    other: { label: '其他', order: 6, light: '#6e7378', dark: '#9ca2a8' },
  };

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
  const DEFAULT_INTERNAL_HOSTS = new Set([
    'shitao5.org',
    'www.shitao5.org',
    'shitao.netlify.app',
  ]);
  const ASSET_EXT_RE =
    /\.(?:png|jpe?g|gif|webp|avif|svg|ico|pdf|xlsx?|docx?|pptx?|zip|tar|gz|mp3|mp4|mov|webm|xml|json|css|js|txt)$/i;
  const BLOCK_TAGS = new Set(['p', 'li', 'blockquote', 'td', 'th', 'dd', 'dt', 'figcaption']);

  const darkMedia = window.matchMedia('(prefers-color-scheme: dark)');
  const reducedMotionMedia = window.matchMedia('(prefers-reduced-motion: reduce)');
  const mobileMedia = window.matchMedia('(max-width: 767px)');

  // Module-level caches so hovering/reopening the overlay is instantaneous.
  const layoutCache = new Map();
  const pageHtmlCache = new Map();
  const articlePreviewCache = new Map();

  function isDark() {
    return darkMedia.matches;
  }

  function sectionColor(section) {
    const meta = SECTION_META[section] || SECTION_META.other;
    return isDark() ? meta.dark : meta.light;
  }

  function sectionLabel(section) {
    return (SECTION_META[section] || SECTION_META.other).label;
  }

  function themeTokens() {
    if (isDark()) {
      return {
        ink: '#ebe5da',
        inkMuted: '#a69f93',
        edgeBase: 'rgba(225, 218, 206, 0.24)',
        edgeHighlight: 'rgba(235, 229, 218, 0.88)',
        edgeDim: 'rgba(225, 218, 206, 0.05)',
        haloStroke: 'rgba(33, 37, 41, 0.9)',
        labelHalo: 'rgba(33, 37, 41, 0.88)',
        ringHighlight: 'rgba(235, 229, 218, 0.65)',
      };
    }
    return {
      ink: '#1f1d1a',
      inkMuted: '#656058',
      edgeBase: 'rgba(45, 42, 36, 0.22)',
      edgeHighlight: 'rgba(31, 29, 26, 0.88)',
      edgeDim: 'rgba(45, 42, 36, 0.05)',
      haloStroke: 'rgba(255, 255, 255, 0.94)',
      labelHalo: 'rgba(255, 255, 255, 0.92)',
      ringHighlight: 'rgba(31, 29, 26, 0.5)',
    };
  }

  function seededRandom(seed) {
    let s = seed >>> 0;
    return () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }

  function easeInOutCubic(t) {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }

  function easeOutExpo(t) {
    return t >= 1 ? 1 : 1 - Math.pow(2, -10 * t);
  }

  function easeOutQuart(t) {
    return 1 - Math.pow(1 - t, 4);
  }

  function normalizePath(pathname) {
    if (!pathname) return '/';
    return pathname.endsWith('/') ? pathname : `${pathname}/`;
  }

  function isSameOriginPage(url, originPath) {
    if (!originPath) return false;
    try {
      const parsed = new URL(url, window.location.origin);
      if (parsed.origin !== window.location.origin) return false;
      if (normalizePath(parsed.pathname) !== normalizePath(originPath)) return false;
      return !parsed.hash || parsed.hash === window.location.hash;
    } catch {
      return false;
    }
  }

  function resolveReturnUrl() {
    try {
      const stored = sessionStorage.getItem(RETURN_KEY);
      if (stored && stored.startsWith('/')) {
        const parsed = new URL(stored, window.location.origin);
        if (normalizePath(parsed.pathname) !== GRAPH_PATH) {
          return `${parsed.pathname}${parsed.search}${parsed.hash}`;
        }
      }
    } catch {
      // Ignore storage errors.
    }

    if (document.referrer) {
      try {
        const ref = new URL(document.referrer);
        if (ref.origin === window.location.origin && normalizePath(ref.pathname) !== GRAPH_PATH) {
          return `${ref.pathname}${ref.search}${ref.hash}`;
        }
      } catch {
        // Ignore invalid referrer.
      }
    }

    return '/';
  }

  // ---- Browser fallback parser for Hugo native /graph/index.json (RStudio blogdown) ----
  function canonicalizePathname(pathname) {
    let normalized = pathname.replace(/\/{2,}/g, '/');
    if (!normalized.startsWith('/')) normalized = `/${normalized}`;
    if (normalized === '/index.html') return '/';
    if (normalized.endsWith('/index.html')) {
      return normalized.slice(0, -'index.html'.length);
    }
    const lastSegment = normalized.split('/').pop() || '';
    if (!normalized.endsWith('/') && !lastSegment.includes('.')) {
      return `${normalized}/`;
    }
    return normalized;
  }

  function parseRedirects(content) {
    const rules = [];
    if (!content) return rules;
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

  function applyRedirectRules(pathname, rules) {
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

  function normalizeText(text) {
    return text.replace(/[\u200B\uFEFF]/gu, '').replace(/\s+/gu, ' ').trim();
  }

  function shouldSkipDomNode(node, contextBlock) {
    if (node.nodeType !== Node.ELEMENT_NODE) return false;
    const tag = node.tagName.toLowerCase();
    if (tag === 'script' || tag === 'style' || tag === 'noscript') return true;
    if (node.classList?.contains('anchor') || node.classList?.contains('hash-note')) return true;
    if (node.getAttribute('aria-hidden') === 'true') return true;
    if (contextBlock?.tagName?.toLowerCase() === 'li' && (tag === 'ul' || tag === 'ol')) {
      return true;
    }
    return false;
  }

  function extractDomPlainText(root, contextBlock = null) {
    let out = '';
    function visit(node) {
      if (shouldSkipDomNode(node, contextBlock)) return;
      if (node.nodeType === Node.TEXT_NODE) {
        out += node.nodeValue || '';
        return;
      }
      if (node.nodeType === Node.ELEMENT_NODE && node.tagName.toLowerCase() === 'br') {
        out += ' ';
        return;
      }
      for (const child of node.childNodes) visit(child);
    }
    visit(root);
    return normalizeText(out);
  }

  function extractDomBlockQuote(blockNode, targetAnchorNode) {
    const pieces = [];
    function visit(node, inTarget) {
      if (shouldSkipDomNode(node, blockNode)) return;
      const active = inTarget || node === targetAnchorNode;
      if (node.nodeType === Node.TEXT_NODE) {
        pieces.push({ text: node.nodeValue || '', inTarget: active });
        return;
      }
      if (node.nodeType === Node.ELEMENT_NODE && node.tagName.toLowerCase() === 'br') {
        pieces.push({ text: ' ', inTarget: active });
        return;
      }
      for (const child of node.childNodes) visit(child, active);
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
          text += ' ';
          if (piece.inTarget && start !== -1) end = text.length;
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

  function collectDomAnchors(root) {
    const anchors = [];
    const stack = [];
    function visit(node) {
      if (node.nodeType === Node.ELEMENT_NODE) {
        const tag = node.tagName.toLowerCase();
        if (tag === 'script' || tag === 'style' || tag === 'noscript') return;
        if (node.id === 'TableOfContents') return;
        if (
          node.classList.contains('post-nav') ||
          node.classList.contains('comments') ||
          node.classList.contains('moment-entry__permalink')
        ) {
          return;
        }
        if (tag === 'a') {
          const href = node.getAttribute('href');
          if (href) {
            let block = null;
            for (let i = stack.length - 1; i >= 0; i -= 1) {
              const cand = stack[i];
              if (cand.nodeType === Node.ELEMENT_NODE && BLOCK_TAGS.has(cand.tagName.toLowerCase())) {
                block = cand;
                break;
              }
            }
            anchors.push({ anchorNode: node, href: href.trim(), blockNode: block || root });
          }
          return;
        }
      }
      stack.push(node);
      for (const child of node.childNodes) visit(child);
      stack.pop();
    }
    visit(root);
    return anchors;
  }

  function buildGraphFromHugoJson(raw) {
    const hosts = new Set(DEFAULT_INTERNAL_HOSTS);
    hosts.add(window.location.host);
    const redirectRules = parseRedirects(raw.redirects || '');
    const parser = new DOMParser();

    const pageMap = new Map();
    const momentMap = new Map();

    for (const item of raw.pages || []) {
      const id = canonicalizePathname(item.id || item.url || '');
      if (!id || EXCLUDED_PATHS.has(id)) continue;
      if (EXCLUDED_PREFIXES.some((prefix) => id.startsWith(prefix))) continue;

      let docRoot = null;
      const momentEntries = [];

      if (item.html) {
        const doc = parser.parseFromString(`<div class="__root">${item.html}</div>`, 'text/html');
        docRoot = doc.body.firstElementChild;

        if (id === '/moments/' && docRoot) {
          for (const el of docRoot.querySelectorAll('article.moment-entry')) {
            const entryId = el.getAttribute('id');
            if (!entryId) continue;
            const entryDay = el.getAttribute('data-moment-day') || '';
            const titleEl = el.querySelector('h2.moment-entry__title');
            const bodyEl = el.querySelector('div.moment-entry__body');
            let entryTitle = titleEl ? extractDomPlainText(titleEl) : '';
            const plainBody = bodyEl ? extractDomPlainText(bodyEl) : '';
            if (!entryTitle) {
              entryTitle = plainBody.length > 22 ? `${plainBody.slice(0, 22)}…` : plainBody;
              entryTitle = entryTitle || entryDay || entryId;
            }
            const mObj = {
              id: `/moments/#${entryId}`,
              url: `/moments/#${entryId}`,
              title: entryTitle,
              section: 'moments',
              date: entryDay,
              isMomentEntry: true,
              bodyNode: bodyEl,
            };
            momentEntries.push(mObj);
            momentMap.set(mObj.id, mObj);
          }
        }
      }

      pageMap.set(id, {
        id,
        url: item.url || id,
        title: item.title || id,
        section: item.section || 'other',
        date: item.date || '',
        docRoot,
        momentEntries,
      });
    }

    function resolveTarget(href, currentPagePath) {
      if (!href || href.startsWith('#') || /^(?:mailto:|tel:|javascript:)/i.test(href)) {
        return null;
      }
      const isAbsolute = /^[a-zA-Z][a-zA-Z\d+.-]*:/.test(href) || href.startsWith('//');
      let parsed;
      try {
        parsed = new URL(href, `${window.location.origin}${currentPagePath}`);
      } catch {
        return null;
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
      if (isAbsolute && !hosts.has(parsed.host)) return null;

      let pathname = canonicalizePathname(parsed.pathname);
      if (ASSET_EXT_RE.test(pathname)) return null;
      pathname = applyRedirectRules(pathname, redirectRules);

      if (pathname === '/moments/' && parsed.hash && parsed.hash.length > 1) {
        let fragment = parsed.hash.slice(1);
        try {
          fragment = decodeURIComponent(fragment);
        } catch {
          // Keep raw fragment.
        }
        const mKey = `/moments/#${fragment}`;
        if (momentMap.has(mKey)) return mKey;
      }

      if (EXCLUDED_PATHS.has(pathname)) return null;
      if (EXCLUDED_PREFIXES.some((prefix) => pathname.startsWith(prefix))) return null;
      if (!pageMap.has(pathname)) return null;
      return pathname;
    }

    const edgeMap = new Map();
    function recordCitation(sourceId, targetId, quote) {
      if (!targetId || sourceId === targetId || !quote.text) return;
      const key = `${sourceId}\0${targetId}`;
      let edge = edgeMap.get(key);
      if (!edge) {
        edge = { source: sourceId, target: targetId, quotes: [] };
        edgeMap.set(key, edge);
      }
      const dup = edge.quotes.some(
        (q) => q.text === quote.text && q.start === quote.start && q.end === quote.end,
      );
      if (!dup) edge.quotes.push(quote);
    }

    for (const page of pageMap.values()) {
      if (!page.docRoot) continue;
      if (page.id === '/moments/') {
        for (const entry of page.momentEntries) {
          if (!entry.bodyNode) continue;
          for (const { anchorNode, href, blockNode } of collectDomAnchors(entry.bodyNode)) {
            const targetId = resolveTarget(href, page.id);
            if (!targetId) continue;
            recordCitation(entry.id, targetId, extractDomBlockQuote(blockNode, anchorNode));
          }
        }
        continue;
      }
      for (const { anchorNode, href, blockNode } of collectDomAnchors(page.docRoot)) {
        const targetId = resolveTarget(href, page.id);
        if (!targetId) continue;
        recordCitation(page.id, targetId, extractDomBlockQuote(blockNode, anchorNode));
      }
    }

    const inDegree = new Map();
    const outDegree = new Map();
    for (const edge of edgeMap.values()) {
      outDegree.set(edge.source, (outDegree.get(edge.source) || 0) + 1);
      inDegree.set(edge.target, (inDegree.get(edge.target) || 0) + 1);
    }

    const nodes = [];
    for (const page of pageMap.values()) {
      const incoming = inDegree.get(page.id) || 0;
      const outgoing = outDegree.get(page.id) || 0;
      const degree = incoming + outgoing;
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

    for (const entry of momentMap.values()) {
      const incoming = inDegree.get(entry.id) || 0;
      const outgoing = outDegree.get(entry.id) || 0;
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

    const includedIds = new Set(nodes.map((n) => n.id));
    const edges = [];
    for (const edge of edgeMap.values()) {
      if (!includedIds.has(edge.source) || !includedIds.has(edge.target)) continue;
      edges.push({
        source: edge.source,
        target: edge.target,
        quotes: edge.quotes,
        bidirectional: edgeMap.has(`${edge.target}\0${edge.source}`),
      });
    }

    nodes.sort((a, b) => b.degree - a.degree || a.id.localeCompare(b.id));
    edges.sort((a, b) => a.source.localeCompare(b.source) || a.target.localeCompare(b.target));
    return { nodes, edges };
  }

  async function loadGraphPayload(dataUrl, fallbackUrl) {
    try {
      const res = await fetch(dataUrl, { credentials: 'same-origin' });
      if (res.ok) {
        const json = await res.json();
        if (Array.isArray(json.nodes) && Array.isArray(json.edges)) {
          return json;
        }
      }
    } catch {
      // Fall through to Hugo native JSON endpoint.
    }

    const fallbackRes = await fetch(fallbackUrl, { credentials: 'same-origin' });
    if (!fallbackRes.ok) {
      throw new Error(`HTTP ${fallbackRes.status}`);
    }
    const raw = await fallbackRes.json();
    return buildGraphFromHugoJson(raw);
  }

  function nodeRadius(node) {
    if (node.degree === 0) return 3.6;
    return Math.min(14.5, 4.8 + Math.sqrt(node.degree) * 2.05);
  }

  function stepConnectedForces(connected, edges, alpha, dragNode = null) {
    const count = connected.length;
    for (let i = 0; i < count; i += 1) {
      const a = connected[i];
      for (let j = i + 1; j < count; j += 1) {
        const b = connected[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let distSq = dx * dx + dy * dy;
        if (distSq < 1) {
          dx = (Math.random() - 0.5) * 2;
          dy = (Math.random() - 0.5) * 2;
          distSq = dx * dx + dy * dy;
        }
        const dist = Math.sqrt(distSq);

        const repulse = (1550 + (a.r + b.r) * 125) / distSq;
        const fx = (dx / dist) * repulse * alpha;
        const fy = (dy / dist) * repulse * alpha;

        if (a !== dragNode) {
          a.vx -= fx;
          a.vy -= fy;
        }
        if (b !== dragNode) {
          b.vx += fx;
          b.vy += fy;
        }

        const minDist = a.r + b.r + 20;
        if (dist < minDist) {
          const push = ((minDist - dist) / dist) * 0.42;
          const px = dx * push;
          const py = dy * push;
          if (a !== dragNode) {
            a.x -= px;
            a.y -= py;
          }
          if (b !== dragNode) {
            b.x += px;
            b.y += py;
          }
        }
      }
    }

    for (const edge of edges) {
      const a = edge.sourceNode;
      const b = edge.targetNode;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.hypot(dx, dy) || 1;
      const rest = 88 + (a.r + b.r) * 2.4;
      const force = ((dist - rest) / dist) * 0.068 * alpha;
      const fx = dx * force;
      const fy = dy * force;
      if (a !== dragNode) {
        a.vx += fx;
        a.vy += fy;
      }
      if (b !== dragNode) {
        b.vx -= fx;
        b.vy -= fy;
      }
    }

    for (const n of connected) {
      if (n === dragNode) {
        n.vx = 0;
        n.vy = 0;
        continue;
      }
      const pull = n.degree >= 6 ? 0.022 : 0.011;
      n.vx -= n.x * pull * alpha;
      n.vy -= n.y * pull * alpha;
      n.vx *= 0.82;
      n.vy *= 0.82;
      n.x += n.vx;
      n.y += n.vy;
    }
  }

  function computeBaseLayout(rawNodes, rawEdges) {
    const rand = seededRandom(20260829);
    const nodes = rawNodes.map((n) => ({
      ...n,
      r: nodeRadius(n),
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      homeX: 0,
      homeY: 0,
      phase: rand() * Math.PI * 2,
    }));

    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    const edges = [];

    for (const e of rawEdges) {
      const sourceNode = nodeMap.get(e.source);
      const targetNode = nodeMap.get(e.target);
      if (!sourceNode || !targetNode) continue;
      edges.push({ source: e.source, target: e.target, quotes: e.quotes, bidirectional: e.bidirectional, sourceNode, targetNode });
    }

    const connected = nodes.filter((n) => n.degree > 0);
    const isolated = nodes.filter((n) => n.degree === 0);

    const sectionAngles = {
      summary: -Math.PI * 0.5,
      posts: Math.PI * 0.15,
      excerpt: Math.PI * 0.85,
      moments: -Math.PI * 0.1,
      about: -Math.PI * 0.85,
      other: Math.PI * 0.55,
    };

    for (let i = 0; i < connected.length; i += 1) {
      const node = connected[i];
      const baseAngle = sectionAngles[node.section] ?? 0;
      const spread = (rand() - 0.5) * 2.1;
      const dist = node.degree >= 8 ? 35 + rand() * 55 : 80 + rand() * 190;
      node.x = Math.cos(baseAngle + spread) * dist;
      node.y = Math.sin(baseAngle + spread) * dist;
    }

    const ticks = 210;
    for (let t = 0; t < ticks; t += 1) {
      const alpha = 1 - t / ticks;
      stepConnectedForces(connected, edges, alpha * 0.85 + 0.08, null);
    }

    if (connected.length > 0) {
      let cx = 0;
      let cy = 0;
      for (const n of connected) {
        cx += n.x;
        cy += n.y;
      }
      cx /= connected.length;
      cy /= connected.length;
      for (const n of connected) {
        n.x -= cx;
        n.y -= cy;
        n.vx = 0;
        n.vy = 0;
        n.homeX = n.x;
        n.homeY = n.y;
      }
    }

    let coreRadius = 240;
    for (const n of connected) {
      const d = Math.hypot(n.x, n.y) + n.r;
      if (d > coreRadius) coreRadius = d;
    }
    const haloInner = coreRadius + 78;
    const haloSpan = Math.max(120, Math.sqrt(isolated.length) * 14);

    isolated.sort(
      (a, b) =>
        (SECTION_META[a.section]?.order ?? 9) - (SECTION_META[b.section]?.order ?? 9) ||
        a.id.localeCompare(b.id),
    );

    const goldenAngle = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < isolated.length; i += 1) {
      const node = isolated[i];
      const frac = isolated.length > 1 ? i / (isolated.length - 1) : 0;
      const angle = frac * Math.PI * 2 + (rand() - 0.5) * 0.09 + (i % 3) * 0.02;
      const radialWave = (Math.sin(i * goldenAngle) * 0.5 + 0.5) * haloSpan;
      const r = haloInner + radialWave;
      node.x = Math.cos(angle) * r;
      node.y = Math.sin(angle) * r;
      node.homeX = node.x;
      node.homeY = node.y;
    }

    return {
      nodes: nodes.map((n) => ({
        id: n.id,
        url: n.url,
        title: n.title,
        section: n.section,
        date: n.date,
        isMomentEntry: n.isMomentEntry,
        inDegree: n.inDegree,
        outDegree: n.outDegree,
        degree: n.degree,
        r: n.r,
        baseX: n.x,
        baseY: n.y,
        phase: n.phase,
      })),
      edges: edges.map((e) => ({
        source: e.source,
        target: e.target,
        quotes: e.quotes,
        bidirectional: e.bidirectional,
      })),
    };
  }

  function instantiateLayout(baseLayout) {
    const nodes = baseLayout.nodes.map((n) => ({
      id: n.id,
      url: n.url,
      title: n.title,
      section: n.section,
      date: n.date,
      isMomentEntry: n.isMomentEntry,
      inDegree: n.inDegree,
      outDegree: n.outDegree,
      degree: n.degree,
      r: n.r,
      x: n.baseX,
      y: n.baseY,
      vx: 0,
      vy: 0,
      homeX: n.baseX,
      homeY: n.baseY,
      phase: n.phase,
    }));

    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    const adjacency = new Map(nodes.map((n) => [n.id, new Set()]));
    const edges = [];

    for (const e of baseLayout.edges) {
      const sourceNode = nodeMap.get(e.source);
      const targetNode = nodeMap.get(e.target);
      if (!sourceNode || !targetNode) continue;
      adjacency.get(sourceNode.id).add(targetNode.id);
      adjacency.get(targetNode.id).add(sourceNode.id);
      edges.push({ ...e, sourceNode, targetNode });
    }

    return { nodes, edges, nodeMap, adjacency };
  }

  function warm(dataUrl = '/graph-data.json', fallbackUrl = '/graph/index.json') {
    const key = `${dataUrl}\0${fallbackUrl}`;
    if (!layoutCache.has(key)) {
      const promise = loadGraphPayload(dataUrl, fallbackUrl)
        .then((payload) => computeBaseLayout(payload.nodes || [], payload.edges || []))
        .catch((error) => {
          layoutCache.delete(key);
          throw error;
        });
      layoutCache.set(key, promise);
    }
    return layoutCache.get(key);
  }

  // ---- On-demand article HTML preview loader & sanitizer ----
  function sanitizePreviewFragment(root, baseUrl) {
    const clone = root.cloneNode(true);
    const removeSelectors = [
      'script',
      'style',
      'noscript',
      'iframe',
      '#TableOfContents',
      '.comments',
      '.post-nav',
      '.anchor',
      '.moment-entry__permalink',
    ];
    for (const el of clone.querySelectorAll(removeSelectors.join(','))) {
      el.remove();
    }

    const rewriteUrl = (val) => {
      if (!val) return val;
      const trimmed = val.trim();
      if (/^(?:data:|blob:|mailto:|tel:|#)/i.test(trimmed)) return trimmed;
      if (/^javascript:/i.test(trimmed)) return '';
      try {
        return new URL(trimmed, baseUrl).href;
      } catch {
        return trimmed;
      }
    };

    for (const el of clone.querySelectorAll('*')) {
      for (const attr of Array.from(el.attributes)) {
        if (attr.name.toLowerCase().startsWith('on')) {
          el.removeAttribute(attr.name);
        }
      }

      if (el.hasAttribute('href')) {
        const rewritten = rewriteUrl(el.getAttribute('href'));
        if (rewritten) {
          el.setAttribute('href', rewritten);
          if (el.tagName.toLowerCase() === 'a') {
            el.setAttribute('target', '_blank');
            el.setAttribute('rel', 'noopener');
          }
        } else {
          el.removeAttribute('href');
        }
      }

      if (el.hasAttribute('src')) {
        const rewritten = rewriteUrl(el.getAttribute('src'));
        if (rewritten) {
          el.setAttribute('src', rewritten);
        } else {
          el.removeAttribute('src');
        }
      }

      if (el.hasAttribute('srcset')) {
        const parts = (el.getAttribute('srcset') || '')
          .split(',')
          .map((part) => {
            const tokens = part.trim().split(/\s+/);
            if (!tokens[0]) return '';
            tokens[0] = rewriteUrl(tokens[0]);
            return tokens.join(' ');
          })
          .filter(Boolean);
        if (parts.length > 0) {
          el.setAttribute('srcset', parts.join(', '));
        } else {
          el.removeAttribute('srcset');
        }
      }
    }

    return clone.innerHTML;
  }

  async function fetchParsedPage(pathname) {
    if (pageHtmlCache.has(pathname)) return pageHtmlCache.get(pathname);
    const promise = fetch(pathname, { credentials: 'same-origin' }).then(async (res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const html = await res.text();
      return new DOMParser().parseFromString(html, 'text/html');
    });
    pageHtmlCache.set(pathname, promise);
    try {
      return await promise;
    } catch (error) {
      pageHtmlCache.delete(pathname);
      throw error;
    }
  }

  async function loadArticlePreview(node) {
    if (articlePreviewCache.has(node.id)) return articlePreviewCache.get(node.id);

    const absoluteUrl = new URL(node.url, window.location.origin);
    const doc = await fetchParsedPage(absoluteUrl.pathname);

    let sourceEl = null;
    if (node.isMomentEntry && absoluteUrl.hash.length > 1) {
      const targetId = decodeURIComponent(absoluteUrl.hash.slice(1));
      const articleEl = doc.getElementById(targetId);
      sourceEl = articleEl?.querySelector('.moment-entry__body') || articleEl;
    } else {
      sourceEl = doc.querySelector('.main') || doc.body;
    }

    const html = sourceEl ? sanitizePreviewFragment(sourceEl, absoluteUrl.href) : '';
    articlePreviewCache.set(node.id, html);
    return html;
  }

  function mount(stage, options = {}) {
    const mode = options.mode === 'overlay' ? 'overlay' : 'standalone';
    const originPath = options.originPath ? normalizePath(options.originPath) : null;
    const onExitRequest = typeof options.onExitRequest === 'function' ? options.onExitRequest : null;
    const dataUrl = options.dataUrl || stage.dataset.graphUrl || '/graph-data.json';
    const fallbackUrl = options.fallbackUrl || stage.dataset.fallbackUrl || '/graph/index.json';

    const canvas = stage.querySelector('.graph-canvas');
    const exitBtn = stage.querySelector('.graph-exit');
    const legendEl = stage.querySelector('.graph-legend');
    const toggleIsolatedBtn = stage.querySelector('#graph-toggle-isolated, [data-graph-role="toggle-isolated"]');
    const resetViewBtn = stage.querySelector('#graph-reset-view, [data-graph-role="reset-view"]');

    const articlePopoverEl = stage.querySelector('.graph-article-popover');
    const articleBadgeEl = stage.querySelector('.graph-badge');
    const articleDateEl = stage.querySelector('.graph-article-popover__date');
    const articleStatsEl = stage.querySelector('.graph-article-popover__stats');
    const articleTitleEl = stage.querySelector('.graph-article-popover__title');
    const articleBodyEl = stage.querySelector('.graph-article-popover__body');
    const articleLinkEl = stage.querySelector('.graph-article-popover__open');
    const articleCloseBtn = stage.querySelector('.graph-article-popover__close');

    const quotePopoverEl = stage.querySelector('.graph-quote-popover');
    const quoteSourceEl = stage.querySelector('.graph-quote-popover__source');
    const quoteTargetEl = stage.querySelector('.graph-quote-popover__target');
    const quoteListEl = stage.querySelector('.graph-quote-popover__list');
    const quoteCloseBtn = stage.querySelector('.graph-quote-popover__close');

    const ctx = canvas ? canvas.getContext('2d') : null;
    if (!canvas || !ctx) {
      return {
        ready: Promise.resolve(),
        playExit: () => Promise.resolve(),
        destroy: () => {},
        resize: () => {},
      };
    }

    const ac = new AbortController();
    const { signal } = ac;
    let destroyed = false;
    let rafId = 0;
    let activePreviewReqId = 0;
    let exitTimerId = 0;
    let diveTimerId = 0;
    let resolveExitWait = null;

    const state = {
      width: 1,
      height: 1,
      dpr: 1,
      nodes: [],
      edges: [],
      nodeMap: new Map(),
      adjacency: new Map(),
      activeSections: new Set(Object.keys(SECTION_META)),
      hideIsolated: false,
      camera: { x: 0, y: 0, scale: 1 },
      cameraAnim: null,
      revealAnim: null,
      hoveredNode: null,
      hoveredEdge: null,
      pinnedNode: null,
      pinnedEdge: null,
      previewNode: null,
      previewAnchor: null,
      originNodeId: null,
      originPulseStart: 0,
      returnUrl: options.returnUrl || resolveReturnUrl(),
      exiting: false,
      dragNode: null,
      panStart: null,
      pointerDownPos: null,
      didDrag: false,
      articlePopoverHover: false,
      articleShowTimer: null,
      articleHideTimer: null,
      quotePopoverHover: false,
      quoteHideTimer: null,
      simAlpha: 0,
      activeTouches: new Map(),
      pinchStartDist: 0,
      pinchStartScale: 1,
      pinchStartMid: null,
      pinchStartCam: null,
      lastPointer: { x: 0, y: 0 },
      gestureActive: false,
      gestureLastScale: 1,
      loaded: false,
    };

    function isNodeVisible(node) {
      if (!state.activeSections.has(node.section)) return false;
      if (state.hideIsolated && node.degree === 0) return false;
      return true;
    }

    function isEdgeVisible(edge) {
      return isNodeVisible(edge.sourceNode) && isNodeVisible(edge.targetNode);
    }

    function worldToScreen(wx, wy) {
      return {
        x: wx * state.camera.scale + state.width * 0.5 + state.camera.x,
        y: wy * state.camera.scale + state.height * 0.5 + state.camera.y,
      };
    }

    function screenToWorld(sx, sy) {
      return {
        x: (sx - state.width * 0.5 - state.camera.x) / state.camera.scale,
        y: (sy - state.height * 0.5 - state.camera.y) / state.camera.scale,
      };
    }

    function computeFitCamera(nodesToFit) {
      const list = nodesToFit && nodesToFit.length > 0 ? nodesToFit : state.nodes;
      if (list.length === 0) return { x: 0, y: 0, scale: 1 };

      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const n of list) {
        if (n.x - n.r < minX) minX = n.x - n.r;
        if (n.x + n.r > maxX) maxX = n.x + n.r;
        if (n.y - n.r < minY) minY = n.y - n.r;
        if (n.y + n.r > maxY) maxY = n.y + n.r;
      }

      const spanX = Math.max(120, maxX - minX);
      const spanY = Math.max(120, maxY - minY);
      const padX = Math.max(70, state.width * 0.08);
      const padY = Math.max(76, state.height * 0.1);
      const scale = Math.min(
        1.35,
        Math.max(0.28, Math.min((state.width - padX * 2) / spanX, (state.height - padY * 2) / spanY)),
      );
      const midX = (minX + maxX) * 0.5;
      const midY = (minY + maxY) * 0.5;
      return {
        x: -midX * scale,
        y: -midY * scale - 8,
        scale,
      };
    }

    function computeNodeZoomCamera(node, targetScale) {
      const scale = Math.min(5.0, Math.max(0.22, targetScale));
      return {
        scale,
        x: -node.x * scale,
        y: -node.y * scale,
      };
    }

    function computeCenterZoomCamera(baseCam, zoomMultiplier) {
      const scale = Math.min(3.5, Math.max(0.22, baseCam.scale * zoomMultiplier));
      const ratio = baseCam.scale > 0 ? scale / baseCam.scale : 1;
      return {
        scale,
        x: baseCam.x * ratio,
        y: baseCam.y * ratio,
      };
    }

    function animateCameraTo(target, duration = 420, easing = easeInOutCubic) {
      if (reducedMotionMedia.matches || duration <= 0) {
        state.camera = { ...target };
        state.cameraAnim = null;
        return;
      }
      state.cameraAnim = {
        start: performance.now(),
        duration,
        from: { ...state.camera },
        to: { ...target },
        easing,
      };
    }

    function computeEdgeGeometry(edge) {
      const s = worldToScreen(edge.sourceNode.x, edge.sourceNode.y);
      const t = worldToScreen(edge.targetNode.x, edge.targetNode.y);
      const dx = t.x - s.x;
      const dy = t.y - s.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 1) return null;

      const ux = dx / dist;
      const uy = dy / dist;
      const nx = -uy;
      const ny = ux;

      const curvature = edge.bidirectional ? Math.min(54, dist * 0.22) : Math.min(34, dist * 0.13);
      const cx = (s.x + t.x) * 0.5 + nx * curvature;
      const cy = (s.y + t.y) * 0.5 + ny * curvature;

      const rStart = edge.sourceNode.r * state.camera.scale + 2.5;
      const rEnd = edge.targetNode.r * state.camera.scale + 4.5;

      const startDirX = cx - s.x;
      const startDirY = cy - s.y;
      const startLen = Math.hypot(startDirX, startDirY) || 1;
      const x0 = s.x + (startDirX / startLen) * rStart;
      const y0 = s.y + (startDirY / startLen) * rStart;

      const endDirX = t.x - cx;
      const endDirY = t.y - cy;
      const endLen = Math.hypot(endDirX, endDirY) || 1;
      const x2 = t.x - (endDirX / endLen) * rEnd;
      const y2 = t.y - (endDirY / endLen) * rEnd;

      const angle = Math.atan2(endDirY, endDirX);
      return { x0, y0, cx, cy, x2, y2, angle };
    }

    function pointToQuadraticDistance(px, py, geom) {
      let bestSq = Infinity;
      const steps = 16;
      for (let i = 0; i <= steps; i += 1) {
        const t = i / steps;
        const omt = 1 - t;
        const bx = omt * omt * geom.x0 + 2 * omt * t * geom.cx + t * t * geom.x2;
        const by = omt * omt * geom.y0 + 2 * omt * t * geom.cy + t * t * geom.y2;
        const dSq = (px - bx) * (px - bx) + (py - by) * (py - by);
        if (dSq < bestSq) bestSq = dSq;
      }
      return Math.sqrt(bestSq);
    }

    function findNodeAt(sx, sy, hitPadding = 5) {
      let best = null;
      let bestDist = Infinity;
      for (const node of state.nodes) {
        if (!isNodeVisible(node)) continue;
        const pos = worldToScreen(node.x, node.y);
        const r = Math.max(7, node.r * state.camera.scale + hitPadding);
        const d = Math.hypot(sx - pos.x, sy - pos.y);
        if (d <= r && d < bestDist) {
          best = node;
          bestDist = d;
        }
      }
      return best;
    }

    function findEdgeAt(sx, sy, threshold = 11) {
      let best = null;
      let bestDist = threshold;
      for (const edge of state.edges) {
        if (!isEdgeVisible(edge)) continue;
        const geom = computeEdgeGeometry(edge);
        if (!geom) continue;
        const d = pointToQuadraticDistance(sx, sy, geom);
        if (d < bestDist) {
          bestDist = d;
          best = { edge, geom };
        }
      }
      return best;
    }

    function buildLegend() {
      if (!legendEl) return;
      const counts = new Map();
      for (const node of state.nodes) {
        counts.set(node.section, (counts.get(node.section) || 0) + 1);
      }

      const sections = Object.keys(SECTION_META)
        .filter((key) => (counts.get(key) || 0) > 0)
        .sort((a, b) => SECTION_META[a].order - SECTION_META[b].order);

      legendEl.innerHTML = '';
      for (const section of sections) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'graph-legend__item';
        btn.dataset.section = section;
        btn.setAttribute('aria-pressed', 'true');

        const dot = document.createElement('span');
        dot.className = 'graph-legend__dot';
        dot.style.backgroundColor = sectionColor(section);

        const label = document.createElement('span');
        label.textContent = sectionLabel(section);

        btn.appendChild(dot);
        btn.appendChild(label);
        btn.addEventListener(
          'click',
          () => {
            const active = state.activeSections.has(section);
            if (active && state.activeSections.size === 1) {
              for (const key of sections) state.activeSections.add(key);
            } else if (active) {
              state.activeSections.delete(section);
            } else {
              state.activeSections.add(section);
            }
            syncLegendVisuals();
            if (state.pinnedNode && !isNodeVisible(state.pinnedNode)) {
              hideArticlePopover(true);
            }
            if (state.pinnedEdge && !isEdgeVisible(state.pinnedEdge)) {
              hideQuotePopover(true);
            }
          },
          { signal },
        );

        legendEl.appendChild(btn);
      }
    }

    function syncLegendVisuals() {
      if (!legendEl) return;
      for (const btn of legendEl.querySelectorAll('.graph-legend__item')) {
        const sec = btn.dataset.section;
        const pressed = state.activeSections.has(sec);
        btn.setAttribute('aria-pressed', pressed ? 'true' : 'false');
        const dot = btn.querySelector('.graph-legend__dot');
        if (dot) dot.style.backgroundColor = sectionColor(sec);
      }
      if ((state.hoveredNode || state.pinnedNode) && articleBadgeEl) {
        const activeNode = state.pinnedNode || state.hoveredNode;
        articleBadgeEl.style.backgroundColor = sectionColor(activeNode.section);
      }
    }

    // ---- Node Hover / Tap Article Preview Popover ----
    function positionFloatingCard(el, anchorX, anchorY, gap = 22) {
      if (!el || mobileMedia.matches) return;
      const margin = 16;
      const topSafe = 66;
      const bottomSafe = 58;
      const rect = el.getBoundingClientRect();
      const rightSpace = state.width - margin - (anchorX + gap);
      const leftSpace = anchorX - gap - margin;

      let left;
      let top = anchorY - rect.height * 0.35;

      if (rightSpace >= rect.width) {
        left = anchorX + gap;
      } else if (leftSpace >= rect.width) {
        left = anchorX - gap - rect.width;
      } else if (rightSpace >= leftSpace) {
        left = Math.min(state.width - rect.width - margin, anchorX + gap);
        top = anchorY + gap;
        if (top + rect.height > state.height - bottomSafe) {
          top = Math.max(topSafe, anchorY - gap - rect.height);
        }
      } else {
        left = Math.max(margin, anchorX - gap - rect.width);
        top = anchorY + gap;
        if (top + rect.height > state.height - bottomSafe) {
          top = Math.max(topSafe, anchorY - gap - rect.height);
        }
      }

      left = Math.max(margin, Math.min(state.width - rect.width - margin, left));
      top = Math.max(topSafe, Math.min(state.height - rect.height - bottomSafe, top));

      el.style.left = `${Math.round(left)}px`;
      el.style.top = `${Math.round(top)}px`;
    }

    function pointInTriangle(px, py, ax, ay, bx, by, cx, cy) {
      const d1 = (px - bx) * (ay - by) - (ax - bx) * (py - by);
      const d2 = (px - cx) * (by - cy) - (bx - cx) * (py - cy);
      const d3 = (px - ax) * (cy - ay) - (cx - ax) * (py - ay);
      const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
      const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
      return !(hasNeg && hasPos);
    }

    function isInArticleCorridor(px, py) {
      if (!articlePopoverEl || articlePopoverEl.hidden || state.pinnedNode || !state.previewAnchor) {
        return false;
      }
      const stageRect = stage.getBoundingClientRect();
      const popRect = articlePopoverEl.getBoundingClientRect();
      const left = popRect.left - stageRect.left;
      const right = popRect.right - stageRect.left;
      const top = popRect.top - stageRect.top;
      const bottom = popRect.bottom - stageRect.top;
      const pad = 12;

      if (px >= left - 4 && px <= right + 4 && py >= top - 4 && py <= bottom + 4) {
        return true;
      }

      const ax = state.previewAnchor.x;
      const ay = state.previewAnchor.y;

      if (left >= ax - 4 && pointInTriangle(px, py, ax - pad, ay, left + 4, top - pad, left + 4, bottom + pad)) {
        return true;
      }
      if (right <= ax + 4 && pointInTriangle(px, py, ax + pad, ay, right - 4, top - pad, right - 4, bottom + pad)) {
        return true;
      }
      if (top >= ay - 4 && pointInTriangle(px, py, ax, ay - pad, left - pad, top + 4, right + pad, top + 4)) {
        return true;
      }
      if (bottom <= ay + 4 && pointInTriangle(px, py, ax, ay + pad, left - pad, bottom - 4, right + pad, bottom - 4)) {
        return true;
      }
      return false;
    }

    function articleGapForNode(node) {
      return Math.max(10, Math.round(node.r * state.camera.scale) + 8);
    }

    function showArticlePopover(node, anchorX, anchorY, pinned = false) {
      if (!articlePopoverEl) return;
      if (state.articleHideTimer) {
        clearTimeout(state.articleHideTimer);
        state.articleHideTimer = null;
      }
      hideQuotePopover(true);

      state.previewNode = node;
      state.previewAnchor = { x: anchorX, y: anchorY };

      if (pinned) {
        state.pinnedNode = node;
        articlePopoverEl.classList.add('is-pinned');
      } else {
        articlePopoverEl.classList.remove('is-pinned');
      }

      if (articleBadgeEl) {
        articleBadgeEl.textContent = node.isMomentEntry ? '此刻 · 单条' : sectionLabel(node.section);
        articleBadgeEl.style.backgroundColor = sectionColor(node.section);
      }
      if (articleDateEl) articleDateEl.textContent = node.date || '';
      if (articleStatsEl) {
        articleStatsEl.textContent =
          node.degree === 0 ? '' : `出链 ${node.outDegree} · 入链 ${node.inDegree}`;
      }
      if (articleTitleEl) articleTitleEl.textContent = node.title;
      if (articleLinkEl) articleLinkEl.href = node.url;
      if (articleBodyEl) {
        articleBodyEl.scrollTop = 0;
        const cached = articlePreviewCache.get(node.id);
        if (cached !== undefined) {
          articleBodyEl.innerHTML =
            cached || '<p class="graph-article-popover__empty">暂无可预览的正文内容。</p>';
        } else {
          articleBodyEl.innerHTML = '<p class="graph-article-popover__loading">正在加载原文…</p>';
        }
      }

      const gap = articleGapForNode(node);
      articlePopoverEl.hidden = false;
      positionFloatingCard(articlePopoverEl, anchorX, anchorY, gap);

      if (articlePreviewCache.get(node.id) === undefined && articleBodyEl) {
        const reqId = ++activePreviewReqId;
        loadArticlePreview(node)
          .then((html) => {
            if (destroyed || reqId !== activePreviewReqId || articlePopoverEl.hidden) return;
            articleBodyEl.innerHTML =
              html || '<p class="graph-article-popover__empty">暂无可预览的正文内容。</p>';
            positionFloatingCard(articlePopoverEl, anchorX, anchorY, gap);
          })
          .catch(() => {
            if (destroyed || reqId !== activePreviewReqId || articlePopoverEl.hidden) return;
            articleBodyEl.innerHTML =
              '<p class="graph-article-popover__empty">原文加载失败，单击节点可直接打开。</p>';
          });
      }
    }

    function scheduleShowArticlePopover(node) {
      if (!articlePopoverEl) return;
      if (state.articleShowTimer) clearTimeout(state.articleShowTimer);
      if (state.articleHideTimer) {
        clearTimeout(state.articleHideTimer);
        state.articleHideTimer = null;
      }

      const pos = worldToScreen(node.x, node.y);
      const delay = !articlePopoverEl.hidden && !state.pinnedNode ? 80 : 140;
      state.articleShowTimer = setTimeout(() => {
        if (!destroyed && !state.exiting && state.hoveredNode === node && !state.dragNode && !state.panStart) {
          showArticlePopover(node, pos.x, pos.y, false);
        }
      }, delay);
    }

    function scheduleHideArticlePopover(delay = 380) {
      if (state.articleShowTimer) {
        clearTimeout(state.articleShowTimer);
        state.articleShowTimer = null;
      }
      if (state.pinnedNode) return;
      if (state.articleHideTimer) clearTimeout(state.articleHideTimer);
      state.articleHideTimer = setTimeout(() => {
        if (!destroyed && !state.articlePopoverHover && !state.hoveredNode && !state.pinnedNode) {
          if (articlePopoverEl) articlePopoverEl.hidden = true;
          state.previewNode = null;
          state.previewAnchor = null;
        }
      }, delay);
    }

    function hideArticlePopover(force = false) {
      if (state.articleShowTimer) {
        clearTimeout(state.articleShowTimer);
        state.articleShowTimer = null;
      }
      if (state.articleHideTimer) {
        clearTimeout(state.articleHideTimer);
        state.articleHideTimer = null;
      }
      if (force) {
        state.pinnedNode = null;
        if (articlePopoverEl) articlePopoverEl.classList.remove('is-pinned');
      }
      activePreviewReqId += 1;
      if (articlePopoverEl) articlePopoverEl.hidden = true;
      state.previewNode = null;
      state.previewAnchor = null;
    }

    // ---- Edge Hover / Tap Citation Quote Popover ----
    function renderQuoteContent(container, quote) {
      const p = document.createElement('p');
      p.className = 'graph-quote-item';
      const { text, start, end } = quote;

      if (
        typeof start === 'number' &&
        typeof end === 'number' &&
        start >= 0 &&
        end > start &&
        end <= text.length
      ) {
        if (start > 0) p.appendChild(document.createTextNode(text.slice(0, start)));
        const mark = document.createElement('mark');
        mark.textContent = text.slice(start, end);
        p.appendChild(mark);
        if (end < text.length) p.appendChild(document.createTextNode(text.slice(end)));
      } else {
        p.textContent = text;
      }

      container.appendChild(p);
    }

    function showQuotePopover(edge, screenX, screenY, pinned = false) {
      if (!quotePopoverEl) return;
      if (state.quoteHideTimer) {
        clearTimeout(state.quoteHideTimer);
        state.quoteHideTimer = null;
      }
      hideArticlePopover(true);

      if (pinned) {
        state.pinnedEdge = edge;
        quotePopoverEl.classList.add('is-pinned');
      } else {
        quotePopoverEl.classList.remove('is-pinned');
      }

      if (quoteSourceEl) quoteSourceEl.textContent = edge.sourceNode.title;
      if (quoteTargetEl) quoteTargetEl.textContent = edge.targetNode.title;
      if (quoteListEl) {
        quoteListEl.innerHTML = '';
        for (const quote of edge.quotes) {
          renderQuoteContent(quoteListEl, quote);
        }
      }

      quotePopoverEl.hidden = false;
      positionFloatingCard(quotePopoverEl, screenX, screenY, 16);
    }

    function scheduleHideQuotePopover() {
      if (state.pinnedEdge) return;
      if (state.quoteHideTimer) clearTimeout(state.quoteHideTimer);
      state.quoteHideTimer = setTimeout(() => {
        if (!destroyed && !state.quotePopoverHover && !state.hoveredEdge && !state.pinnedEdge) {
          if (quotePopoverEl) quotePopoverEl.hidden = true;
        }
      }, 260);
    }

    function hideQuotePopover(force = false) {
      if (force) {
        state.pinnedEdge = null;
        if (quotePopoverEl) quotePopoverEl.classList.remove('is-pinned');
      }
      if (state.quoteHideTimer) {
        clearTimeout(state.quoteHideTimer);
        state.quoteHideTimer = null;
      }
      if (quotePopoverEl) quotePopoverEl.hidden = true;
    }

    function playExit(durationMs = EXIT_DURATION_MS) {
      if (destroyed) return Promise.resolve();
      state.exiting = true;
      state.dragNode = null;
      state.panStart = null;
      state.hoveredNode = null;
      state.hoveredEdge = null;
      canvas.style.pointerEvents = 'none';
      hideArticlePopover(true);
      hideQuotePopover(true);

      if (reducedMotionMedia.matches || durationMs <= 0 || state.nodes.length === 0) {
        return Promise.resolve();
      }

      const fitCam = computeFitCamera(state.nodes.filter(isNodeVisible));
      const originNode = originPath ? state.nodeMap.get(originPath) : null;
      const targetCam =
        originNode && isNodeVisible(originNode)
          ? computeNodeZoomCamera(originNode, Math.max(fitCam.scale * 2.1, state.camera.scale * 1.65))
          : computeCenterZoomCamera(state.camera, 1.32);

      animateCameraTo(targetCam, durationMs, easeOutQuart);

      return new Promise((resolve) => {
        resolveExitWait = resolve;
        exitTimerId = window.setTimeout(() => {
          exitTimerId = 0;
          const done = resolveExitWait;
          resolveExitWait = null;
          if (done) done();
        }, durationMs);
      });
    }

    function requestExit() {
      if (state.exiting || destroyed) return;
      if (mode === 'overlay' && onExitRequest) {
        onExitRequest();
        return;
      }
      const target = state.returnUrl || '/';
      stage.classList.add('is-leaving');
      playExit(STANDALONE_EXIT_DURATION_MS).then(() => {
        if (!destroyed) {
          window.location.href = target;
        }
      });
    }

    function diveIntoNode(node, url) {
      if (state.exiting || destroyed) return;
      const targetUrl = url || node?.url;
      if (!targetUrl) return;

      if (mode === 'overlay' && onExitRequest && isSameOriginPage(targetUrl, originPath)) {
        onExitRequest();
        return;
      }

      state.exiting = true;
      state.dragNode = null;
      state.panStart = null;
      state.hoveredNode = null;
      state.hoveredEdge = null;
      canvas.style.pointerEvents = 'none';
      hideArticlePopover(true);
      hideQuotePopover(true);

      try {
        fetch(targetUrl, { credentials: 'same-origin' }).catch(() => {});
      } catch {
        // Ignore prefetch errors.
      }

      if (reducedMotionMedia.matches || !node) {
        window.location.href = targetUrl;
        return;
      }

      const fitCam = computeFitCamera(state.nodes.filter(isNodeVisible));
      const targetScale = Math.min(5.0, Math.max(state.camera.scale * 1.85, fitCam.scale * 2.2));
      stage.classList.add('is-diving');
      animateCameraTo(computeNodeZoomCamera(node, targetScale), DIVE_DURATION_MS, easeOutQuart);

      diveTimerId = window.setTimeout(() => {
        diveTimerId = 0;
        if (!destroyed) {
          window.location.href = targetUrl;
        }
      }, DIVE_DURATION_MS);
    }

    function resize() {
      if (destroyed) return;
      const rect = stage.getBoundingClientRect();
      state.width = Math.max(1, Math.round(rect.width));
      state.height = Math.max(1, Math.round(rect.height));
      state.dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(state.width * state.dpr);
      canvas.height = Math.round(state.height * state.dpr);
    }

    function drawArrowhead(tipX, tipY, angle, size, fillStyle) {
      ctx.save();
      ctx.translate(tipX, tipY);
      ctx.rotate(angle);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(-size, -size * 0.46);
      ctx.lineTo(-size * 0.78, 0);
      ctx.lineTo(-size, size * 0.46);
      ctx.closePath();
      ctx.fillStyle = fillStyle;
      ctx.fill();
      ctx.restore();
    }

    function render(now) {
      if (destroyed) return;

      if (state.cameraAnim) {
        const anim = state.cameraAnim;
        const t = Math.min(1, (now - anim.start) / anim.duration);
        const e = anim.easing ? anim.easing(t) : easeInOutCubic(t);
        state.camera.x = anim.from.x + (anim.to.x - anim.from.x) * e;
        state.camera.y = anim.from.y + (anim.to.y - anim.from.y) * e;
        state.camera.scale = anim.from.scale + (anim.to.scale - anim.from.scale) * e;
        if (t >= 1) state.cameraAnim = null;
      }

      if (state.simAlpha > 0.005) {
        const connected = state.nodes.filter((n) => n.degree > 0);
        stepConnectedForces(connected, state.edges, state.simAlpha, state.dragNode);
        state.simAlpha *= state.dragNode ? 0.94 : 0.88;
      }

      if (!reducedMotionMedia.matches) {
        const timeSec = now * 0.00045;
        for (const n of state.nodes) {
          if (n.degree === 0 && n !== state.dragNode) {
            n.x = n.homeX + Math.cos(timeSec + n.phase) * 2.6;
            n.y = n.homeY + Math.sin(timeSec * 0.85 + n.phase) * 2.6;
          }
        }
      }

      const tokens = themeTokens();
      ctx.save();
      ctx.scale(state.dpr, state.dpr);
      ctx.clearRect(0, 0, state.width, state.height);

      let revealProgress = 1;
      if (state.revealAnim) {
        revealProgress = Math.min(1, (now - state.revealAnim.start) / state.revealAnim.duration);
        if (revealProgress >= 1) state.revealAnim = null;
      }

      const activeEdge = state.hoveredEdge || state.pinnedEdge;
      const anchorNode = state.hoveredNode || state.pinnedNode;
      const neighborSet = anchorNode ? state.adjacency.get(anchorNode.id) : null;
      const hasHighlight = Boolean(activeEdge || anchorNode);

      const edgeReveal = state.revealAnim
        ? Math.max(0, Math.min(1, (revealProgress - 0.15) / 0.7))
        : 1;

      if (edgeReveal > 0.01) {
        const highlightedEdges = [];

        for (const edge of state.edges) {
          if (!isEdgeVisible(edge)) continue;
          const isActive =
            activeEdge === edge ||
            (!activeEdge && anchorNode && (edge.sourceNode === anchorNode || edge.targetNode === anchorNode));

          if (isActive) {
            highlightedEdges.push(edge);
            continue;
          }

          const geom = computeEdgeGeometry(edge);
          if (!geom) continue;

          ctx.save();
          ctx.globalAlpha = edgeReveal * (hasHighlight ? 0.22 : 1);
          ctx.beginPath();
          ctx.moveTo(geom.x0, geom.y0);
          ctx.quadraticCurveTo(geom.cx, geom.cy, geom.x2, geom.y2);
          ctx.strokeStyle = hasHighlight ? tokens.edgeDim : tokens.edgeBase;
          ctx.lineWidth = Math.max(0.85, Math.min(1.5, 1.05 * Math.sqrt(state.camera.scale)));
          ctx.stroke();

          const arrowSize = Math.max(5.5, Math.min(8.5, 6.8 * Math.sqrt(state.camera.scale)));
          drawArrowhead(
            geom.x2,
            geom.y2,
            geom.angle,
            arrowSize,
            hasHighlight ? tokens.edgeDim : tokens.edgeBase,
          );
          ctx.restore();
        }

        for (const edge of highlightedEdges) {
          const geom = computeEdgeGeometry(edge);
          if (!geom) continue;
          const isDirectlyHovered = activeEdge === edge;
          const strokeColor = isDirectlyHovered
            ? sectionColor(edge.sourceNode.section)
            : tokens.edgeHighlight;

          ctx.save();
          ctx.globalAlpha = edgeReveal;
          ctx.beginPath();
          ctx.moveTo(geom.x0, geom.y0);
          ctx.quadraticCurveTo(geom.cx, geom.cy, geom.x2, geom.y2);
          ctx.strokeStyle = strokeColor;
          ctx.lineWidth = isDirectlyHovered ? 2.4 : 1.75;
          ctx.stroke();

          const arrowSize = isDirectlyHovered ? 9.5 : 8;
          drawArrowhead(geom.x2, geom.y2, geom.angle, arrowSize, strokeColor);
          ctx.restore();
        }
      }

      const labelReveal = state.revealAnim
        ? Math.max(0, Math.min(1, (revealProgress - 0.45) / 0.55))
        : 1;
      const labelCandidates = [];

      for (const node of state.nodes) {
        if (!isNodeVisible(node)) continue;

        const pos = worldToScreen(node.x, node.y);
        const sx = pos.x;
        const sy = pos.y;
        const r = Math.max(2.6, node.r * state.camera.scale);

        if (sx < -40 || sx > state.width + 40 || sy < -40 || sy > state.height + 40) continue;

        let emphasis = 'normal';
        if (activeEdge) {
          if (node === activeEdge.sourceNode || node === activeEdge.targetNode) {
            emphasis = 'primary';
          } else {
            emphasis = 'dim';
          }
        } else if (anchorNode) {
          if (node === anchorNode) {
            emphasis = 'primary';
          } else if (neighborSet?.has(node.id)) {
            emphasis = 'neighbor';
          } else {
            emphasis = 'dim';
          }
        }

        const color = sectionColor(node.section);
        const alpha =
          emphasis === 'dim'
            ? 0.16
            : node.degree === 0 && emphasis === 'normal'
              ? 0.5
              : 0.94;

        ctx.save();
        ctx.globalAlpha = alpha;

        if (state.originNodeId === node.id && now >= state.originPulseStart) {
          const pulseElapsed = now - state.originPulseStart;
          if (pulseElapsed < 1400) {
            const pt = pulseElapsed / 1400;
            const pe = easeOutQuart(pt);
            ctx.beginPath();
            ctx.arc(sx, sy, r + pe * 28, 0, Math.PI * 2);
            ctx.strokeStyle = color;
            ctx.lineWidth = 1.6;
            ctx.globalAlpha = (1 - pt) * 0.65;
            ctx.stroke();
            ctx.globalAlpha = alpha;
          }
        }

        if (emphasis === 'primary') {
          ctx.beginPath();
          ctx.arc(sx, sy, r + 4.2, 0, Math.PI * 2);
          ctx.strokeStyle = tokens.ringHighlight;
          ctx.lineWidth = 1.4;
          ctx.stroke();
        }

        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();

        ctx.strokeStyle = tokens.haloStroke;
        ctx.lineWidth = emphasis === 'primary' ? 1.8 : 1.1;
        ctx.stroke();
        ctx.restore();

        if (labelReveal > 0.01) {
          let priority = 0;
          if (emphasis === 'primary') priority = 100;
          else if (emphasis === 'neighbor') priority = 70 + node.degree;
          else if (!hasHighlight) {
            if (node.degree >= 5) priority = 50 + node.degree;
            else if (node.degree >= 3 && state.camera.scale >= 0.9) priority = 35 + node.degree;
            else if (node.degree >= 1 && state.camera.scale >= 1.35) priority = 20 + node.degree;
            else if (state.camera.scale >= 2.1) priority = 10;
          }

          if (priority > 0) {
            labelCandidates.push({ node, sx, sy, r, priority, emphasis });
          }
        }
      }

      if (labelCandidates.length > 0 && labelReveal > 0.01) {
        labelCandidates.sort((a, b) => b.priority - a.priority);
        const placedBoxes = [];

        ctx.save();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';

        for (const item of labelCandidates) {
          const isPrimary = item.emphasis === 'primary';
          const fontSize = isPrimary ? 12.5 : item.node.degree >= 8 ? 12 : 11;
          ctx.font = `${isPrimary ? 600 : 400} ${fontSize}px -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Noto Sans CJK SC", serif`;

          const rawTitle = item.node.title;
          const text = !isPrimary && rawTitle.length > 14 ? `${rawTitle.slice(0, 14)}…` : rawTitle;
          const textW = ctx.measureText(text).width;
          const x = item.sx;
          const y = item.sy + item.r + 5;
          const box = {
            left: x - textW * 0.5 - 4,
            right: x + textW * 0.5 + 4,
            top: y - 2,
            bottom: y + fontSize + 4,
          };

          if (!isPrimary) {
            let collides = false;
            for (const prev of placedBoxes) {
              if (
                box.left < prev.right &&
                box.right > prev.left &&
                box.top < prev.bottom &&
                box.bottom > prev.top
              ) {
                collides = true;
                break;
              }
            }
            if (collides) continue;
          }

          placedBoxes.push(box);
          ctx.globalAlpha = labelReveal * (isPrimary ? 1 : item.emphasis === 'neighbor' ? 0.94 : 0.84);
          ctx.lineWidth = 3.5;
          ctx.strokeStyle = tokens.labelHalo;
          ctx.lineJoin = 'round';
          ctx.strokeText(text, x, y);
          ctx.fillStyle = tokens.ink;
          ctx.fillText(text, x, y);
        }

        ctx.restore();
      }

      ctx.restore();
      rafId = requestAnimationFrame(render);
    }

    function zoomAt(sx, sy, factor) {
      state.cameraAnim = null;
      const worldBefore = screenToWorld(sx, sy);
      const nextScale = Math.min(6.0, Math.max(0.22, state.camera.scale * factor));
      state.camera.scale = nextScale;
      state.camera.x = sx - state.width * 0.5 - worldBefore.x * nextScale;
      state.camera.y = sy - state.height * 0.5 - worldBefore.y * nextScale;
    }

    function animateZoomAtCenter(factor) {
      const cx = state.width * 0.5;
      const cy = state.height * 0.5;
      const worldBefore = screenToWorld(cx, cy);
      const nextScale = Math.min(6.0, Math.max(0.22, state.camera.scale * factor));
      animateCameraTo(
        {
          scale: nextScale,
          x: cx - state.width * 0.5 - worldBefore.x * nextScale,
          y: cy - state.height * 0.5 - worldBefore.y * nextScale,
        },
        200,
      );
    }

    function pointerCoords(event) {
      const rect = canvas.getBoundingClientRect();
      return {
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
      };
    }

    function bindInteractions() {
      canvas.addEventListener(
        'pointerdown',
        (event) => {
          if (state.exiting) return;
          if (event.pointerType === 'mouse' && event.button !== 0) return;
          canvas.setPointerCapture(event.pointerId);
          const pos = pointerCoords(event);
          state.activeTouches.set(event.pointerId, pos);

          if (state.activeTouches.size === 2) {
            const pts = Array.from(state.activeTouches.values());
            state.pinchStartDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
            state.pinchStartScale = state.camera.scale;
            state.pinchStartMid = { x: (pts[0].x + pts[1].x) * 0.5, y: (pts[0].y + pts[1].y) * 0.5 };
            state.pinchStartCam = { ...state.camera };
            state.dragNode = null;
            state.panStart = null;
            state.didDrag = true;
            return;
          }

          state.pointerDownPos = pos;
          state.didDrag = false;
          state.cameraAnim = null;

          const hitNode = findNodeAt(pos.x, pos.y, event.pointerType === 'touch' ? 12 : 5);
          if (hitNode && event.pointerType !== 'touch') {
            state.dragNode = hitNode;
            canvas.classList.add('is-dragging');
          } else {
            state.panStart = { x: pos.x, y: pos.y, camX: state.camera.x, camY: state.camera.y };
            canvas.classList.add('is-dragging');
          }
        },
        { signal },
      );

      canvas.addEventListener(
        'pointermove',
        (event) => {
          if (state.exiting) return;
          const pos = pointerCoords(event);

          if (state.activeTouches.has(event.pointerId)) {
            state.activeTouches.set(event.pointerId, pos);
          }

          if (state.activeTouches.size === 2 && state.pinchStartMid && state.pinchStartCam) {
            const pts = Array.from(state.activeTouches.values());
            const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
            const mid = { x: (pts[0].x + pts[1].x) * 0.5, y: (pts[0].y + pts[1].y) * 0.5 };
            const nextScale = Math.min(6.0, Math.max(0.22, state.pinchStartScale * (dist / state.pinchStartDist)));
            const worldMidX =
              (state.pinchStartMid.x - state.width * 0.5 - state.pinchStartCam.x) / state.pinchStartScale;
            const worldMidY =
              (state.pinchStartMid.y - state.height * 0.5 - state.pinchStartCam.y) / state.pinchStartScale;
            state.camera.scale = nextScale;
            state.camera.x = mid.x - state.width * 0.5 - worldMidX * nextScale;
            state.camera.y = mid.y - state.height * 0.5 - worldMidY * nextScale;
            return;
          }

          if (state.pointerDownPos) {
            const moveDist = Math.hypot(pos.x - state.pointerDownPos.x, pos.y - state.pointerDownPos.y);
            if (moveDist > 5) {
              state.didDrag = true;
              hideArticlePopover(false);
              hideQuotePopover(false);
            }
          }

          if (state.dragNode) {
            const world = screenToWorld(pos.x, pos.y);
            state.dragNode.x = world.x;
            state.dragNode.y = world.y;
            if (state.dragNode.degree === 0) {
              state.dragNode.homeX = world.x;
              state.dragNode.homeY = world.y;
            } else {
              state.simAlpha = Math.max(state.simAlpha, 0.25);
            }
            return;
          }

          if (state.panStart) {
            state.camera.x = state.panStart.camX + (pos.x - state.panStart.x);
            state.camera.y = state.panStart.camY + (pos.y - state.panStart.y);
            return;
          }

          if (event.pointerType === 'touch') return;

          const hitNode = findNodeAt(pos.x, pos.y, 5);
          if (isInArticleCorridor(pos.x, pos.y)) {
            if (hitNode && hitNode === state.previewNode) {
              state.hoveredNode = state.previewNode;
              state.hoveredEdge = null;
              canvas.classList.add('is-pointer');
              if (state.articleHideTimer) {
                clearTimeout(state.articleHideTimer);
                state.articleHideTimer = null;
              }
            } else {
              state.hoveredNode = state.previewNode;
              state.hoveredEdge = null;
              canvas.classList.remove('is-pointer');
              scheduleHideArticlePopover(650);
            }
            return;
          }

          if (hitNode) {
            const changed = state.hoveredNode !== hitNode;
            state.hoveredNode = hitNode;
            state.hoveredEdge = null;
            canvas.classList.add('is-pointer');
            hideQuotePopover(false);
            if (changed) scheduleShowArticlePopover(hitNode);
            return;
          }

          state.hoveredNode = null;
          scheduleHideArticlePopover(380);

          const hitEdge = findEdgeAt(pos.x, pos.y, 12);
          if (hitEdge) {
            const changed = state.hoveredEdge !== hitEdge.edge;
            state.hoveredEdge = hitEdge.edge;
            canvas.classList.add('is-pointer');
            if (changed || (quotePopoverEl && quotePopoverEl.hidden)) {
              showQuotePopover(hitEdge.edge, pos.x, pos.y, false);
            }
            return;
          }

          state.hoveredEdge = null;
          canvas.classList.remove('is-pointer');
          scheduleHideQuotePopover();
        },
        { signal },
      );

      function finishPointer(event) {
        const pos = pointerCoords(event);
        const wasTouch = event.pointerType === 'touch';
        const wasClick = !state.didDrag && state.activeTouches.size <= 1;

        state.activeTouches.delete(event.pointerId);
        if (state.activeTouches.size < 2) {
          state.pinchStartMid = null;
          state.pinchStartCam = null;
        }

        state.dragNode = null;
        state.panStart = null;
        state.pointerDownPos = null;
        canvas.classList.remove('is-dragging');

        if (!wasClick || state.exiting) return;

        const hitNode = findNodeAt(pos.x, pos.y, wasTouch ? 12 : 5);
        if (hitNode) {
          if (wasTouch) {
            showArticlePopover(hitNode, pos.x, pos.y, true);
          } else {
            diveIntoNode(hitNode, hitNode.url);
          }
          return;
        }

        const hitEdge = findEdgeAt(pos.x, pos.y, wasTouch ? 18 : 12);
        if (hitEdge) {
          showQuotePopover(hitEdge.edge, pos.x, pos.y, true);
          return;
        }

        hideArticlePopover(true);
        hideQuotePopover(true);
      }

      canvas.addEventListener('pointerup', finishPointer, { signal });
      canvas.addEventListener('pointercancel', finishPointer, { signal });

      canvas.addEventListener(
        'pointerleave',
        () => {
          if (state.dragNode || state.panStart || state.exiting) return;
          state.hoveredNode = null;
          state.hoveredEdge = null;
          canvas.classList.remove('is-pointer');
          scheduleHideArticlePopover();
          scheduleHideQuotePopover();
        },
        { signal },
      );

      window.addEventListener(
        'pointermove',
        (event) => {
          state.lastPointer = pointerCoords(event);
        },
        { passive: true, signal },
      );

      window.addEventListener(
        'wheel',
        (event) => {
          if (state.exiting) return;
          const targetEl = event.target instanceof Element ? event.target : null;
          const inScrollablePopover = Boolean(
            targetEl?.closest('.graph-article-popover__body, .graph-quote-popover__list'),
          );
          const isPinch = event.ctrlKey || event.metaKey;
          const pos = pointerCoords(event);

          if (isPinch) {
            event.preventDefault();
            if (state.gestureActive) return;
            const rawDy = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
            const dy = Math.max(-45, Math.min(45, rawDy));
            if (Math.abs(dy) > 0.01) {
              zoomAt(pos.x, pos.y, Math.exp(-dy * 0.015));
              hideArticlePopover(false);
              hideQuotePopover(false);
            }
            return;
          }

          if (inScrollablePopover) return;

          event.preventDefault();

          const isTrackpadPan =
            event.deltaMode === 0 &&
            (Math.abs(event.deltaX) > 0 ||
              (typeof event.wheelDeltaY === 'number' && Math.abs(event.wheelDeltaY) % 120 !== 0) ||
              Math.abs(event.deltaY) < 48);

          if (isTrackpadPan) {
            state.cameraAnim = null;
            state.camera.x -= event.deltaX;
            state.camera.y -= event.deltaY;
            if (Math.hypot(event.deltaX, event.deltaY) > 1) {
              hideArticlePopover(false);
              hideQuotePopover(false);
            }
          } else {
            const rawDy = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
            const clamped = Math.max(-180, Math.min(180, rawDy));
            if (Math.abs(clamped) > 0.01) {
              zoomAt(pos.x, pos.y, Math.exp(-clamped * 0.0028));
              hideArticlePopover(false);
              hideQuotePopover(false);
            }
          }
        },
        { passive: false, signal },
      );

      window.addEventListener(
        'gesturestart',
        (event) => {
          event.preventDefault();
          state.gestureActive = true;
          state.gestureLastScale = event.scale || 1;
        },
        { passive: false, signal },
      );

      window.addEventListener(
        'gesturechange',
        (event) => {
          event.preventDefault();
          if (state.exiting) return;
          const curScale = event.scale || 1;
          const prevScale = state.gestureLastScale || 1;
          state.gestureLastScale = curScale;
          const ratio = curScale / prevScale;
          if (!Number.isFinite(ratio) || ratio <= 0) return;

          const rect = canvas.getBoundingClientRect();
          const ax =
            Number.isFinite(event.clientX) && event.clientX !== 0
              ? event.clientX - rect.left
              : state.lastPointer.x || state.width * 0.5;
          const ay =
            Number.isFinite(event.clientY) && event.clientY !== 0
              ? event.clientY - rect.top
              : state.lastPointer.y || state.height * 0.5;

          zoomAt(ax, ay, ratio);
          hideArticlePopover(false);
          hideQuotePopover(false);
        },
        { passive: false, signal },
      );

      window.addEventListener(
        'gestureend',
        (event) => {
          event.preventDefault();
          state.gestureActive = false;
          state.gestureLastScale = 1;
        },
        { passive: false, signal },
      );

      if (articlePopoverEl) {
        articlePopoverEl.addEventListener(
          'pointerenter',
          () => {
            state.articlePopoverHover = true;
            if (state.articleHideTimer) {
              clearTimeout(state.articleHideTimer);
              state.articleHideTimer = null;
            }
          },
          { signal },
        );

        articlePopoverEl.addEventListener(
          'pointerleave',
          () => {
            state.articlePopoverHover = false;
            scheduleHideArticlePopover(240);
          },
          { signal },
        );
      }

      if (articleLinkEl) {
        articleLinkEl.addEventListener(
          'click',
          (event) => {
            if (event.defaultPrevented || event.button !== 0) return;
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            if (!state.pinnedNode) return;
            event.preventDefault();
            diveIntoNode(state.pinnedNode, articleLinkEl.href);
          },
          { signal },
        );
      }

      if (quotePopoverEl) {
        quotePopoverEl.addEventListener(
          'pointerenter',
          () => {
            state.quotePopoverHover = true;
            if (state.quoteHideTimer) {
              clearTimeout(state.quoteHideTimer);
              state.quoteHideTimer = null;
            }
          },
          { signal },
        );

        quotePopoverEl.addEventListener(
          'pointerleave',
          () => {
            state.quotePopoverHover = false;
            scheduleHideQuotePopover();
          },
          { signal },
        );
      }

      if (articleCloseBtn) {
        articleCloseBtn.addEventListener('click', () => hideArticlePopover(true), { signal });
      }
      if (quoteCloseBtn) {
        quoteCloseBtn.addEventListener('click', () => hideQuotePopover(true), { signal });
      }
      if (exitBtn) {
        exitBtn.addEventListener('click', () => requestExit(), { signal });
      }

      if (toggleIsolatedBtn) {
        toggleIsolatedBtn.addEventListener(
          'click',
          () => {
            state.hideIsolated = !state.hideIsolated;
            toggleIsolatedBtn.setAttribute('aria-pressed', state.hideIsolated ? 'true' : 'false');
            if (state.pinnedNode && !isNodeVisible(state.pinnedNode)) {
              hideArticlePopover(true);
            }
            animateCameraTo(computeFitCamera(state.nodes.filter(isNodeVisible)), 420);
          },
          { signal },
        );
      }

      if (resetViewBtn) {
        resetViewBtn.addEventListener(
          'click',
          () => {
            hideArticlePopover(true);
            hideQuotePopover(true);
            animateCameraTo(computeFitCamera(state.nodes.filter(isNodeVisible)), 420);
          },
          { signal },
        );
      }

      document.addEventListener(
        'keydown',
        (event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            requestExit();
            return;
          }

          if (state.exiting) return;
          const activeTag = document.activeElement?.tagName;
          if (activeTag === 'INPUT' || activeTag === 'TEXTAREA' || document.activeElement?.isContentEditable) {
            return;
          }

          if (event.key === '+' || event.key === '=') {
            event.preventDefault();
            animateZoomAtCenter(1.3);
          } else if (event.key === '-' || event.key === '_') {
            event.preventDefault();
            animateZoomAtCenter(1 / 1.3);
          } else if (event.key === '0') {
            event.preventDefault();
            hideArticlePopover(true);
            hideQuotePopover(true);
            animateCameraTo(computeFitCamera(state.nodes.filter(isNodeVisible)), 320);
          }
        },
        { signal },
      );

      window.addEventListener('resize', () => resize(), { signal });

      if (typeof darkMedia.addEventListener === 'function') {
        darkMedia.addEventListener('change', () => syncLegendVisuals(), { signal });
      }

      if (mode === 'standalone') {
        window.addEventListener(
          'pageshow',
          (event) => {
            if (!event.persisted || destroyed) return;
            stage.classList.remove('is-diving', 'is-leaving');
            canvas.style.pointerEvents = '';
            state.exiting = false;
            if (exitTimerId) {
              clearTimeout(exitTimerId);
              exitTimerId = 0;
            }
            if (diveTimerId) {
              clearTimeout(diveTimerId);
              diveTimerId = 0;
            }
            if (state.loaded) {
              state.cameraAnim = null;
              state.camera = computeFitCamera(state.nodes.filter(isNodeVisible));
            }
          },
          { signal },
        );
      }
    }

    function destroy() {
      if (destroyed) return;
      destroyed = true;
      ac.abort();
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      if (exitTimerId) {
        clearTimeout(exitTimerId);
        exitTimerId = 0;
      }
      if (diveTimerId) {
        clearTimeout(diveTimerId);
        diveTimerId = 0;
      }
      if (state.articleShowTimer) {
        clearTimeout(state.articleShowTimer);
        state.articleShowTimer = null;
      }
      if (state.articleHideTimer) {
        clearTimeout(state.articleHideTimer);
        state.articleHideTimer = null;
      }
      if (state.quoteHideTimer) {
        clearTimeout(state.quoteHideTimer);
        state.quoteHideTimer = null;
      }
      activePreviewReqId += 1;
      if (resolveExitWait) {
        const done = resolveExitWait;
        resolveExitWait = null;
        done();
      }
    }

    resize();

    const ready = warm(dataUrl, fallbackUrl)
      .then((baseLayout) => {
        if (destroyed) return;
        const instance = instantiateLayout(baseLayout);
        state.nodes = instance.nodes;
        state.edges = instance.edges;
        state.nodeMap = instance.nodeMap;
        state.adjacency = instance.adjacency;
        state.loaded = true;

        resize();
        const fitCam = computeFitCamera(state.nodes);
        const originNode = originPath ? state.nodeMap.get(originPath) : null;
        const now = performance.now();

        if (!reducedMotionMedia.matches) {
          state.camera = originNode
            ? computeNodeZoomCamera(originNode, fitCam.scale * 2.45)
            : computeCenterZoomCamera(fitCam, 1.45);
          state.cameraAnim = {
            start: now,
            duration: ENTER_DURATION_MS,
            from: { ...state.camera },
            to: { ...fitCam },
            easing: easeOutExpo,
          };
          state.revealAnim = {
            start: now,
            duration: ENTER_DURATION_MS,
          };
          if (originNode) {
            state.originNodeId = originNode.id;
            state.originPulseStart = now + 260;
          }
        } else {
          state.camera = { ...fitCam };
          if (originNode) {
            state.originNodeId = originNode.id;
            state.originPulseStart = now;
          }
        }

        buildLegend();
        bindInteractions();
        rafId = requestAnimationFrame(render);
      })
      .catch((error) => {
        console.error('Failed to load knowledge graph:', error);
        throw error;
      });

    return {
      ready,
      playExit,
      destroy,
      resize,
    };
  }

  window.ShitaoGraph = {
    warm,
    mount,
  };

  if (document.body?.classList.contains('graph-page')) {
    const standaloneStage = document.getElementById('graph-stage');
    if (standaloneStage) {
      mount(standaloneStage, { mode: 'standalone' });
    }
  }
})();
