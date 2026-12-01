<div align="center">

<img src="icon.svg" width="64" alt="" />

<h1>虚拟 AI 研究所</h1>

<p><strong>DeepSeek Harness 的多智能体科研工作流</strong></p>
<p>从一个研究目标出发，由 AI 团队规划实验、执行验证、审查结果并交付报告。</p>

<a href="package.json"><img src="https://img.shields.io/badge/DSH-0.2.2--rc.3%2B-334155?style=flat-square" alt="需要 DSH 0.2.2-rc.3 或更高版本" /></a>
<a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-0f766e?style=flat-square" alt="MIT 许可证" /></a>

<a href="#安装">安装</a> · <a href="#快速开始">快速开始</a> · <a href="#工作流">工作流</a> · <a href="#openviking">OpenViking</a>

<br /><br />

<img src="docs/preview.svg" width="640" alt="虚拟实验室的工作流示意图，从导师、规划、实现与审查到最终报告" />

</div>

## 安装

需要 **DeepSeek Harness ≥ 0.2.2-rc.3**。克隆仓库后，在 DSH 中打开 **插件 → 添加插件**，选择克隆得到的 `dsh-AI-virtual-lab` 文件夹。

```bash
git clone https://github.com/GuoYHHH/dsh-AI-virtual-lab.git
```

## 快速开始

在 DSH 对话里请智能体使用虚拟实验室，并给出一个可验证的研究目标。

> 用虚拟实验室比较线性预热与固定学习率对小型图像分类任务早期验证损失的影响。

也可以指定 `virtual_lab` 调用：

```js
virtual_lab({
  action: "start",
  goal: "比较线性预热与固定学习率对小型图像分类任务早期验证损失的影响",
  domain: "deep-learning"
})
```

打开右侧 **WORKFLOW** 面板查看进度，确认研究方向与计划。也可通过 `status` 查看运行，或用 `approve`、`reject`、`stop` 控制流程。省略 `domain` 时，插件会根据目标匹配领域。

## 工作流

**研究目标 → 确认方向 → 确认计划 → 实现与审查 → 研究报告**

- **分工明确。** 导师定义研究问题和成功判据，规划者制定实验、基线和指标，工程师实现，批评者和审查者核查结果。
- **验收可追溯。** 宿主支持时，子智能体在任务目录内修改文件并运行验证命令。每轮检查加权评分、关键维度、实际执行和阻断缺陷，未通过的缺陷会反馈给下一轮。
- **按领域组织研究。** 内置通用计算机科学、深度学习、计算机视觉、自然语言处理、医疗 AI、自动驾驶、机器人和系统八套模板。

## OpenViking

远程论文库使用 OpenViking 索引研究卡片并进行语义检索，结合 SQLite 全文搜索查找候选论文。插件通过只读 API 获取论文证据，审查阶段可按发布版、修订和证据编号回读原文定位。 [OpenViking 项目](https://github.com/volcengine/OpenViking)

服务器发布版 `r002` 已完成 239 张研究卡片的索引，论文搜索和固定修订回读已验证。插件的远程检索集成待合入 `main`。

## 开发

在仓库根目录运行单元测试，无需启动 DSH。

```bash
node --test test/*.test.js
```

## 致谢与许可

多智能体协作设计受到 Swanson 等人在 *Nature* 发表的研究启发。 [The Virtual Lab，2025](https://www.nature.com/articles/s41586-025-09442-9)

本项目采用 [MIT 许可证](LICENSE)。
