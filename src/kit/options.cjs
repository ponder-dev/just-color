/* PonderDev kit 1.9.0, built from kit/src. Do not edit: run bin/kit-sync. */
'use strict';
/*
 * kit, for a command line: what an option's value and an output's name may be.
 */
const path = require('node:path');

// Two spellings of one file on a Mac or Windows drive, which ignore case.
const CASE_BLIND = process.platform === 'darwin' || process.platform === 'win32';

/** The choice as the list spells it, whatever case it was typed in; else a Problem (the tool's usage error). */
function oneOf(what, value, allowed, Problem = Error) {
  const found = allowed.find((a) => a.toLowerCase() === String(value).toLowerCase());
  if (!found) throw new Problem(`${what} ${value}: pick one of ${allowed.join(', ')}.`);
  return found;
}

/** Is a switch on? Written alone it is; --beside=false is off, and a word that is neither is a Problem. */
function switchOn(flag, written, Problem = Error) {
  if (written === null || /^(true|yes|on|1)$/i.test(written)) return true;
  if (/^(false|no|off|0)$/i.test(written)) return false;
  throw new Problem(`${flag} is a switch: write it alone to turn it on, or ${flag}=false.`);
}

function samePath(a, b) {
  const left = path.resolve(a);
  const right = path.resolve(b);
  return CASE_BLIND ? left.toLowerCase() === right.toLowerCase() : left === right;
}

/** Is the name a path ends in a Windows device name? */
function isDeviceName(outPath) {
  if (typeof outPath !== 'string') return false;
  // Windows reads a name only up to its first dot and ignores spaces before
  // it, so "CON .mp4" and "con.take2.mp4" open the device as surely as "CON".
  // The same rule in every tool, so a name refused by one is refused by all.
  const head = outPath.split(/[\\/]/).pop().split('.')[0].replace(/ +$/, '');
  return /^(con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])$/i.test(head);
}

module.exports = { CASE_BLIND, oneOf, switchOn, samePath, isDeviceName };
