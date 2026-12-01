// Generates the two spring curves in src/styles/motion.css as CSS linear() easings, from the
// spring equations rather than by hand. Run: node scripts/spring-curves.mjs, then paste the
// printed lines into the @supports block of motion.css.
//
// --spring       critically damped (no overshoot, like SwiftUI .smooth):
//                x(t) = 1 - (1 + wt) e^(-wt), w chosen so x(1) = 0.999.
// --spring-soft  underdamped with damping ratio ZETA (a small overshoot, like SwiftUI .snappy
//                with a little bounce): w chosen so the swing around 1 is under 0.001 at t = 1.

const POINTS = 36; // evenly spaced samples, so linear() needs no percentages
const ZETA = 0.8;

/** Solves f(w) = 0 for w in [lo, hi] by bisection; f must change sign once. */
function solve(f, lo, hi) {
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    if (Math.sign(f(mid)) === Math.sign(f(lo))) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

const critical = (w) => (t) => 1 - (1 + w * t) * Math.exp(-w * t);

const underdamped = (w, z) => {
  const wd = w * Math.sqrt(1 - z * z);
  return (t) => 1 - Math.exp(-z * w * t) * (Math.cos(wd * t) + (z * w / wd) * Math.sin(wd * t));
};

function curve(x) {
  const out = [];
  for (let i = 0; i <= POINTS; i++) {
    const v = i === 0 ? 0 : i === POINTS ? 1 : x(i / POINTS);
    // Three decimals, without the leading zero and trailing zeros.
    out.push(String(+v.toFixed(3)).replace(/^0\./, ".").replace(/^-0\./, "-."));
  }
  return `linear(${out.join(", ")})`;
}

const wCritical = solve((w) => critical(w)(1) - 0.999, 1, 50);
// The envelope of the swing, e^(-z w t) / sqrt(1 - z^2), is 0.001 at t = 1.
const wSoft = solve((w) => Math.exp(-ZETA * w) / Math.sqrt(1 - ZETA * ZETA) - 0.001, 1, 50);
const soft = underdamped(wSoft, ZETA);
let peak = 0;
for (let i = 0; i <= 1000; i++) peak = Math.max(peak, soft(i / 1000));

console.log(`/* w = ${wCritical.toFixed(3)}, critically damped */`);
console.log(`--spring: ${curve(critical(wCritical))};`);
console.log(`/* w = ${wSoft.toFixed(3)}, zeta = ${ZETA}, overshoot ${((peak - 1) * 100).toFixed(1)} % */`);
console.log(`--spring-soft: ${curve(soft)};`);
