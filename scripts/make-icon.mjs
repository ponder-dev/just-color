/*
 * Just Color's icon: three strips of film, zigzagged, one ungraded and two
 * graded.
 *
 * This file is the bench for the shared film part. Once the film reads right
 * here it gets promoted into Just Cut and Just Overlay unchanged.
 *
 * Round 5. Round 4 read as a calendar, and the cause was the perforations. It
 * put one large hole per frame, three to a strip, which is a row of punched
 * dots with rectangles between them. Real film does not look like that. Its
 * perforations are small, regular, tight together and hard against the edge, so
 * they form a RAIL rather than a row of holes, and the rail is the thing the eye
 * uses to say film. Three per frame at a 70 pitch instead of one at 210.
 *
 * The rail also fails correctly. At 32 pixels each perforation is about one
 * pixel and the run of them blurs into a light line down each edge, which still
 * reads as film. A large hole at that size is one grey dot that reads as damage.
 *
 * Round 4 also had a comment claiming sprockets down one edge while the code
 * asked for both. The code was right for a horizontal strip and the comment was
 * left over from the vertical fan two rounds earlier. Removed rather than
 * "fixed", because a comment that describes an older version of the drawing is
 * worse than no comment.
 *
 * The middle strip tilts against the other two so the stack zigzags instead of
 * leaning. Three strips all at the same angle is a pile sliding off a table.
 *
 * Round 6 shrinks it. Round 5 ran the strips nearly edge to edge, about 78
 * percent of the art box across and 75 down, which crowds the tile and makes
 * the mark feel bigger than every sibling. Now 68 by 71. Note that the
 * perforation lane did NOT shrink with the rest: the strip lost 16 percent of
 * its height while the perforation only went 32 to 28, because a perforation
 * below about 1 pixel at 32 stops forming a rail and starts being noise. The
 * frame band absorbed the difference instead.
 *
 * The top strip is the base grey, the same #565a6d Just Cut and Just Overlay
 * carry, so there is an ungraded reference to compare the other two against.
 * That is what makes the mark say grading rather than merely colored things.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, '..', 'build', 'icon.svg');

const CANVAS = 1024;
const ART = 824;          // filling the canvas makes it look oversized in the Dock
const N = 5;              // about what macOS uses; a circular arc reads as wrong
const GRADIENT = { from: '#6d8bff', to: '#8a5cf6' };


function squirclePath(cx, cy, radius, exponent, steps = 720) {
  const pts = [];
  for (let i = 0; i < steps; i++) {
    const t = (i / steps) * 2 * Math.PI;
    const c = Math.cos(t), s = Math.sin(t);
    const x = cx + radius * Math.sign(c) * Math.abs(c) ** (2 / exponent);
    const y = cy + radius * Math.sign(s) * Math.abs(s) ** (2 / exponent);
    pts.push(`${x.toFixed(2)},${y.toFixed(2)}`);
  }
  return 'M' + pts.join('L') + 'Z';
}

// The shared film part. Settled on Just Color 2026-08-28.
//
// Everything is a RATIO of the frame pitch, not a fixed size. That is the
// difference between the part being shared and the part being one drawing: a
// tool picks how close it stands to the film, and the proportions come out the
// same. Just Color reads a stack from a distance at pitch 180; Just Overlay
// stands close at pitch 340. Both are the same stock.
//
// The fractions are exact at 180, which is where they were tuned, so Just Color
// renders identically before and after this was made proportional.
const FILM_R = {
  frameGap: 1 / 20, frameR: 1 / 45,
  perfStep: 1 / 3, perfW: 1 / 6, perfH: 7 / 45, perfR: 7 / 180,
  inset: 1 / 15,     // strip edge to perforation. Hard against it, like real stock.
  gutter: 1 / 18,    // perforation to frame band
  r: 1 / 9,          // strip corner
};
const FILM_BASE = '#565a6d';   // ungraded frame grey, shared across the video tools

function film(step) {
  const f = { step, base: FILM_BASE };
  for (const k in FILM_R) f[k] = FILM_R[k] * step;
  return f;
}

// fit:  whole cells centred inside the strip, nothing cut. A strip seen whole.
// zoom: one cell centred and the rest running off both ends, clipped by the
//       strip. A strip seen close, which is the only way to get one full frame
//       with partials either side.
// pin:  cells tiled from an absolute origin regardless of where the strip
//       starts. Just Cut needs this: its film is one strip severed in two, and
//       the halves only read as one cut frame if both are laid out on the same
//       grid rather than each centring its own.
function cells(from, along, pitch, mode, origin) {
  if (mode === 'pin') {
    const first = Math.floor((from - origin) / pitch) - 1;
    const n = Math.ceil(along / pitch) + 3;
    return Array.from({ length: n }, (_, i) => origin + (first + i) * pitch)
      .filter(at => at + pitch > from && at < from + along);
  }
  if (mode === 'fit') {
    const n = Math.floor(along / pitch);
    const start = from + (along - n * pitch) / 2;
    return Array.from({ length: n }, (_, i) => start + i * pitch);
  }
  const mid = from + along / 2;
  const n = Math.ceil(along / pitch) + 2;
  const start = mid - pitch / 2 - Math.ceil(n / 2) * pitch;
  return Array.from({ length: n * 2 + 1 }, (_, i) => start + i * pitch)
    .filter(at => at + pitch > from && at < from + along);
}

function strip(F, x, y, w, h, { frameFill = FILM_BASE, mode = 'fit', origin = 0, id = 's', under = '' } = {}) {
  const lane = F.inset + F.perfH + F.gutter;
  const perfs = cells(x, w, F.perfStep, mode, origin).map(at => {
    const px = (at + F.perfStep / 2 - F.perfW / 2).toFixed(1);
    // A perforation is a HOLE, so it must not tint toward the material around it. At
    // opacity 0.95 five percent of the film body showed through, and the body ramps from
    // #383842 at the top to #1c1c26 at the bottom, so the top row rendered 229,231,236
    // and the bottom row 227,229,235. Two levels, present in every film icon, and it
    // reads as the two rails being different shades of white. Fully opaque now.
    //
    // This moves off the tool sheet's stated "sprockets #eef0f6 at 95 percent". The
    // sheet's film numbers are already on its known drift list for a separate reason,
    // and this is the same section.
    return `<rect x="${px}" y="${(y + F.inset).toFixed(1)}" width="${F.perfW.toFixed(1)}" height="${F.perfH.toFixed(1)}" rx="${F.perfR.toFixed(1)}" fill="#eef0f6"/>`
         + `<rect x="${px}" y="${(y + h - F.inset - F.perfH).toFixed(1)}" width="${F.perfW.toFixed(1)}" height="${F.perfH.toFixed(1)}" rx="${F.perfR.toFixed(1)}" fill="#eef0f6"/>`;
  }).join('');
  const fh = h - lane * 2;
  const band = frameFill ? cells(x, w, F.step, mode, origin).map(at =>
    `<rect x="${(at + F.frameGap / 2).toFixed(1)}" y="${(y + lane).toFixed(1)}" `
    + `width="${(F.step - F.frameGap).toFixed(1)}" height="${fh.toFixed(1)}" rx="${F.frameR.toFixed(1)}" fill="${frameFill}"/>`).join('') : '';
  return `<defs><clipPath id="c${id}"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${F.r.toFixed(1)}"/></clipPath></defs>`
       + `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${F.r.toFixed(1)}" fill="url(#film)"/>`
       + `<g clip-path="url(#c${id})">${band}${under}`
       // No lit top edge. It was a hard 14 unit band of #ffffff at 18 percent, which on a
       // bright surface reads as a highlight and on this one did not: film body is 50,50,61
       // and the band rendered 86,86,96, a 36 level step across 12 units, so it read as an
       // extra line of light grey laid on top of the strip rather than as light on its edge.
       // The same instrument had to be feathered on Just Zip's pull for the same reason,
       // dark material being the thing both have in common. Feathering was the alternative
       // here too; the strip is dark all the way to its edge on purpose instead.
       + `${perfs}</g>`;
}
const F = film(180);

const STRIP = { w: 540, h: 200 };
// 160 apart on a 200 tall strip is a 40 unit overlap, and the middle one leans
// the other way so the stack reads as a Z rather than as a slide. Rows are
// placed off 512 so the stack is centred on the tile rather than eyeballed.
const ROWS = [
  { x: 242, y: 252, tilt: -7, fill: 'url(#grey)', id: 'a' },
  { x: 236, y: 412, tilt: 7, fill: 'url(#red)', id: 'b' },
  { x: 242, y: 572, tilt: -7, fill: 'url(#accent)', id: 'c' },
];

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${CANVAS}" height="${CANVAS}" viewBox="0 0 ${CANVAS} ${CANVAS}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0.35" y2="1">
      <stop offset="0" stop-color="${GRADIENT.from}"/><stop offset="1" stop-color="${GRADIENT.to}"/>
    </linearGradient>
    <!-- Diagonal, not straight down. Both stops, same two sheet values, but the ramp now
         runs corner to corner instead of top to bottom. Straight down, the full range
         fell across the strip's 298 units of height, so the top perforation rail
         rendered 56,56,69 and the bottom 28,28,38: one surface reading as two
         materials, in every film icon in the family. Across the diagonal the vertical
         component is about 42 percent of the ramp, so the two rails are lit by the
         same light instead of by opposite ends of it. -->
    <linearGradient id="film" x1="0" y1="0" x2="2" y2="1">
      <stop offset="0" stop-color="#3b3b47"/><stop offset="1" stop-color="#1b1b23"/>
    </linearGradient>
    <!-- The accent block as the sheet declares it, both stops. Filling with the
         deep stop alone measured 57.9% mean lightness against 64.0 for Just
         Overlay and 63.0 for Just Fits, which is why this strip read darker
         than the same colour elsewhere: it was half a surface. -->
    <linearGradient id="accent" x1="0" y1="0" x2="0.2" y2="1">
      <stop offset="0" stop-color="#ffd166"/><stop offset="1" stop-color="#f0a93c"/>
    </linearGradient>
    <linearGradient id="red" x1="0" y1="0" x2="0.2" y2="1">
      <stop offset="0" stop-color="#f45c62"/><stop offset="1" stop-color="#e0384f"/>
    </linearGradient>
    <linearGradient id="grey" x1="0" y1="0" x2="0.2" y2="1">
      <stop offset="0" stop-color="#6f748c"/><stop offset="1" stop-color="#565a6d"/>
    </linearGradient>
    <filter id="drop" x="-30%" y="-30%" width="160%" height="160%">
      <feDropShadow dx="0" dy="12" stdDeviation="15" flood-color="#0b0910" flood-opacity="0.30"/>
    </filter>
  </defs>

  <path d="${squirclePath(CANVAS / 2, CANVAS / 2, ART / 2, N)}" fill="url(#bg)"/>

  <g filter="url(#drop)">
    ${ROWS.map(r => `<g transform="rotate(${r.tilt} ${r.x + STRIP.w / 2} ${r.y + STRIP.h / 2})">`
      + strip(F, r.x, r.y, STRIP.w, STRIP.h, { frameFill: r.fill, id: r.id }) + '</g>').join('')}
  </g>
</svg>
`;

fs.writeFileSync(out, svg);
console.log(`build/icon.svg written, tile ${ART} inside ${CANVAS}, exponent ${N}`);
