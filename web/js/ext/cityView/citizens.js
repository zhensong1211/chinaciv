// City View "Citizens" rows: the metro's people as rows of small figures (citizens.json, ACS 1-year).
//
//   citizensHtml(m, data) → HTML      the rows (placeholders for the figure canvases)
//   mountCitizens(host, m, data)       paints the figures and wires the hover / focus read-out
//
// Each row: N figures (workforce 20, ages 10, commute 10 from the file; education and origins 10, rounded here with
// the same largest-remainder method), a caption ("each figure ≈ 72K workers"), a read-out line that a hovered or
// focused figure fills ("1 in 7 workers in San Jose is an engineer, coder or scientist (US: 1 in 14)"), and a thin
// U.S. bar for comparison. A row Census left out is said so, never drawn as zeros.
import { esc, int, pct } from "../../format.js";
import { compact } from "./fmt.js";
import { CATEGORY_COLOR, figureCanvas, loadPainter } from "./figures.js";

const ROWS = [
  { id: "workforce", title: "职业构成", sub: "按职业划分", noun: ["从业者", "名从业者"], n: null },
  { id: "age", title: "年龄世代", sub: "按年龄划分", noun: ["居民", "名居民"], n: null },
  { id: "commute", title: "通勤方式", sub: "上班族如何通勤", noun: ["从业者", "名从业者"], n: null },
  { id: "education", title: "受教育程度", sub: "25岁及以上人口", noun: ["成年人", "名25岁以上成年人"], n: 10 },
  { id: "nativity", title: "籍贯来源", sub: "居民出生地", noun: ["居民", "名居民"], n: 10 },
];

// [singular verb phrase, plural verb phrase] per category, for "1 in 7 workers in X is …" / "7 in 10 … are …".
const PHRASE = {
  workforce: {
    executive: ["是企业高管或管理者", "是企业高管或管理者"],
    engineer: ["是工程师、程序员或科研人员", "是工程师、程序员或科研人员"],
    scholar: ["是教师、律师、文艺或传媒工作者", "是教师、律师、文艺或传媒工作者"],
    healer: ["从事医疗卫生工作", "从事医疗卫生工作"],
    service: ["从事餐饮、保洁、护理或安保服务", "从事餐饮、保洁、护理或安保服务"],
    clerk: ["从事销售或办公室工作", "从事销售或办公室工作"],
    farmer: ["从事农林牧渔", "从事农林牧渔"],
    builder: ["从事建筑、安装或维修", "从事建筑、安装或维修"],
    maker: ["在工厂、运输或仓储岗位工作", "在工厂、运输或仓储岗位工作"],
  },
  age: {
    child: ["是未成年人（18岁以下）", "是未成年人（18岁以下）"],
    young: ["是青年（18–34岁）", "是青年（18–34岁）"],
    midlife: ["是中年（35–64岁）", "是中年（35–64岁）"],
    elder: ["在65岁及以上", "在65岁及以上"],
  },
  commute: {
    drove_alone: ["独自驾车上班", "独自驾车上班"],
    carpool: ["拼车上班", "拼车上班"],
    transit: ["乘公共交通上班", "乘公共交通上班"],
    walk: ["步行上班", "步行上班"],
    other: ["骑车或乘出租车、摩托车等方式上班", "骑车或乘出租车、摩托车等方式上班"],
    home: ["居家办公", "居家办公"],
  },
  education: {
    less_than_hs: ["未完成高中学业", "未完成高中学业"],
    high_school: ["高中（或中专）毕业，未上大学", "高中（或中专）毕业，未上大学"],
    some_college: ["读过大专或本科未毕业", "读过大专或本科未毕业"],
    bachelors: ["拥有本科学历（无更高学位）", "拥有本科学历（无更高学位）"],
    graduate: ["拥有硕士、专业学位或博士学位", "拥有硕士、专业学位或博士学位"],
  },
  nativity: {
    born_in_state: ["出生在现居省份", "出生在现居省份"],
    other_state: ["出生在其他省份", "出生在其他省份"],
    native_abroad: ["出生在海外的中国籍居民", "出生在海外的中国籍居民"],
    foreign_born: ["出生在外国", "出生在外国"],
  },
};

// Short legend labels (the file's labels are long).
const SHORT = {
  workforce: { executive: "管理者", engineer: "工程技术", scholar: "文教艺术", healer: "医疗", service: "生活服务",
    clerk: "销售办公", farmer: "农林牧渔", builder: "建筑安装", maker: "制造运输" },
  age: { child: "18岁以下", young: "18–34岁", midlife: "35–64岁", elder: "65岁以上" },
  commute: { drove_alone: "独自驾车", carpool: "拼车", transit: "公共交通", walk: "步行", other: "骑行及其他", home: "居家办公" },
  education: { less_than_hs: "未读高中", high_school: "高中/中专", some_college: "大专", bachelors: "本科", graduate: "研究生" },
  nativity: { born_in_state: "本省出生", other_state: "外省出生", native_abroad: "海外出生", foreign_born: "外国出生" },
};

/** Largest-remainder rounding of counts into n figures (the pipeline's method, for rows without figures). */
export function largestRemainder(counts, keys, n) {
  const tot = keys.reduce((a, k) => a + (counts[k] || 0), 0);
  if (!(tot > 0)) return null;
  const raw = keys.map((k) => ((counts[k] || 0) / tot) * n);
  const out = raw.map(Math.floor);
  let left = n - out.reduce((a, v) => a + v, 0);
  const order = raw.map((v, j) => [v - Math.floor(v), j]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let k = 0; k < left; k++) out[order[k][1]]++;
  return Object.fromEntries(keys.map((k, j) => [k, out[j]]));
}

/** "每 7 人中约 1 人"、"每 10 人中约 3 人"、"不足千分之一"。 */
export function oneIn(share) {
  if (share == null || !Number.isFinite(share)) return null;
  if (share <= 0) return { text: "无人", plural: true };
  if (share < 0.001) return { text: "不足千分之一的人", plural: false };
  if (share >= 0.3) {
    const k = Math.round(share * 10);
    return k >= 10 ? { text: "几乎所有人", plural: true } : { text: `每 10 人中约 ${k} 人`, plural: k !== 1 };
  }
  const n = Math.round(1 / share);
  return { text: `每 ${int(n)} 人中约 1 人`, plural: false };
}

function sentence(rowId, key, share, natShare, cityName, noun) {
  const a = oneIn(share);
  if (!a) return "";
  const ph = PHRASE[rowId]?.[key] || ["属于这一群体", "属于这一群体"];
  const us = oneIn(natShare);
  return `在${cityName}的${noun[0]}中，${a.text}${a.plural ? ph[1] : ph[0]}${us ? `（全国：${us.text}）` : ""}`;
}

function rowModel(rowDef, row, nat, groups, figuresN) {
  const keys = (groups[rowDef.id] || []).map((g) => g.key);
  const n = figuresN[rowDef.id] ?? rowDef.n ?? 10;
  const figs = row.figures || largestRemainder(row.counts || {}, keys, n);
  const natFigs = nat?.figures || (nat ? largestRemainder(nat.counts || {}, keys, n) : null);
  return { keys, n, figs, natFigs };
}

// Specialists by row/key from the file (ratios from unrounded shares).
function specMap(city) {
  const m = new Map();
  for (const s of city?.specialists || []) m.set(`${s.row}|${s.key}`, s);
  return m;
}

/** The Citizens rows. data = citizens.json (or null / undefined while loading). */
export function citizensHtml(m, data) {
  const c = m.city;
  if (data === undefined) return `<p class="muted cv-note">正在加载市民构成…</p>`;
  if (!data || !data.cities) return `<p class="muted cv-note">暂无市民构成数据。</p>`;
  const row0 = data.cities[c.id];
  if (!row0) {
    return `<p class="muted cv-note">${esc(data.vintage || "七普")}数据未发布 ${esc(c.name)} 的市民分组表（小城市样本常被略去），因此这里没有市民小人。</p>`;
  }
  const nat = data.national || {};
  const groups = data.groups || {};
  const specs = specMap(row0);
  const label = Object.fromEntries(Object.entries(groups).map(([r, gs]) => [r, Object.fromEntries(gs.map((g) => [g.key, g.label]))]));

  // Headline: median age, degrees, foreign-born, and the "great person" call-out (the strongest specialist).
  const med = row0.age?.median, usMed = nat.age?.median;
  const ba = row0.education?.bachelors_plus, usBa = nat.education?.bachelors_plus;
  const fb = row0.nativity?.foreign_born ?? row0.nativity?.shares?.foreign_born;
  const usFb = nat.nativity?.foreign_born ?? nat.nativity?.shares?.foreign_born;
  const chip = (v, us, fmt, lbl, tip) => (v == null ? "" : `<div class="cv-cz-chip" title="${esc(tip)}"><b>${fmt(v)}</b><span>${esc(lbl)}</span>${us != null ? `<small>全国 ${fmt(us)}</small>` : ""}</div>`);
  const top = (row0.specialists || []).find((s) => s.ratio >= (data.rule?.specialist_high ?? 1.5));
  const topRow = ROWS.find((r) => r.id === top?.row);
  const great = top && topRow ? `<div class="cv-great" style="--fc:${esc(CATEGORY_COLOR[top.row]?.[top.key] || "#c9a45c")}">
      <span class="cv-great-fig" data-great="${esc(top.row)}|${esc(top.key)}" aria-hidden="true"></span>
      <div><small>杰出市民</small><b>${esc(label[top.row]?.[top.key] || top.key)}</b>
      <span>占本市${esc(topRow.noun[0])}的 ${pct(top.share, 1)}，全国为 ${pct(top.national, 1)}：是全国占比的 ${top.ratio.toFixed(1)} 倍。</span></div></div>` : "";

  const rows = ROWS.map((rd) => {
    const row = row0[rd.id];
    const head = `<div class="cv-cz-h"><b>${esc(rd.title)}</b><span>${esc(rd.sub)}</span></div>`;
    if (!row) {
      return `<div class="cv-cz-row missing" data-row="${rd.id}">${head}
        <p class="muted cv-note">${esc(data.vintage || "七普")}数据未发布 ${esc(c.name)} 的这张分组表，此行略去。</p></div>`;
    }
    const { keys, n, figs, natFigs } = rowModel(rd, row, nat[rd.id], groups, data.figures || {});
    if (!figs) return `<div class="cv-cz-row missing" data-row="${rd.id}">${head}<p class="muted cv-note">此行暂无人数数据。</p></div>`;
    const per = row.total / n;
    const cells = [];
    for (const k of keys) {
      for (let j = 0; j < (figs[k] || 0); j++) {
        const sp = specs.get(`${rd.id}|${k}`);
        const mark = sp ? (sp.ratio >= 1 ? "up" : "down") : "";
        // One tab stop per category (its first figure), not one per figure.
        cells.push(`<span class="cv-fig${mark ? ` ${mark}` : ""}" tabindex="${j ? -1 : 0}" role="img" data-k="${esc(k)}" aria-label="${esc(label[rd.id]?.[k] || k)}"></span>`);
      }
    }
    // Legend: every category, with its share, the U.S. share and a chevron for specialists. Categories that
    // round to no figure are still listed (greyed), so nothing silently disappears.
    const legend = keys.map((k) => {
      const sh = row.shares?.[k], us = nat[rd.id]?.shares?.[k];
      const sp = specs.get(`${rd.id}|${k}`);
      const chev = sp ? `<em class="${sp.ratio >= 1 ? "up" : "down"}" title="全国占比的 ${sp.ratio.toFixed(1)} 倍">${sp.ratio >= 1 ? "▲" : "▼"}</em>` : "";
      return `<span class="cv-cz-k${figs[k] ? "" : " zero"}" data-k="${esc(k)}" title="${esc(label[rd.id]?.[k] || k)}: ${sh != null ? pct(sh, 1) : "–"}${us != null ? `（全国 ${pct(us, 1)}）` : ""}${figs[k] ? "" : "。占比过小，未画小人。"}"><i style="background:${esc(CATEGORY_COLOR[rd.id]?.[k] || "#888")}"></i>${esc(SHORT[rd.id]?.[k] || k)} <small>${sh != null ? pct(sh, 0) : "–"}</small>${chev}</span>`;
    }).join("");
    // U.S. comparison bar (shares), aligned with the figures' order.
    const usBar = nat[rd.id]?.shares ? `<div class="cv-cz-us" title="全国构成，顺序相同"><span>全国</span><div>${keys.map((k) => {
      const s = nat[rd.id].shares[k] || 0;
      return s > 0 ? `<i style="flex:${s};background:${esc(CATEGORY_COLOR[rd.id]?.[k] || "#888")}" title="${esc(SHORT[rd.id]?.[k] || k)}：全国占 ${pct(s, 1)}"></i>` : "";
    }).join("")}</div></div>` : "";
    const cap = `每个小人 ≈ ${compact(per)} ${rd.noun[1]} · 共 ${compact(row.total)}${rd.n && !row.figures ? " · 此处取整" : ""}`;
    const extra = rd.id === "age" && med != null ? ` · 年龄中位数 ${med.toFixed(1)} 岁${usMed != null ? `（全国 ${usMed.toFixed(1)} 岁）` : ""}` : "";
    return `<div class="cv-cz-row" data-row="${rd.id}" style="--n:${n}">${head}
      <div class="cv-figs" role="group" aria-label="${esc(rd.title)}：${keys.filter((k) => figs[k]).map((k) => `${n} 人中 ${figs[k]} 人为${SHORT[rd.id]?.[k] || k}`).join("，")}">${cells.join("")}</div>
      ${usBar}
      <div class="cv-cz-out" aria-live="polite" data-default="${esc(cap + extra)}">${esc(cap + extra)}</div>
      <div class="cv-cz-legend">${legend}</div>
    </div>`;
  }).join("");

  const unreliable = row0.reliable === false
    ? `<p class="cv-warn">小城市样本：抽样调查在此误差较大，以下数字仅供参考。</p>` : "";
  return `
    <div class="cv-cz-top">
      ${chip(med, usMed, (v) => v.toFixed(1), "年龄中位数", "年龄中位数（七普/抽样调查）")}
      ${chip(ba, usBa, (v) => pct(v, 0), "本科及以上", "25岁以上人口中本科及以上学历占比（七普/抽样调查）")}
      ${chip(fb, usFb, (v) => pct(v, 0), "境外出生", "出生在国外的居民占比（七普/抽样调查）")}
    </div>
    ${great}
    ${unreliable}
    <div class="cv-cz${row0.reliable === false ? " unreliable" : ""}">${rows}</div>
    <p class="cv-note">${esc(data.vintage || "七普")}数据，合成模型整理。小人按最大余数法取整，保证每行合计一致；悬停或点按小人查看占比。▲▼ = 达到全国占比的 1.5 倍或不足 0.67 倍。通勤统计的是从业人数，而非全体居民。</p>`;
}

/** Paint the figure canvases and wire the read-outs. */
export function mountCitizens(host, m, data) {
  if (!host || !data?.cities?.[m.city.id]) return;
  const row0 = data.cities[m.city.id];
  const nat = data.national || {};
  const dpr = Math.min(3, Math.max(1, Math.round((devicePixelRatio || 1) * 2) / 2));
  const paintAll = () => {
    host.querySelectorAll(".cv-cz-row[data-row]").forEach((rowEl) => {
      const rid = rowEl.dataset.row;
      rowEl.querySelectorAll(".cv-fig").forEach((el) => {
        const src = figureCanvas(rid, el.dataset.k, 36, dpr);
        const cv = document.createElement("canvas");
        cv.width = src.width;
        cv.height = src.height;
        cv.getContext("2d").drawImage(src, 0, 0);
        el.replaceChildren(cv);
      });
    });
    const g = host.querySelector("[data-great]");
    if (g) {
      const [rid, k] = g.dataset.great.split("|");
      const src = figureCanvas(rid, k, 36, dpr);
      const cv = document.createElement("canvas");
      cv.width = src.width;
      cv.height = src.height;
      cv.getContext("2d").drawImage(src, 0, 0);
      g.replaceChildren(cv);
    }
  };
  paintAll();
  // Once the citizen painter (render/art/people.js) loads, repaint the figures.
  loadPainter().then(() => { if (host.isConnected) paintAll(); });

  host.querySelectorAll(".cv-cz-row[data-row]").forEach((rowEl) => {
    const rid = rowEl.dataset.row;
    const rd = ROWS.find((r) => r.id === rid);
    const row = row0[rid];
    const out = rowEl.querySelector(".cv-cz-out");
    if (!row || !out) return;
    const show = (k) => {
      rowEl.querySelectorAll("[data-k]").forEach((el) => el.classList.toggle("lit", el.dataset.k === k));
      rowEl.classList.toggle("focus", !!k);
      if (!k) {
        out.textContent = out.dataset.default;
        out.classList.remove("on");
        return;
      }
      const sh = row.shares?.[k], us = nat[rid]?.shares?.[k];
      out.innerHTML = `${esc(sentence(rid, k, sh, us, m.city.name, rd.noun))}<small>本市 ${sh != null ? pct(sh, 1) : "–"}${us != null ? ` · 全国 ${pct(us, 1)}` : ""}${row.counts?.[k] != null ? ` · 约${compact(row.counts[k])}人` : ""}</small>`;
      out.classList.add("on");
    };
    let pinned = null;
    rowEl.addEventListener("pointerover", (e) => {
      const el = e.target.closest("[data-k]");
      if (el && rowEl.contains(el)) show(el.dataset.k);
    });
    rowEl.addEventListener("pointerleave", () => show(pinned));
    rowEl.addEventListener("focusin", (e) => {
      const el = e.target.closest("[data-k]");
      if (el) show(el.dataset.k);
    });
    rowEl.addEventListener("focusout", () => show(pinned));
    // A tap pins the category (phones have no hover); another tap on it lets go.
    rowEl.addEventListener("click", (e) => {
      const el = e.target.closest("[data-k]");
      if (!el) return;
      pinned = pinned === el.dataset.k ? null : el.dataset.k;
      show(pinned);
    });
  });
}
