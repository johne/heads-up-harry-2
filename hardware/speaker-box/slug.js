// Stand-in ("slug") model of a Boss Chaos CH3220 3.5" speaker, for checking
// fit in other design software.
//
//   node slug.js   -> speaker-ch3220-slug.stl here and in ~/Downloads
//
// Orientation: centre at x = y = 0. The mounting plane (back of the flange,
// where it sits on the box rim) is z = 0. The front faces +z; the basket and
// magnet go down to z = -35. Tabs point along the y axis.
//
// From the spec drawing: 89 mm round frame, 78 mm cutout, 35 mm mounting
// depth, 50 mm total height. Everything marked GUESS was estimated from the
// product photo: measure the real speaker and adjust.

const { primitives, booleans, transforms, hulls, extrusions, measurements } = require("@jscad/modeling");
const { writeStl } = require("./stl");

const S = {
  frameD: 89,          // round part of the frame (spec)
  cutoutD: 78,         // basket diameter at the mounting plane (spec cutout)
  mountDepth: 35,      // mounting plane to back of magnet (spec)
  totalHeight: 50,     // overall height incl. front (spec)
  flangeT: 2,          // GUESS: flange thickness
  tabTip: 124,         // GUESS: tab tip to tab tip
  tabEndD: 14,         // GUESS: width of the rounded tab end
  holeSpacing: 106,    // GUESS: keyhole centre to centre
  keyholeD: 5,         // GUESS: round part of the keyhole
  keyholeSlotW: 2.5,   // GUESS: keyhole slot width
  keyholeSlotL: 5,     // GUESS: slot length, running outward toward the tab tip
  surroundD: 80,       // GUESS: outer edge of the rubber surround
  surroundH: 8,        // GUESS: how far the surround/cone rim stands above the flange
  tweeterD: 30,        // GUESS: tweeter + bridge
  magnetD: 62,         // GUESS
  magnetH: 12,         // GUESS
  basketBottomD: 56,   // GUESS: basket where it meets the magnet
  segments: 96,
};

const { cylinder, cylinderElliptic, circle, cuboid } = primitives;
const { union, subtract } = booleans;
const { translate } = transforms;
const { hull } = hulls;
const { extrudeLinear } = extrusions;
const seg = S.segments;

// Flange: round frame plus two diamond tabs along y.
const tabC = S.tabTip / 2 - S.tabEndD / 2;
const flange2d = hull(
  circle({ radius: S.frameD / 2, segments: seg }),
  circle({ radius: S.tabEndD / 2, center: [0, tabC], segments: 32 }),
  circle({ radius: S.tabEndD / 2, center: [0, -tabC], segments: 32 })
);
let flange = extrudeLinear({ height: S.flangeT }, flange2d);

// Keyholes: round hole with a slot running outward.
const hy = S.holeSpacing / 2;
const keyholes = [];
for (const s of [-1, 1]) {
  keyholes.push(cylinder({ radius: S.keyholeD / 2, height: S.flangeT + 2, center: [0, s * hy, S.flangeT / 2], segments: 32 }));
  keyholes.push(cuboid({ size: [S.keyholeSlotW, S.keyholeSlotL, S.flangeT + 2], center: [0, s * (hy + S.keyholeSlotL / 2), S.flangeT / 2] }));
}
flange = subtract(flange, ...keyholes);

// Front: surround/cone rim, then the tweeter up to the total height.
const frontH = S.totalHeight - S.mountDepth;              // above the mounting plane
const surround = cylinder({ radius: S.surroundD / 2, height: S.surroundH, center: [0, 0, S.flangeT + S.surroundH / 2 - 0.01], segments: seg });
const tweeterH = frontH - S.flangeT;
const tweeter = cylinderElliptic({
  height: tweeterH,
  startRadius: [S.tweeterD / 2, S.tweeterD / 2],
  endRadius: [S.tweeterD / 2 - 6, S.tweeterD / 2 - 6],
  center: [0, 0, S.flangeT + tweeterH / 2 - 0.01],
  segments: 48,
});

// Back: basket (frustum) then magnet.
const basketH = S.mountDepth - S.magnetH;
const basket = cylinderElliptic({
  height: basketH,
  startRadius: [S.basketBottomD / 2, S.basketBottomD / 2], // bottom
  endRadius: [S.cutoutD / 2, S.cutoutD / 2],               // top, at the mounting plane
  center: [0, 0, -basketH / 2 + 0.01],
  segments: seg,
});
const magnet = cylinder({ radius: S.magnetD / 2, height: S.magnetH, center: [0, 0, -basketH - S.magnetH / 2 + 0.02], segments: seg });

// Terminals: a small block on the side of the basket, under one side of the frame.
const terminals = cuboid({ size: [10, 6, 10], center: [S.cutoutD / 2 - 6, 0, -8] });

const slug = union(flange, surround, tweeter, basket, magnet, terminals);

const [[x0, y0, z0], [x1, y1, z1]] = measurements.measureBoundingBox(slug);
const f = (n) => n.toFixed(1);
writeStl("speaker-ch3220-slug.stl", slug);
console.log(`Slug: ${f(x1 - x0)} x ${f(y1 - y0)} mm footprint, z from ${f(z0)} to ${f(z1)} (mounting plane z = 0)`);
