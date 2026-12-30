import { Pressable, Text, View } from "react-native";
import { Button, FixedIcon, row, type Colors } from "./controls.tsx";
import { useText } from "./i18n.ts";
import { formatLines, formatStamp, joinParts, statusLabel } from "./task-tree/row-model.ts";
import type { SidebarActions } from "./task-tree/sidebar-actions.tsx";
import { topicChildren, topicEntry, topicStatus, type TopicTarget } from "./task-tree/workbench.tsx";

export type BoardItem = ReturnType<typeof topicEntry> & {
  name: string;
  host: string;
  project: string;
  children: ReturnType<typeof topicChildren>;
};

interface SectionProps {
  c: Colors;
  actions: SidebarActions;
  open(target: TopicTarget): void;
  selectable: ReadonlySet<string>;
  selected: ReadonlySet<string>;
  select(keys: Set<string>): void;
}

function Changes({ item, c }: { item: BoardItem; c: Colors }) {
  const { additions, deletions } = item.topic;
  if (!item.topic.hasDirtyDiff) return null;
  return (
    <View style={{ ...line, gap: 4, paddingHorizontal: 6, paddingVertical: 3, backgroundColor: c.surface2, borderRadius: 6 }}>
      <FixedIcon name="TriangleAlert" size={13} color={c.foreground} />
      <Text style={{ color: c.foreground, fontSize: 12, fontWeight: "600" }}>
        +{formatLines(additions)} −{formatLines(deletions)}
      </Text>
    </View>
  );
}

const line = { flexDirection: "row", alignItems: "center", gap: 8 } as const;
const fill = { flex: 1, minWidth: 0 } as const;

function Card({ item, section }: { item: BoardItem; section: SectionProps }) {
  const { c, actions, open, selected, select } = section;
  const { topic, key, name } = item;
  const { t } = useText();
  const idle = topic.bucket === "done";
  const checked = selected.has(key);
  const archiving = actions.archiving === key;
  function toggle() {
    const next = new Set(selected);
    if (checked) next.delete(key);
    else next.add(key);
    select(next);
  }
  return (
    <View style={{
      gap: 8, padding: 10, borderRadius: 10, backgroundColor: c.surface1,
      borderWidth: 1, borderColor: checked && idle ? c.accent : c.border,
    }}>
      <View style={{ ...row, gap: 8 }}>
        {section.selectable.has(key) ? (
          <Pressable disabled={actions.busy} accessibilityRole="checkbox" accessibilityState={{ checked }} accessibilityLabel={t("mark") + " " + name}
            style={{ padding: 5 }} onPress={toggle}>
            <FixedIcon name={checked ? "SquareCheck" : "Square"} size={17} color={c.foreground} />
          </Pressable>
        ) : null}
        <Pressable accessibilityRole="button" accessibilityLabel={t("open") + " " + name}
          style={{ ...line, flexGrow: 1, flexShrink: 1, flexBasis: 240, minWidth: 0 }} onPress={() => open(item)}>
          <FixedIcon name={item.isPinned ? "Pin" : item.agentId ? "Bot" : item.workspace?.kind === "worktree" ? "GitBranch" : "Folder"} size={16} color={c.foreground} />
          <View style={{ ...fill, gap: 4 }}>
            <Text numberOfLines={1} style={{ color: c.foreground, fontSize: 14, fontWeight: "600" }}>{name}</Text>
            <Text numberOfLines={1} style={{ color: c.foreground, fontSize: 12 }}>{joinParts(item.host, item.project)}</Text>
          </View>
        </Pressable>
        <View style={row}>
          <Text style={{ color: c.foreground, fontSize: 12 }}>
            {joinParts(topicStatus(topic, t), topic.totalSubtasks > 0 && t("subtasks") + " " + topic.totalSubtasks)}
          </Text>
          <Changes item={item} c={c} />
          <Text style={{ color: c.foreground, fontSize: 11 }}>{formatStamp(topic.latestActivityMs)}</Text>
        </View>
        <View style={line}>
          <Button colors={c} label={t("open")} onPress={() => open(item)} />
          <Pressable accessibilityRole="button" accessibilityLabel={t("archive") + " " + name} disabled={actions.busy}
            style={{ ...line, padding: 8, borderRadius: 7, backgroundColor: c.surface2 }}
            onPress={() => actions.archive(key, [item])}>
            <FixedIcon name="Archive" size={14} color={c.foreground} />
            <Text style={{ color: c.foreground, fontSize: 13 }}>{archiving ? actions.progress : t("archive")}</Text>
          </Pressable>
        </View>
      </View>
      {!idle && item.children.length ? (
        <View style={row}>
          {item.children.map(child => (
            <Pressable key={child.key} accessibilityRole="button" accessibilityLabel={t("open") + " " + child.name}
              onPress={() => open(child)} style={{
                ...line, paddingHorizontal: 10, paddingVertical: 6, backgroundColor: c.surface2,
                maxWidth: "100%", borderRadius: 16,
              }}>
              <FixedIcon name={child.agentId ? "Bot" : "GitBranch"} size={13} color={c.foreground} />
              <Text numberOfLines={1} style={{ flexShrink: 1, color: c.foreground, fontSize: 12 }}>
                {joinParts(child.name, statusLabel(child.bucket, t))}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}

export function BoardSection(props: SectionProps & { title: string; items: BoardItem[]; cleanup?: boolean }) {
  const { c, title, items, cleanup, selected, select, actions } = props;
  const { t } = useText();
  if (!items.length) return null;
  const eligible = items.filter(item => props.selectable.has(item.key));
  const empty = eligible.filter(item => item.topic.isEmptyWorktree);
  const checked = eligible.filter(item => selected.has(item.key));
  const inFlight = actions.archiving === "batch";
  const pick = (items: BoardItem[]) => select(new Set(items.map(item => item.key)));
  return (
    <View style={{ gap: 7 }}>
      <View style={{ ...row, justifyContent: "space-between", gap: 10 }}>
        <Text style={{ color: c.foreground, fontSize: 16, fontWeight: "600" }}>{title} · {items.length}</Text>
        {cleanup ? (
          <View style={row}>
            <Button colors={c} label={t("selectAll")} disabled={actions.busy || !eligible.length} onPress={() => pick(eligible)} />
            <Button colors={c} label={t("selectEmpty")} disabled={actions.busy || !empty.length} onPress={() => pick(empty)} />
            {checked.length || inFlight ? (
              <>
                <Button colors={c} label={t("clearPicked")} onPress={() => pick([])} />
                <Button colors={c} selected disabled={actions.busy}
                  label={inFlight ? t("archiving") + " " + actions.progress
                    : t("archivePicked") + " (" + checked.length + ")"}
                  onPress={() => actions.archive("batch", checked)} />
              </>
            ) : null}
          </View>
        ) : null}
      </View>
      {items.map(item => <Card key={item.key} item={item} section={props} />)}
    </View>
  );
}
