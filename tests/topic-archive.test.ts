import assert from "node:assert/strict";
import test from "node:test";
import type { AgentRef, PluginPaseoApi, WorkspaceRef } from "@getpaseo/plugin/client";
import { buildArchivePlan, executeArchivePlan, toggleWorkspacePin } from "../client/task-tree/archive.ts";
import { workspaceRows } from "../client/task-tree/row-model.ts";
import { buildTopicIndex, disambiguateTitles, extractBranchOrSlug, workspaceOrder } from "../client/task-tree/topic.ts";
import type { TaskAgentSnapshot, TaskWorkspaceSnapshot } from "../client/task-tree/types.ts";

function workspace(id: string, extra: Partial<TaskWorkspaceSnapshot> = {}): TaskWorkspaceSnapshot {
  const hostId = extra.hostId ?? "local";
  return {
    ref: { kind: "workspace", hostId, id, key: JSON.stringify([hostId, id]) },
    kind: "worktree", projectId: "same-project", indicator: "done", ...extra,
  };
}

function agent(id: string, w: TaskWorkspaceSnapshot, extra: Partial<TaskAgentSnapshot> = {}): TaskAgentSnapshot {
  const hostId = w.ref.hostId;
  return {
    ref: { kind: "agent", hostId, id, key: JSON.stringify([hostId, id]) },
    status: "idle", workspace: w.ref, ...extra,
  };
}

function snapshot(workspaces: TaskWorkspaceSnapshot[], allAgents: TaskAgentSnapshot[] = []) {
  const onlineHostIds = new Set([...workspaces, ...allAgents].map(item => item.ref.hostId));
  return { spaces: new Map(workspaces.map(w => [w.ref.key, w])), allAgents, onlineHostIds };
}

const verified = { "task-tree.run": "r1", "task-tree.verified": "r1" };
const main = workspace("main", { kind: "directory" });
const root = agent("root", main, { labels: verified });
const other = agent("other", main);
const remote = workspace("remote", { hostId: "remote" });
const child = agent("child", remote, { parentAgent: root.ref });
const leaf = workspace("leaf", { parentWorkspace: remote.ref, diffStat: { additions: 3, deletions: 2 } });
const branch = workspace("branch", { parentWorkspace: main.ref });

function fake(
  before: (ref: AgentRef | WorkspaceRef) => Promise<void> = async () => {},
  response: { error: string | null; archivedAt: string | null } = { error: null, archivedAt: "now" },
) {
  const calls: string[] = [];
  const agents: Pick<PluginPaseoApi["agents"], "ref"> = {
    ref(ref) {
      assert(typeof ref !== "string");
      return {
        async archive() {
          calls.push(ref.key);
          await before(ref);
          return { archivedAt: "now" };
        },
      };
    },
  };
  const workspaces: Pick<PluginPaseoApi["workspaces"], "ref"> = {
    ref(ref) {
      assert(typeof ref !== "string");
      return {
        async archive() {
          calls.push(ref.key);
          await before(ref);
          return { workspaceId: ref.id, ...response };
        },
        async setPinned(pinned) {
          calls.push(ref.key + "/" + pinned);
          return { pinnedAt: pinned ? "now" : null };
        },
      };
    },
  };
  return { agents, workspaces, calls };
}

test("all 49 empty worktrees and two active roots are indexed exactly once", () => {
  const empty = Array.from({ length: 49 }, (_, i) => workspace("empty-" + i));
  const input = snapshot([main, remote, ...empty], [
    { ...root, status: "running" }, agent("root", remote, { status: "running" }),
  ]);
  const index = buildTopicIndex(input);
  assert.equal(index.topics.length, 51);
  assert.equal(index.byWorkspaceKey.size, 51);
  assert.equal(index.byAgentKey.size, 2);
  assert.equal(index.topics.filter(t => t.isEmptyWorktree).length, 49);
  assert.deepEqual(new Set(index.topics.map(t => t.rootWorkspace?.ref.key)), new Set(input.spaces.keys()));
  for (const w of empty) assert.equal(index.byWorkspaceKey.get(w.ref.key)?.rootWorkspace, w);
});

test("only explicit ancestry or exclusive worktree occupants bind across hosts", () => {
  const grand = agent("grand", leaf, { parentAgent: child.ref, status: "running" });
  const nested = workspace("nested", { parentWorkspace: leaf.ref, pinnedAt: "then", lastPromptAt: "2026-01-02" });
  const created = workspace("created", { parentAgent: grand.ref });
  const separate = workspace("unrelated");
  const independent = workspace("independent", { parentWorkspace: main.ref });
  const input = snapshot([nested, separate, created, independent, leaf, main, remote], [
    grand, child, root, agent("independent", independent),
  ]);
  const index = buildTopicIndex({ ...input, activeAgentKey: grand.ref.key });
  const topic = index.byAgentKey.get(root.ref.key)!;
  assert.equal(index.topics.length, 3);
  assert.equal(index.byAgentKey.get(grand.ref.key), topic);
  assert.equal(topic.children[0]?.children[0]?.agent, grand);
  assert.equal(topic.containsActive, true);
  assert.equal(topic.totalSubtasks, 2);
  assert.equal(topic.derivedWorktreeCount, 4);
  assert.equal(topic.busyCount, 1);
  assert.equal(topic.isPinned, false);
  assert.equal(topic.latestActivityMs, Date.parse("2026-01-02"));
  assert.deepEqual([topic.additions, topic.deletions, topic.hasDirtyDiff], [3, 2, true]);
  for (const w of [leaf, remote, nested, created]) assert.equal(index.byWorkspaceKey.get(w.ref.key), topic);
  const plan = buildArchivePlan({ ...input, topics: [topic] });
  assert.deepEqual(plan.topics[0]?.workspaceSteps, [created.ref, nested.ref, leaf.ref, remote.ref, main.ref]);
  assert.deepEqual(plan.dirtyWorkspaces, [leaf.ref]);
  assert.equal(plan.hasWorktreeTarget, true);
});

test("parent cycles cut at the same minimum key and conflicting evidence stays separate", () => {
  const a = workspace("a", { parentWorkspace: workspace("b").ref });
  const b = workspace("b", { parentWorkspace: workspace("c").ref });
  const c = workspace("c", { parentWorkspace: a.ref });
  const self = workspace("self", { parentWorkspace: workspace("self").ref });
  const conflict = workspace("conflict", { parentWorkspace: main.ref, parentAgent: child.ref });
  const list = [b, c, a, self, conflict, remote, main];
  for (const spaces of [list, [...list].reverse()]) {
    const input = snapshot(spaces, [root, { ...child, parentAgent: null }]);
    const index = buildTopicIndex(input);
    const topic = index.byWorkspaceKey.get(b.ref.key)!;
    assert.equal(topic.rootWorkspace, a);
    assert.deepEqual(topic.derivedWorkspaces, [c, b]);
    assert.equal(index.byWorkspaceKey.get(conflict.ref.key)?.rootWorkspace, conflict);
    assert.equal(index.byWorkspaceKey.get(self.ref.key)?.rootWorkspace, self);
    assert.equal(index.byWorkspaceKey.size, list.length);
    assert.deepEqual(buildArchivePlan({ ...input, topics: [topic] }).topics[0]?.workspaceSteps, [b.ref, c.ref, a.ref]);
  }
});

test("filtered work and background helpers only expose coarse activity and veto a real receipt", () => {
  const hidden = { ...child, status: "running", title: "secret", lastActivityAt: "2026-01-02" };
  const helper = agent("helper", main, {
    background: true, parentAgent: root.ref, status: "initializing", title: "private",
  });
  const baseline = buildTopicIndex(snapshot([main], [root])).topics[0]!;
  assert.equal(baseline.receipt, "r1");
  for (const extras of [[hidden], [helper], [helper, hidden]]) {
    const input = snapshot([leaf, remote, main], [root, ...extras]);
    const index = buildTopicIndex({
      ...input, activeAgentKey: hidden.ref.key, activeWorkspaceKey: leaf.ref.key,
      include: item => item === root || item === main,
    });
    const topic = index.topics[0]!;
    assert.equal(topic.bucket, "running");
    assert.equal(topic.hasActiveWork, true);
    assert.equal(topic.receipt, null);
    assert.equal(topic.run, "r1");
    assert.deepEqual(topic.children, []);
    assert.deepEqual(topic.derivedWorkspaces, []);
    assert.deepEqual([topic.totalSubtasks, topic.busyCount, topic.derivedWorktreeCount, topic.additions], [0, 0, 0, 0]);
    assert.equal(topic.containsActive, false);
    assert.equal(topic.latestActivityMs, 0);
    assert.doesNotMatch(JSON.stringify(topic), /secret|private/);
    const plan = buildArchivePlan({ ...input, topics: index.topics });
    assert.equal(plan.runningCount, extras.length);
    if (extras.includes(hidden)) assert.deepEqual(plan.topics[0]?.workspaceSteps, [leaf.ref, remote.ref, main.ref]);
  }
});

test("hidden permission, read errors and workspace signals all veto verification", () => {
  for (const extra of [{ pendingPermissionCount: 1 }, { status: "error" }, { attentionReason: "permission" }]) {
    const input = snapshot([main], [root, agent("helper", main, { ...extra, background: true })]);
    const topic = buildTopicIndex(input).topics[0]!;
    assert.equal(topic.bucket, "attention");
    assert.equal(topic.hasActiveWork, true);
    assert.equal(topic.receipt, null);
    assert.deepEqual([topic.needsInputCount, topic.failedCount], [0, 0]);
  }
  for (const w of [{ ...branch, indicator: "failed" }, { ...branch, archivingAt: "now" }]) {
    const input = snapshot([w, main], [root]);
    const topics = buildTopicIndex({ ...input, include: item => item !== w }).topics;
    assert.equal(topics[0]?.bucket, w.archivingAt ? "running" : "attention");
    assert.equal(topics[0]?.receipt, null);
    assert.equal(buildArchivePlan({ ...input, topics }).runningCount, w.archivingAt ? 1 : 0);
  }
});

test("title collisions, duplicate anchors and short or absent titles stay distinct across reorderings", () => {
  const title = "请你review下面的代码，看是否有阻塞项...";
  const items = Array.from({ length: 24 }, (_, i) => ({
    key: i + "-same-id", title: title + i,
    workspace: workspace("w" + i, { branch: "refs/heads/feat/" + (i < 5 ? "duplicate" : "feature-" + i) }),
  }));
  const titles = disambiguateTitles(items);
  assert.deepEqual(titles, disambiguateTitles([...items].reverse()));
  assert.equal(new Set([...titles.values()].map(t => t.slice(0, 12))).size, items.length);
  assert.equal(titles.get("9-same-id"), "feature-9 · " + title + "9");
  assert.equal(extractBranchOrSlug({ ...main, branch: "refs/heads/fix/bug" }), "bug");
  assert.equal(extractBranchOrSlug({ ...main, branch: "HEAD", directory: "C:\\repo\\slug\\" }), "slug");
  const short = disambiguateTitles([
    { key: "ls", title: "ls", workspace: { ...main, branch: "try/short" } },
    { key: "blank", title: " ", workspace: { ...main, branch: "main", directory: "/repo/folder/" } },
    { key: "cc", title: "cc", workspace: { ...main, name: "project" } },
    { key: "empty", title: null, provider: "provider" },
    { key: "zh", title: "审查" },
  ]);
  assert.deepEqual([...short.values()], ["short", "folder", "project", "provider", "审查"]);
  const noAnchor = disambiguateTitles([
    { key: "a12345", title: "review   this code" },
    { key: "b12345", title: "review this code" },
  ]);
  assert.equal(noAnchor.get("a12345"), "a12345 · review   this code");
  assert.equal(noAnchor.get("b12345"), "b12345 · review this code");
});

test("exclusive workspaces archive once, deepest first, with frozen references and progress", async () => {
  const input = snapshot([main, remote, leaf], [root, child]);
  const [topic] = buildTopicIndex(input).topics;
  const plan = buildArchivePlan({ ...input, topics: [topic!, topic!] });
  assert.equal(plan.totalSteps, 3);
  assert.deepEqual(plan.topics[0]?.agentSteps, []);
  assert(Object.isFrozen(plan) && Object.isFrozen(plan.topics[0]?.workspaceSteps));
  assert(Object.isFrozen(plan.topics[0]?.workspaceSteps[0]));
  assert(!Object.isFrozen(leaf.ref));
  const api = fake();
  const progress: number[][] = [];
  const result = await executeArchivePlan(api, plan, (n, total) => progress.push([n, total]));
  assert.deepEqual(result, { completed: 3, keptDirectories: 0, failed: [], offlineHostIds: [] });
  assert.deepEqual(api.calls, [leaf.ref.key, remote.ref.key, main.ref.key]);
  assert.deepEqual(progress, [[1, 3], [2, 3], [3, 3]]);
  assert.deepEqual(await toggleWorkspacePin(api, remote.ref, true), { pinnedAt: "now" });
  assert.deepEqual(await toggleWorkspacePin(api, remote.ref, false), { pinnedAt: null });
  assert.deepEqual(api.calls.slice(-2), [remote.ref.key + "/true", remote.ref.key + "/false"]);
});

test("shared workspaces archive explicit agents in postorder across open tabs and hosts", async () => {
  const tab = agent("tab", main, { parentAgent: root.ref });
  const across = { ...child, parentAgent: tab.ref };
  const helper = agent("helper", remote, { parentAgent: across.ref, background: true });
  const input = snapshot([main, remote], [root, other, tab, across, helper, agent("foreign", remote)]);
  const index = buildTopicIndex(input);
  const topic = index.byAgentKey.get(root.ref.key)!;
  assert.equal(topic.sharedRootWorkspace, true);
  assert.equal(index.byAgentKey.get(other.ref.key)?.sharedRootWorkspace, true);
  assert.equal(index.byAgentKey.get(helper.ref.key), topic);
  const plan = buildArchivePlan({ ...input, topics: [topic, topic] });
  assert.deepEqual(plan.topics[0]?.workspaceSteps, []);
  assert.equal(plan.hasWorktreeTarget, false);
  const api = fake();
  assert.equal((await executeArchivePlan(api, plan)).completed, 4);
  assert.deepEqual(api.calls, [helper.ref.key, across.ref.key, tab.ref.key, root.ref.key]);
});

test("new unrelated background occupants block workspace ownership and bulk deletion", () => {
  const initial = snapshot([main, remote], [root, child]);
  const topics = buildTopicIndex(initial).topics;
  const localHelper = agent("bg", main, { background: true, status: "running" });
  const remoteHelper = agent("bg", remote, { background: true, status: "running" });
  const input = snapshot([main, remote], [root, child, localHelper, remoteHelper]);
  const index = buildTopicIndex(input);
  assert.equal(index.byAgentKey.get(root.ref.key)?.derivedWorktreeCount, 0);
  assert.equal(index.byWorkspaceKey.get(remote.ref.key)?.isEmptyWorktree, false);
  const plan = buildArchivePlan({ ...input, topics });
  assert.deepEqual(plan.topics[0]?.workspaceSteps, []);
  assert.deepEqual(plan.topics[0]?.agentSteps, [child.ref, root.ref]);
  assert.equal(plan.runningCount, 2);
});

test("a failed explicit child agent protects its exclusive root and other hosts can finish", async () => {
  const input = snapshot([main, remote, workspace("third", { hostId: "third" })], [
    root, child, agent("foreign", remote),
  ]);
  const topics = buildTopicIndex(input).topics.filter(t => t.rootWorkspace !== remote);
  const plan = buildArchivePlan({ ...input, topics });
  const api = fake(async ref => {
    if (ref.key === child.ref.key) throw new Error("child failed");
  });
  const result = await executeArchivePlan(api, plan);
  assert.deepEqual(result.failed, [{ ref: child.ref, error: "child failed" }]);
  assert.equal(result.completed, 1);
  assert(!api.calls.includes(main.ref.key));
});

test("workspace errors, missing timestamps and exceptions all preserve a jointly selected root", async () => {
  const input = snapshot([main, remote], [root, child, other]);
  const plan = buildArchivePlan({ ...input, topics: buildTopicIndex(input).topics });
  assert.equal(plan.totalSteps, 2);
  assert.deepEqual(plan.topics[0]?.workspaceSteps, [remote.ref, main.ref]);
  for (const api of [
    fake(undefined, { error: "blocked", archivedAt: "now" }),
    fake(undefined, { error: null, archivedAt: null }),
    fake(async () => { throw new Error("disconnected"); }),
  ]) {
    const result = await executeArchivePlan(api, plan);
    assert.equal(result.failed.length, 1);
    assert.deepEqual(result.failed[0]?.ref, remote.ref);
    assert.deepEqual(api.calls, [remote.ref.key]);
  }
});

test("offline targets block the entire plan before the first SDK call", async () => {
  const offline = workspace("offline", { hostId: "remote", parentWorkspace: remote.ref });
  const input = snapshot([main, remote, offline], [root, child]);
  const topics = buildTopicIndex(input).topics;
  const plan = buildArchivePlan({ ...input, topics, onlineHostIds: new Set(["local"]) });
  assert.deepEqual(plan.offlineHostIds, ["remote"]);
  const api = fake();
  const result = await executeArchivePlan(api, plan);
  assert.deepEqual(result.offlineHostIds, ["remote"]);
  assert.deepEqual(api.calls, []);
});

test("at most four workers execute and overlapping hosts never run simultaneously", async () => {
  const list = Array.from({ length: 16 }, (_, i) => workspace(String(i), { hostId: "h" + i % 7 }));
  const input = snapshot(list);
  const plan = buildArchivePlan({ ...input, topics: buildTopicIndex(input).topics });
  const hosts = new Set<string>();
  let max = 0;
  const api = fake(async ref => {
    assert(!hosts.has(ref.hostId));
    hosts.add(ref.hostId);
    max = Math.max(max, hosts.size);
    await Promise.resolve();
    hosts.delete(ref.hostId);
  });
  const result = await executeArchivePlan(api, plan);
  assert.equal(result.completed, list.length);
  assert.equal(max, 4);
  assert.deepEqual(result.failed, []);
});

test("four workers resume after conflicting multi-host archives release their hosts", async () => {
  const hosts = ["h1", "h2", "h3", "h4"];
  // Both h1 jobs span all four hosts, so none of the final jobs can bypass them.
  const barriers = ["0-slow", "1-barrier"].flatMap(id => {
    const parent = workspace(id, { hostId: "h1" });
    return [parent, ...hosts.slice(1).map(hostId => workspace(id, { hostId, parentWorkspace: parent.ref }))];
  });
  const jobs = hosts.map(hostId => workspace("2-ready", { hostId }));
  const input = snapshot([...barriers, ...jobs]);
  const plan = buildArchivePlan({ ...input, topics: buildTopicIndex(input).topics });
  assert.deepEqual(plan.topics.map(t => t.workspaceSteps.length), [4, 4, 1, 1, 1, 1]);
  const active = new Set<string>();
  let peak = 0;
  const api = fake(async ref => {
    if (ref.id === "2-ready") active.add(ref.hostId);
    peak = Math.max(peak, active.size);
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    active.delete(ref.hostId);
  });
  const result = await executeArchivePlan(api, plan);
  assert.equal(result.completed, plan.totalSteps);
  assert.deepEqual(new Set(api.calls.slice(-4)), new Set(jobs.map(w => w.ref.key)));
  assert.equal(peak, 4);
});

test("a selected child inside another selected root must finish before its own parent workspace", async () => {
  const independent = agent("independent", remote);
  const input = snapshot([main, remote, leaf], [root, child, independent]);
  const plan = buildArchivePlan({ ...input, topics: buildTopicIndex(input).topics });
  const api = fake(async ref => {
    if (ref.key === remote.ref.key) throw new Error("blocked");
  });
  const result = await executeArchivePlan(api, plan);
  assert.deepEqual(result.failed, [{ ref: remote.ref, error: "blocked" }]);
  assert.deepEqual(api.calls, [leaf.ref.key, remote.ref.key]);
});

test("visible counters, pin and active workspace use only the matching topic", () => {
  const pinned = { ...main, pinnedAt: "today" };
  const failed = agent("failed", main, { parentAgent: root.ref, status: "error" });
  const pending = agent("pending", main, { parentAgent: root.ref, pendingPermissionCount: 1 });
  const input = snapshot([pinned, branch], [root, failed, pending]);
  const index = buildTopicIndex({ ...input, activeWorkspaceKey: branch.ref.key });
  const topic = index.byWorkspaceKey.get(branch.ref.key)!;
  assert.equal(topic.isPinned, true);
  assert.equal(topic.containsActive, true);
  assert.equal(topic.bucket, "needs_input");
  assert.deepEqual([topic.totalSubtasks, topic.failedCount, topic.needsInputCount], [2, 1, 1]);
});

test("explicit shared agents finish before exclusive worktrees and root workspace", async () => {
  const foreign = agent("foreign", remote);
  const input = snapshot([main, remote, branch], [root, child, foreign]);
  const topic = buildTopicIndex(input).byAgentKey.get(root.ref.key)!;
  const plan = buildArchivePlan({ ...input, topics: [topic] });
  const api = fake();
  await executeArchivePlan(api, plan);
  assert.deepEqual(api.calls, [child.ref.key, branch.ref.key, main.ref.key]);
});

test("zero online hosts blocks every workspace and agent call", async () => {
  const input = snapshot([main, remote], [root, other, child]);
  const topic = buildTopicIndex(input).byAgentKey.get(root.ref.key)!;
  const plan = buildArchivePlan({ ...input, topics: [topic], onlineHostIds: new Set() });
  const api = fake();
  const result = await executeArchivePlan(api, plan);
  assert.deepEqual(api.calls, []);
  assert.deepEqual(new Set(result.offlineHostIds), new Set(["local", "remote"]));
  assert.equal(result.completed, 0);
});

test("explicit parents cannot claim directories or worktrees occupied by unrelated sessions", () => {
  const links = { parentWorkspace: main.ref, parentAgent: root.ref };
  const mixed = workspace("mixed", links);
  const ordinary = ["directory", "local_checkout"].map(kind => workspace(kind, { ...links, kind }));
  const outsider = agent("outsider", remote);
  const own = agent("own", mixed, { parentAgent: root.ref });
  for (const foreign of [
    agent("foreign", mixed, { parentAgent: outsider.ref }),
    agent("orphan", mixed, { background: true }),
  ]) {
    const input = snapshot([main, remote, mixed, ...ordinary], [root, own, outsider, foreign]);
    const index = buildTopicIndex(input);
    const topic = index.byAgentKey.get(root.ref.key)!;
    assert.deepEqual(topic.derivedWorkspaces, []);
    for (const w of [mixed, ...ordinary]) assert.equal(index.byWorkspaceKey.get(w.ref.key)?.rootWorkspace, w);
    const plan = buildArchivePlan({ ...input, topics: [topic] });
    assert.deepEqual(plan.topics[0]?.workspaceSteps, [main.ref]);
    assert.deepEqual(plan.topics[0]?.agentSteps, [own.ref]);
  }
});

test("an agent visiting a shared workspace can create its own worktree there", () => {
  const created = workspace("created", { parentWorkspace: remote.ref, parentAgent: child.ref });
  const occupied = workspace("occupied", { parentWorkspace: remote.ref });
  const nested = agent("nested", occupied, { parentAgent: child.ref });
  const input = snapshot([created, occupied, main, remote, leaf], [child, root, nested, agent("other", remote)]);
  const index = buildTopicIndex(input);
  const topic = index.byAgentKey.get(root.ref.key)!;
  assert.deepEqual(topic.derivedWorkspaces, [created, occupied]);
  assert.equal(index.byWorkspaceKey.get(leaf.ref.key)?.rootWorkspace, leaf);
  const plan = buildArchivePlan({ ...input, topics: [topic] });
  assert.deepEqual(plan.topics[0]?.workspaceSteps, [created.ref, occupied.ref, main.ref]);
  assert.deepEqual(plan.topics[0]?.agentSteps, [child.ref]);
});

test("a tail entering a cycle has stable depth and archive order in both input orders", () => {
  const a = workspace("a", { parentWorkspace: workspace("b").ref });
  const b = workspace("b", { parentWorkspace: workspace("c").ref });
  const c = workspace("c", { parentWorkspace: a.ref });
  const tail = workspace("tail", { parentWorkspace: c.ref });
  for (const list of [[a, b, c, tail], [tail, c, a, b]]) {
    const input = snapshot(list);
    const order = workspaceOrder(input.spaces, w => w.parentWorkspace?.key);
    assert.deepEqual(order.ordered, [a, c, b, tail]);
    assert.deepEqual(order.ordered.map(w => order.depth.get(w.ref.key)), [1, 2, 3, 3]);
    const plan = buildArchivePlan({ ...input, topics: buildTopicIndex(input).topics });
    assert.deepEqual(plan.topics[0]?.workspaceSteps, [b.ref, tail.ref, c.ref, a.ref]);
  }
});

test("independent roots connected through workspace or creator share a failure boundary", async () => {
  for (const w of [branch, workspace("created", { parentAgent: root.ref })]) {
    const input = snapshot([main, w], [root, agent("independent", w)]);
    const topics = buildTopicIndex(input).topics;
    assert.equal(topics.length, 2);
    const plan = buildArchivePlan({ ...input, topics });
    assert.equal(plan.topics.length, 1);
    assert.deepEqual(plan.topics[0]?.workspaceSteps, [w.ref, main.ref]);
    const api = fake(async ref => {
      if (ref.key === w.ref.key) throw new Error("child failed");
    });
    const result = await executeArchivePlan(api, plan);
    assert.deepEqual(api.calls, [w.ref.key]);
    assert.equal(result.failed.length, 1);
  }
});

test("all three target parent edges survive and the deepest dependency wins", () => {
  const mid = workspace("mid", { parentWorkspace: main.ref });
  const midRoot = agent("mid-root", mid);
  const deep = workspace("deep", { parentWorkspace: mid.ref });
  const deepRoot = agent("deep-root", deep);
  const tip = workspace("tip", { parentWorkspace: main.ref, parentAgent: midRoot.ref });
  const input = snapshot([tip, main, deep, mid], [
    root, midRoot, deepRoot, agent("tip-root", tip), agent("visitor", tip, { parentAgent: deepRoot.ref }),
  ]);
  const plan = buildArchivePlan({ ...input, topics: buildTopicIndex(input).topics });
  assert.equal(plan.topics.length, 1);
  assert.deepEqual(plan.topics[0]?.workspaceSteps, [tip.ref, deep.ref, mid.ref, main.ref]);
});

test("explicit workspace selection handles lone background sessions without claiming an empty shell", async () => {
  const helper = agent("helper", leaf, { background: true, status: "running" });
  const input = snapshot([leaf], [helper]);
  const topics = buildTopicIndex(input).topics;
  assert.equal(topics[0]?.isEmptyWorktree, false);
  const plan = buildArchivePlan({ ...input, topics });
  assert.equal(plan.runningCount, 1);
  assert.equal(plan.totalSteps, 1);
  assert.deepEqual(plan.dirtyWorkspaces, [leaf.ref]);
  const api = fake();
  assert.equal((await executeArchivePlan(api, plan)).completed, 1);
  assert.deepEqual(api.calls, [leaf.ref.key]);
});

test("shared roots require full selection to include orphan helpers and dirty changes", () => {
  const helper = agent("orphan", main, { background: true, status: "running" });
  const dirty = { ...main, diffStat: { additions: 1, deletions: 0 } };
  const input = snapshot([dirty], [root, other, helper]);
  const index = buildTopicIndex(input);
  assert(!index.byWorkspaceKey.has(main.ref.key));
  const one = buildArchivePlan({ ...input, topics: [index.byAgentKey.get(root.ref.key)!] });
  assert.deepEqual(one.dirtyWorkspaces, []);
  assert.deepEqual(one.topics[0]?.workspaceSteps, []);
  const both = buildArchivePlan({ ...input, topics: index.topics });
  assert.deepEqual(both.topics[0]?.workspaceSteps, [main.ref]);
  assert.deepEqual(both.dirtyWorkspaces, [main.ref]);
  assert.equal(both.runningCount, 1);
  const visiting = agent("visitor", main, { background: true, parentAgent: child.ref });
  const extra = snapshot([dirty, remote], [root, other, helper, { ...child, parentAgent: null }, visiting]);
  const guarded = buildArchivePlan({ ...extra, topics: index.topics });
  assert.deepEqual(guarded.dirtyWorkspaces, []);
  assert(guarded.topics.every(t => !t.workspaceSteps.length));
});

test("a workspace occupied by another topic reports a failure instead of silent completion", async () => {
  const w = { ...remote, kind: "directory" };
  const input = snapshot([main, w], [root, child]);
  const topic = buildTopicIndex(input).byWorkspaceKey.get(w.ref.key)!;
  const plan = buildArchivePlan({ ...input, topics: [topic] });
  assert.deepEqual(plan.blockedWorkspaces, [w.ref]);
  const api = fake();
  const result = await executeArchivePlan(api, plan);
  assert.deepEqual(result.failed.map(f => f.ref), [w.ref]);
  assert.equal(result.completed, 0);
  assert.deepEqual(api.calls, []);
});

test("visible descendants survive a filtered root without its title or receipt", () => {
  const secret = { ...root, title: "hidden root" };
  const input = snapshot([main, remote, leaf], [secret, child]);
  const index = buildTopicIndex({ ...input, include: item => item === child || item === remote });
  const topic = index.byAgentKey.get(child.ref.key)!;
  assert(topic);
  assert.equal(topic.rootAgent, null);
  assert.equal(topic.run, null);
  assert.equal(topic.receipt, null);
  assert.equal(topic.children[0]?.agent, child);
  assert.equal(index.byWorkspaceKey.get(remote.ref.key), topic);
  assert(!index.byAgentKey.has(root.ref.key));
  assert(!index.byWorkspaceKey.has(leaf.ref.key));
  assert.doesNotMatch(JSON.stringify(topic), /hidden root/);
  const onlyLeaf = buildTopicIndex({ ...input, include: item => item === leaf });
  assert.deepEqual(onlyLeaf.byWorkspaceKey.get(leaf.ref.key)?.derivedWorkspaces, [leaf]);
});

test("background worktrees veto receipts without appearing by default and SDK indicators win", () => {
  const hidden = { ...branch, background: true, indicator: "running" };
  const input = snapshot([main, hidden], [root]);
  const topic = buildTopicIndex(input).topics[0]!;
  assert.equal(topic.bucket, "running");
  assert.equal(topic.receipt, null);
  assert.deepEqual(topic.derivedWorkspaces, []);
  assert.equal(topic.derivedWorktreeCount, 0);
  assert.deepEqual(buildTopicIndex({ ...input, include: () => true }).topics[0]?.derivedWorkspaces, [hidden]);
  const unknown = workspace("unknown", { indicator: undefined });
  assert.equal(buildTopicIndex(snapshot([unknown])).topics[0]?.bucket, "attention");
  assert.equal(buildTopicIndex(snapshot([{ ...main, status: "failed" }])).topics[0]?.bucket, "done");
});

test("title suffixes use clean entity IDs even with JSON keys", () => {
  const title = "review the same code";
  const key = workspace("workspace-081901").ref.key;
  const explicit = agent("different", main).ref.key;
  const titles = disambiguateTitles([{ key, title }, { key: explicit, title, id: "agent-123456" }]);
  assert.equal(titles.get(key), "081901 · " + title);
  assert.equal(titles.get(explicit), "123456 · " + title);
});

test("prefixed topic keys preserve short IDs without JSON punctuation", () => {
  const input = snapshot([main, workspace("w1")], [agent("a1", main)]);
  const { topics } = buildTopicIndex(input);
  const title = "review the same code";
  const titles = disambiguateTitles(topics.map(({ key }) => ({ key, title })));
  assert.equal(titles.get('workspace:["local","w1"]'), "w1 · " + title);
  assert.equal(titles.get('agent:["local","a1"]'), "a1 · " + title);
});

test("unowned background agents still supply target dependencies for explicit workspace selection", () => {
  const helper = agent("helper", main, { background: true });
  const created = workspace("created", { parentAgent: helper.ref });
  const nested = agent("nested", remote, { background: true, parentAgent: helper.ref });
  const input = snapshot([main, remote, created], [helper, nested]);
  const plan = buildArchivePlan({ ...input, topics: buildTopicIndex(input).topics });
  assert.equal(plan.topics.length, 1);
  assert.deepEqual(plan.topics[0]?.workspaceSteps, [created.ref, remote.ref, main.ref]);
});

test("workspace review echoes need an attached finished child and no other unread resident", () => {
  const done = { ...child, requiresAttention: true, attentionReason: "finished" };
  for (const w of [{ ...remote, indicator: "attention" }, { ...remote, indicator: undefined, status: "attention" }]) {
    const input = snapshot([main, w], [root, done]);
    assert.equal(workspaceRows(input.spaces, input.allAgents).get(w.ref.key)?.bucket, "done");
    for (const index of [buildTopicIndex(input), buildTopicIndex({ ...input, include: a => a !== done })]) {
      assert.equal(index.workspaceBuckets.get(w.ref.key), "done");
      assert.equal(index.byAgentKey.get(root.ref.key)!.bucket, "done");
      assert.equal(index.byAgentKey.get(root.ref.key)!.receipt, "r1");
    }
    const sibling = agent("alert", w, { parentAgent: root.ref, requiresAttention: true, attentionReason: "other" });
    const index = buildTopicIndex(snapshot([main, w], [root, done, sibling]));
    assert.equal(index.workspaceBuckets.get(w.ref.key), "attention");
    assert.equal(index.topics[0]!.bucket, "attention");
    const detached = buildTopicIndex(snapshot([w], [done]));
    assert.equal(detached.topics[0]!.bucket, "attention");
    assert.equal(detached.workspaceBuckets.get(w.ref.key), "attention");
  }
  const unknown = buildTopicIndex(snapshot([main, { ...remote, indicator: undefined }], [root, done]));
  assert.equal(unknown.byAgentKey.get(root.ref.key)!.bucket, "attention");
  assert.equal(unknown.workspaceBuckets.get(remote.ref.key), "attention");
  const own = { ...main, indicator: "attention" };
  assert.equal(buildTopicIndex(snapshot([own], [root])).topics[0]!.bucket, "attention");
  const local = { ...done, workspace: main.ref };
  const localIndex = buildTopicIndex(snapshot([own], [root, local]));
  assert.equal(localIndex.topics[0]!.bucket, "attention");
  assert.equal(localIndex.topics[0]!.receipt, null);
  assert.equal(localIndex.workspaceBuckets.get(own.ref.key), "attention");
  const unread = { ...other, requiresAttention: true, attentionReason: "finished" };
  assert.equal(buildTopicIndex(snapshot([own], [root, local, unread])).workspaceBuckets.get(main.ref.key), "attention");
});

test("foreign workspace alerts stay local, but archiving or busy helpers still veto verification", () => {
  const foreign = agent("foreign", remote);
  const done = { ...child, requiresAttention: true, attentionReason: "finished" };
  const w = { ...remote, indicator: "failed" };
  function read(space: TaskWorkspaceSnapshot, extra: TaskAgentSnapshot[] = []) {
    return buildTopicIndex(snapshot([main, space], [root, foreign, done, ...extra])).byAgentKey.get(root.ref.key)!;
  }
  assert.equal(read(w).receipt, "r1");
  const input = snapshot([main, { ...w, indicator: "running" }], [root, foreign, done]);
  const topic = buildTopicIndex(input).byAgentKey.get(root.ref.key)!;
  assert.equal(topic.bucket, "done");
  const plan = buildArchivePlan({ ...input, topics: [topic] });
  assert.equal(plan.runningCount, 0);
  assert.deepEqual(plan.topics[0]?.agentSteps, [child.ref]);
  assert.equal(read({ ...w, archivingAt: "now" }).bucket, "running");
  assert.equal(read(w, [agent("bg", w, { background: true, status: "running" })]).bucket, "running");
});

test("independent roots never inherit another topic's signals or lose their own receipt", () => {
  for (const [indicator, extra] of [
    ["running", { status: "running" }], ["needs_input", { pendingPermissionCount: 1 }],
    ["failed", { requiresAttention: true, attentionReason: "error" }],
  ] as const) {
    const shared = { ...main, indicator };
    const input = snapshot([shared], [root, { ...other, ...extra }]);
    const index = buildTopicIndex(input);
    const finished = index.byAgentKey.get(root.ref.key)!;
    assert.equal(finished.bucket, "done");
    assert.equal(finished.receipt, "r1");
    assert.equal(index.byAgentKey.get(other.ref.key)?.bucket, indicator);
    assert.equal(index.workspaceBuckets.get(main.ref.key), indicator);
    const archiving = buildTopicIndex(snapshot([{ ...shared, archivingAt: "now" }], input.allAgents));
    assert.equal(archiving.byAgentKey.get(root.ref.key)?.bucket, "running");
  }
  const helper = agent("helper", main, { background: true, status: "running" });
  const owned = buildTopicIndex(snapshot([main], [root, other, { ...helper, parentAgent: other.ref }]));
  assert.equal(owned.byAgentKey.get(root.ref.key)?.receipt, "r1");
  assert.equal(owned.byAgentKey.get(other.ref.key)?.bucket, "running");
  const orphan = buildTopicIndex(snapshot([main], [root, other, helper]));
  assert.ok(orphan.topics.every(t => t.bucket === "running" && !t.receipt));
});

test("background residents contribute only coarse activity, approval and failure risks", () => {
  const helper = agent("helper", main, { background: true, status: "closed", requiresAttention: true, attentionReason: "finished" });
  for (const [patch, expected] of [
    [{}, "done"], [{ status: "running" }, "running"], [{ status: "error" }, "attention"],
    [{ pendingPermissionCount: 1 }, "attention"],
  ] as const) {
    const index = buildTopicIndex(snapshot([main], [root, { ...helper, ...patch }]));
    assert.equal(index.workspaceBuckets.get(main.ref.key), expected);
    assert.equal(index.topics[0]?.bucket, expected);
  }
});

test("archive fingerprints are order independent and include flat workspace residents", () => {
  const helper = agent("helper", main, { background: true });
  const plan = (ws: TaskWorkspaceSnapshot[], agents: TaskAgentSnapshot[]) =>
    buildArchivePlan({ ...snapshot(ws, agents), workspaceRefs: [main.ref, remote.ref] });
  const original = plan([main, remote], [root, child, helper]);
  assert.equal(original.fingerprint, plan([remote, main], [child, helper, root]).fingerprint);
  assert.notEqual(original.fingerprint, plan([main, remote], [root, child, { ...helper, pendingPermissionCount: 1 }]).fingerprint);
  assert.notEqual(original.fingerprint, plan([main, remote], [root, { ...child, status: "error" }, helper]).fingerprint);
  assert.notEqual(original.fingerprint, plan([main, { ...remote, archivingAt: "now" }], [root, child, helper]).fingerprint);
});
