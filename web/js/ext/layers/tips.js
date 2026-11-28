// Hover tooltips for the map-art layers (HTML strings; every data value is escaped). Each says where the number comes
// from and the caveat that matters for it (FAF values are model estimates; bases have no published headcount; the
// trade arc is a drawing aid; curated landmarks are an editorial pick).
import { esc, compact, int, pct } from "../../format.js";
import { FORT_KINDS, fortKind, WONDER_KINDS } from "../../render/art/sites.js";
import { MODE_STYLE } from "../../render/art/improvements.js";

const muted = (s) => `<span class="muted">${s}</span>`;
const num = (n, d = 1) => (n == null || !Number.isFinite(n) ? "–" : compact(n));
const sign = (x) => (x > 0 ? "+" : x < 0 ? "−" : "±");

function usd(n) {
  if (n == null || !Number.isFinite(n)) return "–";
  return `¥${compact(n)}`;
}

const HUB_NAME = { L: "大型枢纽", M: "中型枢纽", S: "小型枢纽", N: "非枢纽干线机场" };
const PORT_TYPE = { coastal: "沿海港口", great_lakes: "湖泊港口", inland: "内河港口" };

export const tips = {
  port(p, m) {
    const yr = p.year ?? "";
    const lines = [
      `<b>${esc(p.name)}</b> ${muted(`${esc(PORT_TYPE[p.type] || "港口")}，${esc(p.state || "")}`)}`,
      `吞吐量排名第 ${esc(p.rank)} · <b>${num(p.tons)}</b> 吨（${esc(yr)}）`,
    ];
    if (p.foreign != null || p.domestic != null) lines.push(`外贸 ${num(p.foreign)} · 内贸 ${num(p.domestic)}`);
    if (p.imports != null || p.exports != null) lines.push(`进口 ${num(p.imports)} · 出口 ${num(p.exports)}`);
    lines.push(muted("交通运输部主要港口数据；标注于港区中心（长河段港口为大致位置）。"));
    return lines.join("<br>");
  },
  airport(a) {
    const lines = [`<b>${esc(a.id)} · ${esc(a.name)}</b> ${muted(esc([a.city, a.state].filter(Boolean).join("，")))}`];
    lines.push(a.hub ? esc(HUB_NAME[a.hub] || a.hub) : "全货运机场（非主要客运机场）");
    if (a.enplanements != null) {
      let ch = "";
      if (a.enplanements_prev > 0) {
        const r = a.enplanements / a.enplanements_prev - 1;
        ch = `（较${a.year - 1}年 ${sign(r)}${Math.abs(r * 100).toFixed(1)}%）`;
      }
      lines.push(`${esc(a.year)}年登机 <b>${num(a.enplanements)}</b> 人次${ch}`);
    }
    if (a.cargo_lbs != null) lines.push(`全货运到货 ${num(a.cargo_lbs)} 磅`);
    lines.push(muted("民航局年度登机与货运数据。"));
    return lines.join("<br>");
  },
  fort(f, m) {
    const comp = m.data.military?.components?.find((c) => c.id === f.component);
    const name = comp?.name || FORT_KINDS[fortKind(f.component)]?.name || "军事设施";
    const tier = { major: "大型驻地", base: "驻地", site: "设施点" }[f.tier] || "";
    const status = { act: "", semi: " · 半现役", care: " · 留守状态" }[f.status] ?? "";
    const lines = [
      `<b>${esc(f.name)}</b> ${muted(esc(f.state || ""))}`,
      `${esc(name)}${f.joint ? " · 联合驻地" : ""} · ${esc(tier)}${esc(status)}`,
    ];
    if (f.area_km2 != null) lines.push(`占地 ${int(f.area_km2)} 平方公里`);
    lines.push(muted("仅公开信息：五大战区机关驻地等，按公开报道与合成模型标注；规模按占地面积示意，无分单位人数公开数据。"));
    return lines.join("<br>");
  },
  range(r, m) {
    const comp = m.data.military?.components?.find((c) => c.id === r.component);
    return [
      `<b>${esc(r.name)}</b> ${muted(esc(r.state || ""))}`,
      `军事管理区 · ${esc(comp?.name || "")} · ${int(r.area_km2)} 平方公里`,
      muted("仅公开信息：全国最大的 30 处军事管理区之一（公开报道/合成模型），按所覆盖的六边形格绘制。"),
    ].join("<br>");
  },
  wonder(x, m) {
    const k = WONDER_KINDS[x.kind]?.name || "奇观";
    const rule = m.data.wonders?.rules?.find((r) => r.id === x.rule);
    const mt = x.metrics || {};
    const lines = [`<b>${esc(x.name)}</b> ${muted(esc([x.state].filter(Boolean).join("")))}`];
    if (x.kind === "university") {
      lines.push(`${esc(k)} · 科研经费排名第 ${esc(x.rank)}`);
      if (mt.rd_usd != null) lines.push(`科研经费 ${usd(mt.rd_usd)}（${esc(mt.year)}年度）${mt.federal_usd != null ? `，财政拨款占 ${pct(mt.federal_usd / mt.rd_usd, 0)}` : ""}`);
      if (mt.enrollment != null) lines.push(`${int(mt.enrollment)} 名在校生（全年口径，${esc(mt.enrollment_year)}）`);
    } else if (x.curated) {
      lines.push(`${esc(k)} · 编辑精选（不参与数据排名）`);
      if (mt.visits != null) lines.push(`${num(mt.visits)} 人次游览（${esc(mt.year)}）`);
      if (mt.designated) lines.push(`${esc(mt.designated)}年列为国家级文化遗产`);
    } else {
      lines.push(`${esc(k)} · 游览人次排名第 ${esc(x.rank)}${mt.unit_type ? `（${esc(mt.unit_type === "National Park" ? "国家公园" : "其他保护地")}中）` : ""}`);
      if (mt.visits != null) lines.push(`<b>${num(mt.visits)}</b> 人次游览（${esc(mt.year)}）${mt.visits_of ? ` ${muted(`（${esc(mt.visits_of)}）`)}` : ""}`);
      if (mt.area_km2 != null) lines.push(`${int(mt.area_km2)} 平方公里`);
    }
    if (rule?.text) lines.push(muted(esc(rule.text)));
    return lines.join("<br>");
  },
  route(rt, m) {
    const r = rt.route;
    const t = m.data.trade || {};
    const a = rt.a?.short || rt.a?.name || r.a, b = rt.b?.short || rt.b?.name || r.b;
    const modes = Object.entries(r.modes || {}).filter(([, v]) => v >= 0.05).sort((p, q) => q[1] - p[1])
      .map(([k, v]) => `${esc(MODE_STYLE[k]?.label || k)} ${Math.round(v * 100)}%`).join(" · ");
    const com = t.commodities?.[r.top_commodity];
    const lines = [
      `<b>${esc(a)} ⇄ ${esc(b)}</b> ${muted(`贸易线路 #${esc(r.rank)}`)}`,
      `年货运额 <b>${usd(r.value_musd * 1e6)}</b>，货运量 ${num(r.tons_k * 1e3)} 吨（${esc(t.year ?? "")}年合成模型估算）`,
    ];
    if (modes) lines.push(modes);
    if (com) lines.push(`主要货类：${esc(com)}`);
    lines.push(muted("双向合计。以各区域最大城市间的弧线示意：货运数据记录起止地，而非实际路径。"));
    return lines.join("<br>");
  },
};
