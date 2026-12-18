import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { check, generate } from '../scripts/generate-geo-files.mjs';

const manifest = JSON.parse(readFileSync(new URL('../site-manifest.json', import.meta.url)));

test('GEO check verifies committed files and rejects drift or missing files', () => {
  execFileSync(process.execPath, ['scripts/generate-geo-files.mjs', '--check']);
  const files = generate(manifest);
  for (const name of Object.keys(files)) {
    assert.throws(() => check(files, key => files[key] + (key === name ? '!' : '')),
      error => error.message.includes(name + ' missing or out of sync'));
  }
  assert.throws(() => check(files, () => { throw Object.assign(new Error(), { code: 'ENOENT' }); }), /missing/);
});

test('all GEO files use the custom manifest origin', () => {
  const copy = structuredClone(manifest);
  copy.siteUrl = 'https://example.test';
  copy.author.url = copy.siteUrl + '/about.html';
  const files = generate(copy);
  for (const name of ['robots.txt', 'sitemap.xml', 'llms.txt']) {
    assert.ok(files[name].includes(copy.siteUrl + '/'), name);
    assert.doesNotMatch(files[name], /portfolio-site-1b8\.pages\.dev/, name);
  }
});

test('siteUrl must be a bare HTTPS origin without credentials', () => {
  for (const siteUrl of [
    'http://example.test', 'https://example.test/', 'https://example.test/blog',
    'https://example.test?q=1', 'https://example.test#top',
    'https://user:pass@example.test', 'not-a-url',
  ]) {
    const copy = structuredClone(manifest);
    copy.siteUrl = siteUrl;
    copy.author.url = siteUrl + '/about.html';
    assert.throws(() => generate(copy), siteUrl);
  }
});

test('manifest rejects invalid paths, dates, links, claims and author changes', () => {
  for (const mutate of [
    m => m.pages.pop(),
    m => m.pages.push(m.pages[0]),
    m => m.pages[0].path = '/extra.html',
    m => m.pages[0].lastmod = '2026-02-29',
    m => m.pages[0].summary = 'https://github.com/other',
    m => m.llms.summary = 'IRB',
    m => m.author.description = 'changed',
    m => m.author.url = 'https://other.test/about.html',
  ]) {
    const copy = structuredClone(manifest);
    mutate(copy);
    assert.throws(() => generate(copy));
  }
});
