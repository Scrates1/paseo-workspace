# Paseo Workspace

**Paseo Workspace**（插件 ID：`paseo-workspace`，要求 **Paseo `>=0.20.2`**）将 **Try** 即时搜索/新建/生命周期管理与 **Task Tree** 父子 Agent 任务树融合为单一零依赖工作台插件。

**Paseo Workspace is a unified Paseo `>=0.20.2` workbench combining the Try search-is-create launcher, multi-device remote workspace creation, lifecycle stow/graduate tools, and a parent-child Agent Task Tree sidebar view.**

## 核心能力

- **工作台侧栏**以课题为单位展示主会话、跨主机子会话、派生工作树和无会话工作区。在「显示偏好」可切换为平面工作区列表。已结束且未置顶的课题沉到底部，默认折叠。
  - 正常跑完并把结果交回父会话的子会话不再触发「待查看」。根会话未读、父会话缺失或被筛选隐藏后独立显示的会话仍保留提醒。审批、错误和运行状态继续向上汇总。
  - 隐藏项不展示标题、详细计数和展开箭头。后台工作仍能阻止过早显示验证回执。原生筛选按需解析跨主机项目。
  - **懒加载速查抽屉（`速查`）**：折叠态零扫描、零 RPC；展开后权威解析当前宿主身份（`hosts.list().self.serverId`），支持多设备选机、快速打开/新建实验及一键跳转 `Try` 主屏与闲置收纳。
  - **原生偏好跟随与自定义覆盖**：自动跟随 Paseo 原生 `sidebar-view`（v8）与 `@paseo:app-settings`，自定义覆盖持久化在 `@paseo-task-tree:display-v1`（仅 `platform === "web"` 访问 WebStorage）。
- **输入框上方的课题进展胶囊**在有子任务、派生关系、执行标记或验证回执时出现。点击可看实时进度和变更、回主会话、切换会话或打开工作树。桌面端可以把同工作区的其他会话放在旁边分屏查看。
- **工作总控与清理看板**可从侧栏或命令中心打开。按主机和关键词筛选，查看待拍板、失败、运行、已结束和未提交变更，或只勾选空壳工作树。快捷清理只处理当前筛选内在线、未置顶、无活动、无已知变更且未受阻的闲置项。
- **Try 全键盘主面板、命令中心与 `/try`**：
  - 单框支持模糊搜索、新建带日期实验（`YYYY-MM-DD-*`）、Git 克隆 / PR 检出、`wt <repo> [topic]` 切独立 Worktree、转正（`Graduate`）、改名及无损收纳 / 回收站清理。
  - 支持多设备目标切换与带 nonce/回执认证的跨机远端创建，100% 兼容远端运行 `paseo-try` 的节点。

### 归档前请注意

可以单独归档一个派生工作树、归档整个课题，或从「已结束」分组和看板批量归档。共享工作区里有未选中的会话时，课题归档只关闭属于目标的会话。整块归档工作区会关闭其中的会话和终端。

**归档 Paseo 托管的临时工作树时，磁盘目录可能被删除。** 请先保存需要保留的文件。若宿主报告保留了目录，成功提示会显示数量。点击归档后，工作台会在宿主支持时复查没有变更行数的工作区，识别仅修改了二进制文件等情况。看板快捷清理会跳过含未提交改动的课题。手动归档有风险时可取消或确认，混合批次还可以仅归档干净项。离线目标会阻止执行。Try 的「收纳」是独立操作。

## 安装与迁移（要求 Paseo `>=0.20.2`）

> [!IMPORTANT]
> 本插件与旧版 `paseo-try` / `paseo-task-tree` 在常规运行中互斥。升级切换前请先在本机 Daemon 停用并移除旧版 `paseo-try` 与 `paseo-task-tree`，再安装 `paseo-workspace`。

```sh
paseo plugin install <paseo-workspace 目录>
```

安装后在左侧栏切换至 **工作台（Workspace）** 即可使用课题树、工作看板与速查抽屉；也可从侧栏顶部的 **Try** 行、命令中心或 `/try <关键词>` 打开完整 Try 面板。

## 架构与验证

| 层 | 职责 |
| --- | --- |
| `shared/try-core/` | 零外部依赖的纯 TypeScript 内核（意图解析、模糊评分、路径/会话保护、生命周期、闲置评估、远端创建协议与 `isVerifiedUpstreamRemoteCreateAck` 校验）。 |
| `shared/contracts.ts`、`shared/settings.ts` | 共享 `try.*` RPC 契约与 `id: "try"` 设置定义。 |
| `server/`、`index.server.ts` | 磁盘、Git、Paseo Daemon 适配、远端创建钩子（`paseo-workspace-remote-pending.json`）与只读后台发现调度。 |
| `client/`、`index.client.tsx` | 跨端 UI（`WorkspaceSidebar`、`BoardScreen`、`TopicProgressPill`、`QuickDrawer`、`TryScreen`、`SettingsScreen`、`client/task-tree/*`）；所有 DOM / WebStorage / `keydown` 均收口至 `client/web.ts` 并由显式 `platform === "web"` 门控。 |
| `specs/` | `RemoteTryProtocol`、`Grouping`、`Tree` 三套可执行 TLA+ 形式规约（12 个破坏性变异守卫 + 3 套运行时 trace 一致性校验）。 |

```sh
export PATH="$HOME/.local/share/paseo-runtime/node/bin:$PATH"
REQUIRE_PASEO_COMPILER=1 npm test
node "${PASEO_RUNTIME_APP:-$HOME/.local/share/paseo-runtime/app}/node_modules/typescript/bin/tsc" -p tsconfig.json --noEmit
python3 -B scripts/check_code_health.py verify --repo . --config code-health.json
```

详细架构与不变量见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。
