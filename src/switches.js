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
   *   'fully'   a cast read off the picture's greys is neutralised, a mild
   *             deliberate warmth is left alone (plan.CAST_FLOOR and
   *             plan.CAST_FULL say where), and a picture with next to no grey
   *             keeps its colour.
   *   'gently'  the grade as it was before this switch: a cast is only moved a
   *             quarter of the way it needs to go.
   */
  castStrength: 'fully',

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
