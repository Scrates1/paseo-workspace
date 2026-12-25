import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createInMemoryReact, type HostProps } from "./in-memory-react.ts";
import { runtimeApp } from "./setup.ts";

const { trySettings } = await import("../shared/settings.ts");
const harness = createInMemoryReact();

const rpcCalls: { name: string; input: HostProps }[] = [];
const rpcHandlers: Record<string, (input: HostProps) => unknown> = {};
const remoteBorrows: string[] = [];
const toastLog: string[] = [];
let currentHosts: { serverId: string; label: string; status: "online" | "offline" | "connecting" }[] = [];
let currentPaseo: { hosts: { list(): Promise<{ self?: { serverId: string; label?: string } | null }> } } = {
  hosts: { list: async () => ({ self: { serverId: "HostA", label: "MacBook" } }) },
};
let settingsState = {
  status: "ready" as const,
  values: trySettings.schema.parse({}),
  revision: "r1",
  saving: false,
  saveError: null as string | null,
  save: async () => true,
};

const rpcBindings = new Map<string, (input: unknown) => Promise<unknown>>();
const sdkModule: Record<string, unknown> = {
  useHosts: () => currentHosts,
  usePaseo: () => currentPaseo,
  getPaseoClient: (serverId: string) => {
    remoteBorrows.push(serverId);
    return {
      projects: { list: async () => ({ projects: [] }) },
      workspaces: {
        list: async () => ({ entries: [], pageInfo: { hasMore: false, nextCursor: null } }),
        open: async ({ cwd }: { cwd: string }) => ({
          id: `ws_${serverId}`,
          projectId: `prj_${serverId}`,
          directory: cwd,
          refresh: async () => null,
          agents: { create: async () => ({ id: `agt_${serverId}` }) },
        }),
      },
      config: { get: async () => ({ config: { agentProfiles: [] } }) },
      providers: { snapshot: async () => ({ entries: [] }) },
    };
  },
  useSettings: () => settingsState,
  useRpc(contract: { name: string; input: { parse(v: unknown): HostProps } }) {
    if (!rpcBindings.has(contract.name)) {
      rpcBindings.set(contract.name, async (input: unknown) => {
        const parsed = contract.input.parse(input);
        rpcCalls.push({ name: contract.name, input: parsed });
        const handler = rpcHandlers[contract.name];
        if (!handler) throw new Error(`No handler for ${contract.name}`);
        return handler(parsed);
      });
    }
    return rpcBindings.get(contract.name)!;
  },
  useProjects: () => [],
  useWorkspaces: () => [],
  useAgents: () => [],
  useProject: () => null,
  useWorkspace: () => null,
  useAgent: () => null,
  defineTranslations: (def: { resources: { en: Record<string, string>; "zh-CN": Record<string, string> } }) => ({
    ...def,
    message: (key: string) => def.resources.en[key],
  }),
  useTranslation: (def: { resources: { en: Record<string, string>; "zh-CN": Record<string, string> } }) => ({
    locale: "en",
    t: (key: string) => def.resources.en[key],
  }),
};

const Modal = Object.assign((p: HostProps) => harness.jsxRuntime.jsx("Modal", p), { Content: "Modal.Content" });
const modules: Record<string, Record<string, unknown>> = {
  react: harness.react,
  "react/jsx-runtime": harness.jsxRuntime,
  "react-native": { View: "View", Text: "Text", Pressable: "Pressable", ScrollView: "ScrollView" },
  "@getpaseo/plugin/client": sdkModule,
  "@getpaseo/plugin/client/ui": {
    Modal,
    ScrollView: "ScrollView",
    TextInput: "TextInput",
    SidebarRow: "SidebarRow",
    useToast: () => ({ show: (msg: string) => toastLog.push(msg) }),
  },
};
Object.assign(globalThis, { wsSidebarTestModules: modules });

const { loadEsbuild } = await import(
  join(runtimeApp, "node_modules/@getpaseo/server/dist/server/server/plugins/compiler-esbuild.js"),
);
const esbuild = loadEsbuild();

registerHooks({
  resolve(specifier, context, next) {
    const store = (globalThis as unknown as { wsSidebarTestModules: Record<string, Record<string, unknown>> }).wsSidebarTestModules;
    if (store[specifier]) {
      const code = Object.keys(store[specifier])
        .map(k => `export const ${k} = globalThis.wsSidebarTestModules[${JSON.stringify(specifier)}].${k};`)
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

const { WorkspaceSidebar } = await import("../client/workspace-sidebar.tsx");

const THEME = {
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
};

function makeLocalCatalog(basename: string, idleCandidateCount = 0) {
  return {
    intent: { kind: "browse" },
    synthesizedAction: null,
    entries: [
      {
        item: {
          id: `try:/local/${basename}`,
          tier: "try",
          basename,
          displayName: basename,
          datePrefix: null,
          realPath: `/local/${basename}`,
          entryPath: `/local/${basename}`,
          aliasPaths: [`/local/${basename}`],
          isSymlink: false,
          graduatedFromTryName: null,
          isGitRepo: true,
          isGitWorktree: false,
          deviceId: null,
          mtimeMs: 1,
          ctimeMs: 1,
          diskActivityMs: 1,
          diskProbeComplete: true,
          effectiveActivityMs: 1,
          projectIds: [],
          workspaces: [],
          agents: [],
          aggregateState: "unregistered",
        },
        score: 10,
        highlightPositions: [],
        matchedField: null,
      },
    ],
    quarantinedCount: 0,
    rootErrors: [],
    observationComplete: true,
    idleCandidateCount,
    stats: { totalTries: 1, totalCode: 0, activeTryWorkspaces: 0 },
  };
}

function resetEnv() {
  rpcCalls.length = 0;
  remoteBorrows.length = 0;
  toastLog.length = 0;
  settingsState = {
    status: "ready",
    values: trySettings.schema.parse({}),
    revision: "r1",
    saving: false,
    saveError: null,
    save: async () => true,
  };
  currentHosts = [
    { serverId: "HostA", label: "MacBook", status: "online" },
    { serverId: "HostB", label: "Linux Box", status: "online" },
  ];
  rpcHandlers["try.catalog.query"] = () => makeLocalCatalog("demo-try", 2);
  rpcHandlers["try.intent.execute"] = () => ({
    workspaceId: "ws_created",
    projectId: "prj_created",
    agentId: "agt_new",
    cwd: "/local/2026-12-25-new",
    createdNew: true,
    warning: null,
  });
}

test("I1: out-of-order useHosts + delayed hosts.list enforces zero pre-resolution queries/borrows and drops Enter/Go until ready", async () => {
  resetEnv();
  // Deliberately out-of-order hosts ([HostB, HostA]) + defaultTargetHostId = "HostB".
  currentHosts = [
    { serverId: "HostB", label: "Linux Box", status: "online" },
    { serverId: "HostA", label: "MacBook", status: "online" },
  ];
  settingsState = {
    ...settingsState,
    values: trySettings.schema.parse({ defaultTargetHostId: "HostB" }),
  };

  let resolveHosts!: (v: { self: { serverId: string; label: string } }) => void;
  let hostsListCalls = 0;
  currentPaseo = {
    hosts: {
      list: () => {
        hostsListCalls += 1;
        return new Promise(resolve => { resolveHosts = resolve; });
      },
    },
  };

  const openScreens: unknown[] = [];
  const h = harness.react.createElement;
  const ui = harness.mount(() =>
    h(WorkspaceSidebar as never, {
      theme: THEME,
      layout: { compact: false, platform: "web" },
      active: { workspace: null, agent: null },
      navigation: { openWorkspace() {}, openAgent() {} },
      dismiss() {},
      openScreen: (input: unknown) => openScreens.push(input),
    }),
  );
  await ui.settle();

  // Collapsed state: 0 hosts.list and 0 catalog queries!
  assert.equal(hostsListCalls, 0);
  assert.equal(rpcCalls.length, 0);
  assert.equal(remoteBorrows.length, 0);

  // Open QuickDrawer while hosts.list() is pending.
  (ui.findButtonExact("Quick search")!.props.onPress as () => void)();
  ui.render();
  await ui.settle();

  assert.equal(hostsListCalls, 1);
  assert.equal(rpcCalls.filter(c => c.name === "try.catalog.query").length, 0, "0 catalog queries before identity ready");
  assert.equal(remoteBorrows.length, 0, "0 getPaseoClient remote borrows before identity ready");
  assert.equal(ui.findButtonExact("Go")!.props.disabled, true);

  // Attempt Enter and Go while pending: MUST neither submit nor queue a deferred submit!
  const input = ui.root.findAllByType("TextInput")[0]!;
  (input.props.onChangeText as (s: string) => void)("new-exp");
  ui.render();
  (input.props.onKeyPress as (e: unknown) => void)({ nativeEvent: { key: "Enter" }, preventDefault() {} });
  (ui.findButtonExact("Go")!.props.onPress as () => void)();
  ui.render();
  await ui.settle();
  assert.equal(rpcCalls.filter(c => c.name === "try.intent.execute").length, 0);

  // Now resolve authoritative self.serverId = HostA.
  resolveHosts({ self: { serverId: "HostA", label: "MacBook" } });
  await ui.settle();

  // No deferred creation was queued; HostB (defaultTargetHostId) is now targeted cleanly, and local HostA is in Other devices.
  assert.equal(rpcCalls.filter(c => c.name === "try.intent.execute").length, 0);
  assert.ok(remoteBorrows.includes("HostB"), "remote target HostB fetched only after identity ready");
  assert.ok(rpcCalls.some(c => c.name === "try.catalog.query"), "local HostA catalog queried for Other devices after identity ready");

  // Switch target explicitly to local HostA and verify local execution binds jumpHostId to HostA.
  (ui.findButtonPrefix("Target: Linux Box")!.props.onPress as () => void)();
  ui.render();
  await ui.settle();
  (ui.findButtonExact("MacBook")!.props.onPress as () => void)();
  ui.render();
  await ui.settle();

  (ui.findButtonExact("＋ 📂 Create experiment")!.props.onPress as () => void)();
  await ui.settle();
  assert.equal(rpcCalls.filter(c => c.name === "try.intent.execute").length, 1);
  assert.equal(openScreens.length, 1);
  assert.equal((openScreens[0] as { params: { jumpHostId: string } }).params.jumpHostId, "HostA");

  ui.unmount();
});

test("I1: unmount and paseo-swap drop late hosts.list replies with zero postUnmountUpdates", async () => {
  resetEnv();
  let resolveOld!: (v: { self: { serverId: string; label: string } }) => void;
  const oldPaseo = {
    hosts: { list: () => new Promise<{ self: { serverId: string; label: string } }>(r => { resolveOld = r; }) },
  };
  let resolveNew!: (v: { self: { serverId: string; label: string } }) => void;
  const newPaseo = {
    hosts: { list: () => new Promise<{ self: { serverId: string; label: string } }>(r => { resolveNew = r; }) },
  };
  currentPaseo = oldPaseo;

  const h = harness.react.createElement;
  const ui1 = harness.mount(() =>
    h(WorkspaceSidebar as never, {
      theme: THEME,
      layout: { compact: false, platform: "web" },
      active: { workspace: null, agent: null },
      navigation: { openWorkspace() {}, openAgent() {} },
      dismiss() {},
      openScreen() {},
    }),
  );
  (ui1.findButtonExact("Quick search")!.props.onPress as () => void)();
  ui1.render();
  await ui1.settle();

  // Swap paseo before oldPaseo settles, then resolve newPaseo, then resolve oldPaseo late!
  currentPaseo = newPaseo;
  ui1.render();
  await ui1.settle();
  resolveNew({ self: { serverId: "HostA", label: "MacBook" } });
  await ui1.settle();
  resolveOld({ self: { serverId: "HostOld", label: "StaleBox" } });
  await ui1.settle();
  assert.match(ui1.readText(), /MacBook/);
  assert.doesNotMatch(ui1.readText(), /StaleBox/);
  ui1.unmount();

  // Unmount before hosts.list settles -> late reply produces 0 postUnmountUpdates!
  let resolveAfterUnmount!: (v: { self: { serverId: string; label: string } }) => void;
  currentPaseo = {
    hosts: { list: () => new Promise(r => { resolveAfterUnmount = r; }) },
  };
  const ui2 = harness.mount(() =>
    h(WorkspaceSidebar as never, {
      theme: THEME,
      layout: { compact: false, platform: "web" },
      active: { workspace: null, agent: null },
      navigation: { openWorkspace() {}, openAgent() {} },
      dismiss() {},
      openScreen() {},
    }),
  );
  (ui2.findButtonExact("Quick search")!.props.onPress as () => void)();
  ui2.render();
  ui2.unmount();
  resolveAfterUnmount({ self: { serverId: "HostA", label: "MacBook" } });
  await new Promise<void>(r => setTimeout(r, 10));
  ui2.assertNoLateUpdates();
});

test("I1: transient host_offline error renders error + retry and auto-reprobes on online host transition", async () => {
  resetEnv();
  currentHosts = [{ serverId: "HostA", label: "MacBook", status: "offline" }];
  let attempts = 0;
  let shouldFail = true;
  const stablePaseo = {
    hosts: {
      list: async () => {
        attempts += 1;
        if (shouldFail) throw new Error("host_offline");
        return { self: { serverId: "HostA", label: "MacBook" } };
      },
    },
  };
  currentPaseo = stablePaseo;

  const h = harness.react.createElement;
  const ui = harness.mount(() =>
    h(WorkspaceSidebar as never, {
      theme: THEME,
      layout: { compact: false, platform: "web" },
      active: { workspace: null, agent: null },
      navigation: { openWorkspace() {}, openAgent() {} },
      dismiss() {},
      openScreen() {},
    }),
  );
  (ui.findButtonExact("Quick search")!.props.onPress as () => void)();
  ui.render();
  await ui.settle();

  assert.equal(attempts, 1);
  assert.match(ui.readText(), /Could not identify current device.*host_offline/);
  assert.equal(ui.findButtonExact("Go")!.props.disabled, true);
  assert.equal(rpcCalls.filter(c => c.name === "try.catalog.query").length, 0);

  // Manual Retry while still failing stays in error state cleanly.
  (ui.findButtonExact("Retry")!.props.onPress as () => void)();
  ui.render();
  await ui.settle();
  assert.equal(attempts, 2);
  assert.match(ui.readText(), /host_offline/);

  // Daemon reconnects: useHosts() transitions HostA to "online" with the SAME stablePaseo reference -> auto-reprobe heals!
  shouldFail = false;
  currentHosts = [{ serverId: "HostA", label: "MacBook", status: "online" }];
  ui.render();
  await ui.settle();

  assert.equal(attempts, 3);
  assert.equal(ui.findButtonExact("Retry"), undefined);
  assert.equal(ui.findButtonExact("Go")!.props.disabled, false);
  assert.ok(rpcCalls.some(c => c.name === "try.catalog.query"));
  ui.unmount();
});

test("I1 regression (in-flight reconnect): online transition arriving before hosts.list rejects still triggers auto-reprobe and heals", async () => {
  resetEnv();
  currentHosts = [{ serverId: "HostA", label: "MacBook", status: "offline" }];
  let rejectFirst!: (err: Error) => void;
  let attempts = 0;
  currentPaseo = {
    hosts: {
      list: () => {
        attempts += 1;
        if (attempts === 1) {
          return new Promise((_, reject) => { rejectFirst = reject; });
        }
        return Promise.resolve({ self: { serverId: "HostA", label: "MacBook" } });
      },
    },
  };

  const h = harness.react.createElement;
  const ui = harness.mount(() =>
    h(WorkspaceSidebar as never, {
      theme: THEME,
      layout: { compact: false, platform: "web" },
      active: { workspace: null, agent: null },
      navigation: { openWorkspace() {}, openAgent() {} },
      dismiss() {},
      openScreen() {},
    }),
  );
  (ui.findButtonExact("Quick search")!.props.onPress as () => void)();
  ui.render();
  await ui.settle();
  assert.equal(attempts, 1);

  // Reconnect signal arrives BEFORE the first hosts.list() promise rejects!
  currentHosts = [{ serverId: "HostA", label: "MacBook", status: "online" }];
  ui.render();
  await ui.settle();
  assert.equal(attempts, 1);

  // Now the first in-flight request rejects -> failedOnlineSig must preserve "" (pre-request), triggering automatic 2nd probe!
  rejectFirst(new Error("host_offline"));
  await ui.settle();

  assert.equal(attempts, 2, "must automatically trigger second hosts.list() after in-flight reconnect");
  assert.equal(ui.findButtonExact("Retry"), undefined);
  assert.equal(ui.findButtonExact("Go")!.props.disabled, false);
  assert.match(ui.readText(), /demo-try/);
  assert.ok(rpcCalls.some(c => c.name === "try.catalog.query"));
  ui.unmount();
});

test("I1 regression (paseo swap): switching from ready paseoA to pending paseoB leaks zero queries/borrows on first render frame", async () => {
  resetEnv();
  currentHosts = [
    { serverId: "HostA", label: "MacBook", status: "online" },
    { serverId: "HostB", label: "Linux Box", status: "online" },
  ];
  const paseoA = {
    hosts: { list: async () => ({ self: { serverId: "HostA", label: "MacBook" } }) },
  };
  let paseoBListCalls = 0;
  let resolvePaseoB!: (v: { self: { serverId: string; label: string } }) => void;
  const paseoB = {
    hosts: {
      list: () => {
        paseoBListCalls += 1;
        return new Promise<{ self: { serverId: string; label: string } }>(resolve => { resolvePaseoB = resolve; });
      },
    },
  };
  currentPaseo = paseoA;

  const h = harness.react.createElement;
  const ui = harness.mount(() =>
    h(WorkspaceSidebar as never, {
      theme: THEME,
      layout: { compact: false, platform: "web" },
      active: { workspace: null, agent: null },
      navigation: { openWorkspace() {}, openAgent() {} },
      dismiss() {},
      openScreen() {},
    }),
  );
  (ui.findButtonExact("Quick search")!.props.onPress as () => void)();
  ui.render();
  await ui.settle();
  assert.equal(ui.findButtonExact("Go")!.props.disabled, false);

  // Clear call counters, then swap from ready paseoA to pending paseoB.
  rpcCalls.length = 0;
  remoteBorrows.length = 0;
  currentPaseo = paseoB;
  ui.render();
  await ui.settle();

  // Strictly zero stale-frame queries or remote borrows, Go disabled, and paseoB.hosts.list() called exactly once.
  assert.equal(paseoBListCalls, 1);
  assert.equal(rpcCalls.filter(c => c.name === "try.catalog.query").length, 0, "0 catalog queries while paseoB pending");
  assert.equal(remoteBorrows.length, 0, "0 getPaseoClient borrows while paseoB pending");
  assert.equal(ui.findButtonExact("Go")!.props.disabled, true);

  // Settle paseoB on HostB and confirm clean recovery.
  resolvePaseoB({ self: { serverId: "HostB", label: "Linux Box" } });
  await ui.settle();
  assert.equal(paseoBListCalls, 1);
  assert.equal(ui.findButtonExact("Go")!.props.disabled, false);
  assert.match(ui.readText(), /Linux Box/);
  ui.unmount();
});

test("I2: collapsed 0 RPCs, strict dismiss-before-openScreen order, never openAgent, and desktop drawer unmount removes web keydown listener", async () => {
  resetEnv();
  currentPaseo = { hosts: { list: async () => ({ self: { serverId: "HostA", label: "MacBook" } }) } };

  const events: string[] = [];
  const openScreens: { screenId: string; params?: Record<string, string> }[] = [];
  let openAgentCalls = 0;

  const h = harness.react.createElement;
  const ui = harness.mount(() =>
    h(WorkspaceSidebar as never, {
      theme: THEME,
      layout: { compact: false, platform: "web" }, // Desktop layout!
      active: { workspace: null, agent: null },
      navigation: {
        openWorkspace() { events.push("nav.openWorkspace"); },
        openAgent() { openAgentCalls += 1; events.push("nav.openAgent"); },
      },
      dismiss: () => events.push("dismiss"),
      openScreen: (input: { screenId: string; params?: Record<string, string> }) => {
        events.push("openScreen:" + input.screenId);
        openScreens.push(input);
      },
    }),
  );
  await ui.settle();

  // Collapsed mount: 0 try.catalog.query RPCs.
  assert.equal(rpcCalls.filter(c => c.name === "try.catalog.query").length, 0);

  // 1. Top-bar Try button executes dismiss() strictly before openScreen({ screenId: "try" }).
  (ui.findButtonExact("Try")!.props.onPress as () => void)();
  ui.render();
  assert.deepEqual(events, ["dismiss", "openScreen:try"]);
  assert.equal(openAgentCalls, 0);

  // 2. Expand QuickDrawer on desktop, attach a fake DOM input with capture keydown listener, complete Shift+Enter (spawnAgent: true).
  events.length = 0;
  openScreens.length = 0;
  (ui.findButtonExact("Quick search")!.props.onPress as () => void)();
  ui.render();
  await ui.settle();

  const keydownListeners = new Set<(e: unknown) => void>();
  const fakeInputNode = {
    addEventListener: (type: string, fn: (e: unknown) => void) => {
      if (type === "keydown") keydownListeners.add(fn);
    },
    removeEventListener: (type: string, fn: (e: unknown) => void) => {
      if (type === "keydown") keydownListeners.delete(fn);
    },
  };
  const input = ui.root.findAllByType("TextInput")[0]!;
  (input.props.ref as { current: unknown }).current = fakeInputNode;
  ui.render();
  assert.equal(keydownListeners.size, 1, "web keydown capture listener attached while QuickDrawer is open");

  // Trigger Shift+Enter on web input -> executes open/create with spawnAgent: true -> dismiss() -> unmount QuickDrawer -> openScreen(jumpParams).
  const listener = [...keydownListeners][0]!;
  listener({ key: "Enter", shiftKey: true, preventDefault() {}, stopPropagation() {} });
  await ui.settle();

  const execCalls = rpcCalls.filter(c => c.name === "try.intent.execute");
  assert.equal(execCalls.length, 1);
  assert.equal(execCalls[0]!.input.spawnAgent, true, "Shift+Enter must pass spawnAgent: true to try.intent.execute");
  assert.equal(openAgentCalls, 0, "must NEVER call view.navigation.openAgent for newly created/spawned agent");
  assert.deepEqual(events, ["dismiss", "openScreen:try"]);
  assert.equal(openScreens.length, 1);
  assert.equal(openScreens[0]!.params?.jumpWorkspaceId, "ws_created");
  assert.equal(openScreens[0]!.params?.jumpHostId, "HostA");
  assert.equal(openScreens[0]!.params?.jumpAgentId, "agt_new");
  assert.ok(openScreens[0]!.params?.jumpNonce);

  // Desktop QuickDrawer MUST be unmounted and its web keydown listener removed!
  assert.equal(ui.root.findAllByType("TextInput").length, 0, "QuickDrawer unmounted on desktop after completion");
  assert.equal(keydownListeners.size, 0, "web keydown listener deterministically removed on drawer unmount");

  // Re-opening QuickDrawer and clicking 🧹 2 idle stow button executes dismiss() -> unmount -> openScreen({ screenId: "try" }).
  events.length = 0;
  openScreens.length = 0;
  (ui.findButtonExact("Quick search")!.props.onPress as () => void)();
  ui.render();
  await ui.settle();
  const stowBtn = ui.findButtonExact("🧹 2");
  assert.ok(stowBtn, "expected 🧹 2 idle stow shortcut in QuickDrawer");
  (stowBtn.props.onPress as () => void)();
  ui.render();
  await ui.settle();
  assert.deepEqual(events, ["dismiss", "openScreen:try"]);
  assert.equal(ui.root.findAllByType("TextInput").length, 0, "QuickDrawer unmounted after 🧹 N jump");
  assert.equal(openAgentCalls, 0);

  ui.unmount();
});

test("I4: explicit platform prop gating isolates localStorage/window/document strictly to platform === 'web'", async () => {
  resetEnv();
  let storageReads = 0;
  let storageWrites = 0;
  const windowListeners = new Map<string, () => void>();
  const origStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const origWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const origDocument = Object.getOwnPropertyDescriptor(globalThis, "document");

  try {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: () => { storageReads += 1; return JSON.stringify({ version: 8, state: { groupMode: "status" } }); },
        setItem: () => { storageWrites += 1; },
        removeItem: () => { storageWrites += 1; },
      },
    });
    const fakeWinDoc = {
      addEventListener: (k: string, fn: () => void) => windowListeners.set(k, fn),
      removeEventListener: (k: string) => windowListeners.delete(k),
    };
    Object.defineProperty(globalThis, "window", { configurable: true, value: fakeWinDoc });
    Object.defineProperty(globalThis, "document", { configurable: true, value: fakeWinDoc });

    const h = harness.react.createElement;
    // 1. layout: undefined -> 0 storage accesses, 0 window listeners.
    const uiUndef = harness.mount(() =>
      h(WorkspaceSidebar as never, {
        theme: THEME,
        layout: undefined,
        active: { workspace: null, agent: null },
        navigation: { openWorkspace() {}, openAgent() {} },
        dismiss() {},
        openScreen() {},
      }),
    );
    await uiUndef.settle();
    assert.equal(storageReads, 0);
    assert.equal(storageWrites, 0);
    assert.equal(windowListeners.size, 0);
    uiUndef.unmount();

    // 2. layout.platform: "ios" -> 0 storage accesses, 0 window listeners, preference edits stay in-memory.
    const uiIos = harness.mount(() =>
      h(WorkspaceSidebar as never, {
        theme: THEME,
        layout: { compact: true, platform: "ios" },
        active: { workspace: null, agent: null },
        navigation: { openWorkspace() {}, openAgent() {} },
        dismiss() {},
        openScreen() {},
      }),
    );
    await uiIos.settle();
    (uiIos.findButtonExact("显示偏好")!.props.onPress as () => void)();
    uiIos.render();
    (uiIos.findButtonExact("显示后台工作区")!.props.onPress as () => void)();
    uiIos.render();
    assert.equal(storageReads, 0);
    assert.equal(storageWrites, 0);
    assert.equal(windowListeners.size, 0);
    assert.match(uiIos.readText(), /仅本次/);
    uiIos.unmount();

    // 3. layout.platform: "web" -> reads storage, registers window/document listeners, and cleans them up on unmount.
    const uiWeb = harness.mount(() =>
      h(WorkspaceSidebar as never, {
        theme: THEME,
        layout: { compact: false, platform: "web" },
        active: { workspace: null, agent: null },
        navigation: { openWorkspace() {}, openAgent() {} },
        dismiss() {},
        openScreen() {},
      }),
    );
    await uiWeb.settle();
    assert.ok(storageReads > 0);
    assert.equal(windowListeners.size, 3);
    (uiWeb.findButtonExact("显示偏好")!.props.onPress as () => void)();
    uiWeb.render();
    (uiWeb.findButtonExact("显示后台工作区")!.props.onPress as () => void)();
    uiWeb.render();
    assert.ok(storageWrites > 0);
    uiWeb.unmount();
    assert.equal(windowListeners.size, 0);
  } finally {
    if (origStorage) Object.defineProperty(globalThis, "localStorage", origStorage);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
    if (origWindow) Object.defineProperty(globalThis, "window", origWindow);
    else delete (globalThis as { window?: unknown }).window;
    if (origDocument) Object.defineProperty(globalThis, "document", origDocument);
    else delete (globalThis as { document?: unknown }).document;
  }
});
