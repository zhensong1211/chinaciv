// Download prefecture boundaries (DataV) + ETOPO1 elevation samples (NOAA ERDDAP, via proxy).
import fs from "node:fs";
import path from "node:path";

const RAW = path.join(import.meta.dirname, "raw");
fs.mkdirSync(RAW, { recursive: true });

async function get(url, file, { proxy = false, tries = 3 } = {}) {
  const dest = path.join(RAW, file);
  if (fs.existsSync(dest) && fs.statSync(dest).size > 100) { console.log("cached", file); return; }
  for (let t = 1; t <= tries; t++) {
    try {
      const args = ["-sL", "--max-time", "300", "-o", dest, url];
      if (proxy) args.unshift("-x", "http://127.0.0.1:7890");
      const { execFileSync } = await import("node:child_process");
      execFileSync("curl", args, { stdio: "pipe" });
      if (fs.existsSync(dest) && fs.statSync(dest).size > 100) { console.log("ok", file, fs.statSync(dest).size); return; }
      throw new Error("empty");
    } catch (e) {
      console.log("retry", t, file, String(e).slice(0, 120));
      if (t === tries) throw e;
    }
  }
}

const prov = JSON.parse(fs.readFileSync(path.join(RAW, "100000_full.json"), "utf8"));
const codes = prov.features.map(f => f.properties.adcode).filter(c => /^\d{6}$/.test(String(c)));
// prefecture-level boundaries, 4 at a time
for (let i = 0; i < codes.length; i += 4) {
  await Promise.all(codes.slice(i, i + 4).map(c => get(`https://geo.datav.aliyun.com/areas_v3/bound/${c}_full.json`, `${c}_full.json`).catch(e => console.log("FAIL", c))));
}
// ETOPO1 elevation: lat 15..55, lon 70..138, every 5 arc-minutes (~9 km)
const url = "https://coastwatch.pfeg.noaa.gov/erddap/griddap/etopo180.csv?altitude%5B(15):5:(55)%5D%5B(70):5:(138)%5D";
await get(url, "etopo_china.csv", { proxy: true });
console.log("DONE");