(() => {
  const RETURN_KEY = 'shitao-graph-return';
  const GRAPH_PATH = '/graph/';
  const ENTER_MS = 420;
  const EXIT_MS = 340;
  const EASE_OUT_EXPO = 'cubic-bezier(0.16, 1, 0.3, 1)';
  const EASE_OUT_QUART = 'cubic-bezier(0.22, 1, 0.36, 1)';

  const currentScript = document.currentScript;
  const GRAPH_CSS_URL = currentScript?.dataset?.graphCss || '/css/graph.css';
  const GRAPH_JS_URL = currentScript?.dataset?.graphJs || '/js/graph.js';
  const GRAPH_DATA_URL = currentScript?.dataset?.graphData || '/graph-data.json';
  const GRAPH_FALLBACK_URL = currentScript?.dataset?.graphFallback || '/graph/index.json';

  let cssPromise = null;
  let jsPromise = null;
  let overlayState = 'closed'; // 'closed' | 'opening' | 'open' | 'closing' | 'navigating'
  let activeController = null;
  let activeStage = null;
  let activeLogo = null;
  let activeLogoLink = null;
  let activeLogoSpacer = null;
  let savedLogoCss = '';
  let savedHtmlPaddingRight = '';
  let fadedItems = [];
  let originPath = '/';
  let originHref = '/';
  let originTitle = '';
  let suppressNextPopstate = false;
  let closeTimerId = 0;

  function normalizePath(pathname) {
    if (!pathname) return '/';
    return pathname.endsWith('/') ? pathname : `${pathname}/`;
  }

  function prefersReducedMotion() {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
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

  function ensureGraphCSS() {
    if (document.querySelector('link[data-shitao-graph-css], link[href*="css/graph.css"]')) {
      return Promise.resolve();
    }
    if (cssPromise) return cssPromise;
    cssPromise = new Promise((resolve) => {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = GRAPH_CSS_URL;
      link.dataset.shitaoGraphCss = '1';
      link.addEventListener('load', () => resolve(), { once: true });
      link.addEventListener('error', () => resolve(), { once: true });
      document.head.appendChild(link);
    });
    return cssPromise;
  }

  function ensureGraphJS() {
    if (window.ShitaoGraph) return Promise.resolve(window.ShitaoGraph);
    if (jsPromise) return jsPromise;
    jsPromise = new Promise((resolve, reject) => {
      const existing = document.querySelector('script[data-shitao-graph-js], script[src*="js/graph.js"]');
      if (existing) {
        if (window.ShitaoGraph) {
          resolve(window.ShitaoGraph);
          return;
        }
        existing.addEventListener(
          'load',
          () => (window.ShitaoGraph ? resolve(window.ShitaoGraph) : reject(new Error('ShitaoGraph unavailable'))),
          { once: true },
        );
        existing.addEventListener('error', () => reject(new Error('Failed to load graph.js')), { once: true });
        return;
      }
      const script = document.createElement('script');
      script.src = GRAPH_JS_URL;
      script.async = true;
      script.dataset.shitaoGraphJs = '1';
      script.addEventListener(
        'load',
        () => (window.ShitaoGraph ? resolve(window.ShitaoGraph) : reject(new Error('ShitaoGraph unavailable'))),
        { once: true },
      );
      script.addEventListener(
        'error',
        () => {
          jsPromise = null;
          reject(new Error('Failed to load graph.js'));
        },
        { once: true },
      );
      document.head.appendChild(script);
    });
    return jsPromise;
  }

  function warmAssets() {
    ensureGraphCSS();
    ensureGraphJS()
      .then((api) => api.warm(GRAPH_DATA_URL, GRAPH_FALLBACK_URL))
      .catch(() => {});
  }

  function remPx() {
    return parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  }

  function getTargetLogoRect() {
    const rem = remPx();
    const isDesktop = window.matchMedia('(min-width: 768px)').matches;
    if (isDesktop) {
      return {
        left: 1.45 * rem,
        top: 1.2 * rem,
        size: 52,
      };
    }
    return {
      left: 1.25 * rem,
      top: 1.0 * rem,
      size: 48,
    };
  }

  function computeFlipTransform(fromRect, toRect) {
    const fromCx = fromRect.left + fromRect.width * 0.5;
    const fromCy = fromRect.top + fromRect.height * 0.5;
    const toCx = toRect.left + toRect.size * 0.5;
    const toCy = toRect.top + toRect.size * 0.5;
    const dx = fromCx - toCx;
    const dy = fromCy - toCy;
    const scale = toRect.size > 0 && fromRect.width > 0 ? fromRect.width / toRect.size : 1;
    return `translate3d(${dx.toFixed(2)}px, ${dy.toFixed(2)}px, 0) scale(${scale.toFixed(4)})`;
  }

  function createOverlayStage() {
    const stage = document.createElement('main');
    stage.className = 'graph-stage is-overlay';
    stage.dataset.graphUrl = GRAPH_DATA_URL;
    stage.dataset.fallbackUrl = GRAPH_FALLBACK_URL;
    stage.setAttribute('aria-label', '博客文章引用图谱');
    stage.innerHTML = `
      <canvas class="graph-canvas"></canvas>

      <button type="button" class="graph-exit" aria-label="退出图谱 (ESC)">
        <span>退出</span>
        <kbd>ESC</kbd>
      </button>

      <div class="graph-toolbar" role="toolbar" aria-label="图谱筛选与控制">
        <div class="graph-legend" aria-label="栏目筛选"></div>
        <span class="graph-toolbar__divider" aria-hidden="true"></span>
        <button type="button" class="graph-btn" data-graph-role="toggle-isolated" aria-pressed="false" title="仅显示有引用关联的页面">
          仅看有关联
        </button>
        <button type="button" class="graph-btn" data-graph-role="reset-view" title="重置视角">
          重置
        </button>
      </div>

      <article class="graph-article-popover" hidden aria-label="文章原文预览">
        <div class="graph-article-popover__header">
          <div class="graph-article-popover__meta">
            <span class="graph-badge"></span>
            <time class="graph-article-popover__date"></time>
            <span class="graph-article-popover__stats"></span>
          </div>
          <div class="graph-article-popover__controls">
            <a class="graph-article-popover__open" href="#">打开原文 →</a>
            <button type="button" class="graph-card__close graph-article-popover__close" aria-label="关闭预览">&times;</button>
          </div>
        </div>
        <h2 class="graph-article-popover__title"></h2>
        <div class="graph-article-popover__body"></div>
      </article>

      <div class="graph-quote-popover" hidden role="tooltip">
        <div class="graph-quote-popover__header">
          <span class="graph-quote-popover__source"></span>
          <span class="graph-quote-popover__arrow" aria-hidden="true">→</span>
          <span class="graph-quote-popover__target"></span>
          <button type="button" class="graph-card__close graph-quote-popover__close" aria-label="关闭引文">&times;</button>
        </div>
        <div class="graph-quote-popover__list"></div>
      </div>
    `;
    return stage;
  }

  function applyFloatingLogoLayout() {
    if (!activeLogo) return;
    const target = getTargetLogoRect();
    activeLogo.style.left = `${target.left}px`;
    activeLogo.style.top = `${target.top}px`;
    activeLogo.style.width = `${target.size}px`;
    activeLogo.style.height = `${target.size}px`;
  }

  function cleanupOverlayDOM() {
    if (closeTimerId) {
      clearTimeout(closeTimerId);
      closeTimerId = 0;
    }

    if (activeController) {
      activeController.destroy();
      activeController = null;
    }

    if (activeStage) {
      activeStage.remove();
      activeStage = null;
    }

    if (activeLogo) {
      activeLogo.classList.remove('is-graph-floating');
      if (savedLogoCss) activeLogo.setAttribute('style', savedLogoCss);
      else activeLogo.removeAttribute('style');
      activeLogo = null;
      activeLogoLink = null;
      savedLogoCss = '';
    }

    if (activeLogoSpacer) {
      activeLogoSpacer.remove();
      activeLogoSpacer = null;
    }

    for (const item of fadedItems) {
      if (item.style) item.el.setAttribute('style', item.style);
      else item.el.removeAttribute('style');
    }
    fadedItems = [];

    const html = document.documentElement;
    html.classList.remove('graph-overlay-active', 'graph-overlay-open');
    if (savedHtmlPaddingRight) {
      html.style.paddingRight = savedHtmlPaddingRight;
    } else {
      html.style.removeProperty('padding-right');
    }
    savedHtmlPaddingRight = '';

    if (originTitle) {
      document.title = originTitle;
    }

    overlayState = 'closed';
  }

  function collectRecedeElements(nav) {
    const els = [];
    for (const el of document.body.children) {
      if (el === nav || el === activeStage) continue;
      if (el.classList.contains('crop-h') || el.classList.contains('crop-v') || el.classList.contains('crop-c')) {
        continue;
      }
      const tag = el.tagName;
      if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'LINK' || tag === 'TEMPLATE') continue;
      els.push(el);
    }
    const menu = nav ? nav.querySelector('.menu') : null;
    if (menu) els.push(menu);
    return els;
  }

  function makeGraphTitle(baseTitle) {
    const parts = baseTitle.split(' - ');
    const siteName = parts.length > 1 ? parts[parts.length - 1] : baseTitle;
    return siteName ? `图谱 - ${siteName}` : '图谱';
  }

  function startLogoFlipIn(logo, logoLink, reduced) {
    if (!logo || !logoLink) return;
    const fromRect = logoLink.getBoundingClientRect();
    const target = getTargetLogoRect();

    activeLogo = logo;
    activeLogoLink = logoLink;
    savedLogoCss = logo.getAttribute('style') || '';

    const spacer = document.createElement('div');
    spacer.className = 'graph-logo-spacer';
    spacer.setAttribute('aria-hidden', 'true');
    spacer.style.width = `${fromRect.width}px`;
    spacer.style.height = `${fromRect.height}px`;
    logo.parentNode.insertBefore(spacer, logo);
    activeLogoSpacer = spacer;

    logo.classList.add('is-graph-floating');
    applyFloatingLogoLayout();

    const visibleInViewport =
      fromRect.width > 0 &&
      fromRect.height > 0 &&
      fromRect.bottom > -20 &&
      fromRect.top < window.innerHeight + 20;

    if (!reduced && visibleInViewport) {
      logo.style.transition = 'none';
      logo.style.transform = computeFlipTransform(fromRect, target);
      // Force layout commit before animating back to identity.
      void logo.offsetWidth;
      logo.style.transition = `transform ${ENTER_MS}ms ${EASE_OUT_EXPO}`;
      logo.style.transform = 'translate3d(0, 0, 0) scale(1)';
    } else {
      logo.style.transition = 'none';
      logo.style.transform = 'translate3d(0, 0, 0) scale(1)';
    }
  }

  function animateLogoFlipOut(reduced) {
    if (!activeLogo || !activeLogoSpacer || reduced) return;
    const spacerRect = activeLogoSpacer.getBoundingClientRect();
    const target = getTargetLogoRect();
    const visibleInViewport =
      spacerRect.width > 0 &&
      spacerRect.height > 0 &&
      spacerRect.bottom > -20 &&
      spacerRect.top < window.innerHeight + 20;

    if (visibleInViewport) {
      activeLogo.style.transition = `transform ${EXIT_MS}ms ${EASE_OUT_QUART}`;
      activeLogo.style.transform = computeFlipTransform(spacerRect, target);
    } else {
      activeLogo.style.transition = `opacity ${Math.round(EXIT_MS * 0.7)}ms ease`;
      activeLogo.style.opacity = '0';
    }
  }

  async function openGraphOverlay({ pushHistory = true, explicitOriginHref = null } = {}) {
    if (overlayState !== 'closed') return;
    overlayState = 'opening';

    const reduced = prefersReducedMotion();
    const nav = document.querySelector('.nav-top');
    const logo = nav ? nav.querySelector('.logo') : null;
    const logoLink = logo ? logo.querySelector('a') : null;

    if (explicitOriginHref && explicitOriginHref.startsWith('/')) {
      originHref = explicitOriginHref;
      try {
        originPath = normalizePath(new URL(explicitOriginHref, window.location.origin).pathname);
      } catch {
        originPath = '/';
      }
      try {
        sessionStorage.setItem(RETURN_KEY, originHref);
      } catch {
        // Ignore storage errors.
      }
    } else {
      originHref = saveReturnUrl();
      originPath = normalizePath(window.location.pathname);
    }
    originTitle = document.title;

    const html = document.documentElement;
    savedHtmlPaddingRight = html.style.paddingRight || '';
    const scrollbarWidth = window.innerWidth - html.clientWidth;
    if (scrollbarWidth > 0) {
      const currentPad = parseFloat(getComputedStyle(html).paddingRight) || 0;
      html.style.paddingRight = `${currentPad + scrollbarWidth}px`;
    }

    html.classList.add('graph-overlay-open', 'graph-overlay-active');

    startLogoFlipIn(logo, logoLink, reduced);

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    fadedItems = collectRecedeElements(nav).map((el) => ({
      el,
      style: el.getAttribute('style') || '',
    }));

    for (const item of fadedItems) {
      const r = item.el.getBoundingClientRect();
      const ox = vw * 0.5 - r.left;
      const oy = vh * 0.5 - r.top;
      item.el.style.transformOrigin = `${ox}px ${oy}px`;
      item.el.style.willChange = 'transform, opacity';
      item.el.style.pointerEvents = 'none';
      if (reduced) {
        item.el.style.transition = 'none';
        item.el.style.transform = 'scale(0.93)';
        item.el.style.opacity = '0';
      } else {
        item.el.style.transition = `transform ${ENTER_MS}ms ${EASE_OUT_EXPO}, opacity 280ms ${EASE_OUT_EXPO}`;
        item.el.style.transform = 'scale(0.93)';
        item.el.style.opacity = '0';
      }
    }

    const stage = createOverlayStage();
    activeStage = stage;
    document.body.appendChild(stage);

    if (pushHistory) {
      try {
        history.pushState({ shitaoGraphOverlay: true, originHref }, '', GRAPH_PATH);
      } catch {
        // Ignore history errors.
      }
    }
    document.title = makeGraphTitle(originTitle);

    try {
      await ensureGraphCSS();
      const api = await ensureGraphJS();
      if (overlayState !== 'opening' || activeStage !== stage) return;

      const controller = api.mount(stage, {
        mode: 'overlay',
        originPath,
        dataUrl: GRAPH_DATA_URL,
        fallbackUrl: GRAPH_FALLBACK_URL,
        onExitRequest: () => closeGraphOverlay({ viaUI: true }),
      });
      activeController = controller;

      await controller.ready;
      if (overlayState !== 'opening' || activeStage !== stage) return;

      overlayState = 'open';
      requestAnimationFrame(() => {
        if (activeStage === stage && overlayState === 'open') {
          stage.classList.add('is-visible');
        }
      });
    } catch (error) {
      console.error('Failed to open knowledge graph overlay:', error);
      cleanupOverlayDOM();
      window.location.href = GRAPH_PATH;
    }
  }

  function closeGraphOverlay({ viaUI = false } = {}) {
    if (overlayState !== 'open' && overlayState !== 'opening') return;
    overlayState = 'closing';

    const reduced = prefersReducedMotion();
    const shouldPopHistory = viaUI && Boolean(history.state?.shitaoGraphOverlay);

    if (activeStage) {
      activeStage.classList.remove('is-visible');
      activeStage.classList.add('is-leaving');
    }

    animateLogoFlipOut(reduced);

    for (const item of fadedItems) {
      if (reduced) {
        item.el.style.transition = 'none';
      } else {
        item.el.style.transition = `transform ${EXIT_MS}ms ${EASE_OUT_QUART}, opacity 260ms ease 50ms`;
      }
      item.el.style.transform = 'scale(1)';
      item.el.style.opacity = '1';
    }

    const exitPromise = activeController ? activeController.playExit(reduced ? 0 : EXIT_MS) : Promise.resolve();
    const delay = reduced ? 0 : EXIT_MS;

    let finished = false;
    const finalize = () => {
      if (finished) return;
      finished = true;
      cleanupOverlayDOM();
      if (shouldPopHistory) {
        suppressNextPopstate = true;
        history.back();
      }
    };

    if (delay === 0) {
      exitPromise.then(finalize);
    } else {
      closeTimerId = window.setTimeout(() => {
        closeTimerId = 0;
        finalize();
      }, delay);
      exitPromise.then(() => {
        if (!finished && !closeTimerId) finalize();
      });
    }
  }

  // Pre-warm CSS/JS/data when hovering, focusing, or touching the 图谱 nav link.
  function handlePrewarm(event) {
    const anchor = event.target instanceof Element ? event.target.closest('a') : null;
    if (!isGraphNavLink(anchor)) return;
    if (normalizePath(window.location.pathname) === GRAPH_PATH) return;
    warmAssets();
  }

  document.addEventListener('pointerenter', handlePrewarm, true);
  document.addEventListener('focusin', handlePrewarm, true);
  document.addEventListener('touchstart', handlePrewarm, { capture: true, passive: true });

  document.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

    const anchor = event.target instanceof Element ? event.target.closest('a') : null;
    if (!anchor) return;

    // Clicking the floating Logo while on the overlay: return seamlessly to Home if Home is underneath.
    if (overlayState === 'open' && activeLogoLink && anchor === activeLogoLink) {
      if (originPath === '/') {
        event.preventDefault();
        closeGraphOverlay({ viaUI: true });
      }
      return;
    }

    if (!isGraphNavLink(anchor)) return;
    if (normalizePath(window.location.pathname) === GRAPH_PATH) return;

    event.preventDefault();
    openGraphOverlay({ pushHistory: true });
  });

  window.addEventListener('resize', () => {
    if ((overlayState === 'open' || overlayState === 'opening') && activeLogo) {
      applyFloatingLogoLayout();
    }
  });

  window.addEventListener('popstate', (event) => {
    if (suppressNextPopstate) {
      suppressNextPopstate = false;
      return;
    }
    const wantsOverlay = Boolean(event.state?.shitaoGraphOverlay);
    if ((overlayState === 'open' || overlayState === 'opening') && !wantsOverlay) {
      closeGraphOverlay({ viaUI: false });
    } else if (overlayState === 'closed' && wantsOverlay && normalizePath(window.location.pathname) === GRAPH_PATH) {
      openGraphOverlay({ pushHistory: false, explicitOriginHref: event.state?.originHref || null });
    }
  });

  window.addEventListener('pageshow', (event) => {
    if (event.persisted && overlayState !== 'closed') {
      cleanupOverlayDOM();
    }
  });
})();
