// Paper transitions: a sheet crumples into a ball and opens back out, the
// country scroll unrolls from its top roller, and details unfold like a note.
const paperAnimations = new WeakMap();
let creasePrint;

// Soft creases: many faint ridges, each with a lit side and a shaded side.
function makeCreasePrint() {
  const W = 720,
    H = 540;
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const p = c.getContext("2d");
  let seed = 1201;
  const random = () =>
    (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
  // Creases radiate from where the paper was gripped.
  const centers = [
    [W * 0.42, H * 0.46],
    [W * 0.7, H * 0.3],
    [W * 0.28, H * 0.74],
  ];
  p.lineCap = "round";
  for (let i = 0; i < 70; i++) {
    const [cx, cy] = centers[i % centers.length];
    const a = random() * Math.PI * 2;
    const r0 = random() * 60,
      len = 140 + random() * 380;
    const x0 = cx + Math.cos(a) * r0,
      y0 = cy + Math.sin(a) * r0;
    const bend = (random() - 0.5) * 0.5;
    const x1 = x0 + Math.cos(a + bend) * len,
      y1 = y0 + Math.sin(a + bend) * len;
    const nx = -Math.sin(a),
      ny = Math.cos(a);
    const strength = 0.25 + random() * 0.6;
    for (const [off, w, color] of [
      [-2.5, 6, `rgba(70,45,20,${0.1 * strength})`],
      [-0.7, 1.6, `rgba(70,45,20,${0.32 * strength})`],
      [1, 2, `rgba(255,251,238,${0.5 * strength})`],
      [3.5, 7, `rgba(255,251,238,${0.14 * strength})`],
    ]) {
      p.strokeStyle = color;
      p.lineWidth = w;
      p.beginPath();
      p.moveTo(x0 + nx * off, y0 + ny * off);
      p.quadraticCurveTo(
        (x0 + x1) / 2 + nx * (off + bend * 30),
        (y0 + y1) / 2 + ny * (off + bend * 30),
        x1 + nx * off,
        y1 + ny * off,
      );
      p.stroke();
    }
  }
  // Broad shading so the ball reads as round.
  const g = p.createRadialGradient(W * 0.4, H * 0.38, 40, W / 2, H / 2, W * 0.65);
  g.addColorStop(0, "rgba(255,250,235,0.18)");
  g.addColorStop(1, "rgba(60,40,20,0.38)");
  p.fillStyle = g;
  p.fillRect(0, 0, W, H);
  return c.toDataURL();
}

// 28 points around the sheet's edge, pulled in toward a lumpy ball.
function crumpleShape(amount, seed) {
  const n = 28;
  const points = [];
  for (let i = 0; i < n; i++) {
    const s = (i / n) * 4;
    const side = Math.floor(s),
      f = s - side;
    const flat = [
      [f, 0],
      [1, f],
      [1 - f, 1],
      [0, 1 - f],
    ][side];
    const a = Math.atan2(flat[1] - 0.5, flat[0] - 0.5);
    const lump =
      0.3 + 0.045 * Math.sin(i * 2.7 + seed) + 0.025 * Math.sin(i * 5.3 + seed * 2);
    const ball = [0.5 + Math.cos(a) * lump, 0.5 + Math.sin(a) * lump * 1.05];
    // Each point starts moving at a slightly different moment.
    // Neighbours move together, so the edge folds in waves, not spikes.
    const lag =
      (Math.sin((i / n) * Math.PI * 6 + seed) * 0.35 +
        Math.sin((i / n) * Math.PI * 10 + seed * 1.7) * 0.15 +
        0.5) *
      0.24;
    const local = Math.max(0, Math.min(1, (amount - lag) / (1 - lag)));
    const e = local * local * (3 - 2 * local);
    // The edge pinches in and out on the way, so it wrinkles.
    const wrinkle = Math.sin(local * Math.PI) * 0.035 * Math.sin(i * 3.1 + seed);
    const x = flat[0] + (ball[0] - flat[0]) * e + Math.cos(a) * wrinkle;
    const y = flat[1] + (ball[1] - flat[1]) * e + Math.sin(a) * wrinkle;
    points.push((x * 100).toFixed(2) + "% " + (y * 100).toFixed(2) + "%");
  }
  return "polygon(" + points.join(",") + ")";
}

function paperMotion(sheet, opening, { duration = 560, delay = 0, done } = {}) {
  paperAnimations.get(sheet)?.cancel();
  if (reducedMotion.matches || !sheet.animate) {
    done?.();
    return;
  }
  creasePrint ??= makeCreasePrint();
  const creases = document.createElement("div");
  creases.className = "creases";
  creases.setAttribute("aria-hidden", "true");
  creases.style.backgroundImage = "url(" + creasePrint + ")";
  sheet.append(creases);
  const seed = Math.random() * 10;
  const steps = 14;
  const frames = [];
  const shade = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const amount = opening ? 1 - t : t;
    const e = amount * amount * (3 - 2 * amount);
    frames.push({
      clipPath: crumpleShape(amount, seed),
      transform: `translate(${(e * 4).toFixed(2)}%, ${(e * 12).toFixed(2)}%) rotate(${(e * -18).toFixed(2)}deg) scale(${(1 - e * 0.74).toFixed(3)})`,
      opacity: amount > 0.9 ? 1 - (amount - 0.9) / 0.1 : 1,
    });
    shade.push({ opacity: Math.min(1, amount * 1.7) });
  }
  const timing = {
    duration,
    delay,
    fill: "both",
    easing: opening ? "cubic-bezier(.2,.7,.3,1)" : "cubic-bezier(.5,.05,.7,.5)",
  };
  const motion = sheet.animate(frames, timing);
  const shading = creases.animate(shade, timing);
  function cancel() {
    motion.onfinish = null;
    motion.cancel();
    shading.cancel();
    creases.remove();
    paperAnimations.delete(sheet);
  }
  paperAnimations.set(sheet, { cancel });
  motion.onfinish = () => {
    cancel();
    done?.();
  };
}

// The country scroll unrolls downward from its top roller, and rolls back up.
function rollScroll(scroll, opening, done) {
  paperAnimations.get(scroll)?.cancel();
  if (reducedMotion.matches || !scroll.animate) {
    done?.();
    return;
  }
  const roller = scroll.querySelector(".roller.bottom");
  const body = scroll.querySelector("#profileBody");
  const closed = Math.max(0, scroll.offsetHeight - 8);
  const timing = {
    duration: opening ? 650 : 400,
    easing: opening ? "cubic-bezier(.2,.8,.25,1)" : "cubic-bezier(.6,0,.8,.4)",
    fill: "both",
  };
  const paper = [
    { clipPath: `inset(0 -20px ${closed}px -20px)` },
    { clipPath: "inset(0 -20px 0 -20px)" },
  ];
  const turn = [
    { transform: `translateY(${-closed}px)` },
    { transform: "translateY(0)" },
  ];
  const fade = opening
    ? [
        { transform: "translateY(-12px)", opacity: 0 },
        { transform: "none", opacity: 1, offset: 0.25 },
        { transform: "none", opacity: 1 },
      ]
    : [
        { opacity: 1 },
        { opacity: 1, offset: 0.75 },
        { transform: "translateY(-8px)", opacity: 0 },
      ];
  if (!opening) {
    paper.reverse();
    turn.reverse();
  }
  const drop = scroll.animate(fade, timing);
  const unroll = body.animate(paper, timing);
  const roll = roller?.animate(turn, timing);
  function cancel() {
    drop.onfinish = null;
    drop.cancel();
    unroll.cancel();
    roll?.cancel();
    paperAnimations.delete(scroll);
  }
  paperAnimations.set(scroll, { cancel });
  drop.onfinish = () => {
    cancel();
    done?.();
  };
}

// Switching countries while the scroll is open: the ink settles in again.
function refreshScroll(scroll) {
  if (reducedMotion.matches || !scroll.animate) return;
  scroll
    .querySelector("#profileBody")
    .animate(
      [
        { opacity: 0.15, filter: "blur(1.5px)" },
        { opacity: 1, filter: "blur(0px)" },
      ],
      { duration: 380, easing: "ease-out" },
    );
}

// The details panel opens like a folded note being turned down.
function unfoldDetail(panel, opening, done) {
  paperAnimations.get(panel)?.cancel();
  if (reducedMotion.matches || !panel.animate) {
    done?.();
    return;
  }
  const h = panel.scrollHeight;
  const frames = [
    { height: "0px", transform: "perspective(700px) rotateX(-88deg)", opacity: 0 },
    {
      height: h * 0.75 + "px",
      transform: "perspective(700px) rotateX(-25deg)",
      opacity: 1,
      offset: 0.55,
    },
    { height: h + "px", transform: "perspective(700px) rotateX(0deg)", opacity: 1 },
  ];
  if (!opening) frames.reverse();
  const motion = panel.animate(frames, {
    duration: opening ? 520 : 320,
    easing: opening ? "cubic-bezier(.2,.75,.3,1)" : "ease-in",
  });
  paperAnimations.set(panel, {
    cancel() {
      motion.onfinish = null;
      motion.cancel();
      paperAnimations.delete(panel);
    },
  });
  motion.onfinish = () => {
    paperAnimations.delete(panel);
    done?.();
  };
}
