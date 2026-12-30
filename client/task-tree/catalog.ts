import type { Translate } from "../i18n.ts";
import type { PluginHostSummary } from "@getpaseo/plugin/client";
import { placement } from "./preferences.ts";
import type {
  TaskAgentSnapshot,
  TaskCatalogOptions,
  TaskItemDescription,
  TaskPreferences,
  TaskProjectSnapshot,
  TaskSelections,
  TaskWorkspaceSnapshot,
} from "./types.ts";

function basename(path?: string | null): string | undefined {
  return path?.split(/[\\/]/).filter(Boolean).pop();
}

function normalizeTag(name: string): string {
  return name.replace(/\s+/g, " ").trim().toLowerCase();
}

export function parsePlacementHost(key: string): string | null {
  try {
    const parsed: unknown = JSON.parse(key);
    return Array.isArray(parsed) && typeof parsed[0] === "string" ? parsed[0] : null;
  } catch (error) {
    void error;
    return null;
  }
}

export function catalog(
  hosts: readonly PluginHostSummary[],
  projects: Iterable<TaskProjectSnapshot>,
  spaces: ReadonlyMap<string, TaskWorkspaceSnapshot>,
  agents: readonly TaskAgentSnapshot[],
  t: Translate,
): TaskCatalogOptions {
  const machines = new Map<string, string>();
  const repos = new Map<string, string>();
  const tags = new Map<string, string>();

  function registerMachine(host?: string, label?: string): void {
    if (host && !machines.has(host)) {
      machines.set(host, label && label !== host ? label : t("host") + " " + (machines.size + 1));
    }
  }

  for (const h of hosts) registerMachine(h.serverId, h.label);
  for (const p of projects) {
    registerMachine(p.hostId);
    repos.set(
      placement(p.hostId, p.ref.id),
      p.displayName || basename(p.rootPath) || t("unnamedProject"),
    );
  }
  for (const w of spaces.values()) {
    const host = w.hostId ?? w.ref.hostId;
    registerMachine(host);
    if (w.projectId) {
      const key = placement(host, w.projectId);
      if (!repos.has(key)) {
        repos.set(key, w.projectDisplayName || basename(w.projectRootPath) || w.name || t("unnamedProject"));
      }
    }
    for (const name of w.labels ?? []) tags.set(normalizeTag(name), name);
    if (!w.labels?.length) tags.set("", t("noLabels"));
  }
  for (const a of agents) registerMachine(a.hostId ?? a.ref.hostId);
  return { machines, repos, tags };
}

function resolveItemWorkspace(
  item: TaskAgentSnapshot | TaskWorkspaceSnapshot,
  spaces: ReadonlyMap<string, TaskWorkspaceSnapshot>,
): TaskWorkspaceSnapshot | null {
  if ("workspace" in item) {
    return item.workspace?.key ? (spaces.get(item.workspace.key) ?? null) : null;
  }
  if (
    item.ref.kind === "workspace"
    || ("projectId" in item && Boolean(item.projectId))
    || ("indicator" in item && item.indicator !== undefined)
    || ("name" in item && !("provider" in item))
  ) {
    return item as TaskWorkspaceSnapshot;
  }
  return null;
}

export function projection(
  options: TaskCatalogOptions,
  spaces: ReadonlyMap<string, TaskWorkspaceSnapshot>,
  prefs: TaskPreferences,
  shared: ReadonlyMap<string, string> | null,
  t: Translate,
): {
  readonly selections: TaskSelections;
  describe(item: TaskAgentSnapshot | TaskWorkspaceSnapshot): TaskItemDescription;
} {
  const { machines, repos, tags } = options;
  const hostKeys = new Set(prefs.hostFilters);
  const projectKeys = new Set(prefs.projectFilters);
  const labelKeys = new Set(prefs.labelFilters);

  const hostFilters = new Set([...machines.keys()].filter(key => hostKeys.has(key)));
  const projectFilters = new Set(
    [...repos.keys()].filter(key => {
      const sharedKey = shared?.get(key);
      return projectKeys.has(key) || (sharedKey !== undefined && projectKeys.has(sharedKey));
    }),
  );
  const labelFilters = new Set([...tags.keys()].filter(key => labelKeys.has(key)));

  const selections: TaskSelections = { hostFilters, projectFilters, labelFilters };
  // Keep all options checked in the menu, even if the host filter currently
  // excludes them. Only matching placements restrict this projection.
  const restrictProjects = [...projectFilters].some(key => {
    if (hostFilters.size === 0) return true;
    const hostId = parsePlacementHost(key);
    return hostId !== null && hostFilters.has(hostId);
  });

  function describe(item: TaskAgentSnapshot | TaskWorkspaceSnapshot): TaskItemDescription {
    const w = resolveItemWorkspace(item, spaces);
    const host = item.hostId ?? item.ref.hostId;
    const key = w?.projectId ? placement(host, w.projectId) : null;
    const labels = w?.labels?.length ? w.labels : [""];
    const cwd = "cwd" in item ? item.cwd : undefined;
    return {
      w,
      host,
      key,
      machine: machines.get(host) || t("unknownHost"),
      repo: (key ? repos.get(key) : undefined) || basename(cwd) || t("unknownProject"),
      visible:
        shared !== null
        && (hostFilters.size === 0 || hostFilters.has(host))
        && (prefs.showBackground || !w?.background)
        && (!restrictProjects || (key !== null && projectFilters.has(key)))
        && (labelFilters.size === 0 || labels.some(x => labelFilters.has(normalizeTag(x)))),
    };
  }

  return { selections, describe };
}
