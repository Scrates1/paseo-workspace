# Paseo Workspace 技术架构与模块契约设计文档

> 版本：`v2.0` · 插件 ID：`paseo-workspace` · 目标基线：`Paseo >= 0.20.2` · 纯内核位置：`shared/try-core/`

**Paseo Workspace** 将 `paseo-try`（搜索即新建、多机远端创建、转正与无损收纳）与 `paseo-task-tree`（父子 Agent 任务树、跨工作区状态聚合、原生偏好跟随）整合为单一零依赖 Paseo `>=0.20.2` 插件。

## 1. 分层与编译边界契约

Paseo `0.20.2` 的 `compileDirectoryPlugin(dir, "0.20.2")` 严格隔离三区：

```text
shared/try-core/**            # 100% 零依赖纯 TS 内核（每文件 < 900 行，无 node:*/react/zod/@getpaseo）
  ├── remote-protocol.ts      # 跨机远端创建协议、Nonce 账本与 MultiHostLauncherMachine
  └── remote-ack-passthrough.ts # 独立纯校验器 isVerifiedUpstreamRemoteCreateAck
        │
        ▼
shared/{contracts,settings}.ts # Zod RPC 契约（try.*）与设置（id: "try"）
        │
   ┌────┴────┐
   ▼         ▼
server/** + index.server.ts   client/** + index.client.tsx
  ├── remote-create-hook.ts     ├── web.ts (唯一 DOM/WebStorage/keydown 出口，显式 platform === "web")
  ├── node-fs-git-adapter.ts    ├── use-local-host-identity.ts (权威 hosts.list().self.serverId 解析 + 自愈)
  ├── paseo-host-adapter.ts     ├── workspace-sidebar.tsx & quick-drawer.tsx (一体化侧栏工作台 + 懒挂载速查)
  └── sweeper-scheduler.ts      ├── task-tree/* (严格 TS 拆解：status/tree/catalog/preferences/row-model/UI)
                                └── try-screen.tsx / sidebar-header.tsx / settings-screen.tsx / ...
```

## 2. 客户端贡献项清单（`index.client.tsx`）

注册时依次记录每项返回的清理函数。正常卸载和注册中途抛错都会逆序撤销已成功的贡献项，最后解除语言绑定。单个清理函数失败也会继续撤销剩余项。

1. `addScreen` 注册 `try` 和 `board`，分别挂载 `TryScreen` 与 `BoardScreen`。
2. `addComposerPillItem` 注册 `topic-progress`。输入框通过 `TopicProgressPill` 打开模块级 `TopicProgressPopover`。
3. `addSidebarHeaderItem` 注册 `launcher`，包含工作看板和 Try 两行。独立的 `addSidebarView` 注册 `paseo-workspace`，通过闭包注入 `client.openScreen`。
4. `addSettingsScreen` 注册 `settings`。命令中心全局项为 `open`、`board`，工作区项为 `graduate`、`stow`。最后注册工作区命令 `/try`。

### 课题、提醒与导航

`useSidebarCollections` 按引用订阅工作区、项目和会话。侧栏、胶囊、浮层和看板通过 `buildTopicIndex` 投影相同的课题森林。看板和胶囊首屏只读取客户端快照。胶囊无内容时保留订阅，浮层单独订阅实时数据。同主机同工作区的会话使用 `paseo/agent` 的 `focused` 或 `beside` 位置。其他目标使用逐段编码的 `paseo://h/<host>/agent/<id>` 或 `paseo://h/<host>/workspace/<id>`。

树先按父引用连接，再按最小键断环。只有仍挂在有效父节点下且状态正常完结的 `finished` 未读子会话按已完成计算。父节点缺失或被过滤时，升为根的会话保留未读。隐藏子节点仅传递粗粒度活动和回执否决信号。

宿主把跨工作区的子会话视为驻留工作区的本地根。只有这类会话正常完结未读、父会话仍有效且本地没有其他待查看会话时，才消除工作区重复的 `attention`。同工作区子会话完结不会抵消终端等其他来源的提醒。多个课题共享根工作区时，各自汇总会话及派生树的状态，工作区归档中和无主后台忙碌仍会阻止显示已验证回执。平面工作区列表继续显示整个工作区的状态。

### 三种归档范围

`archive.ts` 在执行前用完整快照计算单工作树、整课题或批量计划。工作树快捷操作只针对选中的工作区。课题按真实父关系归属派生树，单凭相同项目不推断归属。独占工作区按子树优先顺序归档，共享工作区里的目标会话逐个按后序归档。有关联的目标共用失败边界，子步骤失败保留根入口。最多四组并行，同一主机串行。

看板的前三张统计卡分别对应「待拍板、失败与待查看」「正在推进」「已结束」三个分区，数量之和等于筛选后的课题总数。未提交变更单独计数，可以与前三组重叠。

批量勾选和快捷清理都只考虑筛选内的已结束课题。根工作区或派生工作树已置顶、涉及离线主机、归档被阻断时，仍可查看单卡操作，但不能批量勾选。快捷清理还会排除未提交变更。课题离开可选范围时立即移除勾选，切换主机或搜索词时取消确认。手动选择有风险时展示原生确认弹窗，侧栏与胶囊使用内联提示。

预检只在点击归档时执行。对计划整块归档且没有变更行数的工作区，最多并发四次调用宿主提供的 `refresh()`，通过 `gitRuntime.isDirty` 识别二进制等变更。宿主未提供该接口时沿用快照，调用失败或工作区消失时停止。快捷清理跳过复查发现有变更的整个课题。预检返回和用户确认时重新核对计划及指纹，覆盖整块归档包含的会话、待审批状态与具体增删行数，变化时停止。

**归档 Paseo 托管的临时工作树可能清理磁盘目录**。成功提示只按宿主回执中非空的 `directoryLeftBehind` 统计保留目录的工作区数量。工作区归档还会关闭会话及终端。这里使用宿主的归档接口，与 Try 生命周期的收纳、回收站和永久删除分开。

## 3. 核心安全与并发不变量

- **I1 权威宿主身份与未就绪零泄漏**：`PluginSidebarViewProps` 不含 `host`。`useLocalHostIdentity` 异步调用 `paseo.hosts.list()` 获取 `self.serverId`（单调序号 + 卸载取消 + 在线主机签名变化自动重探自愈）。身份未 `ready` 时向 `useMultiHostCatalog`、`useHostLauncher`、`DevicePicker` 严格传 `hosts = []`, `targetHost = null`, `targetReady = false`，确保 `0` 次 `try.catalog.query` 与 `0` 次 `getPaseoClient`。
- **I2 无竞态跳屏与桌面端抽屉卸载**：从 `WorkspaceSidebar`（工作看板与 Try 快捷按钮）与 `QuickDrawer`（意图完成回调 / `🧹 N` 闲置收纳入口）触发跳屏时，严格按顺序执行 `view.dismiss?.()` → `onClose()`（卸载 `QuickDrawer` 清除陈旧目录态与 web `keydown` 监听）→ `openScreen`（按目标打开 `board` 或 `try`）（绝不直接对新建未入快照的 Agent 调 `view.navigation.openAgent`）。
- **I3 冻结跨机线协议与防御性 Ack 透传**：冻结 `paseo-try.remoteCreate`、`/__paseo_try_remote_create__`、`paseo-try:v1:`、`paseo-try:wt:v1:`、`[paseo-try:ERR_*]`、`~/.paseo-try-trash`、`task-tree.run` / `task-tree.verified`。`handleRemoteWorkspaceCreateBefore` 仅在 `isVerifiedUpstreamRemoteCreateAck(rawRequest) === true` 时透传 `undefined`，其余伪造/哨兵/带 `agent`/路径不匹配包一律落入 `parseRemoteCreateRequest` 严拒；未确认日志写入 `paseo-workspace-remote-pending.json`。
- **I4 显式 `platform` 门控与 DOM/JSX 隔离**：所有浏览器 API 收口至 `client/web.ts` 并严格要求 `platform === "web"`；`code-health.json` 禁用跨文件 DOM/`Platform.OS`，`tests/repo-hygiene.test.ts` 通过 TypeScript AST 审计拦截任意小写 HTML JSX 标签与 `className`/`onClick` 属性。
- **I5 三套可执行 TLA+ 形式规约**：`specs/spec-guard.json` 统一校核 `RemoteTryProtocol`（safety + liveness）、`Grouping`（safety）与 `Tree`（safety + liveness），共 12 个破坏性变异守卫与 3 条 PID 隔离的运行时 trace（`tests/{remote,tree,grouping}-spec-trace.test.ts`）。
