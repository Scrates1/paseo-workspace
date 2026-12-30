import { Pressable, Text, View } from "react-native";
import type { PluginSidebarViewProps } from "@getpaseo/plugin/client";
import { FixedIcon, type Colors } from "../controls.tsx";
import { groupRows, type RowContext } from "./row-model.ts";
import { ArchiveNotice, type SidebarActions } from "./sidebar-actions.tsx";
import { TaskRow } from "./task-row.tsx";
import type { TaskGroupModel } from "./types.ts";

interface TaskGroupListProps {
  groups: readonly TaskGroupModel[];
  ctx: RowContext;
  foldedKeys: ReadonlySet<string>;
  c: Colors;
  compact: boolean;
  navigation: PluginSidebarViewProps["navigation"];
  actions: SidebarActions;
  onToggleFold(key: string): void;
  onToggleExpand(key: string): void;
}

function Group({ group, props }: { group: TaskGroupModel; props: TaskGroupListProps }) {
  const { ctx, c, actions, navigation, compact, onToggleExpand } = props;
  const { t } = ctx;
  const closed = props.foldedKeys.has(group.id);
  const label = t(closed ? "expandGroup" : "collapseGroup") + " " + group.heading;
  return (
    <>
      <View style={{
        flexDirection: "row", alignItems: "center", paddingRight: 5, gap: 5, marginTop: group.finished ? 6 : 0,
        borderTopWidth: group.finished ? 1 : 0, borderTopColor: c.border,
      }}>
        <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ expanded: !closed }}
          onPress={() => props.onToggleFold(group.id)}
          style={{ flexDirection: "row", flex: 1, minWidth: 0, alignItems: "center", gap: 5, paddingLeft: 4, minHeight: compact ? 40 : 32 }}>
          <FixedIcon name={closed ? "ChevronRight" : "ChevronDown"} size={13} color={c.foregroundMuted} />
          <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 12, fontWeight: "600", color: c.foregroundMuted }}>
            {group.heading}
          </Text>
          <Text style={{ fontSize: 11, color: c.foregroundMuted }}>{group.items.length}</Text>
        </Pressable>
        {group.finished ? (
          <Pressable accessibilityRole="button" accessibilityLabel={t("archiveFinished")} disabled={actions.busy}
            onPress={() => actions.archive(group.id, group.items)}
            style={{
              flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 8, paddingVertical: compact ? 8 : 4,
              backgroundColor: c.surface2, borderRadius: 14,
            }}>
            <FixedIcon name="Archive" size={12} color={c.foreground} />
            <Text style={{ fontSize: 11, color: c.foreground }}>
              {actions.archiving === group.id ? t("archiving") : t("archiveFinished")}
            </Text>
          </Pressable>
        ) : null}
      </View>
      <ArchiveNotice actions={actions} target={group.id} items={group.items} c={c} batch />
      {!closed && groupRows(group, ctx).map(row => (
        <TaskRow key={row.key} row={row} c={c} compact={compact} actions={actions}
          navigation={navigation} onToggleExpand={onToggleExpand} />
      ))}
    </>
  );
}

export function TaskGroupList(props: TaskGroupListProps) {
  return <>{props.groups.map(group => <Group key={group.id} group={group} props={props} />)}</>;
}
