import { Pressable, Text, View } from "react-native";
import type { AgentRef, PluginHostProps, WorkspaceRef } from "@getpaseo/plugin/client";
import type { TaskRowViewModel } from "./types.ts";

type Colors = PluginHostProps["theme"]["colors"];

function resolveTone(row: TaskRowViewModel, c: Colors): string {
  if (row.bucket === "needs_input") return c.statusWarning;
  if (row.bucket === "failed") return c.statusDanger;
  if (row.bucket === "running") return c.accent;
  return row.hasReceipt ? c.statusSuccess : c.foregroundMuted;
}

export interface TaskRowProps {
  readonly row: TaskRowViewModel;
  readonly colors: Colors;
  readonly onToggleExpand: (key: string) => void;
  readonly onOpenWorkspace: (ref: WorkspaceRef) => void;
  readonly onOpenAgent: (ref: AgentRef) => void;
}

export function TaskRow({ row, colors: c, onToggleExpand, onOpenWorkspace, onOpenAgent }: TaskRowProps) {
  const small = { fontSize: 11, lineHeight: 16, color: c.foregroundMuted };
  const tone = resolveTone(row, c);
  const hasContextOrProject = Boolean(row.contextRepo || row.showProject);
  const hasMetaPrefix = Boolean(row.machine || row.contextRepo || row.showProject);

  return (
    <View
      style={{
        marginLeft: Math.min(row.level, 5) * 14,
        flexDirection: "row",
        alignItems: "center",
        borderLeftWidth: 2,
        borderLeftColor:
          row.selected || (!row.expanded && row.containsActive)
            ? c.accent
            : row.level > 0
              ? c.border
              : "transparent",
        backgroundColor: row.selected ? c.surface2 : undefined,
        borderRadius: 6,
        marginVertical: 1,
      }}
    >
      {row.canExpand ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: row.expanded }}
          accessibilityLabel={row.expandLabel}
          onPress={() => onToggleExpand(row.key)}
          style={{
            width: 22,
            alignSelf: "stretch",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Text style={{ color: c.foregroundMuted, fontSize: 16 }}>
            {row.expanded ? "⌄" : "›"}
          </Text>
        </Pressable>
      ) : (
        <View style={{ width: 22 }} />
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ selected: row.selected }}
        accessibilityLabel={row.openLabel}
        onPress={() =>
          row.isWorkspace
            ? onOpenWorkspace(row.ref as WorkspaceRef)
            : onOpenAgent(row.ref as AgentRef)
        }
        style={({ pressed }) => ({
          flex: 1,
          minWidth: 0,
          paddingVertical: 5,
          paddingRight: 6,
          backgroundColor: pressed ? c.surface2 : undefined,
        })}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
          <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: tone }} />
          <Text
            numberOfLines={1}
            ellipsizeMode={row.useBranchEllipsis ? "middle" : "tail"}
            style={{
              flex: 1,
              minWidth: 0,
              fontSize: 13,
              lineHeight: 18,
              fontWeight: row.selected ? "600" : "500",
              color: c.foreground,
            }}
          >
            {row.name}
          </Text>
          {row.time ? (
            <Text numberOfLines={1} style={{ fontSize: 10, color: c.foregroundMuted }}>
              {row.time}
            </Text>
          ) : null}
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4, minWidth: 0 }}>
          {row.contextRepo ? (
            <Text
              numberOfLines={1}
              style={{
                ...small,
                maxWidth: row.machine ? "39%" : "60%",
                color: c.foreground,
                fontWeight: "500",
              }}
            >
              {row.contextRepo}
            </Text>
          ) : null}
          {row.machine ? (
            <Text
              numberOfLines={1}
              style={{ ...small, maxWidth: hasContextOrProject ? "43%" : "68%" }}
            >
              {row.contextRepo ? " / " : ""}
              {row.machine}
            </Text>
          ) : null}
          {row.showProject ? (
            <Text numberOfLines={1} style={{ ...small, maxWidth: row.machine ? "40%" : "65%" }}>
              {row.machine ? "· " : ""}
              {row.repo}
            </Text>
          ) : null}
          {row.detail ? (
            <Text numberOfLines={1} style={{ ...small, flex: 1, minWidth: 0 }}>
              {hasMetaPrefix ? "· " : ""}
              {row.detail}
            </Text>
          ) : null}
        </View>
        {row.proof ? (
          <Text
            numberOfLines={1}
            ellipsizeMode="middle"
            style={{
              fontSize: 11,
              color: row.hasReceipt ? c.statusSuccess : c.foregroundMuted,
            }}
          >
            {row.proof}
          </Text>
        ) : null}
      </Pressable>
    </View>
  );
}
