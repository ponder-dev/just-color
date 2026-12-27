/* PonderDev kit 1.9.0, built from kit/src. Do not edit: run bin/kit-sync. */
'use strict';

/*
 * Runs Electron with ELECTRON_RUN_AS_NODE taken out of the environment.
 *
 *   node scripts/kit/electron.cjs test/window.test.cjs
 *
 * With that variable set (an editor's terminal, the tool belt), Electron runs
 * as plain node and has no window to open, so the window test and the icon
 * renderer fail in a way that says nothing about why. `env -u` fixes it on a
 * Mac and on Linux and does not exist on Windows; this works on all three.
 * Every argument is passed through untouched, switches like --no-sandbox
 * included.
 */

const { spawn } = require('node:child_process');

// Required from plain node, the electron package is the path to its binary.
const electron = require('electron');

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

const child = spawn(electron, process.argv.slice(2), { stdio: 'inherit', env });
child.on('error', (err) => {
  process.stderr.write(`${err.message}\n`);
  process.exit(1);
});
child.on('exit', (code, signal) => {
  // Killed by a signal: exit as a shell does (128 + its number). Re-raising it here would be caught
  // by this script's own signal listeners below, and the run would end 0, as if it had passed.
  if (signal) process.exit(128 + (require('node:os').constants.signals[signal] || 0));
  else process.exit(code === null ? 1 : code);
});
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => child.kill(sig));
