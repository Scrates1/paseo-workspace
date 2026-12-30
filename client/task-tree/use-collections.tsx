import { useLayoutEffect, useReducer, useRef, type ReactElement } from "react";
import {
  useAgent,
  useAgents,
  useProject,
  useProjects,
  useWorkspace,
  useWorkspaces,
  type AgentRef,
  type ProjectRef,
  type WorkspaceRef,
} from "@getpaseo/plugin/client";
import type {
  TaskAgentSnapshot,
  TaskProjectSnapshot,
  TaskWorkspaceSnapshot,
} from "./types.ts";

interface WatchProps<TRef extends { readonly key: string }, TSnapshot> {
  readonly item: TRef;
  readonly store: Map<string, TSnapshot>;
  readonly refresh: () => void;
}

function createWatcher<TRef extends { readonly key: string }, TSnapshot>(
  useSnapshot: (ref: TRef) => TSnapshot | null,
) {
  return function Watch({ item, store, refresh }: WatchProps<TRef, TSnapshot>) {
    const snapshot = useSnapshot(item);
    useLayoutEffect(() => {
      if (snapshot) store.set(item.key, snapshot);
      else store.delete(item.key);
      refresh();
      return () => {
        store.delete(item.key);
      };
    }, [item.key, snapshot, store, refresh]);
    return null;
  };
}

const AgentWatcher = createWatcher<AgentRef, TaskAgentSnapshot>(useAgent);
const WorkspaceWatcher = createWatcher<WorkspaceRef, TaskWorkspaceSnapshot>(useWorkspace);
const ProjectWatcher = createWatcher<ProjectRef, TaskProjectSnapshot>(useProject);

function useCollection<TRef extends { readonly key: string }, TSnapshot>(
  refs: readonly TRef[],
  Watch: (props: WatchProps<TRef, TSnapshot>) => null,
): { readonly subscriptions: readonly ReactElement[]; readonly data: Map<string, TSnapshot> } {
  const store = useRef(new Map<string, TSnapshot>()).current;
  const [, refresh] = useReducer((v: number) => v + 1, 0);
  const data = new Map<string, TSnapshot>();
  const subscriptions = refs.map(item => {
    const existing = store.get(item.key);
    if (existing !== undefined) data.set(item.key, existing);
    return <Watch key={item.key} item={item} store={store} refresh={refresh} />;
  });
  return { subscriptions, data };
}

export function useSidebarCollections() {
  const projects = useCollection(useProjects(), ProjectWatcher);
  const spaces = useCollection(useWorkspaces({ orderBy: "name" }), WorkspaceWatcher);
  const sessions = useCollection(useAgents(), AgentWatcher);
  const allAgents = [...sessions.data.values()];
  const agents = allAgents.filter(a => !a.background);
  return { projects, spaces, sessions, agents, allAgents };
}
