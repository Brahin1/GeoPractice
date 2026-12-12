/* Runs the map printer off the page, so the map stays smooth while tiles,
   provinces and rivers are prepared. */
importScripts("assets/d3.js", "assets/topojson.js", "art.js", "printer.js");
let supported = false;
try {
  supported =
    typeof OffscreenCanvas !== "undefined" &&
    !!new OffscreenCanvas(1, 1).getContext("2d") &&
    typeof Path2D !== "undefined";
} catch {}
if (!supported) postMessage({ type: "unsupported" });
else {
  const handle = createPrinter((message, transfer) => postMessage(message, transfer), true);
  onmessage = ({ data }) => handle(data);
}
