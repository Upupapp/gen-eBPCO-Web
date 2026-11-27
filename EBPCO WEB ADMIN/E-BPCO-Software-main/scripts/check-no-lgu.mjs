#!/usr/bin/env node
/**
 * This portal serves whichever LGU its Settings name. It is not any one LGU's.
 *
 * It began as one municipality's portal, and that municipality's name was in
 * fixtures, comments and config long after the running app had stopped
 * depending on it. A name left behind like that is not harmless: it is the
 * first thing copied into the next spec, and a test that passes because it
 * matches the one LGU everyone remembers proves nothing about the others.
 * Specs use the sample LGU in `src/app/core/lgu/lgu-settings.testing.ts`.
 *
 * So this fails on the ORIGINAL LGU's municipality or province name anywhere
 * in the portal's own text: src/, scripts/, public/, the project's root config
 * (angular.json, package.json, tsconfig*.json, …) and the repository root's
 * netlify.toml. Binary files (images, PDFs, fonts) are skipped.
 *
 * The pattern is assembled from pieces so this file does not contain the words
 * it looks for — it scans itself like everything else, and a repo-wide search
 * for them should come back empty.
 *
 * Run: npm run check:no-lgu
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname, relative, extname } from 'node:path';

const FORBIDDEN = new RegExp([['cas', 'tilla'], ['sor', 'sogon']].map((p) => p.join('')).join('|'), 'i');

const PROJECT = join(dirname(fileURLToPath(import.meta.url)), '..');
const REPO_ROOT = join(PROJECT, '../..');

const TEXT = new Set([
  '.ts', '.mjs', '.cjs', '.js', '.json', '.html', '.scss', '.css', '.md', '.txt',
  '.svg', '.toml', '.webmanifest', '.xml', '.yml', '.yaml', '',
]);

const walk = (dir) =>
  readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    return statSync(path).isDirectory() ? walk(path) : TEXT.has(extname(path).toLowerCase()) ? [path] : [];
  });

const rootConfig = readdirSync(PROJECT)
  .filter((f) => /^(angular|package|tsconfig.*|proxy\.conf)\.json$|^vitest\.config\.ts$|^index\.html$/.test(f))
  .map((f) => join(PROJECT, f));

const files = [
  ...['src', 'scripts', 'public'].map((d) => join(PROJECT, d)).filter(existsSync).flatMap(walk),
  ...rootConfig,
  join(REPO_ROOT, 'netlify.toml'),
].filter(existsSync);

const findings = [];
for (const file of files) {
  readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
    if (FORBIDDEN.test(line)) {
      findings.push({ file: relative(REPO_ROOT, file).replace(/\\/g, '/'), line: i + 1, text: line.trim().slice(0, 100) });
    }
  });
}

if (findings.length === 0) {
  console.log(`no-lgu: clean (${files.length} files)`);
  process.exit(0);
}

console.error(`no-lgu: ${findings.length} line(s) name a specific LGU; use the sample LGU (lgu-settings.testing.ts) or none\n`);
for (const f of findings) console.error(`  ${f.file}:${f.line}\n      ${f.text}`);
console.error('');
process.exit(1);
