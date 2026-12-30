import { basenamePosix } from "../../shared/try-core/posix-path.ts";
import { agentBucket, agentRisk, aggregate, isBusy, workspaceBucket } from "./status.ts";
import { forest, visibleForest } from "./tree.ts";
import type { TaskAgentSnapshot, TaskBucket, TaskTreeNode, TaskWorkspaceSnapshot } from "./types.ts";

type Agent = TaskAgentSnapshot;
type Workspace = TaskWorkspaceSnapshot;
type Spaces = ReadonlyMap<string, Workspace>;

export interface TopicInput {
  readonly spaces: Spaces;
  readonly allAgents: readonly Agent[];
  readonly activeAgentKey?: string;
  readonly activeWorkspaceKey?: string;
  readonly include?: (item: Agent | Workspace) => boolean;
}

export interface TopicNode {
  readonly key: string;
  readonly rootAgent: Agent | null;
  readonly rootWorkspace: Workspace | null;
  readonly sharedRootWorkspace: boolean;
  readonly isEmptyWorktree: boolean;
  readonly children: readonly TaskTreeNode[];
  readonly derivedWorkspaces: readonly Workspace[];
  readonly bucket: TaskBucket;
  readonly isPinned: boolean;
  readonly totalSubtasks: number;
  readonly busyCount: number;
  readonly needsInputCount: number;
  readonly failedCount: number;
  readonly derivedWorktreeCount: number;
  readonly additions: number;
  readonly deletions: number;
  readonly hasDirtyDiff: boolean;
  readonly hasActiveWork: boolean;
  readonly receipt: string | null;
  readonly run: string | null;
  readonly latestActivityMs: number;
  readonly containsActive: boolean;
}

export interface TopicIndex {
  readonly topics: readonly TopicNode[];
  readonly workspaceBuckets: ReadonlyMap<string, TaskBucket>;
  readonly byAgentKey: ReadonlyMap<string, TopicNode>;
  readonly byWorkspaceKey: ReadonlyMap<string, TopicNode>;
}

// Never expose the unfiltered membership as children of a visible node.
interface Members {
  key: string;
  root: TaskTreeNode | null;
  workspace: Workspace | null;
  shared: boolean;
  agents: Agent[];
  derived: Workspace[];
  // Includes foreign workspaces containing a child session. Risk only.
  related: Set<Workspace>;
}

function append<T>(map: Map<string, T[]>, key: string, value: T): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

function agentMembership(input: TopicInput) {
  const topics: Members[] = [];
  const attached = new Set<string>();
  const owners = new Map<string, Members>();
  const workspaces = new Map<string, Members[]>();
  const residents = new Map<string, Agent[]>();
  const helpers = new Map<string, Agent[]>();
  const agents = new Map(input.allAgents.map(a => [a.ref.key, a]));
  for (const a of agents.values()) {
    if (a.workspace) append(residents, a.workspace.key, a);
    if (a.background && a.parentAgent) append(helpers, a.parentAgent.key, a);
  }
  for (const root of forest([...agents.values()], input.activeAgentKey)) {
    const ref = root.agent.workspace;
    const workspace = ref ? input.spaces.get(ref.key) ?? null : null;
    const topic: Members = {
      key: "agent:" + root.key, root, workspace, shared: false, agents: [], derived: [], related: new Set(),
    };
    topics.push(topic);
    if (workspace) append(workspaces, workspace.ref.key, topic);
    const stack = [root];
    while (stack.length) {
      const node = stack.pop()!;
      topic.agents.push(node.agent);
      if (node !== root) attached.add(node.key);
      for (const child of node.children) stack.push(child);
    }
    // Append helpers only along real parent edges. Reversing the result puts
    // every descendant before its parent, including nested helpers.
    for (const a of topic.agents) {
      owners.set(a.ref.key, topic);
      const space = a.workspace && input.spaces.get(a.workspace.key);
      if (space) topic.related.add(space);
      for (const helper of helpers.get(a.ref.key) ?? []) topic.agents.push(helper);
    }
    topic.agents.reverse();
  }
  return { topics, owners, workspaces, residents, agents, attached };
}

// Visit parents before measuring depth. When a path loops, drop the minimum
// key's parent edges and revisit the unfinished suffix from its other edges.
function cycleCuts(parents: ReadonlyMap<string, string[]>): Set<string> {
  const cuts = new Set<string>();
  const done = new Set<string>();
  const active = new Map<string, number>();
  const path: string[] = [];
  function visit(key: string): void {
    active.set(key, path.length);
    path.push(key);
  }
  for (const start of parents.keys()) {
    if (done.has(start)) continue;
    visit(start);
    while (path.length) {
      const key = path[path.length - 1]!;
      const parent = parents.get(key)!.find(p => !done.has(p));
      if (!parent) {
        done.add(key);
        active.delete(path.pop()!);
        continue;
      }
      const offset = active.get(parent);
      if (offset === undefined) {
        visit(parent);
        continue;
      }
      const cut = path.slice(offset).reduce((a, b) => a < b ? a : b);
      cuts.add(cut);
      done.add(cut);
      for (const k of path.splice(active.get(cut)!)) active.delete(k);
    }
  }
  return cuts;
}

export function workspaceOrder(
  spaces: Spaces,
  parentOf: (w: Workspace) => string | ReadonlySet<string> | undefined,
) {
  const parents = new Map<string, string[]>();
  for (const key of [...spaces.keys()].sort()) {
    const refs = parentOf(spaces.get(key)!);
    const keys = typeof refs === "string" ? [refs] : [...(refs ?? [])];
    parents.set(key, keys.filter(k => spaces.has(k)).sort());
  }
  const cuts = cycleCuts(parents);
  const depth = new Map<string, number>();
  const children = new Map<string, string[]>();
  const remaining = new Map<string, number>();
  const ready: string[] = [];
  for (const [key, refs] of parents) {
    const edges = cuts.has(key) ? [] : refs;
    depth.set(key, 1);
    remaining.set(key, edges.length);
    if (!edges.length) ready.push(key);
    for (const parent of edges) append(children, parent, key);
  }
  // A target with several parents must be deeper than every one of them.
  for (const key of ready) {
    for (const child of children.get(key) ?? []) {
      depth.set(child, Math.max(depth.get(child)!, depth.get(key)! + 1));
      const count = remaining.get(child)! - 1;
      remaining.set(child, count);
      if (!count) ready.push(child);
    }
  }
  const ordered = [...parents.keys()]
    .sort((a, b) => depth.get(a)! - depth.get(b)!)
    .map(key => spaces.get(key)!);
  return { ordered, cuts, depth };
}

function workspaceOwner(w: Workspace, graph: ReturnType<typeof agentMembership>, spaces: Spaces): Members | undefined {
  if (w.kind !== "worktree") return;
  const { owners, workspaces, residents } = graph;
  const parent = w.parentWorkspace && spaces.get(w.parentWorkspace.key);
  const creator = w.parentAgent && owners.get(w.parentAgent.key);
  const occupants = residents.get(w.ref.key) ?? [];
  if (creator || occupants.length) {
    const candidate = creator ?? owners.get(occupants[0]!.ref.key);
    if (!candidate || !occupants.every(a => owners.get(a.ref.key) === candidate)) return;
    if (parent && !candidate.related.has(parent)) return;
    return candidate;
  }
  if (!parent) return;
  const parents = workspaces.get(parent.ref.key);
  if (parents?.length !== 1) return;
  const visitors = residents.get(parent.ref.key) ?? [];
  if (visitors.every(a => owners.get(a.ref.key) === parents[0])) return parents[0];
}

export function workspaceMembership(workspace: Workspace): Members {
  return {
    key: "workspace:" + workspace.ref.key, root: null, workspace, shared: false,
    agents: [], derived: [], related: new Set([workspace]),
  };
}

export function topicMembership(input: TopicInput) {
  const graph = agentMembership(input);
  const { topics, workspaces, residents } = graph;
  const unassigned = new Map(input.spaces);
  for (const key of workspaces.keys()) unassigned.delete(key);
  const { ordered, cuts } = workspaceOrder(unassigned, w => w.parentWorkspace?.key);
  for (const w of ordered) {
    const key = w.ref.key;
    const owner = cuts.has(key) ? undefined : workspaceOwner(w, graph, input.spaces);
    if (owner) {
      owner.derived.push(w);
      owner.related.add(w);
      workspaces.set(key, [owner]);
    } else {
      const topic = workspaceMembership(w);
      topics.push(topic);
      workspaces.set(key, [topic]);
    }
  }
  for (const topic of topics) {
    if (topic.workspace) topic.shared = workspaces.get(topic.workspace.ref.key)!.length > 1;
  }
  return { topics, residents, owners: graph.owners, agents: graph.agents, attached: graph.attached };
}

type Graph = ReturnType<typeof topicMembership>;

function activity(topic: Members, graph: Graph, visible: Set<string>): TaskBucket {
  let bucket: TaskBucket = "done";
  const owned = new Set(topic.derived);
  if (topic.workspace && !topic.shared) owned.add(topic.workspace);
  for (const w of topic.related) {
    const residents = graph.residents.get(w.ref.key) ?? [];
    if (!owned.has(w)) {
      const busyHelper = residents.some(a => a.background && isBusy(a)
        && (w !== topic.workspace || !graph.owners.has(a.ref.key)));
      if (w.archivingAt || busyHelper) bucket = aggregate(bucket, "running");
      continue;
    }
    const state = workspaceBucket(w, residents, graph.attached);
    if (state !== "done") {
      bucket = aggregate(bucket, visible.has(w.ref.key) || state === "running" ? state : "attention");
    }
    // Even an unparented helper can make a workspace unsafe to archive.
    for (const a of residents) {
      if (a.background) bucket = aggregate(bucket, agentRisk(a));
    }
  }
  for (const a of topic.agents) bucket = aggregate(bucket, agentRisk(a, graph.attached.has(a.ref.key)));
  return bucket;
}

function projectTopic(topic: Members, input: TopicInput, graph: Graph): TopicNode | null {
  const { root, workspace } = topic;
  const { include, activeAgentKey, activeWorkspaceKey } = input;
  const rootWorkspace = workspace && (!include || include(workspace)) ? workspace : null;
  const derivedWorkspaces = topic.derived.filter(include ?? (w => !w.background));
  const visible = rootWorkspace ? [rootWorkspace, ...derivedWorkspaces] : derivedWorkspaces;
  const keys = new Set(visible.map(w => w.ref.key));
  const rows = include && root
    ? visibleForest(topic.agents, activeAgentKey, include)
    : root ? [root] : [];
  if (!rows.length && !derivedWorkspaces.length && (root || !rootWorkspace)) return null;
  const tree = rows.find(row => row.key === root?.key);
  const children = [...(tree?.children ?? []), ...rows.filter(row => row !== tree)];
  let bucket = activity(topic, graph, keys);
  let total = 0, busyCount = 0, needsInputCount = 0, failedCount = 0;
  let latestActivityMs = 0;
  let containsActive = Boolean(activeWorkspaceKey && keys.has(activeWorkspaceKey));
  for (const row of rows) {
    bucket = aggregate(bucket, row.bucket);
    total += row.total;
    busyCount += row.busy;
    needsInputCount += row.permissions;
    failedCount += row.errors;
    latestActivityMs = Math.max(latestActivityMs, row.latest);
    containsActive ||= row.containsActive;
  }
  let additions = 0, deletions = 0;
  for (const w of visible) {
    additions += w.diffStat?.additions ?? 0;
    deletions += w.diffStat?.deletions ?? 0;
    latestActivityMs = Math.max(latestActivityMs, Date.parse(w.lastPromptAt || w.createdAt || "") || 0);
  }
  return {
    key: topic.key, rootAgent: tree?.agent ?? null, rootWorkspace,
    sharedRootWorkspace: topic.shared,
    isEmptyWorktree: !root && workspace?.kind === "worktree"
      && !graph.residents.get(workspace.ref.key)?.length,
    children, derivedWorkspaces, bucket, isPinned: Boolean(rootWorkspace?.pinnedAt),
    totalSubtasks: total - (tree ? 1 : 0), busyCount, needsInputCount, failedCount,
    derivedWorktreeCount: derivedWorkspaces.length,
    additions, deletions, hasDirtyDiff: additions + deletions > 0, hasActiveWork: bucket !== "done",
    receipt: bucket === "done" ? tree?.receipt ?? null : null,
    run: tree?.run ?? null, latestActivityMs, containsActive,
  };
}

export function buildTopicIndex(input: TopicInput): TopicIndex {
  const graph = topicMembership(input);
  const topics: TopicNode[] = [];
  const byAgentKey = new Map<string, TopicNode>();
  const byWorkspaceKey = new Map<string, TopicNode>();
  for (const members of graph.topics) {
    const node = projectTopic(members, input, graph);
    if (!node) continue;
    topics.push(node);
    for (const a of members.agents) {
      if (!input.include || (!a.background && input.include(a))) byAgentKey.set(a.ref.key, node);
    }
    for (const w of node.derivedWorkspaces) byWorkspaceKey.set(w.ref.key, node);
    if (!members.shared && node.rootWorkspace) byWorkspaceKey.set(node.rootWorkspace.ref.key, node);
  }
  topics.sort((a, b) => b.latestActivityMs - a.latestActivityMs || a.key.localeCompare(b.key));
  const workspaceBuckets = new Map<string, TaskBucket>();
  for (const [key, w] of input.spaces) {
    const residents = graph.residents.get(key) ?? [];
    let bucket = workspaceBucket(w, residents, graph.attached);
    for (const a of residents) {
      const state = a.background ? agentRisk(a) : agentBucket(a, graph.attached.has(a.ref.key));
      bucket = aggregate(bucket, state);
    }
    workspaceBuckets.set(key, bucket);
  }
  return { topics, byAgentKey, byWorkspaceKey, workspaceBuckets };
}

export function extractBranchOrSlug(workspace?: Workspace | null): string {
  const branch = workspace?.branch?.trim().replace(/^refs\/heads\//, "")
    .replace(/^(feat|fix|chore|try|review)\//, "");
  if (branch && !["main", "master", "HEAD"].includes(branch)) return branch;
  return workspace?.directory ? basenamePosix(workspace.directory) : "";
}

interface TitleItem {
  readonly id?: string;
  readonly key: string;
  readonly title?: string | null;
  readonly workspace?: Workspace | null;
  readonly provider?: string;
}

function shortId(item: TitleItem): string {
  if (item.id) return item.id.slice(-6);
  const raw = item.key.replace(/^(?:agent|workspace):/, "");
  if (raw.startsWith("[")) {
    try {
      const tuple: unknown = JSON.parse(raw);
      if (Array.isArray(tuple) && typeof tuple[1] === "string") return tuple[1].slice(-6);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
  }
  return raw.replace(/[^a-z0-9]+$/i, "").slice(-6);
}

function prefix(title: string): string {
  return Array.from(title.trim().replace(/\s+/g, " ")).slice(0, 12).join("");
}

export function disambiguateTitles(items: readonly TitleItem[]): Map<string, string> {
  const titles = new Map<string, string>();
  const groups = new Map<string, TitleItem[]>();
  for (const item of items) {
    const raw = item.title?.trim() ?? "";
    const title = /^[\x00-\x7f]{0,3}$/.test(raw)
      ? extractBranchOrSlug(item.workspace) || item.workspace?.name || item.provider || shortId(item)
      : raw;
    titles.set(item.key, title);
    append(groups, prefix(title), item);
  }
  const used = new Set(groups.keys());
  for (const item of [...items].sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0)) {
    const title = titles.get(item.key)!;
    const group = groups.get(prefix(title))!;
    if (group.length === 1) continue;
    const anchor = extractBranchOrSlug(item.workspace);
    const label = anchor && anchor !== title ? `${anchor} · ${title}` : title;
    let candidate = label;
    const suffix = shortId(item);
    let n = 0;
    while (used.has(prefix(candidate))) {
      candidate = `${n ? n + "-" : ""}${suffix} · ${label}`;
      n += 1;
    }
    used.add(prefix(candidate));
    titles.set(item.key, candidate);
  }
  return titles;
}
