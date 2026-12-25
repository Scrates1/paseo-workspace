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

1. `addScreen({ id: "try", title: m("title"), Component: TryScreen })`
2. `addSidebarHeaderItem({ id: "launcher", title: m("title"), Component: SidebarHeader })`
3. `addSidebarView({ id: "paseo-workspace", title: m("workspace"), Component: WorkspaceSidebar })`（`m("workspace")` 为本地化 `PluginMessage`；通过局部闭包注入 `openScreen: input => client.openScreen(input)`，零模块级可变单例）
4. `addSettingsScreen({ id: "settings", title: m("settings"), icon: "Settings", Component: SettingsScreen })`
5. `addCommandCenterItem`：`open`（global）、`graduate`（workspace）、`stow`（workspace）
6. `addSlashCommand`：`/try`（workspace）

## 3. 核心安全与并发不变量

- **I1 权威宿主身份与未就绪零泄漏**：`PluginSidebarViewProps` 不含 `host`。`useLocalHostIdentity` 异步调用 `paseo.hosts.list()` 获取 `self.serverId`（单调序号 + 卸载取消 + 在线主机签名变化自动重探自愈）。身份未 `ready` 时向 `useMultiHostCatalog`、`useHostLauncher`、`DevicePicker` 严格传 `hosts = []`, `targetHost = null`, `targetReady = false`，确保 `0` 次 `try.catalog.query` 与 `0` 次 `getPaseoClient`。
- **I2 无竞态跳屏与桌面端抽屉卸载**：从 `WorkspaceSidebar`（`Try` 快捷按钮）与 `QuickDrawer`（意图完成回调 / `🧹 N` 闲置收纳入口）触发跳屏时，严格按顺序执行 `view.dismiss?.()` → `onClose()`（卸载 `QuickDrawer` 清除陈旧目录态与 web `keydown` 监听）→ `openScreen({ screenId: "try", params })`（绝不直接对新建未入快照的 Agent 调 `view.navigation.openAgent`）。
- **I3 冻结跨机线协议与防御性 Ack 透传**：冻结 `paseo-try.remoteCreate`、`/__paseo_try_remote_create__`、`paseo-try:v1:`、`paseo-try:wt:v1:`、`[paseo-try:ERR_*]`、`~/.paseo-try-trash`、`task-tree.run` / `task-tree.verified`。`handleRemoteWorkspaceCreateBefore` 仅在 `isVerifiedUpstreamRemoteCreateAck(rawRequest) === true` 时透传 `undefined`，其余伪造/哨兵/带 `agent`/路径不匹配包一律落入 `parseRemoteCreateRequest` 严拒；未确认日志写入 `paseo-workspace-remote-pending.json`。
- **I4 显式 `platform` 门控与 DOM/JSX 隔离**：所有浏览器 API 收口至 `client/web.ts` 并严格要求 `platform === "web"`；`code-health.json` 禁用跨文件 DOM/`Platform.OS`，`tests/repo-hygiene.test.ts` 通过 TypeScript AST 审计拦截任意小写 HTML JSX 标签与 `className`/`onClick` 属性。
- **I5 三套可执行 TLA+ 形式规约**：`specs/spec-guard.json` 统一校核 `RemoteTryProtocol`（safety + liveness）、`Grouping`（safety）与 `Tree`（safety + liveness），共 12 个破坏性变异守卫与 3 条 PID 隔离的运行时 trace（`tests/{remote,tree,grouping}-spec-trace.test.ts`）。
