// One speaker box ("pod") for one Boss Chaos CH3220, printed in two parts:
// the box with its face built in, and a flat back that glues on.
// Harry needs two pods, side by side, so print each file twice.
//
//   node pod.js  -> speaker-pod-box.stl and speaker-pod-back.stl
//                   (here and in ~/Downloads)
//
// Print the box FACE DOWN and the back LIP UP, as exported. No supports.

const { primitives, booleans, transforms, extrusions, measurements } = require("@jscad/modeling");
const { writeStl } = require("./stl");

const P = {
  width: 89,             // same as the speaker frame
  gap: 3,                // between the two pods (report only)
  height: 165.1,         // 6.5"
  depth: 63.5,           // 2.5" overall, including the back
  corner: 3,             // outer corner radius (less warping than sharp)
  wall: 2.4,
  faceT: 4,
  holeD: 80.5,           // 78 cutout + slop for the printer

  // Harry's frame has two horizontal bars across the front, 30 mm tall and
  // 140 mm from the top of one to the bottom of the other, centred on the box.
  // Four solid blocks behind the face line up with them, for #8 screws.
  frameSpan: 140,
  blockY: 30,            // same as the frame bars
  blockX: 30,            // from the outside edge of the box
  blockDepth: 15,        // including the face

  // solid pads behind the speaker's tabs. No pilot holes: the hole spacing is
  // a guess (106), so mark them from the real speaker.
  padX: 16,
  padY0: 44,             // from the speaker centre
  padY1: 64,
  padDepth: 12,          // including the face

  backT: 3,
  lipH: 4,               // ring on the back that drops inside the box
  lipT: 2,
  lipClear: 0.5,         // gap between the ring and the walls, per side
  wireD: 6.5,            // 1/4" hole
  wireY: -55,
};

const { cylinder, cuboid, roundedRectangle } = primitives;
const { union, subtract } = booleans;
const { translate } = transforms;
const { extrudeLinear } = extrusions;

const hy = P.height / 2;
function slab(inset, r, z0, z1) {
  const shape = roundedRectangle({ size: [P.width - 2 * inset, P.height - 2 * inset], roundRadius: r, segments: 32 });
  return translate([0, 0, z0], extrudeLinear({ height: z1 - z0 }, shape));
}
function block(x0, x1, y0, y1, z0, z1) {
  return cuboid({ size: [x1 - x0, y1 - y0, z1 - z0], center: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2] });
}

// --- box: z = 0 is the speaker face, on the bed ---
const boxH = P.depth - P.backT;
const innerR = Math.max(P.corner - P.wall, 0.5);
const shell = subtract(slab(0, P.corner, 0, boxH), slab(P.wall, innerR, P.faceT, boxH + 1));
const parts = [];
const ix = P.width / 2 - P.wall + 0.5;   // run 0.5 into the walls so they fuse
for (const s of [-1, 1]) {
  const y = (a, b) => (s > 0 ? [a, b] : [-b, -a]);
  const by = y(P.frameSpan / 2 - P.blockY, P.frameSpan / 2);
  const bx = P.width / 2 - P.blockX;     // inner edge of the blocks
  parts.push(block(bx, ix, ...by, P.faceT - 0.5, P.blockDepth));
  parts.push(block(-ix, -bx, ...by, P.faceT - 0.5, P.blockDepth));
  parts.push(block(-P.padX / 2, P.padX / 2, ...y(P.padY0, P.padY1), P.faceT - 0.5, P.padDepth));
}
const hole = cylinder({ radius: P.holeD / 2, height: P.faceT + 2, center: [0, 0, P.faceT / 2], segments: 128 });
const box = subtract(union(shell, ...parts), hole);

// --- back: outside on the bed, lip up ---
const li = P.wall + P.lipClear;
const rect = (inset, z0, z1) => block(-P.width / 2 + inset, P.width / 2 - inset, -hy + inset, hy - inset, z0, z1);
const lip = subtract(   // square corners: tiny rounded ones left open edges in the mesh
  rect(li, P.backT - 0.5, P.backT + P.lipH),
  rect(li + P.lipT, P.backT - 1, P.backT + P.lipH + 1)
);
const wire = cylinder({ radius: P.wireD / 2, height: P.backT + 2, center: [0, P.wireY, P.backT / 2], segments: 48 });
const back = subtract(union(slab(0, P.corner, 0, P.backT), lip), wire);

module.exports = { P, box, back };

if (require.main === module) {
  writeStl("speaker-pod-box.stl", box);
  writeStl("speaker-pod-back.stl", back);
  for (const [name, g] of [["box", box], ["back", back]]) {
    const [a, b] = measurements.measureBoundingBox(g);
    const cm3 = measurements.measureVolume(g) / 1000;
    console.log(`${name}: ${b.map((v, i) => (v - a[i]).toFixed(1)).join(" x ")} mm, ${cm3.toFixed(0)} cm3 = ${(cm3 * 1.24).toFixed(0)} g of PLA if solid`);
  }
  console.log(`Two pods side by side: ${2 * P.width + P.gap} mm wide`);
}
