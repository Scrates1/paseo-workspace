# Paseo Workspace

**Paseo Workspace**（插件 ID：`paseo-workspace`，要求 **Paseo `>=0.20.2`**）将 **Try** 即时搜索/新建/生命周期管理与 **Task Tree** 父子 Agent 任务树融合为单一零依赖工作台插件。

**Paseo Workspace is a unified Paseo `>=0.20.2` workbench combining the Try search-is-create launcher, multi-device remote workspace creation, lifecycle stow/graduate tools, and a parent-child Agent Task Tree sidebar view.**

## 核心能力

- **一体化侧栏工作台（`Workspace` / `工作台`）**：
  - **任务树 / 工作区切换**：聚合跨工作区子 Agent 活跃态、权限等待、失败与未读提醒；支持 `task-tree.run` / `task-tree.verified` 回执验证与严格过滤隐私保护（隐藏子节点不泄露标题/计数/展开按钮，但仍否决过早完成）。
  - **懒加载速查抽屉（`速查`）**：折叠态零扫描、零 RPC；展开后权威解析当前宿主身份（`hosts.list().self.serverId`），支持多设备选机、快速打开/新建实验及一键跳转 `Try` 主屏与闲置收纳。
  - **原生偏好跟随与自定义覆盖**：自动跟随 Paseo 原生 `sidebar-view`（v8）与 `@paseo:app-settings`，自定义覆盖持久化在 `@paseo-task-tree:display-v1`（仅 `platform === "web"` 访问 WebStorage）。
- **Try 全键盘主面板、命令中心与 `/try`**：
  - 单框支持模糊搜索、新建带日期实验（`YYYY-MM-DD-*`）、Git 克隆 / PR 检出、`wt <repo> [topic]` 切独立 Worktree、转正（`Graduate`）、改名及无损收纳 / 回收站清理。
  - 支持多设备目标切换与带 nonce/回执认证的跨机远端创建，100% 兼容远端运行 `paseo-try` 的节点。

## 安装与迁移（要求 Paseo `>=0.20.2`）

> [!IMPORTANT]
> 本插件与旧版 `paseo-try` / `paseo-task-tree` 在常规运行中互斥。升级切换前请先在本机 Daemon 停用并移除旧版 `paseo-try` 与 `paseo-task-tree`，再安装 `paseo-workspace`。

```sh
paseo plugin install <paseo-workspace 目录>
```

安装后在左侧栏切换至 **工作台（Workspace）** 即可使用任务树、工作区与速查抽屉；也可从侧栏顶部的 **Try** 行、命令中心或 `/try <关键词>` 打开完整 Try 面板。

## 架构与验证

| 层 | 职责 |
| --- | --- |
| `shared/try-core/` | 零外部依赖的纯 TypeScript 内核（意图解析、模糊评分、路径/会话保护、生命周期、闲置评估、远端创建协议与 `isVerifiedUpstreamRemoteCreateAck` 校验）。 |
| `shared/contracts.ts`、`shared/settings.ts` | 共享 `try.*` RPC 契约与 `id: "try"` 设置定义。 |
| `server/`、`index.server.ts` | 磁盘、Git、Paseo Daemon 适配、远端创建钩子（`paseo-workspace-remote-pending.json`）与只读后台发现调度。 |
| `client/`、`index.client.tsx` | 跨端 UI（`WorkspaceSidebar`、`QuickDrawer`、`TryScreen`、`SettingsScreen`、`client/task-tree/*`）；所有 DOM / WebStorage / `keydown` 均收口至 `client/web.ts` 并由显式 `platform === "web"` 门控。 |
| `specs/` | `RemoteTryProtocol`、`Grouping`、`Tree` 三套可执行 TLA+ 形式规约（12 个破坏性变异守卫 + 3 套运行时 trace 一致性校验）。 |

```sh
export PATH="$HOME/.local/share/paseo-runtime/node/bin:$PATH"
REQUIRE_PASEO_COMPILER=1 npm test
node "${PASEO_RUNTIME_APP:-$HOME/.local/share/paseo-runtime/app}/node_modules/typescript/bin/tsc" -p tsconfig.json --noEmit
python3 -B scripts/check_code_health.py verify --repo . --config code-health.json
```

详细架构与不变量见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。
