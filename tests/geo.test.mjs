// Ported semantics from wp-search-lab Plan B, 29141766831542243b9a2b14ca7578ec674ace68.
// These integration checks use ordinary documents and built-in demonstration files.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { RULES, DIMENSIONS, auditPage, auditPages, compareAudits, initialPlan, compilePrompt, reportHtml, parseRobotsTxt, analyzeLlmsTxt } from '../tools/wp-search-lab/src/core.js';

const fixture = name => readFileSync(new URL('../tools/wp-search-lab/tests/fixtures/' + name, import.meta.url), 'utf8');
const html = fixture('product-after.html');
const robotsTxt = fixture('robots-after.txt');
const llmsTxt = fixture('llms-after.txt');
const page = (extra = {}) => ({ url: 'https://example.test/products/p-100', html, sourceKind: 'fixture', context: { product: true }, ...extra });
const run = extra => auditPage(page(extra));
const finding = (a, id) => a.results.find(r => r.ruleId === id);

test('all 21 reviewed upstream rules coexist with the portfolio extensions', () => {
  const upstream = ['js-render-gap', 'geo-robots-txt', 'geo-llms-txt', 'jsonld', 'geo-schema', 'geo-citability', 'title', 'description', 'h1', 'canonical', 'hreflang', 'robots-meta', 'image-alt', 'viewport', 'internal-links', 'spec-table', 'rfq', 'geo-ai-citation', 'http', 'site-resources', 'semantic'];
  const ids = RULES.map(r => r.id);
  for (const id of upstream) assert.ok(ids.includes(id), id);
  for (const id of ['robots-txt', 'wp-stack', 'open-graph', 'heading-structure', 'readability', 'links-quality', 'eeat-signals', 'html-lang']) assert.ok(ids.includes(id), id);
  const a = run();
  assert.equal(a.results.length, 29);
  assert.equal(new Set(a.results.map(r => r.ruleId)).size, RULES.length);
  assert.ok(a.results.every(r => DIMENSIONS[r.dimension]));
});

test('ordinary AI crawler groups use specific-agent precedence and retain policy choices', () => {
  const parsed = parseRobotsTxt('User-agent: *\nDisallow: /\n\nUser-agent: OAI-SearchBot\nAllow: /\n');
  assert.equal(parsed.bots.find(b => b.id === 'OAI-SearchBot').state, 'allowed');
  assert.equal(parsed.bots.length, 6);
  assert.equal(parsed.bots.find(b => b.id === 'Claude-SearchBot').state, 'blocked');
  assert.equal(parsed.bots.find(b => b.id === 'GPTBot').state, 'blocked');
  const a = run({ siteFiles: { robotsTxt, llmsTxt } });
  for (const id of ['geo-robots-txt', 'geo-llms-txt', 'robots-txt']) assert.equal(finding(a, id).status, 'PASS', id);
  const trainingPolicy = run({ siteFiles: { robotsTxt: robotsTxt.replace('User-agent: GPTBot\nAllow: /', 'User-agent: GPTBot\nDisallow: /') } });
  assert.equal(finding(trainingPolicy, 'geo-robots-txt').status, 'WARNING');
  assert.equal(finding(trainingPolicy, 'robots-txt').status, 'PASS');
});

test('missing or incomplete site files stay unknown or require improvement', () => {
  for (const id of ['geo-robots-txt', 'geo-llms-txt', 'robots-txt']) assert.equal(finding(run(), id).status, 'UNKNOWN');
  const incomplete = run({ siteFiles: { robotsTxt: 'Sitemap: https://example.test/sitemap.xml', llmsTxt: '# Demo site' } });
  assert.equal(finding(incomplete, 'geo-robots-txt').status, 'UNKNOWN');
  assert.equal(finding(incomplete, 'robots-txt').status, 'UNKNOWN');
  assert.equal(finding(incomplete, 'geo-llms-txt').status, 'WARNING');
  const parsed = analyzeLlmsTxt(llmsTxt);
  assert.equal(parsed.hasH1, true);
  assert.equal(parsed.hasSummary, true);
  assert.equal(parsed.linkCount, 2);
});

test('site files bind to exact origin and do not grant another website a PASS', () => {
  const pages = [page(), page({ url: 'https://docs.example.test/guide' })];
  const audits = auditPages(pages, { siteFiles: { origin: 'https://example.test', robotsTxt, llmsTxt } });
  const mapped = auditPages(pages, { siteFilesByOrigin: { 'https://example.test': { robotsTxt, llmsTxt } } });
  for (const batch of [audits, mapped]) {
    for (const id of ['geo-robots-txt', 'geo-llms-txt', 'robots-txt']) {
      assert.equal(finding(batch[0], id).status, 'PASS');
      assert.equal(finding(batch[1], id).status, 'UNKNOWN');
    }
  }
  assert.throws(() => auditPages(pages, { siteFiles: { robotsTxt, llmsTxt } }), /origin/);
  for (const url of ['http://example.test/guide', 'https://example.test:8443/guide']) {
    assert.equal(finding(run({ url, siteFiles: { origin: 'https://example.test', robotsTxt } }), 'geo-robots-txt').status, 'UNKNOWN');
  }
});

test('online root files use the final page origin and cannot be reused after changing a draft URL', () => {
  const httpMeta = { status: 200, robotsTxt, robotsUrl: 'https://example.test/robots.txt', llmsTxt, llmsUrl: 'https://example.test/llms.txt' };
  const online = run({ httpMeta });
  assert.equal(finding(online, 'geo-robots-txt').status, 'PASS');
  assert.equal(finding(online, 'geo-llms-txt').status, 'PASS');
  const moved = run({ url: 'https://docs.example.test/guide', httpMeta });
  for (const id of ['geo-robots-txt', 'geo-llms-txt', 'robots-txt']) assert.equal(finding(moved, id).status, 'UNKNOWN');
});

test('JSON-LD context is per document entity and ordinary nested graph types are supported', () => {
  const json = value => '<script type="application/ld+json">' + JSON.stringify(value) + '</script>';
  const valid = { '@context': 'https://schema.org', '@graph': [{ '@type': 'Organization', name: 'Demo', url: 'https://example.test/' }, { '@type': 'Article', headline: 'Demo guide', author: { '@type': 'Person', name: 'Demo editor' } }] };
  assert.equal(finding(run({ html: json(valid) }), 'geo-schema').status, 'PASS');
  const separateDocuments = json({ '@context': 'https://schema.org', '@type': 'Thing' }) + json({ '@type': 'Product', name: 'Demo', description: 'Sample' });
  assert.equal(finding(run({ html: separateDocuments }), 'geo-schema').status, 'WARNING');
  const reset = { ...valid, '@graph': [{ '@context': null, '@type': 'Product', name: 'Demo', description: 'Sample' }] };
  assert.equal(finding(run({ html: json(reset) }), 'geo-schema').status, 'WARNING');
});

test('citability needs full dates and explicit source signals, with actual AI citation always UNKNOWN', () => {
  assert.equal(finding(run({ html: '<h1>Demo</h1><address>Taipei</address><time>2026</time>' }), 'geo-citability').status, 'WARNING');
  const a = run({ siteFiles: { robotsTxt, llmsTxt } });
  assert.equal(finding(a, 'geo-citability').status, 'PASS');
  assert.equal(finding(a, 'geo-ai-citation').status, 'UNKNOWN');
});

test('internal links inspect main content, omit hidden containers and report skipped headings', () => {
  const runHtml = html => finding(run({ html }), 'internal-links');
  assert.equal(runHtml('<main><h1>Guide</h1><h2>More</h2><a href="/about">About</a></main><footer><h4>Footer</h4></footer>').status, 'PASS');
  assert.equal(runHtml('<main><h1>Guide</h1><h2>More</h2><div hidden><a href="/about">About</a></div></main>').status, 'WARNING');
  assert.match(runHtml('<h1>Guide</h1><h3>More</h3><a href="/about">About</a>').detail, /H1 直接跳階到 H3/);
});

test('demonstration compares real findings and removing either site file never resolves it', () => {
  const before = run({ html: fixture('product-before.html'), siteFiles: { robotsTxt: fixture('robots-before.txt'), llmsTxt: fixture('llms-before.txt') } });
  const after = run({ siteFiles: { robotsTxt, llmsTxt } });
  const pairs = compareAudits([before], [after]);
  for (const id of ['geo-robots-txt', 'geo-llms-txt', 'geo-schema', 'geo-citability', 'internal-links']) assert.equal(pairs.find(r => r.ruleId === id).change, '已修正', id);
  const removed = compareAudits([before], [run()]);
  for (const id of ['geo-robots-txt', 'geo-llms-txt']) assert.equal(removed.find(r => r.ruleId === id).change, '待確認', id);
  const plan = initialPlan([before]);
  const prompt = compilePrompt([before], plan);
  assert.match(prompt, /GEO/);
  assert.match(prompt, /robots.txt 已提供/);
  const report = reportHtml({ before: [before], after: [after], plan });
  assert.ok(report.includes('UNKNOWN 不算通過'));
  assert.ok(report.includes('ChatGPT'));
});

test('20 ordinary pages retain every reviewed rule plus portfolio extensions', () => {
  const audits = auditPages(Array.from({ length: 20 }, (_, i) => page({ url: `https://example.test/guide-${i}` })), { siteFiles: { robotsTxt, llmsTxt } });
  assert.equal(audits.length, 20);
  assert.equal(audits.flatMap(a => a.results).length, 20 * 29);
  assert.ok(audits.every(a => a.results.length === 29 && finding(a, 'geo-ai-citation').status === 'UNKNOWN'));
});
