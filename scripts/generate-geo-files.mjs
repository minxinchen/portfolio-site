import assert from 'node:assert/strict';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const root = new URL('../public/', import.meta.url);
const read = name => readFileSync(new URL(name, root), 'utf8');
const forbidden = /IRB|文獻回顧\s*20\s*篇|20\s*篇文獻|utm_|GA4|aggregateRating|["'](?:offers|price|review)["']/i;

// One local-only POS demo. Keep all other HTML subject to manifest equality.
export const unlistedDemo = 'd9344d0223c2bfa61a51b01081d82f16/index.html';

export function generate(manifest) {
  const { siteUrl, author, pages, robots, llms } = manifest;
  const parsed = new URL(siteUrl);
  assert.equal(parsed.protocol, 'https:');
  assert.ok(!parsed.username && !parsed.password, 'siteUrl must not contain credentials');
  assert.equal(parsed.origin, siteUrl, 'siteUrl must be a bare HTTPS origin');
  assert.deepEqual(author.sameAs, ['https://github.com/minxinchen']);
  assert.equal(author.url, siteUrl + '/about.html');
  assert.doesNotMatch(JSON.stringify(manifest), forbidden);
  const { url, sameAs, ...facts } = author;
  assert.doesNotMatch(JSON.stringify({ ...manifest, siteUrl: '', author: facts }),
    /\/\/|https?:|javascript:|mailto:|data:|github\.com|[<>]|\\[rn]/i, 'Unexpected URL or markup');
  for (const file of ['index.html', 'about.html']) {
    const json = read(file).match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1];
    const graph = JSON.parse(json)['@graph'];
    const person = graph.find(n => n['@type'] === 'Person')
      ?? graph.find(n => n['@type'] === 'ProfilePage').mainEntity;
    assert.equal(new URL(url).pathname, new URL(person.url).pathname, file + ' author.url');
    for (const key of ['name','alternateName','description','sameAs']) {
      assert.deepEqual(author[key], person[key], file + ' author.' + key);
    }
  }

  assert.ok(read(unlistedDemo).includes('<meta name="robots" content="noindex, nofollow, noarchive"'), 'Demo requires noindex');
  const paths = readdirSync(root, { recursive: true }).filter(f => f.endsWith('.html') && f !== unlistedDemo).sort()
    .map(f => '/' + f.replace(/(^|\/)index\.html$/, '$1'));
  const byPath = new Map();
  const sections = new Map(llms.sections.map(label => [label, []]));
  assert.equal(sections.size, llms.sections.length, 'Duplicate section');
  const line = value => assert.ok(typeof value === 'string' && value.trim(), 'Expected nonempty string');
  line(llms.title);
  line(llms.summary);
  for (const page of pages) {
    const { path, title, summary, section, lastmod } = page;
    [path, title, summary, section].forEach(line);
    assert.match(path, /^\/[\w./-]*$/);
    assert.ok(!byPath.has(path), 'Duplicate path ' + path);
    assert.ok(sections.has(section), 'Unknown section for ' + path);
    assert.ok(typeof lastmod === 'string' && /^\d{4}-\d\d-\d\d$/.test(lastmod)
      && Number.isFinite(Date.parse(lastmod)) && new Date(lastmod).toISOString().startsWith(lastmod),
      'Invalid lastmod for ' + path);
    byPath.set(path, page);
    sections.get(section).push('- [' + title + '](' + siteUrl + path + '): ' + summary);
  }
  assert.deepEqual([...byPath.keys()].sort(), [...paths].sort(), 'Manifest paths must match public HTML');
  const rules = robots.agents.map(agent => {
    assert.match(agent, /^(?:\*|[\w-]+)$/);
    return ['User-agent: ' + agent, 'Allow: ' + robots.allow, 'Disallow: ' + robots.disallow].join('\n');
  });
  for (const path of [robots.allow, robots.disallow]) assert.match(path, /^\/[\w/-]*$/);
  return {
    'robots.txt': [...rules, 'Sitemap: ' + siteUrl + '/sitemap.xml'].join('\n\n') + '\n',
    'sitemap.xml': ['<?xml version="1.0" encoding="UTF-8"?>',
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
      ...paths.map(path => '  <url><loc>' + siteUrl + path + '</loc><lastmod>' + byPath.get(path).lastmod + '</lastmod></url>'),
      '</urlset>', ''].join('\n'),
    'llms.txt': ['# ' + llms.title, '> ' + llms.summary,
      ...Array.from(sections, ([label, links]) => '## ' + label + '\n\n' + links.join('\n'))].join('\n\n') + '\n',
  };
}

export function check(files, load = read) {
  for (const [name, expected] of Object.entries(files)) {
    try {
      if (load(name) === expected) continue;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    throw new Error('public/' + name + ' missing or out of sync. Run npm run build');
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const manifest = JSON.parse(read('../site-manifest.json'));
  const files = generate(manifest);
  const checking = process.argv.includes('--check');
  if (checking) check(files);
  else for (const [name, body] of Object.entries(files)) writeFileSync(new URL(name, root), body);
  console.log('GEO ' + (checking ? 'verified' : 'generated') + ' (' + manifest.pages.length + ' pages)');
}
