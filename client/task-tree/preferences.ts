import { useEffect, useState } from "react";
import { useText, type Translate } from "../i18n.ts";
import { getPaseoClient, type PluginHostSummary } from "@getpaseo/plugin/client";
import {
  readWebStorageJson,
  removeWebStorageItem,
  subscribeWebPreferenceSync,
  writeWebStorageJson,
  type WebPlatform,
} from "../web.ts";
import type {
  TaskGroupMode,
  TaskPreferenceFields,
  TaskPreferenceKey,
  TaskPreferenceOverrides,
  TaskPreferenceState,
  TaskTitleSource,
} from "./types.ts";

export const TASK_TREE_DISPLAY_KEY = "@paseo-task-tree:display-v1";
const NATIVE_SIDEBAR_KEY = "sidebar-view";
const NATIVE_APP_SETTINGS_KEY = "@paseo:app-settings";

const DEFAULTS: TaskPreferenceFields = {
  groupMode: "project",
  title: "title",
  host: true,
  project: true,
  branch: false,
  labels: true,
  time: true,
  diff: true,
  flatWorkspace: false,
  showBackground: false,
  hostFilters: [],
  projectFilters: [],
  labelFilters: [],
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(item => typeof item === "string");
}

function pickGroupMode(value: unknown, native: boolean): TaskGroupMode | undefined {
  if (value === "status" || value === "project") return value;
  if (!native && value === "host") return "host";
  return undefined;
}

function pickTitle(value: unknown): TaskTitleSource | undefined {
  return value === "title" || value === "branch" ? value : undefined;
}

function pickPreferences(value: unknown, native = false): TaskPreferenceOverrides {
  if (!isRecord(value)) return {};
  const result: {
    groupMode?: TaskGroupMode;
    title?: TaskTitleSource;
    host?: boolean;
    project?: boolean;
    branch?: boolean;
    labels?: boolean;
    time?: boolean;
    diff?: boolean;
    flatWorkspace?: boolean;
    showBackground?: boolean;
    hostFilters?: readonly string[];
    projectFilters?: readonly string[];
    labelFilters?: readonly string[];
  } = {};
  const groupMode = pickGroupMode(value.groupMode, native);
  if (groupMode !== undefined) result.groupMode = groupMode;
  const title = pickTitle(value.title);
  if (title !== undefined) result.title = title;
  if (typeof value.host === "boolean") result.host = value.host;
  if (typeof value.project === "boolean") result.project = value.project;
  if (typeof value.branch === "boolean") result.branch = value.branch;
  if (typeof value.labels === "boolean") result.labels = value.labels;
  if (typeof value.time === "boolean") result.time = value.time;
  if (!native && typeof value.flatWorkspace === "boolean") result.flatWorkspace = value.flatWorkspace;
  if (typeof value.diff === "boolean") result.diff = value.diff;
  if (typeof value.showBackground === "boolean") result.showBackground = value.showBackground;
  if (isStringArray(value.hostFilters)) result.hostFilters = value.hostFilters;
  if (isStringArray(value.projectFilters)) result.projectFilters = value.projectFilters;
  if (isStringArray(value.labelFilters)) result.labelFilters = value.labelFilters;
  return result;
}

function readNativeFields(platform: WebPlatform): TaskPreferenceOverrides {
  const rawEntry = readWebStorageJson(platform, NATIVE_SIDEBAR_KEY);
  const entry = isRecord(rawEntry) ? rawEntry : null;
  const state = entry?.version === 8 && isRecord(entry.state) ? entry.state : null;
  const rawApp = readWebStorageJson(platform, NATIVE_APP_SETTINGS_KEY);
  const app = isRecord(rawApp) ? rawApp : null;
  const row = isRecord(app?.sidebarRowItems) ? app.sidebarRowItems : null;
  const labelFilter = isRecord(state?.labelFilter) ? state.labelFilter : null;
  const end = app?.sidebarWorkspaceTrailing;
  const hasTrailing = end === "timestamp" || end === "diff" || end === "none";

  return pickPreferences(
    {
      groupMode: state?.groupMode,
      hostFilters: state?.hostFilters,
      projectFilters: state?.projectFilters,
      labelFilters: labelFilter?.labels,
      showBackground: state?.showBackground,
      title: app?.workspaceTitleSource,
      host: row?.host,
      project: row?.project,
      branch: row?.branch,
      labels: row?.labels,
      time: hasTrailing ? end === "timestamp" : undefined,
      diff: hasTrailing ? end === "diff" : undefined,
    },
    true,
  );
}

function buildPreferenceNote(native: TaskPreferenceOverrides, over: TaskPreferenceOverrides, memory: boolean, t: Translate): string {
  const nativeKeys = Object.keys(native);
  const source = nativeKeys.length === 0
    ? t("nativeMissing")
    : !("groupMode" in native) || !("title" in native || "host" in native || "time" in native)
      ? t("nativePartial")
      : t("nativeFollow");
  return (
    source
    + (Object.keys(over).length > 0 ? " · " + t("customized") : "")
    + (memory ? " · " + t("thisSession") : "")
  );
}

export function usePreferences(platform: WebPlatform): TaskPreferenceState {
  const { t } = useText();
  const [native, setNative] = useState<TaskPreferenceOverrides>(() => readNativeFields(platform));
  const [over, setOver] = useState<TaskPreferenceOverrides>(() =>
    pickPreferences(readWebStorageJson(platform, TASK_TREE_DISPLAY_KEY)),
  );
  const [memory, setMemory] = useState(false);

  useEffect(() => {
    const sync = () => {
      const next = readNativeFields(platform);
      setNative(prev => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    };
    sync();
    return subscribeWebPreferenceSync(platform, sync, 1200);
  }, [platform]);

  function change<K extends TaskPreferenceKey>(key?: K, value?: TaskPreferenceFields[K]): void {
    const next: TaskPreferenceOverrides = key !== undefined ? { ...over, [key]: value } : {};
    setOver(next);
    const persisted = key !== undefined
      ? writeWebStorageJson(platform, TASK_TREE_DISPLAY_KEY, next)
      : removeWebStorageItem(platform, TASK_TREE_DISPLAY_KEY);
    setMemory(!persisted);
  }

  return {
    prefs: {
      contextProject: over.project !== false,
      ...DEFAULTS,
      ...native,
      ...over,
    },
    change,
    over,
    nativeProjects: over.projectFilters ? [] : (native.projectFilters ?? []),
    note: buildPreferenceNote(native, over, memory, t),
  };
}

export function placement(host: string, id: string): string {
  return JSON.stringify([host, id]);
}

function isPlacementTupleKey(key: string): boolean {
  if (!key.startsWith("[")) return false;
  try {
    const tuple: unknown = JSON.parse(key);
    return Array.isArray(tuple) && tuple.length === 2 && tuple.every(v => typeof v === "string");
  } catch (error) {
    void error;
    return false;
  }
}

interface RemoteProjectListEntry {
  readonly projectId: string;
  readonly projectKey?: string | null;
}

async function lookupHostProjectKeys(host: string): Promise<readonly [string, string][]> {
  try {
    const result = await getPaseoClient(host).projects.list();
    const projects = (result.projects ?? []) as readonly RemoteProjectListEntry[];
    const count = new Map<string, number>();
    for (const item of projects) {
      if (item.projectKey) count.set(item.projectKey, (count.get(item.projectKey) ?? 0) + 1);
    }
    const pairs: [string, string][] = [];
    for (const item of projects) {
      if (item.projectKey && count.get(item.projectKey) === 1) {
        pairs.push([placement(host, item.projectId), item.projectKey]);
      }
    }
    return pairs;
  } catch (error) {
    void error;
    return [];
  }
}

export function useSharedKeys(
  hosts: readonly PluginHostSummary[],
  placements: ReadonlyMap<string, string>,
  filters: readonly string[],
): ReadonlyMap<string, string> | null {
  const unresolved = filters.filter(key => !placements.has(key) && !isPlacementTupleKey(key));
  const onlineIds = hosts
    .filter(h => h.status === "online")
    .map(h => h.serverId)
    .sort();
  const request = placements.size > 0 && unresolved.length > 0
    ? JSON.stringify([unresolved, onlineIds, Array.from(placements.keys()).sort()])
    : "";

  const [mapping, setMapping] = useState<{ readonly request: string; readonly keys: ReadonlyMap<string, string> } | null>(null);

  useEffect(() => {
    if (!request) {
      setMapping(null);
      return;
    }
    let current = true;
    const [, targetOnline] = JSON.parse(request) as [string[], string[], string[]];
    void Promise.all(targetOnline.map(lookupHostProjectKeys)).then(parts => {
      if (current) setMapping({ request, keys: new Map(parts.flat()) });
    });
    return () => {
      current = false;
    };
  }, [request]);

  if (!request) return new Map();
  return mapping?.request === request ? mapping.keys : null;
}
