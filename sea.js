/* The sea, the sheet's paper margin and the desk beneath it, drawn by one
   WebGL fragment shader so that the water can move every frame for almost no
   cost. Land is painted on the 2D canvas above with transparent water. */
function createSea(canvas, paperTile) {
  const gl = canvas.getContext("webgl", {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    preserveDrawingBuffer: false,
    powerPreference: "low-power",
  });
  if (!gl) return null;
  const vertex = `
    attribute vec2 p;
    void main() { gl_Position = vec4(p, 0.0, 1.0); }`;
  const fragment = `
    #ifdef GL_FRAGMENT_PRECISION_HIGH
    precision highp float;
    #else
    precision mediump float;
    #endif
    uniform vec2 uRes;        // drawing buffer size
    uniform float uPx;        // css px per buffer px
    uniform vec4 uMap;        // map rectangle on screen, css px
    uniform vec4 uSheet;      // paper sheet rectangle on screen, css px
    uniform float uS;         // engraving scale, css px per pattern unit
    uniform vec2 uOff;        // engraving origin, wrapped
    uniform float uG;         // paper grain tile size, css px
    uniform vec2 uGOff;       // paper grain origin, wrapped
    uniform float uT;         // seconds
    uniform float uZoom;      // zoom relative to the world view
    uniform sampler2D uPaper;
    uniform sampler2D uNoise;
    uniform sampler2D uDist;  // distance to the nearest coast, map units / uRange
    uniform float uRange;
    const float P = 2048.0;
    const float TAU = 6.2831853;

    float noise(vec2 uv) { return texture2D(uNoise, uv).r; }

    float box(vec2 p, vec4 r) {
      vec2 c = 0.5 * (r.xy + r.zw);
      vec2 h = 0.5 * (r.zw - r.xy);
      vec2 d = abs(p - c) - h;
      return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
    }

    void main() {
      vec2 frag = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) * uPx;
      vec2 q = frag / uS + uOff;
      vec2 g = frag / uG + uGOff;
      vec4 grain = texture2D(uPaper, g);
      float mottle = noise(q / 512.0) * 0.6 + noise(q / 160.0 + 0.31) * 0.4;

      float edge = box(frag, uSheet);
      float deckle = (noise(q / 64.0) - 0.5) * 3.0;
      float sheet = 1.0 - smoothstep(-0.6, 0.6, edge + deckle);

      // Desk: dark walnut with long soft streaks.
      float streak = noise(vec2(q.x / 1024.0, q.y / 32.0));
      vec3 desk = mix(vec3(0.15, 0.115, 0.085), vec3(0.22, 0.17, 0.12), streak);
      float shadow = exp(-max(box(frag - vec2(5.0, 12.0), uSheet), 0.0) / 22.0);
      desk *= 1.0 - 0.55 * shadow;

      // Parchment margin with toned, slightly foxed edges.
      vec3 parchment = mix(vec3(0.925, 0.86, 0.72), vec3(0.89, 0.81, 0.65), mottle);
      parchment *= 1.0 - 0.22 * exp(edge / 26.0) - 0.08 * exp(edge / 7.0);

      // Water: a pale green-blue wash with watercolour mottling.
      vec3 water = mix(vec3(0.70, 0.79, 0.765), vec3(0.62, 0.735, 0.73), mottle);
      float lines = 0.0;
      if (uZoom < 400.0) {
        float swell = 2.2 * sin(TAU * (q.x * 3.0 / P) + uT * 0.21)
          + 1.3 * sin(TAU * (q.x * 7.0 / P) - uT * 0.33)
          + 0.6 * sin(TAU * (q.x * 19.0 / P + q.y * 2.0 / P) + uT * 0.52);
        float y = q.y + swell;
        float L = 8.0;
        float row = floor(y / L + 0.5);
        float d = abs(fract(y / L + 0.5) - 0.5) * L * uS;
        float ink = 1.0 - smoothstep(0.25, 1.05, d);
        float dash = noise(vec2((q.x + uT * 2.4 * (mod(row, 2.0) * 2.0 - 1.0)) / 256.0,
                                row * 37.0 / 256.0));
        ink *= smoothstep(0.40, 0.52, dash);
        lines = ink * (mod(row, 3.0) == 0.0 ? 0.13 : 0.24);
      }
      // Shore lining: ripples engraved parallel to every coast, drifting slowly
      // out to sea, over a calmer, paler band of shallow water.
      vec2 muv = (frag - uMap.xy) / (uMap.zw - uMap.xy);
      float kpx = (uMap.z - uMap.x) / 960.0;
      float dpx = texture2D(uDist, muv).r * uRange * kpx;
      float lining = 1.0 - smoothstep(4.0, 7.5, uZoom);
      float spacing = 6.5;
      float band = 5.0 * spacing;
      float near = (1.0 - smoothstep(band * 0.5, band * 1.1, dpx)) * lining;
      lines *= 1.0 - 0.75 * near;
      water = mix(water, vec3(0.80, 0.86, 0.81), near * 0.45);
      float n = dpx / spacing - uT * 0.06;
      float fr = fract(n);
      float dl = min(fr, 1.0 - fr) * spacing;
      // Each ring fainter than the one inside it, so the lining dies away
      // into open water instead of ending on a hard edge.
      float fall = 1.0 - smoothstep(0.0, band, dpx);
      float ring = (1.0 - smoothstep(0.2, 0.85, dl)) * fall * fall
        * smoothstep(1.0, 3.0, dpx) * lining;
      water = mix(water, vec3(0.17, 0.30, 0.36), lines);
      water = mix(water, vec3(0.24, 0.38, 0.40), ring * 0.65);
      // A slow breathing shimmer across the open sea.
      water += 0.018 * sin(uT * 0.4 + q.x * TAU * 2.0 / P + q.y * TAU * 3.0 / P);

      float inMap = 1.0 - smoothstep(-0.5, 0.5, box(frag, uMap));
      vec3 color = mix(parchment, water, inMap);
      color = mix(color, grain.rgb, grain.a * 0.85);
      color = mix(desk, color, sheet);
      gl_FragColor = vec4(color, 1.0);
    }`;
  function compile(type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
      throw new Error(gl.getShaderInfoLog(shader));
    return shader;
  }
  const program = gl.createProgram();
  gl.attachShader(program, compile(gl.VERTEX_SHADER, vertex));
  gl.attachShader(program, compile(gl.FRAGMENT_SHADER, fragment));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS))
    throw new Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const where = gl.getAttribLocation(program, "p");
  gl.enableVertexAttribArray(where);
  gl.vertexAttribPointer(where, 2, gl.FLOAT, false, 0, 0);
  const u = {};
  for (const name of ["uRes", "uPx", "uMap", "uSheet", "uS", "uOff", "uG", "uGOff", "uT", "uZoom", "uPaper", "uNoise", "uDist", "uRange"])
    u[name] = gl.getUniformLocation(program, name);

  function texture(unit, source) {
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return t;
  }
  texture(0, paperTile);
  texture(1, periodicNoise(256));
  gl.uniform1i(u.uPaper, 0);
  gl.uniform1i(u.uNoise, 1);
  // Until the coast distances arrive, every patch of sea counts as far out.
  const distance = gl.createTexture();
  gl.activeTexture(gl.TEXTURE2);
  gl.bindTexture(gl.TEXTURE_2D, distance);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, 1, 1, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, new Uint8Array([255]));
  for (const [key, value] of [
    [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
    [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
    [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
    [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
  ])
    gl.texParameteri(gl.TEXTURE_2D, key, value);
  gl.uniform1i(u.uDist, 2);
  gl.uniform1f(u.uRange, 32);

  const mod = (a, n) => ((a % n) + n) % n;
  let cssWidth = 1, cssHeight = 1;
  return {
    setDistance(data, w, h, range) {
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, distance);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, w, h, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, data);
      gl.uniform1f(u.uRange, range);
    },
    resize(width, height, ratio) {
      cssWidth = width;
      cssHeight = height;
      canvas.width = Math.max(1, Math.round(width * ratio));
      canvas.height = Math.max(1, Math.round(height * ratio));
      gl.viewport(0, 0, canvas.width, canvas.height);
    },
    // t: d3 zoom transform; zoom: k relative to world view; sheet: map units.
    render(t, zoom, seconds, mapSize, sheetPad) {
      const k = t.k;
      const s = 1.3 * Math.pow(k, 0.15);
      const grainSize = 512 * Math.pow(k, 0.16);
      gl.uniform2f(u.uRes, canvas.width, canvas.height);
      gl.uniform1f(u.uPx, cssWidth / canvas.width);
      gl.uniform4f(u.uMap, t.x, t.y, t.x + mapSize[0] * k, t.y + mapSize[1] * k);
      gl.uniform4f(
        u.uSheet,
        t.x - sheetPad * k,
        t.y - sheetPad * k,
        t.x + (mapSize[0] + sheetPad) * k,
        t.y + (mapSize[1] + sheetPad) * k,
      );
      gl.uniform1f(u.uS, s);
      gl.uniform2f(u.uOff, mod(-t.x / s, 2048), mod(-t.y / s, 2048));
      gl.uniform1f(u.uG, grainSize);
      gl.uniform2f(u.uGOff, mod(-t.x / grainSize, 1), mod(-t.y / grainSize, 1));
      gl.uniform1f(u.uT, seconds % 3600);
      gl.uniform1f(u.uZoom, zoom);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
  };
}

// Tileable value noise with a few octaves, packed in the red channel.
function periodicNoise(size) {
  const tile = document.createElement("canvas");
  tile.width = tile.height = size;
  const pen = tile.getContext("2d");
  let seed = 4111;
  const random = () =>
    (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
  const field = new Float32Array(size * size);
  let total = 0;
  for (const [cells, weight] of [[4, 0.5], [8, 0.25], [16, 0.14], [32, 0.08], [64, 0.03]]) {
    total += weight;
    const grid = Float32Array.from({ length: cells * cells }, random);
    const at = (x, y) => grid[(y % cells) * cells + (x % cells)];
    const step = size / cells;
    for (let y = 0; y < size; y++) {
      const gy = Math.floor(y / step), fy = y / step - gy;
      const sy = fy * fy * (3 - 2 * fy);
      for (let x = 0; x < size; x++) {
        const gx = Math.floor(x / step), fx = x / step - gx;
        const sx = fx * fx * (3 - 2 * fx);
        const top = at(gx, gy) * (1 - sx) + at(gx + 1, gy) * sx;
        const bottom = at(gx, gy + 1) * (1 - sx) + at(gx + 1, gy + 1) * sx;
        field[y * size + x] += (top * (1 - sy) + bottom * sy) * weight;
      }
    }
  }
  const pixels = pen.createImageData(size, size);
  field.forEach((v, i) => {
    const n = Math.max(0, Math.min(255, Math.round(((v / total - 0.5) * 1.9 + 0.5) * 255)));
    pixels.data.set([n, n, n, 255], 4 * i);
  });
  pen.putImageData(pixels, 0, 0);
  return tile;
}
