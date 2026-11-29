# 内部资料（不随包分发）

本目录是开发过程留下的侦察笔记与归档，**不包含在 npm 包里**（`package.json` 的 `files` 未收录）。

| 文件 | 状态 |
| --- | --- |
| `API-CHEATSHEET.md` | 早期对 DSH 公开 API 的排查结果（`ctx.llm.stream`、`ctx.subagents.startActivation`、`ctx.tools.register`、`ctx.subprocess.spawn`、`ctx.webServer.register` 等）。**内容基于当时版本，可能已过期**，写代码请以当前安装的源码与 Inspect 为准。 |
| `RIGHTBAR-API.md` | 右侧栏标签页注册 API 的排查（`ctx.sidebarRightTabs.register` + `sidebar.right.pane.tab` + `ctx.sidebarRight.openTab`）。当前实现仍按这份结论工作。 |
| `archive/2026-11-28-virtual-lab-context-wiki.md` | 项目知识库阶段的实施计划，功能已落地，留档备查。 |

当前权威文档是仓库根的 `README.md`。
