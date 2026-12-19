const $ = (id) => document.getElementById(id);
const MAP = [960, 480];
const SHEET_PAD = 28;
const TILE = 384;
const canvas = $("map");
const tileCtx = canvas.getContext("2d");
// Lettering goes on its own sheet above the selection outline, so a red
// border never crosses a name. Drawing code writes to ctx; the frame points
// it at whichever sheet is being drawn.
let labelCanvas = $("labels");
// Set once it is known whether the names are lettered in a worker (a picture
// handed over whole) or on the page.
let labelCtx = null,
  labelBitmaps = null;
let ctx = tileCtx;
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
const params = new URLSearchParams(location.search);
const bench = params.has("bench");
const debug = bench || params.has("debug");
// For testing on a fast machine as if it were a weak laptop: ?lowend makes
// every frame and every printed tile take four times as long, and pretends
// there are two cores, 2 GB of memory and no graphics chip. ?cpu=N sets the
// slowdown alone, ?nogl turns off the graphics chip alone.
const lowEnd = params.has("lowend");
const slowCpu = Math.max(1, +params.get("cpu") || (lowEnd ? 4 : 1));
const noGL = lowEnd || params.has("nogl");
const cores = lowEnd ? 2 : navigator.hardwareConcurrency || 2;
const memory = lowEnd ? 2 : navigator.deviceMemory || 8;
// Two ways to draw the map. Performance, the default, keeps a pan or a pinch
// smooth on any laptop: while the map moves it is drawn with fewer pixels and
// the names ride along as a picture, sharpening as soon as it stops. High
// quality keeps everything sharp all the time, for a fast machine.
// ?quality=high or ?quality=performance overrides the saved choice.
const QUALITY_KEY = "atlas-quality";
let quality = (() => {
  const asked = params.get("quality");
  if (asked === "high" || asked === "performance") return asked;
  try {
    return localStorage.getItem(QUALITY_KEY) === "high" ? "high" : "performance";
  } catch {
    return "performance";
  }
})();
let fast = quality === "performance";
// ?off=folds,ships,... hides layers, to find what costs the most to draw.
for (const id of (params.get("off") || "").split(",").filter(Boolean))
  document.getElementById(id)?.style.setProperty("display", "none", "important");
const spin = (from, factor) => {
  if (factor <= 1) return;
  const until = from + (performance.now() - from) * factor;
  while (performance.now() < until);
};
// With ?debug, each frame's work is timed by part, so lag can be traced.
const prof = { parts: {}, frames: 0, worst: 0, last: 0, long: 0, print: 0, prints: 0 };
const tick = (name, t0) => {
  const t = performance.now();
  prof.parts[name] = (prof.parts[name] || 0) + t - t0;
  return t;
};
if (debug && typeof PerformanceObserver !== "undefined")
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) prof.long += e.duration;
    }).observe({ type: "longtask", buffered: true });
  } catch {}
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
// Sovereign island nations too small to see at world scale.
const ISLAND_STATES = new Set([
  "Tuvalu", "Nauru", "Maldives", "Seychelles", "Marshall Is.", "St. Kitts and Nevis",
  "Grenada", "St. Vin. and Gren.", "Palau", "Malta", "Barbados", "Tonga",
  "Antigua and Barb.", "Singapore", "Micronesia", "Saint Lucia", "Bahrain", "Dominica",
  "Kiribati", "São Tomé and Principe", "Comoros", "Mauritius", "Samoa", "Cabo Verde",
]);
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
let byArea = [],
  islandStates = [];
// Shorter names for lettering on the map; profiles keep the full names.
const MAP_NAMES = {
  "United States of America": "United States",
  "Democratic Republic of the Congo": "DR Congo",
  "Republic of the Congo": "Congo",
  "Central African Republic": "Central African Rep.",
  "Bosnia and Herzegovina": "Bosnia",
  "United Arab Emirates": "UAE",
  "Dominican Republic": "Dominican Rep.",
};
let selected, target, hovered, hoveredRegion;
let transform = d3.zoomIdentity;
let needsDraw = false,
  labelsDirty = true;
let lastMotion = 0;
// While the map moves, the map and the sea are drawn with fewer pixels and
// scaled up by the browser; they sharpen as soon as it stops. How few depends
// on how fast this device turns out to be, so a laptop drawing without a
// graphics chip stays smooth and a fast phone stays crisp.
let drawRatio = 1,
  motionRatio = 1,
  ratioChanged = 0,
  motionFrames = 0,
  motionTime = 0,
  motionLast = 0;
function setDrawRatio(r, now) {
  drawRatio = r;
  ratioChanged = now;
  canvas.width = Math.max(1, Math.round(width * r));
  canvas.height = Math.max(1, Math.round(height * r));
  sea?.resize(width, height, seaRatio(r));
  lastSea = 0;
  needsDraw = true;
}
function adaptResolution(now, moving) {
  if (moving) {
    if (motionLast && now - motionLast < 100) {
      motionFrames++;
      motionTime += now - motionLast;
    }
    motionLast = now;
    if (motionFrames >= 12 && now - ratioChanged > 500) {
      const gap = motionTime / motionFrames;
      if (gap > 21 && motionRatio > 0.5) motionRatio = Math.max(0.5, motionRatio * 0.8);
      else if (gap < 15 && motionRatio < ratio) motionRatio = Math.min(ratio, motionRatio * 1.2);
      motionFrames = motionTime = 0;
    }
  } else motionLast = 0;
  // Once softened, the map stays soft until it has been still a moment, so a
  // run of wheel notches or a pause mid-drag doesn't flicker between sharp
  // and soft (each switch also costs a fresh sheet to draw on).
  const resting = !moving && now - lastMotion > 380;
  const want = fast && (moving || (!resting && drawRatio < ratio)) ? Math.min(ratio, motionRatio) : ratio;
  if (Math.abs(want - drawRatio) > 0.01 && (resting || drawRatio === ratio || now - ratioChanged > 500))
    setDrawRatio(want, now);
}
// The view each overlay was last drawn at, so it can ride along as a picture.
let lastShips = 0,
  labelView = null,
  labelDrawn = 0,
  outlineView = null,
  outlineDrawn = 0;
let mapActive = false;

/* ---------- art ---------- */
const ramp = (v, a, b) => Math.max(0, Math.min(1, (v - a) / (b - a)));
const stock = paperStock();
let seaNote = "";
// Whether the browser draws with a graphics chip. Without one (no WebGL, or
// WebGL done in software, as on a laptop whose graphics drivers are blocked)
// the moving sea and every see-through layer stacked on the map cost the
// processor dearly, so Performance draws a still sea straight into the map.
const gpu = (() => {
  if (noGL) return false;
  try {
    const gl = document.createElement("canvas").getContext("webgl");
    if (!gl) return false;
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    const name = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : "";
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    if (/swiftshader|llvmpipe|softpipe|software|basic render/i.test(name)) {
      seaNote = " · software WebGL";
      return false;
    }
    return true;
  } catch {
    return false;
  }
})();
let sea = null,
  seaTried = false;
function ensureSea() {
  if (seaTried || noGL) return;
  seaTried = true;
  try {
    sea = createSea($("sea"), stock);
    if (!sea) seaNote = " · no WebGL";
  } catch (error) {
    console.warn("Animated sea unavailable", error);
    seaNote = ` · sea: ${String(error.message || error).slice(0, 160)}`;
  }
  if (sea && width) sea.resize(width, height, seaRatio(drawRatio));
}
// The sea needs few pixels: it is soft water, and in Performance it is drawn
// at no more than one pixel per screen point.
const seaRatio = (r) => Math.min(r, fast ? 1 : 1.5);
// In Performance without a graphics chip, the sea, the folds and the dark
// edges are painted into the map itself instead of each being a layer of
// their own: fewer layers to stack on every frame.
let flat = false;
function applyQuality() {
  fast = quality === "performance";
  if (gpu || !fast) ensureSea();
  flat = fast && (!gpu || !sea);
  document.body.classList.toggle("no-webgl", !sea);
  document.body.classList.toggle("flat", flat);
  if (flat && width) makeFlatArt();
}
applyQuality();
const ship = shipSprite();
const folds = foldPrint();
foldLayer.style.backgroundImage = "url(" + folds.toDataURL("image/png") + ")";
foldLayer.style.width = MAP[0] + 2 * SHEET_PAD + "px";
foldLayer.style.height = MAP[1] + 2 * SHEET_PAD + "px";

/* ---------- memory ---------- */
// Where the reader was is kept between visits: the page, the map's view and
// the country open on it, and how the flags were arranged and scrolled.
const PLACE_KEY = "atlas-place";
const place = { page: "home", map: null, flags: {} };
try {
  Object.assign(place, JSON.parse(localStorage.getItem(PLACE_KEY) || "{}"));
} catch {}
function savePlace() {
  try {
    localStorage.setItem(PLACE_KEY, JSON.stringify(place));
  } catch {}
}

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
    // Only the map needs drawing: the names follow as a picture and are
    // lettered again when the view has drifted or settled.
    needsDraw = true;
  })
  .on("end", (e) => {
    if (e.sourceEvent && /up|end/.test(e.sourceEvent.type)) startInertia();
    needsDraw = true;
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
  const speed = Math.hypot(vx, vy);
  if (speed < 0.25) return;
  // A gentle glide: cap the flick speed so the sheet never flies off.
  const cap = Math.min(1, 2.2 / speed);
  inertia = { vx: vx * cap, vy: vy * cap, last: now };
}
function stopInertia() {
  inertia = null;
}
function stepInertia(now) {
  if (!inertia) return;
  const dt = Math.min(40, now - inertia.last);
  inertia.last = now;
  const decay = Math.exp(-dt / 260);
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
// A mouse wheel turns in notches, and each notch glides. A trackpad sends a
// stream of small steps (a pinch arrives as ctrl + wheel), and those are
// followed directly, so the map stays under the fingers. Once a gesture looks
// like a trackpad it stays one, because a quick swipe can send a few large
// steps that would otherwise read as notches.
let padUntil = 0,
  padZoom = null;
canvas.addEventListener(
  "wheel",
  (e) => {
    e.preventDefault();
    const now = performance.now();
    const p = d3.pointer(e, canvas);
    let dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? height : 1);
    if (e.ctrlKey) {
      // Pinch: proportional to how far the fingers moved.
      padUntil = now + 400;
      addPadZoom(-dy * 0.012, p);
      return;
    }
    const pad =
      now < padUntil ||
      (e.deltaMode === 0 && (e.deltaX !== 0 || !Number.isInteger(e.deltaY) || Math.abs(e.deltaY) < 40));
    if (pad) {
      padUntil = now + 400;
      addPadZoom(-dy * 0.0035, p);
      return;
    }
    // A mouse notch (about 100 pixels in most browsers) zooms by about a quarter.
    dy = Math.sign(dy) * Math.min(Math.abs(dy), 300);
    const from = wheelGoal ? wheelGoal.k : transform.k;
    zoomToward(from * Math.exp(-dy * 0.0024), p, 13);
  },
  { passive: false },
);
// Trackpad steps are gathered and applied once per frame.
function addPadZoom(log, p) {
  log = Math.max(-0.4, Math.min(0.4, log));
  stopInertia();
  if (wheelGoal) wheelGoal = null;
  surface.interrupt();
  if (padZoom) {
    padZoom.log += log;
    padZoom.p = p;
  } else padZoom = { log, p };
}
canvas.addEventListener("dblclick", (e) => {
  zoomToward(transform.k * (e.shiftKey ? 0.45 : 2.2), d3.pointer(e, canvas), 8);
});
function stepWheel(now) {
  if (padZoom) {
    const [lo, hi] = zoom.scaleExtent();
    const k = Math.max(lo, Math.min(hi, transform.k * Math.exp(padZoom.log)));
    const p = padZoom.p;
    padZoom = null;
    if (k !== transform.k) surface.call(zoom.scaleTo, k, p);
  }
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

// Where the camera will come to rest, so the tiles there can be printed
// before it arrives.
let flight = null;
function viewGoal() {
  if (flight) return flight;
  const t = transform;
  if (wheelGoal) {
    const [px, py] = wheelGoal.p;
    const f = wheelGoal.k / t.k;
    return d3.zoomIdentity.translate(px - (px - t.x) * f, py - (py - t.y) * f).scale(wheelGoal.k);
  }
  if (inertia) return d3.zoomIdentity.translate(t.x + inertia.vx * 260, t.y + inertia.vy * 260).scale(t.k);
  return null;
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
  flight = goal;
  node
    .transition()
    .duration(duration)
    .ease(d3.easeCubicInOut)
    .call(zoom.transform, goal)
    .on("interrupt", () => {
      flight = null;
    })
    .on("end", () => {
      flight = null;
      onDone?.();
    });
}
// On a tall phone the whole sheet would be a thin strip, so the world view
// opens closer, filling more of the height, and the reader pans across it.
function worldFill() {
  return Math.max(1, Math.min(2.4, (height * 0.58) / (MAP[1] * base)));
}
function worldView(animated = true) {
  const fill = worldFill();
  camera(fill > 1.2 ? 14 : 0, fill > 1.2 ? 22 : 4, base * fill, animated);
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
  const first = !width;
  const center = width
    ? projection.invert(transform.invert([width / 2, height / 2]))
    : [0, 4];
  const level = width ? transform.k / base : 1;
  width = w;
  height = h;
  if (r !== ratio) clearTiles();
  ratio = r;
  for (const c of [canvas, outline, shipsCanvas, labelCtx ? labelCanvas : null]) {
    if (!c) continue;
    c.width = Math.round(width * ratio);
    c.height = Math.round(height * ratio);
  }
  labelView = outlineView = null;
  outlineDirty = true;
  drawRatio = ratio;
  motionRatio = Math.min(ratio, width * height > 700000 ? 1 : 2);
  sea?.resize(width, height, seaRatio(ratio));
  if (flat) makeFlatArt();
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
  if (oldBase !== base) clearTiles();
  if (first) worldView(false);
  else camera(...center, base * level, false);
  requestDraw();
}
function requestDraw() {
  needsDraw = true;
  labelsDirty = true;
}
// New tiles only need the map layer redrawn, not the names.
function requestTiles() {
  needsDraw = true;
}

/* ---------- tiles ---------- */
// The map is printed into 384px tiles at half-octave zoom steps, off the page
// in a worker. Panning only asks for the new tiles at the edges, and coarser
// tiles stand in until finer ones arrive, so a gesture never waits.
const tiles = new Map();
let tileClock = 0;
let tileCover = null;
// How long a freshly printed tile takes to fade in.
const TILE_FADE = 220;
let tilesInFlight = 0;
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
  requestTiles();
}
function dropTile(tile) {
  tiles.delete(tile.key);
  tile.image?.close?.();
  tile.prev?.close?.();
}
function clearTiles() {
  for (const tile of [...tiles.values()]) dropTile(tile);
}
// Tiles are printed sharp enough for the screen, but in Performance never
// finer than 1.5 pixels a point: a quarter fewer pixels to print on a sharp
// laptop screen, which the paper grain hides.
const tileRatio = () => (fast ? Math.min(ratio, 1.5) : ratio);
// Printed tiles are kept for coming back to, up to a share of the memory the
// device has: about 100 MB on a laptop with 4 GB or less, 250 MB otherwise.
function tileBudget() {
  const bytes = (memory <= 4 ? 100 : 250) * 1048576;
  const each = Math.pow(Math.round(TILE * tileRatio()), 2) * 4;
  return Math.max(60, Math.min(220, Math.floor(bytes / each)));
}
function evictTiles() {
  const most = tileBudget();
  if (tiles.size < most) return;
  const list = [...tiles.values()]
    .filter((t) => t.z > 0 && t.used < tileClock && !t.pending)
    .sort((a, b) => a.used - b.used);
  for (const t of list.slice(0, tiles.size - Math.floor(most * 0.75))) dropTile(t);
}
function requestTile(z, tx, ty) {
  let printer = null;
  for (const p of printers) if (p.ready && (!printer || p.busy < printer.busy)) printer = p;
  if (!printer) return false;
  const key = tileKey(z, tx, ty);
  let tile = tiles.get(key);
  if (!tile) {
    const ts = tileScale(z);
    const size = TILE / ts;
    tile = {
      key,
      z,
      tx,
      ty,
      ver: 0,
      used: tileClock,
      bounds: [tx * size, ty * size, (tx + 1) * size, (ty + 1) * size],
    };
    tiles.set(key, tile);
  }
  tile.stale = false;
  tile.pending = true;
  tile.ver++;
  tile.by = printer;
  printer.busy++;
  printer.post({
    type: "tile",
    key,
    ver: tile.ver,
    ts: tileScale(z),
    detail: tileScale(z) / base,
    box: tile.bounds,
    px: Math.round(TILE * tileRatio()),
    slow: slowCpu,
  });
  return true;
}
function tileArrived({ key, image, ms }) {
  if (debug && ms) {
    prof.print += ms;
    prof.prints++;
  }
  const tile = tiles.get(key);
  if (!tile) return image?.close?.();
  tile.pending = false;
  // A reprint (new detail came in) fades over the old picture, and a first
  // print over whatever stood in for it.
  tile.prev?.close?.();
  tile.prev = tile.ready ? tile.image : null;
  tile.image = image;
  tile.ready = true;
  tile.shownAt = undefined;
  stats.tiles++;
  requestTiles();
}
function drawTiles() {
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
  tilesInFlight = printers.reduce((n, p) => n + p.busy, 0);
  // Mid-pinch, the scale passes through levels it won't stay at; printing
  // each of them only keeps the printers busy. Coarser tiles stand in until
  // the fingers pause.
  const pinching = performance.now() < padUntil - 300;
  if (printerReady && !pinching && tilesInFlight < maxInFlight) {
    // Ask first for the tiles of wherever the camera is heading (the end of
    // a glide, a wheel zoom or a flight), then for what is on screen now, and
    // when all is still, for a ring of tiles just beyond the edges.
    const want = [];
    const collect = (t, bias, grow) => {
      const z = tileZ(t.k);
      const size = TILE / tileScale(z);
      const [ax, ay] = t.invert([0, 0]);
      const [bx, by] = t.invert([width, height]);
      const cx = (ax + bx) / 2,
        cy = (ay + by) / 2;
      const lo = Math.floor(-edge / size),
        hiX = Math.floor((MAP[0] + edge) / size),
        hiY = Math.floor((MAP[1] + edge) / size);
      for (let ty = Math.max(lo, Math.floor(ay / size) - grow); ty <= Math.min(hiY, Math.floor(by / size) + grow); ty++)
        for (let tx = Math.max(lo, Math.floor(ax / size) - grow); tx <= Math.min(hiX, Math.floor(bx / size) + grow); tx++) {
          const tile = tiles.get(tileKey(z, tx, ty));
          if (tile && (tile.pending || !tile.stale)) continue;
          want.push([bias + (tile?.ready ? 1e6 : 0) + Math.hypot((tx + 0.5) * size - cx, (ty + 0.5) * size - cy) * t.k, z, tx, ty]);
        }
    };
    const goal = viewGoal();
    if (goal) collect(goal, 0, 0);
    // A wheel zoom glides through levels it is gone from a moment later:
    // printing them only takes the processor from the frames. Only where it
    // is heading is printed, and the tiles on hand stand in on the way.
    if (!wheelGoal || tileZ(goal.k) === z) collect(transform, goal ? 2e6 : 0, 0);
    if (!want.length && !goal && performance.now() - lastMotion > 400) collect(transform, 4e6, 1);
    want.sort((a, b) => a[0] - b[0]);
    const seen = new Set();
    for (const [, tz, tx, ty] of want) {
      if (tilesInFlight >= maxInFlight) break;
      const key = tileKey(tz, tx, ty);
      if (seen.has(key)) continue;
      seen.add(key);
      if (requestTile(tz, tx, ty)) tilesInFlight++;
      else break;
    }
  }

  const snap = (v) => Math.round(v * drawRatio) / drawRatio;
  // Draws the part of a tile's picture that falls inside a box of the map.
  // Tiles at half-octave steps don't nest, so a coarser tile standing in for
  // a missing one may cover only part of it; drawing just the overlap of
  // each one, rather than stretching one tile over the whole gap, leaves no
  // empty strips while the finer tiles print.
  const part = (tile, img, x0, y0, x1, y1) => {
    const [a, b, c, d] = tile.bounds;
    const l = Math.max(a, x0),
      t = Math.max(b, y0),
      r = Math.min(c, x1),
      btm = Math.min(d, y1);
    if (r <= l || btm <= t) return;
    const ux = img.width / (c - a),
      uy = img.height / (d - b);
    const dx = snap(transform.x + l * k),
      dy = snap(transform.y + t * k);
    const ex = snap(transform.x + r * k),
      ey = snap(transform.y + btm * k);
    if (ex <= dx || ey <= dy) return;
    ctx.drawImage(img, (l - a) * ux, (t - b) * uy, (r - l) * ux, (btm - t) * uy, dx, dy, ex - dx, ey - dy);
  };
  // The tiles of level lz that overlap a box, and whether all are printed.
  const overlapping = (lz, x0, y0, x1, y1) => {
    const lsize = TILE / tileScale(lz);
    const found = [];
    let whole = true;
    for (let yy = Math.floor(y0 / lsize); yy * lsize < y1; yy++)
      for (let xx = Math.floor(x0 / lsize); xx * lsize < x1; xx++) {
        const t = tiles.get(tileKey(lz, xx, yy));
        if (t?.ready) found.push(t);
        else whole = false;
      }
    return { found, whole };
  };
  // Stand-ins for a box with no tile of its own yet: the finest coarser level
  // that covers it completely, then any finer coarse pieces over that, then
  // finer tiles (from zooming out) on top.
  const standIn = (x0, y0, x1, y1) => {
    const layers = [];
    let drawn = false;
    for (let pz = z - 1; pz >= Math.max(-1, z - 10); pz--) {
      const { found, whole } = overlapping(pz, x0, y0, x1, y1);
      if (found.length) layers.push(found);
      if (whole && found.length) {
        drawn = true;
        break;
      }
    }
    for (let i = layers.length - 1; i >= 0; i--)
      for (const t of layers[i]) {
        t.used = tileClock;
        part(t, t.image, x0, y0, x1, y1);
      }
    for (const cz of [z + 1, z + 2]) {
      const { found, whole } = overlapping(cz, x0, y0, x1, y1);
      for (const t of found) {
        t.used = tileClock;
        part(t, t.image, x0, y0, x1, y1);
      }
      if (whole && found.length) return 2;
    }
    return drawn ? 1 : layers.length ? 1 : 0;
  };
  let missing = false;
  let fading = false;
  const now = performance.now();
  const cover = (tileCover = { z, exact: 0, parent: 0, child: 0, none: 0, size: tiles.size, flight: tilesInFlight });
  for (let ty = y0; ty <= y1; ty++)
    for (let tx = x0; tx <= x1; tx++) {
      const tile = tiles.get(tileKey(z, tx, ty));
      const [a, b, c, d] = [tx * size, ty * size, (tx + 1) * size, (ty + 1) * size];
      if (tile?.ready) {
        tile.used = tileClock;
        // A tile fades in over what stood in for it (or over its own older
        // printing), so fresh detail arrives without a pop.
        const age = now - (tile.shownAt ?? (tile.shownAt = now));
        if (age < TILE_FADE && !reducedMotion.matches) {
          if (tile.prev) part(tile, tile.prev, a, b, c, d);
          else standIn(a, b, c, d);
          ctx.globalAlpha = Math.max(0.05, age / TILE_FADE);
          part(tile, tile.image, a, b, c, d);
          ctx.globalAlpha = 1;
          fading = true;
        } else {
          if (tile.prev) {
            tile.prev.close?.();
            tile.prev = null;
          }
          part(tile, tile.image, a, b, c, d);
        }
        cover.exact++;
        continue;
      }
      missing = true;
      const got = standIn(a, b, c, d);
      if (got === 2) cover.child++;
      else if (got) cover.parent++;
      else cover.none++;
    }
  if (missing || fading) requestTiles();
  evictTiles();
}

/* ---------- printer ---------- */
// Tiles are printed in workers: two on machines with cores to spare, so a
// fresh stretch of map fills in twice as fast. Every worker gets the same
// detail (provinces, rivers) so any of them can print any tile.
let printerReady = false;
let printers = [];
let maxInFlight = 3;
let toPrinter;
const arrivals = new Map();
function startPrinter(styles) {
  const count = cores >= 4 && memory >= 4 ? 2 : 1;
  let fellBack = false;
  const local = () => {
    // No OffscreenCanvas: print on the page, one tile per task.
    const printer = { busy: 0, ready: false };
    const handle = createPrinter((message) => setTimeout(() => fromPrinter(message, printer)), false);
    printer.post = (message) => setTimeout(() => handle(message));
    printers = [printer];
  };
  for (let i = 0; i < count; i++) {
    let worker;
    try {
      worker = new Worker("printer-worker.js");
    } catch {
      break;
    }
    const printer = { busy: 0, ready: false, worker };
    printer.post = (message, transfer) => worker.postMessage(message, transfer || []);
    worker.onmessage = ({ data }) => {
      if (data.type !== "unsupported") return fromPrinter(data, printer);
      if (fellBack) return;
      fellBack = true;
      for (const p of printers) p.worker?.terminate();
      local();
      maxInFlight = 2;
      sendInit(styles);
    };
    printers.push(printer);
  }
  if (!printers.length) local();
  maxInFlight = printers.length * 2 + 1;
  toPrinter = (message) => {
    for (const p of printers) p.post(message);
  };
  sendInit(styles);
}
async function sendInit(styles) {
  for (const [i, printer] of printers.entries()) {
    let paper = stock;
    try {
      paper = await createImageBitmap(stock);
    } catch {}
    printer.post(
      { type: "init", styles, paper, distance: i === 0 },
      paper instanceof ImageBitmap ? [paper] : [],
    );
  }
  if (relief) sendRelief(relief);
}
async function sendRelief(image) {
  for (const printer of printers) {
    let bitmap = image;
    try {
      bitmap = await createImageBitmap(image);
    } catch {}
    printer.post({ type: "relief", bitmap }, bitmap instanceof ImageBitmap ? [bitmap] : []);
  }
  markStale(() => true);
}
// The first worker to finish a piece of detail hands it to the page; each
// worker's tiles are reprinted once that worker has it too.
function arrived(key) {
  const n = (arrivals.get(key) || 0) + 1;
  arrivals.set(key, n);
  return n === 1;
}
function fromPrinter(data, printer) {
  switch (data.type) {
    case "ready":
      printer.ready = true;
      printerReady = true;
      requestDraw();
      break;
    case "distance":
      sea?.setDistance(data.data, data.width, data.height, data.range);
      requestDraw();
      break;
    case "tile":
      printer.busy = Math.max(0, printer.busy - 1);
      tileArrived(data);
      break;
    case "country":
      // The second worker to learn a country only reprints its own tiles;
      // reprinting every tile again here was a burst of needless work.
      if (arrived(data.result.key)) countryArrived(data.result);
      else staleCountry(countries.find((c) => c.key === data.result.key), printer);
      break;
    case "hydro":
      if (arrived("hydro")) {
        hydroDetail = {
          rivers: data.result.rivers.map((v) => ({ ...v, shape: new Path2D(v.d) })),
          lakes: data.result.lakes.map((v) => ({ ...v, shape: new Path2D(v.d) })),
        };
        detailInFlight = Math.max(0, detailInFlight - 1);
        outlineDirty = true;
      }
      markStale((t) => tileScale(t.z) / base >= 5.6 && (arrivals.get("hydro") === 1 || t.by === printer));
      break;
    case "error":
      console.warn("Printer:", data.of, data.key || "", data.error);
      if (data.of === "tile") {
        printer.busy = Math.max(0, printer.busy - 1);
        const tile = tiles.get(data.key);
        if (tile) tile.pending = false;
      } else if ((data.of === "country" || data.of === "hydro") && arrived(data.of === "hydro" ? "hydro" : data.key))
        detailInFlight = Math.max(0, detailInFlight - 1);
      requestDraw();
      break;
  }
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
// Spare points inside a country where its name can go when the usual spot is
// off screen or taken. Found once, the first time they are needed, a few
// countries a frame so a pan never stutters.
let anchorBudget = 0;
function anchorsOf(c) {
  if (c.anchors !== undefined) return c.anchors;
  if (performance.now() > anchorBudget) {
    labelsDirty = true;
    return null;
  }
  const [[l, t], [r, b]] = c.main;
  const w = Math.max(r - l, 1e-6),
    h = Math.max(b - t, 1e-6);
  const cols = w >= h ? 12 : Math.max(3, Math.round((12 * w) / h));
  const rows = h >= w ? 12 : Math.max(3, Math.round((12 * h) / w));
  const depth = new Int8Array(cols * rows);
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++)
      depth[y * cols + x] = hitContext.isPointInPath(
        c.shape,
        l + ((x + 0.5) * w) / cols,
        t + ((y + 0.5) * h) / rows,
      )
        ? 1
        : 0;
  // How far each point sits from the coast, in grid steps.
  for (let d = 1, changed = true; changed && d < 6; d++) {
    changed = false;
    const next = depth.slice();
    for (let y = 0; y < rows; y++)
      for (let x = 0; x < cols; x++) {
        const i = y * cols + x;
        if (depth[i] < d) continue;
        const ok =
          x > 0 && x < cols - 1 && y > 0 && y < rows - 1 &&
          depth[i - 1] >= d && depth[i + 1] >= d && depth[i - cols] >= d && depth[i + cols] >= d;
        if (ok) {
          next[i] = d + 1;
          changed = true;
        }
      }
    depth.set(next);
  }
  const cells = [];
  for (let i = 0; i < depth.length; i++) if (depth[i]) cells.push(i);
  cells.sort((a, b) => depth[b] - depth[a]);
  const picked = [];
  for (const i of cells) {
    const x = i % cols,
      y = Math.floor(i / cols);
    if (picked.some((p) => Math.abs(p.x - x) < 2 && Math.abs(p.y - y) < 2)) continue;
    picked.push({ x, y, depth: depth[i], point: [l + ((x + 0.5) * w) / cols, t + ((y + 0.5) * h) / rows] });
    if (picked.length >= 14) break;
  }
  c.anchors = picked;
  return picked;
}
// Island nations too small to see at world scale get an inked ring, as old
// charts marked them, until their own coastline is big enough to read.
function ringAlpha(c) {
  const k = transform.k;
  return (1 - ramp(Math.sqrt(c.area) * k, 7, 12)) * (1 - ramp(k / base, 16, 22));
}
const spacing = "letterSpacing" in CanvasRenderingContext2D.prototype;
const widths = new Map();
// Widths are measured once per name and typeface at a fixed size and scaled
// to the size wanted. Lettering grows smoothly as you zoom, so measuring at
// every size missed the cache on every frame of a zoom: thousands of
// measurements, the main stall of a pinch.
const widthMeter = document.createElement("canvas").getContext("2d");
function measure(font, track, name) {
  const m = /^(.*?)([\d.]+)px (.*)$/.exec(font);
  if (!m) return ctx.measureText(name).width;
  const face = m[1] + m[3];
  const key = face + "|" + name;
  let w = widths.get(key);
  if (w === undefined) {
    widthMeter.font = m[1] + "100px " + m[3];
    w = widthMeter.measureText(name).width / 100;
    if (widths.size > 8000) widths.clear();
    widths.set(key, w);
  }
  return w * Number(m[2]) + (spacing ? track * [...name].length : 0);
}
/* ---------- lettering ---------- */
// Painting the names is the slow part of a frame on a laptop without a
// graphics chip. Where the browser allows, the page works out where every
// name goes and a worker paints them, handing back the finished sheet.
// Elsewhere they are painted on the page as before.
const STROKES = [
  "font",
  "letterSpacing",
  "textAlign",
  "textBaseline",
  "lineJoin",
  "lineWidth",
  "strokeStyle",
  "fillStyle",
  "globalAlpha",
];
const FRESH_STATE = {
  font: "10px sans-serif",
  letterSpacing: "0px",
  textAlign: "start",
  textBaseline: "alphabetic",
  lineJoin: "miter",
  lineWidth: 1,
  strokeStyle: "#000",
  fillStyle: "#000",
  globalAlpha: 1,
};
// Stands in for a drawing context: it notes each stroke for the worker and
// measures text on the page, where the layout needs the answer at once.
function makeRecorder() {
  const meter = document.createElement("canvas").getContext("2d");
  const r = { ops: [], state: { ...FRESH_STATE }, stack: [] };
  STROKES.forEach((name, code) =>
    Object.defineProperty(r, name, {
      get: () => r.state[name],
      set: (v) => {
        r.state[name] = v;
        r.ops.push(code, v);
      },
    }),
  );
  const op = (code, n) =>
    function (...args) {
      r.ops.push(code);
      for (let i = 0; i < n; i++) r.ops.push(args[i]);
    };
  r.fillText = op(9, 3);
  r.strokeText = op(10, 3);
  r.beginPath = op(11, 0);
  r.arc = op(12, 5);
  r.lineTo = op(13, 2);
  r.fill = op(14, 0);
  r.stroke = op(15, 0);
  r.save = () => {
    r.ops.push(16);
    r.stack.push({ ...r.state });
  };
  r.restore = () => {
    r.ops.push(17);
    if (r.stack.length) r.state = r.stack.pop();
  };
  r.setTransform = r.clearRect = () => {};
  r.measureText = (t) => {
    if (meter.font !== r.state.font) meter.font = r.state.font;
    if (spacing && meter.letterSpacing !== r.state.letterSpacing) meter.letterSpacing = r.state.letterSpacing;
    return meter.measureText(t);
  };
  r.reset = () => {
    r.ops = [];
    r.state = { ...FRESH_STATE };
    r.stack = [];
  };
  return r;
}
let letterer = null,
  recorder = null,
  letterBusy = false,
  letterAsked = 0,
  letterWatch = () => {};
function letterOnPage() {
  letterer?.terminate();
  letterer = null;
  if (labelBitmaps) {
    // A sheet that has shown a worker's pictures can't be drawn on directly.
    const fresh = labelCanvas.cloneNode();
    labelCanvas.replaceWith(fresh);
    labelCanvas = fresh;
    labelBitmaps = null;
  }
  letterBusy = false;
  if (!labelCtx) labelCtx = labelCanvas.getContext("2d");
  if (width) {
    labelCanvas.width = Math.round(width * ratio);
    labelCanvas.height = Math.round(height * ratio);
  }
  labelView = null;
  labelsDirty = true;
}
function setupLetterer() {
  if (
    params.has("pagelabels") ||
    typeof OffscreenCanvas === "undefined" ||
    typeof ImageBitmapRenderingContext === "undefined" ||
    typeof Worker === "undefined"
  )
    return letterOnPage();
  let worker;
  try {
    worker = new Worker("letterer-worker.js");
  } catch {
    return letterOnPage();
  }
  const give = () => {
    clearTimeout(timer);
    worker.terminate();
    if (letterer === worker || !labelCtx) letterOnPage();
  };
  // Should the worker ever stop answering, the page takes the lettering back.
  letterWatch = () => {
    if (letterBusy && performance.now() - letterAsked > 4000) give();
  };
  const timer = setTimeout(give, 5000);
  worker.onerror = give;
  worker.onmessage = ({ data }) => {
    if (data.type === "ready") {
      clearTimeout(timer);
      labelBitmaps = labelCanvas.getContext("bitmaprenderer");
      if (!labelBitmaps) return give();
      recorder = makeRecorder();
      letterer = worker;
      labelsDirty = true;
    } else if (data.type === "unsupported") give();
    else if (data.type === "drawn") letterArrived(data);
  };
  worker.postMessage({ type: "hello" });
}
function letterLabels(now) {
  const view = { x: transform.x, y: transform.y, k: transform.k };
  labelsDirty = false;
  if (!letterer) {
    labelCtx.setTransform(ratio, 0, 0, ratio, 0, 0);
    labelCtx.clearRect(0, 0, width, height);
    ctx = labelCtx;
    drawLabels();
    ctx = tileCtx;
    labelView = view;
    labelDrawn = now;
    shiftLayer(labelCanvas, null);
    return;
  }
  recorder.reset();
  ctx = recorder;
  drawLabels();
  ctx = tileCtx;
  letterBusy = true;
  letterAsked = now;
  letterer.postMessage({ type: "draw", view, w: width, h: height, ratio, ops: recorder.ops, slow: slowCpu });
  // Until the new sheet arrives, the last one rides along with the map.
  if (labelView) shiftLayer(labelCanvas, labelView);
}
function letterArrived({ view, bitmap }) {
  letterBusy = false;
  if (!labelBitmaps) return bitmap.close?.();
  if (labelCanvas.width !== bitmap.width || labelCanvas.height !== bitmap.height) {
    labelCanvas.width = bitmap.width;
    labelCanvas.height = bitmap.height;
  }
  labelBitmaps.transferFromImageBitmap(bitmap);
  labelView = view;
  labelDrawn = performance.now();
  shiftLayer(labelCanvas, sameView(view) ? null : view);
}
function drawLabels() {
  const k = transform.k,
    detail = k / base;
  const fits = makeLabeler();
  // Names already lettered, kept apart so a town called New York still shows
  // beside the state of New York.
  const drawn = new Set(),
    towns = new Set(),
    regionsDrawn = new Set();
  // While a big country's own states are being lettered, its name goes on
  // faintly underneath them instead of taking their room.
  const regionAlpha = ramp(detail, 2.8, 4);
  let ghost = false;
  anchorBudget = performance.now() + 3;
  let lapAt = performance.now();
  const lap = (name) => {
    if (!prof.slow) return;
    const t = performance.now();
    if (t - lapAt > (prof.slow["dl " + name] || 0)) prof.slow["dl " + name] = t - lapAt;
    lapAt = t;
  };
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
    if (!ghost && !fits((symbol ? x - 12 : left) - 2, y - size * 0.55, left + w + 2, y + size * 0.55))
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
  drawFrameText(fits);
  if (pinned?.type === "city") {
    // A town found by search is always lettered, whatever the zoom.
    const [x, y] = at(pinned.point);
    if (text(pinned.name, x + 22, y, 15, "Fell, Georgia, serif", "#7a2a17", "#f4e9d0f0", 1, 0.4, "left"))
      towns.add(pinned.name);
  }

  // Country names go down biggest first, so a large country never loses its
  // name to a small neighbour. A name only shows once the country is roughly
  // as wide as its lettering, so the world view stays uncluttered and names
  // arrive as you zoom in. If the usual spot is off screen or taken, the name
  // tries other points inside the country.
  const small = [];
  const countryFont = "FellSC, Georgia, serif";
  // Ringed islands, with their names beside them once there is room.
  const ringed = [];
  // Smaller rings at world scale, so island clusters don't run together.
  const r = 4 + 2 * ramp(detail, 1, 1.8);
  // Biggest first; where rings would pile up (the Lesser Antilles at world
  // scale), the smaller ones wait until you zoom in.
  for (let i = islandStates.length - 1; i >= 0; i--) {
    const c = islandStates[i];
    const a = ringAlpha(c);
    if (a <= 0.02) continue;
    const [x, y] = at(c.point);
    if (x < -12 || y < -12 || x > width + 12 || y > height + 12) continue;
    if (!quiz.on && !fits(x - r - 2, y - r - 2, x + r + 2, y + r + 2)) continue;
    ctx.globalAlpha = a;
    ctx.lineWidth = 1;
    ctx.strokeStyle = "#3a2b1c";
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.lineWidth = 0.6;
    ctx.beginPath();
    ctx.arc(x, y, r + 2.2, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 1;
    ringed.push([c, x, y, a]);
  }
  const countryLabel = (c, span, w, h, isSmall) => {
    // Small states get small lettering, so Monaco never outshouts France.
    const fit = Math.min(1, Math.sqrt(span / 110));
    const size = Math.max(
      9.5,
      Math.min(30, 10.5 + Math.sqrt(detail) * 2.3 + (c.threshold < 0.5 ? 2 : 0)) * fit,
    );
    const track = size * 0.24;
    const name = c.short.toUpperCase();
    const font = size.toFixed(1) + "px " + countryFont;
    ctx.font = font;
    if (spacing) ctx.letterSpacing = track.toFixed(1) + "px";
    const tw = measure(font, track, name);
    const ratio = Math.max(w, h * 0.75) / tw;
    const need = Math.max(0.35, Math.min(0.9, 0.9 - 0.13 * Math.log2(detail)));
    let alpha = ramp(ratio, need - 0.06, need);
    if (isSmall) alpha = Math.max(ramp(ratio, 0.2, 0.32), ramp(detail, c.threshold - 0.35, c.threshold));
    if (alpha <= 0.02) return;
    // Only once a typical state is big enough to carry its own name.
    if (!statesSpan && states?.length) statesSpan = medianSpan(states);
    const typical = c.hi ? c.hi.regionSpan : c.key === "united-states-of-america" ? statesSpan : 0;
    const lettered = !isSmall && regionAlpha > 0 && typical * k >= 28;
    const tryAt = ([px, py], primary) => {
      let [x, y] = at([px, py]);
      // Up close, step the name aside rather than letter it over the capital.
      const capital = primary && !lettered && detail >= 3 && c.hi?.cities.find((v) => v.kind === 2);
      if (capital) {
        // Only when the capital's dot or name would sit under the lettering.
        const [cx, cy] = at(capital.point);
        const half = tw / 2 + 4;
        if (Math.abs(cy - y) < size * 0.6 + 8 && cx > x - half - 60 && cx < x + half)
          y = cy + (cy > y ? -1 : 1) * (size * 0.6 + 10);
      }
      if (!lettered) return text(name, x, y, size, countryFont, "#2a2016", "#f3e7cbe0", alpha, track);
      ghost = true;
      const ok = text(name, x, y, size, countryFont, "#3a2c1e", "#f3e7cb40", alpha * (1 - regionAlpha * 0.4), track * 1.6);
      ghost = false;
      return ok;
    };
    // The name's own spot, in the heart of the country, always comes first.
    if (tryAt(c.point, true)) {
      c.lastAnchor = null;
      drawn.add(c.name);
      return;
    }
    // If that is taken or off screen, the spot it used last time (so names
    // don't hop about while you pan), then other points inside the country,
    // nearest the middle of the part you can see.
    const [[l0, t0], [r0, b0]] = c.main;
    const [vl, vt] = at([l0, t0]),
      [vr, vb] = at([r0, b0]);
    const mx = (Math.max(0, vl) + Math.min(width, vr)) / 2,
      my = (Math.max(0, vt) + Math.min(height, vb)) / 2;
    const unit = Math.max(1, Math.min(width, height) * 0.08);
    const shown = [];
    if (c.lastAnchor) shown.push([-Infinity, c.lastAnchor]);
    const spare = anchorsOf(c);
    for (const a of spare || []) {
      if (a.point === c.lastAnchor) continue;
      const [x, y] = at(a.point);
      if (x < 20 || y < 12 || x > width - 20 || y > height - 12) continue;
      shown.push([Math.hypot(x - mx, y - my) - a.depth * unit, a.point]);
    }
    shown.sort((a, b) => a[0] - b[0]);
    for (const [, point] of shown.slice(0, 7))
      if (tryAt(point, false)) {
        c.lastAnchor = point;
        drawn.add(c.name);
        return;
      }
  };
  // While practising, no names: only the oceans and the sheet's margin.
  for (const c of byArea) {
    if (quiz.on) break;
    if (c.ring && ringAlpha(c) > 0.5) continue;
    if (!overlapsView(c.main)) continue;
    const [[l, t], [r, b]] = c.main;
    const w = (r - l) * k,
      h = (b - t) * k;
    const span = Math.max(w, h);
    if (span > width * 3.5 && detail > 4) continue;
    if (span < 60 && detail > 3) small.push([c, span, w, h]);
    else countryLabel(c, span, w, h, false);
  }

  lap("countries");
  // Oceans in wide italic capitals.
  const oceanAlpha = 1 - ramp(detail, 3.5, 6);
  for (const [name, lon, lat, scale] of oceans) {
    const [x, y] = at(projection([lon, lat]));
    const size = Math.min(26, (11 + Math.sqrt(detail) * 3) * scale);
    text(name, x, y, size, "Fell, Georgia, serif", "#33545a", "#c9d8d0a0", oceanAlpha * 0.85, Math.min(10, 3 + detail * 1.6));
  }
  if (quiz.on) {
    if (spacing) ctx.letterSpacing = "0px";
    return;
  }

  lap("oceans");
  const nameAlpha = ramp(detail, 1.15, 1.5);
  for (const [c, x, y, a] of ringed) {
    if (a < 0.5) continue;
    const size = Math.min(12.5, 9.5 + detail * 0.5);
    const font = size.toFixed(1) + "px " + countryFont;
    ctx.font = font;
    if (spacing) ctx.letterSpacing = (size * 0.18).toFixed(1) + "px";
    const tw = measure(font, size * 0.18, c.short.toUpperCase());
    if (
      text(c.short.toUpperCase(), x + r + 6, y, size, countryFont, "#2a2016", "#f3e7cbd0", a * nameAlpha, size * 0.18, "left") ||
      text(c.short.toUpperCase(), x - r - 6 - tw, y, size, countryFont, "#2a2016", "#f3e7cbd0", a * nameAlpha, size * 0.18, "left")
    )
      drawn.add(c.name);
  }

  lap("rings");
  // Cities from loaded chunks, plus the bundled list where no chunk is loaded.
  const list = [];
  const loaded = new Set();
  if (detail >= 2.2)
    for (const c of countries) {
      if (!c.hi || !overlapsView(c.bounds)) continue;
      loaded.add(c);
      for (const city of c.hi.cities) if (city.threshold <= detail) list.push(city);
    }
  for (const city of cities) {
    if (city.threshold > detail) continue;
    if (loaded.size && city.owner === undefined) {
      // Finding a town's country is slow the first time, so only for towns
      // on screen; the rest are found a few at a time while the map is idle.
      const [x, y] = at(city.point);
      if (x < -10 || y < -10 || x > width + 10 || y > height + 10) continue;
    }
    // Only the country the town is actually in counts, not any country whose
    // box reaches it (the box around the United States takes in Havana).
    if (loaded.size && loaded.has(ownerOf(city))) continue;
    list.push(city);
  }
  lap("citylist");
  list.sort((a, b) => b.rank - a.rank);
  const drawCity = (city) => {
    const [x, y] = at(city.point);
    if (x < -10 || y < -10 || x > width + 10 || y > height + 10) return;
    if (towns.has(city.name)) return;
    const alpha = ramp(detail, city.threshold, city.threshold * 1.3);
    const capital = city.kind === 2,
      seat = city.kind === 1;
    const big = capital || city.pop > 1e6;
    const size = capital ? 13.5 : seat || big ? 12 : 11.5;
    const font = "Fell, Georgia, serif";
    const track = capital ? 0.4 : 0.2;
    const color = capital ? "#7a2a17" : "#33291e";
    const a = Math.max(0.35, alpha);
    const mark = () => townMark(x, y, city.kind, city.pop);
    // Capitals try the other side of their dot, then above and below, when
    // the right is taken (often by their own state's name).
    let ok = text(city.name, x + 8, y, size, font, color, "#f4e9d0d0", a, track, "left", mark);
    if (!ok && (capital || seat)) {
      ctx.font = size.toFixed(1) + "px " + font;
      if (spacing) ctx.letterSpacing = track + "px";
      const w = measure(size.toFixed(1) + "px " + font, track, city.name);
      ok =
        text(city.name, x - 8 - w, y, size, font, color, "#f4e9d0d0", a, track, "left", mark) ||
        text(city.name, x - w / 2, y - size - 2, size, font, color, "#f4e9d0d0", a, track, "left", mark) ||
        text(city.name, x - w / 2, y + size + 2, size, font, color, "#f4e9d0d0", a, track, "left", mark);
    }
    if (ok) towns.add(city.name);
  };
  // The order of importance: country names, national capitals, then states
  // and provinces, then their capitals, and only once you have zoomed into a
  // state do its other towns appear. Towns never crowd out a state's name.
  let i = 0;
  for (; i < list.length && list[i].kind === 2; i++) drawCity(list[i]);
  for (const [c, span, w, h] of small) countryLabel(c, span, w, h, true);

  lap("capitals+small");
  // States and provinces in italic.
  if (regionAlpha > 0) {
    const labels = [];
    let usLoaded = false;
    for (const c of countries) {
      if (!c.hi || !overlapsView(c.bounds)) continue;
      if (c.key === "united-states-of-america") usLoaded = true;
      for (const r of c.hi.regions) {
        const area = r.area * k * k;
        if (area < 900 || area > width * height * 3) continue;
        labels.push(r);
      }
    }
    if (!usLoaded) for (const st of states) labels.push(st);
    labels.sort((a, b) => (a.rank || 0) - (b.rank || 0) || b.area - a.area);
    for (const r of labels) {
      if (regionsDrawn.has(r.name)) continue;
      const [x, y] = at(r.point);
      if (x < -200 || y < -30 || x > width + 200 || y > height + 30) continue;
      // Small states get smaller lettering, so Rhode Island fits.
      const span = Math.sqrt(r.area) * k;
      const fit = Math.min(1, Math.sqrt(span / 120));
      const size = Math.max(10, Math.min(18, 11.5 + Math.sqrt(detail) * 1.05) * fit);
      const font = "italic " + size.toFixed(1) + "px Fell, Georgia, serif";
      ctx.font = font;
      if (spacing) ctx.letterSpacing = (size * 0.14).toFixed(1) + "px";
      // A name may spill a little past its borders, but not run across the
      // neighbours.
      if (measure(font, size * 0.14, r.name) > span * 1.7) continue;
      if (text(r.name, x, y, size, "italic Fell, Georgia, serif", "#4a3522", "#f2e6c8e0", regionAlpha, size * 0.14))
        regionsDrawn.add(r.name);
    }
  }
  lap("regions");
  // A town other than a capital waits until its state fills a good part of
  // the screen; the biggest cities come a little sooner.
  const room = Math.min(width, height);
  const zoomedInto = (city) => {
    if (!city.region) return detail >= 8 || city.pop >= 1e6;
    const span = Math.sqrt(city.region.area) * k;
    return span >= room * (city.pop >= 3e6 ? 0.3 : city.pop >= 1e6 ? 0.38 : 0.5);
  };
  // A state capital needs its state's name on the map first, or the state to
  // be big enough to hold both, so Mexico or Peru at country scale shows its
  // states rather than a scatter of capitals.
  const seatShows = (city) =>
    !city.region || regionsDrawn.has(city.region.name) || Math.sqrt(city.region.area) * k >= 90;
  for (; i < list.length; i++) {
    const city = list[i];
    if (city.kind === 1 ? seatShows(city) : zoomedInto(city)) drawCity(city);
  }

  lap("towns");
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
// Degree numbers and the title in the sheet's margin, engraved at map scale.
function drawFrameText(fits) {
  const { x, y, k } = transform;
  const o = 7;
  if (x - (SHEET_PAD + 4) * k > width || y - (SHEET_PAD + 4) * k > height) return;
  if (x + (MAP[0] + SHEET_PAD) * k < 0 || y + (MAP[1] + SHEET_PAD) * k < 0) return;
  const deg = MAP[0] / 360;
  const small = Math.min(22, 5.6 * k);
  ctx.save();
  ctx.fillStyle = "#3a2e22";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  if (small >= 6) {
    ctx.font = small.toFixed(1) + "px FellSC, Georgia, serif";
    for (let lon = -150; lon <= 150; lon += 30) {
      const label = Math.abs(lon) + "°" + (lon ? (lon < 0 ? "W" : "E") : "");
      const sx = x + (lon + 180) * deg * k;
      ctx.fillText(label, sx, y + (-o - 4.6) * k);
      ctx.fillText(label, sx, y + (MAP[1] + o + 4.6) * k);
    }
    for (let lat = -60; lat <= 60; lat += 30) {
      const label = Math.abs(lat) + "°" + (lat ? (lat < 0 ? "S" : "N") : "");
      const sy = y + (90 - lat) * deg * k;
      ctx.fillText(label, x + (-o - 9) * k, sy);
      ctx.fillText(label, x + (MAP[0] + o + 9) * k, sy);
    }
  }
  const title = Math.min(44, 10.5 * k);
  const ty = y + (-o - 14) * k;
  if (title >= 8 && ty > 0) {
    ctx.font = title.toFixed(1) + "px FellSC, Georgia, serif";
    if (spacing) ctx.letterSpacing = (title * 0.3).toFixed(1) + "px";
    ctx.fillText("A NEW AND ACCURATE MAP OF THE WORLD", x + (MAP[0] / 2) * k, ty);
    const w = ctx.measureText("A NEW AND ACCURATE MAP OF THE WORLD").width;
    fits(x + (MAP[0] / 2) * k - w / 2, ty - title, x + (MAP[0] / 2) * k + w / 2, ty + title);
    ctx.font = "italic " + (title * 0.58).toFixed(1) + "px Fell, Georgia, serif";
    if (spacing) ctx.letterSpacing = (title * 0.08).toFixed(1) + "px";
    ctx.fillText("Drawn from the latest surveys", x + (MAP[0] / 2) * k, y + (MAP[1] + o + 13.5) * k);
    if (spacing) ctx.letterSpacing = "0px";
  }
  ctx.restore();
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
// The place a practice question is about: lit in gold while you name it,
// green once found, and pulsing red when it is shown after a miss. A small
// island also gets a ring, so it can't be missed.
const QUIZ_TONES = {
  ask: ["#f2c45a40", "#fff3c8", "#9a5b16"],
  good: ["#6f9a4a55", "#f4f8dc", "#2f5a24"],
  reveal: ["#c4462a66", "#fff0dc", "#8f2414"],
};
function drawQuizMark(m, now, k) {
  const [fill, light, dark] = QUIZ_TONES[m.tone];
  const pulse = m.tone === "reveal" && !reducedMotion.matches ? 0.82 + 0.18 * Math.sin((now - m.start) / 130) : 1;
  border.save();
  border.globalAlpha = pulse;
  border.fillStyle = fill;
  border.fill(m.shape);
  border.strokeStyle = light;
  border.lineWidth = 4.4 / k;
  border.stroke(m.shape);
  border.strokeStyle = dark;
  border.lineWidth = 1.8 / k;
  border.stroke(m.shape);
  const [[l, t], [r, b]] = m.item.box;
  if (Math.max(r - l, b - t) * k < 16) {
    // A place too small to see gets a ring around it, and an answer being
    // shown sends out ripples so the eye finds it.
    const [x, y] = m.item.point;
    border.globalAlpha = 1;
    border.beginPath();
    border.arc(x, y, 18 / k, 0, Math.PI * 2);
    border.strokeStyle = light;
    border.lineWidth = 5.5 / k;
    border.stroke();
    border.strokeStyle = dark;
    border.lineWidth = 2.6 / k;
    border.stroke();
    if (m.tone === "reveal" && !reducedMotion.matches) {
      const t = ((now - m.start) % 1100) / 1100;
      border.globalAlpha = 1 - t;
      border.lineWidth = 2 / k;
      border.beginPath();
      border.arc(x, y, (18 + 30 * t) / k, 0, Math.PI * 2);
      border.stroke();
    }
  }
  border.restore();
}
// The places already named in "Click and name" keep a soft wash of colour,
// so what is left to find shows at a glance.
const NAMED_TONES = { good: ["#5f9a3a8c", "#2f5a24"], late: ["#d9a62a8c", "#7a5a14"], miss: ["#c4462a80", "#8f2414"] };
function drawNamed(k) {
  border.save();
  border.lineWidth = 1.6 / k;
  for (const [name, tone] of quiz.named) {
    const item = quiz.choosable?.get(name);
    if (!item) continue;
    const shape = item.kind === "state" ? item.region.shape : countryShape(item.country);
    const [fill, line] = NAMED_TONES[tone];
    border.fillStyle = fill;
    border.fill(shape);
    border.strokeStyle = line;
    border.stroke(shape);
  }
  border.restore();
}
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
  const moving = fast && (now - lastMotion < 180 || !!wheelGoal || !!inertia);
  const lifted = selected ? shapeOf(selected) : markShape(pinned);
  if (lifted) {
    // Everything else sinks back a little, and the chosen place lifts off
    // the sheet with a soft shadow, a gilt edge and a red ink rule.
    const lift = selectedLift(now);
    const grow = reducedMotion.matches ? 1 : Math.min(1, (now - selectedAt) / 450);
    border.save();
    border.setTransform(1, 0, 0, 1, 0, 0);
    border.fillStyle = "rgba(38, 24, 10, " + (0.17 * grow).toFixed(3) + ")";
    border.fillRect(0, 0, outline.width, outline.height);
    border.restore();
    border.save();
    if (moving) {
      // Blurred shadows are costly on a long coastline; a flat one is enough
      // while the map is on the move.
      border.translate((4 * lift) / k, (10 * lift) / k);
      border.fillStyle = "#1d140b38";
    } else {
      border.shadowColor = "#1d140b88";
      border.shadowBlur = 18 * lift * ratio;
      border.shadowOffsetX = 4 * lift * ratio;
      border.shadowOffsetY = 10 * lift * ratio;
      border.fillStyle = "#000";
    }
    border.fill(lifted);
    border.restore();
    border.save();
    border.globalCompositeOperation = "destination-out";
    border.fillStyle = "#000";
    border.fill(lifted);
    border.restore();
    border.fillStyle = "#fff8e026";
    border.fill(lifted);
    border.strokeStyle = "#e2b55c70";
    border.lineWidth = 9 / k;
    border.stroke(lifted);
    border.strokeStyle = "#fff6d8";
    border.lineWidth = 4.6 / k;
    border.stroke(lifted);
    border.strokeStyle = "#8c2a16";
    border.lineWidth = 2.4 / k;
    border.stroke(lifted);
  }
  if (pinned && !markShape(pinned)) drawMark(pinned, true, now);
  if (selected?.ring && ringAlpha(selected) > 0.5)
    drawMark({ type: "country", country: selected, point: selected.point }, true, now);
  if (preview && !samePlace(preview, pinned) && !(preview.type === "country" && preview.country === selected))
    drawMark(preview, false, now);
  if (quiz.named?.size) drawNamed(k);
  if (quiz.mark) drawQuizMark(quiz.mark, now, k);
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
  // Past the ships' last zoom the empty sheet leaves the stack of layers.
  const hide = detail > 8 ? "hidden" : "";
  if (shipsCanvas.style.visibility !== hide) shipsCanvas.style.visibility = hide;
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
  if (!settled || !c || detail < 2.2 || target || pinned || c === bannerFor || selected === c) return;
  const [[l, t], [r, b]] = c.bounds;
  const span = Math.max((r - l) * transform.k, (b - t) * transform.k);
  if (span > Math.min(width, height) * 0.4) {
    bannerFor = c;
    showBanner(c.name, c.profile.region);
  }
}
function showBanner(title, sub) {
  const banner = $("banner");
  banner.querySelector("small").textContent = sub || "";
  banner.querySelector("b").textContent = title;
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
const sameView = (v) => v.x === transform.x && v.y === transform.y && v.k === transform.k;
// Whether a layer drawn at view v has been stretched or slid too far to keep
// showing as a picture, or kept too long.
function drifted(v, age, maxAge, maxScale = 0.22) {
  const s = transform.k / v.k;
  if (Math.abs(Math.log(s)) > maxScale || age > maxAge) return true;
  const dx = transform.x - v.x * s,
    dy = transform.y - v.y * s;
  return Math.abs(dx) > width * 0.3 || Math.abs(dy) > height * 0.3;
}
function shiftLayer(el, v) {
  if (!v) {
    if (el.style.transform) el.style.transform = "";
    return;
  }
  const s = transform.k / v.k;
  el.style.transform = `matrix(${s},0,0,${s},${transform.x - v.x * s},${transform.y - v.y * s})`;
}
const stats = { frames: 0, tiles: 0, print: 0, draw: 0, last: performance.now(), fps: 0, seen: {}, seenFrames: 0 };
let lastSea = 0;
let lastKey = "";
let settledOnce = false;
// How long frames have been taking lately, to ease off on a slow machine.
let frameGap = 16.7;
let lastFrameAt = 0;
function frame(now) {
  requestAnimationFrame(frame);
  if (lastFrameAt) frameGap += (Math.min(250, now - lastFrameAt) - frameGap) * 0.15;
  lastFrameAt = now;
  const began = performance.now();
  frameWork(now);
  spin(began, slowCpu);
}
function frameWork(now) {
  if (debug) {
    if (prof.last) prof.worst = Math.max(prof.worst, now - prof.last);
    prof.last = now;
    prof.frames++;
  }
  let t = performance.now();
  stepWheel(now);
  stepInertia(now);
  if (debug) t = tick("camera", t);
  const moving = !!wheelGoal || !!inertia || !!flight || now - lastMotion < 140;
  adaptResolution(now, moving);
  const key = transform.x + "," + transform.y + "," + transform.k;
  const moved = key !== lastKey;
  lastKey = key;
  const animate = mapActive && !reducedMotion.matches && !document.hidden;
  // The water moves at 30 frames a second (20 in Performance); that is
  // plenty for a calm sea.
  const pace = fast ? 48 : 31;
  if (sea && !flat && (moved || (animate && now - lastSea > pace) || !lastSea)) {
    sea.render(transform, transform.k / base, animate ? now / 1000 : 12, MAP, SHEET_PAD);
    lastSea = now;
  }
  if (debug) t = tick("sea", t);
  // Ships sail at the sea's pace too, unless the map itself is moving.
  if (moved || (animate && now - lastShips > pace) || !lastShips) {
    drawShips(animate ? now : 4000);
    lastShips = now;
  }
  if (debug) t = tick("ships", t);
  if (!countries || !width) return;
  // While the map moves, the names and the highlight ride along as pictures
  // (moved and scaled by the compositor) and are only re-lettered every few
  // hundred milliseconds or once the map settles. Lettering every frame was
  // the main cost of a pan or a pinch.
  if (needsDraw || moved) {
    needsDraw = false;
    const t0 = performance.now();
    tileCtx.setTransform(drawRatio, 0, 0, drawRatio, 0, 0);
    ctx = tileCtx;
    if (flat && flatSea) drawFlatUnder();
    else tileCtx.clearRect(0, 0, width, height);
    drawTiles();
    if (flat && flatSea) drawFlatOver();
    stats.draw = performance.now() - t0;
    if (debug) t = tick("tiles", t);
    // Bench only: ?flush makes the canvas paint now, so its real cost shows.
    if (bench && params.has("flush")) {
      tileCtx.getImageData(0, 0, 1, 1);
      t = tick("raster", t);
    }
  }
  if ((labelCtx || letterer) && (moved || labelsDirty || (labelView && !sameView(labelView)))) {
    // In High quality the names are lettered afresh on every frame the
    // lettering can keep up with.
    letterWatch();
    // When frames run slow, the names ride along as a picture for longer
    // before they are worked out again.
    const slack = frameGap > 26;
    const fresh =
      !fast || !labelView || labelsDirty || !moving || drifted(labelView, now - labelDrawn, slack ? 450 : 260, slack ? 0.5 : 0.22);
    if (fresh && !letterBusy) letterLabels(now);
    else if (labelView) shiftLayer(labelCanvas, labelView);
    if (debug) t = tick("labels", t);
  }
  if (moved) {
    updateFolds();
    updateScaleBar();
    updatePlace(false);
    requestDetail();
    if (debug) t = tick("other", t);
  }
  const settled = now - lastMotion > 220 && !wheelGoal && !inertia;
  if (settled && !settledOnce) {
    settledOnce = true;
    updatePlace(true);
  }
  if (!settled) settledOnce = false;
  const pulsing = pinned?.type === "city" && !reducedMotion.matches && now - selectedAt < 4000;
  if (quiz.mark && now > quiz.mark.until) {
    quiz.mark = null;
    outlineDirty = true;
  }
  const animating =
    effects.length || pulsing || ((selected || pinned) && now - selectedAt < 500) || quiz.mark?.tone === "reveal";
  const outlineShown =
    selected || pinned || preview || hovered || hoveredRegion || effects.length || quiz.mark || quiz.named?.size;
  if (outlineDirty || animating || (outlineView && !sameView(outlineView))) {
    if (outlineDirty || animating || !fast || !outlineView || !moving || !outlineShown || drifted(outlineView, now - outlineDrawn, 320)) {
      outlineDirty = false;
      drawOutline(now);
      // An empty sheet is still a full-screen layer to stack on every frame,
      // so it is taken out of the stack while nothing is lit up.
      const hide = outlineShown ? "" : "hidden";
      if (outline.style.visibility !== hide) outline.style.visibility = hide;
      outlineView = { x: transform.x, y: transform.y, k: transform.k };
      outlineDrawn = now;
      shiftLayer(outline, null);
    } else shiftLayer(outline, outlineView);
  }
  if (debug) {
    t = tick("outline", t);
    stats.frames++;
    if (now - stats.last > 500) {
      stats.fps = Math.round((stats.frames * 1000) / (now - stats.last));
      stats.frames = 0;
      stats.last = now;
      const parts = Object.entries(prof.parts)
        .map(([name, ms]) => [name, (ms - (stats.seen[name] || 0)) / Math.max(1, prof.frames - stats.seenFrames)])
        .filter(([, ms]) => ms >= 0.05)
        .map(([name, ms]) => name + " " + ms.toFixed(1))
        .join(" ");
      stats.seen = { ...prof.parts };
      stats.seenFrames = prof.frames;
      if (!bench)
        $("debug").textContent = `${stats.fps} fps · ${parts} ms · ${tiles.size} tiles · ${stats.tiles} printed · ${tilesInFlight} printing${seaNote}`;
    }
  }
}
// The still sea and the darkened edges, painted once per window size, for
// drawing straight into the map in Performance without a graphics chip.
let flatSea = null,
  flatEdges = null;
function makeFlatArt() {
  const w = Math.max(1, Math.round(width)),
    h = Math.max(1, Math.round(height));
  const sheet = () => {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    return c;
  };
  // The same water as the page's own fallback: a pale sea, browner towards
  // the corners, under the paper grain.
  flatSea = sheet();
  let pen = flatSea.getContext("2d");
  const sx = w * 0.5 * 1.579,
    sy = h * 0.45 * 1.579;
  pen.save();
  pen.translate(w * 0.5, h * 0.45);
  pen.scale(sx, sy);
  let g = pen.createRadialGradient(0, 0, 0, 0, 0, 1);
  g.addColorStop(0, "#b9cbc2");
  g.addColorStop(0.7, "#8faaa2");
  g.addColorStop(1, "#4a3826");
  pen.fillStyle = g;
  pen.fillRect(-2, -2, 4, 4);
  pen.restore();
  pen.fillStyle = pen.createPattern(stock, "repeat");
  pen.fillRect(0, 0, w, h);
  flatEdges = sheet();
  pen = flatEdges.getContext("2d");
  pen.translate(w / 2, h / 2);
  pen.scale(w / Math.SQRT2, h / Math.SQRT2);
  g = pen.createRadialGradient(0, 0, 0, 0, 0, 1);
  g.addColorStop(0.58, "rgba(42,26,12,0)");
  g.addColorStop(0.82, "rgba(42,26,12,0.18)");
  g.addColorStop(1, "rgba(28,16,6,0.36)");
  pen.fillStyle = g;
  pen.fillRect(-2, -2, 4, 4);
  needsDraw = true;
}
function foldAlpha() {
  return 1 - ramp(transform.k / base, 1.5, 3);
}
// Bench only: ?skip=sea,folds,edges leaves a pass out, to weigh its cost.
const skipArt = new Set(bench ? (params.get("skip") || "").split(",") : []);
function drawFlatUnder() {
  if (skipArt.has("sea")) return ctx.clearRect(0, 0, width, height);
  ctx.drawImage(flatSea, 0, 0, width, height);
}
function drawFlatOver() {
  const alpha = skipArt.has("folds") ? 0 : foldAlpha();
  if (alpha > 0) {
    const { x, y, k } = transform;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.globalCompositeOperation = "multiply";
    ctx.drawImage(folds, x - SHEET_PAD * k, y - SHEET_PAD * k, (MAP[0] + 2 * SHEET_PAD) * k, (MAP[1] + 2 * SHEET_PAD) * k);
    ctx.restore();
  }
  if (!skipArt.has("edges")) ctx.drawImage(flatEdges, 0, 0, width, height);
}
function updateFolds() {
  if (flat) return;
  const alpha = foldAlpha();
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
const requested = new Set();
let detailInFlight = 0;
// The country a bundled town is in, found once.
function ownerOf(city) {
  if (city.owner !== undefined) return city.owner;
  const [x, y] = city.point;
  let best = null;
  for (const c of countries) {
    const [[l, t], [r, b]] = c.bounds;
    if (x < l || x > r || y < t || y > b) continue;
    if (hitContext.isPointInPath(c.shape, x, y)) {
      best = c;
      break;
    }
    if (!best || (r - l) * (b - t) < (best.bounds[1][0] - best.bounds[0][0]) * (best.bounds[1][1] - best.bounds[0][1]))
      best = c;
  }
  return (city.owner = best);
}
// Each bundled town's country, found a few milliseconds at a time whenever
// the page has nothing else to do.
function warmOwners() {
  let i = 0;
  const idle = self.requestIdleCallback || ((fn) => setTimeout(() => fn({ timeRemaining: () => 6 }), 200));
  const step = (deadline) => {
    while (i < cities.length && deadline.timeRemaining() > 2) ownerOf(cities[i++]);
    if (i < cities.length) idle(step, { timeout: 2000 });
  };
  idle(step, { timeout: 2000 });
}
// How wide a typical state or province is, in map units.
function medianSpan(regions) {
  const spans = regions.map((r) => Math.sqrt(r.area)).sort((a, b) => a - b);
  return spans.length ? spans[spans.length >> 1] : 0;
}
let statesSpan = 0;
function countryArrived(r) {
  detailInFlight = Math.max(0, detailInFlight - 1);
  const c = countries.find((c) => c.key === r.key);
  if (!c) return;
  c.hi = {
    land: r.land ? new Path2D(r.land) : c.shape,
    mesh: r.mesh ? new Path2D(r.mesh) : null,
    // A region's outline is parsed the first time it is needed (hover, a
    // hit test, a quiz), so a big country's arrival doesn't stall a frame.
    regions: r.regions.map((v) => {
      let shape = null;
      return Object.defineProperty({ ...v }, "shape", {
        get: () => (shape ||= new Path2D(v.d)),
        enumerable: true,
      });
    }),
    cities: r.cities.map((v) => ({
      ...v,
      rank: v.kind * 1e9 + v.pop,
      threshold: cityThreshold(v),
    })),
  };
  // Which state or province each town is in, worked out by the printer.
  for (const city of c.hi.cities) city.region = c.hi.regions[city.region] || null;
  c.hi.regionSpan = medianSpan(c.hi.regions);
  outlineDirty = true;
  labelsDirty = true;
  staleCountry(c);
}
function staleCountry(c, by) {
  if (!c) return;
  const [[l, t], [rr, b]] = c.bounds;
  markStale(
    (tile) =>
      tileScale(tile.z) / base >= 2.4 &&
      (!by || tile.by === by) &&
      tile.bounds[2] >= l - 20 &&
      tile.bounds[0] <= rr + 20 &&
      tile.bounds[3] >= t - 20 &&
      tile.bounds[1] <= b + 20,
  );
  if (c.key === "united-states-of-america")
    markStale((tile) => tileScale(tile.z) / base >= 2.4 && (!by || tile.by === by));
}
function cityThreshold(v) {
  const t = Math.pow(2, v.minZoom - 3.1);
  if (v.kind === 2) return Math.max(2.8, Math.min(t, 3.6));
  if (v.kind === 1) return Math.max(3.4, Math.min(t, 8));
  return Math.max(4, t);
}
function requestDetail() {
  const detail = transform.k / base;
  if (detail < 2 || !printerReady) return;
  if (detail >= 5 && !requested.has("hydro")) {
    requested.add("hydro");
    detailInFlight++;
    toPrinter({ type: "hydro", key: "hydro-detail" });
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
    if (detailInFlight >= 3) break;
    requested.add(c.key);
    detailInFlight++;
    toPrinter({ type: "country", key: c.key });
  }
}

/* ---------- interaction ---------- */
function countryAt(cursor) {
  const c = countryAtPoint(transform.invert(cursor));
  if (c) return c;
  // A ringed island counts as hit anywhere inside its ring.
  for (const isle of islandStates) {
    if (ringAlpha(isle) < 0.3) continue;
    const [x, y] = transform.apply(isle.point);
    if (Math.hypot(x - cursor[0], y - cursor[1]) < 11) return isle;
  }
  return null;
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
/* ---------- drawing quality ---------- */
function setQuality(q) {
  if (q === quality) return;
  const tilesBefore = tileRatio();
  quality = q;
  try {
    localStorage.setItem(QUALITY_KEY, q);
  } catch {}
  applyQuality();
  sea?.resize(width, height, seaRatio(drawRatio));
  if (tileRatio() !== tilesBefore) clearTiles();
  if (!fast && drawRatio !== ratio) setDrawRatio(ratio, performance.now());
  labelsDirty = outlineDirty = needsDraw = true;
  lastSea = 0;
  updateFolds();
}
function closeQuality() {
  $("qualityPanel").hidden = true;
  $("settings").setAttribute("aria-expanded", "false");
}
function setupQuality() {
  const panel = $("qualityPanel");
  $("settings").onclick = () => {
    const open = panel.hidden;
    closeQuality();
    if (!open) return;
    panel.querySelector(`input[value="${quality}"]`).checked = true;
    panel.hidden = false;
    $("settings").setAttribute("aria-expanded", "true");
    panel.querySelector("input:checked").focus({ preventScroll: true });
  };
  panel.addEventListener("change", (e) => setQuality(e.target.value));
  panel.onsubmit = (e) => {
    e.preventDefault();
    closeQuality();
  };
  document.addEventListener("pointerdown", (e) => {
    if (!panel.hidden && !panel.contains(e.target) && e.target !== $("settings")) closeQuality();
  });
}

/* ---------- practice ---------- */
// Practice works like a set of flash cards: pick the places (the world, a
// continent or the US states), how you are asked (find it on the map or type
// its name) and the kind of round. In a Learn round a place you miss comes
// back later until you have got it; a Test round asks each place once and
// marks you at the end. The bar at the bottom keeps the score as you go.
// Territories and other places that aren't countries in their own right are
// left out, leaving the 193 UN members, Kosovo, Palestine, Taiwan and the
// Vatican.
const NOT_COUNTRIES = new Set([
  "American Samoa", "Anguilla", "Antarctica", "Aruba", "Ashmore and Cartier Islands",
  "Bermuda", "British Indian Ocean Territory", "British Virgin Islands", "Cayman Islands",
  "Cook Islands", "Curaçao", "Faroe Islands", "Falkland Islands", "French Polynesia",
  "French Southern and Antarctic Lands", "Greenland", "Guam", "Guernsey",
  "Heard Island and McDonald Islands", "Hong Kong", "Australian Indian Ocean Territories",
  "Isle of Man", "Jersey", "Macau", "Montserrat", "Turkish Republic of Northern Cyprus",
  "Northern Mariana Islands", "New Caledonia", "Niue", "Norfolk Island", "Pitcairn Islands",
  "Puerto Rico", "South Georgia and the South Sandwich Islands", "Saint Helena",
  "Siachen Glacier", "Sint Maarten", "Somaliland", "Saint Barthélemy", "Saint Martin",
  "Saint Pierre and Miquelon", "Turks and Caicos Islands", "United States Virgin Islands",
  "Western Sahara", "Wallis and Futuna", "Åland",
]);
const QUIZ_SETS = [
  ["world", "Whole world"],
  ["Africa", "Africa"],
  ["Asia", "Asia"],
  ["Europe", "Europe"],
  ["North America", "North America"],
  ["South America", "South America"],
  ["Oceania", "Oceania"],
  ["us", "US states"],
];
// Other names a typed answer may use.
const ALSO_CALLED = {
  "United States of America": ["United States", "USA", "US", "America"],
  "United Kingdom": ["UK", "Britain", "Great Britain"],
  "Democratic Republic of the Congo": ["DRC", "DR Congo", "Congo Kinshasa"],
  "Republic of the Congo": ["Congo", "Congo Brazzaville"],
  "People's Republic of China": ["China"],
  "Czech Republic": ["Czechia"],
  "Ivory Coast": ["Cote d'Ivoire"],
  Eswatini: ["Swaziland"],
  "North Macedonia": ["Macedonia"],
  "East Timor": ["Timor-Leste"],
  Myanmar: ["Burma"],
  "Cape Verde": ["Cabo Verde"],
  "Vatican City": ["Vatican", "Holy See"],
  "Federated States of Micronesia": ["Micronesia"],
  "United Arab Emirates": ["UAE"],
  "Bosnia and Herzegovina": ["Bosnia"],
  "Central African Republic": ["CAR"],
  Turkey: ["Turkiye"],
  Netherlands: ["Holland"],
  Russia: ["Russian Federation"],
  "São Tomé and Príncipe": ["Sao Tome"],
};
const QUIZ_KEY = "atlas-practice";
const quiz = {
  on: false,
  opts: { set: "world", ask: "find", round: "learn", count: "all", timer: "off" },
  queue: [],
  current: null,
  total: 0,
  right: 0,
  missed: [],
  done: 0,
  tries: 0,
  started: 0,
  limit: 0,
  busy: false,
  mark: null,
  clock: 0,
  view: null,
  moved: false,
  hold: 0,
};
try {
  Object.assign(quiz.opts, JSON.parse(localStorage.getItem(QUIZ_KEY) || "{}"));
} catch {}
const usOf = () => countries.find((c) => c.key === "united-states-of-america");
// Question kinds. A flag shown as the clue, a click on the map as the answer,
// or one of four choices.
const flagAsk = () => quiz.opts.ask.startsWith("flag");
const mapAnswer = () => quiz.opts.ask === "find" || quiz.opts.ask === "flagfind";
const choiceAsk = () => quiz.opts.ask === "flagpick" || quiz.opts.ask === "flagname";
// You choose the place: click any one on the map, then type what it is.
const pickAsk = () => quiz.opts.ask === "pick";
const ASK_NAMES = {
  find: "Find on the map",
  name: "Type the name",
  pick: "Click and name",
  flagfind: "Flag to map",
  flagpick: "Pick the flag",
  flagname: "Name the flag",
};
const flagSrc = (item) => "assets/flags/" + item.country.profile.flag + ".svg";
// Islands that the source files under the open sea, placed as the UN's
// regions place them.
const SEA_PLACES = {
  "South Georgia and the South Sandwich Islands": ["South America", "South America"],
  "British Indian Ocean Territory": ["Africa", "Eastern Africa"],
  "French Southern and Antarctic Lands": ["Africa", "Eastern Africa"],
  "Heard Island and McDonald Islands": ["Oceania", "Australia and New Zealand"],
  "Australian Indian Ocean Territories": ["Oceania", "Australia and New Zealand"],
};
function quizContinent(c) {
  if (SEA_PLACES[c.name]) return SEA_PLACES[c.name][0];
  const k = c.profile.continent || "";
  if (!k.startsWith("Seven seas")) return k;
  return /Africa/.test(c.profile.region) ? "Africa" : "Asia";
}
// The places a set asks about, or null while the US states are still loading.
function quizPool(set, flags = false) {
  if (flags && set === "us") set = "world";
  if (set === "us") {
    const us = usOf();
    if (!us?.hi) return null;
    return us.hi.regions
      .filter((r) => r.name !== "District of Columbia")
      .map((r) => ({ kind: "state", name: r.name, region: r, country: us, point: r.point, box: r.bounds }));
  }
  return countries
    .filter(
      (c) =>
        !NOT_COUNTRIES.has(c.name) &&
        (set === "world" || quizContinent(c) === set) &&
        (!flags || c.profile?.flag),
    )
    .map((c) => ({ kind: "country", name: c.name, country: c, point: c.point, box: c.main }));
}
function quizSetSize(set) {
  return set === "us" ? 50 : quizPool(set).length;
}
const shuffle = (list) => {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
};
const clockText = (ms) => {
  const t = Math.max(0, Math.round(ms / 1000));
  return Math.floor(t / 60) + ":" + String(t % 60).padStart(2, "0");
};
// Where a set is seen whole.
function quizHome(animated = true) {
  const set = flagAsk() && quiz.opts.set === "us" ? "world" : quiz.opts.set;
  if (set === "world") return worldView(animated);
  if (set === "us") {
    const [[l, t], [r, b]] = usOf().main;
    const scale = Math.min((width * 0.86) / (r - l), (height * 0.7) / (b - t));
    return camera(...projection.invert([(l + r) / 2, (t + b) / 2 + 2]), scale, animated);
  }
  // Fit every place in the set. A huge country (Russia in Europe) counts only
  // near its middle, so it does not shrink the rest of the set.
  const pool = quizPool(set);
  if (!pool?.length) return worldView(animated);
  let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
  for (const { box, point } of pool) {
    // The map does not wrap, so Samoa and Tonga sit at the far left. They are
    // shown when asked for rather than shrinking the whole Pacific to a strip.
    if (set === "Oceania" && point[0] < MAP[0] / 2) continue;
    const reach = 14;
    l = Math.min(l, Math.max(box[0][0], point[0] - reach));
    t = Math.min(t, Math.max(box[0][1], point[1] - reach));
    r = Math.max(r, Math.min(box[1][0], point[0] + reach));
    b = Math.max(b, Math.min(box[1][1], point[1] + reach));
  }
  // Leave room for the bar at the foot and the buttons along the top.
  const bar = $("quizBar").offsetHeight || 140;
  const room = Math.max(120, height - bar - 90);
  const scale = Math.min((width * 0.9) / (r - l), room / (b - t), base * 14);
  const [lon, lat] = projection.invert([(l + r) / 2, (t + b) / 2]);
  const [x, y] = projection([lon, lat]);
  // Shift the middle up by half the bar so the set sits in the open space.
  camera(...projection.invert([x, y + (bar - 70) / 2 / scale]), scale, animated);
}
// Brings a place into view, not too close, for a question or an answer.
function quizShow(item, animated = true) {
  const [[l, t], [r, b]] = item.box;
  const scale = Math.max(
    base * 1.2,
    Math.min(base * 14, (width * 0.28) / Math.max(r - l, 0.5), (height * 0.28) / Math.max(b - t, 0.5)),
  );
  camera(...projection.invert([(l + r) / 2, (t + b) / 2]), scale, animated);
}
// Whether a place can be made out where the map is now.
function quizVisible(item) {
  const [x, y] = transform.apply(item.point);
  const [[l, t], [r, b]] = item.box;
  const span = Math.max(r - l, b - t) * transform.k;
  return x > 40 && y > 70 && x < width - 40 && y < height - 140 && (span > 8 || (item.kind === "country" && item.country.ring));
}
function setQuizMark(item, tone, ms) {
  const shape = item.kind === "state" ? item.region.shape : countryShape(item.country);
  quiz.mark = { item, shape, tone, start: performance.now(), until: ms ? performance.now() + ms : Infinity };
  outlineDirty = true;
}
function readSetup() {
  const form = $("quizSetup");
  for (const key of ["set", "ask", "round", "count", "timer"]) {
    const v = form.querySelector(`input[name="q${key}"]:checked`)?.value;
    if (v) quiz.opts[key] = v;
  }
  try {
    localStorage.setItem(QUIZ_KEY, JSON.stringify(quiz.opts));
  } catch {}
}
function showSetup() {
  enterMap();
  dismissProfile();
  clearPin();
  closeQuality();
  $("quizDone").hidden = true;
  // Opening the options in the middle of a round pauses it.
  if (quiz.on && !quiz.paused) {
    quiz.paused = performance.now();
    $("quizBar").hidden = true;
  }
  const form = $("quizSetup");
  for (const key of ["set", "ask", "round", "count", "timer"]) {
    const box = form.querySelector(`input[name="q${key}"][value="${CSS.escape(quiz.opts[key])}"]`);
    if (box) box.checked = true;
  }
  updateAllCount();
  form.hidden = false;
  $("practice").setAttribute("aria-pressed", "true");
  form.querySelector("input:checked")?.focus({ preventScroll: true });
}
function updateAllCount() {
  const form = $("quizSetup");
  const set = form.querySelector('input[name="qset"]:checked')?.value || "world";
  // The states have no flags, so flag questions are kept to the countries.
  const us = set === "us";
  for (const box of form.querySelectorAll('.flag-ask input')) box.disabled = us;
  if (us && form.querySelector('.flag-ask input:checked')) form.querySelector('input[name="qask"][value="find"]').checked = true;
  $("quizFlagNote").hidden = !us;
  $("quizAll").textContent = "All " + quizSetSize(set);
}
function buildSetup() {
  const box = $("quizSets");
  for (const [value, label] of QUIZ_SETS) {
    const row = document.createElement("label");
    const input = document.createElement("input");
    input.type = "radio";
    input.name = "qset";
    input.value = value;
    const span = document.createElement("span");
    span.textContent = label;
    row.append(input, span);
    box.append(row);
  }
  $("quizSetup").addEventListener("change", updateAllCount);
  $("quizSetup").onsubmit = (e) => {
    e.preventDefault();
    readSetup();
    startQuiz();
  };
  $("quizCancel").onclick = () => {
    $("quizSetup").hidden = true;
    if (!quiz.on) stopQuiz();
    else resumeQuiz();
  };
  $("quizSkip").onclick = () => quizMiss(null, true);
  $("quizRestart").onclick = () => startQuiz();
  $("quizOptions").onclick = showSetup;
  $("quizEnd").onclick = () => finishQuiz();
  $("quizAgain").onclick = () => startQuiz();
  $("quizChange").onclick = showSetup;
  $("quizLeave").onclick = () => explore();
  $("quizRetry").onclick = () => startQuiz(quiz.missed.slice());
  $("quizAnswer").onsubmit = (e) => {
    e.preventDefault();
    quizTyped($("quizInput").value);
  };
}
async function startQuiz(only) {
  enterMap();
  dismissProfile();
  clearPin();
  preview = null;
  $("quizSetup").hidden = $("quizDone").hidden = true;
  if (flagAsk() && quiz.opts.set === "us") quiz.opts.ask = "find";
  const set = quiz.opts.set;
  let pool = quizPool(set, flagAsk());
  if (!pool) {
    // The US states come with the country's detail; fetch it first.
    setQuizNote("Unrolling the map of the states…");
    quizHome();
    loadCountryDetail(usOf());
    const asked = performance.now();
    while (!usOf().hi && performance.now() - asked < 15000) await new Promise((done) => setTimeout(done, 120));
    pool = quizPool(set);
    if (!pool) return setQuizNote("The states could not load. Try again in a moment.");
  }
  if (only?.length) pool = pool.filter((item) => only.some((m) => m.name === item.name));
  shuffle(pool);
  const count = quiz.opts.count === "all" || only?.length ? pool.length : Math.min(pool.length, +quiz.opts.count);
  // With "Click and name" any place in the set may be chosen, in any order;
  // the count is how many to name.
  quiz.choosable = pickAsk() ? new Map(pool.map((item) => [item.name, item])) : null;
  quiz.named = new Map();
  quiz.queue = pickAsk() ? [] : pool.slice(0, count);
  for (const item of pickAsk() ? pool : quiz.queue) item.missed = false;
  quiz.total = pickAsk() ? count : quiz.queue.length;
  quiz.right = quiz.done = 0;
  quiz.missed = [];
  quiz.on = true;
  quiz.paused = 0;
  quiz.started = performance.now();
  quiz.limit = /^\d+$/.test(quiz.opts.timer) ? +quiz.opts.timer * 1000 : 0;
  quiz.mark = null;
  clearTimeout(quiz.hold);
  quiz.busy = false;
  document.body.classList.add("practicing");
  document.body.classList.toggle("naming", quiz.opts.ask === "name");
  $("practice").setAttribute("aria-pressed", "true");
  $("quizBar").hidden = false;
  $("quizAnswer").hidden = quiz.opts.ask !== "name";
  outlineDirty = true;
  // Room for the flag is kept before the map fits the set around the bar.
  $("quizFlag").hidden = !(quiz.opts.ask === "flagfind" || quiz.opts.ask === "flagname");
  $("quizChoices").hidden = !choiceAsk();
  $("quizChoices").className = quiz.opts.ask === "flagpick" ? "flags" : "names";
  $("quizClock").hidden = quiz.opts.timer === "off";
  setMessage("");
  labelsDirty = true;
  clearInterval(quiz.clock);
  quiz.clock = setInterval(tickQuiz, 250);
  tickQuiz();
  if (quiz.opts.ask !== "name" && quiz.opts.ask !== "flagpick") quizHome();
  nextQuestion();
}
function resumeQuiz() {
  if (!quiz.paused) return;
  quiz.started += performance.now() - quiz.paused;
  quiz.paused = 0;
  $("quizBar").hidden = false;
}
function tickQuiz() {
  if (!quiz.on || quiz.paused) return;
  const spent = performance.now() - quiz.started;
  if (quiz.opts.timer === "up") $("quizClock").textContent = clockText(spent);
  else if (quiz.limit) {
    $("quizClock").textContent = clockText(quiz.limit - spent);
    $("quizClock").classList.toggle("late", quiz.limit - spent < 15000);
    if (spent >= quiz.limit) finishQuiz(true);
  }
}
function updateQuizBar() {
  $("quizRight").textContent = quiz.right + "/" + quiz.total;
  $("quizWrong").textContent = quiz.missed.length;
  $("quizLeft").textContent = quiz.total - quiz.done;
  $("quizFill").style.width = ((100 * quiz.done) / Math.max(1, quiz.total)).toFixed(1) + "%";
}
function setQuizNote(text, tone = "") {
  const note = $("quizNote");
  note.textContent = text;
  note.className = tone;
}
function nextQuestion() {
  quiz.busy = false;
  quiz.tries = 0;
  setQuizNote("");
  updateQuizBar();
  if (pickAsk()) return askToPick();
  if (!quiz.queue.length) return finishQuiz();
  const item = (quiz.current = quiz.queue.shift());
  target = item.kind === "state" ? item.region : item.country;
  const prompt = $("quizPrompt");
  prompt.textContent = "";
  const ask = quiz.opts.ask;
  if (ask === "flagfind" || ask === "flagname") showFlag($("quizFlag"), item);
  if (ask === "name") {
    prompt.append(item.kind === "state" ? "Which state is this?" : "Which country is this?");
    setQuizMark(item, "ask", 0);
    quizShow(item);
    const input = $("quizInput");
    input.value = "";
    if (matchMedia("(pointer: fine)").matches) input.focus({ preventScroll: true });
  } else if (ask === "flagfind") {
    prompt.append("Find the country that flies this flag");
    quiz.mark = null;
    outlineDirty = true;
    if (quiz.moved) quizHome();
  } else if (ask === "flagpick") {
    const b = document.createElement("b");
    b.textContent = item.name;
    prompt.append("Pick the flag of ", b);
    setQuizMark(item, "ask", 0);
    quizShow(item);
    showChoices(item);
  } else if (ask === "flagname") {
    prompt.append("Which country flies this flag?");
    quiz.mark = null;
    outlineDirty = true;
    if (quiz.moved) quizHome();
    showChoices(item);
  } else {
    const b = document.createElement("b");
    b.textContent = item.name;
    prompt.append("Find ", b);
    quiz.mark = null;
    outlineDirty = true;
    if (quiz.moved) quizHome();
  }
  quiz.moved = false;
  labelsDirty = true;
}
// A click on the map while practising.
function quizClick(cursor, point) {
  if (pickAsk()) return pickPlace(cursor, point);
  const item = quiz.current;
  if (!item || quiz.busy || quiz.paused || !mapAnswer()) return;
  const c = countryAt(cursor);
  let hit = c;
  if (item.kind === "state") hit = c === item.country ? regionAt(c, point) : null;
  if (!c) return inkDrop(point, "#2c4b55");
  const ok = item.kind === "state" ? hit === item.region : c === item.country;
  if (ok) return quizRight(point);
  const what = item.kind === "state" && c === item.country ? (hit ? hit.name : "") : c.name;
  quizMiss(point, false, what);
}
function quizRight(point) {
  const item = quiz.current;
  quiz.busy = true;
  quiz.done++;
  if (!item.missed) quiz.right++;
  if (pickAsk()) quiz.named.set(item.name, item.missed ? "late" : "good");
  if (point) stamp(point, true);
  setQuizMark(item, "good", choiceAsk() ? 1400 : 1000);
  setQuizNote(item.missed ? "Got it this time: " + item.name + "." : "Right! " + item.name + ".", "good");
  updateQuizBar();
  markChoices(item);
  // Naming a flag also shows where its country is.
  if (quiz.opts.ask === "flagname" && !quizVisible(item)) {
    quizShow(item);
    quiz.moved = true;
  }
  quiz.hold = setTimeout(nextQuestion, reducedMotion.matches ? 600 : choiceAsk() ? 1300 : 900);
}
// A wrong answer, or "Show me". In a Learn round a place gets three tries
// before it is shown; then it comes back a few questions later.
function quizMiss(point, giveUp, what, picked) {
  const item = quiz.current;
  if (!item || quiz.busy) return;
  if (!item.missed) {
    item.missed = true;
    quiz.missed.push(item);
  }
  quiz.tries++;
  if (point) stamp(point, false);
  const learn = quiz.opts.round === "learn";
  const find = mapAnswer() || pickAsk();
  if (find && learn && !giveUp && quiz.tries < 3) {
    setQuizNote((what ? "That is " + what + ". " : "Not quite. ") + "Try again.", "bad");
    if (pickAsk()) $("quizInput").select();
    updateQuizBar();
    return;
  }
  quiz.busy = true;
  if (pickAsk()) {
    // In a Learn round the place stays open to name again later; in a Test it
    // is done, and stays marked as missed.
    if (!learn) {
      quiz.done++;
      quiz.named.set(item.name, "miss");
    }
  } else if (learn) quiz.queue.splice(Math.min(quiz.queue.length, 3 + Math.floor(Math.random() * 3)), 0, item);
  else quiz.done++;
  updateQuizBar();
  let told = (what ? "That is " + what + ". " : "") + "Here is " + item.name + ".";
  if (quiz.opts.ask === "flagpick")
    told = (what ? "That is the flag of " + what + ". " : "") + "The flag of " + item.name + " is marked.";
  else if (quiz.opts.ask === "flagname") told = "That is the flag of " + item.name + ".";
  else if (pickAsk()) told = "That is " + item.name + ".";
  setQuizNote(told, "bad");
  markChoices(item, picked);
  setQuizMark(item, "reveal", 2200);
  if (!quizVisible(item)) {
    quizShow(item);
    quiz.moved = true;
  }
  quiz.hold = setTimeout(nextQuestion, reducedMotion.matches ? 1400 : 2200);
}
const foldName = (s) => fold(s).replace(/^the /, "");
function quizTyped(text) {
  const item = quiz.current;
  if (!item || quiz.busy) return;
  const said = foldName(text);
  if (!said) return;
  const names = [item.name, item.kind === "country" ? item.country.short : "", ...(ALSO_CALLED[item.name] || [])]
    .filter(Boolean)
    .map(foldName);
  if (names.some((n) => n === said || (n.length > 4 && nearly(n, said)))) quizRight(null);
  else quizMiss(null, !pickAsk(), "");
}
// "Click and name": waiting for a place to be chosen.
function askToPick() {
  quiz.current = null;
  target = null;
  quiz.mark = null;
  outlineDirty = labelsDirty = true;
  if (quiz.done >= quiz.total) return finishQuiz();
  const states = quiz.opts.set === "us";
  $("quizPrompt").textContent = states ? "Click any state, then type its name" : "Click any country, then type its name";
  $("quizAnswer").hidden = true;
  $("quizSkip").disabled = true;
}
function pickPlace(cursor, point) {
  if (quiz.busy || quiz.paused) return;
  const c = countryAt(cursor);
  if (!c) return inkDrop(point, "#2c4b55");
  const states = quiz.opts.set === "us";
  const place = states ? (c === usOf() ? regionAt(c, point) : null) : c;
  const item = place && quiz.choosable.get(place.name);
  if (!item) {
    inkDrop(point, "#2c4b55");
    return setQuizNote(states ? "Pick one of the states." : "That one is not in this round.", "");
  }
  const named = quiz.named.get(item.name);
  if (named) return setQuizNote(named === "miss" ? "That was " + item.name + "." : "You named " + item.name + " already.", named === "miss" ? "bad" : "good");
  inkDrop(point);
  if (quiz.current !== item) quiz.tries = 0;
  target = item.kind === "state" ? item.region : item.country;
  quiz.current = item;
  setQuizMark(item, "ask", 0);
  setQuizNote("");
  $("quizPrompt").textContent = states ? "Which state is this?" : "Which country is this?";
  $("quizAnswer").hidden = false;
  $("quizSkip").disabled = false;
  const input = $("quizInput");
  input.value = "";
  input.focus({ preventScroll: true });
}
// Four answers to choose from: the right one and three others from the same
// part of the world, so the choice takes a real look at the flag.
function choicesFor(item) {
  const flags = quizPool("world", true);
  const near = flags.filter((o) => o.name !== item.name && quizContinent(o.country) === quizContinent(item.country));
  const others = shuffle(near.length >= 3 ? near : flags.filter((o) => o.name !== item.name)).slice(0, 3);
  return shuffle([item, ...others]);
}
function showFlag(img, item) {
  img.src = flagSrc(item);
  img.alt = quiz.opts.ask === "flagpick" ? "Flag of " + item.name : "A flag";
}
function showChoices(item) {
  const box = $("quizChoices");
  box.textContent = "";
  const flags = quiz.opts.ask === "flagpick";
  item.choices = choicesFor(item);
  item.choices.forEach((o, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.dataset.name = o.name;
    b.title = flags ? "Choice " + (i + 1) : "";
    if (flags) {
      const img = document.createElement("img");
      img.width = 96;
      img.height = 72;
      img.decoding = "async";
      img.src = flagSrc(o);
      img.alt = "Flag " + (i + 1);
      b.append(img);
    } else b.textContent = o.name;
    b.setAttribute("aria-keyshortcuts", String(i + 1));
    b.onclick = () => choose(o);
    box.append(b);
  });
  preloadNext();
}
function choose(o) {
  const item = quiz.current;
  if (!item || quiz.busy || quiz.paused || !choiceAsk()) return;
  if (o.name === item.name) quizRight(null);
  else quizMiss(null, true, o.name, o.name);
}
// After an answer, the right choice turns green and a wrong pick red.
function markChoices(item, picked) {
  if (!choiceAsk()) return;
  for (const b of $("quizChoices").children) {
    b.disabled = true;
    b.classList.toggle("right", b.dataset.name === item.name);
    b.classList.toggle("wrong", b.dataset.name === picked);
    if (quiz.opts.ask === "flagpick" && b.dataset.name !== item.name) b.title = "Flag of " + b.dataset.name;
  }
}
// The next question's flags load while this one is answered, so they appear
// at once and their decoding never lands on a frame of map movement.
function preloadNext() {
  const next = quiz.queue[0];
  if (!next || !flagAsk()) return;
  const idle = self.requestIdleCallback || ((f) => setTimeout(f, 200));
  idle(() => {
    const list = quiz.opts.ask === "flagpick" ? choicesFor(next) : [next];
    for (const o of list) {
      const img = new Image();
      img.src = flagSrc(o);
      img.decode?.().catch(() => {});
    }
  });
}
function finishQuiz(timeUp) {
  if (!quiz.on) return;
  clearTimeout(quiz.hold);
  clearInterval(quiz.clock);
  const spent = performance.now() - quiz.started;
  quiz.current = null;
  quiz.busy = true;
  quiz.mark = null;
  outlineDirty = true;
  updateQuizBar();
  const asked = quiz.done;
  const pct = asked ? Math.round((100 * quiz.right) / quiz.total) : 0;
  $("quizScore").textContent = quiz.right + " of " + quiz.total + " right" + (asked ? " · " + pct + "%" : "");
  const set = QUIZ_SETS.find(([v]) => v === quiz.opts.set)?.[1] || "";
  const parts = [
    flagAsk() && quiz.opts.set === "us" ? "World" : set,
    ASK_NAMES[quiz.opts.ask],
    quiz.opts.round === "learn" ? "Learn" : "Test",
    "time " + clockText(timeUp ? quiz.limit : spent),
  ];
  if (timeUp) parts.push("time ran out with " + (quiz.total - quiz.done) + " left");
  else if (quiz.done < quiz.total) parts.push((quiz.total - quiz.done) + (pickAsk() ? " not named" : " not asked"));
  $("quizSummary").textContent = parts.join(" · ");
  const list = $("quizMissed");
  list.textContent = "";
  for (const item of quiz.missed) {
    const li = document.createElement("li");
    const b = document.createElement("button");
    b.type = "button";
    if (flagAsk()) {
      const img = document.createElement("img");
      img.src = flagSrc(item);
      img.alt = "";
      img.width = 24;
      img.height = 18;
      b.append(img, " ");
    }
    b.append(item.name);
    b.onclick = () => {
      quizShow(item);
      setQuizMark(item, "reveal", 2600);
    };
    li.append(b);
    list.append(li);
  }
  $("quizMissedBox").hidden = !quiz.missed.length;
  $("quizRetry").hidden = !quiz.missed.length;
  $("quizBar").hidden = true;
  $("quizDone").hidden = false;
  $("quizDone").querySelector(".pill:not([hidden])")?.focus({ preventScroll: true }) ||
    $("quizAgain").focus({ preventScroll: true });
}
function stopQuiz() {
  clearTimeout(quiz.hold);
  clearInterval(quiz.clock);
  quiz.on = false;
  quiz.paused = 0;
  quiz.current = null;
  quiz.mark = null;
  quiz.named = null;
  $("quizSkip").disabled = false;
  target = null;
  outlineDirty = labelsDirty = true;
  document.body.classList.remove("practicing", "naming");
  $("practice").setAttribute("aria-pressed", "false");
  $("quizBar").hidden = $("quizSetup").hidden = $("quizDone").hidden = true;
}
function practice() {
  showSetup();
}
function explore() {
  enterMap();
  clearPin();
  stopQuiz();
  reset();
}

/* ---------- search ---------- */
// Every place on the map can be found: countries straight away, and
// provinces, towns, lakes and rivers once the gazetteer has loaded (it loads
// the first time the search box is used). The best match lights up on the
// map while you type.
let pinned = null,
  preview = null,
  gazetteer = [],
  gazetteerLoad = null;
const fold = (s) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\bsaint\b/g, "st")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
function samePlace(a, b) {
  return !!a && !!b && a.type === b.type && a.name === b.name && a.country === b.country;
}
function countryShape(c) {
  return transform.k / base >= 2.8 && c.hi ? c.hi.land : c.shape;
}
function loadCountryDetail(c) {
  if (!c || requested.has(c.key) || !printerReady) return;
  requested.add(c.key);
  detailInFlight++;
  toPrinter({ type: "country", key: c.key });
}
function loadWaterDetail() {
  if (requested.has("hydro") || !printerReady) return;
  requested.add("hydro");
  detailInFlight++;
  toPrinter({ type: "hydro", key: "hydro-detail" });
}
// The outline to light up for a found place, once its detail has arrived.
function markShape(m) {
  if (!m) return null;
  if (m.type === "region") {
    if (!m.country?.hi) {
      loadCountryDetail(m.country);
      return null;
    }
    m.region ||= m.country.hi.regions.find((r) => r.name === m.name) || false;
    return m.region ? m.region.shape : null;
  }
  if (m.type === "lake") return waterShape(m);
  return null;
}
function waterShape(m) {
  if (m.shape) return m.shape;
  const layer = m.type === "lake" ? "lakes" : "rivers";
  const found = (hydroDetail || hydro)?.[layer].filter((v) => v.name === m.name) || [];
  if (!hydroDetail) loadWaterDetail();
  if (!found.length) return null;
  const shape = new Path2D();
  for (const v of found) shape.addPath(v.shape);
  if (hydroDetail) m.shape = shape;
  return shape;
}
function drawMark(m, strong, now) {
  const k = transform.k;
  const [sx, sy] = transform.apply(m.point);
  const onScreen = sx > 0 && sy > 0 && sx < width && sy < height;
  border.save();
  let shape = null;
  if (m.type === "country" && !(m.country.ring && ringAlpha(m.country) > 0.5)) shape = countryShape(m.country);
  else if (m.type === "region" || m.type === "lake") shape = markShape(m);
  if (shape) {
    border.fillStyle = "#fff3c840";
    border.fill(shape);
    border.strokeStyle = "#e2b55c90";
    border.lineWidth = 7 / k;
    border.stroke(shape);
    border.strokeStyle = "#8c2a16";
    border.lineWidth = 2 / k;
    border.stroke(shape);
  } else if (m.type === "river" && waterShape(m)) {
    border.strokeStyle = "#e2b55cb0";
    border.lineWidth = 7 / k;
    border.stroke(waterShape(m));
    border.strokeStyle = "#8c2a16";
    border.lineWidth = 2.2 / k;
    border.stroke(waterShape(m));
  } else if (m.type !== "ocean" && onScreen) {
    // A town, or a place whose outline is still on its way: a red ring.
    border.setTransform(ratio, 0, 0, ratio, 0, 0);
    const fade = strong && !reducedMotion.matches ? Math.max(0, 1 - (now - selectedAt) / 4000) : 0;
    const pulse = 1 + 0.14 * fade * Math.sin(now / 240);
    border.strokeStyle = "#fff6d8";
    border.lineWidth = 5;
    border.beginPath();
    border.arc(sx, sy, 11 * pulse, 0, Math.PI * 2);
    border.stroke();
    border.strokeStyle = "#8c2a16";
    border.lineWidth = 2.2;
    border.stroke();
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      border.beginPath();
      border.moveTo(sx + dx * 14 * pulse, sy + dy * 14 * pulse);
      border.lineTo(sx + dx * 19 * pulse, sy + dy * 19 * pulse);
      border.stroke();
    }
  }
  if (!onScreen && !strong) {
    // Off the edge of the view: a small pointer shows which way it lies.
    border.setTransform(ratio, 0, 0, ratio, 0, 0);
    const cx = width / 2,
      cy = height / 2;
    const dx = sx - cx,
      dy = sy - cy;
    const s = Math.min((width / 2 - 34) / Math.abs(dx || 1e-6), (height / 2 - 34) / Math.abs(dy || 1e-6));
    const ex = cx + dx * s,
      ey = cy + dy * s;
    const a = Math.atan2(dy, dx);
    border.translate(ex, ey);
    border.rotate(a);
    border.fillStyle = "#8c2a16";
    border.strokeStyle = "#fff6d8";
    border.lineWidth = 3;
    border.beginPath();
    border.moveTo(12, 0);
    border.lineTo(-6, -8);
    border.lineTo(-2, 0);
    border.lineTo(-6, 8);
    border.closePath();
    border.stroke();
    border.fill();
  }
  border.restore();
}

function placeEntry(type, name, country, point, extra = {}) {
  return { type, name, folded: fold(name), alts: [], country, point, ...extra };
}
function baseGazetteer() {
  const list = countries.map((c) =>
    placeEntry("country", c.name, c, c.point, {
      weight: 150 + Math.log10(c.area + 1) * 15,
      sub: c.profile.region ? "Country · " + c.profile.region : "Country",
    }),
  );
  for (const [name, lon, lat, scale] of oceans) {
    const title = name.replace(/\w\S*/g, (w) => w[0] + w.slice(1).toLowerCase());
    list.push(
      placeEntry("ocean", title, null, projection([lon, lat]), {
        weight: 125,
        sub: "Ocean",
        zoom: 1.6 / scale,
      }),
    );
  }
  return list;
}
function loadGazetteer() {
  gazetteerLoad ||= d3
    .json("assets/places.json")
    .then(({ countries: alts, places }) => {
      const byIndex = new Map(countries.map((c) => [c.index, c]));
      const list = baseGazetteer();
      for (const entry of list)
        if (entry.type === "country") entry.alts = (alts[entry.country.index] || []).slice(1).map(fold);
      const label = (s) => s.replace(/^\w/, (ch) => ch.toUpperCase());
      for (const [name, type, ci, lon, lat, extra, kind] of places) {
        const country = byIndex.get(ci) || null;
        const point = projection([lon, lat]);
        if (type === "c") {
          list.push(
            placeEntry("city", name, country, point, {
              pop: extra,
              kind,
              weight: 10 + Math.log10(extra + 10) * 14 + (kind === 2 ? 40 : kind === 1 ? 10 : 0),
              sub: (kind === 2 ? "Capital" : "Town") + (country ? " · " + country.name : ""),
            }),
          );
        } else {
          if (type === "r" && country && fold(name) === fold(country.name)) continue;
          const [w, s, e, n] = extra;
          const size = (e - w) * (n - s);
          const what = type === "r" ? label(kind || "Province") : type === "l" ? "Lake" : "River";
          list.push(
            placeEntry(type === "r" ? "region" : type === "l" ? "lake" : "river", name, country, point, {
              box: extra,
              weight: (type === "r" ? 45 : 30) + Math.log10(size + 1) * 15,
              sub: what + (country ? " · " + country.name : ""),
            }),
          );
        }
      }
      gazetteer = list;
      $("query").dispatchEvent(new Event("refresh"));
    })
    .catch((error) => {
      console.warn("Gazetteer unavailable", error);
      gazetteerLoad = null;
    });
  return gazetteerLoad;
}
// One slip of the keyboard is forgiven in longer names.
function nearly(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (i >= a.length - 1 && i >= b.length - 1) return true;
  if (a.length === b.length)
    return a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}
function matchScore(name, q) {
  if (name === q) return 1000;
  if (name.startsWith(q)) return 820 - Math.min(120, (name.length - q.length) * 3);
  const at = name.indexOf(" " + q);
  if (at >= 0) return 620 - Math.min(80, at * 2);
  if (q.length >= 3 && name.includes(q)) return 330;
  if (q.length >= 4 && nearly(name.slice(0, q.length), q)) return 260;
  if (q.length >= 4 && nearly(name.slice(0, q.length + 1), q)) return 250;
  return 0;
}
function searchPlaces(q) {
  const list = gazetteer.length ? gazetteer : baseGazetteer();
  const found = [];
  for (const entry of list) {
    let best = matchScore(entry.folded, q);
    for (const alt of entry.alts) best = Math.max(best, matchScore(alt, q) - 15);
    if (best > 0) found.push([best + entry.weight, entry]);
  }
  found.sort((a, b) => b[0] - a[0]);
  const seen = new Set();
  const out = [];
  for (const [, entry] of found) {
    const key = entry.type + "|" + entry.folded + "|" + (entry.country?.key || "");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(entry);
    if (out.length >= 8) break;
  }
  return out;
}
function setPreview(entry) {
  const next = target ? null : entry || null;
  if (samePlace(next, preview)) return;
  preview = next;
  if (preview?.type === "region" || preview?.type === "city") loadCountryDetail(preview.country);
  if (preview?.type === "lake" || preview?.type === "river") loadWaterDetail();
  outlineDirty = true;
  requestDraw();
}
function clearPin() {
  if (!pinned) return;
  pinned = null;
  outlineDirty = true;
  requestDraw();
}
function goTo(entry) {
  if (quiz.on) stopQuiz();
  preview = null;
  pinned = null;
  if (entry.type === "country") {
    focus(entry.country);
    return;
  }
  dismissProfile();
  pinned = entry;
  selectedAt = performance.now();
  outlineDirty = true;
  if (entry.type === "region" || entry.type === "city") loadCountryDetail(entry.country);
  const [lon, lat] = projection.invert(entry.point);
  let k;
  if (entry.box) {
    const [w, s, e, n] = entry.box;
    const bw = Math.max(0.25, ((e - w) * MAP[0]) / 360),
      bh = Math.max(0.25, ((n - s) * MAP[1]) / 180);
    k = Math.min((width * 0.6) / bw, (height * 0.62) / bh);
    const center = [((w + e) / 2 + 540) % 360 - 180, (s + n) / 2];
    k = Math.min(base * 80, Math.max(base * 2.2, k));
    camera(...(entry.type === "region" ? center : [lon, lat]), k);
  } else if (entry.type === "city") {
    k = base * (entry.kind === 2 ? 7 : entry.pop > 1e6 ? 8 : 12);
    camera(lon, lat, k);
  } else camera(lon, lat, base * (entry.zoom || 2));
  showBanner(entry.name, entry.sub);
}
function setupSearch() {
  const form = $("search"),
    input = $("query"),
    list = $("results"),
    clear = $("clearQuery");
  let results = [],
    active = 0;
  const open = () => !list.hidden;
  function close() {
    list.hidden = true;
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
  }
  function emphasis(entry, q) {
    const name = entry.name;
    for (let j = q.length; j <= Math.min(name.length, q.length + 4); j++)
      if (fold(name.slice(0, j)) === q) return [name.slice(0, j), name.slice(j)];
    return ["", name];
  }
  function render(q) {
    if (!results.length) {
      list.replaceChildren(
        Object.assign(document.createElement("li"), {
          className: "empty",
          textContent: gazetteerLoad && !gazetteer.length ? "Searching the gazetteer…" : "No place by that name on this map",
        }),
      );
    } else
      list.replaceChildren(
        ...results.map((entry, i) => {
          const li = document.createElement("li");
          li.id = "place-" + i;
          li.setAttribute("role", "option");
          li.dataset.i = i;
          li.dataset.type = entry.type === "city" && entry.kind === 2 ? "capital" : entry.type;
          li.setAttribute("aria-selected", i === active ? "true" : "false");
          const [strong, rest] = emphasis(entry, q);
          const name = document.createElement("span");
          name.className = "name";
          if (strong) name.append(Object.assign(document.createElement("b"), { textContent: strong }));
          name.append(rest);
          const sub = document.createElement("small");
          sub.textContent = entry.sub;
          const glyph = document.createElement("i");
          glyph.setAttribute("aria-hidden", "true");
          li.append(glyph, name, sub);
          return li;
        }),
      );
    list.hidden = false;
    input.setAttribute("aria-expanded", "true");
    if (results.length) input.setAttribute("aria-activedescendant", "place-" + active);
    // Keep the list above a phone's keyboard.
    const top = list.getBoundingClientRect().top;
    const room = (visualViewport?.height || innerHeight) - top - 10;
    list.style.maxHeight = Math.max(120, room) + "px";
  }
  function update() {
    const q = fold(input.value);
    clear.hidden = !input.value;
    if (!q) {
      results = [];
      close();
      setPreview(null);
      return;
    }
    results = searchPlaces(q);
    active = 0;
    render(q);
    setPreview(results[0]);
  }
  function move(step) {
    if (!results.length) return;
    active = (active + step + results.length) % results.length;
    for (const li of list.children) li.setAttribute("aria-selected", li.dataset.i == active ? "true" : "false");
    input.setAttribute("aria-activedescendant", "place-" + active);
    list.children[active]?.scrollIntoView({ block: "nearest" });
    setPreview(results[active]);
  }
  function choose(entry) {
    if (!entry) {
      setMessage(input.value.trim() ? "No place by that name on this map." : "");
      return;
    }
    close();
    setMessage("");
    input.value = entry.name;
    clear.hidden = false;
    input.blur();
    goTo(entry);
  }
  input.addEventListener("focus", () => {
    loadGazetteer();
    if (input.value.trim()) update();
  });
  input.addEventListener("input", update);
  input.addEventListener("refresh", () => {
    if (document.activeElement === input && input.value.trim()) update();
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open()) update();
      else move(e.key === "ArrowDown" ? 1 : -1);
    } else if (e.key === "Escape") {
      if (open()) {
        e.stopPropagation();
        close();
        setPreview(null);
      } else if (input.value) {
        input.value = "";
        update();
      }
    }
  });
  input.addEventListener("blur", () =>
    setTimeout(() => {
      if (document.activeElement === input) return;
      close();
      setPreview(null);
    }, 150),
  );
  list.addEventListener("mousedown", (e) => e.preventDefault());
  list.addEventListener("click", (e) => {
    const li = e.target.closest("li[data-i]");
    if (li) choose(results[+li.dataset.i]);
  });
  list.addEventListener("pointermove", (e) => {
    const li = e.target.closest("li[data-i]");
    if (e.pointerType === "mouse" && li && +li.dataset.i !== active) move(+li.dataset.i - active);
  });
  clear.addEventListener("mousedown", (e) => e.preventDefault());
  clear.onclick = () => {
    input.value = "";
    clearPin();
    update();
    input.focus();
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    const q = fold(input.value);
    if (q && !results.length) results = searchPlaces(q);
    // Typed fast and pressed Enter before the full list of places arrived:
    // wait for it rather than saying the place isn't there.
    if (q && gazetteerLoad && !gazetteer.length) {
      Promise.resolve(gazetteerLoad).catch(() => {}).then(() => {
        if (fold(input.value) !== q) return;
        results = searchPlaces(q);
        active = 0;
        choose(results[0]);
      });
      return;
    }
    choose(results[active]);
  };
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
  setupLetterer();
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
    c.index = i;
    c.key = slug(c.name);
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
    // Map lettering stays short: "United States", not the full style.
    const original = c.name;
    c.name = c.profile.name;
    c.short = MAP_NAMES[c.name] ||
      (c.name.length > 14 && original.length < c.name.length ? original : c.name);
    // The main body of the country: where its name belongs.
    const geometry = topojson.feature(world, geometries[i]).geometry;
    const polygons = (
      geometry.type === "MultiPolygon" ? geometry.coordinates : [geometry.coordinates]
    ).map((coordinates) => ({ type: "Polygon", coordinates }));
    let polygon = polygons[0],
      most = -1;
    for (const p of polygons) {
      const a = path.area(p);
      if (a > most) [most, polygon] = [a, p];
    }
    c.main = path.bounds(polygon);
    c.mainArea = most;
    if (!hitContext.isPointInPath(c.shape, ...c.point)) {
      const [[left, top], [right, bottom]] = c.main;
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
    c.ring = ISLAND_STATES.has(features[i].properties.name);
    c.threshold = Math.min(6, Math.max(0.2, (row?.[3] || 4) * 0.53 - 0.6));
    // Specks of island wait until they are big enough to letter beside.
    const [[l, t], [r, b]] = c.bounds;
    const span = Math.max(r - l, b - t);
    if (span < 2.5) c.threshold = Math.max(c.threshold, 2.6 - span * 0.3);
  });
  startPrinter(
    Object.fromEntries(countries.map((c) => [c.key, { color: c.color, fill: c.fill }])),
  );
  countries.sort((a, b) => a.threshold - b.threshold);
  byArea = [...countries].sort((a, b) => b.mainArea - a.mainArea);
  islandStates = byArea.filter((c) => c.ring).reverse();
  states = topojson.feature(us, us.objects.states).features.map(makeItem);
  cities = data.cities.map(([name, coord, capital, pop]) => ({
    name,
    point: projection(coord),
    kind: capital ? 2 : 0,
    pop,
    rank: (capital ? 2e9 : 0) + pop,
    threshold: capital ? 2.8 : pop > 1000000 ? 4.5 : 7,
  }));
  const rewound = (f) => {
    if (!/Polygon/.test(f.geometry?.type) || d3.geoArea(f) <= 2 * Math.PI) return f;
    const flip = (rings) => rings.map((ring) => ring.slice().reverse());
    const g = f.geometry;
    const coordinates =
      g.type === "Polygon" ? flip(g.coordinates) : g.coordinates.map(flip);
    return { ...f, geometry: { ...g, coordinates } };
  };
  const toShapes = (topo, name) =>
    topojson.feature(topo, topo.objects[name]).features.map(rewound).map((f) => ({
      shape: new Path2D(path(f)),
      bounds: path.bounds(f),
      rank: f.properties.scalerank,
      name: f.properties.name,
      point: path.centroid(f),
      area: path.area(f),
    }));
  hydro = { rivers: toShapes(water, "rivers"), lakes: toShapes(water, "lakes") };
  bar.style.setProperty("--p", "1");
  setupHover();
  canvas.addEventListener("click", (e) => {
    const cursor = d3.pointer(e, canvas);
    const point = transform.invert(cursor);
    const item = countryAt(cursor);
    if (quiz.on) return quizClick(cursor, point);
    clearPin();
    if (!item) {
      inkDrop(point, "#2c4b55");
      dismissProfile();
      return;
    }
    inkDrop(point);
    focus(item, false);
  });
  setupSearch();
  buildSetup();
  setupQuality();
  $("practice").onclick = () =>
    quiz.on || !$("quizSetup").hidden || !$("quizDone").hidden ? explore() : practice();
  // The map opens where it was left; ◎ goes back to the whole world.
  $("explore").onclick = () => {
    enterMap();
    clearPin();
    stopQuiz();
  };
  $("home").onclick = goHome;
  $("homePractice").onclick = practice;
  $("reset").onclick = reset;
  $("closeProfile").onclick = () => {
    if (onFlags()) return closeFlagProfile();
    dismissProfile();
    canvas.focus();
  };
  $("expand").onclick = () =>
    expandProfile($("expand").getAttribute("aria-expanded") !== "true");
  document.addEventListener("keydown", (e) => {
    if (onFlags()) {
      if (e.key !== "Escape") return;
      if (!$("flagSetup").hidden) $("flagCancel").click();
      else if (!$("profile").hidden) closeFlagProfile();
      else if (document.activeElement === $("flagsQuery") && $("flagsQuery").value) {
        $("flagsQuery").value = "";
        filterFlags();
      }
      return;
    }
    // Number keys answer a four-way question.
    if (quiz.on && !$("quizChoices").hidden && /^[1-4]$/.test(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey) {
      if (document.activeElement?.matches?.("input[type=text], input[type=search]")) return;
      const b = $("quizChoices").children[+e.key - 1];
      if (b && !b.disabled) b.click();
      return;
    }
    if (e.key === "Escape" && !$("qualityPanel").hidden) {
      closeQuality();
      $("settings").focus();
      return;
    }
    if (e.key === "Escape" && !$("quizSetup").hidden) {
      $("quizCancel").click();
      return;
    }
    if (e.key === "Escape" && pinned && document.activeElement !== $("query")) clearPin();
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
  setupFlags();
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
  // Only once the sheet has a size can the last view be laid back on it.
  restorePlace();
  requestAnimationFrame(frame);
  loadRelief()
    .then((image) => {
      relief = image;
      if (toPrinter) sendRelief(image);
    })
    .catch(() => {});
  if (debug) $("debug").hidden = false;
  warmOwners();
  if (bench) {
    // Time the pieces of work that can stall a frame, by their slowest run.
    prof.slow = {};
    for (const name of ["countryArrived", "drawOutline", "updatePlace", "letterLabels", "drawTiles", "requestDetail", "letterArrived", "fromPrinter", "drawLabels", "tileArrived"]) {
      const fn = self[name];
      if (typeof fn !== "function") continue;
      self[name] = function (...args) {
        const t0 = performance.now();
        try {
          return fn.apply(this, args);
        } finally {
          const ms = performance.now() - t0;
          if (ms > (prof.slow[name] || 0)) prof.slow[name] = ms;
        }
      };
    }
    const script = document.createElement("script");
    script.src = "bench.js";
    document.body.append(script);
  }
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
  setPage("map");
  if (!mapView()) worldView(false);
  descend();
  canvas.focus({ preventScroll: true });
}
function setPage(page) {
  if (place.page === page) return;
  place.page = page;
  savePlace();
}
// The map's view, and the country open on it, kept for the next visit.
function saveMap() {
  if (!mapActive || !width || quiz.on) return;
  const [lon, lat] = projection.invert(transform.invert([width / 2, height / 2]));
  place.map = {
    lon: +lon.toFixed(3),
    lat: +lat.toFixed(3),
    level: +(transform.k / base).toFixed(3),
    open: selected?.profile && !$("profile").hidden ? selected.name : null,
  };
  savePlace();
}
// Back to the remembered view, if there is one.
function mapView() {
  const m = place.map;
  if (!m || !(m.level > 0) || !isFinite(m.lon) || !isFinite(m.lat)) return false;
  camera(m.lon, m.lat, base * Math.min(60, Math.max(0.5, m.level)), false);
  const c = m.open && countries.find((d) => d.name === m.open);
  if (c) focus(c, false);
  return true;
}
// A reload opens the page that was open, without the walk in from the cover.
function restorePlace() {
  if (bench) return;
  if (location.hash === "#flags" || place.page === "flags") return openFlags();
  if (place.page !== "map") return;
  const landing = $("landing");
  landing.hidden = landing.inert = true;
  $("mapPage").inert = false;
  document.body.classList.remove("on-home");
  mapActive = true;
  if (!mapView()) worldView(false);
  canvas.focus({ preventScroll: true });
}
addEventListener("pagehide", () => {
  saveMap();
  if (onFlags()) saveFlags();
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "hidden") return;
  saveMap();
  if (onFlags()) saveFlags();
});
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
  saveMap();
  setPage("home");
  if (flagReturn) {
    flagReturn = null;
    updateFlagsPill();
  }
  stopQuiz();
  closeQuality();
  pinned = preview = null;
  hovered = null;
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
  $("profileFlag").hidden = onFlags() || !d.flag;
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

/* ---------- flags page ---------- */
// A page of every flag, with no map behind it. A flag opens the same country
// card as the map, and any flag can be shown on the map. Its own practice
// names a country and asks for its flag among all the flags of a part of the
// world, keeping score the same way as practice on the map.
const FLAG_KEY = "atlas-flag-practice";
const FLAG_PARTS = ["Africa", "Asia", "Europe", "North America", "South America", "Oceania"];
const fq = {
  on: false,
  opts: { set: "world", round: "learn", count: "20", timer: "up" },
  queue: [],
  current: null,
  total: 0,
  right: 0,
  done: 0,
  missed: [],
  tries: 0,
  started: 0,
  paused: 0,
  limit: 0,
  clock: 0,
  hold: 0,
  busy: false,
};
try {
  Object.assign(fq.opts, JSON.parse(localStorage.getItem(FLAG_KEY) || "{}"));
} catch {}
let flagCards = null,
  flagHeads = [],
  flagFrom = null,
  // The country whose "On the map" button was pressed, to come back to.
  flagReturn = null,
  flagSaveTimer = 0;
const FLAG_ORDERS = ["az", "continent", "region", "letter"];
const fs = Object.assign({ order: "az", part: "all", query: "" }, place.flags);
if (!FLAG_ORDERS.includes(fs.order)) fs.order = "az";
if (fs.part !== "all" && !FLAG_PARTS.includes(fs.part)) fs.part = "all";
if (typeof fs.query !== "string") fs.query = "";
place.flags = fs;
const onFlags = () => !$("flagsPage").hidden;
const flagOf = (c) => "assets/flags/" + c.profile.flag + ".svg";
// The flags shown, in order: countries first by name, and places that are not
// countries in their own right among them, marked as territories.
function buildFlagGrid() {
  if (flagCards) return;
  flagCards = new Map();
  const list = countries
    .filter((c) => c.profile?.flag && c.name !== "Antarctica")
    .sort((a, b) => a.name.localeCompare(b.name));
  for (const c of list) {
    const li = document.createElement("li");
    li.className = "flag-card";
    const pick = document.createElement("button");
    pick.type = "button";
    pick.className = "flag-pick";
    const img = document.createElement("img");
    img.src = flagOf(c);
    img.alt = "";
    img.width = 160;
    img.height = 120;
    img.loading = "lazy";
    img.decoding = "async";
    const name = document.createElement("span");
    name.className = "flag-name";
    name.textContent = c.name;
    pick.append(img, name);
    if (NOT_COUNTRIES.has(c.name)) {
      const t = document.createElement("small");
      t.textContent = "Territory";
      pick.append(t);
      li.dataset.territory = "";
    }
    pick.setAttribute("aria-label", c.name + ", country details");
    pick.onclick = () => flagPicked(c, li);
    const go = document.createElement("button");
    go.type = "button";
    go.className = "flag-go";
    go.textContent = "On the map →";
    go.setAttribute("aria-label", "Show " + c.name + " on the map");
    go.onclick = () => showOnMap(c);
    li.append(pick, go);
    li.dataset.part = quizContinent(c);
    li.dataset.name = fold(c.name + " " + (ALSO_CALLED[c.name] || []).join(" "));
    li.dataset.country = c.name;
    flagCards.set(c, li);
  }
  arrangeFlags();
  $("flagsCount").textContent = list.filter((c) => !NOT_COUNTRIES.has(c.name)).length + " countries";
}
// The ways the flags can be laid out. Each gives a flag its group, and a rank
// that puts the groups in order; within a group the flags stay A to Z.
const partRank = (c) => {
  const i = FLAG_PARTS.indexOf(quizContinent(c));
  return i < 0 ? FLAG_PARTS.length : i;
};
const regionOf = (c) => SEA_PLACES[c.name]?.[1] || c.profile.region;
const FLAG_GROUPS = {
  continent: (c) => [partRank(c), quizContinent(c) || "Elsewhere"],
  region: (c) => [partRank(c), regionOf(c), quizContinent(c)],
  letter: (c) => [0, fold(c.name).charAt(0).toUpperCase()],
};
function arrangeFlags() {
  const grid = $("flagGrid");
  for (const h of flagHeads) h.remove();
  flagHeads = [];
  const group = FLAG_GROUPS[fs.order];
  if (!group) {
    grid.append(...flagCards.values());
    return;
  }
  // The sort is stable, so each group keeps the cards' A to Z order.
  const rows = [...flagCards.keys()]
    .map((c) => [group(c), c])
    .sort((a, b) => a[0][0] - b[0][0] || a[0][1].localeCompare(b[0][1]));
  let head = null,
    lastAbove = null;
  for (const [[, label, above], c] of rows) {
    if (head?.dataset.group !== label) {
      head = document.createElement("li");
      head.className = "flag-head";
      head.dataset.group = label;
      const h = document.createElement("h2");
      if (above && above !== lastAbove) {
        const k = document.createElement("small");
        k.textContent = above;
        h.append(k);
        lastAbove = above;
      }
      h.append(label, document.createElement("span"));
      head.append(h);
      head.cards = [];
      grid.append(head);
      flagHeads.push(head);
    }
    head.cards.push(flagCards.get(c));
    grid.append(flagCards.get(c));
  }
}
// The search box and the part of the world narrow the grid.
function filterFlags() {
  if (fq.on) return;
  const q = fold($("flagsQuery").value);
  fs.query = $("flagsQuery").value;
  let shown = 0;
  for (const li of flagCards.values()) {
    const show = (fs.part === "all" || li.dataset.part === fs.part) && (!q || li.dataset.name.includes(q));
    li.hidden = !show;
    if (show) shown++;
  }
  for (const head of flagHeads) {
    const n = head.cards.filter((li) => !li.hidden).length;
    head.hidden = !n;
    head.querySelector("h2 > span").textContent = n;
  }
  $("flagsEmpty").hidden = shown > 0;
  queueFlagSave();
}
// The flag nearest the top of the page, and how far down it sits, so the
// page can be put back exactly as it was.
function topFlag() {
  const top = document.querySelector(".flagbar").getBoundingClientRect().bottom;
  for (const li of flagCards.values()) {
    if (li.hidden) continue;
    const r = li.getBoundingClientRect();
    if (r.bottom > top + 4) return [li, r.top];
  }
  return [null, 0];
}
function saveFlags() {
  clearTimeout(flagSaveTimer);
  if (!flagCards || fq.on || $("flagsPage").hidden) return;
  const [li, y] = topFlag();
  fs.top = li?.dataset.country || null;
  fs.y = Math.round(y);
  fs.scroll = Math.round($("flagsPage").scrollTop);
  savePlace();
}
function queueFlagSave() {
  clearTimeout(flagSaveTimer);
  flagSaveTimer = setTimeout(saveFlags, 300);
}
// Put the page back where it was: the same flag at the same height.
function restoreFlagScroll() {
  const page = $("flagsPage");
  page.scrollTop = fs.scroll || 0;
  const card = [...flagCards].find(([c, li]) => c.name === fs.top && !li.hidden)?.[1];
  if (!card) return;
  // Cards off screen are only estimated until drawn, so line up twice.
  const align = () => (page.scrollTop += card.getBoundingClientRect().top - fs.y);
  align();
  requestAnimationFrame(align);
}
function cardOf(c) {
  return flagCards.get(c);
}
// A flag picked out for a moment, as when coming back to it from the map.
function markFlag(li) {
  li.classList.remove("found");
  void li.offsetWidth;
  li.classList.add("found");
  li.querySelector(".flag-pick").focus({ preventScroll: true });
}
// On the map, the way to the flags says so when the map was opened from them.
function updateFlagsPill() {
  const b = $("mapFlags");
  b.textContent = flagReturn ? "← Back to flags" : "⚑ Flags";
  b.setAttribute("aria-label", flagReturn ? "Back to the flags, where you were" : "Flags");
}
function setFlagPart(value) {
  fs.part = value;
  for (const o of $("flagsParts").children) o.setAttribute("aria-pressed", String(o.dataset.part === value));
}
// Opens the flags as they were left. Given a country, the page goes to its
// flag instead, unless that is the flag the map was opened from.
function openFlags(c) {
  if (!countries) return;
  saveMap();
  buildFlagGrid();
  stopQuiz();
  closeQuality();
  clearPin();
  pinned = preview = hovered = null;
  dismissProfile();
  const landing = $("landing");
  landing.hidden = landing.inert = true;
  $("mapPage").inert = true;
  mapActive = false;
  document.body.classList.remove("on-home");
  document.body.classList.add("on-flags");
  const page = $("flagsPage");
  page.hidden = false;
  page.append($("profile"));
  $("profileMap").hidden = false;
  $("profileFlag").hidden = true;
  setPage("flags");
  $("flagsQuery").value = fs.query;
  $("flagsOrder").value = fs.order;
  setFlagPart(fs.part);
  filterFlags();
  const back = flagReturn;
  flagReturn = null;
  updateFlagsPill();
  const goTo = c && c !== back ? cardOf(c) : null;
  if (goTo) {
    // Bring its flag into view, clearing a filter that hides it.
    if (goTo.hidden) {
      $("flagsQuery").value = "";
      setFlagPart("all");
      filterFlags();
    }
    goTo.scrollIntoView({ block: "center" });
    markFlag(goTo);
    return;
  }
  restoreFlagScroll();
  if (cardOf(back) && !cardOf(back).hidden) markFlag(cardOf(back));
  else if (matchMedia("(pointer: fine)").matches) $("flagsQuery").focus({ preventScroll: true });
}
function leaveFlags() {
  saveFlags();
  stopFlagQuiz();
  const profile = $("profile");
  profile.hidden = true;
  profile.inert = false;
  expandProfile(false, false);
  selected = null;
  $("profileMap").hidden = true;
  $("profileFlag").hidden = false;
  $("mapPage").append(profile);
  $("flagsPage").hidden = true;
  document.body.classList.remove("on-flags");
}
// From the flags back onto the map, flying to a country if one is given.
function showOnMap(c) {
  leaveFlags();
  flagReturn = c || true;
  updateFlagsPill();
  setPage("map");
  $("mapPage").inert = false;
  mapActive = true;
  needsDraw = labelsDirty = outlineDirty = true;
  if (c) {
    worldView(false);
    focus(c, true);
  } else if (!mapView()) reset();
  canvas.focus({ preventScroll: true });
}
function flagPicked(c, li) {
  if (fq.on) return flagAnswer(c, li);
  flagFrom = li;
  selected = c;
  showProfile(c);
}
function closeFlagProfile() {
  dismissProfile();
  flagFrom?.querySelector(".flag-pick")?.focus({ preventScroll: true });
}

// Flag practice on this page.
function flagPool(set) {
  return quizPool(set, true);
}
function showFlagSetup() {
  dismissProfile();
  $("flagDone").hidden = true;
  if (fq.on && !fq.paused) {
    fq.paused = performance.now();
    $("flagBar").hidden = true;
  }
  const form = $("flagSetup");
  for (const key of ["set", "round", "count", "timer"]) {
    const box = form.querySelector(`input[name="f${key}"][value="${CSS.escape(fq.opts[key])}"]`);
    if (box) box.checked = true;
  }
  updateFlagCount();
  form.hidden = false;
  $("flagsPractice").setAttribute("aria-pressed", "true");
  form.querySelector("input:checked")?.focus({ preventScroll: true });
}
function updateFlagCount() {
  const set = $("flagSetup").querySelector('input[name="fset"]:checked')?.value || "world";
  $("flagAll").textContent = "All " + flagPool(set).length;
}
function readFlagSetup() {
  const form = $("flagSetup");
  for (const key of ["set", "round", "count", "timer"]) {
    const v = form.querySelector(`input[name="f${key}"]:checked`)?.value;
    if (v) fq.opts[key] = v;
  }
  try {
    localStorage.setItem(FLAG_KEY, JSON.stringify(fq.opts));
  } catch {}
}
function startFlagQuiz(only) {
  dismissProfile();
  $("flagSetup").hidden = $("flagDone").hidden = true;
  clearTimeout(fq.hold);
  clearInterval(fq.clock);
  const all = flagPool(fq.opts.set);
  let pool = all.slice();
  if (only?.length) pool = pool.filter((item) => only.some((m) => m.name === item.name));
  shuffle(pool);
  const count = fq.opts.count === "all" || only?.length ? pool.length : Math.min(pool.length, +fq.opts.count);
  fq.queue = pool.slice(0, count);
  for (const item of fq.queue) item.missed = false;
  fq.total = fq.queue.length;
  fq.right = fq.done = 0;
  fq.missed = [];
  fq.on = true;
  fq.paused = 0;
  fq.busy = false;
  fq.started = performance.now();
  fq.limit = /^\d+$/.test(fq.opts.timer) ? +fq.opts.timer * 1000 : 0;
  // Every flag of the set is on the board, shuffled and without names, so
  // the place of a flag gives nothing away.
  $("flagsQuery").value = "";
  const grid = $("flagGrid");
  for (const h of flagHeads) h.hidden = true;
  for (const li of flagCards.values()) {
    li.hidden = true;
    li.classList.remove("right", "wrong", "done", "reveal");
  }
  for (const item of shuffle(all)) {
    const li = flagCards.get(item.country);
    li.hidden = false;
    // The usual label names the country, which would give the answer away.
    li.firstChild.setAttribute("aria-label", "Flag");
    grid.append(li);
  }
  $("flagsEmpty").hidden = true;
  document.body.classList.add("flag-quiz");
  $("flagsPractice").setAttribute("aria-pressed", "true");
  $("flagBar").hidden = false;
  $("flagClock").hidden = fq.opts.timer === "off";
  fq.clock = setInterval(tickFlagQuiz, 250);
  tickFlagQuiz();
  $("flagsPage").scrollTop = 0;
  nextFlag();
}
function tickFlagQuiz() {
  if (!fq.on || fq.paused) return;
  const spent = performance.now() - fq.started;
  if (fq.opts.timer === "up") $("flagClock").textContent = clockText(spent);
  else if (fq.limit) {
    $("flagClock").textContent = clockText(fq.limit - spent);
    $("flagClock").classList.toggle("late", fq.limit - spent < 15000);
    if (spent >= fq.limit) finishFlagQuiz(true);
  }
}
function updateFlagBar() {
  $("flagRight").textContent = fq.right + "/" + fq.total;
  $("flagWrong").textContent = fq.missed.length;
  $("flagLeft").textContent = fq.total - fq.done;
  $("flagFill").style.width = ((100 * fq.done) / Math.max(1, fq.total)).toFixed(1) + "%";
}
function setFlagNote(text, tone = "") {
  $("flagNote").textContent = text;
  $("flagNote").className = tone;
}
function nextFlag() {
  fq.busy = false;
  fq.askedAt = performance.now();
  fq.tries = 0;
  setFlagNote("");
  updateFlagBar();
  if (!fq.queue.length) return finishFlagQuiz();
  const item = (fq.current = fq.queue.shift());
  const b = document.createElement("b");
  b.textContent = item.name;
  $("flagPrompt").replaceChildren("Find the flag of ", b);
}
// A wrong flag shows its name for a moment, so a miss still teaches.
function flash(li, tone, ms) {
  li.classList.add(tone);
  setTimeout(() => li.classList.remove(tone), ms);
}
function flagAnswer(c, li) {
  const item = fq.current;
  if (!item || fq.busy || fq.paused || li.classList.contains("done")) return;
  // A late click on the flag just marked shouldn't count against the next one.
  if (li === fq.lastLi && performance.now() - fq.askedAt < 700) return;
  if (c === item.country) {
    fq.busy = true;
    fq.done++;
    if (!item.missed) fq.right++;
    li.classList.add("right", "done");
    setFlagNote(item.missed ? "Got it this time: " + item.name + "." : "Right! " + item.name + ".", "good");
    updateFlagBar();
    fq.hold = setTimeout(() => {
      li.classList.remove("right");
      nextFlag();
    }, reducedMotion.matches ? 500 : 800);
    return;
  }
  flash(li, "wrong", 1600);
  flagMiss(false, c.name);
}
// A wrong flag, or "Show me". In a Learn round a country gets three tries
// before its flag is shown, and then comes back a few questions later.
function flagMiss(giveUp, what) {
  const item = fq.current;
  if (!item || fq.busy) return;
  if (!item.missed) {
    item.missed = true;
    fq.missed.push(item);
  }
  fq.tries++;
  const learn = fq.opts.round === "learn";
  if (learn && !giveUp && fq.tries < 3) {
    setFlagNote("That is the flag of " + what + ". Try again.", "bad");
    updateFlagBar();
    return;
  }
  fq.busy = true;
  if (learn) fq.queue.splice(Math.min(fq.queue.length, 3 + Math.floor(Math.random() * 3)), 0, item);
  else fq.done++;
  updateFlagBar();
  setFlagNote((what ? "That is the flag of " + what + ". " : "") + "The flag of " + item.name + " is marked.", "bad");
  const li = (fq.lastLi = flagCards.get(item.country));
  li.classList.add("reveal");
  if (!learn) li.classList.add("done");
  li.scrollIntoView({ block: "nearest", behavior: reducedMotion.matches ? "auto" : "smooth" });
  fq.hold = setTimeout(() => {
    li.classList.remove("reveal");
    nextFlag();
  }, reducedMotion.matches ? 1400 : 2200);
}
function finishFlagQuiz(timeUp) {
  if (!fq.on) return;
  clearTimeout(fq.hold);
  clearInterval(fq.clock);
  for (const li of flagCards.values()) li.classList.remove("right", "reveal");
  const spent = performance.now() - fq.started;
  fq.current = null;
  fq.busy = true;
  updateFlagBar();
  const pct = fq.done ? Math.round((100 * fq.right) / fq.total) : 0;
  $("flagScore").textContent = fq.right + " of " + fq.total + " right" + (fq.done ? " · " + pct + "%" : "");
  const set = QUIZ_SETS.find(([v]) => v === fq.opts.set)?.[1] || "";
  const parts = [set + " flags", fq.opts.round === "learn" ? "Learn" : "Test", "time " + clockText(timeUp ? fq.limit : spent)];
  if (timeUp) parts.push("time ran out with " + (fq.total - fq.done) + " left");
  else if (fq.done < fq.total) parts.push(fq.total - fq.done + " not asked");
  $("flagSummary").textContent = parts.join(" · ");
  const list = $("flagMissed");
  list.textContent = "";
  for (const item of fq.missed) {
    const li = document.createElement("li");
    const b = document.createElement("button");
    b.type = "button";
    const img = document.createElement("img");
    img.src = flagOf(item.country);
    img.alt = "";
    img.width = 24;
    img.height = 18;
    b.append(img, " ", item.name);
    b.onclick = () => {
      selected = item.country;
      showProfile(item.country);
    };
    li.append(b);
    list.append(li);
  }
  $("flagMissedBox").hidden = !fq.missed.length;
  $("flagRetry").hidden = !fq.missed.length;
  $("flagBar").hidden = true;
  $("flagDone").hidden = false;
  ($("flagRetry").hidden ? $("flagAgain") : $("flagRetry")).focus({ preventScroll: true });
}
// Ends a round and puts the grid back in order, names showing.
function stopFlagQuiz() {
  clearTimeout(fq.hold);
  clearInterval(fq.clock);
  fq.on = false;
  fq.paused = 0;
  fq.current = null;
  document.body.classList.remove("flag-quiz");
  $("flagsPractice").setAttribute("aria-pressed", "false");
  $("flagBar").hidden = $("flagSetup").hidden = $("flagDone").hidden = true;
  if (!flagCards) return;
  for (const [c, li] of flagCards) {
    li.classList.remove("right", "wrong", "done", "reveal");
    li.firstChild.setAttribute("aria-label", c.name + ", country details");
  }
  arrangeFlags();
  filterFlags();
}
function setupFlags() {
  const parts = $("flagsParts");
  for (const [value, label] of [["all", "All"], ...FLAG_PARTS.map((p) => [p, p])]) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.dataset.part = value;
    b.setAttribute("aria-pressed", String(value === fs.part));
    b.onclick = () => {
      setFlagPart(value);
      filterFlags();
      $("flagsPage").scrollTop = 0;
    };
    parts.append(b);
  }
  const sets = $("flagSets");
  for (const [value, label] of QUIZ_SETS.filter(([v]) => v !== "us")) {
    const row = document.createElement("label");
    const input = document.createElement("input");
    input.type = "radio";
    input.name = "fset";
    input.value = value;
    const span = document.createElement("span");
    span.textContent = label;
    row.append(input, span);
    sets.append(row);
  }
  $("flagsQuery").oninput = filterFlags;
  $("flagsHome").onclick = () => {
    leaveFlags();
    goHome();
  };
  $("flagsMap").onclick = () => showOnMap(null);
  $("flagsOrder").onchange = () => {
    fs.order = $("flagsOrder").value;
    arrangeFlags();
    filterFlags();
    $("flagsPage").scrollTop = 0;
  };
  $("flagsPage").addEventListener("scroll", queueFlagSave, { passive: true });
  $("homeFlags").onclick = () => openFlags();
  $("mapFlags").onclick = () => openFlags();
  $("profileMap").onclick = () => selected && showOnMap(selected);
  $("profileFlag").onclick = () => selected?.profile?.flag && openFlags(selected);
  $("flagsPractice").onclick = () =>
    fq.on || !$("flagSetup").hidden || !$("flagDone").hidden ? stopFlagQuiz() : showFlagSetup();
  $("flagSetup").addEventListener("change", updateFlagCount);
  $("flagSetup").onsubmit = (e) => {
    e.preventDefault();
    readFlagSetup();
    startFlagQuiz();
  };
  $("flagCancel").onclick = () => {
    $("flagSetup").hidden = true;
    if (!fq.on) return stopFlagQuiz();
    fq.started += performance.now() - fq.paused;
    fq.paused = 0;
    $("flagBar").hidden = false;
  };
  $("flagSkip").onclick = () => flagMiss(true, "");
  $("flagRestart").onclick = () => startFlagQuiz();
  $("flagOptions").onclick = showFlagSetup;
  $("flagEnd").onclick = () => finishFlagQuiz();
  $("flagAgain").onclick = () => startFlagQuiz();
  $("flagChange").onclick = showFlagSetup;
  $("flagLeave").onclick = stopFlagQuiz;
  $("flagRetry").onclick = () => startFlagQuiz(fq.missed.slice());
  // The practice bar sits just under the header, however tall it wraps.
  const bar = document.querySelector(".flagbar");
  new ResizeObserver(() => $("flagsPage").style.setProperty("--flagbar", bar.offsetHeight + "px")).observe(bar);
  $("homeFlags").disabled = false;
}
