# dsh-omihompage

[![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![node: >=22.19](https://img.shields.io/badge/node-%3E%3D22.19-339933.svg)](package.json)
[![DSH: 0.2.3+](https://img.shields.io/badge/DSH-0.2.3%2B-6f42c1.svg)](package.json)

[English](README.md) | [简体中文](README.zh.md)

`dsh-omihompage` 是 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）的个人主页：侧边栏里的一个可组合卡片墙。它把每天要在本机查看的东西——会话、项目、工具用量、设备、存储、DSH 核心、技能与花费——与一整套 GitHub 工作台（账号、仓库、发布、搜索）放在同一面墙上。没有单独的设置页，也没有第二个入口：一切皆卡片。

卡片墙是模块化的：拖动排序、调整大小、更换图案/纹理/动效、按卡片调节文字大小；其它插件也可以通过一个小而完整的接口注册自己的卡片。手机与桌面的拖动方式一致：触摸屏上拖动手柄始终可见，按住手柄立即抬起卡片；按住卡片头部仍会先滚动墙，停住片刻才抬起卡片。

- **自由的卡片尺寸** — 编辑器列出卡片允许的每一种宽 × 高组合（最高 6 × 6），而不是五个固定形状；墙的列数按自身实测宽度决定：约每 210px 一列、1 至 6 列，宽屏承载更多、手机为两列。

## 安装

```bash
dsh plugin --profile web add dsh-omihompage
```

也可以把本仓库地址提供给一个 DSH 会话，让 Agent 完成安装。

**运行要求**：Node.js >= 22.19，DSH `0.2.3-alpha.2` 或更新版本。

## 卡片

内置十五张卡片：预览态给读数，点开是完整视图。

| 卡片 | 作用 |
| --- | --- |
| **Token 统计** | 余额、今日消费、每日走势与账户钱包 |
| **会话状态** | 运行中、等待介入、待查看的会话与快捷进入 |
| **项目** | 每个工作区的分支、改动数、领先/落后、最近提交与会话数 |
| **GitHub 账号** | 设备授权登录（无需在插件里填写密钥）、Client ID 配置、断开连接 |
| **GitHub 仓库** | 浏览仓库直到文本文件；新建仓库（介绍可由默认模型读取本地源码生成）；提交本地文本文件 |
| **GitHub 发布** | 发布版本——标签、标题、更新说明（可由 README 与最近提交 AI 整理）——附件直接从本机路径读取上传 |
| **GitHub 发现** | 搜索公开仓库与代码；阅读任意公开仓库的 Issues 与 Pull Requests |
| **插件审核** | 安装前在受限会话中审核插件源码 |
| **网络环境** | DSH 核心运行时的代理与 TLS 环境变量 |
| **设备状态** | CPU、内存、GPU/显存与磁盘 |
| **DSH 存储** | DSH 主目录体积、可清理量与旧日志清理 |
| **工具用量** | 调用次数、出错率、参数与输出体积、估算 token 与耗时，可按项目筛选 |
| **DSH 核心** | 上游提交与发布对比当前核心、主页插件版本号与一键更新 |
| **技能** | 浏览与管理已装技能，发现并安装社区技能 |
| **排查诊断** | 异常会话、工具报错聚合、模型失败原因、重复失败证据，以及会话只读诊断与原子修复 |
| **自动续轮** | 针对网络/服务端瞬时异常的可配置重试与自动续轮恢复 |
| **幽灵与空会话** | 分离统计空主会话与孤立子会话，支持安全二次确认清理 |
| **桌面维护** | 退出自动清理 `dsh-auth-*` Cookie、崩溃日志/备份保留份数管理与启动自动最大化 DSH 窗口（Windows） |

此外还内置了会话归档管理（保持原入口「设置 → 归档会话」：检索、筛选、预览、收藏、单条与批量恢复、按项目归档、日志诊断修复，以及会话右键菜单级联删除）与事件驱动的 DSH Desktop 退出维护（无需常驻后台进程，安全清理本地累积的 `dsh-auth-*` Cookie 与过期崩溃日志）。

### GitHub 细节

登录走 GitHub 的**设备授权**：注册一次 OAuth App（名称随意，勾选 Device Flow，主页 URL 填你自己的主页地址，例如 `https://github.com/<你的用户名>`），把公开的 Client ID 粘贴到账号卡片，点「登录 GitHub」，再到 `github.com/login/device` 输入插件显示的设备码即可。令牌由系统凭据库加密保存（Windows DPAPI / macOS 钥匙串）并自动续期，插件文件里不保存任何令牌。授权范围为 `repo` 与 `offline_access`。

写入是明确的：仓库表单与发布表单本身就是预览，表单显示什么，按钮就创建什么。发布附件从不复制或暂存，宿主直接从你给出的路径读取上传。面向模型的 `homepage` 工具对 GitHub 是**只读**的（报告账号与第一页仓库），并且默认关闭。

## 模型可调用工具

插件可以暴露一个 `homepage` 工具，让会话读取卡片墙上的数据（余额、环境、设备、DSH 发布、技能、项目、存储、运行时、GitHub 连接）。它**默认关闭**：因为它会读取本机，启用是在插件页上的一次明确选择（`exposeTool`）。`toolLanguage` 决定工具文本的语言（`auto` 跟随界面语言）。

## 拓展卡片

任何加载了客户端包的插件都可以通过 `globalThis.__DSH_HOMEPAGE__`（接口版本 `1`）注册卡片。卡片定义、`api` 对象、控件、动效与 Remote 端点见 **[docs/card-api.md](docs/card-api.md)**。

## 存储与占用

一个目录：`<DSH_HOME>/storages/dsh-omihompage/`（`DSH_HOME` 默认为 `~/.dsh`），保存卡片墙状态、余额账本、工具用量索引与审核历史；GitHub 的 Client ID 与草稿在其下的 `github/` 里，令牌本身只存在系统凭据库。

没有任何后台任务：每一次读数都在卡片打开或工具被调用时按需进行；隐藏的卡片不轮询，被另一张卡的展开页盖住的卡片也会停掉自己的定时器，直到重新可见。GitHub 工作台（以及它唯一的运行时依赖 `undici`，用于遵循代理环境）在第一次 GitHub 调用时才加载——不打开 GitHub 卡片的配置永远不会加载它。

## 零依赖，并且能扛住宿主更新

本包**没有任何硬依赖**。配置 schema 以防御性方式导入 `@deepseek-ai/schemastery`，缺失时回退到内置实现，因此即使宿主不提供该 peer，插件页的开关依然存在；`undici` 是可选代理加速器，没有它时 GitHub 请求走运行时自带的 `fetch`。`test/standalone.mjs` 会把依赖目录移开后加载整个宿主半部，以此证明这一点。

接口按职责拆分，宿主变化只需落在一处：

| 路径 | 负责 |
| --- | --- |
| `lib/index.js` | 挂载、服务接线、面向模型的工具 |
| `lib/host/endpoints.js` | 端点目录——服务对象与 typert 声明唯一的事实来源 |
| `lib/host/config-schema.js` | 配置 schema 及其零依赖回退 |
| `lib/host/{storage,ledger,environment,context,runtime,tool-copy}.js` | 各自一个主题 |
| `lib/host/{device,dsh,dsh-install,hygiene,projects,skills,skill-sources,tool-usage,audit,audit-runner,collector,actions}.js` | 各自一个探测器或一层 |
| `lib/host/github/` | GitHub 工作台：传输、凭据、登录、客户端、搜索、源码阅读、文案、草稿 |
| `lib/framework.part.js` + `lib/cards/*` | 客户端：卡片墙，然后一张卡片一个文件 |

每个宿主服务都通过 `service(ctx, name)` 惰性解析、允许缺失；`ctx.provide` 与 `ctx.inject` 有保护，客户端 `apply` 在使用槽位服务前会先检查。缺少某个服务只会失去对应功能，不会拖垮插件。

## 开发

```bash
npm install
npm run build          # 由 lib/framework.part.js + lib/cards/* 生成 lib/client.js
npm run check:build    # lib/client.js 过期时报错
npm test               # 宿主、卡片与冒烟测试，无需浏览器
```

- 一张卡片一个文件，放在 `lib/cards/`；以 `_` 开头的是共享片段。
- `lib/client.js` 是生成文件，不要手改。
- `lib/host/` 是宿主模块，`lib/host/github/` 是 GitHub 工作台。
- 所有用户可见文本都是双语的（`dict({ zh, en })`，两边键集合一致）。

## 许可证

- `dsh-omihompage`：MIT —— 见 [LICENSE](LICENSE)。
- `vendor/archive-manager`（`@michengai/dsh-archive-manager`）：Apache-2.0 —— 见 `vendor/archive-manager/LICENSE` 与 `vendor/archive-manager/MODIFICATIONS.md`。
