import type { AgentRef, PluginPaseoApi, WorkspaceRef } from "@getpaseo/plugin/client";
import { backgroundCount, isBusy, sidebarStatus } from "./status.ts";
import { topicMembership, workspaceMembership, workspaceOrder, type TopicInput, type TopicNode } from "./topic.ts";
import type { TaskWorkspaceSnapshot } from "./types.ts";

type ArchiveInput = Pick<TopicInput, "spaces" | "allAgents"> & {
  readonly dirtyWorkspaceKeys?: ReadonlySet<string>;
  readonly onlineHostIds: ReadonlySet<string>;
} & (
  | { readonly topics: readonly TopicNode[]; readonly workspaceRefs?: never }
  | { readonly workspaceRefs: readonly WorkspaceRef[]; readonly topics?: never }
);

interface TopicSteps {
  readonly topicKeys: readonly string[];
  readonly agentSteps: readonly AgentRef[];
  readonly workspaceSteps: readonly WorkspaceRef[];
}

export interface ArchivePlan {
  readonly fingerprint: string;
  readonly topics: readonly TopicSteps[];
  readonly runningCount: number;
  readonly riskyTopicKeys: readonly string[];
  readonly blockedWorkspaces: readonly WorkspaceRef[];
  readonly dirtyWorkspaces: readonly WorkspaceRef[];
  readonly hasWorktreeTarget: boolean;
  readonly offlineHostIds: readonly string[];
  readonly totalSteps: number;
}

type Graph = ReturnType<typeof topicMembership>;
type Membership = Graph["topics"][number];
type Targets = Map<string, TaskWorkspaceSnapshot>;
type Parents = Map<string, Set<string>>;

function targetParents(targets: Targets, selected: Membership[], agents: Graph["agents"]): Parents {
  const parents: Parents = new Map();
  function link(key: string, parent?: string): void {
    if (parent && parent !== key && targets.has(parent)) parents.get(key)!.add(parent);
  }
  for (const [key, w] of targets) {
    parents.set(key, new Set());
    link(key, w.parentWorkspace?.key);
    if (w.parentAgent) link(key, agents.get(w.parentAgent.key)?.workspace?.key);
  }
  for (const a of agents.values()) {
    if (a.parentAgent && a.workspace && targets.has(a.workspace.key)) {
      link(a.workspace.key, agents.get(a.parentAgent.key)?.workspace?.key);
    }
  }
  // A shared intermediate workspace may be deliberately absent from targets.
  for (const topic of selected) {
    for (const w of topic.derived) {
      if (targets.has(w.ref.key)) link(w.ref.key, topic.workspace?.ref.key);
    }
  }
  return parents;
}

// Connect topics using the same workspace or either end of a target dependency.
function executionGroups(selected: Membership[], parents: Parents): Membership[][] {
  const users = new Map<string, Membership[]>();
  const links = new Map<Membership, Set<string>>();
  for (const topic of selected) {
    const keys = new Set<string>();
    for (const w of topic.related) {
      const refs = parents.get(w.ref.key);
      if (!refs) continue;
      keys.add(w.ref.key);
      for (const parent of refs) keys.add(parent);
    }
    links.set(topic, keys);
    for (const key of keys) {
      const list = users.get(key);
      if (list) list.push(topic);
      else users.set(key, [topic]);
    }
  }
  const pending = new Set(selected);
  const groups: Membership[][] = [];
  for (const start of pending) {
    pending.delete(start);
    const group = [start];
    for (const topic of group) {
      for (const key of links.get(topic)!) {
        for (const user of users.get(key) ?? []) {
          if (pending.delete(user)) group.push(user);
        }
        users.delete(key);
      }
    }
    groups.push(group);
  }
  return groups;
}

function workspaceSteps(group: Membership[], parents: Parents): WorkspaceRef[] {
  const spaces: Targets = new Map();
  for (const topic of group) {
    for (const w of topic.related) {
      if (parents.has(w.ref.key)) spaces.set(w.ref.key, w);
    }
  }
  const { ordered, depth } = workspaceOrder(spaces, w => parents.get(w.ref.key));
  return ordered.sort((a, b) => depth.get(b.ref.key)! - depth.get(a.ref.key)!)
    .map(w => Object.freeze({ ...w.ref }));
}

function selectionScope(selected: readonly Membership[]) {
  const explicit = new Set<string>();
  const owned = new Set<string>();
  const related = new Set<TaskWorkspaceSnapshot>();
  const running = new Set<string>();
  for (const topic of selected) {
    if (topic.workspace) {
      owned.add(topic.workspace.ref.key);
      if (!topic.root) explicit.add(topic.workspace.ref.key);
    }
    for (const a of topic.agents) {
      if (isBusy(a)) running.add(a.ref.key);
    }
    for (const w of topic.derived) owned.add(w.ref.key);
    for (const w of topic.related) related.add(w);
  }
  return { owned, explicit, related, running };
}

function collectRisks(selected: Membership[], graph: Graph, workspaceOnly: boolean, dirty?: ReadonlySet<string>) {
  const { residents, owners } = graph;
  const selection = new Set(selected);
  const { owned, explicit, related, running } = selectionScope(selected);
  const targets: Targets = new Map();
  const dirtyWorkspaces: WorkspaceRef[] = [];
  const riskySpaces = new Set<string>();
  const blockedWorkspaces: WorkspaceRef[] = [];
  let hasWorktreeTarget = false;
  let activeWorkspaces = 0;
  for (const w of related) {
    const key = w.ref.key;
    const occupants = residents.get(key) ?? [];
    const foreground = new Set<Membership>();
    for (const a of occupants) {
      if ((workspaceOnly || a.background) && isBusy(a)) running.add(a.ref.key);
      if (!a.background) foreground.add(owners.get(a.ref.key)!);
    }
    const busy = occupants.some(a => running.has(a.ref.key));
    const workspaceRunning = owned.has(key) && sidebarStatus(w).bucket === "running";
    if (w.archivingAt || (workspaceRunning && !busy)) activeWorkspaces += 1;
    if (w.archivingAt || workspaceRunning || busy) riskySpaces.add(key);
    if (!owned.has(key)) continue;
    // One selected agent topic alone never authorizes closing unowned helpers.
    const allowOrphans = explicit.has(key) || foreground.size > 1;
    const exclusive = workspaceOnly || occupants.every(a => {
      const owner = owners.get(a.ref.key);
      return owner ? selection.has(owner) : allowOrphans && a.background;
    });
    if (!exclusive) {
      if (explicit.has(key)) blockedWorkspaces.push(Object.freeze({ ...w.ref }));
      continue;
    }
    targets.set(key, w);
    hasWorktreeTarget ||= w.kind === "worktree";
    if (dirty?.has(key) || (w.diffStat && w.diffStat.additions + w.diffStat.deletions > 0)) {
      riskySpaces.add(key);
      dirtyWorkspaces.push(Object.freeze({ ...w.ref }));
    }
  }
  const riskyTopicKeys = selected.filter(topic =>
    topic.agents.some(a => running.has(a.ref.key)) || [...topic.related].some(w => riskySpaces.has(w.ref.key)),
  ).map(topic => topic.key);
  return { targets, runningCount: running.size + activeWorkspaces, riskyTopicKeys, dirtyWorkspaces, blockedWorkspaces, hasWorktreeTarget };
}

// Both batch actions use the full membership, including hidden helpers and
// derived worktrees. Only manual selection may include uncommitted changes.
export function idleArchiveOptions(input: TopicInput, topics: readonly TopicNode[], online: ReadonlySet<string>) {
  const eligible = new Map(topics.filter(t => t.bucket === "done" && !t.isPinned && !t.hasActiveWork).map(t => [t.key, t]));
  const selectable = new Set<string>();
  const clean = new Set<string>();
  if (!eligible.size) return { selectable, clean };
  const graph = topicMembership(input);
  const candidates = graph.topics.filter(t => eligible.has(t.key)
    && t.agents.every(a => online.has(a.ref.hostId))
    && (!t.workspace || online.has(t.workspace.ref.hostId))
    && t.derived.every(w => online.has(w.ref.hostId) && !w.pinnedAt));
  for (const t of candidates) selectable.add(t.key);
  const manual = collectRisks(candidates, graph, false);
  for (const w of manual.blockedWorkspaces) selectable.delete("workspace:" + w.key);
  const ready = candidates.filter(t => selectable.has(t.key) && !eligible.get(t.key)!.hasDirtyDiff);
  const risks = ready.length === candidates.length ? manual : collectRisks(ready, graph, false);
  for (const t of ready) clean.add(t.key);
  for (const key of risks.riskyTopicKeys) clean.delete(key);
  for (const w of risks.blockedWorkspaces) clean.delete("workspace:" + w.key);
  return { selectable, clean };
}

// Whole-workspace steps absorb their resident sessions, including unowned helpers.
function fingerprint(selected: Membership[], graph: Graph, targets: Targets): string {
  const agents = new Set<string>();
  const spaces: Targets = new Map();
  for (const topic of selected) {
    for (const a of topic.agents) agents.add(a.ref.key);
    for (const w of topic.related) spaces.set(w.ref.key, w);
  }
  for (const key of targets.keys()) {
    for (const a of graph.residents.get(key) ?? []) agents.add(a.ref.key);
  }
  return JSON.stringify([
    [...agents].sort().map(key => {
      const a = graph.agents.get(key)!;
      return [key, a.status, a.requiresAttention, a.attentionReason, a.pendingPermissionCount,
        a.workspace?.key, a.parentAgent?.key, backgroundCount(a), a.background];
    }),
    [...spaces.keys()].sort().map(key => {
      const w = spaces.get(key)!;
      return [key, w.archivingAt, w.diffStat?.additions, w.diffStat?.deletions, w.pinnedAt, w.indicator, w.status];
    }),
  ]);
}

export function buildArchivePlan(input: ArchiveInput): ArchivePlan {
  // Re-resolve keys against the current, unfiltered snapshot at confirmation time.
  const keys = new Set((input.workspaceRefs ?? input.topics).map(item => item.key));
  const graph = topicMembership(input);
  const selected = input.workspaceRefs
    ? [...input.spaces.values()].filter(w => keys.has(w.ref.key)).map(workspaceMembership)
    : graph.topics.filter(t => keys.has(t.key));
  const { targets, runningCount, riskyTopicKeys, dirtyWorkspaces, blockedWorkspaces, hasWorktreeTarget } =
    collectRisks(selected, graph, Boolean(input.workspaceRefs), input.dirtyWorkspaceKeys);
  const parents = targetParents(targets, selected, graph.agents);
  const topics: TopicSteps[] = [];
  const offline = new Set<string>();
  let totalSteps = blockedWorkspaces.length;
  for (const group of executionGroups(selected, parents)) {
    const agentSteps = group.flatMap(t => t.agents)
      .filter(a => !a.workspace || !targets.has(a.workspace.key))
      .map(a => Object.freeze({ ...a.ref }));
    const workspaces = workspaceSteps(group, parents);
    for (const ref of [...agentSteps, ...workspaces]) {
      if (!input.onlineHostIds.has(ref.hostId)) offline.add(ref.hostId);
      totalSteps += 1;
    }
    topics.push(Object.freeze({
      topicKeys: Object.freeze(group.map(t => t.key)),
      agentSteps: Object.freeze(agentSteps),
      workspaceSteps: Object.freeze(workspaces),
    }));
  }
  return Object.freeze({
    fingerprint: fingerprint(selected, graph, targets),
    topics: Object.freeze(topics), totalSteps, runningCount, hasWorktreeTarget,
    riskyTopicKeys: Object.freeze(riskyTopicKeys),
    blockedWorkspaces: Object.freeze(blockedWorkspaces),
    dirtyWorkspaces: Object.freeze(dirtyWorkspaces), offlineHostIds: Object.freeze([...offline]),
  });
}

type ArchiveApi = {
  agents: Pick<PluginPaseoApi["agents"], "ref">;
  workspaces: Pick<PluginPaseoApi["workspaces"], "ref">;
};

// Line counts alone miss binary-only changes. Never refresh on render or scan
// shared workspaces where the plan only closes individual sessions.
export async function inspectWorkspaces(paseo: ArchiveApi, plan: ArchivePlan) {
  const known = new Set(plan.dirtyWorkspaces.map(w => w.key));
  const dirty = new Set<string>();
  const targets = plan.topics.flatMap(group => group.workspaceSteps).filter(w => !known.has(w.key));
  const queue = targets.values();
  async function inspect() {
    for (const ref of queue) {
      const handle = paseo.workspaces.ref(ref);
      if (!handle.refresh) continue;
      const workspace = await handle.refresh();
      if (!workspace) throw new Error("Workspace unavailable");
      if (workspace.gitRuntime?.isDirty === true) dirty.add(ref.key);
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, targets.length) }, inspect));
  return dirty;
}

interface ArchiveFailure {
  readonly ref: AgentRef | WorkspaceRef;
  readonly error: string;
}

export interface ArchiveResult {
  readonly completed: number;
  readonly keptDirectories: number;
  readonly failed: readonly ArchiveFailure[];
  readonly offlineHostIds: readonly string[];
}

async function archiveWorkspace(paseo: ArchiveApi, ref: WorkspaceRef): Promise<boolean> {
  const result = await paseo.workspaces.ref(ref).archive();
  if (result?.error || !result?.archivedAt) {
    throw new Error(result?.error || "Missing workspace archive timestamp");
  }
  return Boolean(result.directoryLeftBehind);
}

export async function executeArchivePlan(
  paseo: ArchiveApi,
  plan: ArchivePlan,
  onProgress?: (completed: number, total: number) => void,
): Promise<ArchiveResult> {
  const { offlineHostIds } = plan;
  const failed: ArchiveFailure[] = plan.blockedWorkspaces.map(ref => ({
    ref, error: "Workspace contains unselected sessions",
  }));
  let completed = 0;
  let keptDirectories = 0;
  if (offlineHostIds.length) return { completed, keptDirectories, failed, offlineHostIds };

  async function attempt(ref: AgentRef | WorkspaceRef, action: () => Promise<unknown>): Promise<boolean> {
    try {
      await action();
    } catch (error) {
      failed.push({ ref, error: error instanceof Error ? error.message : String(error) });
      return false;
    }
    completed += 1;
    onProgress?.(completed, plan.totalSteps);
    return true;
  }

  async function execute(topic: TopicSteps): Promise<void> {
    // Stop this group before reaching its parent agent or root workspace.
    for (const ref of topic.agentSteps) {
      if (!await attempt(ref, () => paseo.agents.ref(ref).archive())) return;
    }
    for (const ref of topic.workspaceSteps) {
      const success = await attempt(ref, async () => {
        if (await archiveWorkspace(paseo, ref)) keptDirectories++;
      });
      if (!success) return;
    }
  }

  // Reserve all hosts used by a topic until its last step completes.
  const hosts = new Set<string>();
  const inFlight = new Set<Promise<void>>();
  const pending = new Map(plan.topics.map(topic => [
    topic, [...new Set([...topic.agentSteps, ...topic.workspaceSteps].map(ref => ref.hostId))],
  ]));
  async function worker(): Promise<void> {
    while (pending.size) {
      const next = takeAvailable();
      if (!next) {
        if (!inFlight.size) return;
        await Promise.race(inFlight);
        continue;
      }
      const [topic, ids] = next;
      for (const id of ids) hosts.add(id);
      const task = execute(topic);
      inFlight.add(task);
      try {
        await task;
      } finally {
        inFlight.delete(task);
        for (const id of ids) hosts.delete(id);
      }
    }
  }
  function takeAvailable() {
    for (const entry of pending) {
      if (entry[1].some(id => hosts.has(id))) continue;
      pending.delete(entry[0]);
      return entry;
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, plan.topics.length) }, worker));
  return { completed, keptDirectories, failed, offlineHostIds };
}

export function toggleWorkspacePin(paseo: ArchiveApi, workspaceRef: WorkspaceRef, pinned: boolean) {
  return paseo.workspaces.ref(workspaceRef).setPinned(pinned);
}
