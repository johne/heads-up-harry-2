// Harry's speaker box: one-piece rectangular enclosure for two Boss Chaos CH3220
// (3.5") speakers side by side, each in its own sealed chamber. The speakers'
// own flanges close the front.
//
//   node box.js            -> speaker-box.stl here and in ~/Downloads (and prints the sizes)
//
// The back is stepped: 4" deep in the middle (between the cage tubes),
// 2.5" at the sides. Print it OPEN FRONT UP (deep middle on the bed), with
// supports under the shallow sides (outside) and under the front panel
// (inside, removed through the speaker holes). Each speaker has two
// keyhole tabs (pointing straight up and down); each tab is held by a zip
// tie through an "=" pair of slots in the front panel (silicone them after
// tying). screwEars adds screw bosses instead. Two 10 mm bars across the
// top and bottom of the face (4 mm proud, solid ribs behind them inside)
// take #8 screws through Harry's plastic frame.
//
// All sizes are millimetres. Values marked GUESS must be measured on the
// real parts before printing.

const { primitives, booleans, transforms, hulls, extrusions, measurements } = require("@jscad/modeling");
const { writeStl } = require("./stl");

const P = {
  // --- speakers ---
  holeD: 80.5,          // front hole per speaker (spec cutout 78 + 2.5 for printer slop)
  flangeD: 89,          // round part of the speaker frame
  flangeGap: 3,         // gap between the two flanges so neither pinches the other
  screwEars: false,     // false: flanges just sit on the rim, held on with zip ties
  screwSpacing: 106,    // GUESS: keyhole centre to centre across the speaker (measure!)

  // --- box ---
  rimOuterD: 89,        // sets the width: 92 + 89 = 181 = 89 + 3 + 89, so each
                        // speaker frame sits fully on the box, flush with its side
  height: 165.1,        // body height (6.5")
                        // null = short box that stops just before the tab holes
  keyholeR: 2.5,        // GUESS: radius of the round end of each tab's keyhole
  tieGap: 2.5,          // room between box edge and keyhole for a zip tie
  corner: 3,            // outside corner radius (0 = sharp)
  depth: 101.6,         // deepest, in the middle between the cage tubes (4")
  shallowDepth: 63.5,   // the sides, in front of the cage tubes (2.5")
  deepWidth: 120,       // GUESS: width of the deep middle. Tubes 6" centre to
                        // centre, 1" thick, ~3 mm clearance (measure!)
  wall: 3,              // side walls
  back: 3,              // back wall (on the bed)
  front: 5,             // front panel thickness
  divider: 3,           // wall between the two chambers (0 = one shared chamber)
  flare: 0,             // 45-degree flare under the front panel (0 = flat; print with supports)

  // --- tab tie slots: "=" pair through the front panel under each tab ---
  // The zip tie goes down through the keyhole and the inner slot, under the
  // panel, up out of the outer slot just past the tab tip, and back over the
  // tab. Fill the slots with silicone once tied.
  tabTies: true,
  tabTip: 124,          // GUESS: speaker tab tip to tab tip (measure!)
  tipClear: 1,          // gap from the tab tip to the outer slot
  tieSlotLen: 6,        // along x: fits ties up to ~4.8 mm wide
  tieSlotWidth: 2.5,    // along y: fits the tie's thickness

  // --- screw ears (heat-set inserts) ---
  insertHoleD: 4.0,     // GUESS: hole for an M3 insert (use your insert's spec)
  insertDepth: 6,       // GUESS: insert length + 1
  bossD: 10,
  earThick: 10,

  // --- mounting bars: for #8 screws through Harry's plastic frame ---
  mountBars: true,      // bar across the full width, top and bottom of the face
  barLength: 177.8,     // bars stay 7" long, centred, even though the box is wider
  barWidth: 10,         // top-to-bottom width of each bar
  barProud: 4,          // how far it stands out in front of the face
  barRib: 10,           // solid plastic under the front panel behind each bar:
                        // 4 + 5 + 10 = 19 mm of solid for the screws

  // --- wiring / mounting ---
  wireHoleD: 6,         // through the back, one per chamber
  zipTies: false,       // loops on the top & bottom walls for tying to the cage
  tieSlotW: 5.5,        // fits a ~4.8 mm zip tie
  tieSlotT: 2.2,
  tieLoopX: 30,         // loops at x = +/- this

  segments: 128,
};

const R = P.rimOuterD / 2;               // outer radius of each pocket
const Ri = R - P.wall;                   // inner radius
const holeR = P.holeD / 2;
const cx = (P.flangeD + P.flangeGap) / 2; // speaker centres at x = +/- cx
const D = P.depth;
const seg = P.segments;

const { cylinder, cylinderElliptic, cuboid, roundedRectangle } = primitives;
const { union, subtract, intersect } = booleans;
const { translate } = transforms;
const { hull } = hulls;
const { extrudeLinear } = extrusions;

// Box height: the tabs point straight up and down, so the box must stop
// short of the keyhole screws (at +/- screwSpacing/2) to leave room for a
// zip tie through each keyhole.
const H = P.height || P.screwSpacing - 2 * (P.keyholeR + P.tieGap);
const W = 2 * cx + 2 * R;
const hy = H / 2;                         // half height (outside)

// Rounded-rectangle prism, shrunk inward by `inset`, from z0 to z1.
function outline(inset, z0, z1) {
  const r = Math.max(0.01, P.corner - inset);
  const shape = roundedRectangle({ size: [W - 2 * inset, H - 2 * inset], roundRadius: r, segments: 32 });
  return translate([0, 0, z0], extrudeLinear({ height: z1 - z0 }, shape));
}

// Box from z0 to z1 given min/max corners.
function box(x0, x1, y0, y1, z0, z1) {
  return cuboid({
    size: [x1 - x0, y1 - y0, z1 - z0],
    center: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2],
  });
}

// --- solid parts ---
// Outside: full-width shallow part at the front, deep part in the middle.
const zs = D - P.shallowDepth;           // where the shallow sides' back face sits
const dw = P.deepWidth / 2;
const parts = [outline(0, zs, D), box(-dw, dw, -hy, hy, 0, zs + 1)];

// Screw ears: a boss flush with the front rim under each keyhole tab, with a
// sloped underside back to the wall so it prints without support.
const yh = P.screwSpacing / 2;
const bossR = P.bossD / 2;
const ears = [];
for (const x of P.screwEars ? [-cx, cx] : []) {
  for (const s of [-1, 1]) {
    const reach = yh + bossR - (hy - P.wall);            // how far the ear sticks out from the inner wall
    const drop = reach + 2;                   // >= reach keeps the slope at 45 degrees or steeper
    const boss = cylinder({ radius: bossR, height: P.earThick, center: [x, s * yh, D - P.earThick / 2], segments: 48 });
    const foot = s > 0
      ? box(x - bossR, x + bossR, hy - P.wall, hy, D - P.earThick - drop, D)
      : box(x - bossR, x + bossR, -hy, -hy + P.wall, D - P.earThick - drop, D);
    ears.push(hull(boss, foot));
  }
}
parts.push(...ears);

// Zip-tie loops on the top and bottom walls, standing on the bed.
const loopOuter = P.tieSlotT + 2.5;
const loopH = P.tieSlotW + 6;
if (P.zipTies) {
  for (const x of [-P.tieLoopX, P.tieLoopX]) {
    for (const s of [-1, 1]) {
      const y0 = s > 0 ? hy - 0.5 : -hy - loopOuter;
      const y1 = s > 0 ? hy + loopOuter : -hy + 0.5;
      const yw0 = s > 0 ? hy - 0.5 : -hy - 0.5;
      const yw1 = s > 0 ? hy + 0.5 : -hy + 0.5;
      parts.push(hull(
        box(x - 5, x + 5, y0, y1, 0, loopH),
        box(x - 5, x + 5, yw0, yw1, 0, loopH + loopOuter + 1) // sloped top
      ));
    }
  }
}

let body = union(...parts);

// --- cut-outs ---
const flareTop = D - P.front;
const flareBot = flareTop - P.flare;
const cones = P.flare <= 0 ? null : union(
  ...[-cx, cx].map((x) => cylinderElliptic({
    height: P.flare,
    startRadius: [holeR + P.flare, holeR + P.flare], // bottom (wide)
    endRadius: [holeR, holeR],                       // top (= front hole)
    center: [x, 0, (flareTop + flareBot) / 2],
    segments: seg,
  }))
);
const cavity = P.flare > 0
  ? union(outline(P.wall, P.back, flareBot + 0.01), intersect(outline(P.wall, flareBot, flareTop), cones))
  : union(outline(P.wall, zs + P.back, flareTop), box(-dw + P.wall, dw - P.wall, -hy + P.wall, hy - P.wall, P.back, zs + P.back + 0.01));

const cuts = [
  cavity,
  ...[-cx, cx].map((x) => cylinder({ radius: holeR, height: P.front + 2, center: [x, 0, D - P.front / 2], segments: seg })),
  ...[-cx, cx].map((x) => cylinder({ radius: P.wireHoleD / 2, height: P.back + 2, center: [x, 0, P.back / 2], segments: 32 })),
];
for (const x of P.screwEars ? [-cx, cx] : []) {
  for (const s of [-1, 1]) {
    cuts.push(cylinder({ radius: P.insertHoleD / 2, height: P.insertDepth + 0.01, center: [x, s * yh, D - P.insertDepth / 2], segments: 32 }));
  }
}
if (P.zipTies) {
  for (const x of [-P.tieLoopX, P.tieLoopX]) {
    for (const s of [-1, 1]) {
      const y0 = s > 0 ? hy - 0.01 : -hy - P.tieSlotT;
      const y1 = s > 0 ? hy + P.tieSlotT : -hy + 0.01;
      cuts.push(box(x - 6, x + 6, y0, y1, 3, 3 + P.tieSlotW));
    }
  }
}

body = subtract(body, ...cuts);

// Divider: seals the left and right chambers from each other (stereo).
let dividerVol = 0;
if (P.divider > 0) {
  const t = P.divider / 2;
  const wall = intersect(outline(P.wall - 0.01, 0, D - P.front + 0.01), box(-t, t, -hy + P.wall - 0.01, hy - P.wall + 0.01, P.back - 0.01, D));
  dividerVol = measurements.measureVolume(wall);
  body = union(body, wall);
}
const slots = [], bars = [];

// Tab tie slots: an "=" pair per tab, both slots running sideways (x):
// one right under the keyhole, one just past the tab tip.
const blocksVol = 0;
if (P.tabTies) {
  const yk = P.screwSpacing / 2;
  const yOut = P.tabTip / 2 + P.tipClear + P.tieSlotWidth / 2;
  slots.length = 0;
  const rr = P.tieSlotWidth / 2;
  for (const x of [-cx, cx]) {
    for (const s of [-1, 1]) {
      for (const y of [yk, yOut]) {
        const c = (dx) => cylinder({ radius: rr, height: P.front + 2, center: [x + dx, s * y, D - P.front / 2], segments: 24 });
        const half = P.tieSlotLen / 2 - rr;
        slots.push(hull(c(-half), c(half)));
      }
    }
  }
  body = subtract(body, ...slots);
}
// Mounting bars on the face, plus solid ribs inside behind them.
let ribVol = 0;
if (P.mountBars) {
  const b = P.barWidth;
  const ribs = [];
  for (const s of [-1, 1]) {
    const yIn = s * (hy - b), yOut = s * hy;           // bar spans the outer barWidth
    bars.push(intersect(outline(0, D - 0.01, D + P.barProud), box(-P.barLength / 2, P.barLength / 2, Math.min(yIn, yOut), Math.max(yIn, yOut), D - 0.01, D + P.barProud)));
    // Rib under the panel from the bar's inner edge to the wall, with a 45-degree underside.
    const yW = s * (hy - P.wall);
    const top = D - P.front + 0.01, bot = top - P.barRib;
    const reach = Math.abs(yW - yIn);
    ribs.push(hull(
      box(-W / 2, W / 2, Math.min(yIn, yW), Math.max(yIn, yW), bot, top),
      box(-W / 2, W / 2, Math.min(yW, yW - s * 0.01), Math.max(yW, yW - s * 0.01), bot - reach, top)
    ));
  }
  const rib = intersect(union(...ribs), outline(P.wall - 0.01, 0, D));
  ribVol = measurements.measureVolume(rib);
  body = union(body, ...bars, rib);
}
body = require("@jscad/modeling").modifiers.generalize({ snap: true, triangulate: true, simplify: true }, body);

// --- report + write ---
const [[x0, y0, z0], [x1, y1, z1]] = measurements.measureBoundingBox(body);
const air = measurements.measureVolume(cavity) + 2 * Math.PI * holeR * holeR * P.front;
const speakersDisplace = 2 * 60000; // rough: basket + magnet of each CH3220, ~60 cm3

const f = (n) => n.toFixed(1);
writeStl("speaker-box.stl", body);
console.log(`Outside (incl. ears/loops): ${f(x1 - x0)} wide x ${f(y1 - y0)} tall x ${f(z1 - z0)} deep mm`);
console.log(`Box body: ${f(W)} wide x ${f(H)} tall; tie slots at y = +/-${f(P.screwSpacing / 2)} and +/-${f(P.tabTip / 2 + P.tipClear + P.tieSlotWidth / 2)}`);
console.log(`Speaker centres ${f(2 * cx)} apart; flanges span ${f(2 * cx + P.flangeD)} mm`);
console.log(`Seal rim beside each hole: ${f(R - holeR)} mm; above/below: ${f(hy - holeR)} mm`);
const net = air - dividerVol - blocksVol - ribVol - speakersDisplace;
console.log(`Air inside: about ${(net / 1e6).toFixed(2)} L total, ${(net / 2e6).toFixed(2)} L per chamber (after speakers)`);
console.log(`Plastic: about ${f(measurements.measureVolume(body) / 1000)} cm3`);

// Fit-test face: just the front panel (thin) with the speaker holes, tie
// slots and the outside part of the mounting bars. Print it bars up.
const faceT = 2.4;
const face = translate([0, 0, -(D - faceT)], union(
  subtract(
    outline(0, D - faceT, D),
    ...[-cx, cx].map((x) => cylinder({ radius: holeR, height: faceT + 2, center: [x, 0, D - faceT / 2], segments: seg })),
    ...slots
  ),
  ...bars
));
writeStl("speaker-box-face-test.stl", face);
