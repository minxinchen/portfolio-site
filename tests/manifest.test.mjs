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

test('manifest rejects invalid paths, dates, links, claims and author changes', () => {
  for (const mutate of [
    m => m.pages.pop(),
    m => m.pages.push(m.pages[0]),
    m => m.pages[0].path = '/extra.html',
    m => m.pages[0].lastmod = '2026-02-29',
    m => m.pages[0].summary = 'https://github.com/other',
    m => m.llms.summary = 'IRB',
    m => m.author.description = 'changed',
  ]) {
    const copy = structuredClone(manifest);
    mutate(copy);
    assert.throws(() => generate(copy));
  }
});
