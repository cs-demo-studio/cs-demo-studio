// The documents: every link leads somewhere, also after a file was moved or a heading renamed, the pictures are
// small enough for GitHub, and the text of the release names its files.  node test/docs.test.ts
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (f: string): string => readFileSync(path.join(ROOT, f), 'utf8').replaceAll('\r\n', '\n');
const inFolder = (dir: string, ext: RegExp): string[] => readdirSync(path.join(ROOT, dir)).filter((f) => ext.test(f)).map((f) => path.posix.join(dir, f));
const PAGES = ['README.md', ...inFolder('docs', /\.md$/), ...inFolder('.github', /\.md$/)];

/** The text without code, where a "[x](y)" is no link. */
const withoutCode = (text: string): string => text.replace(/^```[\s\S]*?^```/gm, '').replace(/`[^`\n]*`/g, '');

/** The names GitHub gives to the places of a page: its headings, and what the page names itself. */
function placesOf(text: string): Set<string> {
  const places = new Set<string>(), seen = new Map<string, number>();
  for (const [, heading] of text.replace(/^```[\s\S]*?^```/gm, '').matchAll(/^#{1,6} +(.+?) *$/gm)) {
    const plain = heading.replace(/\]\([^)]*\)/g, '').replace(/<[^>]+>/g, '');
    const slug = plain.toLowerCase().replace(/[^\p{L}\p{N}\p{M}_ -]/gu, '').replaceAll(' ', '-');
    const n = seen.get(slug) ?? 0;
    seen.set(slug, n + 1);
    places.add(n ? `${slug}-${n}` : slug);
  }
  for (const [, id] of text.matchAll(/<a id="([^"]+)"/g)) places.add(id);
  return places;
}

/** Everything a page points to. */
function targetsOf(text: string): string[] {
  const t = withoutCode(text);
  return [...t.matchAll(/\]\(<?([^)\s>]+)>?(?: "[^"]*")?\)/g), ...t.matchAll(/ (?:href|src|srcset)="([^"]+)"/g)].map((m) => m[1]);
}

test('every link and picture of the documents leads somewhere', () => {
  const dead: string[] = [];
  for (const page of PAGES) {
    for (const target of targetsOf(read(page))) {
      if (/^[a-z][a-z+.-]*:/i.test(target)) continue;
      const [file, place] = target.split('#'), at = file ? path.posix.join(path.posix.dirname(page), decodeURIComponent(file)) : page;
      if (!existsSync(path.join(ROOT, at))) dead.push(`${page}: ${target}`);
      else if (place && !(at.endsWith('.md') && placesOf(read(at)).has(place))) dead.push(`${page}: ${target} (no such place)`);
    }
  }
  assert.deepEqual(dead, []);
});

test('links to the main branch, as the texts of the releases have them, lead to files that are there', () => {
  const dead: string[] = [], main = /^https:\/\/(?:github\.com\/cs-demo-studio\/cs-demo-studio\/(?:blob|tree|raw)|raw\.githubusercontent\.com\/cs-demo-studio\/cs-demo-studio)\/main\/([^#]+)(?:#(.+))?$/;
  for (const page of [...PAGES, ...inFolder('docs/release-notes', /\.md$/)]) {
    for (const target of targetsOf(read(page))) {
      const [, file, place] = main.exec(target) ?? [];
      if (file && (!existsSync(path.join(ROOT, file)) || (place && !placesOf(read(file)).has(place)))) dead.push(`${page}: ${target}`);
    }
  }
  assert.deepEqual(dead, []);
});

test('the pages in .github have whole addresses: GitHub also shows them on tabs of its own, where a relative link leads nowhere', () => {
  const relative = inFolder('.github', /\.md$/).flatMap((page) => targetsOf(read(page)).filter((t) => !/^(?:https?:|mailto:|#)/.test(t)).map((t) => `${page}: ${t}`));
  assert.deepEqual(relative, []);
});

test('the names of headings are made as GitHub makes them', () => {
  assert.deepEqual([...placesOf('# A page\n## Can I get VAC banned for using it?\n## "Windows protected your PC"\n## What it writes, and why\n## What it writes, and why\n```\n# no heading\n```\n<a id="old-name"></a>')],
    ['a-page', 'can-i-get-vac-banned-for-using-it', 'windows-protected-your-pc', 'what-it-writes-and-why', 'what-it-writes-and-why-1', 'old-name']);
  assert.deepEqual(targetsOf('[a](b.md#c) `[no](link)` ![p](<d e.png>) <img src="f.webp" width="1"><source srcset="g.avif">'), ['b.md#c', 'f.webp', 'g.avif']);
});

test('plain hyphens only, no long dashes', () => {
  const found: string[] = [];
  for (const page of [...PAGES, ...inFolder('docs/release-notes', /\.md$/)]) read(page).split('\n').forEach((line, i) => { if (/[\u2013\u2014]/.test(line)) found.push(`${page}:${i + 1}`); });
  assert.deepEqual(found, []);
});

test('the pictures of the page stay well under the 10 MB that GitHub allows', () => {
  for (const f of inFolder('docs/images', /./)) assert.ok(statSync(path.join(ROOT, f)).size < 7e6, `${f} is too large`);
});

test('a release text has one line for each paragraph: GitHub keeps the line breaks there', () => {
  const broken: string[] = [];
  for (const f of inFolder('docs/release-notes', /\.md$/)) {
    const lines = withoutCode(read(f)).replace(/<!--[\s\S]*?-->/g, '').split('\n');
    lines.forEach((line, i) => { if (i && line.trim() && lines[i - 1].trim() && !/^\s*([-*] |\d+\. |[#|>])/.test(line) && !/^[#|]/.test(lines[i - 1])) broken.push(`${f}: ${line.slice(0, 60)}`); });
  }
  assert.deepEqual(broken, []);
});

test('the text of the release names the files of this version and has nothing left of the template', () => {
  const { version } = JSON.parse(read('package.json')) as { version: string }, file = `docs/release-notes/v${version}.md`;
  // (right after the version number went up the text is not written yet; the Release workflow refuses to go on without it)
  if (!existsSync(path.join(ROOT, file))) return;
  const text = read(file);
  for (const name of [`CS-Demo-Studio-Setup-${version}.exe`, `CS-Demo-Studio-${version}-portable.zip`]) assert.ok(text.includes(name), name);
  assert.doesNotMatch(text, /0\.0\.0|<!--|PICTURE\.|The next one/);
});
