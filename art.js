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
  paint({ type: "Sphere" }, brush.createPattern(seaEngraving(), "repeat"));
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

/* A sixteen-point wind rose with a fleur-de-lis north, in map units. */
function drawRose(pen, x, y, size, u) {
  pen.save();
  pen.translate(x, y);
  pen.lineJoin = "round";
  const ring = (r, w, color) => {
    pen.beginPath();
    pen.arc(0, 0, r, 0, Math.PI * 2);
    pen.strokeStyle = color;
    pen.lineWidth = w;
    pen.stroke();
  };
  pen.fillStyle = "#f1e4c3d0";
  pen.beginPath();
  pen.arc(0, 0, size * 0.62, 0, Math.PI * 2);
  pen.fill();
  ring(size * 0.62, 0.8 * u, "#3a2e22");
  ring(size * 0.56, 0.4 * u, "#3a2e22");
  for (let i = 0; i < 64; i++) {
    const a = (i * Math.PI) / 32;
    const r0 = size * 0.56,
      r1 = size * (i % 4 ? 0.59 : 0.62);
    pen.beginPath();
    pen.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
    pen.lineTo(Math.cos(a) * r1, Math.sin(a) * r1);
    pen.lineWidth = 0.35 * u;
    pen.stroke();
  }
  // Points: long cardinals, middle ordinals, short in between.
  const point = (a, len, wide, dark, light) => {
    const tip = [Math.cos(a) * len, Math.sin(a) * len];
    const l = [Math.cos(a - Math.PI / 2) * wide, Math.sin(a - Math.PI / 2) * wide];
    const r = [Math.cos(a + Math.PI / 2) * wide, Math.sin(a + Math.PI / 2) * wide];
    pen.beginPath();
    pen.moveTo(0, 0);
    pen.lineTo(...l);
    pen.lineTo(...tip);
    pen.closePath();
    pen.fillStyle = light;
    pen.fill();
    pen.beginPath();
    pen.moveTo(0, 0);
    pen.lineTo(...r);
    pen.lineTo(...tip);
    pen.closePath();
    pen.fillStyle = dark;
    pen.fill();
    pen.beginPath();
    pen.moveTo(...l);
    pen.lineTo(...tip);
    pen.lineTo(...r);
    pen.strokeStyle = "#2f251b";
    pen.lineWidth = 0.4 * u;
    pen.stroke();
  };
  for (let i = 0; i < 16; i++) {
    if (i % 2 === 0) continue;
    point((i * Math.PI) / 8 - Math.PI / 2, size * 0.5, size * 0.05, "#7a2d1d", "#e9d6ae");
  }
  for (let i = 0; i < 8; i++) {
    if (i % 2 === 0) continue;
    point((i * Math.PI) / 4 - Math.PI / 2, size * 0.7, size * 0.08, "#3f5f4a", "#e7d8b4");
  }
  for (let i = 0; i < 4; i++)
    point((i * Math.PI) / 2 - Math.PI / 2, size * (i ? 0.95 : 1.05), size * 0.11, "#2f251b", "#efe2c2");
  pen.beginPath();
  pen.arc(0, 0, size * 0.07, 0, Math.PI * 2);
  pen.fillStyle = "#7a2d1d";
  pen.fill();
  pen.strokeStyle = "#2f251b";
  pen.lineWidth = 0.4 * u;
  pen.stroke();
  // Fleur-de-lis above north.
  pen.translate(0, -size * 1.12);
  const f = size * 0.12;
  pen.fillStyle = "#2f251b";
  pen.beginPath();
  pen.moveTo(0, -f * 1.4);
  pen.bezierCurveTo(f * 0.6, -f * 0.7, f * 0.45, -f * 0.1, 0, f * 0.3);
  pen.bezierCurveTo(-f * 0.45, -f * 0.1, -f * 0.6, -f * 0.7, 0, -f * 1.4);
  pen.fill();
  for (const s of [-1, 1]) {
    pen.beginPath();
    pen.moveTo(s * f * 0.15, f * 0.1);
    pen.bezierCurveTo(s * f * 1.1, -f * 0.2, s * f * 1.3, -f * 1.1, s * f * 0.7, -f * 0.9);
    pen.bezierCurveTo(s * f * 0.9, -f * 0.5, s * f * 0.6, -f * 0.1, s * f * 0.15, f * 0.3);
    pen.fill();
  }
  pen.fillRect(-f * 0.6, f * 0.25, f * 1.2, f * 0.22);
  pen.restore();
}

/* A small three-masted ship, drawn once into a sprite. */
function shipSprite() {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const p = c.getContext("2d");
  p.scale(2, 2);
  p.lineJoin = p.lineCap = "round";
  p.strokeStyle = "#2c2217";
  // Hull.
  p.fillStyle = "#5a3b22";
  p.beginPath();
  p.moveTo(8, 44);
  p.quadraticCurveTo(14, 54, 30, 54);
  p.lineTo(44, 54);
  p.quadraticCurveTo(54, 52, 58, 42);
  p.lineTo(46, 45);
  p.lineTo(14, 45);
  p.closePath();
  p.fill();
  p.lineWidth = 1;
  p.stroke();
  p.strokeStyle = "#c9a06a";
  p.lineWidth = 0.8;
  p.beginPath();
  p.moveTo(12, 48);
  p.lineTo(55, 47);
  p.stroke();
  // Masts and sails.
  p.strokeStyle = "#2c2217";
  p.lineWidth = 1.1;
  const masts = [
    [21, 18, 9],
    [33, 10, 12],
    [45, 18, 8],
  ];
  for (const [x, top, w] of masts) {
    p.beginPath();
    p.moveTo(x, 45);
    p.lineTo(x, top);
    p.stroke();
    for (const [y, h, ww] of [
      [top + 3, 10, w],
      [top + 14, 11, w * 1.15],
    ]) {
      if (y + h > 44) continue;
      p.fillStyle = "#f4ead2";
      p.beginPath();
      p.moveTo(x - ww, y);
      p.quadraticCurveTo(x + 1.5, y + 2, x + ww, y);
      p.quadraticCurveTo(x + ww + 2.5, y + h / 2, x + ww, y + h);
      p.quadraticCurveTo(x, y + h + 2, x - ww, y + h);
      p.quadraticCurveTo(x - ww + 2.5, y + h / 2, x - ww, y);
      p.fill();
      p.lineWidth = 0.7;
      p.stroke();
    }
  }
  // Pennant and bowsprit.
  p.fillStyle = "#8f2f1d";
  p.beginPath();
  p.moveTo(33, 10);
  p.lineTo(42, 8);
  p.lineTo(33, 13);
  p.fill();
  p.lineWidth = 0.9;
  p.beginPath();
  p.moveTo(56, 43);
  p.lineTo(63, 36);
  p.moveTo(45, 18);
  p.lineTo(63, 36);
  p.stroke();
  return c;
}

/* Folds from the sheet being kept folded in eight, plus faint foxing. */
function foldPrint() {
  const W = 1016,
    H = 536,
    s = 2;
  const c = document.createElement("canvas");
  c.width = W * s;
  c.height = H * s;
  const p = c.getContext("2d");
  p.scale(s, s);
  let seed = 4021;
  const random = () =>
    (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
  const crease = (x0, y0, x1, y1) => {
    const nx = -(y1 - y0),
      ny = x1 - x0;
    const len = Math.hypot(nx, ny);
    const ux = nx / len,
      uy = ny / len;
    for (const [off, w, color] of [
      [-2.2, 4.5, "rgba(60,40,20,0.08)"],
      [-0.6, 1.2, "rgba(60,40,20,0.22)"],
      [0.8, 1.4, "rgba(255,250,236,0.35)"],
      [2.6, 4, "rgba(255,250,236,0.10)"],
    ]) {
      p.strokeStyle = color;
      p.lineWidth = w;
      p.beginPath();
      // A crease wanders a little, the way real paper does.
      const steps = 40;
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const wob = Math.sin(t * 17 + x0) * 0.6 + Math.sin(t * 41 + y0) * 0.3;
        const x = x0 + (x1 - x0) * t + ux * (off + wob);
        const y = y0 + (y1 - y0) * t + uy * (off + wob);
        i ? p.lineTo(x, y) : p.moveTo(x, y);
      }
      p.stroke();
    }
  };
  for (const fx of [0.25, 0.5, 0.75]) crease(W * fx, 0, W * fx + 2, H);
  crease(0, H / 2, W, H / 2 - 1.5);
  // Wear where folds cross.
  for (const fx of [0.25, 0.5, 0.75]) {
    const g = p.createRadialGradient(W * fx, H / 2, 0, W * fx, H / 2, 22);
    g.addColorStop(0, "rgba(90,60,30,0.16)");
    g.addColorStop(1, "rgba(90,60,30,0)");
    p.fillStyle = g;
    p.fillRect(W * fx - 24, H / 2 - 24, 48, 48);
  }
  // Foxing: small age spots.
  for (let i = 0; i < 26; i++) {
    const x = random() * W,
      y = random() * H,
      r = 2 + random() * 9;
    const g = p.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, "rgba(130,85,40,0.14)");
    g.addColorStop(0.7, "rgba(130,85,40,0.06)");
    g.addColorStop(1, "rgba(130,85,40,0)");
    p.fillStyle = g;
    p.fillRect(x - r, y - r, r * 2, r * 2);
  }
  return c.toDataURL("image/png");
}
