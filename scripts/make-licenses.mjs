// Generates src/renderer/licenses.html and licenses.css from the files the app
// actually ships.
//
//   node scripts/make-licenses.mjs
//
// The stylesheet is a separate file rather than a <style> block on purpose.
// The credits window is a real window with a real policy, and a <style> block
// needs style-src 'unsafe-inline', which is the exact permission the policy in
// the main window exists to refuse. A rule that holds in one window and not the
// one next to it is not a rule. The sibling tools in this family still carry
// the inline version; see TODO.md.
//
// Built from THIRD-PARTY-NOTICES.md and licenses/*.txt rather than from a copy
// of them, so the credits screen inside the app is always the text on disk. A
// credits screen that has drifted from what is bundled is worse than none, so
// this is never edited by hand and the dist scripts run it first.
//
// Anything dropped into licenses/ appears without this file being touched.

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const esc = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

// Only so the headings read like licences rather than like filenames. A file
// with no entry here falls back to its own name, so adding one is optional.
const TITLES = {
  'gpl-3.0': 'GNU General Public License v3.0',
  'gpl-2.0': 'GNU General Public License v2.0',
  'lgpl-2.1': 'GNU Lesser General Public License v2.1',
  'ffmpeg-license': 'FFmpeg: LICENSE.md',
  'electron-mit': 'Electron: MIT',
};

// The kit it is built with, said on the page (decided 2026-11-20).
const kitVersion = JSON.parse(await fs.readFile(path.join(root, 'kit.lock'), 'utf8')).kit;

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

// The colours, faces and radii come from the kit's tokens (kit/kit.css, linked
// first), so this page holds no value of its own. The kit's base makes a page
// an app window (a flex column, nothing selectable); this one is a document
// to read and copy from, so it puts those back.
const css = `body { display:block; height:auto; padding:28px 34px; user-select:text; cursor:auto;
       font:13px/1.6 var(--font); }
h1 { font-size:18px; margin:0 0 4px; }
h2 { font-size:14px; margin:26px 0 6px; }
pre.notices { white-space:pre-wrap; font-size:inherit; line-height:inherit; font-family:var(--font); color:color-mix(in srgb, var(--text) 50%, var(--muted)); }
details { border:1px solid var(--line); border-radius:var(--radius-sm); margin:8px 0; background:var(--panel); }
summary { padding:9px 14px; cursor:pointer; font-weight:600; }
details pre { margin:0; padding:0 14px 14px; max-height:340px; overflow:auto;
              white-space:pre-wrap; font:11px/1.5 var(--font-mono); color:var(--muted); }
`;

const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'self';">
<title>Licences and credits</title>
<link rel="stylesheet" href="kit/kit.css">
<link rel="stylesheet" href="licenses.css">
</head>
<body>
<h1>Licences and credits</h1>
<p>Built with the PonderDev kit ${kitVersion}, the parts every Just tool shares.</p>
<pre class="notices">${esc(notices)}</pre>
<h2>Full licence texts</h2>
${sections.join('\n')}
</body></html>
`;

const dest = path.join(root, 'src', 'renderer');
await fs.mkdir(dest, { recursive: true });
await fs.writeFile(path.join(dest, 'licenses.css'), css);
await fs.writeFile(path.join(dest, 'licenses.html'), html);
console.log(`src/renderer/licenses.html and licenses.css written, ${files.length} licence texts`);
