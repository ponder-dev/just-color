/* PonderDev kit 1.9.0, built from kit/src. Do not edit: run bin/kit-sync. */
// Generates src/renderer/licenses.html from the files the app actually ships.
//
//   node scripts/kit/make-licenses.mjs
//
// Built from THIRD-PARTY-NOTICES.md and licenses/*.txt rather than from a copy
// of them, so the credits screen inside the app is always the text on disk. A
// credits screen that has drifted from what is bundled is worse than none, so
// this is never edited by hand and the dist scripts run it first. How it looks
// is src/renderer/licenses.css, a file of the tool's own.
//
// Anything dropped into licenses/ appears without this file being touched.
//
// kit.json, "licences": { "doc": true } makes it one of the kit's document pages
// (body.k-doc in kit.css).

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
// The kit it is built with, said on the page (decided 2026-11-20).
const kitVersion = JSON.parse(await fs.readFile(path.join(root, 'kit.lock'), 'utf8')).kit;
const { licences: { doc } = {} } = JSON.parse(await fs.readFile(path.join(root, 'kit.json'), 'utf8').catch(() => '{}'));
const esc = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

// Only so the headings read like licences rather than like filenames. A file
// with no entry here falls back to its own name, so adding one is optional.
const TITLES = {
  'gpl-3.0': 'GNU General Public License v3.0',
  'gpl-2.0': 'GNU General Public License v2.0',
  'lgpl-2.1': 'GNU Lesser General Public License v2.1',
  'ffmpeg-license': 'FFmpeg: LICENSE.md',
  'electron-mit': 'Electron: MIT',
  'mpl-2.0': 'resvg and resvg-js: Mozilla Public License 2.0',
  'playwright-apache-2.0': 'playwright-core: Apache-2.0',
  'rnnoise-bsd-3-clause': 'RNNoise (room noise model): BSD 3-Clause',
  'deepfilternet-mit': 'DeepFilterNet (room noise engine): MIT',
  'deepfilternet-apache-2.0': 'DeepFilterNet (room noise engine): Apache License 2.0',
};

const notices = await fs.readFile(path.join(root, 'THIRD-PARTY-NOTICES.md'), 'utf8');
const dir = path.join(root, 'licenses');
const files = (await fs.readdir(dir)).filter((f) => f.endsWith('.txt')).sort();

const sections = [];
for (const file of files) {
  const text = await fs.readFile(path.join(dir, file), 'utf8');
  const name = file.replace(/\.txt$/, '');
  sections.push(
    `<details><summary>${esc(TITLES[name] || name)}</summary><pre>${esc(text)}</pre></details>`,
  );
}

const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'self';">
<title>Licences and credits</title>
<link rel="stylesheet" href="kit/kit.css">
<link rel="stylesheet" href="licenses.css">
</head>
<body${doc ? ' class="k-doc"' : ''}>
<h1>Licences and credits</h1>
<p>Built with the PonderDev kit ${kitVersion}, the parts every Just tool shares.</p>
<pre class="notices">${esc(notices)}</pre>
<h2>Full licence texts</h2>
${sections.join('\n')}
</body></html>
`;

const out = path.join(root, 'src', 'renderer', 'licenses.html');
await fs.mkdir(path.dirname(out), { recursive: true });
await fs.writeFile(out, html);
console.log(`src/renderer/licenses.html written, ${files.length} licence texts`);
