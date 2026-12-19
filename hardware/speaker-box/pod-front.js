// One speaker box ("pod") for one Boss Chaos CH3220, in two printed parts:
// a body (back + walls) and a front with the frame spacers built in.
// Harry needs two pods, side by side, so print each file twice.
// Replaces pod.js (front built in, separate back).
//
//   node pod-front.js  -> speaker-pod-body.stl, speaker-pod-body-amp.stl
//                         and speaker-pod-front.stl (here and in ~/Downloads)
// speaker-pod-body-amp.stl is the same body with inserts for the amp board.
//
// Print the body back down and the front spacers up, as exported. No supports.
// Screws go through Harry's frame into the spacers, so print the front solid.

const { primitives, booleans, transforms, extrusions, measurements } = require("@jscad/modeling");
const { writeStl } = require("./stl");

const P = {
  // Harry's frame bars are flat near the middle and come in toward the
  // outside, so the spacers differ to keep both boxes straight.
  spacerIn: 20.4,        // inner pair, flat tops
  spacerOut: 9.7,        // outer pair, height at their middle
  spacerOutTilt: 8,      // degrees, lower toward the outside

  // Depths are from the speaker face to the back. The metal tubes are 2.75"
  // (70) behind the frame at the outside, so about 62 behind the face, with a
  // 6" gap between them. The outer (+x) side of each body tapers in so the
  // pair fits between the tubes.
  // Both boxes are the same: turn one upside down to swap its outer side.
  depth: 79.5,           // 79.5 + 20.4 inner spacer = 100, just under 4"
  taperFrom: 31,         // full width down to here (clears the speaker magnet)
  taperTo: 55,           // narrow from here back
  backW: 72,             // at the back: 72 + 4 + 72 = 148 in the 152.4 (6") gap

  width: 89,             // same as the speaker frame
  gap: 4,                // between the two pods (report only)
  height: 165.1,         // 6.5"
  corner: 3,
  wall: 2.4,
  backT: 3,
  frontT: 8,             // thick enough for the tab screws
  holeD: 80.5,           // 78 cutout + slop for the printer

  // Harry's frame bars: 140 mm outside to outside, 96 mm opening between them
  frameSpan: 140,
  frameOpening: 96,
  spacerX0: 20,          // inner edge of the spacers; clears the speaker tabs

  // corner posts in the body, with pegs that fit sockets in the front
  post: 7,
  pegD: 5,
  pegH: 3,
  socketD: 6,
  socketH: 4,

  wireD: 6.5,            // 1/4" hole
  wireY: 0,

  // Amp version of the body: four M3 heat-set inserts (6.35 long, 4.70-5.23
  // hole) pushed in from the outside of the back, for the TPA3116 board's
  // standoffs. Holes 56.5 x 44.5 apart, long way along the box height,
  // above the wire hole so the wire comes out below the board.
  ampX: 44.5,            // hole spacing across the back
  ampY: 56.5,            // hole spacing along the box height
  ampCY: 37.5,           // pattern centre, up from the wire hole
  insertD: 5.0,          // prints a little small, so about 4.8
  insertDepth: 7.5,      // 6.35 insert + room for melted plastic
  bossD: 10,
  bossCap: 2,            // closed top keeps the box sealed
};
P.bodyH = P.depth - P.frontT;

const { cylinder, cuboid, roundedRectangle, polygon } = primitives;
const { union, subtract, intersect } = booleans;
const { translate, rotateX } = transforms;
const { extrudeLinear } = extrusions;

const hx = P.width / 2, hy = P.height / 2;
function slab(inset, r, z0, z1) {
  const shape = roundedRectangle({ size: [P.width - 2 * inset, P.height - 2 * inset], roundRadius: r, segments: 32 });
  return translate([0, 0, z0], extrudeLinear({ height: z1 - z0 }, shape));
}
function block(x0, x1, y0, y1, z0, z1) {
  return cuboid({ size: [x1 - x0, y1 - y0, z1 - z0], center: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2] });
}
const rod = (d, x, y, z0, z1, segments) => cylinder({ radius: d / 2, height: z1 - z0, center: [x, y, (z0 + z1) / 2], segments });
const corners = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const span = (s, a, b) => (s > 0 ? [a, b] : [-b, -a]);
const px = hx - P.wall - P.post / 2, py = hy - P.wall - P.post / 2;

// --- body: z = 0 is the outside of the back, on the bed ---
// Side profile (x, z), pulled in by `inset`; the outer (+x) side tapers.
function profile(inset, z0, z1) {
  const za = P.depth - P.taperTo, zb = P.depth - P.taperFrom;
  const narrow = -hx + P.backW;
  const dz = inset * Math.tan(Math.atan2(hx - narrow, zb - za) / 2);   // keeps the sloped wall full thickness
  const pts = [
    [-hx + inset, z0], [narrow - inset, z0], [narrow - inset, za + dz],
    [hx - inset, zb + dz], [hx - inset, z1], [-hx + inset, z1],
  ];
  const len = P.height - 2 * inset;
  return translate([0, len / 2, 0], rotateX(Math.PI / 2, extrudeLinear({ height: len }, polygon({ points: pts }))));
}
const outer = intersect(profile(0, 0, P.bodyH), slab(0, P.corner, -1, P.bodyH + 1));
const posts = [], pegs = [];
for (const [sx, sy] of corners) {
  posts.push(block(...span(sx, hx - P.wall - P.post, hx - P.wall + 0.5), ...span(sy, hy - P.wall - P.post, hy - P.wall + 0.5), P.backT - 0.5, P.bodyH));
  pegs.push(rod(P.pegD, sx * px, sy * py, P.bodyH - 1, P.bodyH + P.pegH, 32));
}
// The posts on the tapered side end where they run into the sloped wall.
const shell = subtract(outer, profile(P.wall, P.backT, P.bodyH + 1));
const body = subtract(
  union(shell, ...posts.map((p) => intersect(p, outer)), ...pegs),
  rod(P.wireD, -hx + P.backW / 2, P.wireY, -1, P.backT + 1, 48)
);

// --- amp version: bosses inside the back, blind insert holes from outside ---
const ampHoles = [];
for (const sx of [-1, 1]) for (const sy of [-1, 1])
  ampHoles.push([-hx + P.backW / 2 + sx * P.ampX / 2, P.ampCY + sy * P.ampY / 2]);
const bossTop = P.insertDepth + P.bossCap;
const bodyAmp = subtract(
  union(body, ...ampHoles.map(([x, y]) => rod(P.bossD, x, y, P.backT - 0.5, bossTop, 48))),
  ...ampHoles.map(([x, y]) => rod(P.insertD, x, y, -1, P.insertDepth, 48)),
  ...ampHoles.map(([x, y]) => rod(P.insertD + 1, x, y, -1, 0.5, 48))   // lead-in, eats elephant foot
);

// --- front: z = 0 glues to the body, spacers stand up on the speaker side ---
const cuts = [rod(P.holeD, 0, 0, -1, P.frontT + 1, 128)];
const spacers = [];
for (const [sx, sy] of corners) {
  cuts.push(rod(P.socketD, sx * px, sy * py, -1, P.socketH, 32));
  const top = (x) => P.frontT + (sx < 0 ? P.spacerIn
    : P.spacerOut - (x - (P.spacerX0 + hx) / 2) * Math.tan(P.spacerOutTilt * Math.PI / 180));
  const [x0, x1] = span(sx, P.spacerX0, hx), [y0, y1] = span(sy, P.frameOpening / 2, P.frameSpan / 2);
  const outline = polygon({ points: [[x0, P.frontT - 0.5], [x1, P.frontT - 0.5], [x1, top(x1)], [x0, top(x0)]] });
  spacers.push(translate([0, y1, 0], rotateX(Math.PI / 2, extrudeLinear({ height: y1 - y0 }, outline))));
}
const front = union(subtract(slab(0, P.corner, 0, P.frontT), ...cuts), ...spacers);

module.exports = { P, body, bodyAmp, front };

if (require.main === module) {
  writeStl("speaker-pod-body.stl", body);
  writeStl("speaker-pod-front.stl", front);
  writeStl("speaker-pod-body-amp.stl", bodyAmp);
  for (const [name, g] of [["body", body], ["body-amp", bodyAmp], ["front", front]]) {
    const [a, b] = measurements.measureBoundingBox(g);
    const cm3 = measurements.measureVolume(g) / 1000;
    console.log(`${name}: ${b.map((v, i) => (v - a[i]).toFixed(1)).join(" x ")} mm, ${cm3.toFixed(0)} cm3 = ${(cm3 * 1.24).toFixed(0)} g of PLA if solid`);
  }
  console.log(`Face to back ${P.depth} mm, with inner spacers ${P.depth + P.spacerIn} mm`);
}
