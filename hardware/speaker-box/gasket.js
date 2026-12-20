// TPU gasket between a Boss Chaos CH3220 and the front of its box.
//
//   node gasket.js  -> speaker-gasket.stl (here and in ~/Downloads)
//
// Print two, flat side down, 100% infill, no supports. A thin ridge does the
// sealing: solid TPU is too firm to squash flat under only two bolts.

const { primitives, booleans, transforms, hulls, extrusions, measurements } = require("@jscad/modeling");
const { writeStl } = require("./stl");

const P = {
  // measured from the real speaker
  frameD: 88,
  tabTip: 123,
  holeSpacing: 104,
  tabEndD: 14,         // estimate: width of the rounded tab end

  innerD: 81.5,        // box hole is 80.5
  baseT: 0.9,          // whole layers at 0.3 mm
  ridgeH: 0.9,
  ridgeW: 0.9,         // two lines with a 0.4 nozzle

  slotW: 5,            // M4 bolts
  slotTravel: 4,       // bolt can sit 2 mm either way, in or out
  // The frame's slots are L shaped, both legs toward the same side. The
  // opening covers the whole L, whichever end the leg is on. For legs that
  // point the other way, turn the gasket end for end.
  legTravel: 3.5,      // ESTIMATE: how far the bolt can move sideways
  slotRidgeGap: 0.6,   // slot edge to the ridge around it
};

const { circle } = primitives;
const { union, subtract } = booleans;
const { translate } = transforms;
const { hull } = hulls;
const { extrudeLinear } = extrusions;

const disc = (d, y = 0, segments = 128, x = 0) => circle({ radius: d / 2, center: [x, y], segments });
const slot = (s, d) => hull(...[-1, 1].flatMap((e) => [0, P.legTravel].map((x) =>
  disc(d, s * P.holeSpacing / 2 + e * P.slotTravel / 2, 48, x))));

const tabY = (P.tabTip - P.tabEndD) / 2;
const outline = hull(disc(P.frameD), disc(P.tabEndD, tabY, 48), disc(P.tabEndD, -tabY, 48));
const base = subtract(outline, disc(P.innerD), slot(1, P.slotW), slot(-1, P.slotW));

const ridgeD = (P.innerD + P.frameD) / 2;   // middle of the narrow sides
const ridgeIn = P.slotW + 2 * P.slotRidgeGap;
const ridges = [
  subtract(disc(ridgeD + P.ridgeW), disc(ridgeD - P.ridgeW)),
  // also ring each bolt, since its hole goes through to the inside of the box
  ...[1, -1].map((s) => subtract(slot(s, ridgeIn + 2 * P.ridgeW), slot(s, ridgeIn))),
];
const gasket = union(
  extrudeLinear({ height: P.baseT }, base),
  ...ridges.map((r) => translate([0, 0, P.baseT - 0.3], extrudeLinear({ height: P.ridgeH + 0.3 }, r)))
);

module.exports = { P, gasket };

if (require.main === module) {
  writeStl("speaker-gasket.stl", gasket);
  const [a, b] = measurements.measureBoundingBox(gasket);
  console.log(`Gasket: ${b.map((v, i) => (v - a[i]).toFixed(1)).join(" x ")} mm`);
}
