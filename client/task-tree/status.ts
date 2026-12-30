import type {
  TaskAgentSnapshot,
  TaskBucket,
  TaskGroupBucket,
  TaskSidebarStatus,
  TaskTreeNode,
  TaskWorkspaceSnapshot,
} from "./types.ts";

// Native sidebar order. Collapsing several signals uses a different priority.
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

function needsInput(a: TaskAgentSnapshot): boolean {
  return (a.pendingPermissionCount ?? 0) > 0 || a.attentionReason === "permission";
}

export function agentBucket(a: TaskAgentSnapshot, hasAttachedParent = false): TaskBucket {
  if (needsInput(a)) {
    return "needs_input";
  }
  if (a.requiresAttention === true && a.attentionReason === "error") {
    return "failed";
  }
  if (isBusy(a)) {
    return "running";
  }
  if (a.requiresAttention && !(hasAttachedParent && a.attentionReason === "finished"
    && (a.status === "idle" || a.status === "closed"))) {
    return "attention";
  }
  // An error notification clears when read, even before the next turn.
  return a.status === "idle" || a.status === "closed" || a.status === "error"
    ? "done"
    : "attention";
}

export function agentRisk(a: TaskAgentSnapshot, attached = false): TaskBucket {
  if (isBusy(a)) return "running";
  if (a.status === "error" || a.attentionReason === "error" || needsInput(a)) return "attention";
  if (a.background) return "done";
  return agentBucket(a, attached) === "done" ? "done" : "attention";
}

// A cross-workspace child can be the daemon's local root. Ignore its
// completion echo only when no resident still needs review.
export function workspaceBucket(
  w: TaskWorkspaceSnapshot, residents: readonly TaskAgentSnapshot[], attached: ReadonlySet<string>,
): TaskBucket {
  if (w.archivingAt) return "running";
  const bucket = sidebarStatus(w).bucket;
  if (bucket !== "attention" || (w.indicator !== "attention" && w.status !== "attention")) return bucket;
  const local = new Set(residents.filter(a => !a.background).map(a => a.ref.key));
  let finished = false;
  for (const a of residents) {
    if (a.background) continue;
    const child = attached.has(a.ref.key);
    const state = agentBucket(a, child);
    if (state === "attention") return bucket;
    const localRoot = child && a.parentAgent && !local.has(a.parentAgent.key);
    if (localRoot && a.requiresAttention && a.attentionReason === "finished" && state === "done") finished = true;
  }
  return finished ? "done" : bucket;
}

export function sidebarStatus(
  w: TaskWorkspaceSnapshot | null | undefined,
  tree?: TaskTreeNode | null,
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
    : (native ?? "attention");
  return { bucket, group: w?.pinnedAt ? "pinned" : bucket };
}
