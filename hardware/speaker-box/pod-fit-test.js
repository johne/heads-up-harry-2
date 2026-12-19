// Quick fit test: thin slices of the real body and front where they join.
//   node pod-fit-test.js  -> speaker-pod-test-body.stl, speaker-pod-test-front.stl
// Print both as exported, with the same settings as the real parts.
const { primitives, booleans, transforms, measurements } = require("@jscad/modeling");
const { writeStl } = require("./stl");
const { P, front, makeBody } = require("./pod-front");
const { intersect, subtract } = booleans;

const BODY_T = 6;    // height of the ring, plus the pegs on top
const FRONT_T = 3;   // same as the peg height, so the sockets go right through
const slice = (z0, z1) => primitives.cuboid({ size: [200, 300, z1 - z0], center: [0, 0, (z0 + z1) / 2] });
const testBody = makeBody(BODY_T, 0);
// Windows above and below the speaker hole, just to save plastic.
const windows = [-1, 1].map((s) => primitives.cuboid({ size: [60, 25, 20], center: [0, s * 57.5, 0] }));
const testFront = subtract(intersect(front, slice(-1, FRONT_T)), ...windows);

writeStl("speaker-pod-test-body.stl", testBody);
writeStl("speaker-pod-test-front.stl", testFront);
for (const [n, g] of [["body", testBody], ["front", testFront]]) {
  const [a, b] = measurements.measureBoundingBox(g);
  console.log(n, b.map((v, i) => (v - a[i]).toFixed(1)).join(" x "), "mm,", (measurements.measureVolume(g) * 1.24 / 1000).toFixed(0), "g solid");
}
const placed = transforms.translate([0, 0, BODY_T], testFront);
console.log("overlap when assembled:", measurements.measureVolume(intersect(testBody, placed)));
