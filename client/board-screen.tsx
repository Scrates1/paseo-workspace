import { useLayoutEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useHosts, type PluginScreenProps } from "@getpaseo/plugin/client";
import { Modal, ScrollView, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { BoardSection, type BoardItem } from "./board-sections.tsx";
import { Button, FixedIcon, navigate, row, type Colors } from "./controls.tsx";
import { useText, type Translate } from "./i18n.ts";
import { idleArchiveOptions } from "./task-tree/archive.ts";
import { placement } from "./task-tree/preferences.ts";
import { ArchiveNotice, useSidebarActions } from "./task-tree/sidebar-actions.tsx";
import { openTarget, topicChildren, topicEntry, useWorkbench, type TopicTarget } from "./task-tree/workbench.tsx";

function boardItems(data: ReturnType<typeof useWorkbench>, hosts: ReturnType<typeof useHosts>, t: Translate): BoardItem[] {
  const labels = new Map(hosts.map(h => [h.serverId, h.label]));
  const projects = new Map([...data.projects.values()].map(p => [placement(p.hostId, p.ref.id), p.displayName]));
  return data.index.topics.map(topic => {
    const entry = topicEntry(topic);
    const w = entry.workspace;
    const project = w?.projectId && projects.get(placement(entry.hostId, w.projectId));
    return {
      ...entry, name: data.titles.get(topic.key)!, host: labels.get(entry.hostId) || entry.hostId,
      project: project || w?.projectDisplayName || w?.projectId || t("unknownProject"),
      children: topicChildren(topic, data, t),
    };
  });
}

function matches(item: BoardItem, query: string) {
  return !query || [item, ...item.children].some(target => {
    const w = target.workspace;
    return [target.name, w?.branch, w?.directory, w?.projectDisplayName, item.project]
      .some(value => value?.toLowerCase().includes(query));
  });
}

function Metric({ label, n, icon, c }: { label: string; n: number; icon: string; c: Colors }) {
  return (
    <View style={{ flexGrow: 1, flexBasis: 120, gap: 6, backgroundColor: c.surface1, borderRadius: 10, padding: 12 }}>
      <View style={row}>
        <FixedIcon name={icon} size={14} color={c.foreground} />
        <Text style={{ color: c.foreground, fontSize: 12 }}>{label}</Text>
      </View>
      <Text style={{ fontWeight: "600", fontSize: 24, color: c.foreground }}>{n}</Text>
    </View>
  );
}

export function BoardScreen(props: PluginScreenProps) {
  const { t } = useText();
  const toast = useToast();
  const hosts = useHosts();
  const data = useWorkbench();
  const [host, setHost] = useState("");
  const [query, setQuery] = useState("");
  const [picked, select] = useState(() => new Set<string>());
  const actions = useSidebarActions(data.input, hosts, () => select(new Set()));
  const all = boardItems(data, hosts, t);
  const search = query.trim().toLowerCase();
  const filtered = all.filter(item => matches(item, search));
  const items = filtered.filter(i => !host || i.hostId === host);
  const review = items.filter(i => i.bucket !== "running" && i.bucket !== "done");
  const decisions = review.filter(i => i.bucket !== "attention");
  const reviewTitle = review.length === decisions.length ? t("reviewQueue")
    : decisions.length ? t("reviewQueue") + " / " + t("reviewNeeded") : t("reviewNeeded");
  const running = items.filter(i => i.bucket === "running");
  const idle = items.filter(i => i.bucket === "done");
  const { selectable, clean } = idleArchiveOptions(data.input, idle.map(i => i.topic), actions.onlineHostIds);
  const ready = idle.filter(i => clean.has(i.key));
  let selected = picked;
  for (const key of picked) {
    if (selectable.has(key)) continue;
    if (selected === picked) selected = new Set(picked);
    selected.delete(key);
  }
  useLayoutEffect(() => {
    if (picked !== selected) select(selected);
  }, [picked, selected]);
  const c = props.theme.colors;
  const target = actions.pending?.key;
  const pendingItems = actions.pending?.items.filter(item => {
    if (target === "batch") return selected.has(item.key);
    if (target === "clean") return selectable.has(item.key);
    return true;
  }) ?? [];
  const archiving = actions.archiving === "clean";
  function resetSelection() {
    actions.cancel();
    select(new Set());
  }
  function open(item: TopicTarget) {
    navigate(props.navigation, item.hostId, item.workspaceId, item.agentId, () => {
      void openTarget(item).catch(() => toast.error(t("openFailed")));
    });
  }
  const section = { c, actions, selectable, selected, select, open };
  return (
    <View style={{ flex: 1, backgroundColor: c.surface0 }}>
      {data.subscriptions}
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: props.layout.compact ? 10 : 20, gap: 18 }}>
        <View style={{ ...row, justifyContent: "flex-end" }}>
          <Button colors={c} label="Try" onPress={() => props.openScreen({ screenId: "try" })} />
          <Button colors={c} selected disabled={actions.busy || !ready.length}
            label={archiving ? t("archiving") + " " + actions.progress : t("archiveIdle") + " (" + ready.length + ")"}
            onPress={() => actions.archive("clean", ready)} />
        </View>
        <View style={{ ...row, gap: 10 }}>
          <Metric c={c} icon="CircleAlert" label={reviewTitle} n={review.length} />
          <Metric c={c} icon="Activity" label={t("advancing")} n={running.length} />
          <Metric c={c} icon="CircleCheck" label={t("idleDone")} n={idle.length} />
          <Metric c={c} icon="GitBranch" label={t("uncommitted")} n={items.filter(i => i.topic.hasDirtyDiff).length} />
        </View>
        <View style={{ ...row, gap: 8 }}>
          <View style={{ ...row, flexGrow: 1 }}>
            <Button colors={c} label={t("allHosts") + " (" + filtered.length + ")"} selected={!host}
              onPress={() => { setHost(""); resetSelection(); }} />
            {hosts.map(h => {
              const active = host === h.serverId;
              const online = h.status === "online";
              const label = h.label + " (" + filtered.filter(i => i.hostId === h.serverId).length + ")";
              return (
                <Pressable key={h.serverId} accessibilityRole="button" accessibilityState={{ selected: active }}
                  accessibilityLabel={label + " " + t(online ? "online" : "offline")}
                  onPress={() => { setHost(h.serverId); resetSelection(); }}
                  style={{ ...row, padding: 9, borderRadius: 18, borderWidth: 1,
                    borderColor: active ? c.accent : c.border, backgroundColor: active ? c.surface2 : c.surface1 }}>
                  <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: online ? c.statusSuccess : c.foregroundMuted }} />
                  <Text style={{ color: c.foreground, fontSize: 13 }}>{label}</Text>
                </Pressable>
              );
            })}
          </View>
          <TextInput value={query} onChangeText={v => { setQuery(v); resetSelection(); }}
            accessibilityLabel={t("searchTopics")} placeholder={t("searchTopics")} placeholderTextColor={c.foregroundMuted}
            style={{ minWidth: 160, flexGrow: 1, padding: 10, backgroundColor: c.surface1, color: c.foreground,
              borderColor: c.border, borderWidth: 1, borderRadius: 8, outlineWidth: 0, outlineColor: "transparent" }} />
        </View>
        {!items.length ? <Text style={{ color: c.foreground }}>{t("noTopics")}</Text> : null}
        <BoardSection {...section} title={reviewTitle} items={review} />
        <BoardSection {...section} title={t("advancing")} items={running} />
        <BoardSection {...section} title={t("cleanupQueue")} items={idle} cleanup />
      </ScrollView>
      {target ? (
        <Modal open title={t("confirmArchive")} onOpenChange={v => { if (!v) actions.cancel(); }}>
          <Modal.Content>
            <ArchiveNotice c={c} actions={actions} target={target} items={pendingItems} batch={target === "batch" || target === "clean"} />
          </Modal.Content>
        </Modal>
      ) : null}
    </View>
  );
}
