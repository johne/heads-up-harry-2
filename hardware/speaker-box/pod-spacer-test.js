// Test piece for the uneven spacers: all four across one of Harry's frame bars,
// on a flat base that stands in for the fronts of both boxes.
//   node pod-spacer-test.js  -> speaker-pod-test-spacers-wide.stl
// Print one, flat side down.
const { primitives, booleans, transforms, measurements } = require("@jscad/modeling");
const { writeStl } = require("./stl");
const { P, front } = require("./pod-front");
const { translate, rotateZ } = transforms;

const BASE = 4;           // stiff enough not to bend to fit the frame
const barMid = (P.frameSpan + P.frameOpening) / 4;
const barH = (P.frameSpan - P.frameOpening) / 2;
const total = 2 * P.width + P.gap, cx = (P.width + P.gap) / 2;

// The real spacers: the top pair cut off one front, and the same pair turned
// around for the other side.
const cut = primitives.cuboid({ size: [200, barH + 2, 60], center: [0, barMid, P.frontT + 30] });
const pair = translate([0, -barMid, BASE - P.frontT], booleans.intersect(front, cut));
const base = primitives.cuboid({ size: [total, barH, BASE], center: [0, 0, BASE / 2] });
const strip = booleans.union(base, translate([cx, 0, 0], pair), translate([-cx, 0, 0], rotateZ(Math.PI, pair)));

writeStl("speaker-pod-test-spacers-wide.stl", strip);
console.log("test piece", JSON.stringify(measurements.measureBoundingBox(strip)), (measurements.measureVolume(strip) * 1.24 / 1000).toFixed(0), "g solid");
