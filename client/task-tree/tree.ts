import { agentBucket, aggregate, isBusy } from "./status.ts";
import type { TaskAgentSnapshot, TaskNodeState, TaskTreeNode } from "./types.ts";

interface MutableBuildNode extends TaskTreeNode {
  parent?: MutableBuildNode | null;
  visited?: boolean;
}

const KNOWN_STATUSES = new Set(["idle", "closed", "running", "initializing", "error"]);

function hasControlOrSlash(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x2f || code === 0x5c) return true;
  }
  return false;
}

// Only receipt identity is authoritative. It says nothing about subsequent turns.
function taskId(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 && !hasControlOrSlash(value)
    ? value
    : null;
}

function stateOf(node: TaskTreeNode, busy: boolean): TaskNodeState {
  if (node.permissions) return "permission";
  if (node.errors) return "error";
  if (busy) return "running";
  if (node.activeChildren) return "waiting";
  if (node.unknown) return "unknown";
  if (node.receipt) return "receipt";
  if (node.run) return "unknown";
  if (node.children.length) return "summary";
  return node.agent.status === "closed" ? "closed" : "idle";
}

function summarize(node: TaskTreeNode, hasAttachedParent: boolean): void {
  const { agent: a, children } = node;
  const run = taskId(a.labels?.["task-tree.run"]);
  const verified = Boolean(run && run === a.labels?.["task-tree.verified"]);
  const busy = isBusy(a);
  node.bucket = agentBucket(a, hasAttachedParent);
  node.latest = Date.parse(a.lastActivityAt || a.updatedAt || a.createdAt || "") || 0;
  node.total = 1;
  node.busy = busy ? 1 : 0;
  node.permissions = node.bucket === "needs_input" ? 1 : 0;
  node.hasFailure = node.bucket === "failed";
  node.errors = a.status === "error" || a.attentionReason === "error" ? 1 : 0;
  node.unknown = !KNOWN_STATUSES.has(a.status ?? "") || node.detached ? 1 : 0;
  for (const child of children) {
    node.bucket = aggregate(node.bucket, child.bucket);
    node.hasFailure ||= child.hasFailure;
    node.total += child.total;
    node.busy += child.busy;
    node.permissions += child.permissions;
    node.errors += child.errors;
    node.unknown += child.unknown;
    node.containsActive ||= child.containsActive;
    node.latest = Math.max(node.latest, child.latest);
  }
  node.activeChildren = node.busy - (busy ? 1 : 0);
  node.run = run;
  node.receipt =
    verified && !node.busy && !node.permissions && !node.errors && !node.unknown
      ? run
      : null;
  node.state = stateOf(node, busy);
}

function recent(a: TaskTreeNode, b: TaskTreeNode): number {
  return b.latest - a.latest || a.key.localeCompare(b.key);
}

function findMinimalCycleCut(loopNode: MutableBuildNode): MutableBuildNode {
  let cut = loopNode;
  for (let p = loopNode.parent; p && p !== loopNode; p = p.parent) {
    if (p.key < cut.key) cut = p;
  }
  return cut;
}

// Break one edge per cycle deterministically, independent of SDK query order.
function breakCycles(nodes: Iterable<MutableBuildNode>): void {
  for (const start of nodes) {
    const path = new Set<MutableBuildNode>();
    let n: MutableBuildNode | null | undefined = start;
    while (n && !n.visited) {
      if (path.has(n)) {
        const cut = findMinimalCycleCut(n);
        cut.parent = null;
        cut.detached = true;
        break;
      }
      path.add(n);
      n = n.parent;
    }
    for (const item of path) item.visited = true;
  }
}

export function forest(
  snapshots: readonly (TaskAgentSnapshot | null | undefined)[],
  activeKey?: string | null,
): TaskTreeNode[] {
  const nodes = new Map<string, MutableBuildNode>();
  for (const agent of snapshots) {
    if (!agent?.ref?.key || agent.background) continue;
    const key = agent.ref.key;
    nodes.set(key, {
      key,
      agent,
      children: [],
      detached: false,
      containsActive: key === activeKey,
      bucket: "done",
      latest: 0,
      total: 1,
      busy: 0,
      activeChildren: 0,
      permissions: 0,
      hasFailure: false,
      errors: 0,
      unknown: 0,
      run: null,
      receipt: null,
      state: "idle",
    });
  }
  for (const node of nodes.values()) {
    const a = node.agent;
    const parent = a.parentAgent?.key ? nodes.get(a.parentAgent.key) : undefined;
    if (parent) node.parent = parent;
    else node.detached = Boolean(a.parentAgent || a.parentAgentId);
  }
  breakCycles(nodes.values());

  const roots: TaskTreeNode[] = [];
  for (const n of nodes.values()) {
    (n.parent ? n.parent.children : roots).push(n);
    delete n.parent;
    delete n.visited;
  }
  const order = roots.slice();
  for (let i = 0; i < order.length; i += 1) {
    for (const child of order[i]!.children) order.push(child);
  }
  for (let i = order.length - 1; i >= 0; i -= 1) {
    const n = order[i]!;
    // The traversal starts with every root, then appends only attached children.
    summarize(n, i >= roots.length);
    n.children.sort(recent);
  }
  return roots.sort(recent);
}

// Rebuild the visible topology so omitted nodes cannot affect counts, order,
// selection, or disclosure controls. Carry only coarse activity and a veto
// on premature verification from the full tree.
export function visibleForest(
  agents: readonly (TaskAgentSnapshot | null | undefined)[],
  active: string | null | undefined,
  include: (agent: TaskAgentSnapshot) => boolean,
): TaskTreeNode[] {
  const visible = agents.filter((a): a is TaskAgentSnapshot => Boolean(a && !a.background && include(a)));
  const rows = forest(visible, active);
  if (visible.length === agents.length) return rows;

  const all = forest(agents, active);
  const full = new Map<string, TaskTreeNode>();
  for (let i = 0; i < all.length; i += 1) {
    const n = all[i]!;
    full.set(n.key, n);
    for (const child of n.children) all.push(child);
  }
  const queue = rows.slice();
  for (let i = 0; i < queue.length; i += 1) {
    const n = queue[i]!;
    const source = full.get(n.key);
    if (source) {
      if (source.busy > n.busy) n.bucket = aggregate(n.bucket, "running");
      else if (source.bucket !== "done" && n.bucket === "done") n.bucket = "attention";
      const blocked = Boolean(source.busy || source.errors || source.permissions || source.unknown);
      if (blocked && !n.busy && !n.permissions && !n.errors) {
        n.receipt = null;
        n.state = "unknown";
      }
    }
    for (const child of n.children) queue.push(child);
  }
  return rows;
}
