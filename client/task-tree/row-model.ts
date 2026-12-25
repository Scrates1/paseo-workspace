import {
  backgroundCount,
  sidebarStatus,
  statusLabels,
  statusOrder,
  workspaceActivity,
} from "./status.ts";
import type {
  TaskAgentSnapshot,
  TaskBucket,
  TaskGroupBucket,
  TaskGroupEntry,
  TaskGroupModel,
  TaskItemDescription,
  TaskPreferences,
  TaskRowViewModel,
  TaskSidebarStatus,
  TaskTreeNode,
  TaskWorkspaceSnapshot,
} from "./types.ts";

export function joinParts(...parts: readonly (string | false | null | undefined)[]): string {
  return parts.filter((p): p is string => Boolean(p)).join(" · ");
}

export function formatStamp(value?: string | null): string {
  if (!value) return "";
  const d = new Date(value);
  if (!Number.isFinite(+d)) return "";
  const pad = (v: number) => String(v).padStart(2, "0");
  return d.toDateString() === new Date().toDateString()
    ? pad(d.getHours()) + ":" + pad(d.getMinutes())
    : d.getMonth() + 1 + "/" + d.getDate();
}

export function isTreeNode(item: TaskTreeNode | TaskWorkspaceSnapshot): item is TaskTreeNode {
  return "agent" in item;
}

export interface BuildGroupsInput {
  readonly workspaceMode: boolean;
  readonly entries: readonly (TaskTreeNode | TaskWorkspaceSnapshot)[];
  readonly agents: readonly TaskAgentSnapshot[];
  readonly prefs: TaskPreferences;
  readonly describe: (item: TaskAgentSnapshot | TaskWorkspaceSnapshot) => TaskItemDescription;
}

export function buildTaskGroups(input: BuildGroupsInput): TaskGroupModel[] {
  const { workspaceMode, entries, agents, prefs, describe } = input;
  const activity = workspaceMode ? workspaceActivity(agents) : null;
  const byProject = prefs.groupMode === "project";
  const byStatus = prefs.groupMode === "status";
  const groups = new Map<string, { heading: string; info: TaskItemDescription; items: TaskGroupEntry[] }>();

  for (const item of entries) {
    const target = isTreeNode(item) ? item.agent : item;
    const info = describe(target);
    const status = isTreeNode(item)
      ? sidebarStatus(info.w, item)
      : sidebarStatus(item, null, activity);
    const key = byStatus
      ? status.group
      : byProject
        ? (info.key ?? info.repo)
        : info.host;
    let group = groups.get(key);
    if (!group) {
      const heading = byStatus
        ? statusLabels[key as TaskGroupBucket]
        : byProject
          ? joinParts(info.repo, prefs.host && info.machine)
          : info.machine;
      group = { heading, info, items: [] };
      groups.set(key, group);
    }
    group.items.push({ item, level: 0, status });
  }

  const orderedIds: string[] = byStatus
    ? statusOrder.filter(id => groups.has(id))
    : [...groups.keys()];

  return orderedIds.map(id => {
    const group = groups.get(id)!;
    return { id, heading: group.heading, info: group.info, items: group.items };
  });
}

export interface BuildRowModelInput {
  readonly item: TaskTreeNode | TaskWorkspaceSnapshot;
  readonly level: number;
  readonly groupInfo: TaskItemDescription;
  readonly rootStatus?: TaskSidebarStatus;
  readonly workspaceMode: boolean;
  readonly activeAgentKey?: string;
  readonly activeWorkspaceKey?: string;
  readonly openKeys: ReadonlySet<string>;
  readonly prefs: TaskPreferences;
  readonly describe: (item: TaskAgentSnapshot | TaskWorkspaceSnapshot) => TaskItemDescription;
}

function buildAgentExtras(node: TaskTreeNode): string {
  const a = node.agent;
  const bg = backgroundCount(a);
  return joinParts(
    node.permissions > 0 && node.hasFailure && "失败",
    node.activeChildren > 0 && node.activeChildren + " 个进行中",
    node.total > 1 && "共 " + (node.total - 1) + " 个子任务",
    bg > 0 && "后台 " + bg,
    a.requiresAttention && a.attentionReason === "finished" && "未读",
  );
}

function resolveRowStatus(
  item: TaskTreeNode | TaskWorkspaceSnapshot,
  workspaceMode: boolean,
  byStatus: boolean,
  rootStatus?: TaskSidebarStatus,
): { readonly bucket: TaskBucket; readonly primary: string; readonly extras: string } {
  const pinned = byStatus && rootStatus?.group === "pinned";
  const bucket: TaskBucket = workspaceMode
    ? (rootStatus?.bucket ?? "attention")
    : isTreeNode(item)
      ? item.bucket
      : "attention";
  const workspaceOnly = Boolean(pinned && rootStatus && bucket !== rootStatus.bucket);
  const showBucket = bucket !== "done" || workspaceMode || (pinned && !workspaceOnly);
  const primary = joinParts(
    showBucket && statusLabels[bucket],
    workspaceOnly && rootStatus && "工作区" + statusLabels[rootStatus.bucket],
  );
  const extras = !workspaceMode && isTreeNode(item) ? buildAgentExtras(item) : "";
  return { bucket, primary, extras };
}

function buildRowMeta(params: {
  readonly prefs: TaskPreferences;
  readonly info: TaskItemDescription;
  readonly groupInfo: TaskItemDescription;
  readonly workspace: TaskWorkspaceSnapshot | null;
  readonly branch: string;
  readonly primary: string;
  readonly extras: string;
  readonly bucket: TaskBucket;
  readonly rootStatus?: TaskSidebarStatus;
}) {
  const { prefs, info, groupInfo, workspace: w, branch, primary, extras, bucket, rootStatus } = params;
  const byStatus = prefs.groupMode === "status";
  const context = prefs.contextProject && !prefs.project && (prefs.groupMode !== "project" || info.key !== groupInfo.key);
  const machine = prefs.host && (byStatus || info.host !== groupInfo.host) ? info.machine : null;
  const attributes = joinParts(
    prefs.branch && !branch && w?.branch,
    prefs.labels && w?.labels?.join(" / "),
    prefs.diff && w?.diffStat && "+" + w.diffStat.additions + " −" + w.diffStat.deletions,
  );
  const detail = joinParts((!byStatus || rootStatus?.group !== bucket) && primary, extras, attributes);
  return { context, machine, attributes, detail };
}

function resolveTimeText(
  item: TaskTreeNode | TaskWorkspaceSnapshot,
  w: TaskWorkspaceSnapshot | null,
  enabled: boolean,
): string {
  if (!enabled) return "";
  const source = isTreeNode(item)
    ? (item.agent.lastActivityAt || item.agent.updatedAt || item.agent.createdAt)
    : (w?.lastPromptAt || w?.createdAt);
  return formatStamp(source);
}

export function buildTaskRowModel(input: BuildRowModelInput): TaskRowViewModel {
  const { item, level, groupInfo, rootStatus, workspaceMode, prefs, describe } = input;
  const node = isTreeNode(item) ? item : null;
  const ws = isTreeNode(item) ? null : item;
  const entity: TaskAgentSnapshot | TaskWorkspaceSnapshot = node ? node.agent : ws!;
  const info = describe(entity);
  const w = node ? info.w : ws;
  const itemKey = node ? node.key : ws!.ref.key;
  const selected = (workspaceMode ? input.activeWorkspaceKey : input.activeAgentKey) === entity.ref.key;
  const expanded = input.openKeys.has(itemKey);
  const canExpand = node !== null && node.children.length > 0;

  const fallbackTitle = node ? node.agent.provider : ws!.name;
  const title = entity.title || fallbackTitle || "未命名";
  const branch = prefs.title === "branch" ? (w?.branch ?? "") : "";
  const name = branch && branch !== title ? joinParts(branch, title) : title;

  const { bucket, primary, extras } = resolveRowStatus(item, workspaceMode, prefs.groupMode === "status", rootStatus);
  const meta = buildRowMeta({ prefs, info, groupInfo, workspace: w, branch, primary, extras, bucket, rootStatus });
  const time = resolveTimeText(item, w, prefs.time);
  const proof = node?.run ? (node.receipt ? "✓ 已验证 · " : "任务 · ") + node.run : null;
  const status = joinParts(primary, extras);

  return {
    key: itemKey,
    ref: entity.ref,
    isWorkspace: workspaceMode,
    level,
    selected,
    expanded,
    canExpand,
    containsActive: node?.containsActive ?? false,
    title,
    name,
    useBranchEllipsis: Boolean(branch),
    bucket,
    hasReceipt: Boolean(node?.receipt),
    time,
    contextRepo: meta.context ? info.repo : null,
    machine: meta.machine,
    showProject: prefs.project,
    repo: info.repo,
    detail: meta.detail,
    proof,
    expandLabel: (expanded ? "折叠 " : "展开 ") + title,
    openLabel:
      (workspaceMode ? "打开工作区 " : "打开 ")
      + joinParts(name, (meta.context || prefs.project) && info.repo, meta.machine, status, meta.attributes, time, proof),
  };
}
