// Printed front plate for Harry's speaker box. The MDF side walls glue onto
// the plate's side edges, so plate + sides = 181 mm and the speaker frames
// overhang onto the MDF. The rest of the box is made
// from 1/4" MDF (or plywood / PVC foam board) glued onto the back of this plate.
//
//   node plate.js  -> speaker-plate.stl and speaker-spacer-bar.stl
//                     (here and in ~/Downloads), plus a foam cut list
//
// Print the plate FACE DOWN (speaker side on the bed): no supports needed.
//
// What's on the back of the plate:
//   - the 15 mm screw bars along the top and bottom, thin glue strips at
//     the sides, and a divider stub in the middle;
//   - a slot on the back of the divider stub for the board divider. The
//     outer walls are glued straight onto the back edge of the collar.
//
// The spacer bars are separate strips that go between Harry's frame and the
// face, so the frame stands off from the speakers. The #8 screws go through
// the frame, then the spacer, then the plate, into the 15 mm bar.

const { primitives, booleans, transforms, hulls, extrusions, measurements } = require("@jscad/modeling");
const { writeStl } = require("./stl");

const P = {
  // speakers (Boss Chaos CH3220)
  flangeD: 89,
  flangeGap: 3,          // between the two frames
  holeD: 80.5,           // 78 cutout + slop for the printer
  screwSpacing: 106,     // GUESS: keyhole centre to centre (measure!)
  tabTip: 124,           // GUESS: tab tip to tab tip (measure!)

  // plate
  height: 165.1,         // 6.5"
  plateT: 5,             // face thickness
  corner: 0,             // sharp, so the MDF side walls glue on flush

  // tie slots ("=" pair under each tab)
  tipClear: 1,
  tieSlotLen: 6,
  tieSlotWidth: 2.5,

  // collar on the back
  collarDepth: 15,       // behind the face
  barWidth: 10,          // top & bottom collar = screw bars
  sideWall: 3,           // left & right collar: glue strips for the MDF sides
  sideGapY: 22,          // no side collar within +/- this of the middle (speaker baskets)
  foamT: 6.35,           // board thickness: 1/4" MDF = 6.35 (6 mm foam board = 6)
  slotClear: 1,          // divider slot is this much wider than the board
  lipT: 1.5,             // divider slot ridges
  lipH: 6,               // divider slot depth

  // separate spacer strips (frame stand-off)
  spacerLen: 177.8,      // 7"
  spacerT: 4,            // stand-off thickness

  // the box behind (for the cut list)
  shallowDepth: 63.5,    // 2.5" overall, front face to back
  depth: 101.6,          // 4" in the middle
  deepWidth: 120,        // GUESS: middle section width between the tubes

  segments: 128,
};

const { cylinder, cuboid, roundedRectangle } = primitives;
const { union, subtract, intersect } = booleans;
const { translate } = transforms;
const { hull } = hulls;
const { extrudeLinear } = extrusions;

const cx = (P.flangeD + P.flangeGap) / 2;   // speaker centres at +/- cx
const Wbox = 2 * cx + P.flangeD;            // 181: frames flush with the MDF sides
const W = Wbox - 2 * P.foamT;               // printed plate width (MDF sides glue on its edges)
const H = P.height;
const hx = W / 2, hy = H / 2;
const holeR = P.holeD / 2;
const seg = P.segments;

function rect(inset, z0, z1, corner = P.corner) {
  if (corner - inset <= 0) return box(-hx + inset, hx - inset, -hy + inset, hy - inset, z0, z1);
  const r = corner - inset;
  const shape = roundedRectangle({ size: [W - 2 * inset, H - 2 * inset], roundRadius: r, segments: 32 });
  return translate([0, 0, z0], extrudeLinear({ height: z1 - z0 }, shape));
}
function box(x0, x1, y0, y1, z0, z1) {
  return cuboid({ size: [x1 - x0, y1 - y0, z1 - z0], center: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2] });
}

// z = 0 is the speaker face (on the bed); the back is +z.
const z1 = P.plateT;                  // back of the face
const z2 = z1 + P.collarDepth;        // back of the collar
const z3 = z2 + P.lipH;               // top of the lip

// Face.
const face = rect(0, 0, z1);

// Collar: the screw bars along the top and bottom, and thin side strips
// for the MDF side walls to glue to. The side strips stop short of the
// middle, where the speaker baskets come close to the sides.
const collarParts = [
  box(-hx, hx, hy - P.barWidth, hy, z1, z2),
  box(-hx, hx, -hy, -hy + P.barWidth, z1, z2),
];
for (const sx of [-1, 1]) {
  const x0 = sx > 0 ? hx - P.sideWall : -hx, x1 = sx > 0 ? hx : -hx + P.sideWall;
  collarParts.push(box(x0, x1, P.sideGapY, hy - P.barWidth + 0.01, z1, z2));
  collarParts.push(box(x0, x1, -hy + P.barWidth - 0.01, -P.sideGapY, z1, z2));
}
const collar = union(...collarParts);

// Divider stub in the middle, with a slot on its back edge that the board
// divider sits in. The stub is wide enough to carry the slot's two ridges.
const ch = (P.foamT + P.slotClear) / 2;     // half the slot width
const stubHalf = ch + P.lipT;
const divider = box(-stubHalf, stubHalf, -hy + P.barWidth - 0.01, hy - P.barWidth + 0.01, z1, z2);
const dividerLip = union(
  box(-ch - P.lipT, -ch, -hy + P.barWidth, hy - P.barWidth, z2, z3),
  box(ch, ch + P.lipT, -hy + P.barWidth, hy - P.barWidth, z2, z3)
);


// Speaker holes and "=" tie slots.
const cuts = [];
for (const x of [-cx, cx]) {
  cuts.push(cylinder({ radius: holeR, height: z1 + 2, center: [x, 0, z1 / 2], segments: seg }));
  const yOut = P.tabTip / 2 + P.tipClear + P.tieSlotWidth / 2;
  const rr = P.tieSlotWidth / 2, half = P.tieSlotLen / 2 - rr;
  for (const s of [-1, 1]) {
    for (const y of [P.screwSpacing / 2, yOut]) {
      const c = (dx) => cylinder({ radius: rr, height: z1 + 2, center: [x + dx, s * y, z1 / 2], segments: 24 });
      cuts.push(hull(c(-half), c(half)));
    }
  }
}
// Cut the holes through the face only, then add the collar on its back.
const plate = union(subtract(face, ...cuts), collar, divider, dividerLip);
writeStl("speaker-plate.stl", plate);

// Spacer strip (print two).
const spacer = cuboid({ size: [P.spacerLen, P.barWidth, P.spacerT], center: [0, 0, P.spacerT / 2] });
writeStl("speaker-spacer-bar.stl", spacer);

// --- report ---
const f = (n) => n.toFixed(1);
const [[ax, ay, az], [bx, by, bz]] = measurements.measureBoundingBox(plate);
console.log(`Box with MDF sides: ${f(Wbox)} wide. Plate: ${f(bx - ax)} x ${f(by - ay)} mm, ${f(bz - az)} mm tall as printed; ${f(measurements.measureVolume(plate) / 1000)} cm3`);
console.log(`Screw bars: ${P.barWidth} mm wide x ${P.collarDepth} mm deep behind a ${P.plateT} mm face (${P.plateT + P.collarDepth} mm of solid for screws)`);
console.log(`Spacer bars: ${P.spacerLen} x ${P.barWidth} x ${P.spacerT} mm (print 2)`);

const t = P.foamT;
const wallLen = P.shallowDepth - z2 - t;         // walls run from the collar back to the back panel
const deepExtra = P.depth - P.shallowDepth;      // the middle tray sticks out this much further
console.log(`\nCut list (${t} mm board; front face to back = ${P.shallowDepth} mm at the sides, ${P.depth} in the middle):`);
console.log(`  Side walls          2 x  ${f(H)} x ${f(P.shallowDepth)}   (full height and depth: glue onto the plate's side edges)`);
console.log(`  Top & bottom walls  2 x  ${f(W)} x ${f(wallLen)}   (between the sides, butted onto the screw bars)`);
console.log(`  Back panel          1 x  ${f(W)} x ${f(H)}   (between the sides) with a ${f(P.deepWidth - 2 * t)} x ${f(H - 2 * t)} hole in the middle`);
console.log(`  Middle tray:`);
console.log(`    tray top & bottom 2 x  ${f(P.deepWidth)} x ${f(deepExtra - t)}`);
console.log(`    tray sides        2 x  ${f(H - 2 * t)} x ${f(deepExtra - t)}`);
console.log(`    tray back         1 x  ${f(P.deepWidth)} x ${f(H)}`);
console.log(`  Divider             1 x  ${f(H - 2 * t)} x ${f(P.depth - z2 - t)}   (passes through the back-panel hole into the tray)`);
