import type { AgentRef, ProjectRef, WorkspaceRef } from "@getpaseo/plugin/client";

export type TaskBucket = "needs_input" | "failed" | "running" | "attention" | "done";
export type TaskGroupBucket = "pinned" | TaskBucket;
export type TaskNodeState =
  | "permission"
  | "error"
  | "running"
  | "waiting"
  | "unknown"
  | "receipt"
  | "summary"
  | "closed"
  | "idle";

export type TaskGroupMode = "status" | "project" | "host";
export type TaskTitleSource = "title" | "branch";
export type TaskFilterField = "hostFilters" | "projectFilters" | "labelFilters";
export type TaskDisplayItemKey = "project" | "host" | "branch" | "labels" | "time" | "diff";

export interface TaskBackgroundWork {
  readonly count?: number;
  readonly runningCount?: number;
}

export interface TaskAgentSnapshot {
  readonly ref: AgentRef;
  readonly hostId?: string;
  readonly workspace?: WorkspaceRef | null;
  readonly parentAgent?: AgentRef | null;
  readonly parentAgentId?: string | null;
  readonly provider?: string;
  readonly status?: string;
  readonly backgroundWork?: TaskBackgroundWork | null;
  readonly background?: boolean;
  readonly createdAt?: string;
  readonly updatedAt?: string;
  readonly lastActivityAt?: string;
  readonly title?: string | null;
  readonly cwd?: string;
  readonly requiresAttention?: boolean;
  readonly attentionReason?: string | null;
  readonly pendingPermissionCount?: number;
  readonly labels?: Readonly<Record<string, string | undefined>>;
}

export interface TaskWorkspaceSnapshot {
  readonly ref: WorkspaceRef;
  readonly hostId?: string;
  readonly pinnedAt?: string | null;
  readonly labels?: readonly string[];
  readonly background?: boolean;
  readonly branch?: string | null;
  readonly createdAt?: string | null;
  readonly lastPromptAt?: string | null;
  readonly indicator?: string;
  readonly status?: string;
  readonly projectId?: string;
  readonly projectDisplayName?: string;
  readonly projectRootPath?: string;
  readonly name?: string;
  readonly title?: string | null;
  readonly diffStat?: {
    readonly additions: number;
    readonly deletions: number;
  } | null;
}

export interface TaskProjectSnapshot {
  readonly ref: ProjectRef;
  readonly hostId: string;
  readonly displayName?: string;
  readonly rootPath?: string;
}

export interface TaskTreeNode {
  readonly key: string;
  readonly agent: TaskAgentSnapshot;
  children: TaskTreeNode[];
  detached: boolean;
  containsActive: boolean;
  bucket: TaskBucket;
  latest: number;
  total: number;
  busy: number;
  activeChildren: number;
  permissions: number;
  hasFailure: boolean;
  errors: number;
  unknown: number;
  run: string | null;
  receipt: string | null;
  state: TaskNodeState;
}

export interface TaskSidebarStatus {
  readonly bucket: TaskBucket;
  readonly group: TaskGroupBucket;
}

export interface TaskPreferenceFields {
  readonly groupMode: TaskGroupMode;
  readonly title: TaskTitleSource;
  readonly host: boolean;
  readonly project: boolean;
  readonly branch: boolean;
  readonly labels: boolean;
  readonly time: boolean;
  readonly diff: boolean;
  readonly showBackground: boolean;
  readonly hostFilters: readonly string[];
  readonly projectFilters: readonly string[];
  readonly labelFilters: readonly string[];
}

export type TaskPreferenceOverrides = Partial<TaskPreferenceFields>;

export interface TaskPreferences extends TaskPreferenceFields {
  readonly contextProject: boolean;
}

export type TaskPreferenceKey = keyof TaskPreferenceFields;

export interface TaskPreferenceState {
  readonly prefs: TaskPreferences;
  readonly over: TaskPreferenceOverrides;
  readonly nativeProjects: readonly string[];
  readonly note: string;
  change<K extends TaskPreferenceKey>(key: K, value: TaskPreferenceFields[K]): void;
  change(): void;
}

export interface TaskCatalogOptions {
  readonly machines: ReadonlyMap<string, string>;
  readonly repos: ReadonlyMap<string, string>;
  readonly tags: ReadonlyMap<string, string>;
}

export interface TaskSelections {
  readonly hostFilters: ReadonlySet<string>;
  readonly projectFilters: ReadonlySet<string>;
  readonly labelFilters: ReadonlySet<string>;
}

export interface TaskItemDescription {
  readonly w: TaskWorkspaceSnapshot | null;
  readonly host: string;
  readonly key: string | null;
  readonly machine: string;
  readonly repo: string;
  readonly visible: boolean;
}

export interface TaskGroupEntry {
  readonly item: TaskTreeNode | TaskWorkspaceSnapshot;
  readonly level: number;
  readonly status?: TaskSidebarStatus;
}

export interface TaskGroupModel {
  readonly id: string;
  readonly heading: string;
  readonly info: TaskItemDescription;
  readonly items: readonly TaskGroupEntry[];
}

export interface TaskRowViewModel {
  readonly key: string;
  readonly ref: AgentRef | WorkspaceRef;
  readonly isWorkspace: boolean;
  readonly level: number;
  readonly selected: boolean;
  readonly expanded: boolean;
  readonly canExpand: boolean;
  readonly containsActive: boolean;
  readonly title: string;
  readonly name: string;
  readonly useBranchEllipsis: boolean;
  readonly bucket: TaskBucket;
  readonly hasReceipt: boolean;
  readonly time: string;
  readonly contextRepo: string | null;
  readonly machine: string | null;
  readonly showProject: boolean;
  readonly repo: string;
  readonly detail: string;
  readonly proof: string | null;
  readonly expandLabel: string;
  readonly openLabel: string;
}
