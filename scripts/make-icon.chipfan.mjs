/*
 * Just Color's icon: a swatch fan.
 *
 * Round 1 was also a fan, and the fan was the part that worked: it is the only
 * non rectangular silhouette in the family and it survives a Dock row. What did
 * not work was the execution. It carried a card body, a hinge, a shadow stack
 * and six chips, and at 32 pixels all of that collapsed into texture. Round 2
 * keeps the gesture and throws away everything that was only visible at 512.
 * The old generator is kept beside this one as make-icon.round1.mjs and nothing
 * builds from it.
 *
 * Three chips, not six. Three is the smallest number that still reads as a fan
 * rather than as a pair of things, and at 16 pixels three fat wedges of clearly
 * different hue is exactly the amount of information that survives.
 *
 * The hues are house palette values and are chosen to be far apart in hue, not
 * merely different: coral, near white and yellow. Two chips of similar warmth
 * would grey into one shape at small sizes.
 *
 * The tile is the house superellipse, exponent 5, drawn at 824 inside 1024, and
 * its path is byte identical to the other tools' because that is the only
 * family check worth trusting.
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

const RIVET = { x: 470, y: 800 };
const CHIP = { w: 150, h: 430, r: 26 };
// Spread wide enough to be a fan rather than a stack, and no wider: at -42 the
// outer corner lands at x=127, and the art box starts at 100.
const CHIPS = [
  { angle: -42, fill: '#ff7a7a' },
  { angle: -6, fill: '#f4f4f8' },
  { angle: 30, fill: '#ffd93d' },
];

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

function chip({ angle, fill }) {
  const x = RIVET.x - CHIP.w / 2;
  const y = RIVET.y - CHIP.h;
  return `
    <g transform="rotate(${angle} ${RIVET.x} ${RIVET.y})">
      <rect x="${x}" y="${y}" width="${CHIP.w}" height="${CHIP.h}" rx="${CHIP.r}" fill="${fill}"/>
      <rect x="${x}" y="${y}" width="${CHIP.w}" height="${CHIP.r * 2}" rx="${CHIP.r}"
            fill="#ffffff" opacity="0.26"/>
    </g>`;
}

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${CANVAS}" height="${CANVAS}" viewBox="0 0 ${CANVAS} ${CANVAS}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0.35" y2="1">
      <stop offset="0" stop-color="${GRADIENT.from}"/>
      <stop offset="1" stop-color="${GRADIENT.to}"/>
    </linearGradient>
    <filter id="drop" x="-30%" y="-30%" width="160%" height="160%">
      <feDropShadow dx="0" dy="12" stdDeviation="15" flood-color="#0b0910" flood-opacity="0.30"/>
    </filter>
  </defs>

  <path d="${squirclePath(CANVAS / 2, CANVAS / 2, ART / 2, N)}" fill="url(#bg)"/>

  <g filter="url(#drop)">
    ${CHIPS.map(chip).join('')}
    <circle cx="${RIVET.x}" cy="${RIVET.y}" r="34" fill="#1b1b24"/>
    <circle cx="${RIVET.x}" cy="${RIVET.y}" r="13" fill="#f4f4f8"/>
  </g>
</svg>
`;

fs.writeFileSync(out, svg);
console.log(`build/icon.svg written, tile ${ART} inside ${CANVAS}, exponent ${N}`);
