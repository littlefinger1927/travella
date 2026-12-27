/**
 * Signpost: a post on a round foot with three blank arms. Nothing is written on
 * any of them. The arm nearest the pointer swings round toward it (by at most
 * `reach` degrees) and takes the bright stroke.
 */
import HL from "./kernel";

const {
  Cam, fit, hull, poly, proj, unproj, rad, clamp, circ, prism, facing, solid, put,
  spring, stepS, disposer, mk, pointer, register, fillet,
} = HL;

const TOP = 132, R = 4.5, T = 6, H = 20, LEN = 66, TIP = 17, IN = 5;
// height of each arm's middle, and where it points at rest
const ARMS = [{ z: 46, a: 118 }, { z: 78, a: -32 }, { z: 110, a: 168 }];

/** Draws the signpost into `svg` and makes it answer the pointer over `stage`. Returns the clean-up. */
export function mountSignpost(stage, svg, reach = 75) {
  const bag = disposer();
  const C = Cam(45, 0.5, 1.6);
  const span = LEN + TIP;
  fit(C, [[-span, -span, 0], [span, span, 0], [span, -span, TOP], [-span, span, TOP]], 200, 180);
  const P = proj(C), front = facing(C);
  const g = mk("g", {}, svg);

  const behind = mk("g", {}, g), post = mk("g", {}, g), before = mk("g", {}, g);

  // the foot, the pole and its cap: these never move
  const block = (r, b, z0, z1) => put(solid(post), prism(P, front, circ(r, 40), circ(r - b, 40), z0, z1));
  block(30, 2.5, 0, 7);
  block(13, 1.5, 7, 12);
  block(R, 1, 12, TOP);
  block(7.5, 1.2, TOP, TOP + 6);

  const arms = ARMS.map((arm) => {
    const el = mk("g", {});
    return { ...arm, el, sil: mk("path", { class: "sil" }, el), face: mk("path", { class: "nf lo" }, el), angle: spring(arm.a), drawn: null };
  });

  function draw(arm) {
    const th = arm.angle.x;
    if (th === arm.drawn) return;
    arm.drawn = th;
    const c = Math.cos(rad(th)), s = Math.sin(rad(th));
    // which broad face looks at the camera
    const side = c - s >= 0 ? 1 : -1;
    const outline = [[-IN, -H / 2], [LEN, -H / 2], [LEN + TIP, 0], [LEN, H / 2], [-IN, H / 2]];
    const face = (w) => fillet(outline.map(([u, z]) => P(u * c - w * s, u * s + w * c, arm.z + z)), [3, 4, 3, 4, 3]);
    const near = face((side * T) / 2), far = face((-side * T) / 2);
    arm.sil.setAttribute("d", poly(hull(near.concat(far))));
    arm.face.setAttribute("d", poly(near));
    // an arm pointing away passes behind the pole
    const layer = c + s < 0 ? behind : before;
    if (arm.el.parentNode !== layer) layer.appendChild(arm.el);
  }

  const B = register(stage, (dt) => {
    let moving = false;
    for (const arm of arms) {
      moving = stepS(arm.angle, dt) || moving;
      draw(arm);
    }
    return moving;
  });
  bag.add(B.unregister);

  let chosen = -1;
  const light = () => arms.forEach((arm, i) => arm.sil.classList.toggle("hi", i === (chosen < 0 ? 1 : chosen)));
  light();
  arms.forEach(draw);

  // distance from the pointer to each arm as it rests, so picking never chases a moving arm
  const rest = arms.map((arm) => {
    const c = Math.cos(rad(arm.a)), s = Math.sin(rad(arm.a));
    return [P(0, 0, arm.z), P((LEN + TIP) * c, (LEN + TIP) * s, arm.z)];
  });
  const distance = ([x, y], [[ax, ay], [bx, by]]) => {
    const t = clamp(((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2), 0, 1);
    return Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay));
  };

  function choose(point) {
    let next = -1, best = 80;
    if (point) rest.forEach((line, i) => {
      const d = distance(point, line);
      if (d < best) { best = d; next = i; }
    });
    arms.forEach((arm, i) => {
      let to = arm.a;
      if (i === next) {
        const [x, y] = unproj(C, point[0], point[1], arm.z);
        const turn = ((Math.atan2(y, x) * 180) / Math.PI - arm.a + 540) % 360 - 180;
        to = arm.a + clamp(turn, -reach, reach);
      }
      arm.angle.t = to;
    });
    chosen = next;
    light();
    B.wake();
  }

  bag.add(pointer(stage, { move: (p) => choose(p), leave: () => choose(null) }));
  bag.add(() => svg.replaceChildren());

  return bag.dispose;
}
