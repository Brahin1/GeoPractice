// Animate the sheet in discrete poses. The page keeps its layout and its
// contents throughout, including the live map canvas and scrollable facts.
const paperAnimations = new WeakMap();
let creasePrint;
function makeCreasePrint() {
  const tile = document.createElement("canvas");
  tile.width = 640;
  tile.height = 480;
  const pen = tile.getContext("2d");
  const points = [
    [0, 0],
    [640, 0],
    [640, 480],
    [0, 480],
  ];
  for (let i = 1; i <= 95; i++) {
    points.push([640 * ((i * 0.75487766) % 1), 480 * ((i * 0.56984029) % 1)]);
  }
  const mesh = d3.Delaunay.from(points);
  const heights = points.map((_, i) => Math.sin(i * 123.17) * 28);
  const triangles = mesh.triangles;
  for (let i = 0; i < triangles.length; i += 3) {
    const a = triangles[i],
      b = triangles[i + 1],
      c = triangles[i + 2];
    const [x, y] = points[a];
    const ux = points[b][0] - x,
      uy = points[b][1] - y,
      uz = heights[b] - heights[a];
    const vx = points[c][0] - x,
      vy = points[c][1] - y,
      vz = heights[c] - heights[a];
    const nx = uy * vz - uz * vy,
      ny = uz * vx - ux * vz,
      nz = ux * vy - uy * vx;
    const light = ((nx + ny) * Math.sign(nz)) / Math.hypot(nx, ny, nz);
    pen.beginPath();
    pen.moveTo(x, y);
    pen.lineTo(...points[b]);
    pen.lineTo(...points[c]);
    pen.closePath();
    pen.globalAlpha = Math.min(0.8, Math.abs(light) * 0.78);
    pen.fillStyle = light > 0 ? "#fffef1" : "#3d2f21";
    pen.fill();
    pen.globalAlpha = 0.16;
    pen.strokeStyle = "#fff9ed";
    pen.stroke();
  }
  return tile.toDataURL();
}

function paperMotion(
  sheet,
  opening,
  { duration = 380, delay = 0, detail = false, done } = {},
) {
  const previous = paperAnimations.get(sheet);
  if (previous) previous.cancel();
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
  const poses = [
    [1, 1, 0, 0],
    [0.97, 0.94, 1, 0.18],
    [0.9, 0.81, -2, 0.38],
    [0.79, 0.7, 3, 0.57],
    [0.61, 0.56, -5, 0.7],
    [0.45, 0.37, 8, 0.84],
    [0.29, 0.26, -9, 0.94],
    [0.16, 0.18, 14, 1],
    [0.07, 0.075, 20, 1],
  ];
  if (opening) poses.reverse();
  const fullHeight = detail ? sheet.offsetHeight : 0;
  const frames = poses.map(([sx, sy, angle, depth], index) => {
    const edge = (v) => v * depth;
    const path = [
      [edge(11), edge(17)],
      [23, edge(3)],
      [47, edge(11)],
      [78, edge(2)],
      [100 - edge(7), edge(19)],
      [100 - edge(14), 43],
      [100 - edge(3), 68],
      [100 - edge(17), 100 - edge(10)],
      [63, 100 - edge(5)],
      [38, 100 - edge(14)],
      [edge(18), 100 - edge(4)],
      [edge(4), 72],
      [edge(12), 40],
    ];
    return {
      ...(detail ? {height: Math.round(fullHeight*sy)+"px"} : {}),
      scale: detail ? (1-depth*.17)+" "+(1-depth*.34) : sx+" "+sy,
      rotate: (detail ? angle * 0.18 : angle) + "deg",
      clipPath:
        "polygon(" + path.map(([x, y]) => x + "% " + y + "%").join(",") + ")",
      opacity:
        depth === 1 && (opening ? index === 0 : index === poses.length - 1)
          ? 0
          : 1,
      easing: "steps(1,end)",
    };
  });
  const timing = { duration, delay, fill: "both" };
  const motion = sheet.animate(frames, timing);
  const shading = creases.animate(
    poses.map((p) => ({ opacity: p[3], easing: "steps(1,end)" })),
    timing,
  );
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
