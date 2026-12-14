/* A scripted run through the map for tracing lag: open index.html?bench.
   It pans, pinches, scrolls and flies the way a reader would, and prints
   each part's average cost per frame, the frame rate and the worst frames. */
(async function runBench() {
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  const out = $("debug");
  out.style.whiteSpace = "pre";
  out.textContent = "bench: waiting for the map…";
  while (!countries || !printerReady) await wait(100);
  explore();
  await wait(2500);
  if (params.get("bench") === "film") return film();
  const rows = [];
  const snap = () => ({ parts: { ...prof.parts }, frames: prof.frames, long: prof.long, print: prof.print, prints: prof.prints, t: performance.now() });
  async function phase(name, ms, step) {
    const a = snap();
    prof.slow = {};
    const gaps = [];
    await new Promise((done) => {
      const t0 = performance.now();
      let last = t0;
      requestAnimationFrame(function run(now) {
        gaps.push(now - last);
        last = now;
        if (now - t0 >= ms) return done();
        step?.((now - t0) / ms, now);
        requestAnimationFrame(run);
      });
    });
    const b = snap();
    const n = Math.max(1, b.frames - a.frames);
    const drops = gaps.filter((g) => g > 25).length;
    const hitches = gaps.filter((g) => g > 50).length;
    const slow = Object.entries(prof.slow || {})
      .filter(([, ms]) => ms >= 8)
      .sort((x, y) => y[1] - x[1])
      .slice(0, 5)
      .map(([k, ms]) => k + " " + ms.toFixed(0))
      .join(", ");
    gaps.sort((x, y) => x - y);
    const parts = Object.keys(b.parts)
      .map((key) => key + " " + ((b.parts[key] - (a.parts[key] || 0)) / n).toFixed(1))
      .join(" ");
    rows.push(
      `${name}: ${Math.round((n * 1000) / (b.t - a.t))} fps · p95 ${gaps[Math.floor(gaps.length * 0.95)].toFixed(0)}ms · worst ${gaps[gaps.length - 1].toFixed(0)}ms · dropped ${Math.round((drops * 100) / gaps.length)}% · hitches ${hitches} · long tasks ${(b.long - a.long).toFixed(0)}ms · printed ${b.prints - a.prints} tiles, ${((b.print - a.print) / Math.max(1, b.prints - a.prints)).toFixed(0)}ms each | per frame: ${parts} | slowest: ${slow || "none"}`,
    );
    out.textContent = rows.join("\n");
    console.log(rows[rows.length - 1]);
  }
  const wheel = (dy, ctrlKey, point) => {
    const [x, y] = point;
    const box = canvas.getBoundingClientRect();
    canvas.dispatchEvent(
      new WheelEvent("wheel", { deltaY: dy, deltaMode: 0, ctrlKey, clientX: box.left + x, clientY: box.top + y, bubbles: true, cancelable: true }),
    );
  };
  const europe = () => transform.apply(projection([12, 48]));
  await phase("idle world", 2000);
  await phase("pan world", 3000, () => surface.call(zoom.translateBy, -5 / transform.k, 0));
  camera(0, 4, base, false);
  await wait(800);
  await phase("pinch in", 3000, () => wheel(-1.5, true, europe()));
  await phase("pan close", 4000, () => surface.call(zoom.translateBy, -6 / transform.k, -1 / transform.k));
  await phase("scroll out", 2000, () => wheel(9, false, [width / 2, height / 2]));
  const us = countries.find((c) => c.key === "united-states-of-america");
  await phase("fly to US", 2600, (f) => f === 0 || us === selected || focus(us));
  await phase("pan selected", 3000, () => surface.call(zoom.translateBy, 4 / transform.k, 1 / transform.k));
  let notch = 0;
  await phase("wheel notches", 2400, (f, now) => {
    if (now - notch > 160) {
      notch = now;
      wheel(-100, false, [width * 0.4, height * 0.5]);
    }
  });
  await phase("idle close", 2000);
  rows.push("done");
  out.textContent = rows.join("\n");

  // ?bench=film: a strip of pictures of the map taken while it zooms and
  // pans, to see with your own eyes whether anything blanks or pops.
  async function film() {
    const cols = 5,
      scale = 0.2;
    const fw = Math.round(width * scale),
      fh = Math.round(height * scale);
    const shots = [];
    const notes = [];
    const errors = [];
    addEventListener("error", (e) => errors.length < 5 && errors.push(String(e.message)));
    const take = (label) => {
      const c = document.createElement("canvas");
      c.width = fw;
      c.height = fh;
      const pen = c.getContext("2d");
      pen.fillStyle = "#8faaa2";
      pen.fillRect(0, 0, fw, fh);
      pen.drawImage(canvas, 0, 0, fw, fh);
      const m = new DOMMatrix(getComputedStyle(labelCanvas).transform === "none" ? undefined : getComputedStyle(labelCanvas).transform);
      pen.save();
      pen.scale(scale, scale);
      pen.transform(m.a, m.b, m.c, m.d, m.e, m.f);
      pen.drawImage(labelCanvas, 0, 0, width, height);
      pen.restore();
      pen.fillStyle = "#000";
      pen.font = "10px sans-serif";
      const v = tileCover;
      const line = label + ` k${(transform.k / base).toFixed(1)}` + (v ? ` z${v.z} e${v.exact} p${v.parent} n${v.none} t${v.size} f${v.flight}` : "");
      pen.font = "bold 15px sans-serif";
      pen.fillText(line, 3, fh - 5);
      notes.push(line);
      shots.push(c);
    };
    const run = (ms, every, step, name) =>
      new Promise((done) => {
        const t0 = performance.now();
        let lastShot = -1e9;
        requestAnimationFrame(function go(now) {
          const f = (now - t0) / ms;
          if (f >= 1) return done();
          step?.(f, now);
          if (now - lastShot >= every) {
            lastShot = now;
            take(name + " " + Math.round(now - t0));
          }
          requestAnimationFrame(go);
        });
      });
    const wheel = (dy, ctrlKey, x, y) => {
      const box = canvas.getBoundingClientRect();
      canvas.dispatchEvent(new WheelEvent("wheel", { deltaY: dy, deltaMode: 0, ctrlKey, clientX: box.left + x, clientY: box.top + y, bubbles: true, cancelable: true }));
    };
    camera(10, 48, base * 1.5, false);
    await wait(2500);
    await run(2400, 120, () => wheel(-2, true, width / 2, height / 2), "pinch");
    await run(900, 150, null, "rest");
    let notch = 0;
    await run(1800, 120, (f, now) => {
      if (now - notch > 200 && transform.k < base * 40) {
        notch = now;
        wheel(-100, false, width * 0.45, height * 0.5);
      }
    }, "wheel");
    await run(2400, 120, () => surface.call(zoom.translateBy, -7 / transform.k, -2 / transform.k), "pan");
    await run(600, 150, null, "rest");
    const sheet = document.createElement("canvas");
    sheet.width = cols * (fw + 2);
    sheet.height = Math.ceil(shots.length / cols) * (fh + 2);
    const pen = sheet.getContext("2d");
    shots.forEach((c, i) => pen.drawImage(c, (i % cols) * (fw + 2), Math.floor(i / cols) * (fh + 2)));
    const img = new Image();
    img.src = sheet.toDataURL();
    img.id = "film";
    img.style.cssText = "position:fixed;left:0;top:0;z-index:99999;background:#222;max-width:100vw";
    document.body.append(img);
    out.textContent = "film done " + shots.length + "\n" + notes.join("\n") + "\nerrors: " + errors.join(" | ");
  }
})();

