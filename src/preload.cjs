'use strict';

/*
 * SCAFFOLDED SHELL.
 *
 * To fill in: the DOMAIN CHANNELS block at the bottom. The five keys above it
 * are the standard set every tool in this family exposes, and they should not
 * be renamed or removed.
 *
 * This is the only surface the page gets. No node, no filesystem, no network,
 * and no function here takes a URL: openSite goes to one hardcoded address
 * decided in main, and openLicences opens a local window. That is the whole of
 * what this app can reach outside itself.
 *
 * Keep this file free of require() calls for anything but 'electron'. A
 * sandboxed preload cannot require a local file, and when it tries it dies
 * silently: no error in the terminal, no bridge on the page, and a renderer
 * that looks like it simply stopped working. test/window.test.cjs catches it.
 */
const { contextBridge, ipcRenderer, webUtils } = require('electron');

// Kept in step with MEDIA_SCHEME in main.cjs by hand rather than by import,
// because a preload is sandboxed and can only require Electron's own modules.
// It is one short string, and main refuses anything the person using the app
// did not pick, so a mismatch fails loudly instead of quietly widening.
const MEDIA_SCHEME = 'justcolor-media';

// The tool's version, put on argv by main (a sandboxed preload cannot read
// package.json), for the start screen.
const version = (process.argv.find((a) => a.startsWith('--app-version=')) || '').slice('--app-version='.length);

const videoKinds = (process.argv.find((a) => a.startsWith('--video-kinds=')) || '').slice('--video-kinds='.length).split(',').filter(Boolean);

contextBridge.exposeInMainWorld('justcolor', {
  version,
  videoKinds,

  /* --- the standard five, in every tool -------------------------------- */

  openSite: () => ipcRenderer.invoke('open-site'),
  /* The window's language (the kit's, kit/lang.cjs): telling main which one
     the page is in, opening the tool's own issue page for a wrong translation,
     and reloading the window (a page cannot reload itself where every
     navigation is refused). openSibling takes only the id of another tool in
     the family. None of them takes a URL: main builds the one it opens. */
  language: (code) => ipcRenderer.invoke('kit:language', code),
  translationMistake: (code) => ipcRenderer.invoke('kit:translation-mistake', code),
  reloadWindow: () => ipcRenderer.invoke('kit:reload'),
  openSibling: (id) => ipcRenderer.invoke('kit:open-sibling', id),
  openLicences: () => ipcRenderer.invoke('open-licences'),
  revealFile: (file) => ipcRenderer.invoke('reveal', file),
  skillText: () => ipcRenderer.invoke('skill-text'),
  openHowItWorks: () => ipcRenderer.invoke('open-how-it-works'),

  /* Dropped files never went through the picker, so main has not been told it
     may read them. Electron 32 removed File.path, so the old trick of reading
     it off the File object returns undefined rather than failing, and the drop
     quietly does nothing. webUtils.getPathForFile is the replacement, and the
     same call registers the path with main, which is why this is one function
     and not two: the page can only ever hand over a File it was actually
     given, never a path it made up. */
  admitDropped: async (files) => {
    const paths = [];
    for (const f of files || []) {
      try {
        const p = webUtils.getPathForFile(f);
        if (p) paths.push(p);
      } catch (err) {
        // Not a real dropped file. Nothing to admit, nothing to say.
      }
    }
    if (!paths.length) return [];
    return ipcRenderer.invoke('admit-dropped', paths);
  },

  // Your turn in a flow (the kit's, kit/turn.cjs): the flow this window was opened for, and the answer.
  turn: {
    current: () => ipcRenderer.invoke('kit:turn-current'),
    answer: (a) => ipcRenderer.invoke('kit:turn-answer', a),
    onTurn: (cb) => {
      const handler = (_e, info) => cb(info);
      ipcRenderer.on('kit:turn', handler);
      return () => ipcRenderer.removeListener('kit:turn', handler);
    },
  },

  // A URL for the page to put in a <video>, an <audio> or an <img>.
  // Synchronous because it is only string building: main decides whether it
  // will actually serve the file, and refuses anything that was not chosen.
  fileUrl: (file) => `${MEDIA_SCHEME}://file/?p=${encodeURIComponent(file)}`,

  /* === DOMAIN CHANNELS FOR JUST COLOR ================================
   *
   * No function here takes a URL, a command, or anything the operating system
   * will interpret. Paths are fine, because main checks every one against the
   * set that was picked.
   * ==================================================================== */

  // Videos and folders, several at once (a Mac's picker takes both).
  pickVideo: () => ipcRenderer.invoke('pick-video'),
  // Folders alone, where the video picker cannot take them (Windows, Linux).
  pickFolder: () => ipcRenderer.invoke('pick-folder'),
  folderButton: process.platform !== 'darwin',
  // What the chosen paths hold: the videos in them, folders too.
  gather: (paths) => ipcRenderer.invoke('gather', paths),
  pickLut: () => ipcRenderer.invoke('pick-lut'),
  listLuts: () => ipcRenderer.invoke('list-luts'),

  // The .cube as text, so the preview can put it on the graphics card. The
  // page has no filesystem, and this is deliberately the only way it gets the
  // contents of a file rather than a URL to one.
  readLut: (file) => ipcRenderer.invoke('read-lut', file),

  probe: (video, lut) => ipcRenderer.invoke('probe', { video, lut }),
  thumbnail: (video) => ipcRenderer.invoke('thumbnail', video),
  chooseOutput: (defaultName, job) => ipcRenderer.invoke('choose-output', defaultName, job),
  // out: the file the Save window chose, for one video on its own. Without it
  // main works the name out: beside the video, or in a folder's results folder.
  // run: a number for each press of Grade it, so a folder's results folder is
  // chosen once per run.
  grade: (job, out, options = {}) => ipcRenderer.invoke('grade', { job, out, beside: Boolean(options.beside), run: Number(options.run) || 0, lossless: Boolean(options.lossless), fullGrain: Boolean(options.fullGrain) }),
  cancelGrade: () => ipcRenderer.invoke('cancel-grade'),

  // Returns its own unsubscribe, so a page that wires this twice does not end
  // up with two listeners quietly doubling every update.
  onProgress: (cb) => {
    const handler = (_e, p) => cb(p);
    ipcRenderer.on('grade-progress', handler);
    return () => ipcRenderer.removeListener('grade-progress', handler);
  },

});
