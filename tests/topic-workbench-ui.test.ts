import assert from "node:assert/strict";
import { test } from "node:test";
import type { AgentRef, WorkspaceRef } from "@getpaseo/plugin/client";
import type { TaskAgentSnapshot, TaskWorkspaceSnapshot } from "../client/task-tree/types.ts";
import { createInMemoryReact, type HostProps } from "./in-memory-react.ts";
import { assertFixedIcons, registerWorkbenchHost, session, space, THEME } from "./workbench-harness.ts";

const harness = createInMemoryReact();
const events: unknown[] = [];
let layoutRemoved = false;
let spaces: TaskWorkspaceSnapshot[] = [];
let agents: TaskAgentSnapshot[] = [];
type Refresh = (w: WorkspaceRef) => Promise<{ gitRuntime?: { isDirty: boolean } } | null>;
let inspect: Refresh | undefined;
let kept: string | undefined;
let archive: (w: WorkspaceRef) => Promise<void> = async () => {};
const hosts = [
  { serverId: "HostA", label: "Local", status: "online" },
  { serverId: "Remote /?#", label: "Studio", status: "online" },
  { serverId: "down", label: "Away", status: "offline" },
];
const unexpected = () => { throw new Error("unexpected RPC or host lookup"); };
const api = {
  hosts: { list: unexpected },
  workspaces: { ref: (w: WorkspaceRef) => ({
    refresh: inspect && (() => inspect!(w)),
    archive: async () => {
      events.push("archive " + w.id);
      await archive(w);
      return { archivedAt: "now", error: null, directoryLeftBehind: kept === w.id ? { reason: "dirty" } : null };
    },
  }) },
  agents: { ref: (a: AgentRef) => ({ archive: async () => {
    events.push("agent " + a.id);
    return { archivedAt: "now" };
  } }) },
};
const Modal = Object.assign((p: HostProps) => harness.jsxRuntime.jsx("Modal", p), { Content: "Modal.Content" });
type Dictionary = { resources: Record<string, Record<string, string>> };
registerWorkbenchHost({
  react: harness.react, "react/jsx-runtime": harness.jsxRuntime,
  "react-native": { Text: "Text", View: "View", Pressable: "Pressable" },
  "@getpaseo/plugin/client": {
    useHosts: () => hosts, usePaseo: () => api, useRpc: unexpected, getPaseoClient: unexpected,
    useAgents: () => agents.map(a => a.ref), useWorkspaces: () => spaces.map(w => w.ref), useProjects: () => [],
    useProject: () => null, useAgent: (r: AgentRef) => agents.find(a => a.ref.key === r.key),
    useWorkspace: (r: WorkspaceRef) => spaces.find(w => w.ref.key === r.key),
    openExternalUrl: async (url: string) => { events.push(url); },
    useWorkspaceLayout: (id: string) => ({ open: (...args: unknown[]) => {
      events.push([id, ...args]);
      if (layoutRemoved) throw new Error("workspace removed");
    } }),
    defineTranslations: (d: Dictionary) => d,
    useTranslation: (d: Dictionary) => ({ locale: "en", t: (key: string) => d.resources.en[key] }),
  },
  "@getpaseo/plugin/client/ui": {
    Icon: "Icon", ComposerPill: "ComposerPill", ScrollView: "ScrollView", TextInput: "TextInput", Modal,
    useToast: () => ({ show: (s: string) => events.push(s), error: (s: string) => events.push("error " + s) }),
  },
});
const { BoardScreen } = await import("../client/board-screen.tsx");
const { TopicProgressPill, TopicProgressPopover } = await import("../client/topic-pill.tsx");
const { messages } = await import("../client/i18n.ts");
const main = space("primary", { kind: "directory", projectDisplayName: "Research" });
const root = session("Parent task", main);
const local = session("Local child", main, { parentAgent: root.ref });
const remote = space("sandbox /?#", { parentWorkspace: main.ref, hostId: hosts[1].serverId, branch: "feat/tiles" });
const child = session("Child /?#", remote, { parentAgent: root.ref, status: "running" });

async function mount(component: unknown, ws: TaskWorkspaceSnapshot[], sessions: TaskAgentSnapshot[], props: HostProps = {}) {
  events.length = 0;
  layoutRemoved = false;
  inspect = undefined;
  kept = undefined;
  spaces = ws;
  agents = sessions;
  archive = async () => {};
  const ui = harness.mount(() => harness.react.createElement(component as never, {
    theme: THEME, host: { id: "HostA" }, workspaceId: main.ref.id, agentId: root.ref.id,
    layout: { platform: "web", compact: false }, params: {},
    navigation: { supportsFocusHost: true, openAgent: (v: unknown) => events.push(v), openWorkspace: (v: unknown) => events.push(v) },
    openPopover: (fn: unknown) => events.push(fn), close: () => events.push("close"),
    openScreen: (v: unknown) => events.push(v), ...props,
  }));
  async function refresh() {
    ui.render();
    await ui.settle();
  }
  async function press(label: string) {
    const button = ui.findButtonExact(label);
    assert.ok(button, label + " missing in " + ui.readText().slice(0, 330));
    assert.ok(!button.props.disabled);
    (button.props.onPress as () => void)();
    await refresh();
  }
  await ui.settle();
  assert.deepEqual(events, []);
  return { ui, refresh, press, pill: () => ui.root.findAllByType("ComposerPill")[0]?.props };
}

test("locale keys agree and the quiet pill stays subscribed to child, worktree and receipt updates", async () => {
  const { en, "zh-CN": zh } = (messages as Dictionary).resources;
  assert.deepEqual(Object.keys(en).sort(), Object.keys(zh).sort());
  const { ui, refresh, pill } = await mount(TopicProgressPill, [main], [root]);
  assert.equal(pill(), undefined);
  agents = [root, { ...local, status: "running" }];
  await refresh();
  assert.match(String(pill().label), /1\/2/);
  assert.match(String(pill().title), /Parent task.*Subtasks 0\/1/);
  (pill().onPress as () => void)();
  assert.deepEqual(events, [TopicProgressPopover]);
  agents = [root];
  spaces = [main, remote];
  await refresh();
  assert.match(String(pill().title), /Worktrees 1/);
  spaces = [main];
  agents = [{ ...root, labels: { "task-tree.run": "r1", "task-tree.verified": "r1" } }];
  await refresh();
  assert.equal(pill().label, "✓ Verified");
  agents = [root];
  await refresh();
  assert.equal(pill(), undefined);
  ui.unmount();
});

test("pill lookup uses host and unique ownership, never guesses a shared workspace", async () => {
  const duplicate = session(root.ref.id, remote, { pendingPermissionCount: 1 });
  const { ui, pill } = await mount(TopicProgressPill, [main, remote], [duplicate, root, local], { agentId: local.ref.id });
  assert.equal(pill().label, "Subtask");
  ui.unmount();
  const fallback = await mount(TopicProgressPill, [main], [root, local], { agentId: "missing" });
  assert.ok(fallback.pill());
  agents = [root, local, session("Other root", main)];
  await fallback.refresh();
  assert.equal(fallback.pill(), undefined);
  fallback.ui.unmount();
});

test("popover uses focused and beside layouts, encoded external routes, live risk and child-first archive", async () => {
  const { ui, press, refresh } = await mount(TopicProgressPopover, [main, remote], [root, local, child]);
  assertFixedIcons(ui.root);
  assert.equal(ui.findButtonExact("Split Parent task"), undefined);
  for (const [label, type] of [["Open Local child", "focused"], ["Split Local child", "beside"]]) {
    await press(label);
    assert.deepEqual(events.splice(0), [
      "close", ["primary", { panelId: "paseo/agent", params: { agentId: "Local child" } }, { placement: { type } }],
    ]);
  }
  await press("Open Child /?#");
  await press("Open sandbox /?#");
  assert.deepEqual(events.splice(0), [
    "close", "paseo://h/Remote%20%2F%3F%23/agent/Child%20%2F%3F%23",
    "close", "paseo://h/Remote%20%2F%3F%23/workspace/sandbox%20%2F%3F%23",
  ]);
  await press("Archive topic");
  assert.match(ui.readText(), /Running tasks.*removes the directories/);
  await press("Cancel");
  agents = [root, local, { ...child, status: "idle", requiresAttention: true, attentionReason: "finished" }];
  spaces = [main, { ...remote, diffStat: { additions: 5, deletions: 1 } }];
  await refresh();
  assert.match(ui.readText(), /Completed.*\+5 −1/);
  await press("Archive topic");
  assert.match(ui.readText(), /uncommitted changes/);
  assert.deepEqual(events, []);
  await press("Archive all");
  assert.deepEqual(events, ["archive sandbox /?#", "archive primary", "Archived 2 workspaces", "close"]);
  ui.unmount();
});

test("compact child can go back to the main session and clean archive closes immediately", async () => {
  const { ui, press } = await mount(TopicProgressPopover, [main], [root, local], {
    agentId: local.ref.id, layout: { platform: "ios", compact: true },
  });
  assert.equal(ui.findButtonPrefix("Split "), undefined);
  await press("Back to main session");
  assert.deepEqual(events.splice(0), [
    "close", ["primary", { panelId: "paseo/agent", params: { agentId: "Parent task" } }, { placement: { type: "focused" } }],
  ]);
  await press("Archive topic");
  assert.deepEqual(events, ["archive primary", "Archived 1 workspace", "close"]);
  ui.unmount();
});

test("board mounts without RPCs, filters live topics and navigates to hosts and children", async () => {
  const localTree = space("Local tree", { directory: "/fixture/example" });
  const other = space("Studio tree", { hostId: remote.ref.hostId });
  const alert = session("Review task", other, { pendingPermissionCount: 1 });
  const { ui, press, refresh } = await mount(BoardScreen, [main, remote, localTree, other], [root, child, alert]);
  const input = ui.root.findAllByType("TextInput")[0]!.props;
  assert.equal((input.style as HostProps).outlineWidth, 0);
  assert.equal((input.style as HostProps).outlineColor, "transparent");
  assertFixedIcons(ui.root);
  assert.doesNotMatch(ui.readText(), /Work and cleanup board/);
  await press("Open Parent task");
  assert.deepEqual(events.pop(), { agentId: root.ref.id, serverId: "HostA", focusHost: true });
  await press("Try");
  await press("Open Child /?#");
  await press("Open sandbox /?#");
  assert.deepEqual(events.splice(0), [{ screenId: "try" },
    { agentId: child.ref.id, serverId: remote.ref.hostId, focusHost: true },
    { workspaceId: remote.ref.id, serverId: remote.ref.hostId, focusHost: true }]);
  await press("Studio (1) Online");
  assert.match(ui.readText(), /Review task/);
  assert.doesNotMatch(ui.readText(), /Parent task/);
  await press("All hosts (3)");
  for (const [query, match] of [["TILES", /Parent task/], ["research", /Parent task/], ["example", /Local tree/]] as const) {
    (input.onChangeText as (value: string) => void)(query);
    await refresh();
    assert.match(ui.readText(), match);
    assert.doesNotMatch(ui.readText(), /Review task/);
  }
  ui.unmount();
});

test("one click clears 49 online clean shells across hosts and excludes pinned, dirty, offline and blocked rows", async () => {
  const shells = Array.from({ length: 49 }, (_, i) => space("shell-" + i, { hostId: hosts[i % 2].serverId }));
  const blocked = space("foreign", { kind: "directory" });
  const visitor = session("Visitor", blocked, { parentAgent: root.ref });
  const rest = [main, blocked, space("pinned", { pinnedAt: "now" }), space("offline", { hostId: "down" }),
    space("changed", { diffStat: { additions: 1, deletions: 0 } })];
  const { ui, press, refresh } = await mount(BoardScreen, [...shells, ...rest], [{ ...root, status: "running" }, visitor]);
  await press("Archive all clean idle topics (49)");
  await ui.settle(200);
  assert.deepEqual(events.slice(0, -1).sort(), shells.map(w => "archive " + w.ref.id).sort());
  assert.equal(events.at(-1), "Archived 49 workspaces");
  assert.equal(ui.root.findAllByType("Modal").length, 0);
  spaces = rest;
  await refresh();
  assert.ok(ui.findButtonExact("Archive all clean idle topics (0)")!.props.disabled);
  ui.unmount();
});

test("board selection, dirty split, live confirmation guard and running card modal", async () => {
  const dirty = space("changed", { diffStat: { additions: 20, deletions: 3 } });
  const { ui, press, refresh } = await mount(BoardScreen, [main, dirty, space("empty")], [{ ...root, status: "running" }]);
  await press("Select empty worktrees only");
  assert.equal((ui.findButtonExact("Select changed")!.props.accessibilityState as HostProps).checked, true);
  await press("Clear selection");
  await press("Select changed");
  await press("Select changed");
  assert.equal(ui.findButtonPrefix("Archive selected"), undefined);
  await press("Select changed");
  await press("Select empty");
  await press("Archive selected (2)");
  assert.equal(ui.root.findAllByType("Modal").length, 1);
  assertFixedIcons(ui.root);
  assert.deepEqual(events, []);
  await press("Archive clean only (1)");
  assert.deepEqual(events.splice(0), ["archive empty", "Archived 1 workspace"]);
  await press("Select all");
  await press("Archive selected (2)");
  await press("Archive all (2)");
  assert.deepEqual(events.splice(0), ["archive changed", "archive empty", "Archived 2 workspaces"]);
  await press("Archive Parent task");
  assert.match(ui.readText(), /Running tasks/);
  agents = [root];
  await refresh();
  await press("Archive all");
  assert.match(String(events.pop()), /selection changed/);
  assert.deepEqual(events, []);
  ui.unmount();
});

test("pill keeps important states short and updates its popover without capturing a snapshot", async () => {
  const { ui, pill, refresh } = await mount(TopicProgressPill, [main], [root, local]);
  for (const [reason, label] of [["permission", "Your input"], ["error", "Failed"], ["other", "Review"]]) {
    agents = [root, { ...local, requiresAttention: true, attentionReason: reason }];
    await refresh();
    assert.equal(pill().label, label);
    assert.ok(String(pill().label).length <= 10);
    (pill().onPress as () => void)();
    assert.equal(events.pop(), TopicProgressPopover);
  }
  ui.unmount();
});

test("board shows progress during a batch and blocks offline archives before SDK calls", async () => {
  const offline = space("offline", { hostId: "down" });
  const { ui, press, refresh } = await mount(BoardScreen, [main, offline, space("clean")], []);
  await press("Archive offline");
  assert.match(String(events.shift()), /offline/);
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  archive = async () => { if (events.length === 2) await waiting; };
  await press("Archive all clean idle topics (2)");
  assert.ok(ui.findButtonExact("Archiving 1/2")?.props.disabled);
  release();
  await refresh();
  assert.equal(events.pop(), "Archived 2 workspaces");
  assert.deepEqual(events.sort(), ["archive clean", "archive primary"]);
  ui.unmount();
});

test("same-host other workspaces use the external route, never a focused local panel", async () => {
  const linked = space("Second worktree", { parentWorkspace: main.ref });
  const sibling = session("Linked child", linked, { parentAgent: root.ref });
  const { ui, press } = await mount(TopicProgressPopover, [main, linked], [root, sibling]);
  assert.equal(ui.findButtonExact("Split Linked child"), undefined);
  await press("Open Linked child");
  assert.deepEqual(events, ["close", "paseo://h/HostA/agent/Linked%20child"]);
  ui.unmount();
});

test("review, running and idle metrics partition the visible list including ordinary review reminders", async () => {
  const alerts = [space("Notice one", { indicator: "attention" }), space("Notice two", { indicator: "attention" })];
  const { ui, press } = await mount(BoardScreen, [
    ...alerts, main, space("Alert", { hostId: remote.ref.hostId, indicator: "failed" }), space("Running", { indicator: "running" }),
  ], []);
  const metric = (label: string) => {
    const title = ui.root.findAllByType("Text").find(node => node.textContent() === label)!;
    return Number(title.parent!.parent!.findAllByType("Text")[1]!.textContent());
  };
  assert.equal(metric("Decisions and failures / Needs review"), 3);
  assert.match(ui.readText(), /Decisions and failures \/ Needs review · 3/);
  await press("Local (4) Online");
  assert.match(ui.readText(), /Needs review · 2/);
  assert.deepEqual(["Needs review", "In progress", "Idle and finished"].map(metric), [2, 1, 1]);
  ui.unmount();
});

test("bulk controls skip pinned roots, pinned worktrees, offline hosts and offline descendants", async () => {
  const parent = space("Base with pin");
  const pinnedChild = space("Pinned branch", { parentWorkspace: parent.ref, pinnedAt: "now" });
  const down = space("Offline", { hostId: "down", kind: "directory" });
  const linked = space("Base offline");
  const linkedChild = space("Offline branch", { hostId: "down", parentWorkspace: linked.ref });
  const helper = session("Remote helper", down, { background: true, parentAgent: root.ref });
  const { ui, press } = await mount(BoardScreen, [
    main, parent, pinnedChild, down, linked, linkedChild, space("Pinned", { pinnedAt: "now" }),
    space("Empty"), space("Checkout", { kind: "directory" }),
  ], [root, helper]);
  for (const name of ["Parent task", "Base with pin", "Offline", "Base offline", "Pinned"]) {
    assert.equal(ui.findButtonExact("Select " + name), undefined);
    assert.ok(ui.findButtonExact("Archive " + name), name + " missing in " + ui.readText());
  }
  assert.ok(ui.findButtonExact("Archive all clean idle topics (2)"));
  await press("Select empty worktrees only");
  assert.ok(ui.findButtonExact("Archive selected (1)"));
  await press("Select all");
  await press("Archive selected (2)");
  assert.deepEqual(events, ["archive Checkout", "archive Empty", "Archived 2 workspaces"]);
  ui.unmount();
});

test("leaving the idle selection clears stale checks and partial failures clear submitted selections", async () => {
  const first = space("First");
  const second = space("Second");
  const { ui, press, refresh } = await mount(BoardScreen, [first, second], []);
  for (const next of [[{ ...first, indicator: "running" }, second], [{ ...first, pinnedAt: "now" }, second], [second]]) {
    await press("Select all");
    spaces = next;
    await refresh();
    assert.ok(ui.findButtonExact("Archive selected (1)"));
    spaces = [first, second];
    await refresh();
    assert.equal((ui.findButtonExact("Select First")!.props.accessibilityState as HostProps).checked, false);
    assert.equal((ui.findButtonExact("Select Second")!.props.accessibilityState as HostProps).checked, true);
  }
  await press("Select all");
  archive = async w => { if (w.id === "Second") throw new Error("still open"); };
  await press("Archive selected (2)");
  assert.match(String(events.at(-1)), /error Some items/);
  assert.equal(ui.findButtonPrefix("Archive selected"), undefined);
  ui.unmount();
});

test("filter changes close pending confirmations and a newly pinned selection cannot be confirmed", async () => {
  const dirty = space("changed", { diffStat: { additions: 10, deletions: 0 } });
  const { ui, press, refresh } = await mount(BoardScreen, [dirty], []);
  await press("Select all");
  await press("Archive selected (1)");
  await press("Local (1) Online");
  assert.equal(ui.findButtonPrefix("Archive selected"), undefined);
  assert.equal(ui.root.findAllByType("Modal").length, 0);
  await press("Archive changed");
  const input = ui.root.findAllByType("TextInput")[0]!;
  (input.props.onChangeText as (s: string) => void)("change");
  await refresh();
  assert.equal(ui.root.findAllByType("Modal").length, 0);
  await press("Select all");
  await press("Archive selected (1)");
  spaces = [{ ...dirty, pinnedAt: "now" }];
  await refresh();
  await press("Archive all (1)");
  assert.match(String(events.pop()), /selection changed/);
  assert.deepEqual(events, []);
  ui.unmount();
});

test("quick cleanup retains the prompted topics when a change is discovered just before execution", async () => {
  const diffStat = { additions: 0, deletions: 0 };
  const { ui, press } = await mount(BoardScreen, [space("changed", { diffStat }), space("empty")], []);
  diffStat.additions = 5;
  await press("Archive all clean idle topics (2)");
  assert.deepEqual(events, []);
  await press("Archive clean only (1)");
  assert.deepEqual(events, ["archive empty", "Archived 1 workspace"]);
  ui.unmount();
});

test("local panel failures close the popover before reporting an unavailable workspace", async () => {
  const { ui, press } = await mount(TopicProgressPopover, [main], [root, local]);
  layoutRemoved = true;
  for (const label of ["Open Local child", "Split Local child"]) {
    await press(label);
    assert.equal(events.shift(), "close");
    assert.ok(Array.isArray(events.shift()));
    assert.match(String(events.shift()), /error Could not open/);
  }
  ui.unmount();
});

test("selected buttons and board and popover icons use the high contrast foreground", async () => {
  const sessions = [{ ...root, status: "running" }, { ...local, status: "running" }];
  for (const component of [BoardScreen, TopicProgressPopover]) {
    const { ui } = await mount(component, [main], sessions);
    const icons = ui.root.findAllByType("Icon").filter(i => i.props.name === "Bot");
    assert.ok(icons.length);
    for (const icon of icons) assert.equal(icon.props.color, THEME.colors.foreground);
    if (component === BoardScreen) {
      const selected = ui.findButtonExact("All hosts (1)")!;
      const style = selected.props.style as HostProps;
      assert.equal(style.backgroundColor, THEME.colors.surface2);
      assert.equal(style.borderColor, THEME.colors.accent);
      const text = selected.findAllByType("Text")[0]!.props.style as HostProps;
      assert.equal(text.color, THEME.colors.foreground);
      assert.equal(text.fontWeight, "600");
    }
    ui.unmount();
  }
});

test("binary-only changes require confirmation and kept worktree directories are reported", async () => {
  const png = { ...remote, diffStat: null };
  const { ui, press } = await mount(TopicProgressPopover, [main, png], [root]);
  const checked: string[] = [];
  inspect = async w => {
    checked.push(w.id);
    return { gitRuntime: { isDirty: w.id === png.ref.id } };
  };
  kept = png.ref.id;
  const style = ui.findButtonExact("Archive topic")!.props.style as HostProps;
  assert.equal(style.alignItems, "center");
  assert.equal(style.justifyContent, "center");
  await press("Archive topic");
  assert.deepEqual(checked.sort(), [main.ref.id, png.ref.id]);
  assert.deepEqual(events, []);
  assert.match(ui.readText(), /uncommitted changes: 1.*removes the directories/);
  await press("Archive all");
  assert.deepEqual(events, ["archive sandbox /?#", "archive primary", "Archived 2 workspaces (directories retained for 1)", "close"]);
  ui.unmount();
});

test("quick cleanup skips the entire binary-dirty topic, including its otherwise clean parent", async () => {
  const { ui, press, refresh } = await mount(BoardScreen, [main, remote, space("safe")], [root]);
  inspect = async w => ({ gitRuntime: { isDirty: w.key === remote.ref.key } });
  await press("Archive all clean idle topics (2)");
  const skipped = "Skipped topics with uncommitted changes.";
  assert.deepEqual(events.splice(0), [skipped, "archive safe", "Archived 1 workspace"]);
  spaces = [main, remote];
  await refresh();
  await press("Archive all clean idle topics (1)");
  assert.deepEqual(events, [skipped]);
  assert.equal(ui.root.findAllByType("Modal").length, 0);
  ui.unmount();
});

test("manual cleanup excludes known and newly detected changes from the clean subset", async () => {
  const known = space("changed", { diffStat: { additions: 3, deletions: 1 } });
  const { ui, press } = await mount(BoardScreen, [known, space("binary"), space("safe")], []);
  const checked: string[] = [];
  inspect = async w => {
    checked.push(w.id);
    return { gitRuntime: { isDirty: w.id === "binary" } };
  };
  await press("Select all");
  await press("Archive selected (3)");
  assert.deepEqual(checked.sort(), ["binary", "safe"]);
  assert.match(ui.readText(), /uncommitted changes: 2/);
  assert.deepEqual(events, []);
  await press("Archive clean only (1)");
  assert.deepEqual(events, ["archive safe", "Archived 1 workspace"]);
  ui.unmount();
});

test("confirmation detects permission requests, new failed residents and larger diffs even with identical steps", async () => {
  const dirty = { ...main, diffStat: { additions: 4, deletions: 1 } };
  for (const change of ["permission", "child", "changes"]) {
    const { ui, press, refresh } = await mount(BoardScreen, [dirty], [root]);
    await press("Archive Parent task");
    if (change === "permission") agents = [{ ...root, requiresAttention: true, attentionReason: "permission" }];
    if (change === "child") agents = [root, { ...local, requiresAttention: true, attentionReason: "error" }];
    if (change === "changes") spaces = [{ ...dirty, diffStat: { additions: 5000, deletions: 2000 } }];
    await refresh();
    await press("Archive all");
    assert.match(String(events.shift()), /selection changed/);
    assert.deepEqual(events, []);
    ui.unmount();
  }
});

test("missing workspace or failed refresh stops cleanup before the first archive", async () => {
  const { ui, press } = await mount(BoardScreen, [main], [root]);
  for (const fail of [false, true]) {
    inspect = async () => {
      if (fail) throw new Error("disconnected");
      return null;
    };
    await press("Archive Parent task");
    assert.match(String(events.shift()), /Could not verify/);
    assert.deepEqual(events, []);
  }
  ui.unmount();
});

test("preflight aborts on live changes, filter reset or unmount, and late archive results do not update UI", async () => {
  for (const step of ["change", "filter", "unmount", "executing"]) {
    const { ui, press, refresh } = await mount(BoardScreen, [main], [root]);
    let release!: () => void;
    const wait = new Promise<void>(resolve => { release = resolve; });
    if (step === "executing") archive = () => wait;
    else inspect = async () => {
      await wait;
      return { gitRuntime: { isDirty: false } };
    };
    await press("Archive Parent task");
    if (step === "change") {
      agents = [root, local];
      await refresh();
    } else if (step === "filter") await press("Local (1) Online");
    else ui.unmount();
    release();
    await ui.settle();
    if (step === "change") assert.match(String(events.shift()), /selection changed/);
    assert.deepEqual(events, step === "executing" ? ["archive primary"] : []);
    if (step === "filter" || step === "change") ui.unmount();
    ui.assertNoLateUpdates();
  }
});

test("popover lists each subtree depth first and handles dot segments and invalid external IDs", async () => {
  const older = session("Later sibling", main, { parentAgent: root.ref });
  const first = { ...local, lastActivityAt: "2026-01-06T12:00:00Z" };
  const nested = session("Nested task", main, { parentAgent: first.ref });
  const dot = space("..", { hostId: ".", name: "Dot workspace", parentWorkspace: main.ref });
  const invalid = space("\ud800", { name: "Invalid workspace", parentWorkspace: main.ref });
  const { ui, press } = await mount(TopicProgressPopover, [main, dot, invalid], [root, first, older, nested]);
  assert.match(ui.readText(), /Local child.*Nested task.*Later sibling/);
  await press("Open Dot workspace");
  assert.deepEqual(events.splice(0), ["close", "paseo://h/%2E/workspace/%2E%2E"]);
  await press("Open Invalid workspace");
  assert.equal(events.shift(), "close");
  assert.match(String(events.shift()), /error Could not open/);
  ui.unmount();
});

test("preflight checks independent targets concurrently and waits for every result before archiving", async () => {
  const targets = Array.from({ length: 6 }, (_, i) => space("target-" + i));
  const { ui, press, refresh } = await mount(BoardScreen, targets, []);
  const checked = new Set<string>();
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  inspect = async w => {
    checked.add(w.id);
    await wait;
    return { gitRuntime: { isDirty: w.id === "target-5" } };
  };
  await press("Archive all clean idle topics (6)");
  assert.equal(checked.size, 4);
  assert.equal(events.length, 0);
  release();
  await refresh();
  assert.equal(checked.size, 6);
  assert.ok(!events.includes("archive target-5"));
  assert.equal(events.at(-1), "Archived 5 workspaces");
  ui.unmount();
});
