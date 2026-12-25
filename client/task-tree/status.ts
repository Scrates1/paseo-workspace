import type {
  TaskAgentSnapshot,
  TaskBucket,
  TaskGroupBucket,
  TaskSidebarStatus,
  TaskTreeNode,
  TaskWorkspaceSnapshot,
} from "./types.ts";

// Native sidebar order. Collapsing several signals uses a different priority.
export const statusLabels: Readonly<Record<TaskGroupBucket, string>> = {
  pinned: "已置顶",
  needs_input: "需要输入",
  failed: "失败",
  attention: "待查看",
  running: "运行中",
  done: "已完成",
};

export const statusOrder: readonly TaskGroupBucket[] = [
  "pinned",
  "needs_input",
  "failed",
  "attention",
  "running",
  "done",
];

const priority: readonly TaskBucket[] = [
  "needs_input",
  "failed",
  "running",
  "attention",
  "done",
];

function isTaskBucket(value: unknown): value is TaskBucket {
  return typeof value === "string" && (priority as readonly string[]).includes(value);
}

export function aggregate(a: TaskBucket, b: TaskBucket): TaskBucket {
  return priority.indexOf(a) < priority.indexOf(b) ? a : b;
}

export function backgroundCount(a: TaskAgentSnapshot): number {
  return a.backgroundWork?.runningCount ?? a.backgroundWork?.count ?? 0;
}

// Starting a session is already live work for its parent and receipt.
export function isBusy(a: TaskAgentSnapshot): boolean {
  return (
    a.status === "initializing"
    || a.status === "running"
    || backgroundCount(a) > 0
  );
}

export function agentBucket(a: TaskAgentSnapshot): TaskBucket {
  if ((a.pendingPermissionCount ?? 0) > 0 || a.attentionReason === "permission") {
    return "needs_input";
  }
  if (a.requiresAttention === true && a.attentionReason === "error") {
    return "failed";
  }
  if (isBusy(a)) {
    return "running";
  }
  if (a.requiresAttention) {
    return "attention";
  }
  // An error notification clears when read, even before the next turn.
  return a.status === "idle" || a.status === "closed" || a.status === "error"
    ? "done"
    : "attention";
}

// Only used for incomplete workspace snapshots on the workspace page.
export function workspaceActivity(agents: readonly TaskAgentSnapshot[]): Map<string, TaskBucket> {
  const activity = new Map<string, TaskBucket>();
  for (const a of agents) {
    const key = a.workspace?.key;
    if (key && !a.background) {
      activity.set(key, aggregate(activity.get(key) ?? "done", agentBucket(a)));
    }
  }
  return activity;
}

export function sidebarStatus(
  w: TaskWorkspaceSnapshot | null | undefined,
  tree?: TaskTreeNode | null,
  activity?: ReadonlyMap<string, TaskBucket> | null,
): TaskSidebarStatus {
  const native = isTaskBucket(w?.indicator)
    ? w.indicator
    : isTaskBucket(w?.status)
      ? w.status
      : undefined;
  // A workspace can contain unrelated roots. Only its own tree contributes
  // agent signals to a task, and only the root workspace can pin it.
  const bucket: TaskBucket = tree
    ? aggregate(native ?? "done", tree.bucket)
    : (native ?? (w?.ref?.key ? activity?.get(w.ref.key) : undefined) ?? "attention");
  return { bucket, group: w?.pinnedAt ? "pinned" : bucket };
}
