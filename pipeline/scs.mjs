// 生成南海诸岛插图数据（九段线＋海南岛＋主要群岛标注），独立小投影，输出 web/data/scs.json。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const __dir = path.dirname(fileURLToPath(import.meta.url));
const RAW = path.join(__dir, "raw");
const OUT = path.join(__dir, "..", "web", "data");
const j = JSON.parse(fs.readFileSync(path.join(RAW, "100000_full.json"), "utf8"));
const W = 176, H = 224;
const LON0 = 104, LON1 = 126, LAT0 = 24, LAT1 = 2;
const px = (lon) => (lon - LON0) / (LON1 - LON0) * W;
const py = (lat) => (LAT0 - lat) / (LAT0 - LAT1) * H;
const projRing = (ring) => ring.map(([lon, lat]) => [+px(lon).toFixed(2), +py(lat).toFixed(2)]);
const jd = j.features.find(f => String(f.properties.adcode) === "100000_JD");
const dashes = jd.geometry.coordinates.map(poly => poly.map(projRing));
const hn = j.features.find(f => String(f.properties.adcode) === "460000");
// 海南岛本岛：取面积最大的环。
let hainan = [];
let best = 0;
for (const poly of hn.geometry.coordinates) for (const ring of poly) {
  let a = 0; for (let i = 0; i < ring.length; i++) { const [x1, y1] = ring[i], [x2, y2] = ring[(i + 1) % ring.length]; a += x1 * y2 - x2 * y1; }
  if (Math.abs(a) > best) { best = Math.abs(a); hainan = projRing(ring); }
}
const islands = [
  { name: "东沙群岛", lon: 116.7, lat: 20.7 },
  { name: "西沙群岛", lon: 111.2, lat: 16.5 },
  { name: "中沙群岛", lon: 114.5, lat: 15.9 },
  { name: "南沙群岛", lon: 114.0, lat: 9.5 },
  { name: "黄岩岛", lon: 117.8, lat: 15.2 },
].map(o => ({ name: o.name, x: +px(o.lon).toFixed(2), y: +py(o.lat).toFixed(2) }));
fs.writeFileSync(path.join(OUT, "scs.json"), JSON.stringify({ width: W, height: H, dashes, hainan, islands, title: "南海诸岛" }));
console.log("scs.json", dashes.length, "段线，海南环", hainan.length, "点");