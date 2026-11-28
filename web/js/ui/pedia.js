// The Almanac: what every number means and exactly where it comes from.
import { resolveTables } from "../terrain.js";
import { esc } from "../format.js";
import { parseHex, luminance } from "../color.js";
import { icon, glyph } from "./icon.js";

const COVER_ICON = { forest_deciduous: "l-forest", forest_evergreen: "l-forest", forest_mixed: "l-forest", cropland: "l-farmland", pasture: "l-farmland", urban: "l-developed" };
// Glyph colour that reads on a resource medallion (dark on light faces such as nuclear yellow or silver).
const inkOn = (hex) => {
  try { return /^#[0-9a-f]{6}$/i.test(hex || "") && luminance(parseHex(hex)) > 0.4 ? "#1c1710" : "#f8f0d8"; } catch { return "#f8f0d8"; }
};
const CATEGORY = { energy: "能源", mineral: "矿产", agri: "农业" };
// Page keys stay in English (main.js opens pages by key); these are the display names.
const PAGE_LABEL = { "About this map": "关于本图", Yields: "产出", States: "省级", Terrain: "地形", Lenses: "透镜", Resources: "资源", Sources: "数据来源" };

export function initPedia(data) {
  const modal = document.getElementById("pedia");
  const card = modal.querySelector(".modal-card");
  const nav = document.getElementById("pedia-nav");
  const body = document.getElementById("pedia-body");
  const srcName = (id) => data.sources?.find((s) => s.id === id)?.title || id || "";
  let restoreFocus = null;

  const h2 = (ic, fb, text) => `<h2>${icon(ic, fb, { size: 24 })}<span>${esc(text)}</span></h2>`;

  const pages = {
    "About this map": () => `
      ${h2("pedia", "📖", "关于本图")}
      <p>这是真实的中国，以策略游戏的方式绘制。没有虚构：每一格、每座城市与每个数字都来自公开数据，
      详见<i>数据来源</i>。</p>
      <h4>构建方式</h4>
      <p>全国陆地经等积投影后切分为 ${data.world.grid.cols}×${data.world.grid.rows} 个六边形格，
      每格对角约 ${data.world.grid.radius * 2} 公里。每格归属其中心点所在的省与地级单元。地形取自格内的高程采样。</p>
      <p><b>城市</b>取自公开城市名录（地级及以上城市与主要都市圈，人口口径参考七普与历年统计公报），
      置于其主城位置。城市数字覆盖整个辖区，而非仅建成区。</p>
      <h4>操作</h4>
      <p>拖动或方向键 / WASD 平移 · 滚轮、+/– 或双击缩放 · 点击城市或省份打开详情 ·
      / 或 ⌘K 搜索 · L 循环切换透镜 · R 显示或隐藏资源 · ? 查看全部快捷键 · Esc 关闭。</p>
      <p>地址栏始终保存当前视图的链接（透镜、选中与视角）；用<i>分享</i>复制链接或下载图片。</p>`,
    Yields: () => `
      ${h2("y-production", "⚙️", "产出")}
      <p>把文明式产出映射到真实指标。就业类产出统计<i>居住</i>在当地、从事该行业的居民
      （按居住地而非工作地）。<b>金币即 GDP</b>：年度产出，按工作发生地统计。</p>
      <table>${data.nation.yields.map((y) => `<tr><td class="ic" style="color:${esc(y.color)}">${glyph(y, 26)}</td><td><b style="color:${esc(y.color)}">${esc(y.label)}${y.key === "gold" ? "（GDP）" : ""}</b><br>${esc(y.description)}</td></tr>`).join("")}</table>
      <h4>宜居与住房</h4>
      <p>失业率 = 失业人数 ÷ 劳动力人口。租金 ÷ 收入 = 月租金中位数 × 12 ÷ 人均可支配收入中位数：
      粗略的可负担性信号，并非逐户负担率。</p>`,
    States: () => `
      ${h2("terrain", "🗺️", "省级")}
      <p>点击任意没有城市的陆地格即可打开其省份。省级数字来自与城市相同口径的省级总量与中位数
      （${esc(data.nation.vintage)}${data.nation.gdp_vintage ? `；GDP 来自 ${esc(data.nation.gdp_vintage)}` : ""}），
      并非各城市之和，因此农村地区也计入。</p>
      <p><b>排名</b>（如"第 3 / 34"）在图上全部省级单元间比较，1 为最大；未绘制的区域不参与排名。</p>
      <p>跨省的都市圈会列在其涉及的每个省之下，并显示整个都市圈的数字。</p>
      ${data.states ? "" : `<p class="muted">本数据版本缺少 states.json，省级面板仅显示名称与城市。</p>`}`,
    Terrain: () => {
      const t = data.w?.tables || resolveTables(data.world.tables);
      const hasCover = Array.isArray(data.world.cover);
      const row = (x) => `<tr><td class="nm">${x.color ? `<span class="swatch" style="background:${esc(x.color)}"></span>` : ""}${
        COVER_ICON[x.key] ? icon(COVER_ICON[x.key], "", { size: 15 }) + " " : ""}<b>${esc(x.name)}</b></td><td>${esc(x.rule || "")}</td></tr>`;
      return `
      ${h2("terrain", "🗺️", "地形")}
      <p>每格取格内公开地形高程采样的平均值。地貌由平均海拔与起伏（标准差）决定；
      晕渲来自与相邻格的高差，光源在西北方向。</p>
      <h4>${icon("l-forest", "🌲", { size: 16 })} 地表覆盖</h4>
      ${hasCover
        ? `<p>每格底色为其主导地表覆盖类型：格内陆地采样中占比最大的一类。
           小符号表示混合：树木随森林占比缩放，农田、芦苇、灌丛与草簇分别标记耕地、湿地、荒漠灌丛与草原。</p>
           <table>${t.cover.filter((x) => x.id > 0).map(row).join("")}</table>`
        : `<p class="muted">本数据版本暂无地表覆盖图层；陆地按海拔着色。</p>`}
      <h4>地貌</h4>
      <table>${t.relief.map(row).join("")}</table>
      <h4>${icon("r-hydro", "💧", { size: 16 })} 水域</h4>
      <table>${t.water.filter((x) => x.id > 0).map(row).join("")}</table>
      <h4>国界之外</h4>
      <p class="muted">境外陆地以淡雾绘制：仅作背景参照，不做详细映射。</p>`;
    },
    Lenses: () => `
      ${h2("layers", "▤", "透镜")}
      <p>透镜按单一指标为地图重新着色，基于地级单元数据（${esc(data.lenses.vintage)}）。每格采样 7 个点，
      某地级单元覆盖其中若干点，即视为覆盖该格相应比例。未被采样命中的小而密的单元（如直辖市核心城区）
      会并入其中心所在的格。收入与住宅均价按格内各单元的人口加权平均。</p>
      <p>图例显示各数值区间的格数。悬停或拖动图例，可在地图上仅显示该范围。</p>
      ${(data.lenses.groups || [{ id: null, name: "" }]).map((g) => {
        const ls = data.lenses.lenses.filter((l) => !g.id || l.group === g.id);
        if (!ls.length) return "";
        return `${g.name ? `<h3 class="grp">${icon(`g-${g.id}`, "", { size: 16 })} ${esc(g.name)}</h3>` : ""}${ls.map((l) => `
          <div class="lens-entry"><div class="le-ic">${glyph(l, 26)}</div><div>
          <h4>${esc(l.name)}</h4><p>${esc(l.description)}<br>
          <i class="le-ramp" style="background:linear-gradient(90deg, ${(l.ramp || []).map(esc).join(",")})"></i>
          <span class="muted">刻度：${l.scale === "log" ? "对数" : "线性"}，${l.domain[0].toLocaleString()}–${l.domain[1].toLocaleString()} ${esc(l.unit)}${
            l.higher_is === "good" ? " · 越高越好" : l.higher_is === "bad" ? " · 越高越差" : ""}${l.source ? " · " + esc(srcName(l.source)) : ""}</span></p></div></div>`).join("")}`;
      }).join("")}`,
    Resources: () => {
      const r = data.resources;
      if (!r?.types?.length) return `${h2("resources", "⛏️", "资源")}<p class="muted">本数据版本没有资源图层。</p>`;
      const count = new Map();
      for (const it of r.items || []) count.set(it.type, (count.get(it.type) || 0) + 1);
      const cats = [...new Set(r.types.map((t) => t.category || "other"))];
      return `
      ${h2("resources", "⛏️", "资源")}
      <p>资源把全国最大的电站、矿山与油气田标记在所在地块上。只显示达到规模的设施：
      各类型的门槛见其说明。缩小时每格只显示等级最高的资源；放大可见更多。按 <b>R</b> 显示或隐藏。</p>
      ${cats.map((c) => `<h4>${esc(CATEGORY[c] || c)}</h4><table class="res-table">
        <tr><th></th><th>类型</th><th>入选标准</th><th>数量</th></tr>
        ${r.types.filter((t) => (t.category || "other") === c).map((t) => `<tr>
          <td class="ic"><span class="res-ic" style="background:${esc(t.color || "#24384f")};color:${inkOn(t.color)}">${glyph(t, 20)}</span></td>
          <td class="nm"><b>${esc(t.name)}</b>${t.unit ? `<br><span class="muted">数值单位：${esc(t.unit)}</span>` : ""}</td>
          <td>${esc(t.description || "")}<br><span class="muted">数据来源：${esc(srcName(t.source))}</span></td>
          <td class="num">${count.get(t.id) || 0}</td></tr>`).join("")}</table>`).join("")}`;
    },
    Sources: () => `
      ${h2("pedia", "📖", "数据来源")}
      ${data.sources.map((s) => `
        <h4>${esc(s.title)}</h4>
        <p>${esc(s.description)}<br>
        <span class="muted">${esc(s.publisher)} · ${esc(s.license)}${s.vintage ? " · " + esc(s.vintage) : ""} ·
        <a href="${esc(s.homepage)}" target="_blank" rel="noopener">主页</a></span></p>
        <table>${(s.files || []).map((f) => `<tr><td><code>${esc(f.url)}</code></td><td class="muted" style="white-space:nowrap">${esc((f.retrieved || "").slice(0, 10))}<br>${((f.bytes || 0) / 1e6).toFixed(1)} MB</td></tr>`).join("")}</table>`).join("")}`,
  };

  const show = (name) => {
    if (!pages[name]) name = "About this map";
    body.innerHTML = pages[name]();
    body.scrollTop = 0;
    nav.querySelectorAll("button").forEach((b) => {
      const on = b.dataset.page === name;
      b.classList.toggle("active", on);
      b.setAttribute("aria-current", on ? "page" : "false");
    });
  };
  nav.innerHTML = `<div class="hd">图鉴</div>` + Object.keys(pages).map((p) => `<button data-page="${esc(p)}">${esc(PAGE_LABEL[p] || p)}</button>`).join("");
  nav.onclick = (e) => {
    const b = e.target.closest("button[data-page]");
    if (b) show(b.dataset.page);
  };
  const close = () => {
    if (modal.hidden) return;
    modal.hidden = true;
    if (restoreFocus && document.contains(restoreFocus)) restoreFocus.focus();
    restoreFocus = null;
  };
  modal.onclick = (e) => {
    if (e.target === modal || e.target.closest("[data-close]")) close();
  };
  // Keep Tab inside the dialog.
  modal.addEventListener("keydown", (e) => {
    if (e.key !== "Tab") return;
    const f = [...card.querySelectorAll("button, a[href], [tabindex]:not([tabindex='-1'])")].filter((x) => x.offsetParent);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });

  return {
    open(page = "About this map") {
      if (modal.hidden) restoreFocus = document.activeElement;
      show(page);
      modal.hidden = false;
      (nav.querySelector("button.active") || card.querySelector("[data-close]"))?.focus();
    },
    close,
    get isOpen() {
      return !modal.hidden;
    },
  };
}
