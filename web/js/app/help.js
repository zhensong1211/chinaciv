// Keyboard & mouse cheat-sheet.
import { icon } from "../ui/icon.js";

const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || "");
const MOD = isMac ? "⌘" : "Ctrl";

const ROWS = [
  ["移动", [
    [["拖拽", "←↑→↓", "WASD"], "平移地图"],
    [["滚轮", "+", "–"], "放大 / 缩小"],
    [["双击"], "放大该位置"],
    [["双指"], "捏合缩放，拖动平移（触屏）"],
    [["小地图"], "点击或拖动跳转视野"],
  ]],
  ["探索", [
    [["点击城市"], "打开城市界面"],
    [["点击陆地"], "打开该省面板"],
    [["/", `${MOD} K`], "搜索城市与省份"],
    [["L", "Shift L"], "下一个 / 上一个透镜"],
    [["图例"], "悬停或拖动色带，只显示该区间"],
    [["R"], "显示 / 隐藏资源"],
  ]],
  ["面板", [
    [["?"], "打开本帮助"],
    [["Esc"], "依次关闭帮助、搜索、图鉴和面板"],
  ]],
];

export function initHelp() {
  const modal = document.getElementById("help");
  if (!modal) return { open() {}, close() {}, get isOpen() { return false; } };
  const card = modal.querySelector(".help-card");
  let restore = null;
  card.innerHTML = `
    <button class="icon-btn help-close" data-close aria-label="关闭帮助">${icon("close", "✕", { size: 13 })}</button>
    <h2 id="help-title">${icon("help", "?", { size: 22 })}<span>操作指南</span></h2>
    <div class="help-cols">${ROWS.map(([title, rows]) => `
      <section><h3>${title}</h3>${rows.map(([keys, what]) => `
        <div class="help-row"><span class="keys">${keys.map((k) => `<kbd>${k}</kbd>`).join("")}</span><span>${what}</span></div>`).join("")}
      </section>`).join("")}</div>
    <p class="help-foot">每个数字都可追溯到公开数据：打开<b>图鉴</b>查看数据来源。
      地址栏中的链接始终能重新打开当前视图。
      本项目为 karpathy「usaciv」的中国版复刻（MIT 协议），数据管线以 Node.js 运行，详见项目 README。</p>`;

  const close = () => {
    if (modal.hidden) return;
    modal.hidden = true;
    if (restore && document.contains(restore)) restore.focus();
    restore = null;
  };
  modal.addEventListener("click", (e) => {
    if (e.target === modal || e.target.closest("[data-close]")) close();
  });
  modal.addEventListener("keydown", (e) => {
    if (e.key !== "Tab") return;
    e.preventDefault(); // the only focusable control is the close button
    card.querySelector("[data-close]").focus();
  });

  return {
    open() {
      if (!modal.hidden) return;
      restore = document.activeElement;
      modal.hidden = false;
      card.querySelector("[data-close]").focus();
    },
    close,
    toggle() { modal.hidden ? this.open() : close(); },
    get isOpen() { return !modal.hidden; },
  };
}
