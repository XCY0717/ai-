# 折中费雷达 · Zhonghuan AI（上海双人租房 AI 选址 MVP）

> **在线体验（GitHub Pages 纯静态版，内置 504 组高德早高峰实测 + 707 个上海官方保租房）**：https://xcy0717.github.io/ai-/  
> **配套产品文档**：[正式产品 PRD (v1.0)](./docs/PRD_折中费雷达_v1.0.md) | [AI 产品经理面试作品集 Case Study](./docs/面试作品集_CaseStudy_折中费雷达.md)

基于「上海双人租房住中间更贵（折中费）× 黄金中环」洞察打造的交互式 AI 选址与公平分摊工具，采用**都市轨道图谱**设计语言与**「确定性优化引擎 + AI 交互层 + 真实数据管线」**混合架构。

## 核心架构

- `js/metro-data.js`：上海 8 大核心商务区 + 内环/黄金中环/外环共 64 个高频租房地铁站真实拓扑、分档基准月租、早高峰拥挤度与社区口碑知识库。
- `js/engine.js`：带换乘惩罚的 Dijkstra 路径规划、高德实测矩阵优先融合、真实房源聚合与 UGC 租金校准融合、精准写字楼接驳叠加、帕累托前沿与公平分摊算法。
- `js/ai-agent.js`：零配置内置中文语义约束解析 + 抗跳槽 What-If 推演，支持接入 DeepSeek / 通义千问 / OpenAI 兼容大模型 API。
- `js/map-viz.js` & `js/icons.js`：浅色建筑制图风 SVG 上海环线地图、帕累托散点图、3:4 编辑风 PNG 报告卡生成器与统一线性 SVG 图标库（全站 0 Emoji）。
- `server.js`：零依赖本地服务，提供静态托管、`/api/datasets`、高德 Web 服务代理（`/api/amap/geocode`、`/api/amap/transit`、`/api/amap/test`）、UGC 校准入库（`/api/rent/submit`）与 `/api/llm` 转发。

## 快速启动

双击 `启动Demo.bat`，或在终端运行：

```bash
node server.js
```

浏览器访问 `http://127.0.0.1:3080`。

---

## 接入真实高德地图 API

1. 前往高德开放平台（https://lbs.amap.com/）创建应用，添加 Key 时**务必选择「Web服务」类型**。
2. 复制 `.env.example` 为 `.env`，填入 `AMAP_KEY=你的Key`（也可以直接在网页右上角「数据与引擎」弹窗中填写并测试连通性）。
3. 运行离线批量拉取脚本，抓取工作日 08:30 早高峰真实公交地铁耗时、换乘次数与票价（支持断点续传与 QPS 限流）：

```bash
# 先预估请求次数（不消耗配额）
node scripts/fetch-amap-matrix.mjs --dry-run

# 拉取 64 站 × 8 大商务区（约 504 次请求，在免费日额度 5,000 次内轻松跑完）
node scripts/fetch-amap-matrix.mjs --mode=cbd --fetch-poi

# 全量 64 × 64 矩阵（支持中途暂停与断点续传）
node scripts/fetch-amap-matrix.mjs --mode=full
```

拉取完成后，数据自动保存在 `data/amap-transit-matrix.json` 与 `data/amap-poi-communities.json`，刷新网页即可自动生效。

---

## 更新真实房源租金数据

1. 准备公开导出的房源 CSV 或 JSON 明细表（字段参考 `data/sample-listings.csv`：`title, station_hint, district, lat, lng, layout, area_sqm, has_elevator, build_year, monthly_rent, source, listed_date`）。
2. 运行清洗与聚合脚本（自动执行 1.8km 经纬度最近地铁站归属、4 档品质自动分类、物理边界与 Tukey IQR 离群值剔除）：

```bash
node scripts/build-rent-dataset.mjs --input data/sample-listings.csv
```

生成的 `data/real-rent-snapshot.json` 会被服务端 `/api/datasets` 自动加载；同时用户在「折中费体检」中勾选匿名贡献的实付月租也会写入 `data/ugc-rent-reports.json` 并加权校准基准租金。
