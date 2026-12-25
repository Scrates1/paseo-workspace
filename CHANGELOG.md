# Changelog

## Unreleased

## 0.1.0 - 2026-12-25

- 合并原 `paseo-try`（v0.2.0）与 `paseo-task-tree`（v0.1.0）为统一插件 **Paseo Workspace**（`paseo-workspace`，要求 Paseo `>=0.20.2`）。
- 侧栏「工作台」（`addSidebarView`）集成父子 Agent **任务树** / **工作区** 切换、按需懒加载的 **速查抽屉**（`QuickDrawer`）、`Try` 全屏入口与原生兼容的显示偏好菜单。
- `QuickDrawer` 通过 `usePaseo().hosts.list()` 权威解析本机 `self.serverId`（支持断线重连自动重探自愈），未就绪前零目录查询与零远端借用；跳屏统一执行 `view.dismiss()` → 卸载抽屉 → `openScreen({ screenId: "try", params })`。
- 完整保留 `try.*` RPC、`id: "try"` 设置及跨机远端创建线协议兼容（`paseo-try.remoteCreate`、`/__paseo_try_remote_create__`、`paseo-try:v1:`、`task-tree.run` / `task-tree.verified`），并在服务端 `workspace.create.before` 增设严格验证的 `isVerifiedUpstreamRemoteCreateAck` 防御性透传守卫。
- 将所有浏览器 DOM / `localStorage` / `keydown` 交互收口至 `client/web.ts`（显式 `platform === "web"` 门控，禁用 `Platform.OS`），并合入 `RemoteTryProtocol`、`Grouping`、`Tree` 三套 TLA+ 形式规约验证。

### 安装与迁移

- 迁移启用 `paseo-workspace` 前，请先在同台 Daemon 上停用或移除旧版 `paseo-try` 与 `paseo-task-tree`（避免重复注册槽位与钩子）。
- 要求目标设备运行 **Paseo `>=0.20.2`**，执行 `paseo plugin install <paseo-workspace 目录>` 安装。

### Unified Paseo Workspace

- Consolidates `paseo-try` and `paseo-task-tree` into a single Paseo `>=0.20.2` plugin (`paseo-workspace`).
- Provides an integrated Workspace sidebar view with Task Tree / Workspace toggle, lazy-mounted Quick Search drawer, Try full-screen launcher, and native-following display preferences.
- Preserves full wire-protocol compatibility with remote `paseo-try` hosts and enforces formal TLA+ verification across `RemoteTryProtocol`, `Grouping`, and `Tree`.
