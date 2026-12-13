// Generates build/icon.svg.
//
// The subject is a color fan deck: the hinged swatch fan a decorator carries,
// blades splayed out of a dark holder.
//
// Why that, out of everything a color tool could put on a tile.
//
//   It is an object with weight. You could pick one up and it would be heavy
//   at the hinge and light at the tips. The tool sheet asks for an object
//   rather than a pictogram, and a color wheel, an eyedropper and three
//   overlapping translucent squares are all pictograms, all borrowed, and all
//   already mean something else in every design application there is.
//
//   It is multicolored because that is what the object is, not because
//   colors were added to it. The sheet asks for more than one color and a
//   warm accent for the eye to land on; a fan deck arrives with both.
//
//   Its silhouette is not another horizontal rectangle. The three tools
//   already in the family are a photo card, a press and a clapperboard, and
//   in a Dock all three read as a wide block on a purple tile. A fan splaying
//   up and to the right is the one shape in the set that is not doing that,
//   which is what makes a row of four read as four rather than as three and a
//   near miss.
//
// Everything below is a parameter rather than a path string, for the same
// reason nothing else here is trapped in a binary: changing the house
// gradient, the tile exponent or the angle of a blade is an edit to a number.
//
//   node scripts/make-icon.mjs && electron scripts/icons.cjs && ./scripts/make-icns.sh

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const CANVAS = 1024;
const ART = 824;
const N = 5;

/*
 * The house gradient, shared with the PonderDev mark and with every other tool
 * icon. It is the one thing that makes a row of these read as a set rather
 * than as four apps that happen to be purple, so it is copied character for
 * character from the tool sheet and is not to be nudged.
 */
const GRADIENT = { from: '#6d8bff', to: '#8a5cf6' };

/*
 * The fan.
 *
 * Three blades and a holder, which is the whole budget. The sheet allows three
 * or four fat shapes because the icon has to survive 16 pixels in a Finder
 * list, and a fan deck is exactly the subject that tempts you past that: a
 * real one has thirty blades, and thirty blades at 16 pixels is a grey smudge
 * with a bite out of it.
 *
 * The blades are drawn as one rectangle each, rotated about a shared hinge, so
 * the spacing is one number rather than three sets of coordinates that have to
 * be kept in step.
 */
const HINGE = { x: 330, y: 748 };

const BLADE = { x: 292, y: 686, w: 452, h: 126, r: 63 };

/*
 * The angles and the colors, both settled by looking at this at 16 pixels
 * rather than by looking at it at 1024.
 *
 * The first attempt was three blades 26 degrees apart running steel, paper,
 * accent. At full size it was a fan. At 16 pixels the steel and the paper
 * merged into a single pale smudge, because near the hinge the gap between two
 * blades of a fan is narrower than a pixel whatever the angle is, and two
 * light greys either side of a gap that has vanished are one light grey. That
 * is the same fault Just Cut's first pass had, where four stripes averaged to
 * one grey diagonal.
 *
 * Two changes fixed it, and the second is the one that matters.
 *
 *   The fan opens wider, 33 degrees rather than 26, so the blades are apart
 *   for more of their length.
 *
 *   The values alternate. Paper, then steel, then the warm accent, so every
 *   adjacent pair is light against mid or mid against warm. Where the gap
 *   disappears the boundary is still a step in value, which means the object
 *   survives losing the very thing that was drawing it.
 *
 * The steel is darker than a first pass would pick for the same reason: a
 * silver that looks right beside white at 1024 is the same color as it at 16.
 */
const BLADES = [
  { angle: -78, fill: '#f4f4f8' },  // paper
  { angle: -45, fill: '#8e94a8' },  // steel
  { angle: -12, fill: '#ffd93d' },  // the warm accent, leading
];

/*
 * The holder the blades are riveted into.
 *
 * It is the only dark object here and it is doing two jobs. It is the part of
 * a fan deck you actually hold, so the thing reads as an object rather than as
 * three colored bars; and it is what keeps the silhouette from dissolving,
 * because three pale blades on a light purple tile have nothing anchoring
 * them. Just Cut learned the same lesson from the other direction: its slate
 * is dark and its stick is pale.
 */
const HOLDER = { x: 232, y: 664, w: 208, h: 170, r: 54 };

/*
 * The lit top edge on the holder: white at 18 percent, fading to nothing over
 * the depth below. A flat band of it reads as a paler lid bolted on, because a
 * hard bottom line is a thing light does not have. Fading keeps the prescribed
 * 18 at the lip, where the eye reads the edge, and lets it go.
 */
const LIT = { depth: 40, color: '#ffffff', opacity: 0.18 };

/*
 * The shadow under the whole fan.
 *
 * Kept small on purpose. Just Cut's first pass inherited a shadow wider than
 * the margin of tile around the artwork, so at 16 pixels it filled the gap
 * between the object and the edge and cost the silhouette exactly the
 * definition that margin had been bought to give it.
 */
const SHADOW = { dy: 10, blur: 14, color: '#140d38', opacity: 0.3 };

/*
 * Sizing and centring.
 *
 * The fan is laid out around its hinge rather than around the middle of the
 * canvas, so it has to be measured and moved rather than assumed to be
 * centred. The bounding box below is computed from the geometry above, so
 * changing an angle or a blade length recentres the artwork instead of leaving
 * it leaning.
 *
 * SPAN is how much of the tile the artwork is allowed to take. Just JPEG's
 * card spans about 60 percent and Just Fits' press about 68. Anything larger
 * runs the object into the corners and leaves no blue between it and the edge,
 * which is what loses the outline at 16 pixels.
 */
const SPAN = 0.66;

const rad = (deg) => (deg * Math.PI) / 180;

/** A point rotated about the hinge. */
function turn(x, y, angle) {
  const c = Math.cos(rad(angle));
  const s = Math.sin(rad(angle));
  const dx = x - HINGE.x;
  const dy = y - HINGE.y;
  return [HINGE.x + dx * c - dy * s, HINGE.y + dx * s + dy * c];
}

/** Every corner of everything drawn, so the artwork can be measured. */
function corners() {
  const points = [
    [HOLDER.x, HOLDER.y],
    [HOLDER.x + HOLDER.w, HOLDER.y],
    [HOLDER.x, HOLDER.y + HOLDER.h],
    [HOLDER.x + HOLDER.w, HOLDER.y + HOLDER.h],
  ];
  for (const blade of BLADES) {
    for (const [x, y] of [
      [BLADE.x, BLADE.y],
      [BLADE.x + BLADE.w, BLADE.y],
      [BLADE.x, BLADE.y + BLADE.h],
      [BLADE.x + BLADE.w, BLADE.y + BLADE.h],
    ]) points.push(turn(x, y, blade.angle));
  }
  return points;
}

const box = (() => {
  const points = corners();
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  return { minX, maxX, minY, maxY, w: maxX - minX, h: maxY - minY };
})();

const SCALE = (ART * SPAN) / Math.max(box.w, box.h);
const CENTRE = { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 };

/** Superellipse |x/a|^n + |y/b|^n = 1, sampled densely enough to look smooth. */
function squirclePath(cx, cy, radius, exponent, steps = 720) {
  const points = [];
  for (let i = 0; i < steps; i++) {
    const t = (i / steps) * 2 * Math.PI;
    const cos = Math.cos(t);
    const sin = Math.sin(t);
    const x = cx + radius * Math.sign(cos) * Math.abs(cos) ** (2 / exponent);
    const y = cy + radius * Math.sign(sin) * Math.abs(sin) ** (2 / exponent);
    points.push(`${x.toFixed(2)},${y.toFixed(2)}`);
  }
  return `M${points.join('L')}Z`;
}

const blades = BLADES
  .map((b) => `<g transform="rotate(${b.angle} ${HINGE.x} ${HINGE.y})">` +
    `<rect x="${BLADE.x}" y="${BLADE.y}" width="${BLADE.w}" height="${BLADE.h}" ` +
    `rx="${BLADE.r}" fill="${b.fill}"/></g>`)
  .join('\n    ');

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${CANVAS}" height="${CANVAS}" viewBox="0 0 ${CANVAS} ${CANVAS}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0.35" y2="1">
      <stop offset="0" stop-color="${GRADIENT.from}"/>
      <stop offset="1" stop-color="${GRADIENT.to}"/>
    </linearGradient>
    <!-- The holder is the only genuinely dark object here. It gets a gradient
         of its own so it has a direction of light rather than being a hole cut
         in the tile. -->
    <linearGradient id="holder" x1="0" y1="0" x2="0.3" y2="1">
      <stop offset="0" stop-color="#3a3a47"/>
      <stop offset="1" stop-color="#1b1b24"/>
    </linearGradient>
    <linearGradient id="lit" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${LIT.color}" stop-opacity="${LIT.opacity}"/>
      <stop offset="1" stop-color="${LIT.color}" stop-opacity="0"/>
    </linearGradient>
    <filter id="drop" x="-30%" y="-30%" width="160%" height="160%">
      <feDropShadow dx="0" dy="${SHADOW.dy}" stdDeviation="${SHADOW.blur}" flood-color="${SHADOW.color}" flood-opacity="${SHADOW.opacity}"/>
    </filter>
    <!-- Keeps the lit edge inside the holder's rounded corners. -->
    <clipPath id="holderClip">
      <rect x="${HOLDER.x}" y="${HOLDER.y}" width="${HOLDER.w}" height="${HOLDER.h}" rx="${HOLDER.r}"/>
    </clipPath>
  </defs>

  <path d="${squirclePath(CANVAS / 2, CANVAS / 2, ART / 2, N)}" fill="url(#bg)"/>

  <g transform="translate(${CANVAS / 2} ${CANVAS / 2}) scale(${SCALE.toFixed(6)}) translate(${(-CENTRE.x).toFixed(2)} ${(-CENTRE.y).toFixed(2)})" filter="url(#drop)">
    <!-- Blades first, so the holder covers the ends they are riveted through
         and the fan reads as one object rather than as bars laid on a block. -->
    ${blades}

    <rect x="${HOLDER.x}" y="${HOLDER.y}" width="${HOLDER.w}" height="${HOLDER.h}" rx="${HOLDER.r}" fill="url(#holder)"/>
    <g clip-path="url(#holderClip)">
      <rect x="${HOLDER.x}" y="${HOLDER.y}" width="${HOLDER.w}" height="${LIT.depth}" fill="url(#lit)"/>
    </g>
  </g>
</svg>
`;

await fs.mkdir(path.join(root, 'build'), { recursive: true });
await fs.writeFile(path.join(root, 'build/icon.svg'), svg);
console.log(`build/icon.svg written, artwork ${Math.round(box.w * SCALE)} by ${Math.round(box.h * SCALE)} inside a ${ART} tile`);
