import assert from "node:assert/strict";
import { assertFixedIcons, registerWorkbenchHost, session, space, THEME } from "./workbench-harness.ts";
import { test } from "node:test";
import { createInMemoryReact, type HostProps } from "./in-memory-react.ts";
import type { AgentRef, WorkspaceRef } from "@getpaseo/plugin/client";
import type { TaskAgentSnapshot, TaskWorkspaceSnapshot } from "../client/task-tree/types.ts";

const { trySettings } = await import("../shared/settings.ts");
const harness = createInMemoryReact();

let rpcHookCalls = 0;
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
let spaces: TaskWorkspaceSnapshot[] = [];
let sessions: TaskAgentSnapshot[] = [];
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
    rpcHookCalls += 1;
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
  useWorkspaces: () => spaces.map(w => w.ref),
  useAgents: () => sessions.map(a => a.ref),
  useProject: () => null,
  useWorkspace: (ref: WorkspaceRef) => spaces.find(w => w.ref === ref),
  useAgent: (ref: AgentRef) => sessions.find(a => a.ref === ref),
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
    Icon: "Icon", SidebarRow: "SidebarRow",
    useToast: () => ({ show: (msg: string) => toastLog.push(msg), error: (msg: string) => toastLog.push("Error: " + msg) }),
  },
};
registerWorkbenchHost(modules);

const { WorkspaceSidebar } = await import("../client/workspace-sidebar.tsx");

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
  spaces = [];
  sessions = [];
  rpcHookCalls = 0;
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
  spaces = [];
  sessions = [];
  rpcHookCalls = 0;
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

  assert.equal(rpcHookCalls, 0);
  assert.equal(remoteBorrows.length, 0);
  const board = ui.findButtonExact("Work board")!;
  const toolbar = board.parent!;
  assert.deepEqual(toolbar.findAllByType("Icon").map(i => i.props.name),
    ["LayoutDashboard", "Search", "Zap", "SlidersHorizontal"]);
  assertFixedIcons(ui.root);
  for (const icon of toolbar.findAllByType("Icon")) {
    assert.equal(icon.props.size, 15);
    assert.equal((icon.parent!.parent!.props.style as HostProps).width, 28);
  }
  (board.props.onPress as () => void)();
  assert.deepEqual(events.splice(0), ["dismiss", "openScreen:board"]);
  assert.deepEqual(openScreens.splice(0), [{ screenId: "board" }]);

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
  assert.equal((input.props.style as HostProps).outlineWidth, 0);
  assert.equal((input.props.style as HostProps).outlineColor, "transparent");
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
    (uiIos.findButtonExact("Display preferences")!.props.onPress as () => void)();
    uiIos.render();
    (uiIos.findButtonExact("Show background workspaces")!.props.onPress as () => void)();
    uiIos.render();
    assert.equal(storageReads, 0);
    assert.equal(storageWrites, 0);
    assert.equal(windowListeners.size, 0);
    assert.match(uiIos.readText(), /This session only/);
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
    (uiWeb.findButtonExact("Display preferences")!.props.onPress as () => void)();
    uiWeb.render();
    (uiWeb.findButtonExact("Show background workspaces")!.props.onPress as () => void)();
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

async function mountWorkbench(workspaces: TaskWorkspaceSnapshot[], agents: TaskAgentSnapshot[], compact = false) {
  resetEnv();
  spaces = workspaces;
  sessions = agents;
  const calls: string[] = [];
  const api = {
    hosts: { list: async () => { throw new Error("unexpected host lookup"); } },
    workspaces: {
      ref: (ref: WorkspaceRef) => ({
        archive: async () => {
          calls.push("archive " + ref.id);
          return { workspaceId: ref.id, archivedAt: "now", error: null };
        },
        setPinned: async (value: boolean) => {
          calls.push("pin " + ref.id + " " + value);
          const pinnedAt = value ? "now" : null;
          spaces = spaces.map(w => w.ref.key === ref.key ? { ...w, pinnedAt } : w);
          return { pinnedAt };
        },
      }),
    },
    agents: {
      ref: (ref: AgentRef) => ({ archive: async () => {
        calls.push("session " + ref.id);
        return { archivedAt: "now" };
      } }),
    },
  };
  currentPaseo = api;
  const ui = harness.mount(() => harness.react.createElement(WorkspaceSidebar as never, {
    theme: THEME, layout: { compact, platform: "web" }, active: { agent: null, workspace: null },
    navigation: {
      openAgent: (ref: AgentRef) => calls.push("open agent " + ref.id),
      openWorkspace: (ref: WorkspaceRef) => calls.push("open workspace " + ref.id),
    },
    dismiss() {}, openScreen() {},
  }));
  await ui.settle();
  assert.equal(rpcHookCalls, 0);
  assert.deepEqual(remoteBorrows, []);
  assert.deepEqual(calls, []);
  const press = async (label: string) => {
    const node = ui.findButtonExact(label);
    assert(node, "missing " + label + " in " + ui.readText().slice(0, 450));
    (node.props.onPress as () => void)();
    ui.render();
    await ui.settle();
  };
  return { ui, calls, press, api };
}

test("unified rows include 49 empty worktrees, one nested session and its separately actionable worktree", async () => {
  const base = space("primary", { kind: "directory" });
  const parent = session("Parent task", base, { status: "running" });
  const branch = space("topic-branch", { parentWorkspace: base.ref, branch: "feat/related" });
  const child = session("Inspect code", branch, { parentAgent: parent.ref });
  const shells = Array.from({ length: 49 }, (_, i) => space("empty-" + i));
  const { ui, calls, press } = await mountWorkbench([base, branch, ...shells], [parent, child]);
  assert.equal(ui.findButtonPrefix("Open workspace empty-"), undefined);
  assert.equal(ui.findButtonPrefix("Open Inspect code"), undefined);
  const finished = ui.findButtonExact("Expand group Finished")!;
  assert.match(finished.textContent(), /49/);
  assert.equal(finished.parent, ui.findButtonExact("Archive finished")!.parent);
  await press("Expand group Finished");
  const rows = ui.root.findAllByType("Pressable").filter(p => String(p.props.accessibilityLabel).startsWith("Open workspace empty-"));
  assert.equal(rows.length, 49);
  await press("Expand Parent task");
  assertFixedIcons(ui.root);
  const agent = ui.findButtonPrefix("Open Inspect code")!;
  assert.match(agent.textContent(), /related/);
  assert.equal(agent.findAllByType("Icon")[0]?.props.name, "Bot");
  const worktree = ui.findButtonPrefix("Open workspace topic-branch")!;
  assert.equal(worktree.findAllByType("Icon")[0]?.props.name, "GitBranch");
  await press(String(worktree.props.accessibilityLabel));
  await press("Archive this worktree topic-branch");
  assert.deepEqual(calls, ["open workspace topic-branch", "archive topic-branch"]);
  assert.equal(toastLog.at(-1), "Archived 1 workspace");
  ui.unmount();
});

test("compact child sessions use the available width without repeating their workspace changes", async () => {
  const base = space("primary", { kind: "directory", diffStat: { additions: 11, deletions: 7 } });
  const parent = session("Main task", base, { status: "running" });
  const child = session("Check layout", base, { parentAgent: parent.ref });
  const { ui, press } = await mountWorkbench([base], [parent, child], true);
  await press("Expand Main task");
  const badge = ui.findButtonExact("Work board")!.parent!.findAllByType("Text").find(t => t.textContent() === "1")!;
  assert.equal((badge.props.style as HostProps).color, THEME.colors.foreground);
  assert.equal((badge.parent!.props.style as HostProps).backgroundColor, THEME.colors.surface2);
  const main = ui.findButtonPrefix("Open Main task")!;
  const summary = main.findAllByType("Text").find(t => t.textContent().startsWith("1/2"))!;
  assert.equal((summary.props.style as HostProps).color, THEME.colors.foreground);
  assert.match(main.textContent(), /\+11.*−7/);
  const nested = ui.findButtonPrefix("Open Check layout")!;
  assert.equal(nested.parent!.children.at(-1), nested);
  assert.doesNotMatch(nested.textContent(), /\+11|−7/);
  assertFixedIcons(ui.root);
  ui.unmount();
});

test("finished group separates dirty and clean targets, keeps the warning visible while folded and supports cancellation", async () => {
  const dirty = space("changed", { diffStat: { additions: 1200, deletions: 3 } });
  const { ui, press, calls } = await mountWorkbench([space("clean"), dirty], []);
  await press("Archive finished");
  assert.deepEqual(calls, []);
  assert.match(ui.readText(), /uncommitted changes.*removes the directories/);
  assertFixedIcons(ui.root);
  const danger = ui.findButtonExact("Archive all (2)")!;
  assert.equal((danger.props.style as HostProps).backgroundColor, THEME.colors.surface2);
  assert.equal((danger.props.style as HostProps).borderColor, THEME.colors.statusDanger);
  const clean = ui.findButtonExact("Archive clean only (1)")!;
  assert.equal((clean.props.style as HostProps).borderColor, THEME.colors.accent);
  for (const button of [clean, danger]) {
    assert.equal((button.props.style as HostProps).backgroundColor, THEME.colors.surface2);
    const text = button.findAllByType("Text")[0]!.props.style as HostProps;
    assert.equal(text.color, THEME.colors.foreground);
    assert.equal(text.fontWeight, "600");
  }
  await press("Cancel");
  assert.equal(ui.findButtonPrefix("Archive all"), undefined);
  await press("Archive finished");
  await press("Archive clean only (1)");
  assert.deepEqual(calls, ["archive clean"]);
  await press("Archive finished");
  await press("Archive all (2)");
  assert.deepEqual(calls, ["archive clean", "archive changed", "archive clean"]);
  assert.equal(toastLog.at(-1), "Archived 2 workspaces");
  await press("Expand group Finished");
  assert.match(ui.readText(), /\+1\.2k.*−3/);
  ui.unmount();
});

test("desktop hover keeps separate action slots stable, toggles pin and archives a clean topic child first", async () => {
  const base = space("primary", { kind: "directory" });
  const derived = space("derived", { parentWorkspace: base.ref });
  const parent = session("Release prep", base);
  const { ui, calls, press } = await mountWorkbench([derived, base], [parent]);
  await press("Expand group Finished");
  const center = ui.findButtonPrefix("Open Release prep")!;
  const outer = center.parent!;
  const archive = ui.findButtonExact("Archive topic Release prep")!;
  assert.equal(outer.children.length, 3);
  assert.equal(archive.parent!.parent, outer);
  assert.equal(center.findAllByType("Pressable").length, 1);
  assert.equal((archive.props.style as HostProps).opacity, 0.65);
  assert.equal((archive.parent!.props.style as HostProps).width, 50);
  (outer.props.onHoverIn as () => void)();
  ui.render();
  assert.equal((ui.findButtonExact("Pin workspace Release prep")!.parent!.props.style as HostProps).width, 50);
  await press("Pin workspace Release prep");
  await press("Unpin workspace Release prep");
  await press("Archive topic Release prep");
  assert.deepEqual(calls, ["pin primary true", "pin primary false", "archive derived", "archive primary"]);
  ui.unmount();
});

test("compact risk confirmation is exclusive, checks live state and blocks all offline calls", async () => {
  const base = space("primary", { kind: "directory" });
  const active = session("Active work", base);
  const hidden = session("Hidden helper", base, { parentAgent: active.ref, background: true, status: "running" });
  const dirty = space("uncommitted", { diffStat: { additions: 8, deletions: 1 } });
  const { ui, calls, press } = await mountWorkbench([base, dirty], [active, hidden], true);
  assert.equal((ui.findButtonExact("Pin workspace Active work")!.props.style as HostProps).width, 34);
  await press("Expand group Finished");
  await press("Archive topic Active work");
  assert.match(ui.readText(), /Running tasks.*closes the selected sessions/);
  assert.doesNotMatch(ui.readText(), /Hidden helper|removes the directories/);
  await press("Archive topic uncommitted");
  assert.equal(ui.root.findAllByType("View").filter(v => v.props.accessibilityRole === "alert").length, 1);
  assert.match(ui.readText(), /removes the directories/);
  assert.deepEqual(calls, []);
  await press("Archive all");
  assert.deepEqual(calls, ["archive uncommitted"]);
  await press("Archive topic Active work");
  currentHosts = [];
  ui.render();
  await press("Archive all");
  assert.match(toastLog.at(-1)!, /offline/);
  currentHosts = [{ serverId: "HostA", label: "Local", status: "offline" }];
  ui.render();
  await press("Archive topic uncommitted");
  assert.deepEqual(calls, ["archive uncommitted"]);
  assert.match(toastLog.at(-1)!, /offline/);
  ui.unmount();
});

test("clean finished batch archives only visible roots and leaves other sessions in shared workspaces alone", async () => {
  const shared = space("shared", { kind: "directory" });
  const done = session("Complete task", shared);
  const active = session("Active task", shared, { status: "running" });
  const pinned = space("pinned", { pinnedAt: "today" });
  const { ui, calls, press } = await mountWorkbench([shared, space("empty"), pinned], [done, active]);
  await press("Archive finished");
  assert.deepEqual(new Set(calls), new Set(["session Complete task", "archive empty"]));
  assert.equal(ui.findButtonPrefix("Archive all"), undefined);
  assert.equal(toastLog.at(-1), "Archived 1 workspace");
  ui.unmount();
});

test("busy rows reject double submission and failed worktree archives report an error without closing the parent", async () => {
  const base = space("parent", { kind: "directory", pinnedAt: "today" });
  const derived = space("derived", { parentWorkspace: base.ref });
  const { ui, calls, api } = await mountWorkbench([base, derived], [session("Release", base)]);
  let finish!: () => void;
  const wait = new Promise<void>(resolve => { finish = resolve; });
  const original = api.workspaces.ref;
  api.workspaces.ref = ref => ({
    ...original(ref),
    archive: async () => {
      const response = await original(ref).archive();
      await wait;
      throw new Error("Cannot close " + response.workspaceId);
    },
  });
  const label = "Archive topic Release";
  const run = ui.findButtonExact(label)!.props.onPress as () => Promise<void>;
  const submitted = run();
  run();
  ui.render();
  assert.equal(ui.findButtonExact(label)!.props.disabled, true);
  assert.match(ui.readText(), /Archiving/);
  finish();
  await submitted;
  await ui.settle();
  assert.deepEqual(calls, ["archive derived"]);
  assert.match(toastLog.at(-1)!, /Error: .*not be archived/);
  assert.equal(ui.findButtonExact(label)!.props.disabled, false);
  ui.unmount();
});

test("flat workspace archive closes just the selected workspace and reconfirms changed risks", async () => {
  const base = space("base", { kind: "directory", indicator: "running" });
  const child = space("linked", { parentWorkspace: base.ref });
  const { ui, press, calls } = await mountWorkbench([base, child], []);
  await press("Display preferences");
  await press("Show a flat workspace list");
  await press("Display preferences");
  await press("Archive workspace base");
  assert.match(ui.readText(), /Running tasks/);
  spaces = [{ ...base, diffStat: { additions: 2, deletions: 1 } }, child];
  ui.render();
  await ui.settle();
  await press("Archive all");
  assert.deepEqual(calls, []);
  assert.match(toastLog.at(-1)!, /selection changed/);
  await press("Archive workspace base");
  assert.match(ui.readText(), /uncommitted changes/);
  await press("Archive all");
  assert.deepEqual(calls, ["archive base"]);
  ui.unmount();
});
