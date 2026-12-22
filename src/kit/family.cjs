/* PonderDev kit 1.5.0, built from kit/src. Do not edit: run bin/kit-sync. */
'use strict';
/*
 * kit, main side: family hints. The window's "Try Just Zip" asks for
 * a sibling by id; this opens that tool's page on ponderdev.com and nothing
 * else. The window never sends an address.
 *
 *   const { family } = require('./kit/family.cjs');
 *   family({ ipcMain, shell });
 *
 * The preload exposes it as `openSibling: (id) => ipcRenderer.invoke('kit:open-sibling', id)`.
 */

// The released tools a hint may point to (kit/src/parts/family.js holds the same list).
const FAMILY = ['justzip', 'justfits', 'justjpeg', 'justcut', 'justcolor', 'justmp3', 'justoverlay', 'justsound',
  'justicons', 'justpeek', 'justshots', 'justsort'];

const pageOf = (id) => (FAMILY.includes(id) ? `https://ponderdev.com/${id}` : null);

function family({ ipcMain, shell } = {}) {
  if (!ipcMain) return;
  ipcMain.handle('kit:open-sibling', async (_event, id) => {
    const url = pageOf(id);
    if (!url) return false;
    if (shell) await shell.openExternal(url);
    return true;
  });
}

module.exports = { family, pageOf, FAMILY };
