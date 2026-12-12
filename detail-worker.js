/* Fetches and projects the finer layers off the main thread, so zooming in
   never stalls while a large country or the river network is prepared. */
importScripts("assets/d3.js", "assets/topojson.js");
const projection = d3
  .geoEquirectangular()
  .scale(960 / (2 * Math.PI))
  .translate([480, 240]);
const path = d3.geoPath(projection);
const round = (v) => Math.round(v * 100) / 100;
const bounds = (f) => path.bounds(f).map((p) => p.map(round));

async function country(key) {
  const topo = await (await fetch("assets/detail/" + key + ".json")).json();
  const land = topojson.feature(topo, topo.objects.land);
  const result = { key, land: path(land) || "", regions: [], mesh: "", cities: [] };
  if (topo.objects.regions) {
    const object = topo.objects.regions;
    result.mesh = path(topojson.mesh(topo, object, (a, b) => a !== b)) || "";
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
        bounds: bounds(f),
        point: point.map(round),
        area: path.area(f),
      });
    }
  }
  for (const [name, lon, lat, pop, kind, minZoom] of topo.cities || []) {
    const [x, y] = projection([lon, lat]);
    result.cities.push({ name, point: [round(x), round(y)], pop, kind, minZoom });
  }
  return result;
}

async function hydro(file) {
  const topo = await (await fetch("assets/" + file + ".json")).json();
  const rivers = topojson
    .feature(topo, topo.objects.rivers)
    .features.map((f) => ({
      d: path(f) || "",
      rank: f.properties.scalerank,
      bounds: bounds(f),
    }))
    .filter((r) => r.d);
  const lakes = topojson
    .feature(topo, topo.objects.lakes)
    .features.map((f) => ({
      d: path(f) || "",
      rank: f.properties.scalerank,
      name: f.properties.name,
      bounds: bounds(f),
      point: path.centroid(f).map(round),
      area: path.area(f),
    }))
    .filter((l) => l.d);
  return { key: file, rivers, lakes };
}

onmessage = async ({ data }) => {
  try {
    const result =
      data.kind === "hydro" ? await hydro(data.key) : await country(data.key);
    postMessage({ ok: true, kind: data.kind, result });
  } catch (error) {
    postMessage({ ok: false, kind: data.kind, key: data.key, error: String(error) });
  }
};
