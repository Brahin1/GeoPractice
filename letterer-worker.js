/* Letters the map's names off the page. The page works out where every name
   goes (that part is quick) and sends the list of strokes here; painting the
   text is the slow part on a laptop without a graphics chip, and done here it
   no longer holds up a pan or a pinch. */
let canvas = null,
  pen = null;
const fonts = [
  ["Fell", "assets/fonts/fell.woff2", {}],
  ["Fell", "assets/fonts/fell-italic.woff2", { style: "italic" }],
  ["FellSC", "assets/fonts/fell-sc.woff2", {}],
];
async function ready() {
  if (typeof OffscreenCanvas === "undefined" || !self.fonts || typeof FontFace === "undefined")
    throw new Error("unsupported");
  canvas = new OffscreenCanvas(1, 1);
  pen = canvas.getContext("2d");
  if (!pen || typeof canvas.transferToImageBitmap !== "function") throw new Error("unsupported");
  await Promise.all(
    fonts.map(async ([family, url, options]) => {
      const face = new FontFace(family, `url(${url})`, options);
      self.fonts.add(await face.load());
    }),
  );
}
const setters = [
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
function replay(ops) {
  for (let i = 0; i < ops.length; ) {
    const op = ops[i++];
    if (op < setters.length) {
      const value = ops[i++];
      if (op !== 1 || "letterSpacing" in pen) pen[setters[op]] = value;
      continue;
    }
    switch (op) {
      case 9:
        pen.fillText(ops[i++], ops[i++], ops[i++]);
        break;
      case 10:
        pen.strokeText(ops[i++], ops[i++], ops[i++]);
        break;
      case 11:
        pen.beginPath();
        break;
      case 12:
        pen.arc(ops[i++], ops[i++], ops[i++], ops[i++], ops[i++]);
        break;
      case 13:
        pen.lineTo(ops[i++], ops[i++]);
        break;
      case 14:
        pen.fill();
        break;
      case 15:
        pen.stroke();
        break;
      case 16:
        pen.save();
        break;
      case 17:
        pen.restore();
        break;
      default:
        throw new Error("unknown stroke " + op);
    }
  }
}
const starting = ready();
onmessage = async ({ data }) => {
  try {
    await starting;
  } catch (error) {
    postMessage({ type: "unsupported", reason: String(error.message || error) });
    return;
  }
  if (data.type === "hello") return postMessage({ type: "ready" });
  const { id, view, w, h, ratio, ops, slow } = data;
  const t0 = performance.now();
  const pw = Math.max(1, Math.round(w * ratio)),
    ph = Math.max(1, Math.round(h * ratio));
  if (canvas.width !== pw || canvas.height !== ph) {
    canvas.width = pw;
    canvas.height = ph;
  }
  pen.setTransform(ratio, 0, 0, ratio, 0, 0);
  pen.clearRect(0, 0, w, h);
  pen.save();
  replay(ops);
  pen.restore();
  // A test of a weak laptop (?lowend) slows the lettering by the same factor.
  if (slow > 1) {
    const until = t0 + (performance.now() - t0) * slow;
    while (performance.now() < until);
  }
  const bitmap = canvas.transferToImageBitmap();
  postMessage({ type: "drawn", id, view, bitmap }, [bitmap]);
};
