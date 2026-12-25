import type { ReactElement } from "react";
import { Pressable, Text } from "react-native";
import type { AgentRef, PluginHostProps, WorkspaceRef } from "@getpaseo/plugin/client";
import { buildTaskRowModel, isTreeNode } from "./row-model.ts";
import { TaskRow } from "./task-row.tsx";
import type {
  TaskAgentSnapshot,
  TaskGroupEntry,
  TaskGroupModel,
  TaskItemDescription,
  TaskPreferences,
  TaskWorkspaceSnapshot,
} from "./types.ts";

type Colors = PluginHostProps["theme"]["colors"];

export interface TaskGroupListProps {
  readonly groups: readonly TaskGroupModel[];
  readonly workspaceMode: boolean;
  readonly prefs: TaskPreferences;
  readonly foldedKeys: ReadonlySet<string>;
  readonly openKeys: ReadonlySet<string>;
  readonly activeAgentKey?: string;
  readonly activeWorkspaceKey?: string;
  readonly colors: Colors;
  readonly describe: (item: TaskAgentSnapshot | TaskWorkspaceSnapshot) => TaskItemDescription;
  readonly onToggleFold: (groupKey: string) => void;
  readonly onToggleExpand: (rowKey: string) => void;
  readonly onOpenWorkspace: (ref: WorkspaceRef) => void;
  readonly onOpenAgent: (ref: AgentRef) => void;
}

function flattenGroupRows(
  items: readonly TaskGroupEntry[],
  workspaceMode: boolean,
  openKeys: ReadonlySet<string>,
): TaskGroupEntry[] {
  const out: TaskGroupEntry[] = [];
  const stack = items.slice().reverse();
  while (stack.length > 0) {
    const current = stack.pop()!;
    out.push(current);
    if (!workspaceMode && isTreeNode(current.item) && openKeys.has(current.item.key)) {
      const children = current.item.children;
      for (let i = children.length - 1; i >= 0; i -= 1) {
        stack.push({ item: children[i]!, level: current.level + 1 });
      }
    }
  }
  return out;
}

export function TaskGroupList(props: TaskGroupListProps): ReactElement | null {
  const { groups, workspaceMode, prefs, foldedKeys, openKeys, colors: c } = props;
  if (groups.length === 0) return null;

  const elements: ReactElement[] = [];
  for (const group of groups) {
    const groupKey = JSON.stringify([workspaceMode, prefs.groupMode, group.id]);
    const closed = foldedKeys.has(groupKey);
    elements.push(
      <Pressable
        key={groupKey}
        accessibilityRole="button"
        accessibilityState={{ expanded: !closed }}
        accessibilityLabel={(closed ? "展开分组 " : "折叠分组 ") + group.heading}
        onPress={() => props.onToggleFold(groupKey)}
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          paddingHorizontal: 8,
          paddingVertical: 7,
        }}
      >
        <Text style={{ color: c.foregroundMuted }}>{closed ? "›" : "⌄"}</Text>
        <Text
          numberOfLines={1}
          style={{ flexShrink: 1, fontSize: 12, fontWeight: "600", color: c.foregroundMuted }}
        >
          {group.heading}
        </Text>
        <Text style={{ fontSize: 11, color: c.foregroundMuted }}>{group.items.length}</Text>
      </Pressable>,
    );
    if (closed) continue;

    for (const entry of flattenGroupRows(group.items, workspaceMode, openKeys)) {
      const model = buildTaskRowModel({
        item: entry.item,
        level: entry.level,
        groupInfo: group.info,
        rootStatus: entry.status,
        workspaceMode,
        activeAgentKey: props.activeAgentKey,
        activeWorkspaceKey: props.activeWorkspaceKey,
        openKeys,
        prefs,
        describe: props.describe,
      });
      elements.push(
        <TaskRow
          key={"row:" + model.ref.key}
          row={model}
          colors={c}
          onToggleExpand={props.onToggleExpand}
          onOpenWorkspace={props.onOpenWorkspace}
          onOpenAgent={props.onOpenAgent}
        />,
      );
    }
  }
  return <>{elements}</>;
}
