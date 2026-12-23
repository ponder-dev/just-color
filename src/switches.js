'use strict';

/*
 * The open choices, in one place.
 *
 * Each one is a question the owner has not finally answered, built to a default
 * and left switchable so that whoever walks the tool can flip it without new
 * code. SWITCHES.md lists every one: the question, the options, why the default
 * is the default, how to flip it and which tests cover each side.
 *
 * Two of them are also a flag on the command line and a setting in the window
 * (the cast strength and the grain size). What is written here is only the
 * DEFAULT those start from; a flag or a setting wins over it for that run.
 *
 * Loadable two ways, like plan.js: a CommonJS module in node and a plain
 * <script> in the window, where it is JustColorSwitches. Nothing in it may
 * share a top level name with plan.js or preview.js.
 */
const justColorSwitches = {
  /*
   * How strongly the automatic grade corrects a colour cast.
   *   'gently'  about half of the estimate of the light: the default (decided
   *             2026-12-23), because a picture of one material, such as dry
   *             grass or a sunset, is moved far less when the estimate is
   *             wrong about it.
   *   'fully'   the whole estimate, which is already held back when the
   *             estimators disagree (cast.js).
   */
  castStrength: 'gently',

  /*
   * How big the film grain look may write.
   *   'capped'  the bitrate is limited (plan.GRAIN_CAP), so the file is a few
   *             times the source rather than about sixteen times.
   *   'full'    no limit: the same quality as every other export, and the
   *             size that comes with it.
   */
  grainSize: 'capped',

  /*
   * Whether the window offers the lossless control (in the Save tab). The
   * command line always has --lossless. Set to false to hide it from the
   * window again; a stored choice is then ignored rather than obeyed unseen.
   */
  windowLossless: true,
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = justColorSwitches;
} else if (typeof window !== 'undefined') {
  window.JustColorSwitches = justColorSwitches;
}
