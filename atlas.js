const $ = (id) => document.getElementById(id);
const canvas = $("map");
const ctx = canvas.getContext("2d");
const hitContext = document.createElement("canvas").getContext("2d");
const projection = d3
  .geoEquirectangular()
  .scale(960 / (2 * Math.PI))
  .translate([480, 240]);
const path = d3.geoPath(projection);
const palette = [
  "#dfa66d",
  "#94b57b",
  "#d8bf6e",
  "#c78f88",
  "#bf9cb4",
  "#c59260",
  "#b0c57e",
  "#ddb292",
];
const regions = [
  ["Africa", 19, 1, 70],
  ["Asia", 89, 39, 104],
  ["Europe", 15, 53, 49],
  ["North America", -98, 43, 87],
  ["South America", -59, -17, 76],
  ["Oceania", 145, -22, 66],
];
const oceans = [
  ["NORTH PACIFIC", -142, 22],
  ["SOUTH PACIFIC", -117, -30],
  ["NORTH ATLANTIC", -36, 32],
  ["SOUTH ATLANTIC", -29, -27],
  ["INDIAN OCEAN", 77, -25],
  ["ARCTIC OCEAN", 78, 81],
];
const politicalCache = new Map();
let width, height, base, countries, states, cities, selected, target;
const stock = paperStock();
const waves = seaEngraving();
const terrain = document.createElement("canvas");
const ink = terrain.getContext("2d");
let cachedView;
const paper = ink.createPattern(stock, "repeat");
const waterLines = ink.createPattern(waves, "repeat");
function printTexture(pattern, k, pad) {
  ink.save();
  const scale = Math.pow(k, 0.16) / k;
  ink.scale(scale, scale);
  ink.fillStyle = pattern;
  const [left, top] = transform.invert([-pad, -pad]);
  ink.fillRect(
    left / scale,
    top / scale,
    (width + 2 * pad) / (k * scale),
    (height + 2 * pad) / (k * scale),
  );
  ink.restore();
}
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
let relief;
let transform = d3.zoomIdentity;
let pending = false;
const zoom = d3
  .zoom()
  .scaleExtent([0.3, 180])
  .on("zoom", (e) => {
    transform = e.transform;
    hovered = null;
    if (!pending) {
      pending = true;
      requestAnimationFrame(draw);
    }
  });
zoom.on("end", () => {
  if (cachedView && Math.abs(cachedView.k / transform.k - 1) > 0.025) {
    cachedView = null;
    if (!pending) requestAnimationFrame(draw);
    pending = true;
  }
});
const surface = d3.select(canvas).call(zoom);
function camera(lon, lat, k, animated = true) {
  const [x, y] = projection([lon, lat]);
  const t = d3.zoomIdentity
    .translate(width / 2, height / 2)
    .scale(k)
    .translate(-x, -y);
  const node = surface.interrupt();
  (animated && !reducedMotion.matches
    ? node.transition().duration(620)
    : node
  ).call(zoom.transform, t);
}
function reset() {
  dismissProfile();
  $("view").textContent = "World view";
  if (!target) $("message").textContent = "";
  camera(0, 13, base);
}
function resize() {
  const center = width
    ? projection.invert(transform.invert([width / 2, height / 2]))
    : [0, 13];
  const level = base ? transform.k / base : 1;
  if (width === canvas.clientWidth && height === canvas.clientHeight) return;
  cachedView = null;
  width = canvas.clientWidth;
  height = canvas.clientHeight;
  const ratio = Math.min(devicePixelRatio || 1, 2);
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  outline.width = canvas.width;
  outline.height = canvas.height;
  base = Math.min(width / 960, height / 380);
  zoom.scaleExtent([base, Math.max(150, base * 80)]);
  camera(...center, base * level, false);
}
function visible(item, pad = 0) {
  const { x, y, k } = transform;
  const [[left, top], [right, bottom]] = item.bounds;
  return (
    right * k + x >= -pad &&
    left * k + x <= width + pad &&
    bottom * k + y >= -pad &&
    top * k + y <= height + pad
  );
}

// Keep an overscan margin so ordinary pans reuse the printed geography.
// Labels, outlines and state lines stay at screen resolution during gestures.
function drawTerrain(ratio) {
  const k = transform.k;
  const pad = 96;
  const scale = cachedView ? k / cachedView.k : 1;
  const x = cachedView ? transform.x - (cachedView.x + pad) * scale : 0;
  const y = cachedView ? transform.y - (cachedView.y + pad) * scale : 0;
  if (
    cachedView &&
    scale < 1.5 &&
    x <= 0 &&
    y <= 0 &&
    x + (width + 2 * pad) * scale >= width &&
    y + (height + 2 * pad) * scale >= height
  ) {
    ctx.drawImage(
      terrain,
      x,
      y,
      (width + 2 * pad) * scale,
      (height + 2 * pad) * scale,
    );
    return;
  }
  cachedView = transform;
  const w = Math.ceil((width + 2 * pad) * ratio),
    h = Math.ceil((height + 2 * pad) * ratio);
  if (terrain.width !== w || terrain.height !== h) {
    terrain.width = w;
    terrain.height = h;
  }
  ink.setTransform(ratio, 0, 0, ratio, 0, 0);
  ink.save();
  ink.translate(transform.x + pad, transform.y + pad);
  ink.scale(k, k);
  ink.fillStyle = "#8fb8d0";
  ink.fillRect(-1e5, -1e5, 2e5, 2e5);
  printTexture(waterLines, k, pad);
  ink.strokeStyle = "#537d9485";
  ink.lineWidth = 0.65 / k;
  ink.stroke(grid);
  const shown = countries.filter((item) => visible(item, pad));
  ink.lineJoin = "round";
  ink.strokeStyle = "#e6ede1";
  ink.lineWidth = 3 / k;
  for (const item of shown) ink.stroke(item.shape);
  for (const item of shown) {
    ink.fillStyle = item.color;
    ink.fill(item.shape);
    ink.strokeStyle = "#566958";
    ink.lineWidth = 1.0 / k;
    ink.stroke(item.shape);
  }
  if (relief) ink.drawImage(relief, 0, 0, 960, 480);
  printTexture(paper, k, pad);
  ink.restore();
  ctx.drawImage(terrain, -pad, -pad, width + 2 * pad, height + 2 * pad);
}

function draw() {
  pending = false;
  if (!countries || !width) return;
  const k = transform.k,
    detail = k / base;
  const ratio = canvas.width / width;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, width, height);
  drawTerrain(ratio);
  const shown = countries.filter((item) => visible(item));
  ctx.save();
  ctx.translate(transform.x, transform.y);
  ctx.scale(k, k);
  const stateAlpha = Math.max(0, Math.min(1, (k - 2) / 1.2));
  if (stateAlpha) {
    ctx.globalAlpha = stateAlpha;
    ctx.strokeStyle = "#828a72";
    ctx.lineWidth = 0.8 / k;
    ctx.setLineDash([3 / k, 2 / k]);
    for (const item of states.filter((item) => visible(item)))
      ctx.stroke(item.shape);
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
  }
  ctx.restore();
  const occupied = [];
  function label(name, point, font, color, halo, alpha = 1) {
    if (alpha <= 0) return;
    const [x, y] = transform.apply(point);
    if (x < 0 || y < 6 || x > width || y > height - 5) return;
    ctx.font = font;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const half = ctx.measureText(name).width / 2 + 3;
    if (
      occupied.some(
        (b) => Math.abs(b.y - y) < 14 && Math.abs(b.x - x) < half + b.half,
      )
    )
      return;
    occupied.push({ x, y, half });
    ctx.globalAlpha = Math.min(1, alpha);
    ctx.strokeStyle = halo;
    ctx.lineWidth = 2.7;
    ctx.lineJoin = "round";
    ctx.strokeText(name, x, y);
    ctx.fillStyle = color;
    ctx.fillText(name, x, y);
    ctx.globalAlpha = 1;
  }
  for (const [name, lon, lat] of oceans)
    label(
      name,
      projection([lon, lat]),
      "italic 12px Georgia",
      "#294e62",
      "#bed6dc",
    );
  for (const item of shown) {
    if (target && item === target) continue;
    label(
      item.name,
      item.point,
      `600 ${Math.min(24, 11 + Math.sqrt(k) * 1.8)}px Georgia`,
      "#293e35",
      "#f4e7c6",
      Math.min(1, 0.8 + k - item.threshold),
    );
  }
  for (const item of states)
    label(
      item.name,
      item.point,
      "12px Georgia",
      "#3f4b38",
      "#e6ddc6",
      stateAlpha,
    );
  for (const city of cities) {
    const alpha = (k - city.threshold) / 1.4;
    if (alpha > 0)
      label(
        (city.capital ? "★ " : "• ") + city.name,
        city.point,
        "12px Georgia, serif",
        city.capital ? "#773f30" : "#37483b",
        "#f3e7cf",
        alpha,
      );
  }
  drawBorders();
  $("level").textContent = detail.toFixed(1) + "×";
}
const grid = new Path2D(path(d3.geoGraticule().step([15, 15])()));
const outline = $("outline");
const border = outline.getContext("2d");
let hovered;
function countryAt(cursor) {
  const [x, y] = transform.invert(cursor);
  return countries.find(
    ({ bounds: [[left, top], [right, bottom]], shape }) =>
      left <= x &&
      x <= right &&
      top <= y &&
      y <= bottom &&
      hitContext.isPointInPath(shape, x, y),
  );
}

function drawBorders() {
  const ratio = canvas.width / width;
  border.setTransform(1, 0, 0, 1, 0, 0);
  border.clearRect(0, 0, outline.width, outline.height);
  border.setTransform(
    ratio * transform.k,
    0,
    0,
    ratio * transform.k,
    ratio * transform.x,
    ratio * transform.y,
  );
  border.lineJoin = "round";
  function stroke(item, color) {
    border.strokeStyle = "#fff6d8";
    border.lineWidth = 4.6 / transform.k;
    border.stroke(item.shape);
    border.strokeStyle = color;
    border.lineWidth = 2.3 / transform.k;
    border.stroke(item.shape);
  }
  if (selected) stroke(selected, "#922c16");
  if (hovered && hovered !== selected) stroke(hovered, "#16382e");
}
function setupHover() {
  let cursor, frame;
  function clear() {
    cancelAnimationFrame(frame);
    frame = 0;
    if (hovered) {
      hovered = null;
      drawBorders();
    }
  }
  canvas.addEventListener("pointerleave", clear);
  canvas.addEventListener("pointerdown", clear);
  canvas.addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse" || e.buttons) return;
    cursor = d3.pointer(e, canvas);
    if (!frame)
      frame = requestAnimationFrame(() => {
        frame = 0;
        const next = countryAt(cursor);
        if (next !== hovered) {
          hovered = next;
          drawBorders();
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
    id: f.id,
  };
}
function focus(item, fly = true) {
  selected = item;
  const [[x0, y0], [x1, y1]] = item.bounds;
  const scale = Math.min(
    (width * 0.76) / Math.max(x1 - x0, 1),
    (height * 0.76) / Math.max(y1 - y0, 1),
  );
  if (fly)
    camera(
      ...projection.invert(item.point),
      Math.min(150, Math.max(base * 2.4, scale)),
    );
  drawBorders();
  $("view").textContent = item.name;
  $("message").textContent = "";
  showProfile(item);
}
function practice() {
  enterMap();
  const pool = countries.filter(
    (c) => c.threshold < 1.1 && c !== target && c.name !== "Antarctica",
  );
  target = pool[Math.floor(Math.random() * pool.length)];
  reset();
  $("practice").setAttribute("aria-pressed", "true");
  $("explore").setAttribute("aria-pressed", "false");
  $("message").textContent = "Find " + target.name + " on the map";
}
function explore() {
  enterMap();
  target = null;
  $("practice").setAttribute("aria-pressed", "false");
  $("explore").setAttribute("aria-pressed", "true");
  reset();
}
async function start() {
  const [world, us, data, profiles] = await Promise.all(
    ["countries", "states", "labels", "profiles"].map((n) =>
      d3.json("assets/" + n + ".json"),
    ),
  );
  const geometries = world.objects.countries.geometries;
  const adjacent = topojson.neighbors(geometries);
  const byId = new Map(
    Object.values(data.labels)
      .filter((row) => row[4] !== "-99")
      .map((row) => [row[4], row]),
  );
  const features = topojson.feature(world, world.objects.countries).features;
  countries = features.map(makeItem);
  countries.forEach((c, i) => {
    const used = new Set(adjacent[i].map((j) => countries[j].color));
    c.color =
      palette
        .map((_, j) => palette[(i + j) % palette.length])
        .find((color) => !used.has(color)) || palette[0];
    c.profile = profiles[c.name];
    features[i].color = c.color;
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
  cities = data.cities
    .map(([name, coord, capital, pop]) => ({
      name,
      point: projection(coord),
      capital,
      threshold: capital ? 2.6 : pop > 1000000 ? 4 : 8,
    }))
    .sort((a, b) => a.threshold - b.threshold);
  $("countries").replaceChildren(...countries.map((c) => new Option(c.name)));
  setupHover();
  canvas.addEventListener("click", (e) => {
    if (e.defaultPrevented) return;
    const item = countryAt(d3.pointer(e, canvas));
    if (!item) {
      if (!target) dismissProfile();
      return;
    }
    if (target) {
      if (item === target) {
        const solved = target.name;
        practice();
        $("message").textContent =
          "Correct! " + solved + " · Find " + target.name;
      } else
        $("message").textContent =
          "That’s " + item.name + ". Find " + target.name;
    } else focus(item, false);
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
    } else $("message").textContent = "Choose a country from the search list.";
  };
  $("practice").onclick = practice;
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
      explore();
      $("view").textContent = name;
      if (!target) $("message").textContent = "";
      camera(lon, lat, Math.min(width / (span * 2.7), height / (span * 1.85)));
    };
    $("regions").append(b);
    buttons.push([name, b]);
  }
  atlasIllustrations(features, buttons);
  $("explore").disabled = $("homePractice").disabled = false;
  $("loadStatus").textContent = "";
  loadRelief()
    .then((image) => {
      relief = image;
      cachedView = null;
      draw();
    })
    .catch(() => {});
  const step = (f) => surface.transition().duration(300).call(zoom.scaleBy, f);
  $("plus").onclick = () => step(1.65);
  $("minus").onclick = () => step(1 / 1.65);
  canvas.onkeydown = (e) => {
    const offsets = {
      ArrowLeft: [80, 0],
      ArrowRight: [-80, 0],
      ArrowUp: [0, 80],
      ArrowDown: [0, -80],
    };
    if (offsets[e.key]) {
      e.preventDefault();
      surface.call(
        zoom.translateBy,
        ...offsets[e.key].map((v) => v / transform.k),
      );
    }
    if (["+", "=", "-"].includes(e.key)) step(e.key === "-" ? 1 / 1.65 : 1.65);
  };
  $("message").textContent = "";
  resize();
  new ResizeObserver(resize).observe(canvas);
}
start().catch((err) => {
  console.error(err);
  $("loadStatus").textContent =
    "Map data could not load. Refresh to try again.";
});

function enterMap() {
  const landing = $("landing");
  if (landing.hidden || landing.inert) return;
  landing.inert = true;
  const page = $("mapPage");
  paperMotion(landing.querySelector(".home-wrap"), false, {
    duration: 340,
    done() {
      document.body.classList.remove("on-home");
      landing.hidden = true;
      page.inert = false;
      canvas.focus({ preventScroll: true });
      paperMotion(page, true, { duration: 420 });
    },
  });
}
function goHome() {
  target = null;
  hovered = null;
  reset();
  const page = $("mapPage");
  paperAnimations.get(page)?.cancel();
  page.inert = true;
  const landing = $("landing");
  landing.hidden = landing.inert = false;
  document.body.classList.add("on-home");
  $("explore").focus({ preventScroll: true });
  paperMotion(landing.querySelector(".home-wrap"), true);
}
function expandProfile(expanded, animate = true) {
  const more = $("more");
  paperAnimations.get(more)?.cancel();
  $("expand").setAttribute("aria-expanded", String(expanded));
  $("expand").textContent = expanded ? "Show less ?" : "Country details ?";
  if (expanded) {
    more.hidden = false;
    if (selected) refreshPolitics(selected);
    if (animate) paperMotion(more, true, { detail: true, duration: 310 });
  } else if (animate && !more.hidden) {
    paperMotion(more, false, {
      detail: true,
      duration: 230,
      done: () => {
        more.hidden = true;
      },
    });
  } else more.hidden = true;
}
function dismissProfile() {
  const profile = $("profile");
  selected = null;
  if (width) drawBorders();
  if (profile.hidden || profile.inert) return;
  profile.inert = true;
  paperMotion(profile, false, {
    duration: 280,
    done() {
      profile.hidden = true;
      profile.inert = false;
      expandProfile(false, false);
    },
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
  profile.hidden = profile.inert = false;
  paperMotion(profile, true);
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
      const names = values.get(role) || [];
      for (const name of names) {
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
    /* The bundled profile remains available when Wikidata is offline. */
  } finally {
    clearTimeout(timer);
  }
}
