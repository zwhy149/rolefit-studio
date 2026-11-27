# RoleFit Studio（AI 原生 ATS 简历匹配、招聘链接提取与可核验精修工作台）

<p align="center">
  <img src="./docs/assets/social-cover.png" alt="RoleFit Studio Cover" width="840" />
</p>

<p align="center">
  <a href="./README.md">English Documentation</a> ·
  <a href="https://anna.partners">Anna AI OS 原生应用</a> ·
  <a href="./LICENSE">MIT 开源协议</a>
</p>

---

**RoleFit Studio** 是一款开源、隐私优先的 **多平台招聘链接提取、行级引用 ATS 简历匹配度评分、实时公司情报调研与真实经历驱动的 XYZ 要点精修工作台**。支持浏览器纯本地离线使用，同时原生接入 **Anna AI OS**（免配置第三方 API Key 即可调用云端 Executa 引擎、宿主大模型、实时网页搜索与跨端持久化存储）。

## 核心特性与数据核验机制

- **LinkedIn 与多平台招聘链接提取（`extract_job_posting` + 三级回退）**：原生解析 LinkedIn（`/jobs/view`、`?currentJobId=`、`/jobs/collections`、`/jobs/search`）、Greenhouse、Lever、Ashby、Workday 与企业官网 JSON-LD 职位数据，自动拦截登录墙并展示来源链接与核验时间戳。
- **行级引用四维 ATS 匹配度评分（0–100）**：硬技能同义词归一（45%）+ 必备/加分项分层权重（25%）+ Google XYZ 量化影响力诊断（20%）+ ATS 章节结构匹配（10%），每个命中或缺失技能均标注 `Resume L# ↔ JD L#` 行号出处。
- **零幻觉 AI 要点精修对比（`anna.llm.complete`）**：锚定具体简历行号改写被动句式，缺失指标保留 `[X%]` 显式核验槽位而非编造数据。
- **带编号引用的公司实时情报（`anna.web.search`）**：附带 `[1]`、`[2]` 可点击外部网页来源卡片；离线或无检索结果时明确标注为“仅基于 JD 文本结构推导”。
- **独立「数据与核验（Sources & Info）」面板**：透明披露当前会话的数据来源、检索引用链接、开源技能词库（`src/core/taxonomy.js`）及 Laszlo Bock Google XYZ 评分依据。

## 本地快速运行

```bash
git clone https://github.com/zwhy149/rolefit-studio.git
cd rolefit-studio
npm install
npm run build
npm test
```

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源。
