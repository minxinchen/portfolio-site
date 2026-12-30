import { unlistedDemo } from '../scripts/generate-geo-files.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { parse } from 'parse5';
import { analyzeLlmsTxt, auditPage, parseRobotsTxt } from '../tools/wp-search-lab/src/core.js';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const origin = 'https://portfolio-site-1b8.pages.dev';
const robotsTxt = read('public/robots.txt');
const llmsTxt = read('public/llms.txt');
const shell = read('tools/wp-search-lab/src/shell.html');
const wp = 'tools/wp-search-lab/index.html';
const paths = readdirSync(new URL('../public/', import.meta.url), { recursive: true })
  .filter(path => path.endsWith('.html') && path !== unlistedDemo).sort();
const canonical = path => origin + '/' + path.replace(/index\.html$/, '');
const urls = paths.map(canonical).sort();
const xml = read('public/sitemap.xml').trim();
const entries = [...xml.matchAll(/<url>\s*<loc>([^<]+)<\/loc>\s*<lastmod>([^<]+)<\/lastmod>\s*<\/url>/g)];
const lastmodByUrl = new Map(entries.map(([, url, modified]) => [url, modified]));
const allowed = new Set([
  ...[
    'minxinchen', 'minxinchen/portfolio-site/actions', 'minxinchen/document-compression-lab',
    'minxinchen/context-recall-lab', 'minxinchen/wiki-change-impact', 'minxinchen/ai-workstation-handoff',
    'minxinchen/seo-aio-b2b-case-study', 'minxinchen/kohler-plant-chat-demo', 'inikulin/parse5',
    'mozilla/readability', 'samclarke/robots-parser', 'GoogleChrome/lighthouse',
    'gelenmedya/rustyfiles', 'KnifeLemon/Filee', 'koala73/worldmonitor', 'Koimsurai/Arke', 'Ray-lea/Argus',
  ].map(path => 'https://github.com/' + path),
  'https://www.worldmonitor.app/',
]);
const forbidden = /IRB|\birb\b|文獻回顧\s*20\s*篇|20\s*篇文獻|utm_(source|medium|campaign)=/;
const attr = (node, name) => node.attrs?.find(a => a.name === name)?.value;
const walk = node => [node, ...(node.childNodes ?? []).flatMap(walk)];
const hidden = node => ['script','style','template','noscript'].includes(node.tagName)
  || attr(node, 'hidden') !== undefined || attr(node, 'aria-hidden') === 'true'
  || /display:\s*none|visibility:\s*hidden/i.test(attr(node, 'style'));
const visible = node => hidden(node) ? '' : node.value ?? node.childNodes.map(visible).join('');
const normalize = s => s.replace(/\s+/g, ' ').trim();
function date(value) {
  assert.match(value, /^\d{4}-\d\d-\d\d$/);
  assert.equal(new Date(value).toISOString().slice(0, 10), value);
}

test('crawler rules and Markdown directory cover the public site', () => {
  assert.equal(paths.length, 24);
  assert.doesNotMatch(robotsTxt + llmsTxt, forbidden);
  assert.ok(robotsTxt.split('\n').includes('Sitemap: ' + origin + '/sitemap.xml'));
  const rules = parseRobotsTxt(robotsTxt, '/');
  assert.equal(rules.groupsCount, 7);
  assert.ok(rules.bots.every(bot => bot.state === 'allowed'));
  for (const bot of ['*','OAI-SearchBot','PerplexityBot','Claude-SearchBot','ClaudeBot','GPTBot','Google-Extended']) {
    assert.ok(robotsTxt.trim().split(/\n\n/).includes('User-agent: ' + bot + '\nAllow: /\nDisallow: /api/'), bot);
  }
  const info = analyzeLlmsTxt(llmsTxt);
  assert.ok(info.hasH1 && info.hasSummary && info.hasSections && !info.isHtmlLike);
  assert.deepEqual(info.links.map(link => link.href).sort(), urls);
  assert.deepEqual(llmsTxt.match(/https?:\/\/[^\s)]+/g).sort(), urls);
});

test('sitemap uses the canonical URL and modification date of each page', () => {
  assert.deepEqual(entries.map(m => m[1]).sort(), urls);
  const envelope = entries.reduce((s, [entry]) => s.replace(entry, ''), xml);
  assert.equal(envelope.replace(/>\s+</g, '><'),
    '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>');
});

test('built WP Search Lab retains the source shell and fallback', () => {
  const built = read('public/' + wp);
  let offset = 0;
  for (const part of shell.split(/<!--__PROJECT_LICENSE__-->|\/\*__(?:STYLE|APP)__\*\//)) {
    const start = built.indexOf(part, offset);
    assert.ok(start >= offset);
    offset = start + part.length;
  }
  const nodes = walk(parse(shell));
  const main = nodes.find(n => n.tagName === 'main' && attr(n, 'id') === 'main');
  const footer = nodes.find(n => n.tagName === 'footer');
  const siblings = main.parentNode.childNodes;
  assert.ok(siblings.indexOf(footer) > siblings.indexOf(main));
  assert.equal(visible(walk(main).find(n => n.tagName === 'h1')), 'WP Search Lab');
  const details = root => walk(root).filter(n => n.tagName === 'details');
  assert.equal(details(main).length, 0);
  assert.equal(details(footer).length, 3);
  assert.equal(nodes.filter(n => n.tagName === 'details').length, 3);
  for (const root of [main, footer]) {
    for (const href of ['/projects/wp-search-lab.html','/journal/gsc-not-indexed-triage.html','/projects/']) {
      assert.ok(walk(root).some(n => n.tagName === 'a' && attr(n, 'href') === href), href);
    }
  }
  assert.ok(walk(footer).some(n => n.tagName === 'time' && attr(n, 'datetime') === lastmodByUrl.get(canonical(wp))));
});

function checkGraph(nodes, path, meta, modified) {
  const url = canonical(path);
  const scripts = nodes.filter(n => n.tagName === 'script' && attr(n, 'type') === 'application/ld+json');
  assert.equal(scripts.length, 1);
  const data = JSON.parse(scripts[0].childNodes[0].value, (key, value) => {
    assert.doesNotMatch(key, /^(aggregateRating|offers|price)$/i);
    return value;
  });
  assert.equal(data['@context'], 'https://schema.org');
  const graph = data['@graph'];
  const get = type => {
    const matches = graph.filter(n => n['@type'] === type);
    assert.equal(matches.length, 1, type);
    return matches[0];
  };
  const home = path === 'index.html';
  const about = path === 'about.html';
  const index = /^(journal|projects)\/index.html$/.test(path);
  const tool = path.startsWith('tools/');
  const article = !(home || about || index || tool);
  assert.equal(meta('og:type'), article ? 'article' : 'website');
  const page = get(article ? 'TechArticle' : about ? 'ProfilePage' : index ? 'CollectionPage' : 'WebPage');
  assert.equal(page.url, url);
  assert.equal(get('BreadcrumbList').itemListElement.at(-1).item, url);
  for (const n of graph) {
    const auxiliary = ['Person','BreadcrumbList','ItemList'].includes(n['@type']);
    if (!auxiliary || 'dateModified' in n) {
      date(n.dateModified);
      assert.equal(n.dateModified, modified);
    }
    if (auxiliary) continue;
    assert.equal(n.inLanguage, 'zh-Hant');
    if (n['@type'] === 'FAQPage') continue;
    assert.ok(n.description && n.url && (n.name || n.headline));
    assert.equal(n.author.name, 'Nio Chen');
  }
  if (home) assert.equal(get('WebSite').url, url);
  if (home || about) {
    const person = home ? get('Person') : page.mainEntity;
    assert.equal(person['@type'], 'Person');
    assert.equal(person.name, 'Nio Chen');
    assert.deepEqual(person.sameAs, ['https://github.com/minxinchen']);
  }
  if (index) {
    assert.ok(!graph.some(n => n['@type'] === 'WebPage'));
    const list = get('ItemList');
    assert.equal(list['@id'], url + '#items');
    assert.equal(page.mainEntity['@id'], list['@id']);
    const items = list.itemListElement;
    assert.equal(items.length, path.startsWith('journal') ? 13 : 7);
    items.forEach((item, i) => assert.ok(item.position === i + 1 && item.name && urls.includes(item.url)));
  }
  if (article) {
    date(page.datePublished);
    assert.ok(page.headline && page.about.name && page.datePublished <= page.dateModified);
    assert.equal(page.publisher.name, 'Nio Chen');
    assert.equal(page.mainEntityOfPage, url);
    assert.equal(meta('article:published_time'), page.datePublished);
    assert.equal(meta('article:modified_time'), page.dateModified);
    if (path.startsWith('journal/')) {
      const info = nodes.find(n => attr(n, 'class') === 'article-info');
      assert.ok(walk(info).some(n => attr(n, 'datetime') === page.datePublished));
    }
  }
  if (tool || path === 'projects/wp-search-lab.html') {
    const app = get('WebApplication');
    assert.ok(app.name && app.applicationCategory);
    assert.equal(app.operatingSystem, 'Web');
    assert.equal(app.isAccessibleForFree, true);
    assert.equal(app.url, tool ? url : canonical(wp));
    if (path.includes('wp-search-lab')) assert.equal(app.applicationCategory, 'DeveloperApplication');
  }
  if (article || tool || home || graph.some(n => n['@type'] === 'FAQPage')) {
    const pairs = nodes.filter(n => n.tagName === 'details').map(d => {
      for (let p = d; p; p = p.parentNode) assert.ok(!hidden(p));
      const summary = d.childNodes.find(n => n.tagName === 'summary');
      return [normalize(visible(summary)), normalize(d.childNodes.filter(n => n !== summary).map(visible).join(''))];
    }).filter(([q]) => q.endsWith('？'));
    assert.ok(pairs.length);
    if (path.startsWith('projects/')) assert.ok(pairs.length >= 2 && pairs.length <= 3);
    if (path === wp) assert.equal(pairs.length, 3);
    assert.deepEqual(get('FAQPage').mainEntity.map(q => {
      assert.equal(q['@type'], 'Question');
      assert.equal(q.acceptedAnswer['@type'], 'Answer');
      assert.ok(q.acceptedAnswer.text);
      return [q.name, q.acceptedAnswer.text];
    }), pairs);
  }
}

for (const path of paths) test('GEO metadata, links and self-audit — ' + path, () => {
  const html = read('public/' + path);
  const url = canonical(path);
  assert.doesNotMatch(html, forbidden);
  const nodes = walk(parse(html));
  const tags = tag => nodes.filter(n => n.tagName === tag);
  const meta = key => {
    const matches = tags('meta').filter(n => (attr(n, 'property') ?? attr(n, 'name')) === key);
    assert.equal(matches.length, 1, key);
    const content = attr(matches[0], 'content');
    assert.ok(content?.trim(), key);
    return content;
  };
  assert.equal(attr(tags('html')[0], 'lang'), 'zh-Hant');
  assert.ok(visible(tags('title')[0]).length <= 42);
  assert.deepEqual(tags('link').filter(n => attr(n, 'rel') === 'canonical').map(n => attr(n, 'href')), [url]);
  for (const key of ['viewport','description','og:title','og:description']) meta(key);
  assert.equal(meta('author'), 'Nio Chen');
  assert.equal(meta('og:url'), url);
  assert.equal(meta('og:image'), origin + '/assets/og-card.png');
  const modified = lastmodByUrl.get(url);
  date(modified);
  assert.ok(tags('time').some(n => attr(n, 'datetime') === modified));
  if (path.startsWith('tools/')) {
    const footer = (path === wp ? walk(parse(shell)) : nodes).find(n => n.tagName === 'footer');
    const links = walk(footer).filter(n => n.tagName === 'a').map(n => attr(n, 'href'));
    assert.ok(links.includes('/projects/'));
    assert.ok(!links.includes('/projects/index.html'));
  }
  for (const n of path === wp ? walk(parse(shell)) : nodes) {
    const href = attr(n, 'href');
    if (href && /^https?:/i.test(href) && new URL(href).origin !== origin) assert.ok(allowed.has(href), href);
  }
  checkGraph(nodes, path, meta, modified);
  const { results } = auditPage({ url, html, sourceKind: 'file', siteFiles: { origin, robotsTxt, llmsTxt } });
  const status = id => results.find(r => r.ruleId === id)?.status;
  assert.deepEqual(results.filter(r => r.status === 'FAIL').map(r => r.ruleId), []);
  for (const id of ['geo-robots-txt','geo-llms-txt','geo-schema','geo-citability','jsonld','canonical',
    'open-graph','eeat-signals','h1','heading-structure','internal-links','title','links-quality','readability']) {
    assert.equal(status(id), 'PASS', id);
  }
  assert.equal(status('geo-ai-citation'), 'UNKNOWN');
});

test('unlisted demo is isolated from navigation and discovery files', () => {
  const token = unlistedDemo.split('/')[0];
  for (const file of [...paths, 'robots.txt', 'llms.txt', 'sitemap.xml']) {
    assert.ok(!read('public/' + file).includes(token), file);
  }
  assert.ok(!read('site-manifest.json').includes(token));
  const nodes = walk(parse(read('public/' + unlistedDemo)));
  const robots = nodes.filter(n => n.tagName === 'meta' && attr(n, 'name') === 'robots');
  assert.deepEqual(robots.map(n => attr(n, 'content')), ['noindex, nofollow, noarchive']);
  assert.ok(!nodes.some(n => n.tagName === 'a' || attr(n, 'value') === 'live'));
  for (const n of nodes) {
    for (const key of ['href', 'src']) {
      if (attr(n, key)) assert.ok(attr(n, key).startsWith('./'));
    }
  }
});
