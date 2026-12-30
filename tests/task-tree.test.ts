import assert from "node:assert/strict";
import test from "node:test";
import { agentBucket, sidebarStatus } from "../client/task-tree/status.ts";
import { forest, visibleForest } from "../client/task-tree/tree.ts";
import type { TaskAgentSnapshot, TaskWorkspaceSnapshot } from "../client/task-tree/types.ts";

const makeRef = <K extends "agent" | "workspace">(kind: K, id: string, hostId = "local") => ({
  kind,
  id,
  hostId,
  key: `${hostId}-${id}`,
});

const agent = (id: string, parent?: string | null, host = "local"): TaskAgentSnapshot => ({
  ref: makeRef("agent", id, host),
  parentAgent: parent ? makeRef("agent", parent, host) : null,
  status: "idle",
});

const labels = (run?: string, proof?: string): Record<string, string | undefined> => ({
  "task-tree.run": run,
  "task-tree.verified": proof,
});

test("distinct hosts, missing and hidden parents, stale refs", () => {
  const nodes = forest([
    agent("a"),
    agent("a", null, "remote"),
    agent("c", "a", "remote"),
    null,
    { ...agent("hidden"), background: true },
    agent("x", "hidden"),
    agent("y", "z"),
  ]);
  assert.equal(nodes.length, 4);
  assert.equal(nodes.find(n => n.key === "remote-a")?.children[0]?.key, "remote-c");
  assert.equal(nodes.filter(n => n.detached).length, 2);
  assert.equal(nodes.find(n => n.key === "local-a")?.state, "idle");
});

test("cycles retain each visible session once", () => {
  const nodes = forest([
    agent("a", "c"),
    agent("b", "a"),
    agent("c", "b"),
    agent("d", "d"),
  ]);
  assert.deepEqual(
    nodes.map(n => [n.key, n.total, n.state]),
    [
      ["local-a", 3, "unknown"],
      ["local-d", 1, "unknown"],
    ],
  );
});

test("descendant activity sorts roots and aggregates live work even when idle", () => {
  const rows: TaskAgentSnapshot[] = [
    agent("a"),
    agent("b"),
    agent("c", "b"),
    {
      ...agent("d", "c"),
      backgroundWork: { count: 2 },
      lastActivityAt: "2026-01-01",
    },
    { ...agent("e", "b"), status: "initializing" },
  ];
  const [root] = forest(rows);
  assert.ok(root);
  assert.equal(root.key, "local-b");
  assert.equal(root.activeChildren, 2);
  assert.equal(root.state, "waiting");
  assert.equal(root.total, 4);
});

test("receipts do not silence activity, follow run identity across unread and disappear on lost binding", () => {
  const root: {
    ref: ReturnType<typeof makeRef<"agent">>;
    parentAgent: null;
    status: string;
    requiresAttention: boolean;
    attentionReason: string | null;
    labels?: Record<string, string | undefined>;
  } = {
    ref: makeRef("agent", "a"),
    parentAgent: null,
    status: "idle",
    requiresAttention: true,
    attentionReason: "finished",
  };
  const sub: {
    ref: ReturnType<typeof makeRef<"agent">>;
    parentAgent: ReturnType<typeof makeRef<"agent">>;
    status: string;
  } = {
    ref: makeRef("agent", "b"),
    parentAgent: root.ref,
    status: "idle",
  };
  const read = () => forest([root, sub])[0]!;
  root.labels = labels("one", "one");
  assert.equal(read().receipt, "one");
  root.status = "running";
  assert.equal(read().receipt, null);
  assert.equal(read().state, "running");
  root.status = "idle";
  root.labels = labels("two", "one");
  assert.equal(read().state, "unknown");
  root.labels = labels("two", "two");
  assert.equal(read().receipt, "two");
  sub.status = "error";
  assert.equal(read().state, "error");
  root.attentionReason = "permission";
  assert.equal(read().state, "permission");
  assert.equal(read().errors, 1);
  assert.equal(read().receipt, null);
  root.attentionReason = null;
  sub.status = "idle";
  root.labels = labels(undefined, "two");
  assert.equal(read().state, "summary");
  for (const bad of [" ", "a/b", ""]) {
    root.labels = labels(bad, bad);
    assert.equal(read().receipt, null);
  }
});

test("incomplete or busy state cannot establish verification", () => {
  const root: TaskAgentSnapshot = { ...agent("a"), labels: labels("one", "one") };
  for (const status of [undefined, "initializing", "running", "error"]) {
    assert.equal(forest([root, { ...agent("b", "a"), status }])[0]?.receipt, null);
  }
});

test("deep nesting is iterative", () => {
  const [n] = forest(
    Array.from({ length: 10000 }, (_, i) => agent(String(i), i ? String(i - 1) : null)),
  );
  assert.equal(n?.total, 10000);
});

test("explicit cross-host parent beats same local id, bare id is insufficient", () => {
  const rows = forest([
    agent("a"),
    agent("a", null, "remote"),
    { ...agent("b"), parentAgent: makeRef("agent", "a", "remote") },
    { ...agent("other"), parentAgentId: "a" },
  ]);
  assert.equal(rows.find(n => n.key === "remote-a")?.children[0]?.key, "local-b");
  assert.equal(rows.find(n => n.key === "local-a")?.total, 1);
  assert.ok(rows.find(n => n.key === "local-other")?.detached);
});

test("closed runtime neither verifies nor invalidates an explicit task receipt", () => {
  const closed: TaskAgentSnapshot = { ...agent("b", "a"), status: "closed" };
  const root = { ...agent("a"), labels: undefined as Record<string, string | undefined> | undefined };
  assert.equal(forest([root, closed])[0]?.receipt, null);
  root.labels = labels("2588b47", "2588b47");
  assert.equal(forest([root, closed])[0]?.receipt, "2588b47");
});

test("cross-workspace parent-child links unify roots and reflect waiting state", () => {
  const rootRef = makeRef("agent", "a");
  const root: TaskAgentSnapshot = {
    ref: rootRef,
    workspace: makeRef("workspace", "main"),
    status: "idle",
    attentionReason: "finished",
  };
  const sub: TaskAgentSnapshot = {
    ref: makeRef("agent", "b"),
    workspace: makeRef("workspace", "other"),
    parentAgent: rootRef,
    status: "running",
  };
  const rows = forest([root, sub]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.state, "waiting");
});

test("initializing child keeps idle tree running before and after filtering, workspace stays done", () => {
  const w: TaskWorkspaceSnapshot = { ref: makeRef("workspace", "w"), indicator: "done", status: "running" };
  const agents: TaskAgentSnapshot[] = [
    { ...agent("a"), workspace: w.ref, labels: labels("old", "old") },
    { ...agent("b", "a"), workspace: w.ref, status: "initializing" },
  ];
  for (const include of [() => true, (a: TaskAgentSnapshot) => a === agents[0]]) {
    const [tree] = visibleForest(agents, null, include);
    assert.ok(tree);
    assert.equal(sidebarStatus(w, tree).group, "running");
    assert.equal(tree.receipt, null);
  }
  assert.equal(sidebarStatus(w).group, "done");
});

test("native notifications clear on read, while receipt safety still checks lifecycle", () => {
  const a: {
    ref: ReturnType<typeof makeRef<"agent">>;
    parentAgent: null;
    labels: Record<string, string | undefined>;
    status: string;
    attentionReason: string | null;
    requiresAttention: boolean;
  } = {
    ref: makeRef("agent", "a"),
    parentAgent: null,
    labels: labels("A", "A"),
    status: "error",
    attentionReason: "error",
    requiresAttention: true,
  };
  assert.equal(agentBucket(a), "failed");
  a.requiresAttention = false;
  assert.equal(agentBucket(a), "done");
  assert.equal(forest([a])[0]?.receipt, null);
  a.status = "idle";
  a.attentionReason = "finished";
  a.requiresAttention = true;
  assert.equal(agentBucket(a), "attention");
  a.requiresAttention = false;
  assert.equal(agentBucket(a), "done");
  assert.equal(forest([a])[0]?.receipt, "A");
  a.labels = labels("B", "A");
  assert.equal(forest([a])[0]?.receipt, null);
  assert.equal(agentBucket({ ...a, pendingPermissionCount: 1 }), "needs_input");
  assert.equal(forest([{ ...a, labels: labels("A", "A"), pendingPermissionCount: 1 }])[0]?.receipt, null);
});

test("native indicator wins over raw status, with a conservative fallback for missing data", () => {
  const w: { ref: ReturnType<typeof makeRef<"workspace">>; indicator: string; status?: string } = {
    ref: makeRef("workspace", "w"),
    indicator: "done",
    status: "failed",
  };
  const read = () => sidebarStatus(w).group;
  assert.equal(read(), "done");
  w.indicator = "not-a-bucket";
  assert.equal(read(), "failed");
  delete w.status;
  assert.equal(read(), "attention");
  const [unknown] = forest([{ ...agent("a"), status: undefined }]);
  assert.ok(unknown);
  assert.equal(sidebarStatus(null, unknown).group, "attention");
  assert.equal(unknown.receipt, null);
});

test("aggregation across visible levels ranks input, unread errors, activity, unread finish and done", () => {
  const bg = { count: 4, runningCount: 0 as number | undefined };
  const bNode = {
    ...agent("b", "a"),
    requiresAttention: true,
    attentionReason: "finished",
  };
  const agents: TaskAgentSnapshot[] = [
    agent("a"),
    bNode,
    { ...agent("c", "b"), backgroundWork: bg },
    { ...agent("d", "c"), status: "error", attentionReason: "error", requiresAttention: true },
    { ...agent("e", "d"), attentionReason: "permission" },
  ];
  const read = (indicator?: string) =>
    sidebarStatus({ ref: makeRef("workspace", "w"), indicator }, forest(agents)[0]).group;
  assert.equal(read("failed"), "needs_input");
  agents.pop();
  assert.equal(read("running"), "failed");
  agents.pop();
  assert.equal(read("done"), "done");
  assert.equal(read("attention"), "attention");
  assert.equal(forest(agents)[0]?.activeChildren, 0);
  bg.runningCount = 1;
  assert.equal(read("attention"), "running");
  assert.equal(read("failed"), "failed");
  assert.equal(read("needs_input"), "needs_input");
  delete bg.runningCount;
  assert.equal(read(), "running");
  bg.count = 0;
  bNode.requiresAttention = false;
  assert.equal(read(), "done");
});

test("filtered descendants veto completion without affecting counts, selection, activity time or order", () => {
  const a: TaskAgentSnapshot = { ...agent("a"), labels: labels("A", "A") };
  const hidden: {
    ref: ReturnType<typeof makeRef<"agent">>;
    parentAgent: ReturnType<typeof makeRef<"agent">>;
    lastActivityAt: string;
    status: string;
    attentionReason?: string | null;
  } = {
    ref: makeRef("agent", "d"),
    parentAgent: makeRef("agent", "c"),
    lastActivityAt: "2026-10-01",
    status: "running",
  };
  const agents: TaskAgentSnapshot[] = [
    a,
    { ...agent("b"), lastActivityAt: "2026-01-01" },
    agent("c", "a"),
    hidden,
  ];
  const filtered = () => visibleForest(agents, hidden.ref.key, x => x !== hidden);
  for (const status of ["running", "initializing"]) {
    hidden.status = status;
    const [first, n] = filtered();
    assert.ok(first && n);
    assert.equal(first.key, "local-b");
    assert.equal(n.total, 2);
    assert.equal(n.activeChildren, 0);
    assert.equal(n.containsActive, false);
    assert.equal(n.latest, 0);
    assert.equal(n.children[0]?.children.length, 0);
    assert.equal(n.children[0]?.bucket, "running");
    assert.equal(sidebarStatus({ ref: makeRef("workspace", "w"), indicator: "done" }, n).group, "running");
    assert.equal(n.receipt, null);
  }
  hidden.status = "idle";
  hidden.attentionReason = "permission";
  assert.equal(filtered()[1]?.bucket, "attention");
  assert.equal(filtered()[1]?.receipt, null);
  hidden.attentionReason = null;
  assert.equal(filtered()[1]?.bucket, "done");
  assert.equal(filtered()[1]?.receipt, "A");
});

test("only attached normal completions are quiet, including when the child is hidden", () => {
  const parent = { ...agent("parent"), labels: labels("A", "A") };
  const child = { ...agent("child", "parent"), requiresAttention: true, attentionReason: "finished" };
  assert.equal(forest([child])[0]!.bucket, "attention");
  assert.equal(forest([{ ...child, parentAgent: null }])[0]!.bucket, "attention");
  assert.equal(visibleForest([parent, child], null, a => a === child)[0]!.bucket, "attention");
  for (const rows of [forest([parent, child]), visibleForest([parent, child], null, a => a === parent)]) {
    assert.equal(rows[0]!.bucket, "done");
    assert.equal(rows[0]!.receipt, "A");
  }
  const cases: [Partial<TaskAgentSnapshot>, string][] = [
    [{ status: "closed" }, "done"], [{ status: "unknown" }, "attention"],
    [{ attentionReason: "other" }, "attention"], [{ attentionReason: "error" }, "failed"],
    [{ attentionReason: "permission" }, "needs_input"], [{ pendingPermissionCount: 1 }, "needs_input"],
    [{ status: "running" }, "running"], [{ backgroundWork: { runningCount: 1 } }, "running"],
  ];
  for (const [patch, bucket] of cases) {
    const [tree] = forest([parent, { ...child, ...patch }]);
    assert.equal(tree.children[0]!.bucket, bucket);
    assert.equal(tree.bucket, bucket);
  }
});
