import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  applyRedirectRules,
  buildGraphData,
  parseRedirects,
} from './build-graph.mjs';

async function writePage(root, relPath, html) {
  const full = path.join(root, relPath);
  await mkdir(path.dirname(full), { recursive: true });
  await writeFile(full, html, 'utf8');
}

function pageHtml({ section, title, date = '', body }) {
  return `<!DOCTYPE html>
<html>
<head><title>${title} - Shitao Wu | 吴诗涛</title></head>
<body class="single ${section}">
  <nav class="nav-top"><a href="/about/">关于</a><a href="/posts/">日志</a></nav>
  <div class="article-meta">
    <h1 class="title">${title}</h1>
    <h3 class="meta-line"><span>${date ? `<span class="date">${date}</span>` : ''}</span></h3>
  </div>
  <div class="main">${body}</div>
  <nav class="post-nav"><a href="/posts/other-post/">上一篇</a></nav>
</body>
</html>`;
}

test('parseRedirects and applyRedirectRules rewrite legacy sections', () => {
  const rules = parseRedirects(`
https://shitao5.org/life/*  https://shitao5.org/posts/:splat 301!
https://shitao5.org/notes/* https://shitao5.org/posts/:splat 301!
`);
  assert.equal(applyRedirectRules('/life/plan/', rules), '/posts/plan/');
  assert.equal(applyRedirectRules('/notes//foo', rules), '/posts/foo/');
  assert.equal(applyRedirectRules('/summary/2026/', rules), '/summary/2026/');
});

test('buildGraphData extracts directed citations, merged multi-quotes, bidirectional flags, and linked moments', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'shitao-graph-'));
  try {
    await writePage(
      dir,
      '_redirects',
      'https://shitao5.org/life/* https://shitao5.org/posts/:splat 301!\n',
    );

    // Isolated about page (should still appear as primary section node)
    await writePage(
      dir,
      'about/index.html',
      pageHtml({
        section: 'about',
        title: '关于诗涛',
        date: '2026-07-06',
        body: '<p>我是吴诗涛，喜欢阅读。</p>',
      }),
    );

    // Post A cites Post B twice (once via legacy /life/ redirect), cites a specific moment, and links externally
    await writePage(
      dir,
      'posts/alpha/index.html',
      pageHtml({
        section: 'posts',
        title: '文章甲',
        date: '2026-08-01',
        body: `
          <nav id="TableOfContents"><ul><li><a href="../beta/">不应计入目录</a></li></ul></nav>
          <p>第一段提到了<a href="../beta/">文章乙</a>的观点，之前也提过文章乙。</p>
          <p>第二段再次通过旧路径回顾<a href="/life/beta/#section-1">那次记录</a>，以及<a href="https://learn.shitao5.org/posts/x/">外部子域</a>。</p>
          <p>还想起了昨晚做的<a href="../../moments/#20260904-1753">熟醉沼虾</a>。</p>
        `,
      }),
    );

    // Post B cites Post A back (bidirectional)
    await writePage(
      dir,
      'posts/beta/index.html',
      pageHtml({
        section: 'posts',
        title: '文章乙',
        date: '2026-08-02',
        body: '<p>回应<a href="https://shitao5.org/posts/alpha/">文章甲</a>的讨论。</p>',
      }),
    );

    // Isolated post (no links)
    await writePage(
      dir,
      'posts/lonely/index.html',
      pageHtml({
        section: 'posts',
        title: '孤立笔记',
        date: '2020-01-01',
        body: '<p>这里没有引用任何站内文章。</p>',
      }),
    );

    // Summary links to /moments/ as a whole
    await writePage(
      dir,
      'summary/2026/index.html',
      pageHtml({
        section: 'summary',
        title: '2026 年周总结',
        date: '2026-01-01',
        body: '<ul><li>开启了<a href="../../moments/">此刻</a>栏目。<ul><li>子条目不应混入上层引文</li></ul></li></ul>',
      }),
    );

    // Moments page with 3 entries: 1 cited, 1 citing out, 1 unlinked (should NOT become sub-node)
    await writePage(
      dir,
      'moments/index.html',
      pageHtml({
        section: 'moments',
        title: '此刻',
        body: `
          <div class="moments-feed">
            <article class="moment-entry" id="20260904-1753" data-moment-day="2026-09-04">
              <a class="moment-entry__permalink" href="/moments/#20260904-1753">17:53</a>
              <div class="moment-entry__content">
                <h2 class="moment-entry__title">熟醉沼虾</h2>
                <div class="moment-entry__body"><p>第一次做熟醉沼虾，非常成功。</p></div>
              </div>
            </article>
            <article class="moment-entry" id="20260830-1344" data-moment-day="2026-08-30">
              <a class="moment-entry__permalink" href="/moments/#20260830-1344">13:44</a>
              <div class="moment-entry__content">
                <div class="moment-entry__body"><p>出门在外看看<a href="../posts/alpha/">文章甲</a>里的猫。</p></div>
              </div>
            </article>
            <article class="moment-entry" id="20260831-1117" data-moment-day="2026-08-31">
              <a class="moment-entry__permalink" href="/moments/#20260831-1117">11:17</a>
              <div class="moment-entry__content">
                <div class="moment-entry__body"><p>一条没有互链的普通此刻。</p></div>
              </div>
            </article>
          </div>
        `,
      }),
    );

    const graph = await buildGraphData(dir);
    const nodeById = new Map(graph.nodes.map((node) => [node.id, node]));
    const edgeByKey = new Map(graph.edges.map((edge) => [`${edge.source}->${edge.target}`, edge]));

    // Primary nodes + only 2 linked moment entries (not the unlinked 3rd one)
    assert.ok(nodeById.has('/about/'));
    assert.ok(nodeById.has('/posts/lonely/'));
    assert.equal(nodeById.get('/posts/lonely/').degree, 0);
    assert.ok(nodeById.has('/moments/'));
    assert.ok(nodeById.has('/moments/#20260904-1753'));
    assert.equal(nodeById.get('/moments/#20260904-1753').title, '熟醉沼虾');
    assert.ok(nodeById.has('/moments/#20260830-1344'));
    assert.ok(!nodeById.has('/moments/#20260831-1117'));

    // Alpha -> Beta merged 2 quotes and marked bidirectional
    const ab = edgeByKey.get('/posts/alpha/->/posts/beta/');
    assert.ok(ab);
    assert.equal(ab.bidirectional, true);
    assert.equal(ab.quotes.length, 2);
    assert.equal(ab.quotes[0].anchor, '文章乙');
    assert.equal(ab.quotes[0].text.slice(ab.quotes[0].start, ab.quotes[0].end), '文章乙');
    assert.equal(ab.quotes[1].anchor, '那次记录');

    // Beta -> Alpha bidirectional
    const ba = edgeByKey.get('/posts/beta/->/posts/alpha/');
    assert.ok(ba);
    assert.equal(ba.bidirectional, true);

    // Alpha -> linked moment
    const am = edgeByKey.get('/posts/alpha/->/moments/#20260904-1753');
    assert.ok(am);
    assert.equal(am.quotes[0].anchor, '熟醉沼虾');

    // Linked moment -> Alpha
    const ma = edgeByKey.get('/moments/#20260830-1344->/posts/alpha/');
    assert.ok(ma);
    assert.equal(ma.quotes[0].anchor, '文章甲');

    // Summary -> /moments/ without nested <ul> sub-item text
    const sm = edgeByKey.get('/summary/2026/->/moments/');
    assert.ok(sm);
    assert.equal(sm.quotes[0].text, '开启了此刻栏目。');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
