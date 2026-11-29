# 虚拟 AI 研究所

一个可视化、可交互的多 agent 科研团队工作流，运行在 DeepSeek Harness 里。它把 Nature 论文 *The Virtual Lab of AI agents*（Swanson et al., 2025）的 AI 实验室架构搬到计算机科学与各子领域：主导师定方向，计划官排计划，工程师真写代码，审查官按 rubric 打分，四道闸门全过才算一轮通过，否则缺陷清单回灌重写。

- 包名 `dsh-plugin-virtual-lab`，版本 `1.0.0`，MIT
- 要求 DSH `>= 0.2.2-rc.3`（`package.json` 的 `engines.dsh`）
- **零第三方运行时依赖**：Host 半边只 import Node 内置模块与包内 `./lib/*`，Client 半边只用宿主提供的 `react`
- 所有执行都在使用者本机完成，没有外部服务

---

## 安装

**1. 本地目录（不发布也能用）**

把本目录打包发给对方，在 DSH 里 **插件 → 添加插件**，选择解包后的目录。

**2. 从 npm 安装**

```bash
npm i -g dsh-plugin-virtual-lab
```

或在目标 profile 里用 spec `dsh-plugin-virtual-lab@1.0.0` 安装。发布命令：

```bash
npm publish --access public      # 包名未被占用
```

**3. 插件市场（「插件 → 发现」一键装）**

DSH 的市场 `dshmarket` 的列表来自精选列表 [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin)，且**只允许安装该列表内的来源**。要进市场，去那个仓库提 PR 加一条（站点与市场自动收录，通常一天内）：

```yaml
- name: dsh-plugin-virtual-lab
  description: 多智能体虚拟研究所：主导师 / 计划官 / 工程师 / 审查官按四道闸门循环产出研究报告
  npm: dsh-plugin-virtual-lab
  repo: <你的仓库地址>
  tags: [multi-agent, workflow, research]
```

> 发布前请补两项本仓库尚缺、需你决定的信息：`author`（署名）与 `repository`（仓库地址）。

---

## 快速开始

在任意会话里让 agent 调用工具：

```text
virtual_lab({ action: "start", goal: "用自监督方法提升低光照目标检测的夜间召回率", domain: "computer-vision" })
```

`action` 共 7 个：

| action | 作用 | 关键参数 |
| --- | --- | --- |
| `start` | 启动一次运行，立即返回，后台继续 | `goal`（必填）、`domain`、`constraints`、`maxIterations` |
| `status` | 查看当前运行快照 | — |
| `approve` | 确认待处理的阶段闸门 | `note`、`wait` |
| `reject` | 驳回并带意见重做该步 | `corrections`（修改意见，实际应填，否则重做等于原样再来）、`note`、`wait` |
| `stop` | 终止运行 | `note` |
| `domains` | 列出 8 个领域模板 | — |
| `backfill` | 从已保存的运行重建缺失的知识库候选稿 | `runId` |

`approve` / `reject` 传 `wait: true` 会阻塞到下一次停靠或结束，默认立即返回。`start` 与 `approve` 都只返回一句话摘要，进度靠 `status` 或界面观察。

---

## 它做什么

13 个阶段的流水线（`lib/engine.js` 的 `PHASES`）：

1. **intake** —— 把原始目标收敛成可研究、可验收的研究问题
2. **direction** —— A 主导师产出方向、可量化成功判据与科学价值论证
3. **gate-direction** —— **阶段闸门 1**，等人确认或驳回
4. **roster** —— A 按领域自动拉起领域科学家，与固定席位组成团队
5. **plan** —— B 计划官产出阶段化计划、候选路线、指标与验收标准
6. **gate-plan** —— **阶段闸门 2**
7. **implement** —— C 工程师真写代码、真跑命令，报告实际结果
8. **critique** —— 科学批评者做对抗性挑刺
9. **verify** —— 运行该领域声明的真实执行闸门（测试、环境检查等）
10. **review** —— D 审查官按领域 rubric 逐项打 0–10 分，列缺陷与修复建议
11. **gate-loop** —— 四道闸门判定：通过则进 report，否则缺陷回灌 C 重写
12. **report** —— 汇总发现、局限、后续工作与产出文件
13. **done** —— 终态

终态取值：`passed` / `failed` / `stopped` / `error`。

---

## 角色

固定 5 个席位，加随领域变化的科学家（每个领域 3 位）。括号内是界面上的名字：

| 席位 | 界面名 | 职责 |
| --- | --- | --- |
| principal | Tutor | 定方向、定成功判据、组建团队、最终下结论、写报告 |
| planner | Plan | 把方向拆成阶段、路线、指标与验收标准 |
| coder | Coding | 真写代码、真跑命令、报告实际结果 |
| critic | Critic | 在正式审查前把最可能失败的点逼出来 |
| reviewer | Examinant | 按 rubric 打分、列缺陷、给通过/驳回判定 |
| scientist | 领域科学家 | 提供该领域特有的方法论视角，由 A 按领域拉起 |

每个 agent 按论文四要素定义：**Title / Expertise / Goal / Role**；会议按论文会议结构组织：**Agenda / Agenda questions / Agenda rules / Summaries / Contexts / Rounds**。

---

## 执行内核

混合式，按席位分配：

- **A / B / 批评者**走轻量 LLM 回合——快、便宜，只产出结构化文本
- **C / D**走真子 agent——有完整工具权限，能真的读写文件、跑命令、看输出

当前 profile 没有可用 subagent provider 时，C/D 会自动退化为轻量回合，并在界面与 `status` 里如实标注（`kernel.degraded`），不会假装跑了实验。运行计数分三类：`turns`（轻量回合）、`tasks`（子 agent 任务）、`execs`（命令执行）。

---

## 四道闸门

`evaluateGates` 逐条判定并分别记录，全部通过才放行：

| 闸门 | 判据 | 默认阈值 |
| --- | --- | --- |
| `rubric` | 加权 rubric 得分 | ≥ 75 / 100 |
| `critical` | 权重 ≥ 0.2 的维度各自下限 | ≥ 6 / 10 |
| `exec` | 领域声明的真实执行闸门 | 全部 exit 0 |
| `defects` | 无阻断级（blocker）缺陷 | 0 条 |

轮次用尽仍未通过时，默认带着未通过的闸门出报告并如实标记（`failOnExhausted=false`）。

---

## 领域模板

8 个，每个含 3 个领域科学家角色、工具链、公开数据集、带方向的评估指标、5 项 rubric（权重和为 1）与 2–3 条可执行闸门：

`general-cs`、`deep-learning`、`computer-vision`、`nlp`、`medical-ai`、`autonomous-driving`、`robotics`、`systems`

不指定 `domain` 时按研究目标里的关键词自动匹配。

---

## 界面

### 打开方式

- **右侧栏标签页 `WORKFLOW`**：从右侧栏打开；标签正文注册在 `sidebar.right.pane.tab`，guide 入口 id 为 `open`、标题「虚拟 AI 研究所」、order 40
- **对话内工具卡片**：跟随 `virtual_lab` 调用出现，卡片按钮进入横向控制台
- 有运行存在时，页面加载后会尝试自动打开右侧栏标签页（重试 2.2s / 6s / 12s）

### 横向控制台

画布 `viewBox 1180×700`，按手绘拓扑排列：

- **Tutor** 在左侧（r=142），84 条纵向展开的曲线汇入 **Plan**（r=48），再以 48 条曲线汇入 **Coding**（r=40）
- Coding → Critic → Examinant 位于同一圆周上（半径 190 的圆弧），Examinant 另有一条虚线回环指回 Coding 表示复审回路，并使用低饱和淡粉
- Examinant → **Report** 一路 24 条曲线
- Tutor 有多层同心圆、120 根刻度与 38 点确定性稀疏网络；其余角色 40 根刻度
- 每个角色有独立旋转环，周期 `62 + i×17` 秒，奇偶反向，**文字保持静止**
- 粒子仅在 `status === 'running'` 时存在：活动链路在宽画布下 112 个、窄画布 64 个；其它链路 18 / 10 个。粒子沿与绘制同一条曲线运动并带短拖尾
- Tutor 下方显示导师确定的研究课题（`direction.title`，可滚动换行）；Plan / Coding 显示最新简述

### 控制台布局

左列：当前阶段、轮次、执行计数（轻量回合 / 子 AGENT / 命令 / 评分）、各席位活动微型柱状图、人工闸门操作。中间：横向拓扑。右列：任务队列（PEND / ACTIVE / HOLD / DONE / ERR）与运行日志。底部：六个角色的**可展开完整输出**（含报告）、阶段·事件计数·运行 ID 遥测。

### 状态语义

待执行暗灰 → 运行中冷白/淡青脉冲 → 完成冷白稳定 → 异常低饱和暖色。等待人工确认时节点显示 `HOLD`。

### 动效约束

- 开启系统「减少动态效果」（`prefers-reduced-motion`）时不创建粒子动画，旋转环也停止
- 空闲时显示静态拓扑，不伪造执行活动
- `PR_DEBUG_OVERLAY` 固定为 `false`，框架浮层入口不启用（仅本地调试用）

### 实现方式

公开 API，无 hack：`ctx.sidebarRightTabs.register({id, kind, title, guide, keepMounted})` 声明标签类型 → `ctx.slots.register({name:'sidebar.right.pane.tab', key:id})` 挂正文 → `ctx.sidebarRight.openTab(kind)` 打开。`inject` 与 `package.json` 的 `dsh.client.inject` 里同时声明 `sidebarRightTabs` / `sidebarRight` 与 `@deepseek-ai/dsh-client-ui-sidebar-right`。

> **改了 `client.js` 必须 `Ctrl+Shift+R` 强制刷新**。普通刷新会命中缓存的旧 bundle，改动看起来完全没生效。

---

## 项目知识库

把项目自己的 Markdown 放在工作目录的 `.virtual-lab/wiki/`，可直接用 Obsidian 打开。

- 读取目录：`sources/`、`pages/`、`skills/`、`memory/`
- frontmatter 用单行字段和缩进列表：`id`、`title`、`type`、`scope`（项目根目录名）、`domain`、`status`、`revision`、`summary`、`conditions`、`sources`（项目相对证据路径）；多领域适用条件可加 `appliesToDomains`
- 每个角色在开会前检索至多 3 条相关条目注入上下文，并在事件流里记录 `knowledge` 事件；运行快照的 `knowledgeUsage` 记录实际提供的条目 ID 与修订
- 无 Wiki 时研究照常运行（检索直接返回空）

**候选稿**：有 Wiki 的项目在报告保存后，把每条 `report.findings` 写成 `inbox/<runId>/finding-00N.md`，`status: draft`、`evidenceStatus: pending`，附各轮的 reported / observed 证据与快照指针，等待人工复核。写入是"只创建、不覆盖"，重复补录会保留已有候选（包括人工编辑）。写入失败时可在同一项目调用 `virtual_lab({action:'backfill', runId:'vl-…'})` 重建；`backfill` 会校验运行 ID、快照路径未经链接、且快照属于当前项目。

**发布**：`lib/knowledge.js` 导出的 `publishWikiRevision` 供维护者把审阅后的草稿转正——新条目传 `expectedRevision: 0`；更新时须传 `currentFile`、`expectedRevision`、原文件 `expectedSha256`、`proposalFile`、`reviewer`。它做修订号与 SHA-256 双重冲突检测，冲突时返回 `revision-conflict` 而不覆盖。**该函数没有暴露成工具动作**，由维护者直接调用。

---

## 配置项

在 `cordis.patch.yml`（或插件配置界面）里可调。以下是 `index.js` 接受的键及默认值：

| 键 | 默认 | 含义 |
| --- | --- | --- |
| `subagentProvider` | `'spawn'` | 真子 agent 的 provider 名 |
| `subagentDelivery` | `'parent'` | 子 agent 结果投递方式；`'caller'` 在当前 provider 上会被拒，**不要改成重试**（会重复起子 agent） |
| `subagentTimeoutMs` | `1800000` | 单个真子 agent 任务的墙钟上限（30 分钟） |
| `maxIterations` | `4` | C↔D 循环轮次上限 |
| `rubricThreshold` | `75` | 加权评分闸门阈值（0–100） |
| `minItemScore` | `6` | 权重 ≥ `criticalWeight` 的维度各自最低分（0–10） |
| `execGatesRequired` | `true` | 执行闸门是否参与阻断 |
| `requireDirectionGate` / `requirePlanGate` | `true` | 两道人工阶段闸门开关 |
| `turnMaxTokens` | `12000` | 单个轻量回合的 token 上限 |
| `execTimeoutMs` | `180000` | 单条执行闸门的超时 |
| `maxStepsPerPump` | `250` | 单次后台推进的步数上限（防跑飞） |
| `maxRuns` | `24` | 内存中保留的运行数 |
| `exposeHttp` | `true` | 是否注册面板读取用的 HTTP 路由 |
| `llm` | `null` | `{ provider, model }`，覆盖轻量回合所用模型 |

`lib/engine.js` 里还有三个**引擎级默认值，无法从插件配置改**：`criticalWeight`（0.2）、`execGatesAllMustPass`（true）、`failOnExhausted`（false）。要改需改源码。

---

## HTTP 数据面

面板通过本机回环地址读取，前缀 `/virtual-lab/v1/api`：

| 路由 | 方法 | 用途 |
| --- | --- | --- |
| `/state?session=<id>` | GET | 当前运行快照；无 session 时回落到最近更新的运行 |
| `/history` | GET | 工作目录下已保存的运行摘要 |
| `/action` | POST | `{runId, action, note}`，执行 approve / reject / stop |

非回环 Host 直接 403。面板轮询节奏：运行中约 1.2 秒一次，空闲 5 秒一次，所以刷新页面不需要重启，但极短的阶段跃迁可能被跳过一拍。

---

## 持久化

运行快照写到工作目录的 `.virtual-lab/<runId>.json`，采用「临时文件 + 原子 rename」并带 EPERM/EACCES/EBUSY 退避重试；写盘失败只影响持久化，不会让研究失败。

---

## 已知限制

- **真实执行取决于本机环境。** 执行闸门跑的是各领域声明的那条通用命令；命令不存在或依赖缺失会如实记为未通过，不伪造。实测中 `python -m pytest` 曾在工作区跑到无关测试并 PASS，而 `ruff` / `pip check` 失败——这正是「通用命令」的局限。
- **执行闸门会在工作目录留下副产物**（如 `.pytest_cache/`、`__pycache__/`），需要在项目里自行清理或加 `.gitignore`。
- **C 的实现质量受当前模型与工具权限约束**，报告里的指标数值应以实际命令输出为准。
- **C 有过度扩展倾向**：提示词已收窄为「只做本轮最小可验证单元」，但真子 agent 仍可能自行加基线与审计，单轮耗时可达数分钟到十几分钟。
- **驳回会丢弃该步骤产物**（方向或计划），需重新推导。
- **轮次预算默认 4 轮**；用尽后默认带着未通过的闸门出报告并明确标注。
- **结构化输出可能被截断**：长 JSON 被 token 上限截断时，会在最后的安全元素边界截断并补全括号抢救已到达字段，并在事件流中记录；完全无法解析时该步退化为默认值并报错，不会静默。
- **重启插件会清空内存中的运行**（磁盘上的快照仍在，但不会自动恢复为活动运行）。
- **知识库发布未暴露为工具动作**，只提供库函数。

---

## 开发与测试

```bash
node --test test/domains.test.js     # 8  领域模板与关键词路由
node --test test/engine.test.js      # 20 状态机、闸门、循环、截断抢救、中文键兜底
node --test test/knowledge.test.js   # 14 知识库检索、候选稿、发布冲突检测
node --test test/visual.test.js      # 7  拓扑几何、节点状态、粒子数量
```

合计 **49 个用例**，全部不依赖 DSH 运行时。

分层：`lib/engine.js` 是与 DSH 无关的纯状态机；`lib/knowledge.js` 是文件系统层的知识库读写；`lib/domains.js` + `lib/domains.json` 是领域内容资产；`index.js` 只把引擎的三种副作用（轻量回合 / 真子 agent / 真实执行）接到 DSH 服务上；`client.js` 是浏览器侧渲染。

打包：`files` 已收敛为运行所需，`pnpm pack` 产出 17 个文件 / 约 112 KB，`_research`、`test`、内部计划文档都不入包。

---

## 许可

MIT，见 [LICENSE](LICENSE)。
