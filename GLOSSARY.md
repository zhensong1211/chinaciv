# 中国版 usaciv 复刻 · 翻译术语表与规则（内部工作文件）

本项目是 karpathy/usaciv 的中国版复刻。前端代码复用原 MIT 项目，需把**所有用户可见文本**译为中文。

## 硬性规则
1. 只翻译**用户可见字符串**：界面文字、按钮、标签、标题 title、aria-label、placeholder、提示 toast、tooltip、图鉴(pedia)正文、顾问(advisors)说明文字、图例、单位说明等。
2. **保留英文**：变量名、对象键名、函数名、CSS 类名、数据字段 key、透镜 id、import 路径、HTML 属性名、console 日志、代码注释（注释可不译）。
3. 透镜 id 已统一为：`heritage`(原 faith)、`culture_region`(原 faith_tradition)、`urban`(原 veterans)。代码中若仍见 `"faith"`/`"faith_tradition"`/`"veterans"` 作为透镜 id 或县级字段 key，改为对应新 id。`explorer.js` 的标签映射 key `faith_tradition`→`culture_region`、`veterans_pct`→`urban`。
4. 货币已由 format.js 统一为 `¥` 与 万/亿/万亿，**不要**在别处再写 `$`/`USD`/`dollars` 字样作为展示；遇到描述文字里的 "$" 改为 "元"/"人民币"。
5. 字体已统一为中文宋体，无需再改 font。
6. 国家/地理语境：United States/U.S./America → 中国/全国；state(s) → 省/省级；county/counties → 地级单元/地市；metro(s) → 城市/都市；Census/ACS/BEA/NOAA/USGS/EIA/FEMA/BLS/DMDC/OLDCC/MIRTA/NLCD 等美国机构 → 改为对应的中国来源表述（国家统计局、各省统计公报、七普、交通运输部、民航局、公开报道、合成模型等），不要保留美国机构名作为展示文字。
7. 军事内容**仅公开信息**：五大战区机关驻地、全国现役约 200 万、2025 国防预算约 1.784 万亿元。不得出现基地精确位置、部队番号、涉密设施。military 视图说明要体现"仅公开口径，无分省数据"。
8. 译文要自然、简洁、符合策略游戏图鉴口吻，避免翻译腔。专有名词用通用中文译名。
9. 不要改动逻辑、不要新增/删除功能、不要改 format.js / icons.js / world.js 的 isCapital 与 LABEL_FONT（已处理）。
10. 保持模板字符串 `${...}` 内的表达式不变，只译其外的文字与必要的中文量词。

## 核心术语
- yields 产出 / food 粮食 / production 产能 / gold 金币 / science 科技 / culture 文化
- lens 透镜 / lenses 透镜 / legend 图例 / resources 资源 / tile 地块 / hex 六边形格
- city 城市 / capital 首都 / state 省 / county 地级单元 / metro 城市
- City View 城市视图 / citizens 市民 / districts 区域 / advisors 顾问 / Almanac 图鉴
- population 人口 / employed 就业人口 / GDP 地区生产总值 / income 人均可支配收入 / rent 租金 / home value 住宅均价
- unemployment 失业率 / rent burden 租房负担 / growth 增长 / density 人口密度
- terrain 地形 / relief 地貌 / elevation 海拔 / cover 地表覆盖 / water 水域 / ocean 海洋 / coast 近海 / lake 湖泊
- flat 平原 / hills 丘陵 / mountains 山地 / peaks 高峰
- forest 森林 / cropland 耕地 / pasture 牧区 / grassland 草原 / scrub 荒漠灌丛 / wetland 湿地 / developed 建设用地 / urban 城镇 / barren 裸岩 / ice 冰雪
- wonders 奇观 / natural heritage 自然遗产 / university 大学 / landmark 文化遗产
- infrastructure 基础设施 / roads 公路 / rail 铁路 / ports 港口 / airports 机场
- trade 贸易 / freight 货运 / disasters 灾害 / military 军事
- Search 搜索 / Share 分享 / Help 帮助 / Minimap 小地图 / turn 回合
- National report 全国报告 / National yields 全国产出
- location quotient 区位熵 / badge 徽章 / specialty 特色
- workforce 职业 / age 年龄 / commute 通勤 / education 受教育程度 / nativity 籍贯
- Surveying the land… 正在勘测大地…
- per year 每年 / per resident 人均 / workers 从业人数 / people 人

## 顾问角色（advisors/index.js）
- economy 经济顾问 / commerce 贸易顾问 / energy 能源顾问 / knowledge 知识顾问 / people 人口顾问 / prosperity 繁荣顾问 / culture 文化顾问 / military 军事顾问 / land 土地顾问 / explorer 探索者
- role 头衔可意译，如 General→统帅、Keeper of Wonders→奇观守护者 等，保持游戏感。

## 省级简称
京 津 冀 晋 蒙 辽 吉 黑 沪 苏 浙 皖 闽 赣 鲁 豫 鄂 湘 粤 桂 琼 渝 川 黔 滇 藏 陕 甘 青 宁 新 台 港 澳