(() => {
  const STORAGE_KEY = 'shitao-graph-transition';
  const REVERSE_KEY = 'shitao-graph-reverse';
  const RETURN_KEY = 'shitao-graph-return';
  const GRAPH_PATH = '/graph/';
  const BURST_DURATION_MS = 550;
  const REASSEMBLE_DURATION_MS = 500;
  const MAX_PARTICLES = 2500;
  const SAVED_PARTICLES = 560;

  const LIGHT_PIGMENTS = [
    [45, 74, 90],
    [47, 104, 83],
    [158, 71, 56],
    [176, 118, 50],
    [109, 77, 115],
  ];
  const DARK_PIGMENTS = [
    [126, 166, 190],
    [108, 180, 150],
    [217, 124, 108],
    [224, 169, 96],
    [176, 139, 184],
  ];

  let bursting = false;
  let reassembling = false;
  let activeTempStyle = null;
  let activeLogo = null;
  let savedLogoCss = '';
  let activeNav = null;
  let savedNavCss = '';
  let fadedEls = [];

  function normalizePath(pathname) {
    if (!pathname) return '/';
    return pathname.endsWith('/') ? pathname : `${pathname}/`;
  }

  function isMobileViewport() {
    return (
      window.matchMedia('(max-width: 767px)').matches ||
      window.matchMedia('(pointer: coarse)').matches
    );
  }

  function prefersReducedMotion() {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function isDarkMode() {
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  }

  function isGraphNavLink(anchor) {
    if (!anchor || anchor.tagName !== 'A') return false;
    if (!anchor.closest('.nav-top')) return false;
    const href = anchor.getAttribute('href');
    if (!href) return false;
    try {
      const url = new URL(href, window.location.href);
      return url.origin === window.location.origin && normalizePath(url.pathname) === GRAPH_PATH;
    } catch {
      return false;
    }
  }

  function saveReturnUrl() {
    try {
      const fromHref = `${window.location.pathname}${window.location.search}${window.location.hash}`;
      if (normalizePath(window.location.pathname) !== GRAPH_PATH) {
        sessionStorage.setItem(RETURN_KEY, fromHref);
      }
      return fromHref;
    } catch {
      return '/';
    }
  }

  function rgbToHex(r, g, b) {
    const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));
    return (
      '#' +
      clamp(r).toString(16).padStart(2, '0') +
      clamp(g).toString(16).padStart(2, '0') +
      clamp(b).toString(16).padStart(2, '0')
    );
  }

  function parseColorToRgb(color, dark) {
    if (!color) return dark ? [235, 229, 218] : [31, 29, 26];
    const trimmed = color.trim();
    if (trimmed.startsWith('#')) {
      let hex = trimmed.slice(1);
      if (hex.length === 3) {
        hex = hex
          .split('')
          .map((c) => c + c)
          .join('');
      }
      if (hex.length === 6) {
        return [
          parseInt(hex.slice(0, 2), 16) || 0,
          parseInt(hex.slice(2, 4), 16) || 0,
          parseInt(hex.slice(4, 6), 16) || 0,
        ];
      }
    }
    const m = trimmed.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i);
    if (m) {
      return [Number(m[1]), Number(m[2]), Number(m[3])];
    }
    return dark ? [235, 229, 218] : [31, 29, 26];
  }

  function easeOutCubic(t) {
    return 1 - Math.pow(1 - t, 3);
  }

  function easeInOutCubic(t) {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }

  function isElementHidden(el) {
    let cur = el;
    while (cur && cur !== document.documentElement) {
      const cs = getComputedStyle(cur);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) {
        return true;
      }
      cur = cur.parentElement;
    }
    return false;
  }

  function isInsideSkippedTag(el, logoEl) {
    if (!el) return true;
    if (logoEl && logoEl.contains(el)) return true;
    const tag = el.tagName ? el.tagName.toUpperCase() : '';
    if (
      tag === 'SCRIPT' ||
      tag === 'STYLE' ||
      tag === 'NOSCRIPT' ||
      tag === 'SVG' ||
      tag === 'TEMPLATE' ||
      tag === 'TEXTAREA'
    ) {
      return true;
    }
    if (el.closest('script, style, noscript, svg, template')) return true;
    return false;
  }

  function hasNonZeroVisibility(el, logoEl) {
    if (!el || isInsideSkippedTag(el, logoEl)) return false;
    // Ignore opacity: 0 on ancestors while graph-reassembling is active (we're sampling the target page!).
    let cur = el;
    while (cur && cur !== document.documentElement) {
      const cs = getComputedStyle(cur);
      if (cs.display === 'none' || cs.visibility === 'hidden') {
        return false;
      }
      if (
        !document.documentElement.classList.contains('graph-reassembling') &&
        parseFloat(cs.opacity) === 0
      ) {
        return false;
      }
      cur = cur.parentElement;
    }
    return true;
  }

  function sampleElementRectFallback(logoEl, dark) {
    const selectors = [
      '.nav-top .menu span',
      '.article-meta h1',
      'h1.title',
      '.main h1, .main h2, .main p, .main li, .main blockquote',
      '.home h1, .home h2, .home p, .home li',
      'footer',
    ];
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const baseRgb = dark ? [235, 229, 218] : [31, 29, 26];
    const pts = [];
    for (const el of document.querySelectorAll(selectors.join(','))) {
      if (logoEl && logoEl.contains(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4 || r.bottom <= 0 || r.top >= vh || r.right <= 0 || r.left >= vw) {
        continue;
      }
      const count = Math.min(48, Math.max(8, Math.round((r.width * r.height) / 500)));
      for (let i = 0; i < count; i += 1) {
        pts.push({
          x: Math.max(2, Math.min(vw - 2, r.left + Math.random() * r.width)),
          y: Math.max(2, Math.min(vh - 2, r.top + Math.random() * r.height)),
          r: baseRgb[0],
          g: baseRgb[1],
          b: baseRgb[2],
        });
      }
    }
    return pts;
  }

  /**
   * Rasterizes visible character strokes, hairline borders, and same-origin images
   * onto a 1x offscreen canvas so particles burst from (and reassemble into) real text ink.
   */
  function samplePageInkParticles(logoEl, dark) {
    const vw = Math.max(1, window.innerWidth);
    const vh = Math.max(1, window.innerHeight);

    const off = document.createElement('canvas');
    off.width = vw;
    off.height = vh;
    const offCtx = off.getContext('2d', { willReadFrequently: true });
    if (!offCtx) return sampleElementRectFallback(logoEl, dark);

    offCtx.textBaseline = 'top';
    const range = document.createRange();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);

    let textNode;
    while ((textNode = walker.nextNode())) {
      const text = textNode.nodeValue;
      if (!text || !text.trim()) continue;
      const parent = textNode.parentElement;
      if (!hasNonZeroVisibility(parent, logoEl)) continue;

      range.selectNodeContents(textNode);
      const box = range.getBoundingClientRect();
      if (box.width < 1 || box.height < 1) continue;
      if (box.bottom <= 0 || box.top >= vh || box.right <= 0 || box.left >= vw) continue;

      const cs = getComputedStyle(parent);
      const fontSizePx = parseFloat(cs.fontSize) || 16;
      const lineOffset = (box.height > fontSizePx ? 0 : (box.height - fontSizePx) * 0.12);
      offCtx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      offCtx.fillStyle = cs.color || '#000';

      const rects = range.getClientRects();
      if (rects.length <= 1) {
        const display = text.replace(/\s+/g, ' ');
        if (display.trim()) {
          offCtx.fillText(display, box.left, box.top + lineOffset);
        }
        continue;
      }

      // Multi-line text node: group contiguous code points by visual line top.
      const len = text.length;
      let lineText = '';
      let lineStartX = 0;
      let lineTop = null;
      let i = 0;

      while (i < len) {
        const code = text.codePointAt(i);
        const step = code > 0xffff ? 2 : 1;
        const ch = text.slice(i, i + step);

        if (ch === '\n' || ch === '\r') {
          if (lineText.trim() && lineTop !== null) {
            offCtx.fillText(lineText, lineStartX, lineTop);
          }
          lineText = '';
          lineTop = null;
          i += step;
          continue;
        }

        range.setStart(textNode, i);
        range.setEnd(textNode, i + step);
        const cr = range.getBoundingClientRect();
        if (cr.width > 0 || cr.height > 0) {
          if (cr.bottom <= 0 || cr.top >= vh) {
            if (lineText.trim() && lineTop !== null) {
              offCtx.fillText(lineText, lineStartX, lineTop);
              lineText = '';
              lineTop = null;
            }
            i += step;
            continue;
          }
          const topKey = Math.round(cr.top / 4);
          if (lineTop === null || Math.abs(Math.round(lineTop / 4) - topKey) >= 1) {
            if (lineText.trim() && lineTop !== null) {
              offCtx.fillText(lineText, lineStartX, lineTop);
            }
            lineText = ch;
            lineStartX = cr.left;
            lineTop = cr.top;
          } else {
            lineText += ch;
          }
        }
        i += step;
      }

      if (lineText.trim() && lineTop !== null) {
        offCtx.fillText(lineText, lineStartX, lineTop);
      }
    }

    // Draw structural rules & visible borders for unmistakable page-shatter fidelity.
    const drawLine = (x1, y1, x2, y2, color, width = 1) => {
      if (y2 < 0 || y1 > vh || x2 < 0 || x1 > vw) return;
      offCtx.fillStyle = color;
      offCtx.fillRect(x1, y1, Math.max(width, x2 - x1), Math.max(width, y2 - y1));
    };

    const nav = document.querySelector('.nav-top');
    if (nav) {
      const navRect = nav.getBoundingClientRect();
      const logoRect = logoEl ? logoEl.getBoundingClientRect() : null;
      const lineY = navRect.bottom - 16;
      const lineStart = logoRect ? logoRect.right + 8 : navRect.left;
      const cs = getComputedStyle(nav);
      drawLine(lineStart, lineY, navRect.right, lineY, cs.color || '#000', 1);
    }

    for (const hr of document.querySelectorAll('hr')) {
      const r = hr.getBoundingClientRect();
      if (r.bottom <= 0 || r.top >= vh || r.width < 4) continue;
      drawLine(r.left, r.top, r.right, r.top, '#888', 1);
    }

    for (const el of document.querySelectorAll('.single .main h2, blockquote')) {
      const r = el.getBoundingClientRect();
      if (r.bottom <= 0 || r.top >= vh || r.width < 4) continue;
      const cs = getComputedStyle(el);
      if (el.tagName === 'H2' && parseFloat(cs.borderBottomWidth) > 0) {
        drawLine(r.left, r.bottom - 1, r.right, r.bottom - 1, cs.borderBottomColor || '#ccc', 1);
      } else if (el.tagName === 'BLOCKQUOTE' && parseFloat(cs.borderLeftWidth) > 0) {
        drawLine(r.left, r.top, r.left, r.bottom, cs.borderLeftColor || '#ccc', 2);
      }
    }

    // Draw same-origin visible images (strictly excluding logo) so canvas stays untainted.
    for (const img of document.querySelectorAll('img')) {
      if (logoEl && logoEl.contains(img)) continue;
      if (!img.complete || img.naturalWidth === 0) continue;
      const src = img.currentSrc || img.src;
      if (!src) continue;
      try {
        if (new URL(src, window.location.href).origin !== window.location.origin) continue;
      } catch {
        continue;
      }
      const r = img.getBoundingClientRect();
      if (r.width < 4 || r.height < 4 || r.bottom <= 0 || r.top >= vh || r.right <= 0 || r.left >= vw) {
        continue;
      }
      try {
        offCtx.drawImage(img, r.left, r.top, r.width, r.height);
      } catch {
        // Ignore broken image draw.
      }
    }

    let imgData;
    try {
      imgData = offCtx.getImageData(0, 0, vw, vh).data;
    } catch {
      return sampleElementRectFallback(logoEl, dark);
    }

    const hits = [];
    for (let y = 0; y < vh; y += 2) {
      const rowOffset = y * vw * 4;
      for (let x = 0; x < vw; x += 2) {
        const idx = rowOffset + x * 4;
        const a = imgData[idx + 3];
        if (a > 36) {
          let r = imgData[idx];
          let g = imgData[idx + 1];
          let b = imgData[idx + 2];
          // Canvas overlay uses filter: invert(1) in dark mode to counteract html invert.
          // Mirror real visual dark-mode ink by inverting sampled CSS pixels once.
          if (dark) {
            r = 255 - r;
            g = 255 - g;
            b = 255 - b;
          }
          hits.push({ x, y, r, g, b });
        }
      }
    }

    if (hits.length < 60) {
      return sampleElementRectFallback(logoEl, dark);
    }

    if (hits.length <= MAX_PARTICLES) {
      return hits;
    }

    const sampled = [];
    const stride = hits.length / MAX_PARTICLES;
    for (let k = 0; k < MAX_PARTICLES; k += 1) {
      sampled.push(hits[Math.floor(k * stride)]);
    }
    return sampled;
  }

  function pinLogoOnly(logo, nav, modeClass) {
    activeNav = nav;
    activeLogo = logo;
    savedNavCss = nav ? nav.getAttribute('style') || '' : '';
    savedLogoCss = logo ? logo.getAttribute('style') || '' : '';
    const logoRect = logo ? logo.getBoundingClientRect() : null;

    const style = document.createElement('style');
    style.textContent = `
      html.${modeClass} .nav-top::after { opacity: 0 !important; }
      html.${modeClass} .nav-top .menu { opacity: 0 !important; }
      html.${modeClass} .crop-h,
      html.${modeClass} .crop-v,
      html.${modeClass} .crop-c { opacity: 0 !important; }
    `;
    document.head.appendChild(style);
    activeTempStyle = style;
    document.documentElement.classList.add(modeClass);

    if (nav) {
      nav.style.position = 'relative';
      nav.style.zIndex = '10002';
      nav.style.pointerEvents = 'none';
    }

    if (logo && logoRect) {
      Object.assign(logo.style, {
        position: 'fixed',
        left: `${logoRect.left}px`,
        top: `${logoRect.top}px`,
        width: `${logoRect.width}px`,
        height: `${logoRect.height}px`,
        margin: '0',
        zIndex: '10002',
        pointerEvents: 'auto',
      });
    }
  }

  function cleanupTransitionArtifacts() {
    for (const c of document.querySelectorAll('.graph-explosion-canvas')) {
      c.remove();
    }
    document.documentElement.classList.remove('graph-exploding', 'graph-reassembling');
    if (activeTempStyle) {
      activeTempStyle.remove();
      activeTempStyle = null;
    }
    if (activeLogo) {
      if (savedLogoCss) activeLogo.setAttribute('style', savedLogoCss);
      else activeLogo.removeAttribute('style');
      activeLogo = null;
      savedLogoCss = '';
    }
    if (activeNav) {
      if (savedNavCss) activeNav.setAttribute('style', savedNavCss);
      else activeNav.removeAttribute('style');
      activeNav = null;
      savedNavCss = '';
    }
    for (const item of fadedEls) {
      if (item.style) item.el.setAttribute('style', item.style);
      else item.el.removeAttribute('style');
    }
    fadedEls = [];
    bursting = false;
    reassembling = false;
  }

  function createOverlayCanvas(dark) {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const canvas = document.createElement('canvas');
    canvas.className = 'graph-explosion-canvas';
    Object.assign(canvas.style, {
      position: 'fixed',
      left: '0',
      top: '0',
      width: `${vw}px`,
      height: `${vh}px`,
      zIndex: '10001',
      pointerEvents: 'none',
      filter: dark ? 'invert(1)' : 'none',
    });
    canvas.width = Math.round(vw * dpr);
    canvas.height = Math.round(vh * dpr);
    document.body.appendChild(canvas);
    return { canvas, ctx: canvas.getContext('2d'), vw, vh, dpr };
  }

  // ---- Forward Shatter: Real Page Text Strokes -> Scattered Ink Dust -> /graph/ ----
  function runParticleExplosion(targetHref) {
    if (bursting) return;
    bursting = true;

    const fromHref = saveReturnUrl();
    const nav = document.querySelector('.nav-top');
    const logo = nav ? nav.querySelector('.logo') : null;
    const dark = isDarkMode();
    const paperBg = dark ? '#212529' : '#ffffff';
    const pigments = dark ? DARK_PIGMENTS : LIGHT_PIGMENTS;

    try {
      fetch(targetHref, { credentials: 'same-origin' }).catch(() => {});
      fetch('/graph-data.json', { credentials: 'same-origin' }).catch(() => {});
    } catch {
      // Ignore prefetch errors.
    }

    const inkPixels = samplePageInkParticles(logo, dark);
    pinLogoOnly(logo, nav, 'graph-exploding');

    const { ctx, vw, vh, dpr } = createOverlayCanvas(dark);
    if (!ctx) {
      cleanupTransitionArtifacts();
      window.location.href = targetHref;
      return;
    }

    // Hide real DOM content immediately at frame 0 — exact sampled ink strokes take over seamlessly.
    fadedEls = Array.from(document.body.children)
      .filter(
        (el) =>
          el !== nav &&
          !el.classList.contains('graph-explosion-canvas') &&
          el.tagName !== 'SCRIPT' &&
          el.tagName !== 'STYLE',
      )
      .map((el) => ({ el, style: el.getAttribute('style') || '' }));

    for (const item of fadedEls) {
      item.el.style.opacity = '0';
    }

    const cx = vw * 0.5;
    const cy = vh * 0.48;
    const particles = inkPixels.map((pt, i) => {
      const dx = pt.x - cx;
      const dy = pt.y - cy;
      const dist = Math.hypot(dx, dy) || 1;
      const baseAngle = Math.atan2(dy, dx) + (Math.random() - 0.5) * 0.9;
      const speed = 150 + Math.random() * 440 + Math.min(dist, 360) * 0.48;
      const swirl = (Math.random() - 0.5) * 185;
      const vx = Math.cos(baseAngle) * speed - Math.sin(baseAngle) * swirl;
      const vy = Math.sin(baseAngle) * speed + Math.cos(baseAngle) * swirl;
      const tint = Math.random() < 0.35;
      const targetRgb = tint ? pigments[i % pigments.length] : [pt.r, pt.g, pt.b];

      return {
        x: pt.x,
        y: pt.y,
        vx,
        vy,
        size: 1.55 + Math.random() * 1.15,
        sr: pt.r,
        sg: pt.g,
        sb: pt.b,
        tr: targetRgb[0],
        tg: targetRgb[1],
        tb: targetRgb[2],
      };
    });

    const startTime = performance.now();
    let prevTime = startTime;

    function tick(now) {
      const dt = Math.min(0.032, (now - prevTime) / 1000);
      prevTime = now;
      const progress = Math.min(1, (now - startTime) / BURST_DURATION_MS);
      const drag = Math.pow(0.06, dt);
      const colorMix = easeOutCubic(progress);

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.fillStyle = paperBg;
      ctx.fillRect(0, 0, vw, vh);

      for (const p of particles) {
        if (progress > 0.01) {
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.vx *= drag;
          p.vy *= drag;
        }
        if (p.x < -12 || p.x > vw + 12 || p.y < -12 || p.y > vh + 12) continue;

        const r = Math.round(p.sr + (p.tr - p.sr) * colorMix);
        const g = Math.round(p.sg + (p.tg - p.sg) * colorMix);
        const b = Math.round(p.sb + (p.tb - p.sb) * colorMix);
        ctx.fillStyle = `rgb(${r},${g},${b})`;
        const s = p.size * (1 + progress * 0.25);
        ctx.fillRect(p.x - s * 0.5, p.y - s * 0.5, s, s);
      }

      ctx.restore();

      if (progress < 1) {
        requestAnimationFrame(tick);
      } else {
        try {
          const stride = Math.max(1, particles.length / SAVED_PARTICLES);
          const saved = [];
          for (let k = 0; k < Math.min(SAVED_PARTICLES, particles.length); k += 1) {
            const p = particles[Math.floor(k * stride)];
            saved.push([
              Math.round((p.x / vw) * 10000) / 10000,
              Math.round((p.y / vh) * 10000) / 10000,
              Math.round(p.size * 10) / 10,
              rgbToHex(p.tr, p.tg, p.tb),
            ]);
          }
          sessionStorage.setItem(
            STORAGE_KEY,
            JSON.stringify({
              ts: Date.now(),
              fromPath: normalizePath(window.location.pathname),
              fromHref,
              particles: saved,
            }),
          );
        } catch {
          // Ignore storage quota errors.
        }
        window.location.href = targetHref;
      }
    }

    requestAnimationFrame(tick);
  }

  // ---- Reverse Reassembly: Scattered Graph Ink Dust -> Exact Page Text Strokes ----
  async function runReverseReassembly() {
    if (reassembling || normalizePath(window.location.pathname) === GRAPH_PATH) return;
    if (isMobileViewport() || prefersReducedMotion()) {
      document.documentElement.classList.remove('graph-reassembling');
      return;
    }

    let snapshot = null;
    try {
      const raw = sessionStorage.getItem(REVERSE_KEY);
      if (!raw) {
        document.documentElement.classList.remove('graph-reassembling');
        return;
      }
      sessionStorage.removeItem(REVERSE_KEY);
      const parsed = JSON.parse(raw);
      if (!parsed || Date.now() - parsed.ts > 5000 || !Array.isArray(parsed.particles)) {
        document.documentElement.classList.remove('graph-reassembling');
        return;
      }
      snapshot = parsed;
    } catch {
      document.documentElement.classList.remove('graph-reassembling');
      return;
    }

    reassembling = true;

    const nav = document.querySelector('.nav-top');
    const logo = nav ? nav.querySelector('.logo') : null;
    const dark = isDarkMode();
    const paperBg = dark ? '#212529' : '#ffffff';

    pinLogoOnly(logo, nav, 'graph-reassembling');
    const { canvas, ctx, vw, vh, dpr } = createOverlayCanvas(dark);
    if (!ctx) {
      cleanupTransitionArtifacts();
      return;
    }

    // Paint solid paper background immediately while sampling fonts/text.
    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.fillStyle = paperBg;
    ctx.fillRect(0, 0, vw, vh);
    ctx.restore();

    if (document.fonts && document.fonts.ready) {
      await Promise.race([
        document.fonts.ready.catch(() => {}),
        new Promise((resolve) => setTimeout(resolve, 80)),
      ]);
    }

    const targets = samplePageInkParticles(logo, dark);
    const incoming = snapshot.particles;
    const centerX = vw * 0.5;
    const centerY = vh * 0.5;

    const particles = targets.map((pt, i) => {
      const src = incoming[i % incoming.length];
      const jitterX = i >= incoming.length ? (Math.random() - 0.5) * 38 : 0;
      const jitterY = i >= incoming.length ? (Math.random() - 0.5) * 38 : 0;
      const sx = src ? src[0] * vw + jitterX : centerX + (Math.random() - 0.5) * vw * 0.8;
      const sy = src ? src[1] * vh + jitterY : centerY + (Math.random() - 0.5) * vh * 0.8;
      const startRgb = parseColorToRgb(src ? src[3] : null, dark);
      const dx = pt.x - sx;
      const dy = pt.y - sy;
      const len = Math.hypot(dx, dy) || 1;
      const bend = (Math.random() - 0.5) * Math.min(72, len * 0.22);
      const cx = (sx + pt.x) * 0.5 + (-dy / len) * bend;
      const cy = (sy + pt.y) * 0.5 + (dx / len) * bend;

      return {
        sx,
        sy,
        cx,
        cy,
        tx: pt.x,
        ty: pt.y,
        sr: startRgb[0],
        sg: startRgb[1],
        sb: startRgb[2],
        tr: pt.r,
        tg: pt.g,
        tb: pt.b,
        startSize: src ? Math.max(1.8, Math.min(3.4, src[2] || 2.2)) : 2.2,
      };
    });

    const startTime = performance.now();
    let domRevealed = false;

    function tick(now) {
      const progress = Math.min(1, (now - startTime) / REASSEMBLE_DURATION_MS);
      const ease = easeInOutCubic(progress);

      if (!domRevealed && progress >= 0.78) {
        domRevealed = true;
        document.documentElement.classList.remove('graph-reassembling');
      }

      const canvasAlpha = progress >= 0.78 ? Math.max(0, 1 - (progress - 0.78) / 0.22) : 1;

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, vw, vh);
      ctx.globalAlpha = canvasAlpha;
      ctx.fillStyle = paperBg;
      ctx.fillRect(0, 0, vw, vh);

      const omt = 1 - ease;
      const omt2 = omt * omt;
      const twoOmtT = 2 * omt * ease;
      const t2 = ease * ease;

      for (const p of particles) {
        const x = omt2 * p.sx + twoOmtT * p.cx + t2 * p.tx;
        const y = omt2 * p.sy + twoOmtT * p.cy + t2 * p.ty;
        const r = Math.round(p.sr + (p.tr - p.sr) * ease);
        const g = Math.round(p.sg + (p.tg - p.sg) * ease);
        const b = Math.round(p.sb + (p.tb - p.sb) * ease);
        const s = p.startSize + (1.65 - p.startSize) * ease;
        ctx.fillStyle = `rgb(${r},${g},${b})`;
        ctx.fillRect(x - s * 0.5, y - s * 0.5, s, s);
      }

      ctx.restore();

      if (progress < 1) {
        requestAnimationFrame(tick);
      } else {
        cleanupTransitionArtifacts();
      }
    }

    requestAnimationFrame(tick);
  }

  document.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

    const anchor = event.target instanceof Element ? event.target.closest('a') : null;
    if (!isGraphNavLink(anchor)) return;

    if (normalizePath(window.location.pathname) === GRAPH_PATH) return;

    saveReturnUrl();

    if (isMobileViewport() || prefersReducedMotion()) return;

    event.preventDefault();
    runParticleExplosion(anchor.href);
  });

  window.addEventListener('pageshow', (event) => {
    if (event.persisted) {
      cleanupTransitionArtifacts();
    }
  });

  if (document.documentElement.classList.contains('graph-reassembling')) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', runReverseReassembly, { once: true });
    } else {
      runReverseReassembly();
    }
  }
})();
