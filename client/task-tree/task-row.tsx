import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { PluginSidebarViewProps } from "@getpaseo/plugin/client";
import { FixedIcon, type Colors } from "../controls.tsx";
import { useText } from "../i18n.ts";
import { formatLines } from "./row-model.ts";
import { ArchiveNotice, type SidebarActions } from "./sidebar-actions.tsx";
import type { TaskRowViewModel } from "./types.ts";

function resolveTone(row: TaskRowViewModel, c: Colors): string {
  if (row.bucket === "needs_input" || row.bucket === "attention") return c.statusWarning;
  if (row.bucket === "failed") return c.statusDanger;
  if (row.bucket === "running") return c.accent;
  return row.hasReceipt ? c.statusSuccess : c.foregroundMuted;
}

interface RowProps {
  row: TaskRowViewModel;
  c: Colors;
  compact: boolean;
  actions: SidebarActions;
}

function Summary({ row, c, compact, actions }: RowProps) {
  const { t } = useText();
  const small = { fontSize: 11, lineHeight: 16, color: c.foregroundMuted, flexShrink: 0 } as const;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4, minWidth: 0, overflow: "hidden" }}>
      <Text numberOfLines={1} style={{ ...small, color: row.bucket === "running" ? c.foreground : resolveTone(row, c) }}>
        {actions.archiving === row.key ? t("archiving") : row.detail}
      </Text>
      {row.worktrees > 0 ? (
        <View style={{ flexDirection: "row", alignItems: "center", flexShrink: 0, gap: 2 }}>
          <FixedIcon name="GitBranch" size={11} color={c.foregroundMuted} />
          <Text numberOfLines={1} style={small}>{row.worktrees}</Text>
        </View>
      ) : null}
      {row.additions + row.deletions > 0 ? (
        <>
          <Text numberOfLines={1} style={{ ...small, color: c.statusSuccess }}>+{formatLines(row.additions)}</Text>
          <Text numberOfLines={1} style={{ ...small, color: c.statusDanger }}>−{formatLines(row.deletions)}</Text>
        </>
      ) : null}
      <Text numberOfLines={1} ellipsizeMode="tail" style={{ ...small, flexShrink: 1, flex: 1, minWidth: 0 }}>{row.meta}</Text>
      {compact && row.time ? <Text numberOfLines={1} style={{ ...small, fontSize: 10 }}>{row.time}</Text> : null}
    </View>
  );
}

function RowActions({ row, c, compact, actions, hovered }: RowProps & { hovered: boolean }) {
  const { t } = useText();
  const size = compact ? 34 : 24;
  const root = row.level === 0;
  if (compact && !root && row.agent) return null;
  const workspace = row.topic ? row.topic.rootWorkspace : row.workspace;
  const pin = root && workspace && (compact || hovered || row.selected || row.isPinned);
  const button = { width: size, height: size, alignItems: "center", justifyContent: "center" } as const;
  const label = root ? t(row.topic ? "archiveTopic" : "archiveWorkspace") : t("archiveWorktree");
  return (
    <View style={{
      flexDirection: "row", alignItems: "center", justifyContent: "flex-end", flexShrink: 0,
      width: compact ? (pin ? 68 : 34) : root ? 50 : 28,
    }}>
      {pin && workspace ? (
        <Pressable accessibilityRole="button" disabled={actions.busy} style={button}
          accessibilityLabel={t(row.isPinned ? "unpinWorkspace" : "pinWorkspace") + " " + row.name}
          accessibilityState={{ selected: row.isPinned, disabled: actions.busy }}
          onPress={() => actions.pin(workspace)}>
          <FixedIcon name="Pin" size={14} color={row.isPinned ? c.accent : c.foregroundMuted} />
        </Pressable>
      ) : !compact && row.time && (root || row.agent) ? (
        <Text numberOfLines={1} style={{ fontSize: 10, letterSpacing: -0.6, color: c.foregroundMuted, flexShrink: 1 }}>
          {row.time}
        </Text>
      ) : null}
      {root || !row.agent ? (
        <Pressable accessibilityRole="button" disabled={actions.busy} accessibilityLabel={label + " " + row.name}
          accessibilityState={{ disabled: actions.busy, busy: actions.archiving === row.key }}
          style={{ ...button, opacity: compact || hovered || row.selected || row.isPinned ? 1 : 0.65 }}
          onPress={() => actions.archive(row.key, [row])}>
          <FixedIcon name="Archive" size={14} color={c.foregroundMuted} />
        </Pressable>
      ) : null}
    </View>
  );
}

export function TaskRow(props: RowProps & {
  navigation: PluginSidebarViewProps["navigation"]; onToggleExpand(key: string): void;
}) {
  const { row, c, actions, navigation, onToggleExpand } = props;
  const [hovered, setHovered] = useState(false);
  const enter = () => setHovered(true);
  const leave = () => setHovered(false);
  const inactive = actions.archiving === row.key;
  const indent = Math.min(row.level, 5) * 14;
  return (
    <>
      <View onHoverIn={enter} onHoverOut={leave} onPointerEnter={enter} onPointerLeave={leave}
        style={{
          marginLeft: indent, flexDirection: "row", alignItems: "center", borderLeftWidth: 2,
          borderLeftColor: row.selected || (!row.expanded && row.containsActive)
            ? c.accent : row.level > 0 ? c.border : "transparent",
          backgroundColor: row.selected ? c.surface2 : hovered ? c.surface1 : undefined,
          borderRadius: 6, marginVertical: 1, opacity: inactive ? 0.6 : 1,
        }}>
        {row.canExpand ? (
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: row.expanded }}
            accessibilityLabel={row.expandLabel} onPress={() => onToggleExpand(row.key)} disabled={inactive}
            style={{ width: 18, alignSelf: "stretch", alignItems: "center", justifyContent: "center" }}>
            <FixedIcon name={row.expanded ? "ChevronDown" : "ChevronRight"} size={13} color={c.foregroundMuted} />
          </Pressable>
        ) : <View style={{ width: 18 }} />}
        <Pressable accessibilityRole="button" accessibilityState={{ selected: row.selected }}
          accessibilityLabel={row.openLabel} disabled={inactive}
          onPress={() => row.agent ? navigation.openAgent(row.agent.ref) : navigation.openWorkspace(row.workspace!.ref)}
          style={({ pressed }) => ({
            flex: 1, minWidth: 0, paddingVertical: 5, paddingRight: 4, backgroundColor: pressed ? c.surface2 : undefined,
          })}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
            {row.level > 0 ? <FixedIcon name={row.agent ? "Bot" : "GitBranch"} size={12} color={c.foregroundMuted} /> : null}
            <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: resolveTone(row, c) }} />
            <Text numberOfLines={1} ellipsizeMode={row.useBranchEllipsis ? "middle" : "tail"}
              style={{ flex: 1, minWidth: 0, fontSize: 13, lineHeight: 18, fontWeight: row.selected ? "600" : "500", color: c.foreground }}>
              {row.name}
            </Text>
          </View>
          <Summary {...props} />
        </Pressable>
        <RowActions {...props} hovered={hovered} />
      </View>
      <ArchiveNotice c={c} actions={actions} target={row.key} items={[row]} />
    </>
  );
}
