const $ = (id) => document.getElementById(id);
const MAP = [960, 480];
const SHEET_PAD = 28;
const TILE = 384;
const canvas = $("map");
const ctx = canvas.getContext("2d");
const outline = $("outline");
const border = outline.getContext("2d");
const shipsCanvas = $("ships");
const shipsCtx = shipsCanvas.getContext("2d");
const foldLayer = $("folds");
const hitContext = document.createElement("canvas").getContext("2d");
const projection = d3
  .geoEquirectangular()
  .scale(960 / (2 * Math.PI))
  .translate([480, 240]);
const path = d3.geoPath(projection);
const debug = new URLSearchParams(location.search).has("debug");
if (debug)
  addEventListener("error", (e) => {
    const out = $("loadStatus");
    if (out) out.textContent += " [" + e.message + " @" + (e.filename || "").split("/").pop() + ":" + e.lineno + "]";
  });

// Washes in the colours plates were tinted with after printing.
const palette = [
  "#c97b68",
  "#d5a64e",
  "#8eab6f",
  "#a487aa",
  "#df925c",
  "#b6ad57",
  "#c98d99",
  "#9a9cc4",
];
const PARCHMENT = [241, 229, 199];
const regions = [
  ["Africa", 19, 1, 70],
  ["Asia", 89, 39, 104],
  ["Europe", 15, 53, 49],
  ["North America", -98, 43, 87],
  ["South America", -59, -17, 76],
  ["Oceania", 145, -22, 66],
];
const oceans = [
  ["NORTH PACIFIC OCEAN", -150, 24, 1.15],
  ["SOUTH PACIFIC OCEAN", -122, -30, 1.15],
  ["NORTH ATLANTIC OCEAN", -40, 32, 1],
  ["SOUTH ATLANTIC OCEAN", -16, -24, 1],
  ["INDIAN OCEAN", 78, -22, 1.05],
  ["ARCTIC OCEAN", 40, 81, 0.8],
  ["SOUTHERN OCEAN", 60, -60, 0.8],
];
const roses = [
  [-30, -40, 24],
  [-150, 8, 28],
  [92, -38, 22],
];
const politicalCache = new Map();
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
let width = 0,
  height = 0,
  ratio = 1,
  base = 1;
let countries, states, cities, hydro, hydroDetail, relief;
let selected, target, hovered, hoveredRegion;
let transform = d3.zoomIdentity;
let needsDraw = false;
let lastMotion = 0;
let mapActive = false;

/* ---------- art ---------- */
const stock = paperStock();
const sea = (() => {
  try {
    return createSea($("sea"), stock);
  } catch (error) {
    console.warn("Animated sea unavailable", error);
    return null;
  }
})();
if (!sea) document.body.classList.add("no-webgl");
const scratch = document.createElement("canvas");
const scratchCtx = scratch.getContext("2d");
const paperPattern = scratchCtx.createPattern(stock, "repeat");
const ship = shipSprite();
foldLayer.style.backgroundImage = "url(" + foldPrint() + ")";
foldLayer.style.width = MAP[0] + 2 * SHEET_PAD + "px";
foldLayer.style.height = MAP[1] + 2 * SHEET_PAD + "px";

/* ---------- camera ---------- */
const samples = [];
let inertia = null;
const zoom = d3
  .zoom()
  .filter(
    (e) =>
      e.type !== "wheel" &&
      e.type !== "dblclick" &&
      (!e.ctrlKey || e.type === "touchstart") &&
      !e.button,
  )
  .on("start", (e) => {
    if (e.sourceEvent) {
      stopInertia();
      wheelGoal = null;
    }
    samples.length = 0;
  })
  .on("zoom", (e) => {
    transform = e.transform;
    lastMotion = performance.now();
    if (e.sourceEvent && /move/.test(e.sourceEvent.type)) {
      samples.push([lastMotion, transform.x, transform.y, transform.k]);
      while (samples.length > 6) samples.shift();
      if (hovered || hoveredRegion) {
        hovered = hoveredRegion = null;
        outlineDirty = true;
      }
    }
    requestDraw();
  })
  .on("end", (e) => {
    if (e.sourceEvent && /up|end/.test(e.sourceEvent.type)) startInertia();
    requestDraw();
  });
const surface = d3.select(canvas).call(zoom);
function startInertia() {
  if (reducedMotion.matches || samples.length < 2) return;
  const now = performance.now();
  const recent = samples.filter((s) => now - s[0] < 100);
  if (recent.length < 2) return;
  const a = recent[0],
    b = recent[recent.length - 1];
  if (Math.abs(b[3] / a[3] - 1) > 0.01 || b[0] === a[0]) return;
  const vx = (b[1] - a[1]) / (b[0] - a[0]),
    vy = (b[2] - a[2]) / (b[0] - a[0]);
  if (Math.hypot(vx, vy) < 0.25) return;
  inertia = { vx, vy, last: now };
}
function stopInertia() {
  inertia = null;
}
function stepInertia(now) {
  if (!inertia) return;
  const dt = Math.min(40, now - inertia.last);
  inertia.last = now;
  const decay = Math.exp(-dt / 300);
  inertia.vx *= decay;
  inertia.vy *= decay;
  if (Math.hypot(inertia.vx, inertia.vy) < 0.02) return stopInertia();
  surface.call(
    zoom.translateBy,
    (inertia.vx * dt) / transform.k,
    (inertia.vy * dt) / transform.k,
  );
}

// Wheel zoom eases toward its goal, so a mouse wheel glides instead of jumping.
let wheelGoal = null;
function zoomToward(k, p, rate) {
  const [lo, hi] = zoom.scaleExtent();
  stopInertia();
  surface.interrupt();
  wheelGoal = {
    k: Math.max(lo, Math.min(hi, k)),
    p,
    rate,
    last: performance.now(),
  };
  requestDraw();
}
canvas.addEventListener(
  "wheel",
  (e) => {
    e.preventDefault();
    const delta =
      -e.deltaY *
      (e.deltaMode === 1 ? 0.05 : e.deltaMode ? 1 : 0.002) *
      (e.ctrlKey ? 8 : 1);
    const from = wheelGoal ? wheelGoal.k : transform.k;
    const notched = Math.abs(e.deltaY) >= 50 || e.deltaMode;
    zoomToward(from * Math.pow(2, delta), d3.pointer(e, canvas), notched ? 10 : 24);
  },
  { passive: false },
);
canvas.addEventListener("dblclick", (e) => {
  zoomToward(transform.k * (e.shiftKey ? 0.45 : 2.2), d3.pointer(e, canvas), 8);
});
function stepWheel(now) {
  if (!wheelGoal) return;
  const dt = Math.min(50, now - wheelGoal.last) / 1000;
  wheelGoal.last = now;
  const f = 1 - Math.exp(-dt * (reducedMotion.matches ? 80 : wheelGoal.rate));
  const k = Math.exp(
    Math.log(transform.k) + (Math.log(wheelGoal.k) - Math.log(transform.k)) * f,
  );
  if (Math.abs(Math.log(wheelGoal.k / k)) < 0.002) {
    surface.call(zoom.scaleTo, wheelGoal.k, wheelGoal.p);
    wheelGoal = null;
  } else surface.call(zoom.scaleTo, k, wheelGoal.p);
}

function camera(lon, lat, k, animated = true, onDone) {
  const [x, y] = projection([lon, lat]);
  const goal = d3.zoomIdentity
    .translate(width / 2, height / 2)
    .scale(k)
    .translate(-x, -y);
  stopInertia();
  wheelGoal = null;
  const node = surface.interrupt();
  if (!animated || reducedMotion.matches) {
    node.call(zoom.transform, goal);
    onDone?.();
    return;
  }
  const from = transform;
  const a = [(width / 2 - from.x) / from.k, (height / 2 - from.y) / from.k, width / from.k];
  const b = [x, y, width / k];
  const duration = Math.max(
    520,
    Math.min(1800, d3.interpolateZoom(a, b).duration * 0.7),
  );
  node
    .transition()
    .duration(duration)
    .ease(d3.easeCubicInOut)
    .call(zoom.transform, goal)
    .on("end", () => onDone?.());
}
function worldView(animated = true) {
  camera(0, 4, base, animated);
}
function reset() {
  dismissProfile();
  if (!target) setMessage("");
  worldView();
}
function resize() {
  const w = canvas.clientWidth,
    h = canvas.clientHeight;
  const r = Math.min(devicePixelRatio || 1, 2);
  if (!w || !h || (w === width && h === height && r === ratio)) return;
  const center = width
    ? projection.invert(transform.invert([width / 2, height / 2]))
    : [0, 4];
  const level = width ? transform.k / base : 1;
  width = w;
  height = h;
  if (r !== ratio) tiles.clear();
  ratio = r;
  for (const c of [canvas, outline, shipsCanvas]) {
    c.width = Math.round(width * ratio);
    c.height = Math.round(height * ratio);
  }
  sea?.resize(width, height, Math.min(ratio, 1.5));
  const oldBase = base;
  base = Math.min(
    width / (MAP[0] + 2 * SHEET_PAD + 36),
    height / (MAP[1] + 2 * SHEET_PAD + 70),
  );
  zoom
    .scaleExtent([base * 0.8, base * 200])
    .translateExtent([
      [-SHEET_PAD - 300, -SHEET_PAD - 220],
      [MAP[0] + SHEET_PAD + 300, MAP[1] + SHEET_PAD + 220],
    ]);
  if (oldBase !== base) tiles.clear();
  camera(...center, base * level, false);
  requestDraw();
}
function requestDraw() {
  needsDraw = true;
}

/* ---------- tiles ---------- */
// The map is printed into 384px tiles at half-octave zoom steps. Panning only
// prints the new tiles at the edges, a few per frame, and coarser tiles stand
// in until finer ones are ready, so a gesture never waits on a full redraw.
const tiles = new Map();
let tileClock = 0;
function tileZ(k) {
  return Math.max(-1, Math.ceil(2 * Math.log2(k / base) - 0.05));
}
function tileScale(z) {
  return base * Math.pow(2, z / 2);
}
function tileKey(z, x, y) {
  return z + "/" + x + "/" + y;
}
function markStale(test) {
  for (const tile of tiles.values()) if (test(tile)) tile.stale = true;
  requestDraw();
}
function evictTiles() {
  if (tiles.size < 200) return;
  const list = [...tiles.values()]
    .filter((t) => t.z > 0 && t.used < tileClock)
    .sort((a, b) => a.used - b.used);
  for (const t of list.slice(0, tiles.size - 150)) tiles.delete(t.key);
}
function renderTile(z, tx, ty) {
  const key = tileKey(z, tx, ty);
  let tile = tiles.get(key);
  const px = Math.round(TILE * ratio);
  if (!tile) {
    const c = document.createElement("canvas");
    c.width = c.height = px;
    tile = { key, z, tx, ty, canvas: c };
    tiles.set(key, tile);
  }
  tile.stale = false;
  tile.ready = true;
  tile.used = tileClock;
  const ts = tileScale(z);
  const size = TILE / ts;
  tile.bounds = [tx * size, ty * size, (tx + 1) * size, (ty + 1) * size];
  printMap(tile.canvas.getContext("2d"), ts, tile.bounds, px);
  return tile;
}
function drawTiles(budget) {
  tileClock++;
  const k = transform.k;
  const z = tileZ(k);
  const ts = tileScale(z);
  const size = TILE / ts;
  const [mx0, my0] = transform.invert([0, 0]);
  const [mx1, my1] = transform.invert([width, height]);
  const edge = SHEET_PAD + 4;
  const x0 = Math.max(Math.floor(-edge / size), Math.floor(mx0 / size)),
    x1 = Math.min(Math.floor((MAP[0] + edge) / size), Math.floor(mx1 / size));
  const y0 = Math.max(Math.floor(-edge / size), Math.floor(my0 / size)),
    y1 = Math.min(Math.floor((MAP[1] + edge) / size), Math.floor(my1 / size));
  const want = [];
  const cx = (mx0 + mx1) / 2,
    cy = (my0 + my1) / 2;
  for (let ty = y0; ty <= y1; ty++)
    for (let tx = x0; tx <= x1; tx++) {
      const t = tiles.get(tileKey(z, tx, ty));
      if (!t || t.stale)
        want.push([
          (t ? 1e6 : 0) +
            Math.hypot((tx + 0.5) * size - cx, (ty + 0.5) * size - cy),
          tx,
          ty,
        ]);
    }
  want.sort((a, b) => a[0] - b[0]);
  const start = performance.now();
  let printed = 0;
  for (const [, tx, ty] of want) {
    if (printed && performance.now() - start > budget) break;
    renderTile(z, tx, ty);
    printed++;
  }
  if (printed < want.length) requestDraw();
  stats.tiles += printed;

  const snap = (v) => Math.round(v * ratio) / ratio;
  const blit = (img, sx, sy, sw, sh, mx0, my0, mx1, my1) => {
    const dx = snap(transform.x + mx0 * k),
      dy = snap(transform.y + my0 * k);
    const ex = snap(transform.x + mx1 * k),
      ey = snap(transform.y + my1 * k);
    ctx.drawImage(img, sx, sy, sw, sh, dx, dy, ex - dx, ey - dy);
  };
  const place = (tile) => {
    const [a, b, c, d] = tile.bounds;
    const px = tile.canvas.width;
    blit(tile.canvas, 0, 0, px, px, a, b, c, d);
  };
  for (let ty = y0; ty <= y1; ty++)
    for (let tx = x0; tx <= x1; tx++) {
      const tile = tiles.get(tileKey(z, tx, ty));
      if (tile?.ready) {
        tile.used = tileClock;
        place(tile);
        continue;
      }
      // Stand-ins: a coarser ancestor first, then finer children.
      let drawn = false;
      for (let pz = z - 1; pz >= Math.max(-1, z - 10) && !drawn; pz--) {
        const pts = tileScale(pz),
          psize = TILE / pts;
        const ptx = Math.floor(((tx + 0.5) * size) / psize),
          pty = Math.floor(((ty + 0.5) * size) / psize);
        const parent = tiles.get(tileKey(pz, ptx, pty));
        if (!parent?.ready) continue;
        parent.used = tileClock;
        const unit = parent.canvas.width / psize;
        blit(
          parent.canvas,
          (tx * size - ptx * psize) * unit,
          (ty * size - pty * psize) * unit,
          size * unit,
          size * unit,
          tx * size,
          ty * size,
          (tx + 1) * size,
          (ty + 1) * size,
        );
        drawn = true;
      }
      if (!drawn)
        for (const cz of [z + 1, z + 2]) {
          const csize = TILE / tileScale(cz);
          for (let yy = Math.floor((ty * size) / csize); yy * csize < (ty + 1) * size; yy++)
            for (let xx = Math.floor((tx * size) / csize); xx * csize < (tx + 1) * size; xx++) {
              const child = tiles.get(tileKey(cz, xx, yy));
              if (child?.ready) place(child);
            }
        }
    }
  evictTiles();
}

/* ---------- printing ---------- */
function ramp(v, a, b) {
  return Math.max(0, Math.min(1, (v - a) / (b - a)));
}
function overlaps(b, box, pad = 0) {
  return (
    b[1][0] >= box[0] - pad &&
    b[0][0] <= box[2] + pad &&
    b[1][1] >= box[1] - pad &&
    b[0][1] <= box[3] + pad
  );
}
const grid = new Path2D(path(d3.geoGraticule().step([15, 15])()));
const fineGrid = new Path2D(path(d3.geoGraticule().step([5, 5])()));
function printMap(pen, ts, box, px) {
  const t0 = performance.now();
  const detail = ts / base;
  const r = px / TILE;
  pen.setTransform(1, 0, 0, 1, 0, 0);
  pen.clearRect(0, 0, px, px);
  pen.setTransform(r * ts, 0, 0, r * ts, -box[0] * ts * r, -box[1] * ts * r);
  const u = 1 / ts; // one css pixel in map units
  const pad = 30 * u;
  const shown = countries.filter((c) => overlaps(c.bounds, box, pad));
  const hi = detail >= 2.8;
  const land = (c) => (hi && c.hi ? c.hi.land : c.shape);
  pen.lineJoin = pen.lineCap = "round";

  // Rhumb lines and wind roses belong to the open sea at world scale.
  const roseAlpha = 1 - ramp(detail, 2, 3.6);
  if (roseAlpha > 0) {
    pen.save();
    pen.globalAlpha = roseAlpha;
    pen.beginPath();
    pen.rect(0, 0, MAP[0], MAP[1]);
    pen.clip();
    for (const [lon, lat, size] of roses) {
      const [x, y] = projection([lon, lat]);
      pen.lineWidth = 0.5 * u;
      for (let i = 0; i < 32; i++) {
        const a = (i * Math.PI) / 16;
        pen.strokeStyle =
          i % 4 === 0 ? "#3c342860" : i % 2 ? "#8d3b2a33" : "#3f6b4a3a";
        pen.beginPath();
        pen.moveTo(x + Math.cos(a) * size * 0.95, y + Math.sin(a) * size * 0.95);
        pen.lineTo(x + Math.cos(a) * 1200, y + Math.sin(a) * 1200);
        pen.stroke();
      }
      drawRose(pen, x, y, size, u);
    }
    pen.restore();
  }

  // Water lining: ripples printed parallel to every coast, like engraved charts.
  const coastPaths = [];
  for (const c of shown) {
    const p = hi && c.hi ? c.hi.land : c.coast;
    if (p) coastPaths.push(p);
  }
  if (coastPaths.length) {
    const rings = [2.6, 5.4, 8.6, 12.4, 17];
    if (scratch.width !== px) scratch.width = scratch.height = px;
    const sc = scratchCtx;
    sc.setTransform(1, 0, 0, 1, 0, 0);
    sc.clearRect(0, 0, px, px);
    sc.setTransform(pen.getTransform());
    sc.lineJoin = sc.lineCap = "round";
    for (let i = rings.length - 1; i >= 0; i--) {
      const w = rings[i] * 2 * u;
      sc.globalAlpha = 0.55 - i * 0.09;
      sc.strokeStyle = "#3f6366";
      sc.lineWidth = w;
      for (const p of coastPaths) sc.stroke(p);
      sc.globalAlpha = 1;
      sc.globalCompositeOperation = "destination-out";
      sc.lineWidth = w - 0.9 * u;
      for (const p of coastPaths) sc.stroke(p);
      sc.globalCompositeOperation = "source-over";
    }
    // A calm, lighter band right along the shore.
    sc.globalCompositeOperation = "destination-over";
    sc.strokeStyle = "#c9d8cf";
    sc.lineWidth = rings[rings.length - 1] * 2 * u;
    sc.globalAlpha = 0.55;
    for (const p of coastPaths) sc.stroke(p);
    sc.globalAlpha = 1;
    sc.globalCompositeOperation = "source-over";
    pen.save();
    pen.setTransform(1, 0, 0, 1, 0, 0);
    pen.drawImage(scratch, 0, 0);
    pen.restore();
  }

  // Land in parchment, tinted faintly with each country's colour.
  for (const c of shown) {
    pen.fillStyle = c.fill;
    pen.fill(land(c));
  }
  // Border washes: a band of colour laid inside each frontier.
  for (const c of shown) {
    const [[a, b], [cc, d]] = c.bounds;
    if ((cc - a) * ts < 4 && (d - b) * ts < 4) continue;
    const shape = land(c);
    pen.save();
    pen.clip(shape);
    pen.strokeStyle = c.color;
    pen.globalAlpha = 0.2;
    pen.lineWidth = 24 * u;
    pen.stroke(shape);
    pen.globalAlpha = 0.45;
    pen.lineWidth = 9 * u;
    pen.stroke(shape);
    pen.restore();
  }
  if (relief && detail < 20) {
    pen.save();
    pen.globalCompositeOperation = "source-atop";
    pen.globalAlpha = 1 - ramp(detail, 5, 20);
    pen.drawImage(relief, 0, 0, MAP[0], MAP[1]);
    pen.restore();
  }

  // Lakes and rivers.
  const water = detail >= 5.6 && hydroDetail ? hydroDetail : hydro;
  if (water) {
    pen.fillStyle = "#bccdc4";
    pen.strokeStyle = "#4d6d6f";
    pen.lineWidth = 0.7 * u;
    for (const lake of water.lakes) {
      if (lake.area * ts * ts < 14 || !overlaps(lake.bounds, box, pad)) continue;
      pen.fill(lake.shape);
      pen.stroke(lake.shape);
    }
    const maxRank =
      detail < 1.4 ? 3 : detail < 2.8 ? 5 : detail < 5.6 ? 7 : detail < 11 ? 9 : 12;
    pen.strokeStyle = "#4f7380";
    pen.globalAlpha = 0.8;
    for (const river of water.rivers) {
      if (river.rank > maxRank || !overlaps(river.bounds, box, pad)) continue;
      pen.lineWidth =
        Math.max(0.5, 1.6 - river.rank * 0.12) * u * Math.min(1.7, Math.pow(detail, 0.14));
      pen.stroke(river.shape);
    }
    pen.globalAlpha = 1;
  }

  // Paper grain over the land (the sea gets its grain in the shader).
  pen.save();
  pen.globalCompositeOperation = "source-atop";
  const g = Math.pow(ts / base, 0.16) / ts;
  pen.scale(g, g);
  pen.globalAlpha = 0.9;
  pen.fillStyle = paperPattern;
  pen.fillRect(box[0] / g, box[1] / g, (box[2] - box[0]) / g, (box[3] - box[1]) / g);
  pen.restore();

  // Provinces and states, dashed like surveyed boundaries.
  const provinceAlpha = ramp(detail, 2.6, 4);
  if (provinceAlpha > 0) {
    pen.save();
    pen.globalAlpha = provinceAlpha * 0.85;
    pen.strokeStyle = "#6e5b44";
    pen.lineWidth = 0.7 * u;
    pen.setLineDash([3.4 * u, 1.8 * u, 0.6 * u, 1.8 * u]);
    let usDone = false;
    for (const c of shown)
      if (c.hi?.mesh) {
        pen.stroke(c.hi.mesh);
        if (c.key === "united-states-of-america") usDone = true;
      }
    if (!usDone)
      for (const st of states) if (overlaps(st.bounds, box, pad)) pen.stroke(st.shape);
    pen.restore();
  }

  // Frontiers and coasts in sepia ink.
  pen.strokeStyle = "#5c4a35";
  pen.lineWidth = 0.75 * u;
  for (const c of shown) pen.stroke(land(c));
  pen.strokeStyle = "#3a2f23";
  pen.lineWidth = 1.2 * u;
  for (const p of coastPaths) pen.stroke(p);

  // Graticule, very faint.
  pen.strokeStyle = "#3d3b302e";
  pen.lineWidth = 0.6 * u;
  pen.stroke(detail < 6 ? grid : fineGrid);

  printFrame(pen, u, box);
  stats.print = performance.now() - t0;
}

// The neatline: a double rule with alternating degree bars, numbers and a title.
function printFrame(pen, u, box) {
  if (box[0] > 2 && box[1] > 2 && box[2] < MAP[0] - 2 && box[3] < MAP[1] - 2)
    return;
  const o = 7;
  pen.save();
  pen.strokeStyle = pen.fillStyle = "#3a2e22";
  pen.lineWidth = Math.max(0.3, 0.6 * u);
  pen.strokeRect(0, 0, MAP[0], MAP[1]);
  pen.lineWidth = 1.2;
  pen.strokeRect(-o, -o, MAP[0] + 2 * o, MAP[1] + 2 * o);
  pen.lineWidth = Math.max(0.25, 0.4 * u);
  pen.strokeRect(-o + 2.4, -o + 2.4, MAP[0] + 2 * o - 4.8, MAP[1] + 2 * o - 4.8);
  const deg = MAP[0] / 360;
  for (let lon = -180; lon < 180; lon += 10) {
    if (((lon + 180) / 10) % 2) continue;
    const x = (lon + 180) * deg;
    pen.fillRect(x, -o + 2.4, 10 * deg, o - 2.4);
    pen.fillRect(x, MAP[1], 10 * deg, o - 2.4);
  }
  for (let lat = 90; lat > -90; lat -= 10) {
    if (((90 - lat) / 10) % 2) continue;
    const y = (90 - lat) * deg;
    pen.fillRect(-o + 2.4, y, o - 2.4, 10 * deg);
    pen.fillRect(MAP[0], y, o - 2.4, 10 * deg);
  }
  pen.textAlign = "center";
  pen.textBaseline = "middle";
  pen.font = "5.5px FellSC, Georgia, serif";
  for (let lon = -150; lon <= 150; lon += 30) {
    const x = (lon + 180) * deg;
    const label = Math.abs(lon) + "°" + (lon ? (lon < 0 ? "W" : "E") : "");
    pen.fillText(label, x, -o - 4.5);
    pen.fillText(label, x, MAP[1] + o + 4.5);
  }
  for (let lat = -60; lat <= 60; lat += 30) {
    const y = (90 - lat) * deg;
    const label = Math.abs(lat) + "°" + (lat ? (lat < 0 ? "S" : "N") : "");
    pen.fillText(label, -o - 9, y);
    pen.fillText(label, MAP[0] + o + 9, y);
  }
  pen.font = "10px FellSC, Georgia, serif";
  if ("letterSpacing" in pen) pen.letterSpacing = "3px";
  pen.fillText("A NEW AND ACCURATE MAP OF THE WORLD", MAP[0] / 2, -o - 14);
  pen.font = "italic 6px Fell, Georgia, serif";
  if ("letterSpacing" in pen) pen.letterSpacing = "1px";
  pen.fillText("Drawn from the latest surveys", MAP[0] / 2, MAP[1] + o + 13);
  pen.restore();
}

/* ---------- labels ---------- */
function makeLabeler() {
  const cell = 64;
  const grid = new Map();
  return function fits(x0, y0, x1, y1) {
    const cx0 = Math.floor(x0 / cell),
      cx1 = Math.floor(x1 / cell);
    const cy0 = Math.floor(y0 / cell),
      cy1 = Math.floor(y1 / cell);
    for (let cy = cy0; cy <= cy1; cy++)
      for (let cx = cx0; cx <= cx1; cx++)
        for (const b of grid.get(cx * 4096 + cy) || [])
          if (x0 < b[2] && x1 > b[0] && y0 < b[3] && y1 > b[1]) return false;
    const box = [x0, y0, x1, y1];
    for (let cy = cy0; cy <= cy1; cy++)
      for (let cx = cx0; cx <= cx1; cx++) {
        const key = cx * 4096 + cy;
        if (!grid.has(key)) grid.set(key, []);
        grid.get(key).push(box);
      }
    return true;
  };
}
const spacing = "letterSpacing" in CanvasRenderingContext2D.prototype;
const widths = new Map();
function measure(font, track, name) {
  const key = font + track + name;
  let w = widths.get(key);
  if (w === undefined) {
    w = ctx.measureText(name).width;
    if (widths.size > 6000) widths.clear();
    widths.set(key, w);
  }
  return w;
}
function drawLabels() {
  const k = transform.k,
    detail = k / base;
  const fits = makeLabeler();
  const drawn = new Set();
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  function text(name, x, y, size, family, color, halo, alpha, track = 0, align = "center", symbol) {
    if (alpha <= 0.02) return false;
    if (x < -300 || x > width + 300 || y < -30 || y > height + 30) return false;
    const font = size.toFixed(1) + "px " + family;
    ctx.font = font;
    if (spacing) ctx.letterSpacing = track.toFixed(1) + "px";
    const w = measure(font, track, name);
    const left = align === "left" ? x : x - w / 2;
    if (left < 2 || left + w > width - 2 || y - size / 2 < 2 || y + size / 2 > height - 2)
      return false;
    if (!fits((symbol ? x - 12 : left) - 2, y - size * 0.55, left + w + 2, y + size * 0.55))
      return false;
    ctx.textAlign = align;
    ctx.globalAlpha = Math.min(1, alpha);
    if (symbol) symbol();
    ctx.strokeStyle = halo;
    ctx.lineWidth = 3;
    ctx.strokeText(name, x, y);
    ctx.fillStyle = color;
    ctx.fillText(name, x, y);
    ctx.globalAlpha = 1;
    return true;
  }
  const at = (p) => transform.apply(p);

  // Countries first, so the big names hold their place.
  for (const c of countries) {
    if (target && c === target) continue;
    const alpha = Math.min(1, 0.8 + detail - c.threshold);
    if (alpha <= 0 || !overlapsView(c.bounds)) continue;
    const [[l, t], [r, b]] = c.bounds;
    const span = Math.max(r - l, b - t) * k;
    if (span > width * 2.6 && detail > 4) continue;
    const [x, y] = at(c.point);
    const size = Math.min(30, 10.5 + Math.sqrt(detail) * 2.3 + (c.threshold < 0.5 ? 2 : 0));
    if (text(c.name.toUpperCase(), x, y, size, "FellSC, Georgia, serif", "#352a1e", "#f3e7cbd0", alpha, size * 0.14))
      drawn.add(c.name);
  }

  // Oceans in wide italic capitals.
  const oceanAlpha = 1 - ramp(detail, 3.5, 6);
  for (const [name, lon, lat, scale] of oceans) {
    const [x, y] = at(projection([lon, lat]));
    const size = Math.min(26, (11 + Math.sqrt(detail) * 3) * scale);
    text(name, x, y, size, "Fell, Georgia, serif", "#33545a", "#c9d8d0a0", oceanAlpha * 0.85, Math.min(10, 3 + detail * 1.6));
  }

  // Cities from loaded chunks, plus the bundled list where no chunk is loaded.
  const list = [];
  const loaded = [];
  if (detail >= 2.2)
    for (const c of countries) {
      if (!c.hi || !overlapsView(c.bounds)) continue;
      loaded.push(c.bounds);
      for (const city of c.hi.cities) if (city.threshold <= detail) list.push(city);
    }
  for (const city of cities) {
    if (city.threshold > detail) continue;
    const p = city.point;
    if (loaded.some((b) => b[0][0] <= p[0] && p[0] <= b[1][0] && b[0][1] <= p[1] && p[1] <= b[1][1]))
      continue;
    list.push(city);
  }
  list.sort((a, b) => b.rank - a.rank);
  const drawCity = (city) => {
    const [x, y] = at(city.point);
    if (x < -10 || y < -10 || x > width + 10 || y > height + 10) return;
    if (drawn.has(city.name)) return;
    const alpha = ramp(detail, city.threshold, city.threshold * 1.3);
    const capital = city.kind === 2,
      seat = city.kind === 1;
    const big = capital || city.pop > 1e6;
    const size = capital ? 13.5 : seat || big ? 12.5 : 11.5;
    if (
      text(
        city.name,
        x + 8,
        y,
        size,
        capital ? "FellSC, Georgia, serif" : "Fell, Georgia, serif",
        capital ? "#6b2d1f" : "#33291e",
        "#f4e9d0d0",
        Math.max(0.35, alpha),
        capital ? 1.1 : 0.2,
        "left",
        () => townMark(x, y, city.kind, city.pop),
      )
    )
      drawn.add(city.name);
  };
  let i = 0;
  for (; i < list.length && list[i].kind === 2; i++) drawCity(list[i]);

  // Provinces in italic, between capitals and towns.
  const regionAlpha = ramp(detail, 2.8, 4);
  if (regionAlpha > 0) {
    const labels = [];
    let usLoaded = false;
    for (const c of countries) {
      if (!c.hi || !overlapsView(c.bounds)) continue;
      if (c.key === "united-states-of-america") usLoaded = true;
      for (const r of c.hi.regions) {
        const area = r.area * k * k;
        if (area < 4800 || area > width * height * 3) continue;
        labels.push(r);
      }
    }
    if (!usLoaded) for (const st of states) labels.push(st);
    labels.sort((a, b) => (a.rank || 0) - (b.rank || 0) || b.area - a.area);
    for (const r of labels) {
      const [x, y] = at(r.point);
      const size = Math.min(17, 10.5 + Math.sqrt(detail) * 0.9);
      text(r.name, x, y, size, "italic " + "Fell, Georgia, serif", "#6a5134", "#f2e6c8a0", regionAlpha * 0.95, size * 0.12);
    }
  }
  for (; i < list.length; i++) drawCity(list[i]);

  // Named lakes.
  const water = detail >= 5.6 && hydroDetail ? hydroDetail : hydro;
  if (water && detail > 1.6)
    for (const lake of water.lakes) {
      if (!lake.name || lake.area * k * k < 2600) continue;
      const [x, y] = at(lake.point);
      text(
        /lake|lago|lac /i.test(lake.name) ? lake.name : "L. " + lake.name,
        x,
        y,
        11,
        "italic Fell, Georgia, serif",
        "#355057",
        "#c6d6cf99",
        0.9,
        0.8,
      );
    }
  if (spacing) ctx.letterSpacing = "0px";
}
function townMark(x, y, kind, pop) {
  ctx.lineWidth = 1.1;
  ctx.strokeStyle = "#33291e";
  ctx.fillStyle = "#f4e9d0";
  if (kind === 2) {
    // A capital: a red star inside a ring.
    ctx.beginPath();
    ctx.arc(x, y, 4.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#8f2f1d";
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const r = i % 2 ? 1.5 : 3.7;
      ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
    }
    ctx.fill();
  } else {
    const big = kind === 1 || pop > 1e6;
    ctx.beginPath();
    ctx.arc(x, y, big ? 3.1 : 2.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    if (big) {
      ctx.fillStyle = "#33291e";
      ctx.beginPath();
      ctx.arc(x, y, 1.15, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}
function overlapsView(b) {
  const { x, y, k } = transform;
  return (
    b[1][0] * k + x >= 0 &&
    b[0][0] * k + x <= width &&
    b[1][1] * k + y >= 0 &&
    b[0][1] * k + y <= height
  );
}

/* ---------- highlights and effects ---------- */
const effects = [];
let selectedAt = 0;
let outlineDirty = true;
function selectedLift(now) {
  if (reducedMotion.matches) return 1;
  const t = Math.min(1, (now - selectedAt) / 450);
  return 1 - Math.pow(1 - t, 3) + Math.sin(t * Math.PI) * 0.3;
}
function drawOutline(now) {
  border.setTransform(1, 0, 0, 1, 0, 0);
  border.clearRect(0, 0, outline.width, outline.height);
  const { x, y, k } = transform;
  border.setTransform(ratio * k, 0, 0, ratio * k, ratio * x, ratio * y);
  border.lineJoin = border.lineCap = "round";
  const detail = k / base;
  const shapeOf = (c) => (detail >= 2.8 && c.hi ? c.hi.land : c.shape);
  if (selected) {
    // The chosen country lifts off the sheet and casts a soft shadow.
    const shape = shapeOf(selected);
    const lift = selectedLift(now);
    border.save();
    border.shadowColor = "#1d140b70";
    border.shadowBlur = 14 * lift * ratio;
    border.shadowOffsetX = 3 * lift * ratio;
    border.shadowOffsetY = 8 * lift * ratio;
    border.fillStyle = "#000";
    border.fill(shape);
    border.restore();
    border.save();
    border.globalCompositeOperation = "destination-out";
    border.fill(shape);
    border.restore();
    border.fillStyle = "#fff8e014";
    border.fill(shape);
    border.strokeStyle = "#fff6d8";
    border.lineWidth = 4.4 / k;
    border.stroke(shape);
    border.strokeStyle = "#8c2a16";
    border.lineWidth = 2 / k;
    border.stroke(shape);
  }
  if (hoveredRegion) {
    border.fillStyle = "#fff6d840";
    border.fill(hoveredRegion.shape);
    border.strokeStyle = "#5a3f22c0";
    border.lineWidth = 1.5 / k;
    border.stroke(hoveredRegion.shape);
  } else if (hovered && hovered !== selected) {
    const shape = shapeOf(hovered);
    border.fillStyle = "#fffaf02a";
    border.fill(shape);
    border.strokeStyle = "#fff6d8c0";
    border.lineWidth = 3.6 / k;
    border.stroke(shape);
    border.strokeStyle = "#2b2116";
    border.lineWidth = 1.5 / k;
    border.stroke(shape);
  }
  // Ink drops and stamps pinned to points on the map.
  border.setTransform(ratio, 0, 0, ratio, 0, 0);
  for (let i = effects.length - 1; i >= 0; i--) {
    const e = effects[i];
    const t = (now - e.start) / e.duration;
    if (t >= 1) {
      effects.splice(i, 1);
      continue;
    }
    const [sx, sy] = transform.apply(e.point);
    border.save();
    e.draw(border, sx, sy, t);
    border.restore();
  }
}
function inkDrop(point, color = "#3a2b1c") {
  if (reducedMotion.matches) return;
  effects.push({
    point,
    start: performance.now(),
    duration: 700,
    draw(b, x, y, t) {
      const e = 1 - Math.pow(1 - t, 3);
      b.strokeStyle = color;
      b.globalAlpha = (1 - t) * 0.65;
      b.lineWidth = 2 * (1 - t) + 0.4;
      b.beginPath();
      b.arc(x, y, 4 + e * 26, 0, Math.PI * 2);
      b.stroke();
      b.globalAlpha = (1 - t) * 0.35;
      b.beginPath();
      b.arc(x, y, 2 + e * 13, 0, Math.PI * 2);
      b.stroke();
    },
  });
}
function stamp(point, good) {
  effects.push({
    point,
    start: performance.now(),
    duration: 1300,
    draw(b, x, y, t) {
      const pop = reducedMotion.matches ? 1 : t < 0.16 ? 1.9 - (t / 0.16) * 0.9 : 1;
      const fade = t > 0.7 ? 1 - (t - 0.7) / 0.3 : 1;
      b.translate(x, y);
      b.rotate(good ? -0.2 : 0.12);
      b.scale(pop, pop);
      b.globalAlpha = fade * 0.93;
      if (good) {
        // Wax seal with a tick.
        b.fillStyle = "#7d1f14";
        b.beginPath();
        for (let i = 0; i < 18; i++) {
          const a = (i / 18) * Math.PI * 2,
            r = 17 + (i % 2) * 2 + Math.sin(i * 3.1) * 0.8;
          b.lineTo(Math.cos(a) * r, Math.sin(a) * r);
        }
        b.fill();
        b.strokeStyle = "#a8402c";
        b.lineWidth = 1.5;
        b.beginPath();
        b.arc(0, 0, 12.5, 0, Math.PI * 2);
        b.stroke();
        b.strokeStyle = "#f2d9b0";
        b.lineWidth = 2.6;
        b.beginPath();
        b.moveTo(-6.5, 0.5);
        b.lineTo(-1.8, 5.5);
        b.lineTo(7, -5.5);
        b.stroke();
      } else {
        // An ink blot.
        b.fillStyle = "#2e2118";
        for (let i = 0; i < 9; i++) {
          const a = i * 2.4,
            r = 3 + ((i * 7) % 5);
          b.beginPath();
          b.arc(Math.cos(a) * r * 1.6, Math.sin(a) * r * 1.3, 2.2 + (i % 3), 0, Math.PI * 2);
          b.fill();
        }
        b.beginPath();
        b.arc(0, 0, 7, 0, Math.PI * 2);
        b.fill();
      }
    },
  });
}

/* ---------- ships ---------- */
// A few small ships sail out and back along old trade routes.
const routes = [
  [[-8, 37], [-20, 28], [-26, 12], [-32, -8], [-25, -28], [-5, -37], [18, -38], [40, -36], [62, -28], [70, -8], [66, 10]],
  [[-122, 33], [-140, 26], [-160, 16], [-178, 8], [170, 0], [152, -12], [140, -32]],
  [[-66, 40], [-50, 44], [-34, 48], [-18, 48], [-8, 46]],
];
const voyages = routes.map((route, i) => {
  const pts = route.map((p) => projection(p));
  let total = 0;
  const lengths = [0];
  for (let j = 1; j < pts.length; j++) {
    total += Math.hypot(pts[j][0] - pts[j - 1][0], pts[j][1] - pts[j - 1][1]);
    lengths.push(total);
  }
  return { pts, lengths, total, offset: i * 0.37, speed: 1.6 + i * 0.25 };
});
function drawShips(now) {
  shipsCtx.setTransform(1, 0, 0, 1, 0, 0);
  shipsCtx.clearRect(0, 0, shipsCanvas.width, shipsCanvas.height);
  const detail = transform.k / base;
  if (detail > 8) return;
  const fade = 1 - ramp(detail, 4.5, 8);
  shipsCtx.setTransform(ratio, 0, 0, ratio, 0, 0);
  const seconds = now / 1000;
  const size = 26 * Math.min(2.2, Math.pow(detail, 0.45));
  for (const v of voyages) {
    const phase = ((seconds * v.speed) / (v.total * 2) + v.offset) % 1;
    const forward = phase < 0.5;
    const dist = (forward ? phase * 2 : (1 - phase) * 2) * v.total;
    let j = 1;
    while (j < v.lengths.length - 1 && v.lengths[j] < dist) j++;
    const a = v.pts[j - 1],
      b = v.pts[j];
    const f = (dist - v.lengths[j - 1]) / (v.lengths[j] - v.lengths[j - 1] || 1);
    const [x, y] = transform.apply([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
    if (x < -60 || y < -60 || x > width + 60 || y > height + 60) continue;
    const heading = forward ? b[0] - a[0] : a[0] - b[0];
    shipsCtx.save();
    shipsCtx.translate(x, y + Math.sin(seconds * 1.1 + v.offset * 5) * 1.1);
    shipsCtx.rotate(Math.sin(seconds * 1.4 + v.offset * 9) * 0.05);
    if (heading < 0) shipsCtx.scale(-1, 1);
    shipsCtx.strokeStyle = "#f6f2e2";
    shipsCtx.lineWidth = 1;
    for (let w = 0; w < 3; w++) {
      const off = ((seconds * 0.5 + w / 3) % 1);
      shipsCtx.globalAlpha = fade * (1 - off) * 0.75;
      shipsCtx.beginPath();
      shipsCtx.moveTo(-size * 0.4 - off * size * 0.5, size * 0.1);
      shipsCtx.quadraticCurveTo(-size * 0.5 - off * size * 0.6, size * 0.17, -size * 0.32 - off * size * 0.9, size * 0.22);
      shipsCtx.stroke();
    }
    shipsCtx.globalAlpha = fade;
    shipsCtx.drawImage(ship, -size / 2, -size * 0.85, size, size);
    shipsCtx.restore();
  }
}

/* ---------- where am I ---------- */
let bannerFor = null,
  bannerTimer = 0,
  lastPlace = "";
function countryAtPoint(p) {
  return countries.find(
    ({ bounds: [[l, t], [r, b]], shape }) =>
      l <= p[0] && p[0] <= r && t <= p[1] && p[1] <= b && hitContext.isPointInPath(shape, p[0], p[1]),
  );
}
function regionAt(c, p) {
  if (!c?.hi) return null;
  return c.hi.regions.find(
    (r) =>
      r.bounds[0][0] <= p[0] &&
      p[0] <= r.bounds[1][0] &&
      r.bounds[0][1] <= p[1] &&
      p[1] <= r.bounds[1][1] &&
      hitContext.isPointInPath(r.shape, p[0], p[1]),
  );
}
function updatePlace(settled) {
  const detail = transform.k / base;
  const center = transform.invert([width / 2, height / 2]);
  let place = "The Known World";
  const c = detail >= 1.8 ? countryAtPoint(center) : null;
  if (c) {
    place = c.name;
    const r = detail >= 3.6 ? regionAt(c, center) : null;
    if (r) place = r.name + ", " + c.name;
  } else if (detail >= 1.8) place = "Open sea";
  if (place !== lastPlace) {
    lastPlace = place;
    $("view").textContent = place;
  }
  if (detail < 1.6) bannerFor = null;
  if (!settled || !c || detail < 2.2 || target || c === bannerFor || selected === c) return;
  const [[l, t], [r, b]] = c.bounds;
  const span = Math.max((r - l) * transform.k, (b - t) * transform.k);
  if (span > Math.min(width, height) * 0.4) showBanner(c);
}
function showBanner(c) {
  bannerFor = c;
  const banner = $("banner");
  banner.querySelector("small").textContent = c.profile.region || "";
  banner.querySelector("b").textContent = c.name;
  banner.classList.remove("show");
  void banner.offsetWidth;
  banner.classList.add("show");
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => banner.classList.remove("show"), 3000);
}
let scaleKey = "";
function updateScaleBar() {
  const center = projection.invert(transform.invert([width / 2, height / 2]));
  const lat = Math.max(-75, Math.min(75, center[1]));
  const pxPerDeg = (transform.k * MAP[0]) / 360;
  const milesPerPx = (69.17 * Math.cos((lat * Math.PI) / 180)) / pxPerDeg;
  const goal = 120 * milesPerPx;
  const pow = Math.pow(10, Math.floor(Math.log10(goal)));
  const nice = [1, 2, 5, 10].map((m) => m * pow).filter((v) => v <= goal).pop() || pow;
  const px = nice / milesPerPx;
  const key = nice + ":" + Math.round(px);
  if (key === scaleKey) return;
  scaleKey = key;
  const bar = $("scalebar");
  bar.style.setProperty("--w", px.toFixed(1) + "px");
  bar.querySelector("b").textContent = nice.toLocaleString("en-US");
  $("level").textContent = (transform.k / base).toFixed(transform.k / base < 10 ? 1 : 0) + "×";
}

/* ---------- loop ---------- */
const stats = { frames: 0, tiles: 0, print: 0, draw: 0, last: performance.now(), fps: 0 };
let lastSea = 0;
let lastKey = "";
let settledOnce = false;
function frame(now) {
  requestAnimationFrame(frame);
  stepWheel(now);
  stepInertia(now);
  const key = transform.x + "," + transform.y + "," + transform.k;
  const moved = key !== lastKey;
  lastKey = key;
  const animate = mapActive && !reducedMotion.matches && !document.hidden;
  // The water moves at 30 frames a second; that is plenty for a calm sea.
  if (sea && (moved || (animate && now - lastSea > 31) || !lastSea)) {
    sea.render(transform, transform.k / base, animate ? now / 1000 : 12, MAP, SHEET_PAD);
    lastSea = now;
  }
  if (moved || animate) drawShips(animate ? now : 4000);
  if (!countries || !width) return;
  if (needsDraw || moved) {
    needsDraw = false;
    const t0 = performance.now();
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    drawTiles(moved ? 7 : 14);
    drawLabels();
    stats.draw = performance.now() - t0;
    updateFolds();
    updateScaleBar();
    updatePlace(false);
    requestDetail();
    outlineDirty = true;
  }
  const settled = now - lastMotion > 220 && !wheelGoal && !inertia;
  if (settled && !settledOnce) {
    settledOnce = true;
    updatePlace(true);
  }
  if (!settled) settledOnce = false;
  if (outlineDirty || effects.length || (selected && now - selectedAt < 500)) {
    outlineDirty = false;
    drawOutline(now);
  }
  if (debug) {
    stats.frames++;
    if (now - stats.last > 500) {
      stats.fps = Math.round((stats.frames * 1000) / (now - stats.last));
      stats.frames = 0;
      stats.last = now;
      $("debug").textContent = `${stats.fps} fps · frame ${stats.draw.toFixed(1)}ms · tile ${stats.print.toFixed(1)}ms · ${tiles.size} tiles · ${stats.tiles} printed`;
    }
  }
}
function updateFolds() {
  const alpha = 1 - ramp(transform.k / base, 1.5, 3);
  if (alpha <= 0) {
    if (foldLayer.style.display !== "none") foldLayer.style.display = "none";
    return;
  }
  foldLayer.style.display = "";
  foldLayer.style.opacity = alpha.toFixed(3);
  const { x, y, k } = transform;
  foldLayer.style.transform = `matrix(${k},0,0,${k},${x - SHEET_PAD * k},${y - SHEET_PAD * k})`;
}

/* ---------- detail loading ---------- */
const worker = new Worker("detail-worker.js");
const requested = new Set();
let inFlight = 0;
worker.onmessage = ({ data }) => {
  inFlight = Math.max(0, inFlight - 1);
  requestDraw();
  if (!data.ok) return console.warn("Detail failed", data.key, data.error);
  const r = data.result;
  if (data.kind === "hydro") {
    hydroDetail = {
      rivers: r.rivers.map((v) => ({ ...v, shape: new Path2D(v.d) })),
      lakes: r.lakes.map((v) => ({ ...v, shape: new Path2D(v.d) })),
    };
    markStale((t) => tileScale(t.z) / base >= 5.6);
    return;
  }
  const c = countries.find((c) => c.key === r.key);
  if (!c) return;
  c.hi = {
    land: r.land ? new Path2D(r.land) : c.shape,
    mesh: r.mesh ? new Path2D(r.mesh) : null,
    regions: r.regions.map((v) => ({ ...v, shape: new Path2D(v.d) })),
    cities: r.cities.map((v) => ({
      ...v,
      rank: v.kind * 1e9 + v.pop,
      threshold: cityThreshold(v),
    })),
  };
  const [[l, t], [rr, b]] = c.bounds;
  markStale(
    (tile) =>
      tileScale(tile.z) / base >= 2.6 &&
      tile.bounds &&
      tile.bounds[2] >= l - 20 &&
      tile.bounds[0] <= rr + 20 &&
      tile.bounds[3] >= t - 20 &&
      tile.bounds[1] <= b + 20,
  );
};
function cityThreshold(v) {
  const t = Math.pow(2, v.minZoom - 3.1);
  if (v.kind === 2) return Math.max(2.2, Math.min(t, 3.4));
  if (v.kind === 1) return Math.max(3.4, Math.min(t, 8));
  return Math.max(4, t);
}
function requestDetail() {
  const detail = transform.k / base;
  if (detail < 2) return;
  if (detail >= 5 && !requested.has("hydro")) {
    requested.add("hydro");
    inFlight++;
    worker.postMessage({ kind: "hydro", key: "hydro-detail" });
  }
  const view = [];
  for (const c of countries) {
    if (requested.has(c.key) || !overlapsView(c.bounds)) continue;
    const [[l, t], [r, b]] = c.bounds;
    const span = Math.max(r - l, b - t) * transform.k;
    if (span < 60 && detail < 4) continue;
    view.push([span, c]);
  }
  view.sort((a, b) => b[0] - a[0]);
  for (const [, c] of view) {
    if (inFlight >= 4) break;
    requested.add(c.key);
    inFlight++;
    worker.postMessage({ kind: "country", key: c.key });
  }
}

/* ---------- interaction ---------- */
function countryAt(cursor) {
  return countryAtPoint(transform.invert(cursor));
}
function setupHover() {
  let cursor, pending;
  function clear() {
    cancelAnimationFrame(pending);
    pending = 0;
    if (hovered || hoveredRegion) {
      hovered = hoveredRegion = null;
      outlineDirty = true;
    }
  }
  canvas.addEventListener("pointerleave", clear);
  canvas.addEventListener("pointerdown", clear);
  canvas.addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse" || e.buttons) return;
    cursor = d3.pointer(e, canvas);
    if (!pending)
      pending = requestAnimationFrame(() => {
        pending = 0;
        const next = countryAt(cursor);
        const deep = transform.k / base >= 3;
        const region = deep && next ? regionAt(next, transform.invert(cursor)) : null;
        if (next !== hovered || region !== hoveredRegion) {
          hovered = next;
          hoveredRegion = region;
          outlineDirty = true;
          canvas.style.cursor = next ? "pointer" : "";
        }
      });
  });
}
function makeItem(f) {
  return {
    name: f.properties.name,
    shape: new Path2D(path(f)),
    bounds: path.bounds(f),
    point: path.centroid(f),
    area: path.area(f),
    id: f.id,
  };
}
function setMessage(text, tone) {
  const m = $("message");
  m.textContent = text;
  m.dataset.tone = tone || "";
  if (text && !reducedMotion.matches) {
    m.classList.remove("pop");
    void m.offsetWidth;
    m.classList.add("pop");
  }
}
function focus(item, fly = true) {
  selected = item;
  selectedAt = performance.now();
  bannerFor = item;
  outlineDirty = true;
  if (fly) {
    const [[x0, y0], [x1, y1]] = item.bounds;
    const scale = Math.min(
      (width * 0.62) / Math.max(x1 - x0, 0.5),
      (height * 0.7) / Math.max(y1 - y0, 0.5),
    );
    camera(
      ...projection.invert([(x0 + x1) / 2, (y0 + y1) / 2]),
      Math.min(base * 60, Math.max(base * 2.2, scale)),
    );
  }
  setMessage("");
  showProfile(item);
}
let streak = 0,
  found = 0;
function practice() {
  enterMap();
  const pool = countries.filter(
    (c) => c.threshold < 1.1 && c !== target && c.name !== "Antarctica",
  );
  target = pool[Math.floor(Math.random() * pool.length)];
  dismissProfile();
  if (transform.k / base > 1.3) worldView();
  document.body.classList.add("practicing");
  $("practice").setAttribute("aria-pressed", "true");
  setMessage("Find " + target.name, "quest");
  updateScore();
}
function updateScore() {
  const score = $("score");
  score.hidden = !target;
  score.textContent = found
    ? found + " found" + (streak > 1 ? " · " + streak + " in a row" : "")
    : "Click the country on the map";
}
function explore() {
  enterMap();
  target = null;
  streak = 0;
  document.body.classList.remove("practicing");
  $("practice").setAttribute("aria-pressed", "false");
  updateScore();
  reset();
}

/* ---------- start ---------- */
function tint(hex, amount) {
  const n = parseInt(hex.slice(1), 16);
  const rgb = [n >> 16, (n >> 8) & 255, n & 255];
  return (
    "rgb(" +
    rgb.map((v, i) => Math.round(PARCHMENT[i] * (1 - amount) + v * amount)).join(",") +
    ")"
  );
}
async function start() {
  const bar = $("loadBar");
  let loaded = 0;
  const names = ["countries", "states", "labels", "profiles", "hydro"];
  const fonts = Promise.all([
    document.fonts.load("16px Fell"),
    document.fonts.load("italic 16px Fell"),
    document.fonts.load("16px FellSC"),
  ]).catch(() => {});
  const [world, us, data, profiles, water] = await Promise.all(
    names.map((n) =>
      d3.json("assets/" + n + ".json").then((v) => {
        bar.style.setProperty("--p", (++loaded / (names.length + 1)).toFixed(2));
        return v;
      }),
    ),
  );
  await fonts;
  const geometries = world.objects.countries.geometries;
  const adjacent = topojson.neighbors(geometries);
  const byId = new Map(
    Object.values(data.labels)
      .filter((row) => row[4] !== "-99")
      .map((row) => [row[4], row]),
  );
  const features = topojson.feature(world, world.objects.countries).features;
  countries = features.map(makeItem);
  const slug = (name) =>
    name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  countries.forEach((c, i) => {
    c.key = slug(c.name);
    const coast = path(
      topojson.mesh(world, world.objects.countries, (a, b) => a === b && a === geometries[i]),
    );
    c.coast = coast ? new Path2D(coast) : null;
    const used = new Set(adjacent[i].map((j) => countries[j].color));
    c.color =
      palette
        .map((_, j) => palette[(i + j) % palette.length])
        .find((color) => !used.has(color)) || palette[0];
    c.fill = tint(c.color, 0.14);
    c.profile = profiles[c.name];
    features[i].color = tint(c.color, 0.55);
    features[i].continent = c.profile.continent;
    const row =
      data.labels[c.profile.name] || data.labels[c.name] || byId.get(c.id);
    if (row) c.point = projection(row.slice(0, 2));
    c.name = c.profile.name;
    if (!hitContext.isPointInPath(c.shape, ...c.point)) {
      const geometry = topojson.feature(world, geometries[i]).geometry;
      const rings =
        geometry.type === "MultiPolygon"
          ? geometry.coordinates
          : [geometry.coordinates];
      const polygon = rings
        .map((coordinates) => ({ type: "Polygon", coordinates }))
        .sort((a, b) => path.area(b) - path.area(a))[0];
      const [[left, top], [right, bottom]] = path.bounds(polygon);
      const center = path.centroid(polygon);
      let distance = Infinity;
      for (let x = 0; x < 16; x++)
        for (let y = 0; y < 16; y++) {
          const point = [
            left + ((x + 0.5) * (right - left)) / 16,
            top + ((y + 0.5) * (bottom - top)) / 16,
          ];
          const d = Math.hypot(point[0] - center[0], point[1] - center[1]);
          if (d < distance && hitContext.isPointInPath(c.shape, ...point)) {
            distance = d;
            c.point = point;
          }
        }
    }
    c.threshold = Math.min(6, Math.max(0.2, (row?.[3] || 4) * 0.53 - 0.55));
  });
  countries.sort((a, b) => a.threshold - b.threshold);
  states = topojson.feature(us, us.objects.states).features.map(makeItem);
  cities = data.cities.map(([name, coord, capital, pop]) => ({
    name,
    point: projection(coord),
    kind: capital ? 2 : 0,
    pop,
    rank: (capital ? 2e9 : 0) + pop,
    threshold: capital ? 2.4 : pop > 1000000 ? 4 : 7,
  }));
  const toShapes = (topo, name) =>
    topojson.feature(topo, topo.objects[name]).features.map((f) => ({
      shape: new Path2D(path(f)),
      bounds: path.bounds(f),
      rank: f.properties.scalerank,
      name: f.properties.name,
      point: path.centroid(f),
      area: path.area(f),
    }));
  hydro = { rivers: toShapes(water, "rivers"), lakes: toShapes(water, "lakes") };
  bar.style.setProperty("--p", "1");
  $("countries").replaceChildren(...countries.map((c) => new Option(c.name)));
  setupHover();
  canvas.addEventListener("click", (e) => {
    const cursor = d3.pointer(e, canvas);
    const point = transform.invert(cursor);
    const item = countryAt(cursor);
    if (!item) {
      inkDrop(point, "#2c4b55");
      if (!target) dismissProfile();
      return;
    }
    if (target) {
      if (item === target) {
        const solved = target.name;
        found++;
        streak++;
        stamp(point, true);
        selected = item;
        selectedAt = performance.now();
        updateScore();
        setMessage("Well found! That is " + solved + ".", "good");
        setTimeout(() => {
          selected = null;
          practice();
          setMessage("Now find " + target.name, "quest");
        }, reducedMotion.matches ? 500 : 1100);
      } else {
        streak = 0;
        stamp(point, false);
        setMessage("That is " + item.name + ". Find " + target.name, "bad");
        updateScore();
      }
    } else {
      inkDrop(point);
      focus(item, false);
    }
  });
  $("search").onsubmit = (e) => {
    e.preventDefault();
    const q = $("query").value.trim().toLowerCase();
    const item =
      q &&
      (countries.find((c) => c.name.toLowerCase() === q) ||
        countries.find((c) => c.name.toLowerCase().startsWith(q)));
    if (item) {
      if (target) explore();
      focus(item);
    } else setMessage("Choose a country from the search list.");
  };
  $("practice").onclick = () => (target ? explore() : practice());
  $("explore").onclick = explore;
  $("home").onclick = goHome;
  $("homePractice").onclick = practice;
  $("reset").onclick = reset;
  $("closeProfile").onclick = () => {
    dismissProfile();
    canvas.focus();
  };
  $("expand").onclick = () =>
    expandProfile($("expand").getAttribute("aria-expanded") !== "true");
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !$("profile").hidden) {
      dismissProfile();
      canvas.focus();
    }
  });
  const buttons = [];
  for (const [name, lon, lat, span] of regions) {
    const b = document.createElement("button");
    b.textContent = name;
    b.onclick = () => {
      const fly = () =>
        camera(lon, lat, Math.min(width / (span * 2.7), height / (span * 1.85)));
      const wasHome = !$("landing").hidden;
      explore();
      if (wasHome) setTimeout(fly, reducedMotion.matches ? 0 : 1700);
      else fly();
    };
    $("regions").append(b);
    buttons.push([name, b]);
  }
  atlasIllustrations(features, buttons);
  $("explore").disabled = $("homePractice").disabled = false;
  document.body.classList.add("ready");
  $("loadStatus").textContent = "";
  const step = (f) =>
    zoomToward((wheelGoal?.k || transform.k) * f, [width / 2, height / 2], 8);
  $("plus").onclick = () => step(2);
  $("minus").onclick = () => step(0.5);
  canvas.onkeydown = (e) => {
    const offsets = {
      ArrowLeft: [90, 0],
      ArrowRight: [-90, 0],
      ArrowUp: [0, 90],
      ArrowDown: [0, -90],
    };
    if (offsets[e.key]) {
      e.preventDefault();
      surface
        .transition()
        .duration(240)
        .ease(d3.easeCubicOut)
        .call(zoom.translateBy, ...offsets[e.key].map((v) => v / transform.k));
    }
    if (["+", "=", "-"].includes(e.key)) step(e.key === "-" ? 0.5 : 2);
  };
  resize();
  new ResizeObserver(resize).observe(canvas);
  drawTiles(2000);
  requestAnimationFrame(frame);
  loadRelief()
    .then((image) => {
      relief = image;
      markStale(() => true);
    })
    .catch(() => {});
  if (debug) $("debug").hidden = false;
}
start().catch((err) => {
  console.error(err);
  if (debug) $("loadStatus").textContent = String(err.stack || err);
  else
  $("loadStatus").textContent = "Map data could not load. Refresh to try again.";
});

/* ---------- pages ---------- */
function enterMap() {
  const landing = $("landing");
  if (landing.hidden || landing.inert) return;
  landing.inert = true;
  $("mapPage").inert = false;
  paperMotion(landing.querySelector(".home-wrap"), false, {
    duration: 560,
    done() {
      landing.hidden = true;
    },
  });
  document.body.classList.remove("on-home");
  mapActive = true;
  worldView(false);
  descend();
  canvas.focus({ preventScroll: true });
}
// The camera falls from above the desk, through cloud, onto the sheet.
function descend() {
  const stage = $("stage");
  if (reducedMotion.matches || !stage.animate) return;
  stage.animate(
    [
      { transform: "perspective(1600px) translateY(-6%) rotateX(42deg) scale(0.46)" },
      { transform: "perspective(1600px) translateY(-1%) rotateX(12deg) scale(0.86)", offset: 0.6 },
      { transform: "perspective(1600px) translateY(0) rotateX(0deg) scale(1)" },
    ],
    { duration: 2000, easing: "cubic-bezier(.3,.55,.15,1)" },
  );
  const clouds = $("clouds");
  clouds.hidden = false;
  clouds.animate(
    [
      { opacity: 1, transform: "scale(1)" },
      { opacity: 0.9, transform: "scale(1.35)", offset: 0.3 },
      { opacity: 0, transform: "scale(3)" },
    ],
    { duration: 1800, easing: "cubic-bezier(.45,0,.2,1)" },
  ).onfinish = () => (clouds.hidden = true);
  for (const el of document.querySelectorAll(".mapbar, .controls, #location, #scalebar"))
    el.animate(
      [
        { opacity: 0, transform: "translateY(-10px)" },
        { opacity: 1, transform: "none" },
      ],
      { duration: 520, delay: 1350, fill: "backwards", easing: "ease-out" },
    );
}
function goHome() {
  target = null;
  hovered = null;
  document.body.classList.remove("practicing");
  updateScore();
  reset();
  $("mapPage").inert = true;
  mapActive = false;
  const landing = $("landing");
  landing.hidden = landing.inert = false;
  document.body.classList.add("on-home");
  $("explore").focus({ preventScroll: true });
  paperMotion(landing.querySelector(".home-wrap"), true, { duration: 620 });
}
function expandProfile(expanded, animate = true) {
  const more = $("more");
  $("expand").setAttribute("aria-expanded", String(expanded));
  $("expand").textContent = expanded ? "Fewer details ↑" : "Country details ↓";
  if (expanded) {
    more.hidden = false;
    if (selected) refreshPolitics(selected);
    if (animate) unfoldDetail(more, true);
  } else if (animate && !more.hidden) {
    unfoldDetail(more, false, () => (more.hidden = true));
  } else more.hidden = true;
}
function dismissProfile() {
  const profile = $("profile");
  if (selected) {
    selected = null;
    outlineDirty = true;
  }
  if (profile.hidden || profile.inert) return;
  profile.inert = true;
  rollScroll(profile, false, () => {
    profile.hidden = true;
    profile.inert = false;
    expandProfile(false, false);
  });
}
function makeFacts(id, rows) {
  const list = $(id);
  list.replaceChildren();
  for (const [key, value] of rows) {
    const term = document.createElement("dt"),
      description = document.createElement("dd");
    term.textContent = key;
    description.textContent = value || "Not recorded";
    list.append(term, description);
  }
}
function showProfile(item) {
  $("profileBody").scrollTop = 0;
  const d = item.profile;
  $("countryName").textContent = item.name;
  $("regionName").textContent = d.region;
  $("flag").hidden = !d.flag;
  if (d.flag) {
    $("flag").src = "assets/flags/" + d.flag + ".svg";
    $("flag").alt = "Flag of " + item.name;
  }
  makeFacts("basics", [
    ["Capital", d.capital.join(" · ")],
    ["Other cities", d.cities.join(" · ")],
  ]);
  renderPolitics(d, politicalCache.get(d.qid) || d);
  expandProfile(false, false);
  const profile = $("profile");
  const wasOpen = !profile.hidden && !profile.inert;
  profile.hidden = profile.inert = false;
  if (wasOpen) refreshScroll(profile);
  else rollScroll(profile, true);
}
function renderPolitics(d, politics) {
  makeFacts("details", [
    ["Government", politics.government.join(", ")],
    ...(politics.leaders.length ? politics.leaders : [["Leadership", null]]),
    d.formation || ["Formation", null],
  ]);
  $("sources").textContent =
    "Political data retrieved " + (politics.date || "11 Dec 2026") + ". ";
  if (/^Q\d+$/.test(d.qid)) {
    const a = document.createElement("a");
    a.href = "https://www.wikidata.org/wiki/" + d.qid;
    a.target = "_blank";
    a.rel = "noopener";
    a.textContent = "View Wikidata record ↗";
    $("sources").append(a);
  }
}
async function refreshPolitics(item) {
  const d = item.profile;
  if (!/^Q\d+$/.test(d.qid) || politicalCache.has(d.qid)) return;
  const query = `SELECT DISTINCT ?prop ?valueLabel WHERE {
    VALUES (?prop ?field) {(p:P35 ps:P35)(p:P6 ps:P6)(p:P122 ps:P122)(p:P1906 ps:P1906)(p:P1313 ps:P1313)}
    wd:${d.qid} ?prop ?s . ?s a wikibase:BestRank ; ?field ?value .
    FILTER NOT EXISTS { ?s pq:P582 ?end FILTER (?end < NOW()) }
    FILTER NOT EXISTS { ?s pq:P580 ?start FILTER (?start > NOW()) }
    SERVICE wikibase:label {bd:serviceParam wikibase:language "en,mul".}
  }`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6500);
  try {
    const url =
      "https://query.wikidata.org/sparql?" +
      new URLSearchParams({ format: "json", query });
    const response = await fetch(url, {
      signal: controller.signal,
      credentials: "omit",
    });
    if (!response.ok) return;
    const rows = (await response.json()).results.bindings;
    const values = new Map();
    for (const row of rows) {
      const key = row.prop.value.split("/").pop(),
        label = row.valueLabel.value;
      if (/^Q\d+$/.test(label)) continue;
      if (!values.has(key)) values.set(key, new Set());
      values.get(key).add(label);
    }
    if (!values.has("P35") && !values.has("P6")) return;
    const leaders = [];
    for (const [role, office, title] of [
      ["P35", "P1906", "Head of state"],
      ["P6", "P1313", "Head of government"],
    ]) {
      for (const name of values.get(role) || []) {
        if (!leaders.some((entry) => entry[1] === name))
          leaders.push([[...(values.get(office) || [])][0] || title, name]);
      }
    }
    const fresh = {
      leaders,
      government: [...(values.get("P122") || [])],
      date: new Date().toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
      }),
    };
    politicalCache.set(d.qid, fresh);
    if (selected === item) renderPolitics(d, fresh);
  } catch {
    /* The bundled profile stays in place when Wikidata is offline. */
  } finally {
    clearTimeout(timer);
  }
}
