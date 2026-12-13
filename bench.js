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
  const rows = [];
  const snap = () => ({ parts: { ...prof.parts }, frames: prof.frames, long: prof.long, print: prof.print, prints: prof.prints, t: performance.now() });
  async function phase(name, ms, step) {
    const a = snap();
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
    gaps.sort((x, y) => x - y);
    const parts = Object.keys(b.parts)
      .map((key) => key + " " + ((b.parts[key] - (a.parts[key] || 0)) / n).toFixed(1))
      .join(" ");
    rows.push(
      `${name}: ${Math.round((n * 1000) / (b.t - a.t))} fps · p95 ${gaps[Math.floor(gaps.length * 0.95)].toFixed(0)}ms · worst ${gaps[gaps.length - 1].toFixed(0)}ms · long tasks ${(b.long - a.long).toFixed(0)}ms · printed ${b.prints - a.prints} tiles, ${((b.print - a.print) / Math.max(1, b.prints - a.prints)).toFixed(0)}ms each | ${parts}`,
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
})();
