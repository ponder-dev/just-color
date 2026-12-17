/* PonderDev kit 1.3.0, built from kit/src. Do not edit: run bin/kit-sync. */
'use strict';
/*
 * kit, main side: a Linux AppImage puts itself in the applications menu, once
 * asked (decided 2026-11-21).
 *
 * An AppImage run straight from Downloads has no menu entry, so GNOME's dock
 * shows a grey gear for it and the person has to find the file again next
 * time. On its first run the tool asks once: "Add Just Zip to your
 * applications menu?" Yes writes a menu entry and the icon into the person's
 * own folders (~/.local/share, nothing system wide, no password); Not now is
 * remembered and never asked again. Once there is an entry, a run from a new
 * place (the file was moved) quietly points the entry at the new place.
 *
 *   const { offerMenuEntry } = require('./kit/desktop.cjs');
 *   app.whenReady().then(() => { ...make the window...; offerMenuEntry({ app, dialog, win, words }); });
 *
 * Only on Linux, only when run as an AppImage (APPIMAGE is set), never under
 * a test (JUST_TEST_NO_WINDOW) and never when the person said Not now. A
 * folder that cannot be written is left alone: the tool runs as before.
 */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

// The menu entry's file name and the icon's name: the app id, lower case,
// no spaces ("Just Zip" -> "justzip").
const idOf = (app) => String(app.getName()).toLowerCase().replace(/[^a-z0-9]+/g, '');

function places(app, env = process.env, home = os.homedir()) {
  const data = env.XDG_DATA_HOME && path.isAbsolute(env.XDG_DATA_HOME) ? env.XDG_DATA_HOME : path.join(home, '.local', 'share');
  const id = idOf(app);
  return {
    id,
    entry: path.join(data, 'applications', `ponderdev-${id}.desktop`),
    icon: path.join(data, 'icons', 'hicolor', '256x256', 'apps', `ponderdev-${id}.png`),
    answer: path.join(app.getPath('userData'), 'kit-menu-entry.json'),
  };
}

// Quoted for a desktop entry's Exec line (the spec's rules: double quotes,
// with backslash before ", `, $ and \).
const quoteExec = (p) => `"${String(p).replace(/(["`$\\])/g, '\\$1')}"`;

function entryText({ name, exec, icon, comment }) {
  return [
    '[Desktop Entry]',
    'Type=Application',
    `Name=${name}`,
    comment ? `Comment=${comment.replace(/\n/g, ' ')}` : null,
    `Exec=${quoteExec(exec)} %U`,
    `Icon=${icon}`,
    // the window's app id is the product name (window.cjs), so the dock ties the window to this entry
    `StartupWMClass=${name}`,
    'Terminal=false',
    'Categories=Utility;',
    'X-PonderDev-Kit=menu-entry',
    '',
  ].filter((l) => l !== null).join('\n');
}

// The AppImage carries its icon at the mount point's root (.DirIcon) and in usr/share/icons.
function iconSource(env = process.env, id = '') {
  const dir = env.APPDIR;
  if (!dir) return null;
  const tries = [
    path.join(dir, 'usr', 'share', 'icons', 'hicolor', '256x256', 'apps', `${id}.png`),
    path.join(dir, `${id}.png`),
    path.join(dir, '.DirIcon'),
  ];
  return tries.find((p) => { try { return fs.statSync(p).isFile(); } catch { return false; } }) || null;
}

function readAnswer(file) {
  try { const a = JSON.parse(fs.readFileSync(file, 'utf8')); return a && typeof a === 'object' ? a : {}; } catch { return {}; }
}

function write(p, { app, env = process.env }) {
  const exec = env.APPIMAGE;
  fs.mkdirSync(path.dirname(p.entry), { recursive: true });
  const src = iconSource(env, p.id);
  let icon = p.id;
  if (src) {
    fs.mkdirSync(path.dirname(p.icon), { recursive: true });
    fs.copyFileSync(src, p.icon);
    icon = p.icon;
  }
  fs.writeFileSync(p.entry, entryText({ name: app.getName(), exec, icon }), { mode: 0o644 });
}

// What the entry says it runs, or null.
function entryExec(file) {
  try {
    const m = /^Exec="((?:\\.|[^"\\])*)"/m.exec(fs.readFileSync(file, 'utf8'));
    return m ? m[1].replace(/\\(.)/g, '$1') : null;
  } catch { return null; }
}

/**
 * Returns what it did: 'not-appimage', 'test', 'declined', 'moved' (the entry
 * now points at the new place), 'current', 'added', 'not-now', or 'failed'.
 */
async function offerMenuEntry({ app, dialog, win, words, env = process.env, platform = process.platform, home } = {}) {
  if (platform !== 'linux' || !env.APPIMAGE) return 'not-appimage';
  if (env.JUST_TEST_NO_WINDOW) return 'test';
  const p = places(app, env, home);
  const t = (s, v) => (words ? words.t(s, v) : String(s).replace(/\{(\w+)\}/g, (m, k) => (v && k in v ? v[k] : m)));
  try {
    if (fs.existsSync(p.entry)) {
      if (entryExec(p.entry) === env.APPIMAGE) return 'current';
      write(p, { app, env });
      return 'moved';
    }
    const answer = readAnswer(p.answer);
    if (answer.menuEntry === 'not-now') return 'declined';
    const { response } = await dialog.showMessageBox(win, {
      type: 'question',
      buttons: [t('Add it'), t('Not now')],
      defaultId: 0,
      cancelId: 1,
      message: t('Add {name} to your applications menu?', { name: app.getName() }),
      detail: t('Then you can open it from the menu and the dock like any other app. It is only added for you, and you will not be asked again.'),
    });
    if (response !== 0) {
      fs.mkdirSync(path.dirname(p.answer), { recursive: true });
      fs.writeFileSync(p.answer, JSON.stringify(Object.assign(answer, { menuEntry: 'not-now' })) + '\n');
      return 'not-now';
    }
    write(p, { app, env });
    return 'added';
  } catch (e) {
    return 'failed';
  }
}

module.exports = { offerMenuEntry, entryText, quoteExec, places, entryExec, iconSource };
