/* PonderDev kit 1.9.0, built from kit/src. Do not edit: run bin/kit-sync. */
'use strict';
/*
 * kit, main side: the files the person chose, and the one way the page may
 * read them.
 *
 * The page is loaded from disk and has to show what the person picked, so
 * something has to bridge the two. The tempting shortcut is webSecurity: false,
 * which lets any page read any file and is not a shortcut, it is turning the
 * wall off. Instead each tool has one scheme, and it serves exactly the files
 * that were chosen in a file dialog or dropped on the window. A handler that
 * streams any absolute path is a file read primitive dressed up as a
 * convenience, so this one resolves symlinks at both ends and refuses anything
 * it was not handed.
 *
 *   const { allowed, allowMedia, admit, requireAllowed, mediaUrl, serveMedia } =
 *     chosenFiles({ scheme: 'justzip-media', types: { '.png': 'image/png' }, words, clipboard: true });
 *
 * Call it as main loads: a scheme can only be registered before the app is
 * ready. Call serveMedia() once the app is ready.
 *
 *   types       extension to content type; any other chosen file is served as
 *               application/octet-stream
 *   clipboard   true lets the page write to the clipboard (Copy skill); every
 *               other permission is always refused
 *   headers     more response headers, and privileges more rights for the
 *               scheme (Just Color's preview reads frames out: corsEnabled)
 *   answer      async (file) => a Response of the tool's own, or null for the
 *               usual one. Only ever called with a chosen file
 */
const path = require('node:path');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const { Readable } = require('node:stream');

const real = (p) => fs.realpathSync(path.resolve(p));

function chosenFiles({ scheme, types, words, clipboard = false, headers: more = {}, privileges = {}, answer = null }, { protocol, session } = require('electron')) {
  const allowed = new Set();

  // standard so relative URLs and origins behave, secure so the page is not
  // downgraded to mixed content, supportFetchAPI and stream so a <video> or an
  // <audio> can ask for byte ranges and seek.
  protocol.registerSchemesAsPrivileged([{
    scheme,
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, ...privileges },
  }]);

  /** Add picked files to the set the media scheme will serve. */
  function allowMedia(paths) {
    for (const p of paths) {
      try {
        allowed.add(real(p));
      } catch (err) {
        // A file that cannot be resolved cannot be served either, so there is
        // nothing to record and nothing to report here.
      }
    }
    return paths;
  }

  /** Dropped paths, from the page: allows them and gives back those that are there. */
  function admit(paths) {
    const list = (Array.isArray(paths) ? paths : [paths]).filter((p) => typeof p === 'string');
    allowMedia(list);
    return list.filter((p) => {
      try { return allowed.has(real(p)); } catch (err) { return false; }
    });
  }

  /** Throws unless every path came out of the file dialog or a drop. */
  function requireAllowed(paths) {
    for (const p of paths) {
      let file;
      try {
        file = real(p);
      } catch (err) {
        throw new Error(words.t('Cannot read {name}', { name: path.basename(String(p)) }));
      }
      if (!allowed.has(file)) throw new Error(words.t('That file was not one you chose, so it will not be opened'));
    }
  }

  // Kept in the query rather than the path because a standard scheme
  // normalises its path, and a Windows path or one containing ".." must
  // survive the round trip byte for byte.
  const mediaUrl = (file) => `${scheme}://file/?p=${encodeURIComponent(file)}`;

  /** Answers the scheme, with byte ranges, so a long file can be scrubbed. */
  function serveMedia() {
    // No tool wants a camera, a microphone, a notification or a location, so
    // no request for one can be genuine.
    session.defaultSession.setPermissionRequestHandler((_wc, perm, done) => done(clipboard && perm === 'clipboard-sanitized-write'));

    protocol.handle(scheme, async (request) => {
      const asked = new URL(request.url).searchParams.get('p');
      if (!asked) return new Response('No file asked for', { status: 400 });

      let file;
      try {
        file = real(asked);
      } catch (err) {
        return new Response('Not found', { status: 404 });
      }
      if (!allowed.has(file)) return new Response('Not yours to read', { status: 403 });
      const own = answer && await answer(file);
      if (own) return own;

      const stat = await fsp.stat(file);
      // Chromium asks for ranges as soon as anyone drags a playhead, and a
      // handler that answers 200 with the whole file every time makes scrubbing
      // a long file feel broken.
      let start = 0;
      let end = stat.size - 1;
      let status = 200;
      const range = /^bytes=(\d*)-(\d*)$/.exec(String(request.headers.get('range') || '').trim());
      if (range && (range[1] || range[2])) {
        if (range[1]) {
          start = Number(range[1]);
          if (range[2]) end = Math.min(end, Number(range[2]));
        } else {
          start = Math.max(0, stat.size - Number(range[2]));
        }
        if (start > end || start >= stat.size) {
          return new Response('Range not satisfiable', { status: 416, headers: { 'Content-Range': `bytes */${stat.size}` } });
        }
        status = 206;
      }

      const headers = {
        'Content-Type': types[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'Content-Length': String(end - start + 1),
        'Accept-Ranges': 'bytes',
        // Local files only, so there is nowhere for this to be cached to.
        'Cache-Control': 'no-store',
        ...more,
      };
      if (status === 206) headers['Content-Range'] = `bytes ${start}-${end}/${stat.size}`;
      // An empty file has nothing to stream, and asking for its bytes throws.
      if (!stat.size) return new Response(null, { status, headers });
      return new Response(Readable.toWeb(fs.createReadStream(file, { start, end })), { status, headers });
    });
  }

  return { allowed, allowMedia, admit, requireAllowed, mediaUrl, serveMedia };
}

module.exports = { chosenFiles };
