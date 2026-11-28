// Dev-only sweep: literal English text nodes / labels inside web/js templates.
import fs from "node:fs";
import path from "node:path";

const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
const files = walk("web/js").filter((f) => f.endsWith(".js"));
const TAGS = new Set("esc icon svg kbd br span div button path circle rect line poly polyline polygon text tspan g defs use mask clip filter stop linearGradient radialGradient pattern image foreignObject style script link meta html head body title table thead tbody tr td th ul ol li dl dt dd p h1 h2 h3 h4 h5 h6 b i em strong small sub sup code pre blockquote hr input select option label form fieldset legend textarea canvas video audio source track iframe object param embed map area figure figcaption main section article aside nav header footer address details summary dialog slot template noscript col colgroup caption ruby rt rp bdi bdo wbr ins del s u q cite dfn abbr time mark var samp output progress meter datalist optgroup menu menuitem a img".split(" "));
const hits = [];
for (const f of files) {
  const lines = fs.readFileSync(f, "utf8").split("\n");
  lines.forEach((ln, i) => {
    if (/^\s*(\/\/|\*|\/\*)/.test(ln)) return;
    const m = ln.match(/>[A-Za-z][A-Za-z0-9'’&;.,%+\/() -]{2,}</g);
    if (!m) return;
    for (const s of m) {
      const inner = s.slice(1, -1).trim();
      if (TAGS.has(inner.split(/[\s:(]/)[0])) continue;
      if (/[一-鿿]/.test(inner)) continue;
      hits.push(`${f}:${i + 1}  ${s}`);
    }
  });
}
console.log(hits.slice(0, 80).join("\n") || "CLEAN text nodes");