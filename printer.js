/* Prints the map sheet in tiles. It normally runs in a worker with an
   OffscreenCanvas, so panning and zooming never wait on it; browsers without
   OffscreenCanvas run the same code on the page, one tile at a time. */
function createPrinter(send, inWorker) {
  const MAP = [960, 480];
  const projection = d3
    .geoEquirectangular()
    .scale(960 / (2 * Math.PI))
    .translate([480, 240]);
  const path = d3.geoPath(projection);
  const round = (v) => Math.round(v * 100) / 100;
  const boundsOf = (f) => path.bounds(f).map((p) => p.map(round));
  const slug = (name) =>
    name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const makeCanvas = (w, h) => {
    if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(w, h);
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    return c;
  };
  let countries = [],
    states = [],
    hydro = null,
    hydroDetail = null,
    relief = null,
    paper = null,
    grid,
    fineGrid,
    usDetail = false;
  let ready;

  const ramp = (v, a, b) => Math.max(0, Math.min(1, (v - a) / (b - a)));
  const overlaps = (b, box, pad = 0) =>
    b[1][0] >= box[0] - pad &&
    b[0][0] <= box[2] + pad &&
    b[1][1] >= box[1] - pad &&
    b[0][1] <= box[3] + pad;
  // A ring wound the wrong way reads as "everywhere but this lake" and would
  // flood the whole tile, so turn any such polygon the right way round.
  const rewound = (f) => {
    if (!/Polygon/.test(f.geometry?.type) || d3.geoArea(f) <= 2 * Math.PI) return f;
    const flip = (rings) => rings.map((ring) => ring.slice().reverse());
    const g = f.geometry;
    const coordinates =
      g.type === "Polygon" ? flip(g.coordinates) : g.coordinates.map(flip);
    return { ...f, geometry: { ...g, coordinates } };
  };
  const toShapes = (topo, name) =>
    topojson
      .feature(topo, topo.objects[name])
      .features.map(rewound)
      .map((f) => ({
        d: path(f) || "",
        rank: f.properties.scalerank,
        name: f.properties.name,
        bounds: boundsOf(f),
        point: path.centroid(f).map(round),
        area: path.area(f),
      }))
      .filter((v) => v.d);
  const withShapes = (list) =>
    list.map((v) => ({ ...v, shape: new Path2D(v.d) }));

  // Detailed coastlines and province lines are long: drawing a whole country
  // (and dashing its every province edge) for each small tile was most of the
  // printing time up close. So each detailed shape is cut into overlapping
  // cells, finer as the tiles get smaller, and a tile draws only its cell.
  // Cells overlap by half their width, so a tile always sits well inside one
  // and the cut edges never show.
  function collector() {
    const out = { polys: [], lines: [], points: 0 };
    let inPoly = false,
      ring = null;
    out.sink = {
      polygonStart() {
        inPoly = true;
        out.polys.push([]);
      },
      polygonEnd() {
        inPoly = false;
        if (!out.polys[out.polys.length - 1].length) out.polys.pop();
      },
      lineStart() {
        ring = [];
      },
      point(x, y) {
        ring.push(x, y);
      },
      lineEnd() {
        if (ring.length >= 4) {
          (inPoly ? out.polys[out.polys.length - 1] : out.lines).push(ring);
          out.points += ring.length / 2;
        }
        ring = null;
      },
      sphere() {},
    };
    return out;
  }
  function replay(geo, stream) {
    const run = (ring) => {
      stream.lineStart();
      for (let i = 0; i < ring.length; i += 2) stream.point(ring[i], ring[i + 1]);
      stream.lineEnd();
    };
    for (const poly of geo.polys) {
      stream.polygonStart();
      poly.forEach(run);
      stream.polygonEnd();
    }
    geo.lines.forEach(run);
  }
  function toPath(geo) {
    const p = new Path2D();
    const add = (ring, close) => {
      p.moveTo(ring[0], ring[1]);
      for (let i = 2; i < ring.length; i += 2) p.lineTo(ring[i], ring[i + 1]);
      if (close) p.closePath();
    };
    for (const poly of geo.polys) for (const ring of poly) add(ring, true);
    for (const line of geo.lines) add(line, false);
    return p;
  }
  // A shape from GeoJSON, projected once to map units, ready to be cut.
  function piece(object) {
    const geo = collector();
    d3.geoStream(object, projection.stream(geo.sink));
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const list of [...geo.polys, geo.lines])
      for (const ring of list)
        for (let i = 0; i < ring.length; i += 2) {
          const x = ring[i], y = ring[i + 1];
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
    return { geo, box: [x0, y0, x1, y1], whole: toPath(geo), cells: new Map() };
  }
  const CELLS = 600;
  function cutAt(pc, level, cx, cy) {
    const size = MAP[0] / 2 ** level;
    const rect = [cx * size - size / 2, cy * size - size / 2, (cx + 1) * size + size / 2, (cy + 1) * size + size / 2];
    const [bx0, by0, bx1, by1] = pc.box;
    // The whole shape fits in this cell: nothing to cut.
    if (level === 0 || (bx0 >= rect[0] && by0 >= rect[1] && bx1 <= rect[2] && by1 <= rect[3]))
      return { geo: pc.geo, path: pc.whole };
    const key = level * 1e8 + cx * 1e4 + cy;
    let cell = pc.cells.get(key);
    if (cell) return cell;
    const parent = cutAt(pc, level - 1, Math.floor(cx / 2), Math.floor(cy / 2));
    if (parent.geo.points < 400) return parent;
    const geo = collector();
    replay(parent.geo, d3.geoIdentity().clipExtent([[rect[0], rect[1]], [rect[2], rect[3]]]).stream(geo.sink));
    cell = { geo, path: toPath(geo) };
    if (pc.cells.size > CELLS) pc.cells.clear();
    pc.cells.set(key, cell);
    return cell;
  }
  // The part of a shape a tile needs: the tile and its margin sit inside one
  // cell at least twice their size.
  function cut(pc, box, pad) {
    const span = box[2] - box[0] + 2 * pad;
    const level = Math.max(0, Math.floor(Math.log2(MAP[0] / (2 * span))));
    if (!level) return pc.whole;
    const size = MAP[0] / 2 ** level;
    return cutAt(pc, level, Math.floor((box[0] + box[2]) / 2 / size), Math.floor((box[1] + box[3]) / 2 / size)).path;
  }

  async function init({ styles, paper: tile, distance = true }) {
    paper = tile;
    const [world, us, water] = await Promise.all(
      ["countries", "states", "hydro"].map((n) =>
        fetch("assets/" + n + ".json").then((r) => r.json()),
      ),
    );
    const geometries = world.objects.countries.geometries;
    countries = topojson
      .feature(world, world.objects.countries)
      .features.map((f, i) => {
        const key = slug(f.properties.name);
        const style = styles[key] || { color: "#c9a97a", fill: "#efe2c4" };
        const coast = path(
          topojson.mesh(
            world,
            world.objects.countries,
            (a, b) => a === b && a === geometries[i],
          ),
        );
        return {
          key,
          color: style.color,
          fill: style.fill,
          shape: new Path2D(path(f)),
          coast: coast ? new Path2D(coast) : null,
          bounds: path.bounds(f),
        };
      });
    states = topojson.feature(us, us.objects.states).features.map((f) => ({
      shape: new Path2D(path(f)),
      bounds: path.bounds(f),
    }));
    hydro = {
      rivers: withShapes(toShapes(water, "rivers")),
      lakes: withShapes(toShapes(water, "lakes")),
    };
    grid = new Path2D(path(d3.geoGraticule().step([15, 15])()));
    fineGrid = new Path2D(path(d3.geoGraticule().step([5, 5])()));
    if (distance) {
      const field = distanceField();
      send({ type: "distance", ...field }, [field.data.buffer]);
    }
    send({ type: "ready" });
  }

  // Distance from every patch of sea to the nearest coast, in map units, for
  // the ripples the water shader draws along the shore.
  function distanceField() {
    const W = 2048,
      H = 1024,
      range = 32;
    const c = makeCanvas(W, H);
    const pen = c.getContext("2d", { willReadFrequently: true });
    pen.scale(W / MAP[0], H / MAP[1]);
    pen.fillStyle = "#fff";
    for (const country of countries) pen.fill(country.shape);
    const mask = pen.getImageData(0, 0, W, H).data;
    const INF = 1e12;
    const grid = new Float64Array(W * H);
    for (let i = 0; i < W * H; i++) grid[i] = mask[i * 4 + 3] > 127 ? 0 : INF;
    const n = Math.max(W, H);
    const f = new Float64Array(n),
      d = new Float64Array(n),
      v = new Int32Array(n),
      z = new Float64Array(n + 1);
    function pass(len) {
      let k = 0;
      v[0] = 0;
      z[0] = -INF;
      z[1] = INF;
      for (let q = 1; q < len; q++) {
        let s;
        for (;;) {
          const p = v[k];
          s = (f[q] + q * q - (f[p] + p * p)) / (2 * q - 2 * p);
          if (s <= z[k] && k > 0) k--;
          else break;
        }
        if (s <= z[k]) {
          v[0] = q;
          z[0] = -INF;
          z[1] = INF;
          k = 0;
          continue;
        }
        k++;
        v[k] = q;
        z[k] = s;
        z[k + 1] = INF;
      }
      k = 0;
      for (let q = 0; q < len; q++) {
        while (z[k + 1] < q) k++;
        const p = v[k];
        d[q] = (q - p) * (q - p) + f[p];
      }
    }
    for (let x = 0; x < W; x++) {
      for (let y = 0; y < H; y++) f[y] = grid[y * W + x];
      pass(H);
      for (let y = 0; y < H; y++) grid[y * W + x] = d[y];
    }
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) f[x] = grid[y * W + x];
      pass(W);
      for (let x = 0; x < W; x++) grid[y * W + x] = d[x];
    }
    const data = new Uint8Array(W * H);
    const unit = MAP[0] / W;
    for (let i = 0; i < W * H; i++)
      data[i] = Math.min(255, Math.round(((Math.sqrt(grid[i]) * unit) / range) * 255));
    return { data, width: W, height: H, range };
  }

  async function country(key) {
    const topo = await (await fetch("assets/detail/" + key + ".json")).json();
    const landFeature = topojson.feature(topo, topo.objects.land);
    const land = path(landFeature) || "";
    const result = { key, land, regions: [], mesh: "", cities: [] };
    let meshPiece = null;
    if (topo.objects.regions) {
      const object = topo.objects.regions;
      const mesh = topojson.mesh(topo, object, (a, b) => a !== b);
      result.mesh = path(mesh) || "";
      meshPiece = result.mesh ? piece(mesh) : null;
      for (const f of topojson.feature(topo, object).features) {
        const p = f.properties;
        const d = path(f);
        if (!d) continue;
        const point =
          p.lon != null ? projection([p.lon, p.lat]) : path.centroid(f);
        result.regions.push({
          name: p.name,
          kind: p.kind,
          rank: p.rank,
          d,
          bounds: boundsOf(f),
          point: point.map(round),
          area: path.area(f),
        });
      }
    }
    // Which state or province each town is in (so towns can wait until you
    // zoom into it), worked out here rather than on the page, where it was
    // a stall of a few dozen milliseconds as each country's detail arrived.
    const features = topo.objects.regions ? topojson.feature(topo, topo.objects.regions).features.filter((f) => path(f)) : [];
    for (const [name, lon, lat, pop, kind, minZoom] of topo.cities || []) {
      const [x, y] = projection([lon, lat]);
      let region = -1;
      for (let i = 0; i < result.regions.length; i++) {
        const [[l, t], [rr, b]] = result.regions[i].bounds;
        if (x < l || x > rr || y < t || y > b) continue;
        if (d3.geoContains(features[i], [lon, lat])) {
          region = i;
          break;
        }
        if (region < 0 || result.regions[i].area < result.regions[region].area) region = i;
      }
      result.cities.push({ name, point: [round(x), round(y)], pop, kind, minZoom, region });
    }
    const c = countries.find((c) => c.key === key);
    if (c)
      c.hi = {
        land: land ? piece(landFeature) : null,
        mesh: meshPiece,
      };
    if (key === "united-states-of-america") usDetail = true;
    return result;
  }

  async function water(file) {
    const topo = await (await fetch("assets/" + file + ".json")).json();
    const result = {
      key: file,
      rivers: toShapes(topo, "rivers"),
      lakes: toShapes(topo, "lakes"),
    };
    hydroDetail = { rivers: withShapes(result.rivers), lakes: withShapes(result.lakes) };
    return result;
  }

  function print({ ts, detail, box, px }) {
    const c = makeCanvas(px, px);
    const pen = c.getContext("2d");
    const r = px / ((box[2] - box[0]) * ts);
    pen.setTransform(r * ts, 0, 0, r * ts, -box[0] * ts * r, -box[1] * ts * r);
    const u = 1 / ts; // one css pixel, in map units
    const pad = 30 * u;
    const shown = countries.filter((c) => overlaps(c.bounds, box, pad));
    const hi = detail >= 2.8;
    const lands = new Map();
    const land = (c) => {
      if (!(hi && c.hi?.land)) return c.shape;
      let shape = lands.get(c);
      if (!shape) lands.set(c, (shape = cut(c.hi.land, box, pad)));
      return shape;
    };
    pen.lineJoin = pen.lineCap = "round";

    // Rhumb lines and wind roses belong to the open sea at world scale.
    const roseAlpha = 1 - ramp(detail, 2, 3.6);
    if (roseAlpha > 0) {
      pen.save();
      pen.globalAlpha = roseAlpha;
      pen.beginPath();
      pen.rect(0, 0, MAP[0], MAP[1]);
      pen.clip();
      for (const [lon, lat, size] of ROSES) {
        const [x, y] = projection([lon, lat]);
        if (x + 1200 < box[0] || x - 1200 > box[2]) continue;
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
        if (x + size * 1.4 > box[0] && x - size * 1.4 < box[2] && y + size * 1.4 > box[1] && y - size * 1.4 < box[3])
          drawRose(pen, x, y, size, u);
      }
      pen.restore();
    }

    // Land in parchment, tinted faintly with each country's colour.
    for (const c of shown) {
      pen.fillStyle = c.fill;
      pen.fill(land(c));
    }
    // A watercolour band laid just inside each frontier.
    for (const c of shown) {
      const [[a, b], [cc, d]] = c.bounds;
      if ((cc - a) * ts < 4 && (d - b) * ts < 4) continue;
      const shape = land(c);
      pen.save();
      pen.clip(shape);
      pen.strokeStyle = c.color;
      pen.globalAlpha = 0.42;
      pen.lineWidth = 11 * u;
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
    const lakes = detail >= 5.6 && hydroDetail ? hydroDetail : hydro;
    pen.fillStyle = "#bccdc4";
    pen.strokeStyle = "#4d6d6f";
    pen.lineWidth = 0.7 * u;
    for (const lake of lakes.lakes) {
      if (lake.area * ts * ts < 14 || !overlaps(lake.bounds, box, pad)) continue;
      pen.fill(lake.shape);
      pen.stroke(lake.shape);
    }
    const maxRank =
      detail < 1.4 ? 3 : detail < 2.8 ? 5 : detail < 5.6 ? 7 : detail < 11 ? 9 : 12;
    pen.strokeStyle = "#4f7380";
    pen.globalAlpha = 0.8;
    for (const river of lakes.rivers) {
      if (river.rank > maxRank || !overlaps(river.bounds, box, pad)) continue;
      pen.lineWidth =
        Math.max(0.5, 1.6 - river.rank * 0.12) * u * Math.min(1.7, Math.pow(detail, 0.14));
      pen.stroke(river.shape);
    }
    pen.globalAlpha = 1;

    // Paper grain over the land (the sea gets its grain in the shader).
    if (paper) {
      pen.save();
      pen.globalCompositeOperation = "source-atop";
      const g = Math.pow(detail, 0.16) / ts;
      pen.scale(g, g);
      pen.globalAlpha = 0.9;
      pen.fillStyle = pen.createPattern(paper, "repeat");
      pen.fillRect(box[0] / g, box[1] / g, (box[2] - box[0]) / g, (box[3] - box[1]) / g);
      pen.restore();
    }

    // Provinces and states, dashed like surveyed boundaries.
    // A pale band under a dark dash-and-dot line, so a state or province
    // edge reads clearly against the colour washes and the relief.
    const provinceAlpha = ramp(detail, 2.4, 3.6);
    if (provinceAlpha > 0) {
      const meshes = new Map();
      for (const c of shown) if (c.hi?.mesh) meshes.set(c, cut(c.hi.mesh, box, pad));
      const strokeAll = () => {
        for (const c of shown) if (c.hi?.mesh) pen.stroke(meshes.get(c) || cut(c.hi.mesh, box, pad));
        if (!usDetail)
          for (const st of states) if (overlaps(st.bounds, box, pad)) pen.stroke(st.shape);
      };
      const weight = Math.min(1.5, 0.95 + detail * 0.04);
      pen.save();
      pen.globalAlpha = provinceAlpha * 0.55;
      pen.strokeStyle = "#f8efd6";
      pen.lineWidth = (weight + 1.8) * u;
      strokeAll();
      pen.globalAlpha = provinceAlpha * 0.95;
      pen.strokeStyle = "#4a3824";
      pen.lineWidth = weight * u;
      pen.setLineDash([4.2 * u, 1.6 * u, 0.9 * u, 1.6 * u]);
      strokeAll();
      pen.restore();
    }

    // Frontiers and coasts in sepia ink.
    pen.strokeStyle = "#5c4a35";
    pen.lineWidth = (0.75 + 0.5 * ramp(detail, 2.4, 4)) * u;
    for (const c of shown) pen.stroke(land(c));
    pen.strokeStyle = "#3a2f23";
    // Thin at world scale, where island chains would clot into ink blots.
    pen.lineWidth = (0.6 + 0.6 * ramp(detail, 1.3, 3.5)) * u;
    for (const c of shown) {
      const coast = hi && c.hi?.land ? land(c) : c.coast;
      if (coast) pen.stroke(coast);
    }

    // Graticule, very faint.
    pen.strokeStyle = "#3d3b302e";
    pen.lineWidth = 0.6 * u;
    pen.stroke(detail < 6 ? grid : fineGrid);

    frame(pen, u, box);
    return inWorker ? c.transferToImageBitmap() : c;
  }

  // The neatline: a double rule with alternating degree bars.
  function frame(pen, u, box) {
    if (box[0] > 2 && box[1] > 2 && box[2] < MAP[0] - 2 && box[3] < MAP[1] - 2)
      return;
    const o = 7;
    pen.strokeStyle = pen.fillStyle = "#3a2e22";
    pen.lineWidth = Math.max(0.3, 0.6 * u);
    pen.strokeRect(0, 0, MAP[0], MAP[1]);
    pen.lineWidth = 1.2;
    pen.strokeRect(-o, -o, MAP[0] + 2 * o, MAP[1] + 2 * o);
    pen.lineWidth = Math.max(0.25, 0.4 * u);
    pen.strokeRect(-o + 2.4, -o + 2.4, MAP[0] + 2 * o - 4.8, MAP[1] + 2 * o - 4.8);
    const deg = MAP[0] / 360;
    for (let lon = -180; lon < 180; lon += 20) {
      const x = (lon + 180) * deg;
      pen.fillRect(x, -o + 2.4, 10 * deg, o - 2.4);
      pen.fillRect(x, MAP[1], 10 * deg, o - 2.4);
    }
    for (let lat = 90; lat > -90; lat -= 20) {
      const y = (90 - lat) * deg;
      pen.fillRect(-o + 2.4, y, o - 2.4, 10 * deg);
      pen.fillRect(MAP[0], y, o - 2.4, 10 * deg);
    }
  }

  return async function handle(message) {
    try {
      switch (message.type) {
        case "init":
          ready = init(message);
          await ready;
          break;
        case "relief":
          relief = message.bitmap;
          break;
        case "tile": {
          await ready;
          const t0 = performance.now();
          const image = print(message);
          if (message.slow > 1) {
            const until = t0 + (performance.now() - t0) * message.slow;
            while (performance.now() < until);
          }
          const ms = performance.now() - t0;
          send({ type: "tile", key: message.key, ver: message.ver, image, ms }, inWorker ? [image] : []);
          break;
        }
        case "country":
          await ready;
          send({ type: "country", result: await country(message.key) });
          break;
        case "hydro":
          await ready;
          send({ type: "hydro", result: await water(message.key) });
          break;
      }
    } catch (error) {
      send({ type: "error", of: message.type, key: message.key, ver: message.ver, error: String(error && error.stack || error) });
    }
  };
}
const ROSES = [
  [-30, -40, 24],
  [-150, 8, 28],
  [92, -38, 22],
];
