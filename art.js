/* Cartographic illustrations use the same boundaries as the interactive map. */
function atlasIllustrations(features, buttons) {
  const globe = document.getElementById("globe");
  globe.width = globe.height = 800;
  const brush = globe.getContext("2d");
  brush.scale(2, 2);
  const center = 200,
    radius = 156;
  const globeProjection = d3
    .geoOrthographic()
    .rotate([-17, -15])
    .translate([center, center])
    .scale(radius);
  const pen = d3.geoPath(globeProjection, brush);
  function paint(geometry, fill, stroke, line = 1) {
    brush.beginPath();
    pen(geometry);
    if (fill) {
      brush.fillStyle = fill;
      brush.fill();
    }
    if (stroke) {
      brush.strokeStyle = stroke;
      brush.lineWidth = line;
      brush.stroke();
    }
  }
  function ring(r, color, width) {
    brush.beginPath();
    brush.arc(center, center, r, 0, Math.PI * 2);
    brush.strokeStyle = color;
    brush.lineWidth = width;
    brush.stroke();
  }
  ring(183, "#bbb9a4", 0.8);
  ring(175, "#839384", 0.8);
  for (let i = 0; i < 120; i++) {
    const angle = (i * Math.PI) / 60,
      length = i % 10 === 0 ? 8 : i % 5 === 0 ? 5 : 2;
    brush.beginPath();
    brush.moveTo(
      center + Math.sin(angle) * 169,
      center + Math.cos(angle) * 169,
    );
    brush.lineTo(
      center + Math.sin(angle) * (169 + length),
      center + Math.cos(angle) * (169 + length),
    );
    brush.strokeStyle = "#788677";
    brush.lineWidth = 0.8;
    brush.stroke();
  }
  paint({ type: "Sphere" }, "#8fb8d0", "#38564c", 1.5);
  paint({ type: "Sphere" }, brush.createPattern(waves, "repeat"));
  for (const feature of features)
    paint(feature, feature.color, "#576a58", 0.55);
  paint(d3.geoGraticule().step([20, 15])(), null, "#637e736b", 0.65);
  const shade = brush.createRadialGradient(140, 130, 35, 220, 220, 170);
  shade.addColorStop(0, "#fff6c927");
  shade.addColorStop(0.7, "#fff5bb00");
  shade.addColorStop(1, "#133d354a");
  paint({ type: "Sphere" }, shade);
  paint({ type: "Sphere" }, brush.createPattern(stock, "repeat"));
  brush.font = "bold 11px Georgia";
  brush.textAlign = "center";
  brush.fillStyle = "#42584b";
  for (const [s, x, y] of [
    ["N", 200, 12],
    ["S", 200, 396],
    ["W", 8, 204],
    ["E", 392, 204],
  ])
    brush.fillText(s, x, y);
  for (const [name, button] of buttons) {
    const group = features.filter((f) => f.continent === name);
    const chart = document.createElement("canvas");
    chart.width = 260;
    chart.height = 96;
    chart.setAttribute("aria-hidden", "true");
    button.prepend(chart);
    const b = chart.getContext("2d");
    const region = regions.find((r) => r[0] === name);
    const proj = d3
      .geoOrthographic()
      .rotate([-region[1], -region[2]])
      .translate([130, 48]);
    const collection = { type: "FeatureCollection", features: group };
    if (!group.length) continue;
    proj.fitExtent(
      [
        [15, 4],
        [245, 90],
      ],
      collection,
    );
    const p = d3.geoPath(proj, b);
    group.forEach((f) => {
      b.beginPath();
      p(f);
      b.fillStyle = f.color;
      b.fill();
      b.strokeStyle = "#526653";
      b.lineWidth = 0.7;
      b.stroke();
    });
  }
}

function paperStock() {
  const tile = document.createElement("canvas");
  const size = 512;
  tile.width = tile.height = size;
  const brush = tile.getContext("2d");
  let seed = 7919;
  const random = () =>
    (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;

  // Periodic noise at several scales gives the pulp clumps and fine tooth.
  const pulp = new Float32Array(size * size);
  for (const spacing of [64, 32, 16, 8, 4, 2, 1]) {
    const count = size / spacing;
    const values = Float32Array.from(
      { length: count * count },
      () => random() - 0.5,
    );
    const at = (x, y) => values[(y % count) * count + (x % count)];
    for (let y = 0; y < size; y++) {
      const row = Math.floor(y / spacing),
        v = y / spacing - row;
      for (let x = 0; x < size; x++) {
        const col = Math.floor(x / spacing),
          u = x / spacing - col;
        const top = at(col, row) * (1 - u) + at(col + 1, row) * u;
        const bottom = at(col, row + 1) * (1 - u) + at(col + 1, row + 1) * u;
        pulp[y * size + x] +=
          (top * (1 - v) + bottom * v) * (spacing === 1 ? 39 : 17);
      }
    }
  }
  const pixels = brush.createImageData(size, size);
  pulp.forEach((grain, i) => {
    const shade = grain > 0 ? 255 : 31;
    pixels.data.set([shade, shade, shade, Math.abs(grain)], 4 * i);
  });
  brush.putImageData(pixels, 0, 0);
  for (let i = 0; i < 4200; i++) {
    const x = random() * size,
      y = random() * size;
    const dx = (random() - 0.5) * 15,
      dy = (random() - 0.5) * 8;
    brush.strokeStyle = random() < 0.6 ? "#563a2036" : "#fffdf488";
    brush.lineWidth = 0.35 + random() * 0.55;
    brush.beginPath();
    brush.moveTo(x, y);
    brush.quadraticCurveTo(
      x + dx * 0.4,
      y + dy * 0.4 + random() * 2 - 1,
      x + dx,
      y + dy,
    );
    brush.stroke();
  }
  document.documentElement.style.setProperty(
    "--grain",
    "url(" + tile.toDataURL() + ")",
  );
  return tile;
}

function seaEngraving() {
  const tile = document.createElement("canvas");
  tile.width = 384;
  tile.height = 240;
  const pen = tile.getContext("2d");
  for (let row = 0; row < 40; row++) {
    pen.beginPath();
    for (let x = 0; x <= 384; x += 2) {
      const phase = (x * Math.PI) / 192;
      const swell =
        Math.sin(phase * 2 + row * 0.3) + 0.6 * Math.cos(phase * 5 + row * 0.6);
      pen.lineTo(x, 3 + row * 6 + swell);
    }
    pen.setLineDash([10 + (row % 7), 3, 25, 6 + (row % 4)]);
    pen.lineDashOffset = row * 17;
    pen.strokeStyle = row % 3 === 0 ? "#f4f6e957" : "#214c6a38";
    pen.lineWidth = 0.75;
    pen.stroke();
  }
  return tile;
}

async function loadRelief() {
  const image = new Image();
  image.src = "assets/relief.jpg";
  await image.decode();
  const tile = document.createElement("canvas");
  tile.width = 2048;
  tile.height = 1024;
  const b = tile.getContext("2d");
  b.drawImage(image, 0, 0, tile.width, tile.height);
  const pixels = b.getImageData(0, 0, tile.width, tile.height),
    src = pixels.data.slice();
  for (let y = 0; y < tile.height; y++)
    for (let x = 0; x < tile.width; x++) {
      const i = 4 * (y * tile.width + x);
      const left = x ? src[i - 4] : src[i],
        above = y ? src[i - tile.width * 4] : src[i];
      const slope = (src[i] - left) * 1.3 + (src[i] - above) * 1.7;
      pixels.data[i] =
        pixels.data[i + 1] =
        pixels.data[i + 2] =
          slope > 0 ? 255 : 24;
      pixels.data[i + 3] = Math.min(69, Math.abs(slope) * 2.6);
    }
  b.putImageData(pixels, 0, 0);
  return tile;
}
