/* PonderDev kit 1.4.0, built from kit/src. Do not edit: run bin/kit-sync. */
'use strict';
const KitScope = {};
/* kit: words, the one way a Just tool says anything in the window
 * (languages in the kit).
 *
 * The English sentence is its own key: the code reads as it always did, and a
 * sentence nobody has translated yet simply shows in English.
 *
 *   const w = KitWords.words(strings, 'de');
 *   w.t('Choose a file')                               // "Datei auswählen"
 *   w.t('Unpacked into {folder}', { folder })           // {name} slots are filled in
 *   w.tn(count, '{n} file', '{n} files')               // the right plural for the language
 *   w.num(59400)                                       // "59.400"
 *
 * strings is { de: { 'Choose a file': 'Datei auswählen', '{n} file|{n} files':
 * { one: '{n} Datei', other: '{n} Dateien' }, ... }, ... }, built from each
 * tool's strings/<code>.json and the kit's own by bin/strings.
 *
 * This file runs in the window (inside kit.js) and on the main side (inside
 * src/kit/lang.cjs), so a dialog's title and a button say the same thing.
 */
(function (root) {
  // The languages a tool can be in, each named in its own language, in the
  // order the menu lists them (decided 2026-11-24: English plus the five
  // named on 11-21). Portuguese is Brazil's, the larger audience.
  const LANGUAGES = [
    ['en', 'English'],
    ['es', 'Español'],
    ['pt', 'Português'],
    ['fr', 'Français'],
    ['de', 'Deutsch'],
    ['ja', '日本語'],
  ];
  const CODES = LANGUAGES.map(([code]) => code);

  // The first language the system asks for that we have, else English.
  // 'pt-BR' and 'pt-PT' both take 'pt'; 'en-GB' takes 'en'.
  function pick(wanted) {
    const list = Array.isArray(wanted) ? wanted : [wanted];
    for (const w of list) {
      const code = String(w || '').toLowerCase().split(/[-_]/)[0];
      if (CODES.includes(code)) return code;
    }
    return 'en';
  }

  const fill = (text, vars) => String(text).replace(/\{(\w+)\}/g, (m, k) => (vars && Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : m));

  function words(strings, lang) {
    const code = CODES.includes(lang) ? lang : 'en';
    const table = (strings && strings[code]) || {};
    let rules = null;
    try { rules = new Intl.PluralRules(code); } catch (e) { rules = null; }
    const num = (n, opts) => {
      try { return new Intl.NumberFormat(code, opts).format(n); } catch (e) { return String(n); }
    };
    return {
      lang: code,
      t(source, vars) {   // strings: passes on
        const said = table[source];
        return fill(typeof said === 'string' && said ? said : source, vars);
      },
      // one and other are the English forms; the key is both, joined by '|'
      tn(n, one, other, vars = {}) {
        const v = Object.assign({ n: num(n) }, vars);
        const said = table[`${one}|${other}`];
        if (said && typeof said === 'object') {
          const form = said[rules ? rules.select(n) : 'other'] || said.other;
          if (form) return fill(form, v);
        }
        return fill(n === 1 ? one : other, v);
      },
      num,
    };
  }

  const api = { LANGUAGES, CODES, pick, words, fill };
  root.KitWords = api;
})(KitScope);
const { KitWords } = KitScope;
/* kit, main side: the window's language on the main side too, so a
 * picker's title, a dialog and a message the main side sends say the same
 * language as the window.
 *
 *   const { language } = require('./kit/lang.cjs');
 *   const words = language({
 *     ipcMain, shell,
 *     strings: require('./renderer/strings.js'),
 *     issues: 'https://github.com/ponder-dev/just-zip/issues',
 *     tool: 'Just Zip',
 *   });
 *   dialog.showOpenDialog(win, { title: words.t('Choose files') });
 *
 * The window tells it the language as it starts (Kit.languages({ tell })),
 * through 'kit:language'; until then, and for anything it is not told, it is
 * English. 'kit:translation-mistake' opens the tool's issue page with a new
 * issue titled for that language. The preload exposes the two:
 *
 *   language: (code) => ipcRenderer.invoke('kit:language', code),
 *   translationMistake: (code) => ipcRenderer.invoke('kit:translation-mistake', code),
 *   reloadWindow: () => ipcRenderer.invoke('kit:reload'),
 *
 * 'kit:reload' reloads the window that asked. A page cannot reload itself in
 * a tool that refuses every navigation (will-navigate cancelled, as the
 * tools do), so picking a language in the footer would do nothing; a reload
 * started here by main is not a navigation the page made, and is not blocked.
 *
 * The command line stays English (decided 2026-11-24): its output is read by
 * scripts and assistants, and --json carries codes, not sentences.
 */

function issueUrl(issues, tool, code, name) {
  const title = `Translation (${name}): `;
  const body = [
    `Tool: ${tool}`,
    `Language: ${name} (${code})`,
    '',
    'What it says:',
    '',
    'What it should say:',
    '',
    'Where in the window:',
  ].join('\n');
  return `${issues.replace(/\/+$/, '')}/new?labels=translation&title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`;
}

function language({ ipcMain, shell, strings = {}, issues, tool = '', later = setTimeout } = {}) {
  let current = KitWords.words(strings, 'en');
  const names = Object.fromEntries(KitWords.LANGUAGES);
  const RELOAD_AFTER_MS = 250;
  if (ipcMain) {
    ipcMain.handle('kit:language', (_event, code) => {
      if (typeof code === 'string' && KitWords.CODES.includes(code)) current = KitWords.words(strings, code);
      return current.lang;
    });
    // What the page kept for after the switch (its keep hook, in localStorage)
    // goes to the browser's storage on a channel of its own, not this one, so a
    // reload done at once could load the new page before that write lands, and
    // the work would come back empty (seen about one switch in three on a busy
    // machine, 2026-11-27). So the storage is flushed and the reload waits a
    // moment; the answer is given at once, so the page never reloads itself.
    ipcMain.handle('kit:reload', (event) => {
      const contents = event && event.sender;
      if (!contents || typeof contents.reload !== 'function' || (contents.isDestroyed && contents.isDestroyed())) return false;
      try { if (contents.session && contents.session.flushStorageData) contents.session.flushStorageData(); } catch (e) { /* the wait still covers it */ }
      later(() => { if (!(contents.isDestroyed && contents.isDestroyed())) contents.reload(); }, RELOAD_AFTER_MS);
      return true;
    });
    ipcMain.handle('kit:translation-mistake', async (_event, code) => {
      // Only ever the tool's own issue page on GitHub, whatever the window sends.
      if (!issues || !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/?$/.test(issues)) return false;
      const lang = KitWords.CODES.includes(code) ? code : current.lang;
      if (shell) await shell.openExternal(issueUrl(issues, tool, lang, names[lang]));
      return true;
    });
  }
  return {
    get lang() { return current.lang; },
    t: (source, vars) => current.t(source, vars),   // strings: passes on
    tn: (n, one, other, vars) => current.tn(n, one, other, vars),
    num: (n, opts) => current.num(n, opts),
  };
}

module.exports = { language, issueUrl, words: KitWords.words, pick: KitWords.pick, LANGUAGES: KitWords.LANGUAGES };
