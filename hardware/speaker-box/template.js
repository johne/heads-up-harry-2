// All-MDF version of Harry's speaker box: a thin printed drilling template
// for the front panel (baffle), plus the cut list.
//
//   node template.js  -> speaker-baffle-template.stl (here and in ~/Downloads)
//                        and the cut list
//
// The template is a skeleton the size of the baffle (181 x 165.1 mm):
//   - a rim around the edge, with lips on the top and left edges that hook
//     over the board so it lines up by itself;
//   - a pilot hole at each speaker centre for the hole saw's drill bit;
//   - tick marks on the bars where each hole-saw cut crosses them, and the
//     divider centreline.
// Print it lips up (flat on the bed), then flip it onto the board.

const { primitives, booleans, transforms, measurements } = require("@jscad/modeling");
const { writeStl } = require("./stl");

const P = {
  // speakers (Boss Chaos CH3220)
  flangeD: 89,
  flangeGap: 3,
  holeSawD: 79.375,      // 3-1/8" hole saw (speaker cutout is 78)

  // box
  height: 165.1,         // 6.5"
  baffleT: 12.7,         // 1/2" MDF front panel
  boardT: 6.35,          // 1/4" MDF for everything else
  shallowDepth: 63.5,    // 2.5": front face to back at the sides
  depth: 101.6,          // 4": front face to back in the middle
  deepWidth: 120,        // GUESS: middle section width between the tubes (measure!)

  // template
  t: 1.6,                // thickness
  rim: 8,                // rim width
  bar: 6,                // width of the cross bars
  lipH: 5,               // lips that hook over the board edge
  lipT: 2,
  pilotD: 6.5,           // fits a 1/4" hole-saw pilot bit
  ringW: 2,              // ring showing the hole-saw cut
};

const { cylinder, cuboid } = primitives;
const { union, subtract } = booleans;

const cx = (P.flangeD + P.flangeGap) / 2;   // 46: speaker centres at +/- cx
const W = 2 * cx + P.flangeD;               // 181
const H = P.height;
const hx = W / 2, hy = H / 2;
const t = P.t;

function box(x0, x1, y0, y1, z0, z1) {
  return cuboid({ size: [x1 - x0, y1 - y0, z1 - z0], center: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2] });
}

// Draw the flat skeleton in 2D, then give it thickness in one step (cleaner mesh).
const { rectangle, circle } = primitives;
const { extrudeLinear } = require("@jscad/modeling").extrusions;
const r2 = (x0, x1, y0, y1) => rectangle({ size: [x1 - x0, y1 - y0], center: [(x0 + x1) / 2, (y0 + y1) / 2] });
const flat2d = subtract(
  union(
    // rim
    r2(-hx, hx, hy - P.rim, hy), r2(-hx, hx, -hy, -hy + P.rim),
    r2(-hx, -hx + P.rim, -hy, hy), r2(hx - P.rim, hx, -hy, hy),
    // horizontal bar through both speaker centres, vertical bars through each
    r2(-hx, hx, -P.bar / 2, P.bar / 2),
    ...[-cx, cx].map((x) => r2(x - P.bar / 2, x + P.bar / 2, -hy, hy)),
    // divider centreline
    r2(-P.bar / 4, P.bar / 4, -hy, hy),
    // square pads around the pilot holes, and tick marks on the bars where
    // the hole-saw cut crosses them (for tracing with a compass or jigsaw)
    ...[-cx, cx].map((x) => r2(x - P.pilotD / 2 - 4, x + P.pilotD / 2 + 4, -P.pilotD / 2 - 4, P.pilotD / 2 + 4)),
    ...[-cx, cx].flatMap((x) => [
      r2(x - P.holeSawD / 2 - 1, x - P.holeSawD / 2 + 1, -P.bar / 2 - 4, P.bar / 2 + 4),
      r2(x + P.holeSawD / 2 - 1, x + P.holeSawD / 2 + 1, -P.bar / 2 - 4, P.bar / 2 + 4),
      r2(x - P.bar / 2 - 4, x + P.bar / 2 + 4, -P.holeSawD / 2 - 1, -P.holeSawD / 2 + 1),
      r2(x - P.bar / 2 - 4, x + P.bar / 2 + 4, P.holeSawD / 2 - 1, P.holeSawD / 2 + 1),
    ])
  ),
  ...[-cx, cx].map((x) => circle({ radius: P.pilotD / 2, center: [x, 0], segments: 48 }))
);
// Lips on the top and left edges hook over the board; they overlap the rim
// so the union has no touching-but-separate faces.
const template = union(
  extrudeLinear({ height: t }, flat2d),
  box(-hx - P.lipT, hx, hy - 1, hy + P.lipT, 0, t + P.lipH),
  box(-hx - P.lipT, -hx + 1, -hy, hy + P.lipT, 0, t + P.lipH)
);
writeStl("speaker-baffle-template.stl", template);

const f = (n) => n.toFixed(1);
console.log(`Template: ${f(measurements.measureVolume(template) / 1000)} cm3`);

// --- cut list ---
const b = P.boardT, B = P.baffleT;
const inW = W - 2 * b;                          // between the side walls
const sideDepth = P.shallowDepth - B;           // behind the baffle, to the back face
const tbDepth = sideDepth - b;                  // top & bottom stop at the back panel
const deep = P.depth - P.shallowDepth;          // middle tray sticks out this much
const trayIn = deep - b;

console.log(`\nCut list (front panel 1/2" MDF, everything else 1/4" MDF; mm):`);
console.log(`  Front panel (1/2")   1 x  ${f(W)} x ${f(H)}   two ${P.holeSawD.toFixed(1)} mm (3-1/8") holes, centres ${f(cx)} mm left/right of the middle, halfway up`);
console.log(`  Side walls           2 x  ${f(H)} x ${f(sideDepth)}   behind the front panel, full height`);
console.log(`  Top & bottom walls   2 x  ${f(inW)} x ${f(tbDepth)}   between the sides`);
console.log(`  Back panel           1 x  ${f(inW)} x ${f(H)}   between the sides, over the top/bottom walls; ${f(P.deepWidth - 2 * b)} x ${f(H - 2 * b)} hole in the middle`);
console.log(`  Middle tray top/bot  2 x  ${f(P.deepWidth)} x ${f(trayIn)}`);
console.log(`  Middle tray sides    2 x  ${f(H - 2 * b)} x ${f(trayIn)}   between the tray top & bottom`);
console.log(`  Middle tray back     1 x  ${f(P.deepWidth)} x ${f(H)}`);
console.log(`  Divider              1 x  ${f(H - 2 * b)} x ${f(P.depth - B - b)}   from the front panel to the tray back, centred`);
console.log(`\nOutside: ${f(W)} wide x ${f(H)} tall x ${f(P.shallowDepth)} deep at the sides, ${f(P.depth)} in the middle (${f(P.deepWidth)} wide).`);
