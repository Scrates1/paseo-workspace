import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createInMemoryReact, type HostProps } from "./in-memory-react.ts";
import { runtimeApp } from "./setup.ts";

const REPO_ROOT = join(fileURLToPath(import.meta.url), "..", "..");
const harness = createInMemoryReact();

let currentHosts: { serverId: string; label: string; status: "online" | "offline" | "connecting" }[] = [];
let listProjects: (host: string, args: unknown[]) => Promise<{ projects: { projectKey: string; projectId: string }[] }> =
  async () => ({ projects: [] });

const preModules: Record<string, Record<string, unknown>> = {
  react: harness.react,
  "react/jsx-runtime": harness.jsxRuntime,
  "use-sync-external-store/shim/with-selector": {
    useSyncExternalStoreWithSelector: harness.useSyncExternalStoreWithSelector,
  },
};
Object.assign(globalThis, { taskTreeUiModules: preModules });

const { loadEsbuild } = await import(
  join(runtimeApp, "node_modules/@getpaseo/server/dist/server/server/plugins/compiler-esbuild.js"),
);
const esbuild = loadEsbuild();

registerHooks({
  resolve(specifier, context, next) {
    const store = (globalThis as unknown as { taskTreeUiModules: Record<string, Record<string, unknown>> }).taskTreeUiModules;
    if (store[specifier]) {
      const code = Object.keys(store[specifier])
        .map(k => `export const ${k} = globalThis.taskTreeUiModules[${JSON.stringify(specifier)}].${k};`)
        .join("\n");
      return { url: "data:text/javascript," + encodeURIComponent(code), shortCircuit: true };
    }
    return next(specifier, context);
  },
  load(url, context, next) {
    if (!url.endsWith(".tsx")) return next(url, context);
    const result = esbuild.transformSync(readFileSync(fileURLToPath(url), "utf8"), {
      loader: "tsx",
      jsx: "automatic",
      format: "esm",
    });
    return { format: "module", source: result.code, shortCircuit: true };
  },
});

// Load Paseo runtime's REAL client-state.js (which imports ./query.js and ./shallow.js) completely in memory!
const clientStateUrl = pathToFileURL(
  join(runtimeApp, "node_modules/@getpaseo/plugin/dist/client/client-state.js"),
).href;
const realClientState = (await import(clientStateUrl)) as Record<string, unknown>;

const borrowedHosts: string[] = [];
let rpcHookCalls = 0;
const sdkModule: Record<string, unknown> = {
  ...realClientState,
  useHosts: () => currentHosts,
  getPaseoClient: (host: string) => {
    borrowedHosts.push(host);
    return { projects: { list: (...args: unknown[]) => listProjects(host, args) } };
  },
  usePaseo: () => ({ hosts: { list: async () => ({ self: { serverId: "host", label: "书房" } }) } }),
  useSettings: () => ({ status: "loading", saving: false, saveError: null, save: async () => false }),
  useRpc: () => {
    rpcHookCalls++;
    return async () => { throw new Error("unexpected rpc"); };
  },
  defineTranslations: (def: { resources: { en: Record<string, string>; "zh-CN": Record<string, string> } }) => ({
    ...def,
    message: (key: string) => def.resources.en[key],
  }),
  useTranslation: (def: { resources: { en: Record<string, string>; "zh-CN": Record<string, string> } }) => ({
    locale: "zh-CN",
    t: (key: string) => def.resources["zh-CN"][key] ?? def.resources.en[key],
  }),
};

preModules["@getpaseo/plugin/client"] = sdkModule;
preModules["react-native"] = { View: "View", Text: "Text", Pressable: "Pressable", ScrollView: "ScrollView" };
const Modal = Object.assign((p: HostProps) => harness.jsxRuntime.jsx("Modal", p), { Content: "Modal.Content" });
preModules["@getpaseo/plugin/client/ui"] = {
  Modal,
  ScrollView: "ScrollView",
  TextInput: "TextInput",
  Icon: "Icon", SidebarRow: "SidebarRow",
  useToast: () => ({ show() {} }),
};

const { WorkspaceSidebar } = await import("../client/workspace-sidebar.tsx");
const PluginClientStateProvider = realClientState.PluginClientStateProvider as (props: HostProps) => unknown;
const useAgents = realClientState.useAgents as () => readonly unknown[];

interface Ref {
  readonly key: string;
  readonly id: string;
  readonly hostId: string;
}

const makeRef = (key: string, hostId = "host"): Ref => Object.freeze({ key, id: key, hostId });

test("Task Tree UI preserves stable refs, live folding/receipts, native preference follow, shared keys, group ordering, privacy, storage fallback, and full cleanup without .cache", async () => {
  assert.equal(existsSync(join(REPO_ROOT, ".cache")), false);

  const [root, child, leaf, ws] = ["root", "child", "leaf", "ws"].map(k => makeRef(k));
  interface Snapshot {
    projects: { ref: Ref; hostId: string; displayName: string }[];
    workspaces: Record<string, unknown>[];
    agents: Record<string, unknown>[];
  }

  let snapshot: Snapshot = {
    projects: [],
    workspaces: [{ ref: ws, name: "示例", indicator: "done" }],
    agents: [
      { ref: root, title: "发布准备", workspace: ws, status: "idle", attentionReason: "finished" },
      { ref: child, title: "检查", parentAgent: root, workspace: makeRef("other"), status: "idle" },
      { ref: leaf, title: "构建", parentAgent: child, status: "running" },
    ],
  };

  const listeners = new Set<() => void>();
  const source = {
    subscribe: (fn: () => void) => {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
    getSnapshot: () => snapshot,
    getAgent: (r: Ref) => snapshot.agents.find(a => a.ref === r) ?? null,
    getWorkspace: (r: Ref) => snapshot.workspaces.find(w => w.ref === r) ?? null,
    getProject: (r: Ref) => snapshot.projects.find(p => p.ref === r) ?? null,
  };

  let opened: unknown;
  let firstRefs: readonly unknown[] | undefined;
  function Probe() {
    const refs = useAgents();
    firstRefs ??= refs;
    assert.equal(firstRefs, refs, "useAgents() must return referentially stable array across unchanged membership");
    return null;
  }

  const baseView = {
    active: { agent: leaf, workspace: ws },
    navigation: {
      openAgent: (r: unknown) => { opened = r; },
      openWorkspace: (r: unknown) => { opened = r; },
    },
    dismiss() {},
    openScreen() {},
    theme: {
      colors: {
        surface0: "#111",
        surface1: "#222",
        surface2: "#333",
        border: "#444",
        foreground: "#eee",
        foregroundMuted: "#aaa",
        accent: "#96c",
        accentForeground: "#fff",
        statusSuccess: "#0a0",
        statusWarning: "#fa0",
        statusDanger: "#f00",
      },
    },
  };

  const h = harness.react.createElement;
  let ui = harness.mount(() =>
    h(
      PluginClientStateProvider as never,
      { source },
      h(Probe as never, null),
      h(WorkspaceSidebar as never, baseView),
    ),
  );
  await ui.settle();

  const read = () => ui.readText();
  const button = (prefix: string) => ui.findButtonPrefix(prefix);
  const click = async (prefix: string) => {
    const target = button(prefix);
    assert.ok(target, `missing button prefix '${prefix}' in ${read()}`);
    (target.props.onPress as () => void)();
    ui.render();
    await ui.settle();
  };
  const updateLeaf = async (patch: Record<string, unknown>) => {
    snapshot = {
      ...snapshot,
      agents: snapshot.agents.map(a => (a.ref === leaf ? { ...a, ...patch } : a)),
    };
    for (const fn of [...listeners]) fn();
    ui.render();
    await ui.settle();
  };

  assert.ok(button("显示偏好"), "缺少显示偏好入口");
  assert.match(read(), /发布准备 .*1\/3 进行中/);
  assert.doesNotMatch(read(), /构建/);
  await updateLeaf({ attentionReason: "permission" });
  assert.match(read(), /待拍板/);
  await click("展开 发布");
  await click("展开 检查");
  assert.equal((button("打开 构建")!.props.accessibilityState as { selected?: boolean }).selected, true);
  await click("打开 构建");
  assert.equal(opened, leaf);
  await updateLeaf({ attentionReason: "error", requiresAttention: true, status: "error" });
  assert.match(read(), /发布准备 .*异常/);
  await updateLeaf({ requiresAttention: false });
  assert.doesNotMatch(read(), /异常|已验证/);
  await updateLeaf({ status: "idle", attentionReason: null });
  assert.ok(button("展开分组 已结束"));
  assert.doesNotMatch(read(), /发布准备/);
  await click("展开分组 已结束");
  assert.match(read(), /发布准备 .*2 个子任务已完成.*检查 .*1 个子任务已完成.*构建/);
  assert.doesNotMatch(read(), /运行中|等待汇总|已验证/);
  await click("折叠 发布");

  const bindReceipt = async (run: string, proof: string) => {
    snapshot = {
      ...snapshot,
      agents: snapshot.agents.map(a =>
        a.ref === root
          ? { ...a, requiresAttention: false, labels: { "task-tree.run": run, "task-tree.verified": proof } }
          : a,
      ),
    };
    for (const fn of [...listeners]) fn();
    ui.render();
    await ui.settle();
  };
  await bindReceipt("2588b47-A", "2588b47-A");
  assert.match(String(button("打开 发布准备")?.props.accessibilityLabel), /已验证.*2588b47-A/);
  await updateLeaf({ status: "running" });
  assert.doesNotMatch(read(), /已验证/);
  await updateLeaf({ status: "closed" });
  await bindReceipt("2588b47-B", "2588b47-A");
  assert.doesNotMatch(read(), /已验证/);
  await bindReceipt("2588b47-B", "2588b47-B");
  assert.match(String(button("打开 发布准备")?.props.accessibilityLabel), /已验证.*2588b47-B/);
  await click("显示偏好");
  await click("仅按平面工作区显示");
  await click("显示偏好");
  await click("打开工作区");
  assert.equal(opened, ws);
  ui.unmount();
  assert.equal(listeners.size, 0);

  // Part 2: Native preference follow, overrides, filters, shared keys, privacy, and storage cleanup.
  const localProj = makeRef("project", "host");
  const remoteProj = Object.freeze({ key: "remote:project", id: "project", hostId: "remote" });
  const otherWs = Object.freeze({ key: "remote:ws", id: "ws", hostId: "remote" });
  const secondAgent = Object.freeze({ key: "remote:child", id: "child", hostId: "remote" });
  const hiddenAgent = makeRef("hidden", "host");
  currentHosts = [
    { serverId: "host", label: "书房", status: "online" },
    { serverId: "remote", label: "云端", status: "online" },
    { serverId: "away", label: "离线", status: "offline" },
  ];
  snapshot = {
    projects: [
      { ref: localProj, hostId: "host", displayName: "仓库" },
      { ref: remoteProj, hostId: "remote", displayName: "仓库" },
    ],
    workspaces: [
      {
        ref: ws,
        hostId: "host",
        projectId: "project",
        projectDisplayName: "原名",
        indicator: "attention",
        branch: "main",
        labels: ["蓝色"],
        name: "本地工作区",
        diffStat: { additions: 7, deletions: 1 },
      },
      {
        ref: otherWs,
        hostId: "remote",
        projectId: "project",
        branch: "main",
        name: "远程工作区",
        background: true,
      },
    ],
    agents: [
      {
        ref: root,
        workspace: ws,
        title: "发布准备",
        status: "idle",
        labels: { "task-tree.run": "OK", "task-tree.verified": "OK" },
        lastActivityAt: "2024-08-10T12:00:00Z",
      },
      { ref: secondAgent, workspace: otherWs, parentAgent: root, title: "远程检查", status: "running" },
      { ref: hiddenAgent, workspace: otherWs, title: "隐藏助手", background: true, status: "running" },
    ],
  };

  const ownKey = "@paseo-task-tree:display-v1";
  const appKey = "@paseo:app-settings";
  const sideKey = "sidebar-view";
  const values = new Map<string, string>();
  const writes: string[][] = [];
  const setNative = (changes: Record<string, unknown> = {}) => {
    values.set(sideKey, JSON.stringify({ version: 8, state: { groupMode: "status", showBackground: true, ...changes } }));
  };
  setNative();
  values.set(
    appKey,
    JSON.stringify({
      workspaceTitleSource: "branch",
      sidebarWorkspaceTrailing: "diff",
      sidebarRowItems: { project: false, host: true, labels: true, extra: "PRIVATE" },
      unrelated: "PRIVATE",
    }),
  );

  const origStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const origWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const origDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  const events = new Map<string, () => void>();

  try {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (k: string) => values.get(k) ?? null,
        setItem: (k: string, v: string) => { writes.push([k, v]); values.set(k, v); },
        removeItem: (k: string) => { writes.push([k]); values.delete(k); },
      },
    });
    const fakeWinDoc = {
      addEventListener: (k: string, fn: () => void) => events.set(k, fn),
      removeEventListener: (k: string, fn: () => void) => {
        assert.equal(events.get(k), fn);
        events.delete(k);
      },
    };
    Object.defineProperty(globalThis, "window", { configurable: true, value: fakeWinDoc });
    Object.defineProperty(globalThis, "document", { configurable: true, value: fakeWinDoc });

    const mountWeb = async () => {
      ui = harness.mount(() =>
        h(
          PluginClientStateProvider as never,
          { source },
          h(WorkspaceSidebar as never, { ...baseView, layout: { compact: true, platform: "web" } }),
        ),
      );
      await ui.settle();
    };
    const unmountWeb = () => {
      ui.unmount();
      assert.equal(events.size, 0);
      assert.equal(listeners.size, 0);
    };
    const pressExact = async (...names: string[]) => {
      for (const name of names) {
        const target = ui.findButtonExact(name);
        assert.ok(target, `missing exact button '${name}' in ${read()}`);
        (target.props.onPress as () => void)();
        ui.render();
        await ui.settle();
      }
    };
    const triggerSync = async (kind = "focus") => {
      const fn = events.get(kind);
      assert.ok(fn, `missing event listener '${kind}'`);
      fn();
      ui.render();
      await ui.settle();
    };
    const checkPrivate = () =>
      assert.doesNotMatch(JSON.stringify(ui.toJSON()), /远程检查|隐藏助手|个子任务|个进行中|已验证|PRIVATE/);

    setNative({ projectFilters: [JSON.stringify(["remote", "project"])] });
    await mountWeb();
    assert.match(read(), /远程检查/);
    assert.doesNotMatch(read(), /发布准备/);
    unmountWeb();
    assert.deepEqual(borrowedHosts, []);
    assert.equal(rpcHookCalls, 0);

    const listedHosts: string[] = [];
    listProjects = async host => {
      listedHosts.push(host);
      return { projects: [{ projectId: "project", projectKey: host === "remote" ? "shared-key" : "other" }] };
    };
    setNative({ projectFilters: ["shared-key"] });
    await mountWeb();
    assert.deepEqual(borrowedHosts, ["host", "remote"]);
    assert.deepEqual(listedHosts, borrowedHosts);
    assert.equal(rpcHookCalls, 0);
    assert.match(read(), /远程检查/);
    assert.doesNotMatch(read(), /发布准备/);
    unmountWeb();

    setNative();
    borrowedHosts.length = 0;
    await mountWeb();
    assert.deepEqual(borrowedHosts, []);
    assert.equal(rpcHookCalls, 0);
    assert.ok(button("折叠分组 运行中"), "跨工作区子任务运行时父树应在运行中分组");
    assert.match(read(), /main · 发布准备.*\+7.*−1.*仓库.*书房.*蓝色/);
    assert.doesNotMatch(read(), /原名|隐藏助手|PRIVATE/);

    const menuBtn = button("显示偏好")!;
    const header = menuBtn.parent!;
    assert.equal((header.props.style as { flexDirection?: string }).flexDirection, "row");
    assert.equal(header.findAllByType("Pressable").length, 4);

    const rowBtn = button("打开 main · 发布准备")!;
    assert.ok(rowBtn.findAllByType("Text").every(t => t.props.numberOfLines === 1));
    assert.ok(
      rowBtn.findAllByType("View").some(v => (v.props.style as { backgroundColor?: string }).backgroundColor === baseView.theme.colors.accent),
    );
    assert.equal((rowBtn.props.style as (s: { pressed: boolean }) => { minWidth?: number })({ pressed: false }).minWidth, 0);
    assert.equal((rowBtn.findAllByType("Text")[0]!.props.style as { color?: string }).color, baseView.theme.colors.foreground);

    await pressExact("折叠分组 运行中");
    assert.doesNotMatch(read(), /发布准备/);
    await pressExact("展开分组 运行中", "展开 发布准备");
    assert.match(read(), /main · 远程检查.*仓库.*云端/);
    assert.doesNotMatch(
      button("打开 main · 发布准备")!.findAllByType("Text").map(t => t.textContent()).join(" "),
      /运行中/,
    );
    assert.match(String(button("打开 main · 远程检查")!.props.accessibilityLabel), /运行中/);

    const parentRow = button("打开 main · 发布准备")!.parent!;
    const childRow = button("打开 main · 远程检查")!.parent!;
    assert.equal(
      ((childRow.props.style as { marginLeft: number }).marginLeft)
      - ((parentRow.props.style as { marginLeft: number }).marginLeft),
      14,
    );
    assert.equal(((parentRow.children[0] as unknown as { props: { style: { width: number } } }).props.style).width, 18);
    assert.equal(((childRow.children[0] as unknown as { props: { style: { width: number } } }).props.style).width, 18);

    await click("打开 main · 远程");
    assert.equal(opened, secondAgent);
    assert.equal(writes.length, 0);

    // Live sync from native @paseo:app-settings
    const savedApp = values.get(appKey)!;
    values.set(
      appKey,
      JSON.stringify({ workspaceTitleSource: "title", sidebarRowItems: { host: false, project: true }, sidebarWorkspaceTrailing: "none" }),
    );
    await triggerSync();
    assert.doesNotMatch(read(), /书房|云端|main|\+7/);
    assert.match(read(), /仓库/);
    values.set(appKey, savedApp);
    await triggerSync();

    // Menu overrides + persistence across unmount/remount
    await pressExact("显示偏好", "主机", "书房", "显示偏好");
    checkPrivate();
    assert.ok(button("折叠分组 运行中"));
    assert.equal(button("展开 发布准备"), undefined);
    assert.deepEqual(JSON.parse(values.get(ownKey)!), { hostFilters: ["host"] });

    await pressExact("显示偏好", "主机", "云端", "显示偏好");
    assert.match(read(), /远程检查/);
    await pressExact("显示偏好", "主机", "全部", "‹  主机", "项目", "仓库 · 书房", "显示偏好");
    checkPrivate();
    assert.deepEqual(JSON.parse(values.get(ownKey)!).projectFilters, [JSON.stringify(["host", "project"])]);

    await pressExact(
      "显示偏好", "项目", "全部", "‹  项目", "分组", "主机", "标题", "标题", "显示", "标签", "变更", "时间", "显示偏好",
    );
    assert.ok(button("折叠分组 书房"));
    assert.doesNotMatch(read(), /蓝色|main|\+7/);
    assert.match(read(), /8\/10/);
    unmountWeb();

    await mountWeb();
    assert.ok(button("折叠分组 书房"));
    await pressExact("显示偏好", "显示后台工作区", "显示偏好");
    checkPrivate();
    assert.match(read(), /发布准备 .*运行中/);
    await pressExact("显示偏好", "仅按平面工作区显示", "显示偏好");
    assert.doesNotMatch(read(), /远程工作区/);
    await pressExact("显示偏好", "显示后台工作区", "显示偏好");
    await click("打开工作区 远程");
    assert.equal(opened, otherWs);
    await pressExact("显示偏好", "仅按平面工作区显示", "显示偏好");
    assert.ok(button("展开 发布准备"));
    assert.doesNotMatch(read(), /隐藏助手/);
    await pressExact("显示偏好", "恢复跟随", "显示偏好");
    assert.equal(values.has(ownKey), false);
    assert.ok(button("折叠分组 运行中"));

    // Verify visibilitychange and storage preference sync events
    setNative({ projectFilters: [JSON.stringify(["remote", "project"])] });
    await triggerSync("visibilitychange");
    assert.match(read(), /远程检查/);
    assert.doesNotMatch(read(), /发布准备/);
    setNative({ hostFilters: ["host"] });
    await triggerSync("storage");
    checkPrivate();
    setNative();
    await triggerSync("focus");

    // Out-of-order useSharedKeys projects.list() resolution + duplicate projectKey exclusion
    const calls: string[] = [];
    const resolvers: ((v: { projects: { projectKey: string; projectId: string }[] }) => void)[] = [];
    listProjects = (host, args) => {
      assert.deepEqual(args, []);
      calls.push(host);
      return new Promise(resolve => resolvers.push(resolve));
    };
    setNative({ projectFilters: ["shared-old"] });
    await triggerSync();
    assert.deepEqual(calls, ["host", "remote"]);
    assert.doesNotMatch(read(), /远程检查|发布准备/);

    setNative({ projectFilters: ["host:host:/example"] });
    await triggerSync();
    const payload = (projectKey: string) => ({ projects: [{ projectKey, projectId: "project" }] });
    resolvers[2]!(payload("host:host:/example"));
    resolvers[3]!({
      projects: [
        ...payload("host:host:/example").projects,
        { projectKey: "host:host:/example", projectId: "duplicate" },
      ],
    });
    await ui.settle();
    checkPrivate();
    assert.match(read(), /发布准备/);

    // Late replies from stale request are ignored
    resolvers[0]!(payload("old"));
    resolvers[1]!(payload("host:host:/example"));
    await ui.settle();
    checkPrivate();
    assert.equal(calls.length, 4);
    assert.match(read(), /发布准备/);
    assert.ok(writes.every(([key]) => key === ownKey));
    assert.doesNotMatch(JSON.stringify(writes), /PRIVATE|shared-/);
    unmountWeb();

    // Part 3: Native status group order, live pinning, expanded tree moves, filtered startup, sibling failure
    const savedPrefSnapshot = snapshot;
    setNative();
    const pin = "2026-12-15T00:00:00Z";
    const cases: readonly [Ref, string, string, string][] = [
      [ws, "甲", "done", "已结束"],
      [makeRef("working"), "乙", "running", "运行中"],
      [makeRef("review"), "丙", "attention", "待查看"],
      [makeRef("failure"), "丁", "failed", "异常"],
      [makeRef("input"), "戊", "needs_input", "待拍板"],
      [otherWs, "己", "running", "已置顶"],
    ];
    snapshot = {
      projects: [],
      workspaces: cases.map(([r, name, indicator]) => ({
        ref: r,
        name,
        indicator,
        status: indicator === "done" ? "failed" : "done",
        pinnedAt: r === otherWs ? pin : null,
      })),
      agents: [
        ...cases.map(([workspace, name], i) => ({
          ref: i ? makeRef("root" + i) : root,
          hostId: workspace.hostId,
          workspace,
          title: name + "会话",
          status: "idle",
        })),
        { ref: child, workspace: ws, parentAgent: root, title: "检查", status: "idle" },
        { ref: secondAgent, workspace: otherWs, parentAgent: child, title: "远程检查", status: "idle" },
      ],
    };

    const mutate = async (collection: "agents" | "workspaces", target: Ref, patch: Record<string, unknown>) => {
      snapshot = {
        ...snapshot,
        [collection]: snapshot[collection].map(item => (item.ref === target ? { ...item, ...patch } : item)),
      };
      for (const fn of [...listeners]) fn();
      ui.render();
      await ui.settle();
    };
    const sections = () => {
      const result: string[][] = [];
      for (const b of ui.root.findAllByType("Pressable")) {
        const label = String(b.props.accessibilityLabel ?? "");
        if (label.startsWith("折叠分组 ")) result.push([label.slice(5)]);
        else if (label.startsWith("打开")) result.at(-1)?.push(label.split(" ")[1]!);
      }
      return result;
    };
    const sectionOf = (name: string) => {
      const hits = sections().filter(g => g.includes(name));
      assert.equal(hits.length, 1, read());
      return hits[0]!;
    };
    const ordered = (suffix: string) => cases.map(([, name, , label]) => [label, name + suffix]).reverse();

    await mountWeb();
    // The remote workspace is running an unrelated topic. Its visitor is idle.
    assert.deepEqual(sections(), ordered("会话").slice(0, 5));
    assert.ok(button("展开分组 已结束"));
    assert.match(read(), /己会话 .*运行中/);
    await pressExact("显示偏好", "仅按平面工作区显示", "显示偏好");
    await pressExact("展开分组 已结束");
    assert.deepEqual(sections(), ordered(""));
    await mutate("workspaces", otherWs, { pinnedAt: null, indicator: "attention" });
    assert.equal(button("折叠分组 已置顶"), undefined);
    assert.equal(sectionOf("己")[0], "待查看");
    await mutate("workspaces", otherWs, { pinnedAt: pin, indicator: "done" });
    assert.equal(sectionOf("己")[0], "已置顶");
    await pressExact("显示偏好", "仅按平面工作区显示", "显示偏好", "展开 甲会话", "展开 检查");
    const family = ["甲会话", "检查", "远程检查"];
    assert.deepEqual(sectionOf("甲会话"), ["已结束", ...family]);
    await mutate("agents", root, { labels: { "task-tree.run": "A", "task-tree.verified": "A" } });
    assert.match(String(button("打开 甲会话")?.props.accessibilityLabel), /已验证.*A/);
    await mutate("agents", secondAgent, { status: "initializing" });
    assert.equal(sectionOf("甲会话")[0], "运行中");
    assert.doesNotMatch(read(), /已验证/);
    await mutate("workspaces", ws, { pinnedAt: pin });
    assert.equal(sectionOf("甲会话")[0], "已置顶");
    await mutate("workspaces", ws, { pinnedAt: null });

    // Filtered initializing/running descendant keeps parent in 运行中 without leaking child
    setNative({ hostFilters: ["host"] });
    await triggerSync();
    assert.equal(sectionOf("甲会话")[0], "运行中");
    assert.doesNotMatch(JSON.stringify(ui.toJSON()), /远程检查|己会话|个进行中|共 2 个|已验证|展开 检查|折叠 检查/);
    assert.deepEqual(sectionOf("甲会话"), ["运行中", "甲会话", "检查", "乙会话"]);
    setNative();
    await triggerSync();

    // Sibling workspace failure vs inline task status
    await mutate("agents", secondAgent, { status: "idle", attentionReason: null });
    await mutate("workspaces", ws, { indicator: "failed" });
    assert.equal(sectionOf("甲会话")[0], "异常");
    await mutate("agents", child, { parentAgent: null, status: "error", attentionReason: "error", requiresAttention: true });
    assert.equal(sectionOf("检查")[0], "异常");
    await mutate("workspaces", ws, { pinnedAt: pin });
    assert.match(String(button("打开 检查")!.props.accessibilityLabel), /异常/);
    assert.match(String(button("打开 甲会话")!.props.accessibilityLabel), /已验证/);
    await mutate("agents", root, { status: "running" });
    assert.match(String(button("打开 甲会话")!.props.accessibilityLabel), /运行中/);
    assert.doesNotMatch(String(button("打开 甲会话")!.props.accessibilityLabel), /异常|已验证/);
    unmountWeb();

    // Part 4: Throwing localStorage gracefully degrades to in-memory ("不可读" / "仅本次")
    snapshot = savedPrefSnapshot;
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get() {
        throw new Error("denied");
      },
    });
    await mountWeb();
    await pressExact("显示偏好");
    assert.match(read(), /不可读/);
    await pressExact("分组", "状态", "显示后台工作区");
    assert.match(read(), /仅本次/);
    await pressExact("显示偏好");
    assert.ok(button("折叠分组 运行中"));
    unmountWeb();
  } finally {
    if (origStorage) Object.defineProperty(globalThis, "localStorage", origStorage);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
    if (origWindow) Object.defineProperty(globalThis, "window", origWindow);
    else delete (globalThis as { window?: unknown }).window;
    if (origDocument) Object.defineProperty(globalThis, "document", origDocument);
    else delete (globalThis as { document?: unknown }).document;
  }

  assert.equal(existsSync(join(REPO_ROOT, ".cache")), false);
});
