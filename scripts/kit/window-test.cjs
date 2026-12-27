/* PonderDev kit 1.9.0, built from kit/src. Do not edit: run bin/kit-sync. */
'use strict';
/*
 * kit, for a tool's window tests only (bin/kit-sync puts it at
 * scripts/kit/window-test.cjs, which no installer or npm package carries):
 * the guard that keeps a test out of the person's real browser, and fitCheck.
 *
 *   process.env.KIT_NO_EXTERNAL = '1';
 *   const { fitCheck, externalOpened } = require('../scripts/kit/window-test.cjs');   // before main
 */

/*
 * Never a real browser from a test (decided 2026-11-27). With KIT_NO_EXTERNAL=1
 * in the environment (every window test and every test room sets it), every
 * shell.openExternal in this process, the kit's and the tool's own, only
 * records the address and says so on stderr. A window test requires this file
 * before it requires the tool's main. externalOpened()
 * gives the addresses, for a test to check.
 */
const externalOpened = [];
if (process.env.KIT_NO_EXTERNAL === '1') {
  try {
    const { shell } = require('electron');
    if (shell && !(shell.openExternal && shell.openExternal.kitGuard)) {
      const guarded = async (url) => { externalOpened.push(String(url)); process.stderr.write(`kit: not opening ${url} (KIT_NO_EXTERNAL=1)\n`); };
      guarded.kitGuard = true;
      shell.openExternal = guarded;
    }
  } catch (e) { /* not in Electron: nothing to open */ }
}

/*
 * fitCheck (kit 1.2.0; the flow bar check is 1.3.0; decided 2026-12-08: "If you don't know to scroll, those
 * options simply don't exist"): for a window test, with a file in and the
 * settings showing. At each [width, height] it opens every settings tab in
 * turn (a utility tool's settings show as one panel where they fit, with no
 * tabs) and fails when
 *   - a box holding controls scrolls (its own overflow, or the page's): a
 *     setting is out of sight. While a run's card shows, a box that holds the
 *     card is measured with the card taken out: the card sits under the main
 *     button and the tool scrolls it into view, so that box may run over by
 *     the card and no more (the rule fitsInWindow in the kit's tabs keeps).
 *     Every other box is held to the same rule as when nothing is running
 *   - the main button (.btn-primary) is not wholly inside the window, or the
 *     layout's main button (.k-action, or the one in .k-export) shows on no
 *     settings tab. A button that is spent once a run is over, on purpose (a
 *     plan already carried out), says so with data-k-spent, where a reviewer
 *     can see it.
 * A box that is a list meant to scroll (an archive's entries, a run's queue)
 * says so with data-k-scrolls on it, where a reviewer can see it. Returns the
 * problems as lines, empty when it fits; the window is put back to its size.
 *
 *   const problems = await fitCheck(win, [[1100, 800], [1100, 640]]);
 */
const FIT_PROBE = `(() => {
  const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
  const name = (e) => e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + [...e.classList].slice(0, 2).map((c) => '.' + c).join('');
  const out = [];
  const cards = [...document.querySelectorAll('.k-run:not([data-state="idle"])')].filter(vis);
  const holdsCard = (e) => cards.some((c) => e.contains(c));
  const boxes = [document.scrollingElement, ...document.querySelectorAll('body *')].filter((e) =>
    e && !e.closest('[data-k-scrolls]') && !e.matches('select, textarea, input, [role=menu], [role=listbox], dialog') && !cards.some((c) => c.contains(e)));
  const scan = (list) => {
    for (const e of list) {
      const page = e === document.scrollingElement;
      if (!page && (!/(auto|scroll)/.test(getComputedStyle(e).overflowY) || !vis(e))) continue;
      const over = e.scrollHeight - e.clientHeight;
      if (over <= 2) continue;
      const controls = [...e.querySelectorAll('select, input, textarea, button')].filter((c) => vis(c) && !c.closest('[data-k-scrolls]'));
      if (!controls.length) continue;
      out.push((page ? 'the page' : name(e)) + ' scrolls: ' + e.clientHeight + ' of ' + e.scrollHeight + ' pixels in view' + (holdsCard(e) ? ' (with the run card left out)' : ''));
    }
  };
  scan(boxes.filter((e) => !holdsCard(e)));
  if (cards.length) {
    // measured in one go and put back before the page can paint
    const was = cards.map((c) => c.style.getPropertyValue('display'));
    const priority = cards.map((c) => c.style.getPropertyPriority('display'));
    const top = document.scrollingElement.scrollTop;
    for (const c of cards) c.style.setProperty('display', 'none', 'important');
    try { scan(boxes.filter(holdsCard)); }
    finally {
      cards.forEach((c, i) => (was[i] ? c.style.setProperty('display', was[i], priority[i]) : c.style.removeProperty('display')));
      document.scrollingElement.scrollTop = top;
    }
  }
  // The flow bar (kit 1.3.0) lies over the title strip: both its buttons must be whole inside the window, and the strip must not be taller than its own bar.
  const turn = [...document.querySelectorAll('.k-turn')].filter(vis)[0];
  if (turn) {
    for (const b of turn.querySelectorAll('button')) { if (!vis(b)) continue; const r = b.getBoundingClientRect(); if (r.left < 0 || r.right > innerWidth + 1 || r.top < 0 || r.bottom > turn.getBoundingClientRect().bottom + 1) out.push('the flow bar button "' + b.textContent + '" is not wholly in view'); }
    if (turn.scrollHeight - turn.clientHeight > 2) out.push('the flow bar is taller than its strip');
  }
  const main = [...document.querySelectorAll('.btn-primary')].filter(vis)[0];
  if (main) { const r = main.getBoundingClientRect(); if (r.top < 0 || r.bottom > innerHeight + 1) out.push('the main button is out of view (' + Math.round(r.top) + ' to ' + Math.round(r.bottom) + ' of ' + innerHeight + ')'); }
  else if ([...document.querySelectorAll('.btn-primary.k-action, .k-export .btn-primary')].some((b) => !b.hasAttribute('data-k-spent'))) out.push('no main button shows on this settings tab');
  return out;
})()`;
const TABS = `[...document.querySelectorAll('.k-settings-tabs [role=tab]')].filter((b) => b.getBoundingClientRect().width > 0).map((b) => b.id)`;

async function fitCheck(win, sizes, { settle = 300 } = {}) {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const run = (code) => win.webContents.executeJavaScript(code);
  const [w0, h0] = win.getContentSize();
  const problems = [];
  try {
    for (const [w, h] of sizes) {
      win.setContentSize(w, h);
      await wait(settle);
      const tabs = await run(TABS);
      const before = tabs.length ? await run(`(document.querySelector('.k-settings-tabs [aria-selected="true"]') || {}).id || null`) : null;
      for (const id of tabs.length ? tabs : [null]) {
        if (id) { await run(`document.getElementById(${JSON.stringify(id)}).click()`); await wait(80); }
        for (const line of await run(FIT_PROBE)) problems.push(`${w}x${h}${id ? ' ' + id : ''}: ${line}`);
      }
      if (before) await run(`document.getElementById(${JSON.stringify(before)}).click()`);
    }
  } finally {
    win.setContentSize(w0, h0);
    await wait(settle);
  }
  return problems;
}

module.exports = { fitCheck, externalOpened: () => externalOpened.slice() };
