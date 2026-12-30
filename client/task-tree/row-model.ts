import type { Translate } from "../i18n.ts";
import { isBusy, statusOrder } from "./status.ts";
import { buildTopicIndex, disambiguateTitles, extractBranchOrSlug, type TopicNode } from "./topic.ts";
import type {
  TaskAgentSnapshot, TaskBucket, TaskGroupBucket, TaskGroupEntry, TaskGroupModel,
  TaskItemDescription, TaskPreferences, TaskRowViewModel, TaskTreeNode, TaskWorkspaceSnapshot,
} from "./types.ts";

type Workspace = TaskWorkspaceSnapshot;
type Describe = (item: TaskAgentSnapshot | Workspace) => TaskItemDescription;
type Workspaces = ReadonlyMap<string, Workspace>;

export function joinParts(...parts: readonly (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" · ");
}

export function formatStamp(timestamp: number): string {
  if (!timestamp) return "";
  const d = new Date(timestamp);
  const pad = (v: number) => String(v).padStart(2, "0");
  return d.toDateString() === new Date().toDateString()
    ? pad(d.getHours()) + ":" + pad(d.getMinutes())
    : d.getMonth() + 1 + "/" + d.getDate();
}

export function formatLines(value: number): string {
  return value < 1000 ? String(value) : Math.round(value / 100) / 10 + "k";
}

export function statusLabel(bucket: TaskGroupBucket, t: Translate): string {
  if (bucket === "needs_input") return t("needsDecision");
  if (bucket === "attention") return t("reviewNeeded");
  if (bucket === "done") return t("completed");
  return t(bucket);
}

export interface RowContext {
  readonly t: Translate;
  readonly prefs: TaskPreferences;
  readonly describe: Describe;
  readonly activeAgentKey?: string;
  readonly activeWorkspaceKey?: string;
  readonly openKeys: ReadonlySet<string>;
  readonly workspaceRows: ReadonlyMap<string, TaskGroupEntry>;
}

// A flat row or a worktree shortcut describes only the sessions resident there.
export function workspaceRows(
  spaces: Workspaces, agents: readonly TaskAgentSnapshot[],
  buckets: ReadonlyMap<string, TaskBucket> = buildTopicIndex({ spaces, allAgents: agents }).workspaceBuckets,
): Map<string, TaskGroupEntry> {
  const occupied = new Set(agents.map(a => a.workspace?.key));
  const rows = new Map<string, TaskGroupEntry>();
  for (const [key, w] of spaces) {
    rows.set(key, {
      key: "workspace:" + key, workspace: w, isPinned: Boolean(w.pinnedAt),
      bucket: buckets.get(key)!, isEmptyWorktree: w.kind === "worktree" && !occupied.has(key),
    });
  }
  return rows;
}

function topicEntry(topic: TopicNode, describe: Describe): TaskGroupEntry {
  // Promote a visible descendant when the filter excluded the root.
  const agent = topic.rootAgent ?? topic.children[0]?.agent;
  const workspace = agent ? describe(agent).w : topic.rootWorkspace ?? topic.derivedWorkspaces[0]!;
  return {
    key: topic.key, agent, workspace, topic, bucket: topic.bucket,
    isPinned: topic.isPinned, isEmptyWorktree: topic.isEmptyWorktree,
  };
}

export function buildTaskGroups(topics: readonly TopicNode[], ctx: RowContext): TaskGroupModel[] {
  const { prefs, describe, t } = ctx;
  const entries = prefs.flatWorkspace
    ? [...ctx.workspaceRows.values()].filter(entry => describe(entry.workspace!).visible)
    : topics.map(topic => topicEntry(topic, describe));
  const groups = new Map<string, { heading: string; items: TaskGroupEntry[] }>();
  const finished: TaskGroupEntry[] = [];
  for (const entry of entries) {
    if (!entry.isPinned && entry.bucket === "done") {
      finished.push(entry);
      continue;
    }
    const info = describe(entry.agent ?? entry.workspace!);
    const status = entry.isPinned ? "pinned" : entry.bucket;
    const id = prefs.groupMode === "status" ? status
      : prefs.groupMode === "host" ? info.host : info.key ?? info.repo;
    const heading = prefs.groupMode === "status" ? statusLabel(status, t)
      : prefs.groupMode === "host" ? info.machine : joinParts(info.repo, prefs.host && info.machine);
    const group = groups.get(id) ?? { heading, items: [] };
    group.items.push(entry);
    groups.set(id, group);
  }
  const ids = prefs.groupMode === "status" ? statusOrder.filter(id => groups.has(id)) : [...groups.keys()];
  const result = ids.map(id => ({
    ...groups.get(id)!, id: JSON.stringify([prefs.flatWorkspace, prefs.groupMode, id]), finished: false,
  }));
  if (finished.length) result.push({ id: "finished", heading: t("finished"), items: finished, finished: true });
  return result;
}

function hasChildren({ topic, tree, agent, workspace }: TaskGroupEntry): boolean {
  if (tree) return tree.children.length > 0;
  if (!topic) return false;
  return topic.children.some(child => child.agent !== agent || child.children.length > 0)
    || topic.derivedWorkspaces.some(w => Boolean(agent) || w !== workspace);
}

function childEntries(entry: TaskGroupEntry, ctx: RowContext): TaskGroupEntry[] {
  const { topic, tree, agent } = entry;
  const children = topic?.children ?? tree?.children ?? [];
  const rows = agentEntries(children.flatMap(child => child.agent === agent ? child.children : [child]), ctx.describe);
  for (const w of topic?.derivedWorkspaces ?? []) {
    if (!agent && w === entry.workspace) continue;
    rows.push(ctx.workspaceRows.get(w.ref.key)!);
  }
  return rows;
}

function agentEntries(nodes: TaskTreeNode[], describe: Describe): TaskGroupEntry[] {
  return nodes.map(tree => ({
    key: "agent:" + tree.key, tree, agent: tree.agent, workspace: describe(tree.agent).w,
    bucket: tree.bucket, isPinned: false,
  }));
}

function titles(items: readonly TaskGroupEntry[], ctx: RowContext): Map<string, string> {
  const inputs = items.map(({ key, agent, workspace }) => ({
    key, id: (agent ?? workspace!).ref.id, workspace,
    title: agent ? agent.title : workspace?.title ?? workspace?.name,
    provider: agent?.provider ?? ctx.t("unnamed"),
  }));
  return disambiguateTitles(inputs);
}

function summary(entry: TaskGroupEntry, t: Translate): string {
  const { topic, tree, bucket } = entry;
  const total = topic?.totalSubtasks ?? (tree ? tree.total - 1 : 0);
  const busy = topic?.busyCount ?? tree?.busy ?? 0;
  if (bucket === "running" && total && busy) {
    return busy + "/" + (total + 1) + " " + t("inProgress");
  }
  if (bucket !== "done") return statusLabel(bucket, t);
  if (topic?.receipt || tree?.receipt) return "✓ " + t("verified");
  if (entry.isEmptyWorktree) return t("emptyWorktree");
  return total ? total + " " + t("subtasksDone") : t("completed");
}

function rowMeta(entry: TaskGroupEntry, ctx: RowContext): string {
  const { prefs, describe } = ctx;
  const w = entry.workspace;
  const info = describe(entry.agent ?? w!);
  const finished = entry.bucket === "done" && !entry.isPinned;
  const branch = entry.tree && w?.kind === "worktree" ? extractBranchOrSlug(w) || w.name : prefs.branch && w?.branch;
  return joinParts(
    (prefs.project || prefs.contextProject) && (finished || prefs.groupMode !== "project") && info.repo,
    prefs.host && (finished || prefs.groupMode !== "host") && info.machine,
    prefs.title !== "branch" && branch, prefs.labels && w?.labels?.join(" / "),
  );
}

function buildTaskRowModel(entry: TaskGroupEntry, title: string, level: number, ctx: RowContext): TaskRowViewModel {
  const { agent, workspace: w, topic, tree, key } = entry;
  const { prefs, t } = ctx;
  const branch = prefs.title === "branch" && w?.branch;
  const raw = agent ? agent.title : w?.title ?? w?.name;
  const name = branch && branch !== title && title === raw?.trim() ? joinParts(branch, title) : title;
  const detail = summary(entry, t);
  const meta = rowMeta(entry, ctx);
  const expanded = ctx.openKeys.has(key);
  const stamp = topic?.latestActivityMs ?? tree?.latest ?? Date.parse(w?.lastPromptAt || w?.createdAt || "");
  const diff = prefs.diff && (topic ?? (!agent ? w?.diffStat : null));
  const additions = diff ? diff.additions : 0;
  const deletions = diff ? diff.deletions : 0;
  const hasReceipt = Boolean(topic?.receipt || tree?.receipt);
  return {
    ...entry, name, detail, meta, level, expanded, hasReceipt, additions, deletions,
    worktrees: topic?.derivedWorktreeCount ?? 0,
    time: prefs.time ? formatStamp(stamp) : "",
    useBranchEllipsis: Boolean(branch && branch !== title),
    selected: agent ? agent.ref.key === ctx.activeAgentKey : w!.ref.key === ctx.activeWorkspaceKey,
    containsActive: topic?.containsActive ?? tree?.containsActive ?? false,
    canExpand: hasChildren(entry),
    expandLabel: t(expanded ? "collapse" : "expand") + " " + title,
    openLabel: t(agent ? "open" : "openWorkspace") + " " + joinParts(name, detail,
      agent && isBusy(agent) && entry.bucket !== "running" && t("running"), meta,
      hasReceipt && (topic?.receipt ?? tree?.receipt), additions + deletions > 0 && "+" + additions + " −" + deletions),
  };
}

export function groupRows(group: TaskGroupModel, ctx: RowContext): TaskRowViewModel[] {
  const rows: TaskRowViewModel[] = [];
  const stack: TaskRowViewModel[] = [];
  function push(entries: readonly TaskGroupEntry[], level: number) {
    const names = titles(entries, ctx);
    for (let i = entries.length - 1; i >= 0; i -= 1) {
      const entry = entries[i]!;
      stack.push(buildTaskRowModel(entry, names.get(entry.key)!, level, ctx));
    }
  }
  push(group.items, 0);
  while (stack.length) {
    const row = stack.pop()!;
    rows.push(row);
    if (row.expanded) push(childEntries(row, ctx), row.level + 1);
  }
  return rows;
}
