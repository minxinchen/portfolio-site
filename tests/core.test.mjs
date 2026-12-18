import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { auditPage, auditPages, compareAudits, initialPlan, compilePrompt, compileSinglePrompt, RULES } from '../tools/wp-search-lab/src/core.js';
const before=readFileSync(new URL('../tools/wp-search-lab/tests/fixtures/product-before.html',import.meta.url),'utf8');
const after=readFileSync(new URL('../tools/wp-search-lab/tests/fixtures/product-after.html',import.meta.url),'utf8');
const snapshot=(html,extra={})=>({url:'https://example.test/products/p-100',html,sourceKind:'fixture',context:{product:true,multilingual:false},...extra});
const status=(audit,id)=>audit.results.find(r=>r.ruleId===id).status;
test('known-bad fixture detects missing title, image alt and invalid JSON with original evidence',()=>{const a=auditPage(snapshot(before));for(const id of ['title','image-alt','jsonld'])assert.equal(status(a,id),'FAIL');for(const id of ['description','h1','viewport','spec-table','rfq'])assert.equal(status(a,id),'WARNING');for(const r of a.results.filter(r=>r.evidence.line!==null))assert.ok(before.includes(r.evidence.excerpt));assert.equal(status(a,'hreflang'),'NOT_APPLICABLE')});
test('corrected fixture passes only supported checks and keeps unknown boundaries',()=>{const a=auditPage(snapshot(after));for(const id of ['title','description','h1','canonical','image-alt','jsonld','viewport','spec-table','rfq','robots-meta'])assert.equal(status(a,id),'PASS',id);for(const id of ['js-render-gap','http','site-resources','semantic'])assert.equal(status(a,id),'UNKNOWN',id)});
test('bad-to-good HTML fixture resolves supported findings and retains all unknown evidence',()=>{
 const a=auditPage(snapshot(before)),b=auditPage(snapshot(after)),pairs=compareAudits([a],[b]);
 assert.deepEqual(pairs.filter(r=>r.change==='已修正').map(r=>r.ruleId).sort(), ['title','description','h1','readability','image-alt','jsonld','geo-schema','geo-citability','eeat-signals','viewport','internal-links','spec-table','rfq'].sort());
 assert.deepEqual(pairs.filter(r=>r.change==='待確認').map(r=>r.ruleId).sort(), ['geo-robots-txt','geo-llms-txt','robots-txt','geo-ai-citation','js-render-gap','http','site-resources','semantic'].sort());
 assert.equal(a.page.html,before);assert.equal(b.page.html,after);
});
test('duplicate title/canonical and malformed JSON are detected',()=>{const a=auditPage(snapshot('<title>A</title><title>B</title><link rel="canonical" href="https://example.test/a"><link rel="canonical" href="https://example.test/b"><script type="application/ld+json">{,}</script>'));for(const id of ['title','canonical','jsonld'])assert.equal(status(a,id),'FAIL')});
test('intentional noindex, multiple H1 and decorative alt do not get blanket failure',()=>{const a=auditPage(snapshot('<meta name="robots" content="NoINDEX,follow"><h1>A</h1><h1>B</h1><img alt="" src="x">'));assert.equal(status(a,'robots-meta'),'WARNING');assert.equal(status(a,'h1'),'WARNING');assert.equal(status(a,'image-alt'),'UNKNOWN')});
test('non-product page does not apply industrial heuristics',()=>{const a=auditPage(snapshot(before,{context:{product:false,multilingual:false}}));assert.equal(status(a,'spec-table'),'NOT_APPLICABLE');assert.equal(status(a,'rfq'),'NOT_APPLICABLE')});
test('multilingual markup never claims reciprocal checks without evidence',()=>{const a=auditPage(snapshot(after+'<link rel="alternate" hreflang="en" href="https://example.test/en/p-100">',{context:{product:true,multilingual:true}}));assert.notEqual(status(a,'hreflang'),'PASS')});
test('twenty actual snapshots are audited separately',()=>{const audits=auditPages(Array.from({length:20},(_,i)=>snapshot(before,{url:`https://example.test/p-${i}`})));assert.equal(audits.length,20);assert.equal(new Set(audits.flatMap(a=>a.results.map(r=>r.key))).size,20*RULES.length)});
test('chat and coding prompts differ in authority while using the same evidence',()=>{const a=auditPage(snapshot(before)),plan=initialPlan([a]);const chat=compilePrompt([a],plan,{tool:'Gemini'}),code=compilePrompt([a],plan,{tool:'Claude Code'});assert.match(chat,/不要假設你能瀏覽/);assert.match(code,/已獲網站負責人授權/);for(const r of plan)assert.ok(code.includes(r.finding.pageUrl));assert.match(code,/UNKNOWN 不算修正/)});
test('google SEO/AIO, links, readability and filename alt rules detect real issues',()=>{
  const longPara='這是一段非常長沒有換行的正文測試內容，模擬手機畫面上的文字牆。'.repeat(12);
  const html=`<!doctype html><html><head><title>首頁</title><meta name="robots" content="nosnippet"><script type="application/ld+json">{"@context":"https://schema.org","@type":"Article","datePublished":"2026-11-20"}</script></head><body><main><h1>主標題</h1><h4>跳級小標</h4><p>${longPara}</p><a href="#">空連結</a><a href="/about">點這裡</a><img src="a.jpg" alt="IMG_1234.jpg"></main></body></html>`;
  const a=auditPage(snapshot(html,{context:{product:false,multilingual:false}}));
  assert.equal(status(a,'title'),'WARNING');
  assert.equal(status(a,'robots-meta'),'WARNING');
  assert.equal(status(a,'heading-structure'),'WARNING');
  assert.equal(status(a,'readability'),'WARNING');
  assert.equal(status(a,'links-quality'),'FAIL');
  assert.equal(status(a,'image-alt'),'WARNING');
  assert.equal(status(a,'html-lang'),'WARNING');
  assert.equal(status(a,'eeat-signals'),'PASS');
  assert.deepEqual(a.preview.stats.schemaTypes,['Article']);
  const single=compileSinglePrompt(a.results.find(r=>r.ruleId==='readability'));
  assert.match(single,/WordPress/);
});
test('robots.txt, X-Robots-Tag, WP plugin conflict, Open Graph and Readability extraction work',()=>{
  const html='<!doctype html><html lang="zh-Hant"><head><title>WordPress SEO 教學指南</title><meta property="og:title" content="教學"><meta property="og:description" content="完整說明"><meta property="og:image" content="https://example.test/og.jpg"><!-- This site is optimized with the Yoast SEO plugin --><!-- Search Engine Optimization by Rank Math --></head><body><h1>教學</h1><p>短文。</p></body></html>';
  const a=auditPage(snapshot(html,{
    context:{product:false,multilingual:false},
    httpMeta:{status:200,xRobotsTag:'noindex, nofollow',robotsTxt:'User-agent: Googlebot\nDisallow: /products/\n',robotsUrl:'https://example.test/robots.txt'},
    extracted:{textContent:'這是由 Mozilla Readability 過濾雜訊後抽出的完整正文內容。'.repeat(6),byline:'Nio',publishedTime:'2026-11-25'},
  }));
  assert.equal(status(a,'robots-meta'),'WARNING');
  assert.equal(status(a,'robots-txt'),'FAIL');
  assert.equal(status(a,'wp-stack'),'FAIL');
  assert.equal(status(a,'open-graph'),'PASS');
  assert.equal(status(a,'eeat-signals'),'PASS');
  assert.equal(status(a,'readability'),'PASS');
  assert.equal(a.preview.stats.usedReadability,true);
});
