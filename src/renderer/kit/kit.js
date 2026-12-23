/* PonderDev kit 1.5.2, built from kit/src. Do not edit: run bin/kit-sync. */
'use strict';
/* --- icons.js --- */
/* kit icons: one set, drawn once, used by name in every Just tool (decided
 * 2026-11-18). 24px grid, outline, stroke var(--icon-stroke), round caps and
 * joins, currentColor, so an icon takes the colour of the text around it.
 *
 *   <i data-icon="play"></i>            filled in by Kit.icons() on load
 *   Kit.icon('folder', { size: 32 })    an <svg> element, for script
 *
 * A tool never draws its own copy of one of these; the kit check refuses an
 * inline <svg> in a tool's renderer. A tool's app icon (build/icon.svg) is its
 * own and is not here. To add an icon, add it here, in this style, and run
 * bin/kit-sync on the tools that use it. */
(function (Kit) {
  const P = {
    // things
    file: '<path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5"/>',
    folder: '<path d="M3 7.5V18a1.5 1.5 0 0 0 1.5 1.5h15A1.5 1.5 0 0 0 21 18V9a1.5 1.5 0 0 0-1.5-1.5H12L10 5H4.5A1.5 1.5 0 0 0 3 6.5z"/>',
    'folder-open': '<path d="M3 18V6.5A1.5 1.5 0 0 1 4.5 5H10l2 2.5h6.5A1.5 1.5 0 0 1 20 9v1.5"/><path d="M3 18l2.6-6.4A1.5 1.5 0 0 1 7 10.5h13.2a1 1 0 0 1 .9 1.4L18.5 18.6a1.5 1.5 0 0 1-1.4.9H4.5A1.5 1.5 0 0 1 3 18z"/>',
    video: '<rect x="3" y="5.5" width="18" height="13" rx="2"/><path d="M10 9.5l5 2.5-5 2.5z"/>',
    clapper: '<rect x="3" y="7" width="18" height="12.5" rx="2"/><path d="M3 10.5h18"/><path d="M8 7l-2 3.5M13 7l-2 3.5M18 7l-2 3.5"/>',
    film: '<rect x="3" y="4.5" width="18" height="15" rx="2"/><path d="M3 9h18M3 15h18M7.5 4.5V9M12 4.5V9M16.5 4.5V9M7.5 15v4.5M12 15v4.5M16.5 15v4.5"/>',
    photo: '<rect x="3" y="4.5" width="18" height="15" rx="2"/><circle cx="8.5" cy="9.5" r="1.8"/><path d="M3 17l5-5 4 4 3-3 6 6"/>',
    photos: '<rect x="6" y="3" width="15" height="13" rx="2"/><path d="M3 7v11a2 2 0 0 0 2 2h12"/><circle cx="10.5" cy="7.5" r="1.5"/><path d="M6 13.5l4-3.5 3 2.5 2.5-2 5.5 4.5"/>',
    audio: '<path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 10.5v3"/>',
    captions: '<rect x="3" y="5.5" width="18" height="13" rx="2"/><path d="M10.5 10.3a2.2 2.2 0 1 0 0 3.4M17 10.3a2.2 2.2 0 1 0 0 3.4"/>',
    colour: '<path d="M12 3.5s6 6.4 6 10.5a6 6 0 0 1-12 0c0-4.1 6-10.5 6-10.5z"/><path d="M9 14.5a3 3 0 0 0 3 3"/>',
    layers: '<path d="M12 4l9 4.5-9 4.5-9-4.5z"/><path d="M3 13l9 4.5 9-4.5"/>',
    archive: '<rect x="3" y="4" width="18" height="5" rx="1.5"/><path d="M5 9v9.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V9"/><path d="M10 13h4"/>',
    // playing and editing
    play: '<path d="M8 5.5v13l10-6.5z"/>',
    pause: '<path d="M8.5 5.5v13M15.5 5.5v13"/>',
    undo: '<path d="M9 13.5L4.5 9 9 4.5"/><path d="M4.5 9h10a5 5 0 0 1 0 10H11"/>',
    redo: '<path d="M15 13.5L19.5 9 15 4.5"/><path d="M19.5 9h-10a5 5 0 0 0 0 10H13"/>',
    split: '<path d="M12 3v18"/><path d="M8 7.5L4.5 12 8 16.5M16 7.5l3.5 4.5-3.5 4.5"/>',
    trash: '<path d="M4 7h16M10 3.5h4M6 7l1 13h10l1-13"/><path d="M10 11v5.5M14 11v5.5"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    change: '<path d="M4 9h13l-3.5-3.5"/><path d="M20 15H7l3.5 3.5"/>',
    drag: '<circle cx="9" cy="6" r=".9"/><circle cx="15" cy="6" r=".9"/><circle cx="9" cy="12" r=".9"/><circle cx="15" cy="12" r=".9"/><circle cx="9" cy="18" r=".9"/><circle cx="15" cy="18" r=".9"/>',
    // results
    export: '<path d="M12 15V3.5M7.5 8L12 3.5 16.5 8"/><path d="M5 12v7.5A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5V12"/>',
    reveal: '<path d="M3 18V6.5A1.5 1.5 0 0 1 4.5 5H10l2 2.5h7.5A1.5 1.5 0 0 1 21 9v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18z"/><path d="M10 13.5h6M13.5 11l2.5 2.5-2.5 2.5"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    warning: '<path d="M12 4l9 15.5H3z"/><path d="M12 10v4.5M12 17.2v.1"/>',
    info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5M12 7.8v.1"/>',
    help: '<circle cx="12" cy="12" r="8.5"/><path d="M9.6 9.5a2.5 2.5 0 1 1 3.4 2.3c-.7.3-1 .8-1 1.5v.4M12 16.8v.1"/>',
    // more, from the inventory (kit/INVENTORY.md)
    stop: '<rect x="6.5" y="6.5" width="11" height="11" rx="1.5"/>',
    compare: '<rect x="3.5" y="5" width="17" height="14" rx="2"/><path d="M12 3v18"/><path d="M7 10l-1.5 2L7 14M17 10l1.5 2-1.5 2"/>',
    reset: '<path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3"/><path d="M4.5 4.5v4h4"/>',
    auto: '<path d="M5 19L15 9"/><path d="M14 4.5l.8 1.7 1.7.8-1.7.8-.8 1.7-.8-1.7-1.7-.8 1.7-.8z"/><path d="M19 10l.5 1 1 .5-1 .5-.5 1-.5-1-1-.5 1-.5z"/>',
    forward: '<rect x="8" y="3.5" width="12.5" height="12.5" rx="2"/><path d="M5.5 8v10A2.5 2.5 0 0 0 8 20.5h10"/>',
    back: '<rect x="3.5" y="8" width="12.5" height="12.5" rx="2"/><path d="M8 5.5V5A1.5 1.5 0 0 1 9.5 3.5h9.5A1.5 1.5 0 0 1 20.5 5v9.5a1.5 1.5 0 0 1-1.5 1.5h-.5"/>',
    shape: '<circle cx="8.5" cy="8.5" r="4.5"/><rect x="11" y="11" width="9.5" height="9.5" rx="1.5"/>',
    text: '<path d="M5 6.5V5h14v1.5M12 5v14M9 19h6"/>',
    eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
    music: '<path d="M9 18V5.5l11-2V16"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>',
    mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7"/>',
    speaker: '<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>',
    position: '<rect x="3.5" y="3.5" width="17" height="17" rx="2"/><path d="M9.2 3.5v17M14.8 3.5v17M3.5 9.2h17M3.5 14.8h17"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    language: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.5 2.6 3.6 5.4 3.6 8.5s-1.1 5.9-3.6 8.5c-2.5-2.6-3.6-5.4-3.6-8.5S9.5 6.1 12 3.5z"/>',
    download: '<path d="M12 3.5V15M7.5 10.5L12 15l4.5-4.5"/><path d="M5 18.5h14"/>',
    update: '<path d="M19.5 12a7.5 7.5 0 0 1-13.4 4.6M4.5 12a7.5 7.5 0 0 1 13.4-4.6"/><path d="M18 3.5v4h-4M6 20.5v-4h4"/>',
    rollback: '<path d="M9 7.5L4.5 12 9 16.5"/><path d="M4.5 12H15a4.5 4.5 0 0 0 0-9h-1"/>',
    run: '<circle cx="12" cy="12" r="8.5"/><path d="M10 8.5v7l5.5-3.5z"/>',
    chain: '<rect x="3" y="9" width="6" height="6" rx="1.5"/><rect x="15" y="9" width="6" height="6" rx="1.5"/><path d="M9 12h6M13 10l2 2-2 2"/>',
    link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
    connected: '<path d="M4.5 9.5a11 11 0 0 1 15 0M7.5 12.8a6.5 6.5 0 0 1 9 0"/><circle cx="12" cy="16.5" r="1.2"/>',
    disconnected: '<path d="M4.5 9.5a11 11 0 0 1 4-2.3M14.5 7a11 11 0 0 1 5 2.5M7.5 12.8a6.5 6.5 0 0 1 2.2-1.3"/><circle cx="12" cy="16.5" r="1.2"/><path d="M4 4l16 16"/>',
    server: '<rect x="4" y="4" width="16" height="7" rx="1.5"/><rect x="4" y="13" width="16" height="7" rx="1.5"/><path d="M7.5 7.5h.1M7.5 16.5h.1"/>',
    search: '<circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5 5"/>',
    tree: '<path d="M5 4v14.5A1.5 1.5 0 0 0 6.5 20H9M5 9.5h4"/><rect x="9" y="6.5" width="11" height="6" rx="1.5"/><rect x="9" y="16.5" width="11" height="6" rx="1.5"/>',
    pen: '<path d="M4 20l1-4.5L15.5 5a2.1 2.1 0 0 1 3 3L8 18.5z"/><path d="M13.5 7l3 3"/>',
    note: '<path d="M5 4.5h14v10l-5 5H5z"/><path d="M14 19.5v-5h5M8.5 9h7M8.5 12.5h4"/>',
    bolt: '<path d="M13 3L5.5 13.5H12L11 21l7.5-10.5H12z"/>',
    belt: '<rect x="4" y="14" width="16" height="5" rx="1.5"/><rect x="5.5" y="9.5" width="13" height="4.5" rx="1.5"/><rect x="7" y="5" width="10" height="4.5" rx="1.5"/>',
    tabs: '<path d="M3.5 19.5V7A1.5 1.5 0 0 1 5 5.5h4.5L11 8h8a1.5 1.5 0 0 1 1.5 1.5v10z"/><path d="M11 8h9.5"/>',
    minus: '<path d="M5 12h14"/>',
    // the window
    'chevron-down': '<path d="M6 9.5l6 6 6-6"/>',
    'chevron-right': '<path d="M9.5 6l6 6-6 6"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8"/>',
    zoom: '<circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5 5"/>',
    waiting: '<circle cx="12" cy="12" r="7"/>',
    working: '<path d="M12 5a7 7 0 1 1-7 7"/>',
  };
  const NS = 'http://www.w3.org/2000/svg';

  Kit.ICONS = Object.keys(P);

  Kit.icon = function icon(name, { size, cls } = {}) {
    if (!P[name]) throw new Error(`kit: no icon "${name}"`);
    const s = document.createElementNS(NS, 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('aria-hidden', 'true');
    s.setAttribute('class', 'k-icon' + (cls ? ' ' + cls : ''));
    s.dataset.icon = name;
    if (size) { s.setAttribute('width', size); s.setAttribute('height', size); }
    s.innerHTML = P[name];   // this file's own constants, never outside text
    return s;
  };

  // <i data-icon="name"></i> becomes the icon, keeping any classes on the <i>
  Kit.icons = function icons(root = document) {
    for (const i of root.querySelectorAll('i[data-icon]')) {
      const s = Kit.icon(i.dataset.icon, { cls: i.className });
      if (i.getAttribute('aria-label')) { s.setAttribute('aria-hidden', 'false'); s.setAttribute('role', 'img'); s.setAttribute('aria-label', i.getAttribute('aria-label')); }
      i.replaceWith(s);
    }
  };
})(window.Kit = window.Kit || {});

/* --- words.js --- */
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
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.KitWords = api;
})(typeof window !== 'undefined' ? window : globalThis);

/* --- parts/lang.js --- */
/* kit part: the window's language.
 *
 * Every word the window shows goes through Kit.t, so it can be in the
 * person's language:
 *
 *   const { t, tn } = Kit;
 *   button.textContent = t('Choose files');
 *   note.textContent = tn(count, '{n} file left out', '{n} files left out');
 *   <h2 data-t>Make an archive</h2>          static words in the page: data-t
 *   <button data-t-title="Start again">       an attribute: data-t-title,
 *                                             data-t-aria-label, data-t-placeholder
 *
 * The strings come from src/renderer/strings.js (window.KitStrings), which
 * bin/strings writes from the tool's strings/<code>.json and the kit's own;
 * the page loads it before kit.js.
 *
 * The language is the system's when we have it, else English, until the
 * person picks another from the footer (Kit.footer draws the button). The
 * choice is kept in the kit's own store, so it holds across versions.
 * Picking one reloads the window in it, so nothing is left half translated;
 * it is not offered while a run is going. A tool that refuses navigation
 * hands over reload (the bridge's reloadWindow: main reloads the window, which
 * a page cannot do for itself), and keep, which is told just before the
 * reload so the tool can put back what was on screen, a finished result
 * above all.
 *
 * The tool hands over what only it knows, once, before anything else:
 *
 *   Kit.languages({
 *     tell: api.language,                // main side: its dialogs follow (kit/lang.cjs)
 *     mistake: api.translationMistake,   // opens the tool's issue page for a wrong translation
 *     busy: () => busy,                  // no switching mid-run
 *     reload: api.reloadWindow,          // main reloads the window (a page cannot, where navigation is refused)
 *     keep: () => saveWhatIsShown(),     // told just before the reload
 *   });
 */
(function (Kit) {
  const W = window.KitWords;
  const strings = window.KitStrings || {};
  const KEY = 'kit.settings';
  const readChoice = () => {
    try { const saved = JSON.parse(window.localStorage.getItem(KEY) || '{}'); return typeof saved.language === 'string' ? saved.language : 'auto'; } catch (e) { return 'auto'; }
  };
  const writeChoice = (code) => {
    try {
      let saved = {};
      try { saved = JSON.parse(window.localStorage.getItem(KEY) || '{}') || {}; } catch (e) { saved = {}; }
      if (typeof saved !== 'object' || Array.isArray(saved)) saved = {};
      saved.language = code;
      window.localStorage.setItem(KEY, JSON.stringify(saved));
      return true;
    } catch (e) { return false; }
  };

  // A language this computer has no font for. Only Linux can lack one (Mac and
  // Windows carry Japanese fonts), and only Japanese needs its own: its
  // characters are drawn and compared with a character no font has, which comes
  // out as the same empty box when the font is missing.
  const noFont = (code) => {
    if (code !== 'ja' || !/Linux/i.test(navigator.userAgent) || /Android/i.test(navigator.userAgent)) return false;
    try {
      const c = document.createElement('canvas'); c.width = 40; c.height = 40;
      const g = c.getContext('2d', { willReadFrequently: true });
      const shot = (ch) => { g.clearRect(0, 0, 40, 40); g.font = '28px sans-serif'; g.fillStyle = '#000'; g.fillText(ch, 4, 30); return g.getImageData(0, 0, 40, 40).data.join(','); };
      const box = shot('\u0378');
      return shot('\u65e5') === box && shot('\u8a9e') === box;
    } catch (e) { return false; }
  };
  Kit.noFont = noFont;

  const chosen = readChoice();
  let lang = chosen !== 'auto' && W.CODES.includes(chosen) ? chosen : W.pick(navigator.languages || [navigator.language]);
  // A window of empty boxes helps nobody: without the font, English instead.
  if (noFont(lang)) lang = 'en';
  const w = W.words(strings, lang);

  Kit.LANGUAGES = W.LANGUAGES;
  Kit.lang = w.lang;
  Kit.t = w.t;
  Kit.tn = w.tn;
  Kit.num = w.num;
  // A language is offered only when its strings are there (English always is).
  Kit.offered = () => W.LANGUAGES.filter(([code]) => code === 'en' || (strings[code] && Object.keys(strings[code]).length));
  // True when the window is in a language a machine translated (every one but English for now).
  Kit.machine = () => w.lang !== 'en';
  document.documentElement.lang = w.lang;

  // Static words in the page: an element with data-t has its own text as the
  // key; data-t-<attribute> holds the key for that attribute. Safe to run again
  // on what a tool adds later (the English is kept in data-t-source).
  Kit.translate = function translate(root = document) {
    for (const node of root.querySelectorAll('[data-t]')) {
      if (!node.dataset.tSource) node.dataset.tSource = node.textContent.replace(/\s+/g, ' ').trim();
      node.textContent = w.t(node.dataset.tSource);   // strings: passes on
    }
    for (const attr of ['title', 'aria-label', 'placeholder', 'alt']) {
      for (const node of root.querySelectorAll(`[data-t-${attr}]`)) node.setAttribute(attr, w.t(node.getAttribute(`data-t-${attr}`)));   // strings: passes on
    }
  };

  const hooks = { tell: null, mistake: null, busy: () => false, reload: null, keep: null };
  Kit.languages = function languages({ tell, mistake, busy, reload, keep } = {}) {
    if (tell) hooks.tell = tell;
    if (mistake) hooks.mistake = mistake;
    if (busy) hooks.busy = busy;
    if (reload) hooks.reload = reload;
    if (keep) hooks.keep = keep;
    if (hooks.tell) { try { Promise.resolve(hooks.tell(w.lang)).catch(() => {}); } catch (e) { /* the main side keeps English */ } }
    return { lang: w.lang };
  };

  // A tool's own busy may not be readable yet when the footer first asks (its
  // flag can be declared further down the file), so a throw reads as not busy.
  const isBusy = () => { try { return Boolean(hooks.busy()); } catch (e) { return false; } };

  // Used by the footer: switch, or report a wrong translation.
  Kit.chooseLanguage = function chooseLanguage(code) {
    if (!W.CODES.includes(code)) return false;
    if (noFont(code)) return false;
    // The language already shown: nothing to switch and nothing to keep, so
    // a window that follows the system's language keeps following it.
    if (code === w.lang) return true;
    if (isBusy()) return false;
    writeChoice(code);
    if (hooks.keep) { try { hooks.keep(); } catch (e) { /* the switch still goes ahead */ } }
    // Main reloads the window when the tool gives the bridge's call: a page's
    // own reload is a navigation, which a tool that refuses navigation cancels.
    if (hooks.reload) {
      let asked = null;
      try { asked = hooks.reload(); } catch (e) { asked = false; }   // the call never reached main: the page reloads itself
      // Only main's plain "no" means the page reloads itself. A rejected call is
      // what this page sees when main has reloaded it already and the page is
      // going away; reloading again then would load the window twice, and the
      // first load would already have used up what keep saved.
      Promise.resolve(asked).then((ok) => { if (ok === false) window.location.reload(); }, () => {});
    } else window.location.reload();
    return true;
  };
  Kit.reportMistake = function reportMistake() {
    if (hooks.mistake) { try { Promise.resolve(hooks.mistake(w.lang)).catch(() => {}); } catch (e) { /* nothing to open */ } }
  };
  Kit.languageBusy = isBusy;

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => Kit.translate());
  else Kit.translate();
})(window.Kit = window.Kit || {});

/* --- parts/start.js --- */
/* kit part: the start screen (option A) and the file row.
 *
 *   const start = Kit.start(document.getElementById('start'), {
 *     name: 'Just Fits', version: '1.3.0', line: 'Makes a file small enough to send.',
 *     icon: 'video', say: 'Drop a video or a picture here', choose: 'Choose a file',
 *     takes: 'MP4, MOV, MKV, WebM and more, or a JPEG, PNG, HEIC or WebP picture',
 *     onChoose, onDrop(files),
 *     also: { label: 'Choose a folder', onClick, change: 'Change folder' },  // optional
 *   });
 *   also.change: the same second way in on the file row once something is in,
 *   beside "Change file" (decided 2026-11-21: a folder can be swapped for
 *   another folder on Windows and Linux without Start again).
 *   start.landed({ name: 'beach-day.mp4', facts: '41.3 MB · 1920x1080 · 0:12' });
 *   start.reset();
 */
(function (Kit) {
  // Kit.t (parts/lang.js) when it is loaded; the English, with its {slots} filled, when not
  const t = (s, v) => (Kit.t ? Kit.t(s, v) : String(s).replace(/\{(\w+)\}/g, (m, k) => (v && k in v ? String(v[k]) : m)));
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };

  // also: { label, onClick } a second way to change, beside Change (a folder,
  // on Windows and Linux where one picker cannot take both); Change then reads
  // changeLabel ('Change file').
  Kit.fileRow = function fileRow(root, { icon = 'file', onChange, also, changeLabel } = {}) {
    root.classList.add('k-file');
    root.replaceChildren();
    const text = el('div', 'k-file-text');
    const name = el('p', 'k-file-name');
    const facts = el('p', 'k-file-facts');
    text.append(name, facts);
    const change = el('button', 'btn btn-ghost btn-tight', also ? (changeLabel || t('Change file')) : t('Change'));
    change.type = 'button';
    if (onChange) change.addEventListener('click', onChange);
    let pic = Kit.icon(icon);
    let changeAlso = null;
    if (also) {
      changeAlso = el('button', 'btn btn-ghost btn-tight', also.label);
      changeAlso.type = 'button';
      changeAlso.addEventListener('click', () => also.onClick && also.onClick());
      const both = el('div', 'k-file-changes');
      both.append(change, changeAlso);
      root.append(pic, text, both);
    } else root.append(pic, text, change);
    return {
      // icon: a file's own kind when it differs from the tool's (a picture in Just Fits)
      set({ name: n, facts: f = '', icon: i } = {}) {
        name.textContent = n; facts.textContent = f; root.classList.add('show');
        if (i) { const next = Kit.icon(i); pic.replaceWith(next); pic = next; }
      },
      change,
      changeAlso,
      clear() { root.classList.remove('show'); },
    };
  };

  // A pre-release build carries its coming version with a pre-release tag in
  // package.json ("1.3.0-pre"), and says so in words: "1.3.0 (pre-release)",
  // so a review picture never looks like the old build. A release build shows
  // the plain version (decided 2026-11-20).
  Kit.versionLabel = function versionLabel(v) {
    const m = /^(\d+\.\d+\.\d+)-./.exec(String(v || ''));
    return m ? t('{version} (pre-release)', { version: m[1] }) : String(v || '');
  };

  Kit.start = function start(root, o) {
    root.classList.add('k-start');
    root.replaceChildren();
    const head = el('header', 'k-start-head');
    // the version sits faintly beside the name (decided 2026-11-19)
    const title = el('h1', '', o.name);
    if (o.version) title.append(el('span', 'k-version', Kit.versionLabel(o.version)));
    head.append(title, el('p', 'sub', o.line));
    const zone = el('section', 'k-zone');
    const btn = el('button', 'btn btn-primary', o.choose || t('Choose a file'));
    btn.type = 'button';
    const err = el('p', 'k-error');
    // also: a second way in, as a quieter button beside the first (Zip's "Open an archive")
    const actions = el('div', 'k-zone-actions');
    actions.append(btn);
    let also = null;
    if (o.also) {
      also = el('button', 'btn btn-ghost', o.also.label);
      also.type = 'button';
      also.addEventListener('click', () => o.also.onClick && o.also.onClick());
      actions.append(also);
    }
    zone.append(Kit.icon(o.icon || 'file'), el('p', 'k-zone-say', o.say), actions, el('p', 'k-zone-takes', o.takes || ''), err);
    const fileEl = el('div');
    root.append(head, zone);
    // skill: { copy: async () => the tool's SKILL.md text, about: () => opens its how-it-works page }
    if (o.skill) {
      const line = el('p', 'k-skill');
      const copy = el('button', 'linky', t('Copy skill'));
      copy.type = 'button';
      const about = el('button', 'linky', t("What's this?"));
      about.type = 'button';
      const note = el('p', 'k-skill-about hint');
      note.hidden = true;
      note.textContent = t('A skill is a short file that teaches an assistant (Claude, ChatGPT, or one on your own computer) to run {name} for you.', { name: o.name });
      line.append(t('Use it with your assistant'), el('span', 'k-skill-sep', '·'), copy, el('span', 'k-skill-sep', '·'), about);
      copy.addEventListener('click', async () => {
        try {
          const text = await o.skill.copy();
          await navigator.clipboard.writeText(text);
          copy.textContent = t('Copied');
        } catch { copy.textContent = t('Could not copy'); }
        setTimeout(() => { copy.textContent = t('Copy skill'); }, 2200);
      });
      if (o.skill.about) {
        const how = el('button', 'linky', t('How it works'));
        how.type = 'button';
        how.addEventListener('click', () => o.skill.about());
        note.append(' ', how);
      }
      about.addEventListener('click', () => { note.hidden = !note.hidden; });
      root.append(line, note);
    }
    root.append(fileEl);
    const rowAlso = o.also && o.also.change ? { label: o.also.change, onClick: o.also.onClick } : null;
    const file = Kit.fileRow(fileEl, { icon: o.icon, onChange: o.onChoose, also: rowAlso, changeLabel: o.changeLabel });

    btn.addEventListener('click', () => o.onChoose && o.onChoose());
    for (const t of ['dragenter', 'dragover']) zone.addEventListener(t, (e) => { e.preventDefault(); zone.classList.add('over'); });
    for (const t of ['dragleave', 'dragend']) zone.addEventListener(t, () => zone.classList.remove('over'));
    zone.addEventListener('drop', (e) => { e.preventDefault(); zone.classList.remove('over'); if (o.onDrop) o.onDrop([...e.dataTransfer.files]); });

    return {
      landed(f) { err.textContent = ''; file.set(f); root.classList.add('landed'); },
      reset() { file.clear(); root.classList.remove('landed'); },
      // a file that could not be taken: said under the zone, in the tool's words
      error(message) { err.textContent = message || ''; },
      // light the zone while a file is held anywhere over the window (the tool's veil decides)
      over(on) { zone.classList.toggle('over', Boolean(on)); },
      buttons: { choose: btn, change: file.change, changeAlso: file.changeAlso, also },
    };
  };
})(window.Kit = window.Kit || {});

/* --- parts/settings.js --- */
/* kit part: the fields that need behaviour. A swatch's colour is set through
 * the style object (--swatch), never a style attribute, which the policy blocks.
 *
 *   Kit.segmented(el, ['JPEG', 'PNG'], { value: 'JPEG', onChange })
 *   Kit.range2(el, { min: 0, max: 100, from: 20, to: 80, step: 1, onChange([from, to]) })
 *   Kit.swatches(el, ['#ffffff', '#000000', '#ffd400'], { value, custom: true, onChange })
 */
(function (Kit) {
  // Kit.t (parts/lang.js) when it is loaded; the English, with its {slots} filled, when not
  const t = (s, v) => (Kit.t ? Kit.t(s, v) : String(s).replace(/\{(\w+)\}/g, (m, k) => (v && k in v ? String(v[k]) : m)));
  Kit.segmented = function segmented(root, choices, { value, onChange } = {}) {
    root.classList.add('k-seg');
    root.setAttribute('role', 'group');
    root.replaceChildren();
    const set = (v) => { for (const b of root.children) b.setAttribute('aria-pressed', String(b.dataset.value === v)); };
    for (const c of choices) {
      const [v, label] = Array.isArray(c) ? c : [c, c];
      const b = document.createElement('button');
      b.type = 'button'; b.dataset.value = v; b.textContent = label;
      b.addEventListener('click', () => { set(v); if (onChange) onChange(v); });
      root.append(b);
    }
    set(value === undefined ? (Array.isArray(choices[0]) ? choices[0][0] : choices[0]) : value);
    return { set, get: () => [...root.children].find((b) => b.getAttribute('aria-pressed') === 'true')?.dataset.value };
  };

  Kit.range2 = function range2(root, { min = 0, max = 100, step = 1, from = min, to = max, onChange } = {}) {
    root.classList.add('k-range2');
    root.replaceChildren();
    const track = document.createElement('div'); track.className = 'k-range2-track';
    const fill = document.createElement('div'); fill.className = 'k-range2-fill';
    track.append(fill);
    const mk = (v) => { const i = document.createElement('input'); i.type = 'range'; i.min = min; i.max = max; i.step = step; i.value = v; return i; };
    const a = mk(from), b = mk(to);
    const paint = () => {
      let x = Number(a.value), y = Number(b.value);
      if (x > y) [x, y] = [y, x];
      fill.style.setProperty('--from', ((x - min) / (max - min) * 100) + '%');
      fill.style.setProperty('--to', ((y - min) / (max - min) * 100) + '%');
      return [x, y];
    };
    for (const i of [a, b]) i.addEventListener('input', () => { const v = paint(); if (onChange) onChange(v); });
    root.append(track, a, b);
    paint();
    return { get: paint };
  };

  Kit.swatches = function swatches(root, colours, { value, custom = false, onChange } = {}) {
    root.classList.add('k-swatches');
    root.replaceChildren();
    const set = (v) => { for (const s of root.children) s.setAttribute('aria-pressed', String(s.dataset.value === v)); };
    const add = (c, isCustom) => {
      const s = document.createElement('button');
      s.type = 'button'; s.className = 'k-swatch' + (isCustom ? ' k-swatch-custom' : '');
      s.dataset.value = c; s.style.setProperty('--swatch', c); s.setAttribute('aria-label', isCustom ? t('Another colour') : c);
      if (isCustom) {
        const i = document.createElement('input'); i.type = 'color'; i.value = c;
        i.addEventListener('input', () => { s.dataset.value = i.value; s.style.setProperty('--swatch', i.value); set(i.value); if (onChange) onChange(i.value); });
        s.append(i);
      } else {
        s.addEventListener('click', () => { set(c); if (onChange) onChange(c); });
      }
      root.append(s);
    };
    for (const c of colours) add(c, false);
    if (custom) add(value && !colours.includes(value) ? value : '#888888', true);
    set(value === undefined ? colours[0] : value);
    return { set };
  };
})(window.Kit = window.Kit || {});

/* --- parts/controls.js --- */
/* kit part: behaviour for chips, the bipolar slider, the reveal group and the
 * 3x3 grid.
 *
 *   Kit.chips(el, [['soft', 'Soft'], ['bold', 'Bold']], { value, onChange })
 *   Kit.bipolar(el, { min: -100, max: 100, value: 0, onChange })
 *   Kit.reveal(checkboxEl, groupEl)           shows the group while it's ticked
 *   Kit.grid9(el, { value: 8, onChange })      1..9 in numpad order, 8 = bottom middle
 */
(function (Kit) {
  // Kit.t (parts/lang.js) when it is loaded; the English, with its {slots} filled, when not
  const t = (s, v) => (Kit.t ? Kit.t(s, v) : String(s).replace(/\{(\w+)\}/g, (m, k) => (v && k in v ? String(v[k]) : m)));
  Kit.chips = function chips(root, choices, { value, onChange } = {}) {
    root.classList.add('k-chips');
    root.replaceChildren();
    const set = (v) => { for (const b of root.children) b.setAttribute('aria-pressed', String(b.dataset.value === v)); };
    for (const c of choices) {
      const [v, label] = Array.isArray(c) ? c : [c, c];
      const b = document.createElement('button');
      b.type = 'button'; b.dataset.value = v; b.textContent = label;
      b.addEventListener('click', () => { set(v); if (onChange) onChange(v); });
      root.append(b);
    }
    if (value !== undefined) set(value);
    return { set };
  };

  Kit.bipolar = function bipolar(root, { min = -100, max = 100, step = 1, value = 0, title, onChange } = {}) {
    root.classList.add('k-bipolar');
    root.replaceChildren();
    const r = document.createElement('input');
    r.type = 'range'; r.min = min; r.max = max; r.step = step; r.value = value;
    r.title = title || t('Double-click to put it back to 0');
    const pill = document.createElement('span'); pill.className = 'pill';
    const show = () => { const v = Number(r.value); pill.textContent = v > 0 ? `+${v}` : String(v); };
    r.addEventListener('input', () => { show(); if (onChange) onChange(Number(r.value)); });
    r.addEventListener('dblclick', () => { r.value = 0; show(); if (onChange) onChange(0); });
    root.append(r, pill);
    show();
    return { get: () => Number(r.value), set: (v) => { r.value = v; show(); } };
  };

  Kit.reveal = function reveal(box, group) {
    const host = group.closest('.k-reveal') || group.parentElement;
    host.classList.add('k-reveal');
    group.classList.add('k-reveal-body');
    const sync = () => host.classList.toggle('open', box.checked);
    box.addEventListener('change', sync);
    sync();
    return { sync };
  };

  const NAMES = () => ['', t('Bottom left'), t('Bottom middle'), t('Bottom right'), t('Middle left'), t('Centre'), t('Middle right'), t('Top left'), t('Top middle'), t('Top right')];
  Kit.grid9 = function grid9(root, { value = 2, onChange } = {}) {
    root.classList.add('k-grid9');
    root.replaceChildren();
    const set = (v) => { for (const b of root.children) b.setAttribute('aria-pressed', String(Number(b.dataset.value) === v)); };
    for (const v of [7, 8, 9, 4, 5, 6, 1, 2, 3]) {
      const b = document.createElement('button');
      b.type = 'button'; b.dataset.value = v; const said = NAMES()[v]; b.title = said; b.setAttribute('aria-label', said);
      b.addEventListener('click', () => { set(v); if (onChange) onChange(v); });
      root.append(b);
    }
    set(value);
    return { set };
  };
})(window.Kit = window.Kit || {});

/* --- parts/tiles.js --- */
/* kit part: picture tiles, the tray or list of items in a studio tool.
 *
 *   const tiles = Kit.tiles.render(listEl, items, { onSelect, picture, selected, onOpen, decorate });
 *
 * items: [{ id, caption, badge, src, icon, note, title, pending, lifted }]
 *   id       a string, what onSelect is told
 *   caption  one line under the picture (ellipsizes; two lines in a long language)
 *   badge    small text over the picture's corner, such as a duration
 *   src      a picture's url (an img); or leave it out and draw it with
 *   picture  (box, item) => void, called with the picture box to draw into: a
 *            canvas, an svg (give it class k-tile-art), an audio waveform. It
 *            may return a node to put there. With neither, item.icon names a
 *            kit icon as the stand-in (default 'photo').
 * options: onSelect(id, item), onOpen(id, item) on double-click or Enter on the
 *   selected tile, selected (an id), decorate(li, item) to add a tool's own
 *   buttons (inside a .k-tile-actions) or drag handling.
 * Returns { select(id), selected(), items(), el }. Calling render again on the
 * same list redraws it and keeps the selection. An empty list hides itself
 * (:empty). Arrow keys move the selection, Home and End go to the ends,
 * Enter and Space select (Enter on a selected tile opens it).
 */
(function (Kit) {
  Kit.tiles = {
    render(list, items, opts = {}) {
      const { onSelect, onOpen, picture, decorate } = opts;
      const state = list.__kTiles || (list.__kTiles = { selected: null, opts: {}, items: [] });
      state.opts = opts; state.items = items;
      if (opts.selected !== undefined) state.selected = opts.selected;
      list.classList.add('k-tiles');
      list.setAttribute('role', 'listbox');
      list.replaceChildren();
      const lis = [];
      for (const item of items) {
        const li = document.createElement('li');
        li.className = 'k-tile' + (item.pending ? ' k-pending' : '') + (item.lifted ? ' k-lifted' : '');
        li.setAttribute('role', 'option');
        li.dataset.id = String(item.id);
        if (item.title || item.caption) li.title = item.title || item.caption;
        const pic = document.createElement('div');
        pic.className = 'k-tile-pic';
        const draw = item.picture || picture;
        if (item.src) {
          const img = document.createElement('img');
          img.alt = ''; img.src = item.src; img.draggable = false;
          pic.append(img);
        } else if (draw) {
          const made = draw(pic, item);
          if (made && made.nodeType) pic.append(made);
        } else if (Kit.icon) {
          pic.append(Kit.icon(item.icon || 'photo'));
        }
        if (item.badge) {
          const b = document.createElement('span');
          b.className = 'k-tile-badge'; b.textContent = item.badge;
          pic.append(b);
        }
        const cap = document.createElement('p');
        cap.className = 'k-tile-caption'; cap.textContent = item.caption == null ? '' : item.caption;
        li.append(pic, cap);
        if (item.note) {
          const n = document.createElement('p');
          n.className = 'k-tile-note'; n.textContent = item.note;
          li.append(n);
        }
        if (decorate) decorate(li, item);
        list.append(li);
        lis.push(li);
      }
      const mark = () => {
        let any = null;
        for (const li of lis) {
          const on = li.dataset.id === String(state.selected) && !li.classList.contains('k-pending');
          li.setAttribute('aria-selected', String(on));
          if (on) any = li;
        }
        // one tab stop: the selected tile, else the first
        const stop = any || lis.find((l) => !l.classList.contains('k-pending')) || null;
        for (const li of lis) li.tabIndex = li === stop ? 0 : -1;
      };
      const select = (id, { focus = false, silent = false } = {}) => {
        const li = lis.find((l) => l.dataset.id === String(id));
        if (!li || li.classList.contains('k-pending')) return;
        state.selected = li.dataset.id;
        mark();
        if (focus) li.focus();
        if (!silent && state.opts.onSelect) state.opts.onSelect(li.dataset.id, items.find((i) => String(i.id) === li.dataset.id));
      };
      mark();
      if (!list.__kTilesWired) {
        list.__kTilesWired = true;
        const live = () => [...list.children].filter((l) => !l.classList.contains('k-pending'));
        const itemOf = (li) => (list.__kTiles.items || []).find((i) => String(i.id) === li.dataset.id);
        list.addEventListener('click', (e) => {
          const li = e.target.closest('.k-tile');
          if (li && list.contains(li) && !e.target.closest('.k-tile-actions')) list.__kTilesSelect(li.dataset.id);
        });
        list.addEventListener('dblclick', (e) => {
          const li = e.target.closest('.k-tile');
          const o = list.__kTiles.opts;
          if (li && o.onOpen && !li.classList.contains('k-pending') && !e.target.closest('.k-tile-actions')) o.onOpen(li.dataset.id, itemOf(li));
        });
        list.addEventListener('keydown', (e) => {
          const li = e.target.closest('.k-tile');
          if (!li || e.target !== li) return;
          const all = live(), at = all.indexOf(li);
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            const o = list.__kTiles.opts;
            if (e.key === 'Enter' && li.getAttribute('aria-selected') === 'true' && o.onOpen) o.onOpen(li.dataset.id, itemOf(li));
            else list.__kTilesSelect(li.dataset.id);
            return;
          }
          const cols = Math.max(1, getComputedStyle(list).gridTemplateColumns.split(' ').filter(Boolean).length);
          const to = { ArrowRight: at + 1, ArrowLeft: at - 1, ArrowDown: at + cols, ArrowUp: at - cols, Home: 0, End: all.length - 1 }[e.key];
          if (to === undefined) return;
          e.preventDefault();
          const next = all[Math.min(all.length - 1, Math.max(0, to))];
          if (next) list.__kTilesSelect(next.dataset.id, { focus: true });
        });
      }
      list.__kTilesSelect = select;
      return { select, selected: () => state.selected, items: () => state.items, el: list };
    },
  };
})(window.Kit);

/* --- parts/overlays.js --- */
/* kit part: tabs and the popup menu. Dialogs need no script: a <dialog
 * class="k-dialog"> with showModal() and close().
 *
 *   const tabs = Kit.tabs(el, [['tools', 'Tools'], ['flows', 'Workflows']], { value, onChange, panels: { tools: elA, flows: elB } })
 *   tabs.set('flows'); tabs.value(); tabs.reveal(someErrorEl)
 *   const m = Kit.menu([{ value: 'fade', label: 'Fade', icon: 'layers' }], { value, onPick })
 *   m.openAt(anchorEl)                      // { above: true } opens upwards
 *   items may end with { label, onClick } actions (under a line, not choices)
 */
(function (Kit) {
  /*
   * Tabs: the Tool Belt's pages, and a tool's settings when they will not fit
   * in one panel (kit 1.2.0: a settings panel never scrolls, because whatever
   * sits under the fold might as well not exist; a tab says there is more).
   * Give panels ({ value: element }) and the tabs show one at a time, each
   * labelled by its tab. The usual tab keys: Left and Right move (and wrap),
   * Home and End go to the ends; only the open tab is in the Tab order.
   * reveal(el) opens the tab holding el (an error said in a closed tab).
   *
   * A settings row (.k-settings-tabs) in a utility layout splits only when it
   * has to (decided 2026-12-08: a normal-sized window should not show a box that
   * is 90% empty): while every panel fits in the window together, the row
   * hides and the panels show one under the other as one plain panel; when
   * they would run past the window (a small window, Linux's larger type), the
   * row comes back and the panels go into its tabs. It looks again whenever
   * the window or a panel changes size. split: 'always' keeps the tabs (the
   * studio tools' side, where they read best, does by default); split: 'fit'
   * asks for the plain panel anywhere. fits() can stand in for the measuring.
   * The run's card is never a tab: it stays under the main button.
   */
  Kit.tabs = function tabs(root, choices, { value, onChange, panels, split, fits } = {}) {
    root.classList.add('k-tabs');
    root.setAttribute('role', 'tablist');
    root.replaceChildren();
    const base = root.id || 'k-tabs';
    let current = null;
    let flat = false;
    const show = () => {
      root.hidden = flat;
      for (const b of root.children) {
        const on = b.dataset.value === current;
        b.setAttribute('aria-selected', String(on));
        b.tabIndex = on ? 0 : -1;
        const panel = panels && panels[b.dataset.value];
        if (panel) {
          panel.hidden = !flat && !on;
          if (flat) { panel.removeAttribute('role'); panel.removeAttribute('aria-labelledby'); }
          else { panel.setAttribute('role', 'tabpanel'); panel.setAttribute('aria-labelledby', b.id); }
        }
      }
    };
    const set = (v) => { current = v; show(); };
    const pick = (v) => { const was = current; set(v); if (v !== was && onChange) onChange(v); };
    for (const [v, label, icon] of choices) {
      const b = document.createElement('button');
      b.type = 'button'; b.setAttribute('role', 'tab'); b.dataset.value = v;
      b.id = `${base}-${v}`;
      if (icon) b.append(Kit.icon(icon));
      b.append(label);
      b.addEventListener('click', () => pick(v));
      const panel = panels && panels[v];
      if (panel) {
        if (!panel.id) panel.id = `${base}-${v}-panel`;
        b.setAttribute('aria-controls', panel.id);
      }
      root.append(b);
    }
    root.addEventListener('keydown', (e) => {
      const list = Array.from(root.children);
      const at = list.indexOf(document.activeElement);
      if (at < 0) return;
      let to = -1;
      if (e.key === 'ArrowRight') to = (at + 1) % list.length;
      else if (e.key === 'ArrowLeft') to = (at - 1 + list.length) % list.length;
      else if (e.key === 'Home') to = 0;
      else if (e.key === 'End') to = list.length - 1;
      else return;
      e.preventDefault();
      list[to].focus();
      pick(list[to].dataset.value);
    });
    set(value === undefined ? choices[0][0] : value);

    // Split only when one plain panel would not fit.
    const settingsRow = root.classList.contains('k-settings-tabs');
    const inUtility = Boolean(root.closest && root.closest('.k-utility'));
    const asNeeded = settingsRow && panels && (split === 'fit' || (split === undefined && inUtility));
    const refit = () => {
      if (!asNeeded) return;
      const was = flat;
      flat = true; show();
      const ok = fits ? fits() : fitsInWindow(root);
      flat = ok; show();
      if (flat !== was) root.classList.toggle('k-tabs-flat', flat);
    };
    if (asNeeded) {
      refit();
      let queued = false;
      const later = () => {
        if (queued) return;
        queued = true;
        // a timer, not an animation frame: a window that is not on screen
        // gets no frames, and its layout still has to be right when it shows
        setTimeout(() => { queued = false; refit(); }, 30);
      };
      if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('resize', later);
      if (typeof ResizeObserver === 'function') {
        const ro = new ResizeObserver(later);
        for (const panel of Object.values(panels)) if (panel) ro.observe(panel);
        const box = root.closest && root.closest('.k-utility, .k-studio');
        if (box) ro.observe(box);
      }
    }
    const reveal = (el) => {
      if (!panels || !el) return false;
      for (const [v, panel] of Object.entries(panels)) {
        if (panel && panel.contains(el)) { if (!flat && v !== current) pick(v); return true; }
      }
      return false;
    };
    return { set, value: () => current, reveal, refit, split: () => !flat };
  };

  // Does the page, with every panel showing, fit the window? Nothing that
  // holds the row may scroll, leaving out the run's card (it sits under the
  // main button, after the settings, and comes and goes), and the layout's
  // main button stays inside the window. A few pixels spare, so a rounding
  // difference does not flip it back and forth.
  function fitsInWindow(root) {
    const doc = root.ownerDocument || document;
    const page = doc.scrollingElement || doc.documentElement;
    if (!page || typeof root.getBoundingClientRect !== 'function') return true;
    const view = doc.defaultView || window;
    const box = root.closest('.k-utility, .k-studio') || doc.body;
    const card = box && box.querySelector('.k-run:not([data-state="idle"])');
    const cardHeight = card ? card.getBoundingClientRect().height : 0;
    const spare = 4;
    for (let e = root.parentElement; e; e = e.parentElement) {
      const isPage = e === page;
      if (!isPage && !/(auto|scroll)/.test(view.getComputedStyle(e).overflowY)) continue;
      const extra = card && e.contains(card) ? cardHeight : 0;
      if (e.scrollHeight - extra > e.clientHeight + 1) return false;
      if (isPage) break;
    }
    const main = box && box.querySelector('.btn-primary.k-action, .k-export .btn-primary');
    if (main) {
      const r = main.getBoundingClientRect();
      if (r.height > 0 && r.bottom > view.innerHeight - spare + 1) return false;
    }
    return true;
  }

  Kit.fitsInWindow = fitsInWindow;

  Kit.menu = function menu(items, { value, onPick } = {}) {
    const root = document.createElement('div');
    root.className = 'k-menu'; root.setAttribute('role', 'menu'); root.hidden = true;
    for (const it of items) {
      // an item with onClick is an action under a line, not a choice (the
      // language menu's "Spot a mistake?")
      if (it.onClick) {
        const a = document.createElement('button');
        a.type = 'button'; a.setAttribute('role', 'menuitem'); a.className = 'k-menu-action';
        if (it.icon) a.append(Kit.icon(it.icon));
        a.append(it.label);
        a.addEventListener('click', () => { close(true); it.onClick(); });
        root.append(a);
        continue;
      }
      const b = document.createElement('button');
      b.type = 'button'; b.setAttribute('role', 'menuitemradio'); b.dataset.value = it.value;
      b.setAttribute('aria-checked', String(it.value === value));
      if (it.icon) b.append(Kit.icon(it.icon));
      b.append(it.label);
      if (it.disabled) {
        // Shown and reachable by keys, with why it can't be picked, but it does nothing.
        b.setAttribute('aria-disabled', 'true'); b.classList.add('k-menu-off');
        if (it.note) { const n = document.createElement('span'); n.className = 'k-menu-note'; n.textContent = it.note; b.append(n); }
        root.append(b);
        continue;
      }
      b.addEventListener('click', () => {
        for (const o of root.querySelectorAll('[role="menuitemradio"]')) o.setAttribute('aria-checked', String(o === b));
        close(true); if (onPick) onPick(it.value);
      });
      root.append(b);
    }
    document.body.append(root);
    let anchor = null;
    // Escape closes and hands focus back to the control that opened the menu.
    const close = (back = false) => {
      const wasOpen = !root.hidden;
      root.hidden = true;
      if (back && wasOpen && anchor && anchor.focus) anchor.focus();
    };
    const entries = () => Array.from(root.querySelectorAll('button'));
    // The usual menu keys: Up and Down move (and wrap), Home and End go to the
    // ends; Enter and Space press the entry in focus (a button does that itself).
    root.addEventListener('keydown', (e) => {
      if (root.hidden) return;
      const list = entries();
      const at = list.indexOf(document.activeElement);
      let to = -1;
      if (e.key === 'ArrowDown') to = at < 0 ? 0 : (at + 1) % list.length;
      else if (e.key === 'ArrowUp') to = at < 0 ? list.length - 1 : (at - 1 + list.length) % list.length;
      else if (e.key === 'Home') to = 0;
      else if (e.key === 'End') to = list.length - 1;
      else return;
      e.preventDefault();
      if (list[to]) list[to].focus();
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(true); });
    document.addEventListener('pointerdown', (e) => { if (!root.hidden && !root.contains(e.target)) close(); });
    return {
      // above: open upwards, for a control at the foot of the window (the footer)
      openAt(from, { above = false } = {}) {
        anchor = from;
        const r = from.getBoundingClientRect();
        root.style.setProperty('--x', `${Math.round(Math.min(r.left, innerWidth - 200))}px`);
        root.style.setProperty('--y', `${Math.round(r.bottom + 6)}px`);
        root.hidden = false;
        if (above) root.style.setProperty('--y', `${Math.round(Math.max(6, r.top - root.offsetHeight - 6))}px`);
        root.querySelector('[aria-checked="true"]')?.focus();
      },
      close,
    };
  };
})(window.Kit = window.Kit || {});

/* --- parts/run.js --- */
/*
 * kit part: what happens under the main button in every Just tool (decided 2026-11-18):
 * working, the queue, done and failed, the same in every tool, with the tool's
 * own words and numbers in its slots.
 *
 *   const run = Kit.run(document.getElementById('run'), {
 *     onCancel, onReveal, onAgain, onRetry,
 *   });
 *   run.working({ what: 'Converting to JPEG', count: '58 of 120', fraction: 0.48,
 *                 file: 'IMG_4580.HEIC', left: 'About 9 seconds left' });
 *   run.working({ what: 'First pass', unknown: true });   // a step whose length can't be known:
 *   run.working({ what, unknown: true, note: 'A tar is read through once first.' });  // a sentence that wraps
 *                                                          // the bar sweeps instead of sitting still
 *   run.queue([{ name: 'IMG_4403.HEIC', state: 'done' }, { name: 'IMG_4511.HEIC', state: 'failed', note: 'Not a photo' }]);
 *   run.done({ title: 'Done. 120 photos converted', detail: '21.4 MB of JPEG in 20 seconds',
 *              where: 'Saved next to the originals in Beach vacation' });
 *   run.failed('There is already a file with that name. Pick another name.');
 *   run.reset();
 *
 * Before a run, the estimate goes above the main button (.k-note), never
 * in here: in here is only what happens once the button is pressed.
 */
(function (Kit) {
  // Kit.t (parts/lang.js) when it is loaded; the English, with its {slots} filled, when not
  const t = (s, v) => (Kit.t ? Kit.t(s, v) : String(s).replace(/\{(\w+)\}/g, (m, k) => (v && k in v ? String(v[k]) : m)));
  // the queue's marks are kit icons: waiting, working, check (done), close (failed)
  const mark = (state) => Kit.icon({ waiting: 'waiting', working: 'working', done: 'check', failed: 'close' }[state] || 'waiting', { cls: 'k-q-mark' });
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };
  const button = (cls, text, fn) => {
    const b = el('button', cls, text);
    b.type = 'button';
    if (fn) b.addEventListener('click', fn);
    return b;
  };

  function mount(root, o = {}) {
    root.classList.add('k-run');
    root.replaceChildren();
    // onState(state): told whenever the part changes state (idle, working, done, failed);
    // the parent also carries it as data-run-state, so a tool's CSS can follow
    const setState = (st) => {
      root.dataset.state = st; if (root.parentElement) root.parentElement.dataset.runState = st; if (o.onState) o.onState(st);
    };
    root.dataset.state = 'idle';

    const working = el('section', 'k-run-working');
    const bar = el('div', 'k-run-bar');
    const fill = el('span', 'k-run-fill');
    bar.append(fill);
    const line = el('p', 'k-run-line');
    const what = el('span', 'k-run-what');
    const count = el('span', 'k-run-count');
    line.append(what, count);
    const sub = el('p', 'k-run-sub');
    const file = el('span', 'k-run-file');
    const left = el('span', 'k-run-left');
    sub.append(file, left);
    // a sentence about the step (why it can't be measured yet): wraps, in the
    // page's font, so a longer language is never cut off
    const note = el('p', 'k-run-note');
    const cancel = button('btn btn-ghost btn-tight k-run-cancel', t('Cancel'), o.onCancel);
    working.append(bar, line, sub, note, cancel);

    const queueBox = el('section', 'k-run-queue');
    const list = el('ol');
    queueBox.append(list);

    const done = el('section', 'k-run-done');
    const title = el('p', 'k-run-done-title');
    const detail = el('p', 'k-run-done-detail');
    const where = el('p', 'k-run-done-where');
    const actions = el('div', 'k-run-done-actions');
    const reveal = button('btn btn-ghost', t('Show me the file'), o.onReveal);
    const again = button('linky', t('Start again'), o.onAgain);
    actions.append(reveal, again);
    done.append(title, detail, where, actions);

    const failed = el('section', 'k-run-failed');
    const err = el('p', 'k-error');
    const retry = button('btn btn-ghost', t('Try again'), o.onRetry);
    failed.append(err, retry);

    root.append(working, queueBox, done, failed);

    return {
      // unknown: true (or a fraction of null) while a step's length can't be
      // known (Fits' first pass on a slow machine): the bar sweeps, so it is
      // plain that something is happening, and stops sweeping as soon as a
      // real fraction comes in (decided 2026-11-20).
      working({ what: w = t('Working'), count: c = '', fraction = 0, unknown = false, file: f = '', left: l = '', note: n = '' } = {}) {
        setState('working');
        note.textContent = n;
        note.hidden = !n;
        what.textContent = w;
        count.textContent = c;
        file.textContent = f;
        left.textContent = l;
        const sweep = unknown || fraction === null;
        bar.classList.toggle('unknown', sweep);
        if (sweep) { bar.setAttribute('aria-busy', 'true'); fill.style.width = ''; return; }
        bar.removeAttribute('aria-busy');
        fill.style.width = `${Math.round(Math.max(0, Math.min(1, fraction)) * 1000) / 10}%`;
      },
      queue(items = []) {
        list.replaceChildren(...items.map((it) => {
          const li = el('li');
          li.dataset.q = it.state || 'waiting';
          li.append(mark(li.dataset.q), el('span', 'k-q-name', it.name));
          if (it.note) li.append(el('span', 'k-q-note', it.note));
          return li;
        }));
        queueBox.classList.toggle('has', items.length > 0);
        // keep the row being worked on in view, so a long queue follows the run
        const at = list.querySelector('[data-q="working"]');
        if (at) queueBox.scrollTop = Math.max(0, at.offsetTop - queueBox.clientHeight / 2);
      },
      // reveal: false when there is no file to show (it already fitted, it was
      // stopped); tone: 'over' when it did not get all the way
      // revealLabel: 'Show me the folder' when what it shows is a results folder.
      done({ title: ti = t('Done.'), detail: d = '', where: w = '', reveal: showReveal = true, revealLabel = t('Show me the file'), tone = '' } = {}) {
        setState('done');
        reveal.hidden = !showReveal;
        reveal.textContent = revealLabel;
        done.classList.toggle('over', tone === 'over');
        title.textContent = ti;
        detail.textContent = d;
        where.textContent = w;
      },
      failed(message) {
        setState('failed');
        err.textContent = message;
      },
      // the parts' own buttons, for a tool that needs to label or test them
      buttons: { cancel, reveal, again, retry },
      reset() { setState('idle'); list.replaceChildren(); queueBox.classList.remove('has'); bar.classList.remove('unknown'); bar.removeAttribute('aria-busy'); fill.style.width = '0%'; },
    };
  }

  Kit.run = mount;
})(window.Kit = window.Kit || {});

/* --- parts/turn.js --- */
/*
 * kit part: "your turn" in a flow (CONTRACT.md section 13, kit 1.3.0). When the
 * tool belt opens the tool for one step of a flow, a slim bar sits in the
 * title strip: where this is ("Step 2 of 5 in Promo short"), what comes after,
 * and two buttons, Done and Skip this step. Done hands back what the tool made
 * in the flow's folder; Skip passes the files on as they were. The bar takes no
 * room of its own (it lies over the title strip), so it can never push a
 * setting out of sight. Outside a flow it does nothing and shows nothing.
 *
 *   const belt = Kit.turn({
 *     bridge: api.turn,                 // { current, answer, onTurn }, from the preload (kit/turn.cjs)
 *     onFiles: (paths, admitted) => addFiles(paths, admitted),   // the tool's own dropped-file path
 *     onAnswered: () => {},             // optional: the answer is written (the window is about to close)
 *   });
 *   belt.made(path);      // a result now sits in the flow's folder: Done wakes up and reports it
 *   belt.active;          // true while a flow is waiting on this window
 *   belt.workDir;         // the folder results go in (main's outputFor gives a free name in it)
 *
 * The files arrive once, from main, which has already admitted them through
 * the tool's own door; a page that reloads (a language switch) gets the bar
 * back without them. The tool decides what "made a result" is and calls made().
 */
(function (Kit) {
  // Kit.t (parts/lang.js) when it is loaded; the English, with its {slots} filled, when not
  const fill = (s, v) => String(s).replace(/\{(\w+)\}/g, (m, k) => (v && k in v ? String(v[k]) : m));
  const t = (s, v) => (Kit.t ? Kit.t(s, v) : fill(s, v));
  const tn = Kit.tn || ((n, one, other, v) => fill(n === 1 ? one : other, { n, ...v }));

  // The tools a flow can name, by id. A tool the list does not know is shown by its id, made readable.
  const NAMES = {
    justcut: 'Just Cut', justcolor: 'Just Color', justsound: 'Just Sound', justoverlay: 'Just Overlay', justcaption: 'Just Caption',
    justsort: 'Just Sort', justicons: 'Just Icons', justmp3: 'Just MP3', justjpeg: 'Just JPEG', justfits: 'Just Fits',
    justzip: 'Just Zip', justshots: 'Just Shots', justpeek: 'Just Peek',
  };
  const nameOf = (id) => NAMES[id] || String(id).replace(/^just/, 'Just ').replace(/\s+/g, ' ').trim();

  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };

  Kit.turn = function turn(o = {}) {
    const bridge = o.bridge || {};
    const root = el('div', 'k-turn');
    root.hidden = true;
    root.setAttribute('role', 'region');
    root.setAttribute('aria-label', t('Your turn in a flow'));
    if (/Mac/i.test((navigator && (navigator.platform || navigator.userAgent)) || '')) root.classList.add('k-turn-mac');
    const where = el('span', 'k-turn-where');
    const next = el('span', 'k-turn-next');
    next.setAttribute('aria-live', 'polite');
    const actions = el('span', 'k-turn-actions');
    const skip = el('button', 'btn btn-ghost k-turn-skip', t('Skip this step'));
    skip.type = 'button';
    const done = el('button', 'btn k-turn-done', t('Done'));
    done.type = 'button';
    done.disabled = true;
    done.title = t('Make your result first. Skip passes the files on as they are.');
    actions.append(skip, done);
    root.append(where, next, actions);
    (document.body || document.documentElement).prepend(root);

    let info = null;
    let made = [];
    let sending = false;
    let sent = false;
    let failure = '';

    const after = () => {
      const rest = (info && info.rest) || [];
      if (!rest.length) return t('This is the last step');
      if (rest.length === 1) return t('Next: {tool}', { tool: nameOf(rest[0].tool) });
      return tn(rest.length - 1, 'Next: {tool}, then {n} more step', 'Next: {tool}, then {n} more steps', { tool: nameOf(rest[0].tool) });
    };
    const paint = () => {
      root.hidden = !info;
      if (!info) return;
      document.body.dataset.beltTurn = sent ? 'sent' : 'waiting';
      where.textContent = t('Step {step} of {of} in {flow}', { step: info.step, of: info.of, flow: info.flow });
      where.title = where.textContent;
      next.textContent = failure || (sent ? t('The flow carries on.') : after());
      next.classList.toggle('k-turn-bad', Boolean(failure));
      actions.hidden = sent;
      skip.disabled = sending;
      done.disabled = sending || !made.length;
    };

    async function send(answer) {
      if (!info || sending || sent) return;
      sending = true; failure = ''; paint();
      let r;
      try { r = await bridge.answer(answer); } catch (e) { r = { ok: false }; }
      sending = false;
      if (r && r.ok) {
        sent = true;
        paint();
        if (o.onAnswered) o.onAnswered(r);
        return;
      }
      failure = r && r.code === 'outside' ? t('That result is not in the flow\'s folder, so it was not handed back.') : t('The flow could not be told. Try again.');
      paint();
    }
    done.addEventListener('click', () => send({ status: 'done', outputs: made.slice() }));
    skip.addEventListener('click', () => send({ status: 'skipped', outputs: [] }));

    function show(i) {
      if (!i || typeof i !== 'object') return;
      // a page that reloaded (a language switch) keeps what its tool already made
      info = i; if (!i.again) made = []; sending = false; sent = false; failure = '';
      paint();
      if (Array.isArray(i.files) && i.files.length && o.onFiles) o.onFiles(i.files.slice(), i.admitted || null, i);
    }
    if (bridge.current) Promise.resolve(bridge.current()).then(show).catch(() => {});
    if (bridge.onTurn) bridge.onTurn(show);

    return {
      get active() { return Boolean(info) && !sent; },
      get workDir() { return info && !sent ? info.workDir : null; },
      get info() { return info; },
      made(paths) {
        for (const p of [].concat(paths || [])) if (typeof p === 'string' && p && !made.includes(p)) made.push(p);
        paint();
      },
      buttons: { skip, done },
      element: root,
    };
  };
})(window.Kit = window.Kit || {});

/* --- parts/veil.js --- */
/* kit part: the drag veil.
 *
 *   const veil = Kit.veil({ say: 'Drop to add to the tray', icon: 'plus', onDrop(files) {} });
 *   veil.say('Drop to replace the video');   // when where it goes changes
 */
(function (Kit) {
  // Kit.t (parts/lang.js) when it is loaded; the English, with its {slots} filled, when not
  const t = (s, v) => (Kit.t ? Kit.t(s, v) : String(s).replace(/\{(\w+)\}/g, (m, k) => (v && k in v ? String(v[k]) : m)));
  // say: a sentence, or a function giving it when the drag starts (it can follow the screen)
  // when: a function; while it returns false (a run is going) there is no veil and no drop
  // onOver(on): told when a file comes over the window and leaves it (to light a start zone)
  Kit.veil = function veil({ say = t('Drop it here'), icon = 'plus', onDrop, when = () => true, onOver } = {}) {
    const root = document.createElement('div');
    root.className = 'k-veil'; root.hidden = true;
    const p = document.createElement('p');
    const text = document.createElement('span');
    p.append(Kit.icon(icon), text);
    root.append(p);
    document.body.append(root);
    let depth = 0;
    const words = () => (typeof say === 'function' ? say() : say);
    const hasFiles = (e) => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
    const show = (on) => { root.hidden = !on; if (onOver) onOver(on); };
    window.addEventListener('dragenter', (e) => {
      if (!hasFiles(e)) return;
      depth++;
      if (depth === 1 && when()) { text.textContent = words(); show(true); }
    });
    window.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) show(false); });
    window.addEventListener('dragover', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = when() ? 'copy' : 'none';
    });
    window.addEventListener('drop', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault(); depth = 0; show(false);
      if (when() && onDrop) onDrop([...e.dataTransfer.files]);
    });
    return { say(s) { say = s; text.textContent = words(); } };
  };
})(window.Kit = window.Kit || {});

/* --- parts/footer.js --- */
/* kit part: the footer. The promise is the family's, word for word; a tool does
 * not write its own (decided 2026-11-18).
 *
 *   Kit.footer(document.querySelector('footer'), { onSite, onLicences })
 *
 * Three places (decided 2026-11-20): the licences on the left, the promise in
 * the middle, the credit on the right. The version is not here: it is beside
 * the name on the start screen (Kit.start), which every window shows.
 *
 * Beside the licences sits the language: the current one's name and
 * a menu of the others, with "Machine translated. Spot a mistake?" under them
 * when the window is in a machine-translated language.
 */
(function (Kit) {
  // Kit.t (parts/lang.js) when it is loaded; the English, with its {slots} filled, when not
  const t = (s, v) => (Kit.t ? Kit.t(s, v) : String(s).replace(/\{(\w+)\}/g, (m, k) => (v && k in v ? String(v[k]) : m)));
  Kit.PROMISE = 'Nothing is uploaded, and your originals are never touched.';
  // promise: only for a tool whose truth is different, one that talks to a
  // network by design (Clipboard, the Tool Belt's updates); everyone else says
  // the family's words, word for word.
  Kit.footer = function footer(root, { onSite, onLicences, promise } = {}) {
    root.classList.add('k-footer');
    root.replaceChildren();
    const lic = document.createElement('button');
    lic.type = 'button'; lic.id = 'licences'; lic.className = 'k-footer-licences'; lic.textContent = t('Licences and credits');
    const promiseEl = document.createElement('span');
    promiseEl.className = 'k-footer-promise';
    promiseEl.textContent = promise || t('Nothing is uploaded, and your originals are never touched.');
    const site = document.createElement('button');
    site.type = 'button'; site.id = 'site'; site.className = 'k-footer-credit';
    const mark = document.createElement('span'); mark.className = 'k-mark';
    const dev = document.createElement('b'); dev.textContent = 'Dev';
    mark.append('Ponder', dev);
    site.append(t('Powered by') + ' ', mark);
    if (onSite) site.addEventListener('click', onSite);
    if (onLicences) lic.addEventListener('click', onLicences);
    // The language, beside the licences: its own name, in its own
    // language, so a person who cannot read the current one still finds theirs.
    const left = document.createElement('span');
    left.className = 'k-footer-start';
    left.append(lic);
    const offered = Kit.offered ? Kit.offered() : [];
    if (offered.length > 1) {
      const lang = document.createElement('button');
      lang.type = 'button'; lang.id = 'language'; lang.className = 'k-footer-lang';
      lang.setAttribute('aria-haspopup', 'menu');
      const name = (offered.find(([c]) => c === Kit.lang) || offered[0])[1];
      lang.append(Kit.icon('language'), name);
      // A language this computer has no font for stays in the list, so a person
      // looking for it finds it, with what it needs; it cannot be chosen.
      const items = offered.map(([value, label]) => (Kit.noFont && Kit.noFont(value)
        ? { value, label, disabled: true, note: t('Needs a Japanese font installed on this computer') }
        : { value, label }));
      if (Kit.machine && Kit.machine()) items.push({ label: t('Machine translated. Spot a mistake?'), onClick: () => Kit.reportMistake() });
      const menu = Kit.menu(items, { value: Kit.lang, onPick: (code) => Kit.chooseLanguage(code) });
      // While a run is going the language cannot change (the window reloads),
      // so the button says so: it looks off and its tooltip gives the reason.
      // aria-disabled, not disabled, so it still takes focus and shows the tooltip.
      const sync = () => {
        const blocked = Kit.languageBusy ? Kit.languageBusy() : false;
        if (blocked) menu.close();
        lang.setAttribute('aria-disabled', String(blocked));
        lang.title = blocked ? t('The language can be changed when this has finished.') : t('Language');
      };
      lang.addEventListener('click', () => { sync(); if (!Kit.languageBusy()) menu.openAt(lang, { above: true }); });
      for (const ev of ['pointerenter', 'focus']) lang.addEventListener(ev, sync);
      const timer = setInterval(() => { if (lang.isConnected) sync(); else clearInterval(timer); }, 500);
      sync();
      left.append(lang);
    }
    root.append(left, promiseEl, site);
  };
})(window.Kit = window.Kit || {});

/* --- parts/store.js --- */
/* kit part: the settings store. Every setting a tool keeps between sessions
 * goes through here, so every tool follows one rule (decided 2026-11-19):
 *
 *   Two versions of a tool can be installed side by side, and they share one
 *   store (the same app id, the same storage). So a version keeps every key it
 *   does not know, and never drops one or fails on one. A newer version's keys
 *   ride along untouched when an older version saves, and an older version
 *   simply ignores them. A value of the wrong kind, or a store that cannot be
 *   read at all, falls back to the default; it never stops the tool.
 *
 *   const settings = Kit.store('justcut', { removeWithoutAsking: false });
 *   settings.get('removeWithoutAsking');         // the saved value or the default
 *   settings.set('removeWithoutAsking', true);    // writes this key, keeps the rest
 *   settings.clear('removeWithoutAsking');        // back to the default
 *
 * A key's meaning never changes: a setting that needs a new meaning takes a new
 * name, and the old key stays for the versions that read it.
 *
 * A setting a tool kept under its own key before the kit (Just Cut's
 * 'justcut.removeWithoutAsking' = '1') is carried over once:
 *
 *   settings.adopt('justcut.removeWithoutAsking', 'removeWithoutAsking', (raw) => raw === '1');
 *
 * When the store has no value for the key yet and the old key is there, its
 * value is read through the function and saved. Either way the old key is
 * noted as adopted, so it is never read again: a person who later turns the
 * setting back off is not overruled by the old key, which stays where it was
 * for the older version that reads it.
 */
(function (Kit) {
  const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  const kindOf = (v) => (Array.isArray(v) ? 'array' : v === null ? 'null' : typeof v);

  Kit.store = function store(name, defaults = {}, storage) {
    const key = name + '.settings';
    const box = () => storage || window.localStorage;
    // Everything saved, known keys or not. Never throws.
    function all() {
      try {
        const raw = box().getItem(key);
        if (!raw) return {};
        const saved = JSON.parse(raw);
        return isPlain(saved) ? saved : {};
      } catch (e) { return {}; }
    }
    function write(saved) {
      try { box().setItem(key, JSON.stringify(saved)); return true; } catch (e) { return false; }
    }
    return {
      // A saved value of a different kind than its default is ignored: an older
      // or newer version may have meant something else by it.
      get(k) {
        const saved = all();
        if (!Object.prototype.hasOwnProperty.call(saved, k)) return defaults[k];
        if (k in defaults && kindOf(saved[k]) !== kindOf(defaults[k])) return defaults[k];
        return saved[k];
      },
      // Writes one key on top of everything saved, so keys this version does
      // not know survive. Returns false when the store cannot be written.
      set(k, v) { const saved = all(); saved[k] = v; return write(saved); },
      clear(k) { const saved = all(); delete saved[k]; return write(saved); },
      adopt(oldKey, k, read = (raw) => raw) {
        const saved = all();
        const done = Array.isArray(saved._adopted) ? saved._adopted : [];
        if (done.includes(oldKey)) return false;
        let raw = null;
        try { raw = box().getItem(oldKey); } catch (e) { return false; }
        let took = false;
        if (raw !== null && !Object.prototype.hasOwnProperty.call(saved, k)) {
          try { saved[k] = read(raw); took = true; } catch (e) { /* unreadable: the default stands */ }
        }
        saved._adopted = done.concat(oldKey);
        write(saved);
        return took;
      },
    };
  };
})(window.Kit = window.Kit || {});

/* --- parts/family.js --- */
/* kit part: family hints. The tools are separate, and they complete
 * each other: when a tool is handed something a sibling does, it says so in
 * one line and offers that sibling's page (decided 2026-11-24).
 *
 *   const hint = Kit.hint(document.getElementById('hint'), { open: api.openSibling });
 *   hint.show('justzip', t('Just Fits shrinks videos and pictures. To send this as it is, Just Zip packs it into one file.'));
 *   hint.clear();
 *   Kit.kindOf('report.pdf')       // 'document'
 *
 * The button says "Try Just Zip" and asks the main side to open that tool's
 * page on ponderdev.com (src/kit/family.cjs): the page never hands over an
 * address, only a tool's id from the family list, so nothing else can open.
 */
(function (Kit) {
  // Kit.t (parts/lang.js) when it is loaded; the English, with its {slots} filled, when not
  const t = (s, v) => (Kit.t ? Kit.t(s, v) : String(s).replace(/\{(\w+)\}/g, (m, k) => (v && k in v ? String(v[k]) : m)));

  // The released tools a hint may point to, by id. A tool joins when it ships.
  Kit.FAMILY = { justzip: 'Just Zip', justfits: 'Just Fits', justjpeg: 'Just JPEG', justcut: 'Just Cut',
    justcolor: 'Just Color', justmp3: 'Just MP3', justoverlay: 'Just Overlay', justsound: 'Just Sound',
    justicons: 'Just Icons', justpeek: 'Just Peek', justshots: 'Just Shots', justsort: 'Just Sort' };

  // What kind of thing a file is, from its name alone, the same in every tool.
  const KINDS = {
    video: ['mp4', 'mov', 'm4v', 'mkv', 'webm', 'avi', 'wmv', 'flv', 'mpg', 'mpeg', '3gp', 'mts', 'm2ts'],
    heic: ['heic', 'heif', 'hif'],
    picture: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'tif', 'tiff', 'bmp', 'avif'],
    raw: ['dng', 'cr2', 'cr3', 'nef', 'arw', 'orf', 'rw2', 'raf', 'srw', 'pef'],
    audio: ['mp3', 'm4a', 'wav', 'aac', 'flac', 'ogg', 'opus', 'aiff', 'aif'],
    archive: ['zip', 'tar', 'gz', 'tgz', '7z', 'rar', 'xz', 'bz2'],
    document: ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'rtf', 'txt', 'csv', 'pages', 'numbers', 'key', 'epub'],
  };
  Kit.kindOf = function kindOf(name) {
    const ext = String(name || '').toLowerCase().split(/[\\/]/).pop().split('.').slice(1).pop() || '';
    for (const [kind, list] of Object.entries(KINDS)) if (list.includes(ext)) return kind;
    return 'other';
  };

  Kit.hint = function hint(root, { open } = {}) {
    root.classList.add('k-hint');
    root.hidden = true;
    return {
      show(id, say) {
        const name = Kit.FAMILY[id];
        if (!name || !say) { root.hidden = true; return; }
        root.replaceChildren();
        const text = document.createElement('span');
        text.textContent = say;
        const go = document.createElement('button');
        go.type = 'button'; go.className = 'linky k-hint-go'; go.dataset.sibling = id;
        go.textContent = t('Try {name}', { name });
        go.addEventListener('click', () => { if (open) open(id); });
        root.append(Kit.icon('info'), text, go);
        root.hidden = false;
      },
      clear() { root.hidden = true; root.replaceChildren(); },
    };
  };
})(window.Kit = window.Kit || {});
window.Kit.VERSION = '1.5.2';
