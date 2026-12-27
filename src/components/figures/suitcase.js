/**
 * Suitcase: an open case holding nothing. The lid stands behind a shallow base
 * with slack straps on the left and a flat pocket on the right. Pointing at a
 * part swings the lid further back and gives that part the bright stroke.
 * The slider is how much further the lid swings, in degrees.
 */
import HL from "./kernel";

const {
  Cam, facing, fit, hull, open, poly, proj, unproj, rad, ringAt, rrect, run, prism, rings, solid, put,
  tdone, tset, tval, tween, disposer, mk, place, pointer, register,
} = HL;

const W = 150, D = 100, HB = 30, HLID = 13, R = 14, WT = 5, SPLIT = 82, REST = 102, FAR = 132;

const LR = (pts) => (pts[0][0] <= pts[pts.length - 1][0] ? pts : pts.slice().reverse());

/** Draws the suitcase into `svg` and makes it answer the pointer over `stage`. Returns the clean-up. */
export function mountSuitcase(stage, svg, value = 18) {
  const bag = disposer();
  const more = value;

  const C = Cam(45, 0.5, 1.36);
  const at = (v, t, th) => [v * Math.cos(rad(th)) - t * Math.sin(rad(th)), HB + v * Math.sin(rad(th)) + t * Math.cos(rad(th))];
  const corner = (u, v, th) => { const [y, z] = at(v, HLID, th); return [u, y, z]; };
  fit(C, [[0, D + 10, 0], [W, D, 0], [W, 0, 0], corner(0, D, REST), corner(W, D, REST), corner(0, D, FAR), corner(W, D, FAR)], 200, 166);
  const P = proj(C), front = facing(C);
  const g = mk("g", {}, svg);

  // the lid, painted first: it only ever stands behind the hinge
  const lid = mk("g", {}, g);
  const lidOut = rrect(0, 0, W, D, R, 6), lidIn = rrect(WT, WT, W - WT, D - WT, R - WT, 6);
  const shell = mk("path", { class: "sil" }, lid), lip = mk("path", { class: "nf" }, lid);
  const pocket = mk("path", { class: "nf lo" }, lid), mouth = mk("path", { class: "nf" }, lid);
  const pull = mk("circle", { r: 1.8, class: "dot m" }, lid);
  const pocketRing = rrect(15, 13, W - 15, D * 0.62, 8, 6);

  function drawLid(th) {
    const L = (u, v, t = 0) => { const [y, z] = at(v, t, th); return P(u, y, z); };
    const on = (ring, t) => ring.map((q) => L(q.u, q.v, t));
    shell.setAttribute("d", poly(hull(on(lidOut, 0).concat(on(lidOut, HLID)))));
    lip.setAttribute("d", poly(on(lidOut, 0)) + poly(on(lidIn, 0)));
    pocket.setAttribute("d", poly(on(pocketRing, 0)));
    // the pocket's elastic mouth, slack because nothing is in it
    const sag = [];
    for (let k = 0; k <= 16; k++) { const s = k / 16; sag.push(L(15 + s * (W - 30), D * 0.62 - 9 * Math.sin(Math.PI * s))); }
    mouth.setAttribute("d", open(sag));
    place(pull, L(W / 2, D * 0.62 - 9));
  }

  // the base: far half, what lies on its floor, then the near wall over the top
  const outer = rrect(0, 0, W, D, R, 6), inner = rrect(WT, WT, W - WT, D - WT, R - WT, 6);
  const path = (d, cls, parent = g) => mk("path", { d, class: cls }, parent);
  path(poly(hull(ringAt(P, outer, 0).concat(ringAt(P, outer, HB)))), "sil");
  path(poly(ringAt(P, inner, HB)), "nf");
  path(open(ringAt(P, run(inner, (q) => !front(q)), 4)), "nf lo");

  const F = (x, y) => P(x, y, 4);
  const band = (a, b) => [open([F(a[0] - 3, a[1] + 3), F(b[0] - 3, b[1] + 3)]), open([F(a[0] + 3, a[1] - 3), F(b[0] + 3, b[1] - 3)])].join("");
  const straps = [
    path(band([14, 14], [SPLIT - 14, D - 14]), "nf"),
    path(band([SPLIT - 14, 14], [14, D - 14]), "nf"),
    path(poly(ringAt(P, rrect(SPLIT / 2 - 9, D / 2 - 7, SPLIT / 2 + 9, D / 2 + 7, 4, 4), 5)), ""),
  ];
  path(open([P(SPLIT, WT, HB - 8), P(SPLIT, D - WT, HB - 8)]), "nf");
  path(open([F(SPLIT, WT), F(SPLIT, D - WT)]), "nf lo");
  const flat = [
    path(poly(ringAt(P, rrect(SPLIT + 10, 12, W - 12, D - 16, 8, 5), 4)), "nf"),
    path(open([F(SPLIT + 17, 28), F(W - 19, 28)]), "nf"),
  ];

  const iF = LR(ringAt(P, run(inner, front), HB)), oT = LR(ringAt(P, run(outer, front), HB)), oB = LR(ringAt(P, run(outer, front), 0));
  path(poly([...iF, oT[oT.length - 1], ...oB.slice().reverse(), oT[0]]), "fo");
  path(open(oT), "nf lo");
  path(open(iF), "nf");
  path(open([oT[0], ...oB, oT[oT.length - 1]]), "nf sil");

  // latches and a carry handle on the front
  const onFront = (ring) => ring.map((q) => P(q.u, D, q.v));
  for (const x of [30, W - 30]) path(poly(onFront(rrect(x - 7, HB - 11, x + 7, HB - 3, 2.5, 4))), "");
  const grip = [];
  for (const [x0, y0, x1, y1] of [[W / 2 - 24, D, W / 2 - 18, D + 9], [W / 2 + 18, D, W / 2 + 24, D + 9], [W / 2 - 24, D + 5, W / 2 + 24, D + 11]]) {
    const [ring, crease] = rings(x0, y0, x1, y1, 3, 1.2);
    const s = solid(g);
    put(s, prism(P, front, ring, crease, 9, 15));
    grip.push(s.sil);
  }

  const parts = { rest: grip, lid: [shell, mouth], straps, pocket: flat };
  const lidAngle = tween(REST);
  const B = register(stage, (_dt, now) => { drawLid(tval(lidAngle, now)); return !tdone(lidAngle, now); });
  bag.add(B.unregister);

  let act = "rest";
  const light = (key, on) => parts[key].forEach((el) => el.classList.toggle("hi", on));
  light("rest", true);

  function choose(next) {
    if (next === act) return;
    light(act, false); light(next, true);
    act = next;
    tset(lidAngle, next === "rest" ? REST : Math.min(FAR, REST + more), performance.now(), 0);
    B.wake();
  }

  // hit test on the plane of the rim, which never moves: behind the hinge is the lid
  function hit([sx, sy]) {
    const [x, y] = unproj(C, sx, sy, HB);
    if (y < 0) return x > -130 && x < W + 10 ? "lid" : "rest";
    if (x < -15 || x > W + 15 || y > D + 25) return "rest";
    return x < SPLIT ? "straps" : "pocket";
  }

  bag.add(pointer(stage, { move: (p) => choose(hit(p)), leave: () => choose("rest") }));
  bag.add(() => svg.replaceChildren());

  return bag.dispose;
}
