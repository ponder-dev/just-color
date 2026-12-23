'use strict';

/*
 * What colour is the light?
 *
 * Frames in, one diagonal correction out. No dependencies, no files, no state.
 *
 * Three estimators that need no training look at every frame:
 *
 *   shades of grey   Finlayson and Trezzi, "Shades of Gray and Colour
 *                    Constancy", 2004. A Minkowski mean of the pixels, p = 6.
 *   grey edge        van de Weijer, Gevers and Gijsenij, "Edge-Based Color
 *                    Constancy", 2007. The same mean of the first derivative.
 *   bright and dark  Cheng, Prasad and Brown, "Illuminant estimation for color
 *                    constancy: why spatial-domain methods work and the role
 *                    of the color distribution", 2014. The first principal
 *                    direction of the pixels at the two ends of the mean.
 *
 * Their median in log chroma is split into a warm or cool shift along the
 * locus of real lights (blackbody, then daylight) and a green or magenta offset
 * across it, and each part of the correction is weakened by how little it can
 * be trusted:
 * w = x / (1 + x), x = (shift^2 / (tau^2 + sigma^2))^p
 * times how varied the picture's colours are, so a large shift that the
 * estimates agree on is taken out nearly whole, and a small or disputed one,
 * or one read off a single material, is mostly left. There is no threshold that
 * switches anything on or off.
 *
 * All illuminants and gains here are in linear light, red green blue, with the
 * sRGB curve undone. toSliders is the one place that goes back to encoded
 * values, because that is what the window's mixer multiplies.
 */

const { RESPONSE } = require('./plan.js');

// ---------- constants ----------

// Set on one fixed half of the benchmark's published pictures; the other half
// and the everyday photographs are only scored (bench/expected.json holds the
// figures these values give).
const TAU = 0.323; // a shift this long (log chroma) is half believed when nothing else casts doubt
const CERTAINTY_POWER = 1.56; // how sharply belief rises with the shift against the doubt
const SPREAD_WEIGHT = 1.1; // how much the estimates' disagreement counts in sigma squared
const OFF_LOCUS_WEIGHT = 5.75; // how much distance off the locus counts in sigma
const VARIETY_HALF = 0.101; // colour variety at which a picture is half believed
const TINT_LIMIT = 0.117; // t0: an offset off the locus is kept up to about half this
const TINT_TAU = 0.121; // an offset this long is half believed when the estimates agree
const TINT_SPREAD_WEIGHT = 1.1; // how much their disagreement counts against the offset
const KNEE = 2.12; // soft limit of the linear log gain, far beyond a 2700 K correction

// From the papers.
const MINKOWSKI_P = 6; // Finlayson and Trezzi 2004; van de Weijer et al. 2007
const EDGE_SIGMA = 1; // Gaussian derivative, in pixels
const EXTREME_SHARE = 0.035; // Cheng et al. 2014: 3.5% at each end

// Chosen by reasoning, not fitted to any picture.
const CAP_FROM = 0.01; // the level a channel is eased down to: the mean of the pixels
const CAP_TO = 0.05; // ranked between these shares from the top
const EXTREME_SOFT = 0.01; // the 3.5% edge is a ramp this far either side
const TRIM_FROM = 0.02; // variety leaves out the pixels farthest from the average,
const TRIM_TO = 0.04; // as a ramp between these shares
const CHROMA_FLOOR = 0.005; // added to each linear channel so dark pixels do not swing log chroma
const DARKEST_SHARE = 0.02; // darkest 2% by luminance ...
const DARKEST_SOFT = 0.01; // ... as a ramp from 1% to 3%
const CLIP_FULL = 235; // largest channel: counts fully up to here
const CLIP_NONE = 254; // and not at all from here
const BLACK_NONE = 4; // largest channel: too dark to carry a colour
const BLACK_FULL = 20; // counts fully from here
const EDGE_FLOOR = 0.002; // linear edge strength at which grey edge is half trusted
const EDGE_SHARE = 0.1; // share of the pixels free for edges at which it is half trusted
const PIXELS_NONE = 100; // surviving pixels in the clip: nothing below this
const PIXELS_FULL = 1000; // full say from this many
const FRAME_PIXELS = 500; // a frame with this many has half weight in the median
const MEDIAN_SOFT = 0.05; // rounds the corner of the median, log chroma
const ENCODING_GAMMA = 2.2; // a linear gain g is g^(1/2.2) on encoded values
const SLIDER_STRAIGHT = 0.8; // sliders are exact up to here, then ease to the end

// ---------- small helpers ----------

const LINEAR = new Float64Array(256);
for (let i = 0; i < 256; i += 1) {
  const c = i / 255;
  LINEAR[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function smoothstep(from, to, x) {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

const NEUTRAL = () => Array(3).fill(1 / Math.sqrt(3));

/** Unit length, or neutral when there is nothing to normalise. */
function unit(v) {
  const n = Math.hypot(v[0], v[1], v[2]);
  return n > 1e-12 ? [v[0] / n, v[1] / n, v[2] / n] : NEUTRAL();
}

/** An illuminant as (log r/g, log b/g). The floor keeps a missing channel finite. */
function logChroma(v) {
  const e = 1e-4;
  return [Math.log((v[0] + e) / (v[1] + e)), Math.log((v[2] + e) / (v[1] + e))];
}

/*
 * A weighted median that moves smoothly with both the values and the weights:
 * the point where the pull from either side balances, each pull being
 * (x - v) / sqrt((x - v)^2 + soft^2). Found by bisection.
 */
function softMedian(values, weights) {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < values.length; i += 1) {
    if (weights[i] > 0) {
      lo = Math.min(lo, values[i]);
      hi = Math.max(hi, values[i]);
    }
  }
  if (lo > hi) return 0;
  for (let k = 0; k < 50; k += 1) {
    const x = (lo + hi) / 2;
    let pull = 0;
    for (let i = 0; i < values.length; i += 1) {
      const d = x - values[i];
      pull += weights[i] * d / Math.hypot(d, MEDIAN_SOFT);
    }
    if (pull > 0) hi = x; else lo = x;
  }
  return (lo + hi) / 2;
}

const medianPoint = (points, weights) => [0, 1].map((k) => softMedian(points.map((p) => p[k]), weights));

/*
 * Walk the pixels from the smallest value to the largest, by weight, and hand
 * each the average of `ramp` over the share of the total it covers. Pixels
 * with equal values share one stretch, so their order cannot matter. The
 * result is indexed like the input.
 */
function byRank(values, weights, ramp) {
  const order = new Uint32Array(values.length);
  let n = 0;
  let total = 0;
  for (let i = 0; i < values.length; i += 1) {
    if (weights[i] > 0) {
      order[n] = i;
      n += 1;
      total += weights[i];
    }
  }
  const sorted = order.subarray(0, n).sort((a, b) => values[a] - values[b]);
  const out = new Float64Array(values.length);
  let done = 0;
  for (let i = 0; i < n;) {
    let j = i;
    let mass = 0;
    while (j < n && values[sorted[j]] === values[sorted[i]]) {
      mass += weights[sorted[j]];
      j += 1;
    }
    const share = (ramp(done + mass, total) - ramp(done, total)) / mass;
    for (; i < j; i += 1) out[sorted[i]] = share;
    done += mass;
  }
  return out;
}

/** The integral, from 0 to m, of a ramp rising over [from, to] of the total. */
function risen(m, from, to) {
  if (m <= from) return 0;
  if (m >= to) return (to - from) / 2 + (m - to);
  return (m - from) ** 2 / (2 * (to - from));
}

// ---------- one frame ----------

/*
 * The sixth power lets a few dozen bright pixels outweigh a whole picture in
 * the channel the light is short of: a sign, a lamp, a screen. So each channel
 * is eased down to where its brightest few pixels in a hundred already are.
 * Those below are all but untouched, none ends above that level, and a cast
 * moves the level with the pixels, so it is read as before.
 */
function capBright(channel, k, rgb, weight, pixels) {
  const count = new Float64Array(256);
  for (let i = 0; i < weight.length; i += 1) count[rgb[i * 3 + k]] += weight[i];
  // The level: the mean of the pixels ranked between CAP_FROM and CAP_TO from
  // the top, which moves smoothly as pixels change, gap in the values or not.
  const from = CAP_FROM * pixels;
  const to = CAP_TO * pixels;
  let ranked = 0;
  let sum = 0;
  for (let code = 255; code >= 0 && ranked < to; code -= 1) {
    const inside = Math.min(to, ranked + count[code]) - Math.max(from, ranked);
    if (inside > 0) sum += inside * LINEAR[code];
    ranked += count[code];
  }
  const top = sum / Math.max(1e-30, to - from);
  // With next to none of this colour in the picture the level is near zero and
  // so is what the few pixels that have it are eased to: no special case at zero.
  for (let i = 0; i < channel.length; i += 1) {
    const value = channel[i];
    if (value > 0) channel[i] = top > 0 ? value / (1 + (value / top) ** 8) ** (1 / 8) : 0;
  }
}

/** Linear channels, and how much each pixel counts before looking at rank. */
function prepare({ width, height, rgb }) {
  const size = width * height;
  const channels = [new Float64Array(size), new Float64Array(size), new Float64Array(size)];
  const unclipped = new Float64Array(size);
  const lit = new Float64Array(size);
  const luma = new Float64Array(size);
  for (let i = 0; i < size; i += 1) {
    const r = rgb[i * 3];
    const g = rgb[i * 3 + 1];
    const b = rgb[i * 3 + 2];
    channels[0][i] = LINEAR[r];
    channels[1][i] = LINEAR[g];
    channels[2][i] = LINEAR[b];
    luma[i] = 0.2126 * LINEAR[r] + 0.7152 * LINEAR[g] + 0.0722 * LINEAR[b];
    const top = Math.max(r, g, b);
    unclipped[i] = 1 - smoothstep(CLIP_FULL, CLIP_NONE, top);
    lit[i] = unclipped[i] * smoothstep(BLACK_NONE, BLACK_FULL, top);
  }
  // Drop the darkest share of what is left.
  const from = DARKEST_SHARE - DARKEST_SOFT;
  const to = DARKEST_SHARE + DARKEST_SOFT;
  const above = byRank(luma, lit, (m, total) => risen(m, from * total, to * total));
  const weight = new Float64Array(size);
  let pixels = 0;
  for (let i = 0; i < size; i += 1) {
    weight[i] = lit[i] * above[i];
    pixels += weight[i];
  }
  for (let k = 0; k < 3; k += 1) capBright(channels[k], k, rgb, weight, pixels);
  return { width, height, channels, unclipped, weight, pixels };
}

/*
 * In the two Minkowski means a partly counted pixel has its value scaled, not
 * its share of the sum. The sixth power lets one bright pixel outweigh
 * thousands, so a share of a few hundredths would still decide the answer and
 * then vanish in one step.
 */
function shadesOfGrey({ channels, weight }) {
  return unit(channels.map((c) => {
    let sum = 0;
    let n = 0;
    for (let i = 0; i < c.length; i += 1) {
      sum += (weight[i] * c[i]) ** MINKOWSKI_P;
      n += weight[i];
    }
    return n > 0 ? (sum / n) ** (1 / MINKOWSKI_P) : 0;
  }));
}

/** Convolve along x (dx, dy = 1, 0) or y (0, 1), repeating the border. */
function convolve(src, width, height, kernel, dx, dy) {
  const out = new Float64Array(src.length);
  const reach = (kernel.length - 1) / 2;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let sum = 0;
      for (let k = -reach; k <= reach; k += 1) {
        const xx = Math.min(width - 1, Math.max(0, x + k * dx));
        const yy = Math.min(height - 1, Math.max(0, y + k * dy));
        sum += kernel[k + reach] * src[yy * width + xx];
      }
      out[y * width + x] = sum;
    }
  }
  return out;
}

function gaussianKernels(sigma) {
  const reach = Math.ceil(3 * sigma);
  const smooth = [];
  const slope = [];
  for (let k = -reach; k <= reach; k += 1) {
    const g = Math.exp(-(k * k) / (2 * sigma * sigma));
    smooth.push(g);
    slope.push(k * g);
  }
  const area = smooth.reduce((a, b) => a + b, 0);
  const lever = slope.reduce((a, v, i) => a + v * (i - reach), 0);
  return { smooth: smooth.map((v) => v / area), slope: slope.map((v) => v / lever) };
}

const EDGE_KERNELS = gaussianKernels(EDGE_SIGMA);

/** Returns the estimate and how far there were edges to read it from. */
function greyEdge({ width, height, channels, unclipped, weight, pixels }) {
  // The edge of a clipped patch is not an edge of the scene, so a pixel counts
  // for no more than the most clipped pixel within two of it.
  const near = [1 / 5, 1 / 5, 1 / 5, 1 / 5, 1 / 5];
  let safe = unclipped;
  for (const [dx, dy] of [[1, 0], [0, 1]]) {
    const next = new Float64Array(safe.length);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        let least = 1;
        for (let k = 0; k < near.length; k += 1) {
          const xx = Math.min(width - 1, Math.max(0, x + (k - 2) * dx));
          const yy = Math.min(height - 1, Math.max(0, y + (k - 2) * dy));
          least = Math.min(least, safe[yy * width + xx]);
        }
        next[y * width + x] = least;
      }
    }
    safe = next;
  }
  const { smooth, slope } = EDGE_KERNELS;
  let free = 0;
  for (let i = 0; i < safe.length; i += 1) free += weight[i] * safe[i];
  const share = pixels > 0 ? free / pixels : 0;
  const strength = channels.map((c) => {
    const gx = convolve(convolve(c, width, height, slope, 1, 0), width, height, smooth, 0, 1);
    const gy = convolve(convolve(c, width, height, smooth, 1, 0), width, height, slope, 0, 1);
    let sum = 0;
    for (let i = 0; i < c.length; i += 1) {
      const w = weight[i] * safe[i];
      // The sixth power of the gradient's length, without the square root.
      sum += (w * w * (gx[i] * gx[i] + gy[i] * gy[i])) ** (MINKOWSKI_P / 2);
    }
    return free > 0 ? (sum / free) ** (1 / MINKOWSKI_P) : 0;
  });
  const e = Math.hypot(...strength);
  const strong = (e * e) / (e * e + EDGE_FLOOR * EDGE_FLOOR);
  return { light: unit(strength), trust: strong * (share / (share + EDGE_SHARE)) };
}

function brightAndDark({ channels, weight }) {
  const [r, g, b] = channels;
  const mean = [0, 0, 0];
  for (let i = 0; i < r.length; i += 1) {
    mean[0] += weight[i] * r[i];
    mean[1] += weight[i] * g[i];
    mean[2] += weight[i] * b[i];
  }
  const along = unit(mean);
  const distance = new Float64Array(r.length);
  for (let i = 0; i < r.length; i += 1) distance[i] = r[i] * along[0] + g[i] * along[1] + b[i] * along[2];
  const from = EXTREME_SHARE - EXTREME_SOFT;
  const to = EXTREME_SHARE + EXTREME_SOFT;
  const ends = byRank(distance, weight, (m, total) => {
    const dark = m - risen(m, from * total, to * total);
    const bright = risen(m, (1 - to) * total, (1 - from) * total);
    return dark + bright;
  });
  // The second moment matrix, not centred, as in the authors' own code.
  const s = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < r.length; i += 1) {
    const w = weight[i] * ends[i];
    if (w <= 0) continue;
    const v = [r[i], g[i], b[i]];
    for (let j = 0; j < 3; j += 1) {
      for (let k = 0; k < 3; k += 1) s[j][k] += w * v[j] * v[k];
    }
  }
  // Power iteration. Nothing in the matrix is negative, so neither is the
  // direction it settles on: no sign to choose.
  let v = along;
  for (let n = 0; n < 60; n += 1) {
    const next = s.map((row) => row[0] * v[0] + row[1] * v[1] + row[2] * v[2]);
    if (!(Math.hypot(...next) > 1e-12)) break;
    v = unit(next);
  }
  return v;
}

/*
 * How varied the colours are, in their least varied direction: the smaller
 * standard deviation of the pixels' log chroma. A cast moves every pixel
 * alike, so it leaves this as it was. A picture of one material (dry grass,
 * turf, skin close up, open sky) varies along one line at most and scores low,
 * and there its average colour says little about the light.
 *
 * The pixels farthest from the average are left out, so that a small bright
 * thing in front of one material does not make it look like many.
 */
function variety({ channels, weight, pixels }) {
  if (!(pixels > 0)) return 0;
  const [r, g, b] = channels;
  const u = new Float64Array(r.length);
  const v = new Float64Array(r.length);
  let mu = 0;
  let mv = 0;
  for (let i = 0; i < r.length; i += 1) {
    u[i] = Math.log((r[i] + CHROMA_FLOOR) / (g[i] + CHROMA_FLOOR));
    v[i] = Math.log((b[i] + CHROMA_FLOOR) / (g[i] + CHROMA_FLOOR));
    mu += weight[i] * u[i];
    mv += weight[i] * v[i];
  }
  mu /= pixels;
  mv /= pixels;
  const away = new Float64Array(r.length);
  for (let i = 0; i < r.length; i += 1) away[i] = Math.hypot(u[i] - mu, v[i] - mv);
  const kept = byRank(away, weight, (m, total) => m - risen(m, (1 - TRIM_TO) * total, (1 - TRIM_FROM) * total));
  let n = 0;
  let x = 0;
  let y = 0;
  let xx = 0;
  let yy = 0;
  let xy = 0;
  for (let i = 0; i < r.length; i += 1) {
    const w = weight[i] * kept[i];
    n += w;
    x += w * u[i];
    y += w * v[i];
    xx += w * u[i] * u[i];
    yy += w * v[i] * v[i];
    xy += w * u[i] * v[i];
  }
  if (!(n > 0)) return 0;
  x /= n;
  y /= n;
  const a = xx / n - x * x;
  const c = yy / n - y * y;
  const smaller = (a + c) / 2 - Math.hypot((a - c) / 2, xy / n - x * y);
  return Math.sqrt(Math.max(0, smaller));
}

/*
 * The three estimates of one frame, as unit vectors in linear RGB. A frame
 * with nothing to read gives neutral. `edges` (0 to 1) says how far grey edge
 * had edges to work from, `variety` how much the colours of the pixels differ
 * from one another, and `pixels` how much of the frame survived.
 *
 * A frame stretched by the levels carries its pixels as recorded, and the
 * variety is read there. Taking a black point off is not the same for every
 * colour: it turns the shading of one material into differences of hue.
 */
function estimateFrame(frame) {
  const f = prepare(frame);
  const edge = greyEdge(f);
  return {
    shadesOfGrey: shadesOfGrey(f),
    greyEdge: edge.light,
    cheng: brightAndDark(f),
    edges: edge.trust,
    variety: variety(frame.recorded ? prepare({ ...frame, rgb: frame.recorded }) : f),
    pixels: f.pixels,
  };
}

// ---------- the locus of real lights ----------

/*
 * Lamps and flames lie on the Planckian locus; daylight runs a little to the
 * green of it. So the locus used here is the Planckian one up to 4000 K, the
 * CIE daylight locus from 5500 K, and a smooth blend between, which puts white
 * daylight (D65, the sRGB white) on neutral.
 *
 * Planckian chromaticities are the cubic spline of Kang et al. (2002), daylight
 * ones the CIE formulae. Points are in log chroma of linear sRGB, evenly spaced
 * in reciprocal temperature. Below about 2000 K the light has hardly any blue
 * in sRGB, so blue is held above a small floor.
 */
function planckian(t) {
  const x = t <= 4000
    ? -0.2661239e9 / t ** 3 - 0.2343589e6 / t ** 2 + 0.8776956e3 / t + 0.17991
    : -3.0258469e9 / t ** 3 + 2.1070379e6 / t ** 2 + 0.2226347e3 / t + 0.24039;
  if (t <= 2222) return [x, -1.1063814 * x ** 3 - 1.3481102 * x ** 2 + 2.18555832 * x - 0.20219683];
  if (t <= 4000) return [x, -0.9549476 * x ** 3 - 1.37418593 * x ** 2 + 2.09137015 * x - 0.16748867];
  return [x, 3.081758 * x ** 3 - 5.8733867 * x ** 2 + 3.75112997 * x - 0.37001483];
}

/** Defined from 4000 K. */
function daylight(t) {
  const x = t <= 7000
    ? -4.607e9 / t ** 3 + 2.9678e6 / t ** 2 + 0.09911e3 / t + 0.244063
    : -2.0064e9 / t ** 3 + 1.9018e6 / t ** 2 + 0.24748e3 / t + 0.23704;
  return [x, -3 * x * x + 2.87 * x - 0.275];
}

function chromaticityPoint([x, y]) {
  const X = x / y;
  const Z = (1 - x - y) / y;
  const r = 3.2406 * X - 1.5372 - 0.4986 * Z;
  const g = -0.9689 * X + 1.8758 + 0.0415 * Z;
  const b = 0.0557 * X - 0.204 + 1.057 * Z;
  return [Math.log(r / g), Math.log(Math.hypot(Math.max(0, b), 0.02) / g)];
}

const LOCUS = (() => {
  const points = [];
  const steps = 400;
  const first = 1e6 / 25000;
  const last = 1e6 / 1667;
  for (let i = 0; i <= steps; i += 1) {
    const t = 1e6 / (first + ((last - first) * i) / steps);
    const [px, py] = chromaticityPoint(planckian(t));
    const [dx, dy] = chromaticityPoint(daylight(Math.max(4000, t)));
    const k = smoothstep(4000, 5500, t);
    points.push({ x: px + k * (dx - px), y: py + k * (dy - py), cct: t });
  }
  return points;
})();

/*
 * The nearest point of the locus to p. `tint` is the offset across the locus,
 * positive on the green side as Duv is (from the locus above, not only from the
 * Planckian one); `distance` is the whole way there,
 * which differs from it only past the two ends.
 */
function onLocus(p) {
  let best = null;
  for (let i = 0; i + 1 < LOCUS.length; i += 1) {
    const a = LOCUS[i];
    const b = LOCUS[i + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    const t = Math.min(1, Math.max(0, ((p[0] - a.x) * dx + (p[1] - a.y) * dy) / len2));
    const x = a.x + t * dx;
    const y = a.y + t * dy;
    const d2 = (p[0] - x) ** 2 + (p[1] - y) ** 2;
    if (!best || d2 < best.d2) {
      const len = Math.sqrt(len2);
      best = { d2, x, y, nx: -dy / len, ny: dx / len, cct: a.cct + t * (b.cct - a.cct) };
    }
  }
  // Point the normal to the green side: less red and less blue.
  if (best.nx + best.ny > 0) {
    best.nx = -best.nx;
    best.ny = -best.ny;
  }
  return {
    foot: [best.x, best.y],
    normal: [best.nx, best.ny],
    tint: (p[0] - best.x) * best.nx + (p[1] - best.y) * best.ny,
    distance: Math.sqrt(best.d2),
    cct: best.cct,
  };
}

// ---------- the clip ----------

const ESTIMATORS = ['shadesOfGrey', 'greyEdge', 'cheng'];

/** One correction for a whole clip, from all of its sampled frames. */
function estimateCast(frames, opts) {
  return castFrom((frames || []).map(estimateFrame), opts);
}

/*
 * The same, from frames already read by estimateFrame: the benchmark reads each
 * picture once and then tries many values of tau on it.
 */
function castFrom(read, opts) {
  const tau = opts && opts.tau !== undefined ? opts.tau : TAU;
  const pixels = read.reduce((a, f) => a + f.pixels, 0);

  const frameWeight = read.map((f) => f.pixels / (f.pixels + FRAME_PIXELS));
  const all = []; // every estimate of every frame, as a log chroma point
  const allWeight = [];
  const perEstimator = {};
  const byEstimator = ESTIMATORS.map((name) => {
    const points = read.map((f) => logChroma(f[name]));
    const weights = read.map((f, i) => frameWeight[i] * (name === 'greyEdge' ? f.edges : 1));
    all.push(...points);
    allWeight.push(...weights);
    const mid = medianPoint(points, weights);
    perEstimator[name] = unit([Math.exp(mid[0]), 1, Math.exp(mid[1])]);
    return { mid, say: weights.reduce((a, b) => a + b, 0) };
  });
  const centre = medianPoint(all, allWeight);

  // How far apart the estimators are, and how far apart the frames are.
  const spread = (items) => {
    let sum = 0;
    let n = 0;
    for (const { mid, say } of items) {
      sum += say * ((mid[0] - centre[0]) ** 2 + (mid[1] - centre[1]) ** 2);
      n += say;
    }
    return n > 0 ? sum / n : 0;
  };
  const perFrame = read.map((f, i) => {
    const weights = [1, f.edges, 1];
    return { mid: medianPoint(ESTIMATORS.map((name) => logChroma(f[name])), weights), say: frameWeight[i] };
  });

  // Frames are compared by the middle of their distances, so that one odd frame
  // (a title card, a flash, a painted wall) does not cast doubt on the rest.
  const framesApart = softMedian(
    perFrame.map(({ mid }) => Math.hypot(mid[0] - centre[0], mid[1] - centre[1])),
    perFrame.map(({ say }) => say),
  ) ** 2;

  const locus = onLocus(centre);
  // The noise of the reading: how much the readings disagree, and how far
  // their median lies from any real light.
  const apartSquared = spread(byEstimator) + framesApart;
  const sigma = Math.sqrt(SPREAD_WEIGHT * apartSquared
    + (OFF_LOCUS_WEIGHT * locus.distance) ** 2);

  /*
   * The correction has two parts, each believed on its own evidence.
   *
   * Along the locus (warm against cool), where real lights are. A small shift
   * is what a balanced picture reads as too, so belief rises with the size of
   * the shift against the doubt there is: tau for what a picture's own colours
   * do, sigma for this reading.
   *
   * Across the locus (green against magenta), what a tube or a panel adds to a
   * light. Only so much is kept, and belief rises with how far the reading is
   * from the locus against what the estimates' disagreement allows.
   *
   * Both are doubted when one material fills the picture, and when a clip has
   * few pixels to read.
   */
  const shift = (locus.foot[0] ** 2 + locus.foot[1] ** 2) ** CERTAINTY_POWER;
  const doubt = (tau * tau + sigma * sigma) ** CERTAINTY_POWER;
  const varied = read.reduce((a, f, i) => a + frameWeight[i] * f.variety ** 2, 0)
    / Math.max(1e-30, frameWeight.reduce((a, b) => a + b, 0));
  const trusted = smoothstep(PIXELS_NONE, PIXELS_FULL, pixels) * (varied / (varied + VARIETY_HALF ** 2));
  const w = trusted * (shift / (shift + doubt + 1e-30));

  const kept = locus.tint * (TINT_LIMIT ** 2) / (TINT_LIMIT ** 2 + locus.tint ** 2);
  const across = locus.tint ** 4;
  const wTint = trusted * (across / (across + (TINT_TAU ** 2 + TINT_SPREAD_WEIGHT * apartSquared) ** 2));

  // The correction is the inverse of the light, green held at 1.
  const logGain = (along, side) => [0, 1].map((k) => -(along * locus.foot[k] + side * kept * locus.normal[k]));
  const three = ([r, b]) => [r, 0, b];

  const raw = pixels > 0 ? three(logGain(1, 1)).map((v) => Math.exp(v)) : [1, 1, 1];
  const gains = pixels > 0 ? three(logGain(w, wTint)).map((v) => Math.exp(KNEE * Math.tanh(v / KNEE))) : [1, 1, 1];

  return {
    gains,
    raw,
    cct: pixels > 0 ? locus.cct : null,
    tint: pixels > 0 ? locus.tint : 0,
    w,
    wTint,
    sigma,
    perEstimator,
    pixels: Math.round(pixels),
  };
}

// ---------- the window's sliders ----------

/** -1 to 1, straight through the middle and easing into the two ends. */
function ease(x) {
  const a = Math.abs(x);
  if (a <= SLIDER_STRAIGHT) return x;
  const room = 1 - SLIDER_STRAIGHT;
  return Math.sign(x) * (SLIDER_STRAIGHT + room * Math.tanh((a - SLIDER_STRAIGHT) / room));
}

/*
 * Temperature and tint for a set of linear gains. The mixer multiplies encoded
 * values, so the gains are encoded first. Within its travel it can match any
 * pair of ratios exactly: with rr = 1 + t * R, bb = 1 - t * R and
 * gg = 1 - tint * G, asking for rr/gg and bb/gg gives gg = 2 / (r + b).
 *
 * A strong cast asks for more temperature than the slider has. Tint is then
 * worked out for the temperature actually given, so that what is left of the
 * cast on a grey is the same light, only weaker. Tint sized for the full
 * correction would cut green alone and leave greys pink.
 */
function toSliders(gains) {
  const [r, g, b] = gains.map((v) => Math.max(1e-6, v) ** (1 / ENCODING_GAMMA));
  const red = r / g;
  const blue = b / g;
  const asked = (red - blue) / (red + blue) / RESPONSE.temperature;
  const temperature = ease(asked);
  let gg = 2 / (red + blue);
  if (temperature !== asked) {
    // A grey as it was recorded is (p, 0, q) in log, the inverse of the gains.
    const p = -Math.log(red);
    const q = -Math.log(blue);
    // How far the mixer's red and blue fall short of what was asked, and the
    // change of green that keeps the grey in the line of (p, 0, q).
    const dr = Math.log((1 + temperature * RESPONSE.temperature) / (red * gg));
    const db = Math.log((1 - temperature * RESPONSE.temperature) / (blue * gg));
    gg *= Math.exp((db * p - dr * q) / (p - q));
  }
  const tint = (1 - gg) / RESPONSE.tint;
  // Adding 0 turns -0 into 0.
  return { temperature: 100 * temperature + 0, tint: 100 * ease(tint) + 0 };
}

module.exports = { estimateCast, estimateFrame, castFrom, toSliders, TAU };
