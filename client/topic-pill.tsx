import { Pressable, Text, View } from "react-native";
import {
  useHosts, useWorkspaceLayout, type PluginComposerPillItemProps, type PluginComposerPillPopoverProps,
} from "@getpaseo/plugin/client";
import { ComposerPill, ScrollView, useToast } from "@getpaseo/plugin/client/ui";
import { Button, FixedIcon, type Colors } from "./controls.tsx";
import { useText, type Translate } from "./i18n.ts";
import type { TopicNode } from "./task-tree/topic.ts";
import { agentBucket } from "./task-tree/status.ts";
import { statusLabel } from "./task-tree/row-model.ts";
import { ArchiveNotice, useSidebarActions } from "./task-tree/sidebar-actions.tsx";
import {
  openTarget, topicChildren, topicEntry, topicStatus, topicSummary, useWorkbench, type TopicTarget,
} from "./task-tree/workbench.tsx";

function useCurrent(props: PluginComposerPillItemProps | PluginComposerPillPopoverProps) {
  const data = useWorkbench();
  const { index, input } = data;
  const a = input.allAgents.find(a => a.ref.id === props.agentId && (a.hostId ?? a.ref.hostId) === props.host.id);
  const w = [...input.spaces.values()].find(w => w.ref.id === props.workspaceId && w.ref.hostId === props.host.id);
  const topic = (a && index.byAgentKey.get(a.ref.key)) ?? (w && index.byWorkspaceKey.get(w.ref.key));
  const root = topic?.rootAgent;
  const child = Boolean(root && (root.ref.id !== props.agentId || root.ref.hostId !== props.host.id
    || (root.workspace && root.workspace.id !== props.workspaceId)));
  const visible = child || w?.parentWorkspace || w?.parentAgent || topic?.run || topic?.receipt
    || topic?.totalSubtasks || topic?.derivedWorktreeCount;
  return { data, topic, child, visible, name: topic && data.titles.get(topic.key)! };
}

function pillLabel(topic: TopicNode, child: boolean, t: Translate) {
  if (topic.bucket === "needs_input") return t("inputShort");
  if (child && topic.bucket === "done" && !topic.receipt) return t("childView");
  const status = topicStatus(topic, t);
  if (status.length <= 10) return status;
  if (topic.bucket === "running" && topic.busyCount) {
    const ratio = topic.busyCount + "/" + (topic.totalSubtasks + 1);
    if (ratio.length <= 10) return ratio;
  }
  return t(topic.bucket === "attention" ? "reviewShort" : topic.bucket === "running" ? "running" : "completed");
}

export function TopicProgressPill(props: PluginComposerPillItemProps) {
  const { data, topic, name, visible, child } = useCurrent(props);
  const { t } = useText();

  return (
    <>
      {data.subscriptions}
      {topic && visible ? (
        <ComposerPill icon="GitFork" label={pillLabel(topic, child, t)} title={name + " · " + topicSummary(topic, t)}
          onPress={() => props.openPopover(TopicProgressPopover)} />
      ) : null}
    </>
  );
}

function dot(item: TopicTarget, c: Colors) {
  if (item.bucket === "failed") return c.statusDanger;
  if (item.bucket === "running") return c.accent;
  if (item.bucket === "done") return c.statusSuccess;
  return c.statusWarning;
}

export function TopicProgressPopover(props: PluginComposerPillPopoverProps) {
  const { data, topic, child, name } = useCurrent(props);
  const { t } = useText();
  const c = props.theme.colors;
  const layout = useWorkspaceLayout(props.workspaceId);
  const toast = useToast();
  const actions = useSidebarActions(data.input, useHosts(), success => {
    if (success) props.close();
  });
  if (!topic) return <>{data.subscriptions}<Text style={{ color: c.foreground }}>{t("noTopics")}</Text></>;
  const entry = topicEntry(topic);
  const root = { ...entry, name, bucket: topic.rootAgent ? agentBucket(topic.rootAgent) : topic.bucket };
  const items = [root, ...topicChildren(topic, data, t)];
  const local = (item: TopicTarget) => item.agentId && item.hostId === props.host.id && item.workspaceId === props.workspaceId;
  function open(item: TopicTarget, beside = false) {
    props.close();
    if (local(item) && item.agentId) {
      try {
        layout.open({ panelId: "paseo/agent", params: { agentId: item.agentId } },
          { placement: { type: beside ? "beside" : "focused" } });
      } catch {
        toast.error(t("openFailed"));
      }
      return;
    }
    void openTarget(item).catch(() => toast.error(t("openFailed")));
  }
  const line = { flexDirection: "row", alignItems: "center", gap: 8 } as const;
  return (
    <View style={{ padding: 12, gap: 10, width: props.layout.compact ? "100%" : 380, maxWidth: "100%" }}>
      {data.subscriptions}
      <View style={line}>
        <View style={{ backgroundColor: dot(entry, c), width: 7, height: 7, borderRadius: 4 }} />
        <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, color: c.foreground, fontSize: 15, fontWeight: "600" }}>
          {name}
        </Text>
        {child ? <Button colors={c} label={t("backToTopic")} onPress={() => open(entry)} /> : null}
      </View>
      <Text style={{ fontSize: 12, color: c.foreground }}>{topicSummary(topic, t)}</Text>
      <ScrollView style={{ maxHeight: props.layout.compact ? 240 : 320 }} contentContainerStyle={{ gap: 4 }}>
        {items.map(item => {
          const current = local(item) && item.agentId === props.agentId;
          return (
            <View key={item.key} style={{ ...line, backgroundColor: current ? c.surface2 : c.surface1, borderRadius: 8 }}>
              <Pressable accessibilityRole="button" accessibilityLabel={t("open") + " " + item.name}
                style={{ ...line, flex: 1, minWidth: 0, padding: 10 }} onPress={() => open(item)}>
                <FixedIcon name={item.agentId ? "Bot" : "GitBranch"} size={14} color={c.foreground} />
                <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, color: c.foreground, fontSize: 13 }}>{item.name}</Text>
                <Text style={{ fontSize: 11, color: c.foreground }}>{statusLabel(item.bucket, t)}</Text>
              </Pressable>
              {local(item) && !current && !props.layout.compact ? (
                <Pressable accessibilityRole="button" accessibilityLabel={t("split") + " " + item.name}
                  style={{ ...line, padding: 8 }} onPress={() => open(item, true)}>
                  <FixedIcon name="Columns2" size={13} color={c.foreground} />
                  <Text style={{ color: c.foreground, fontSize: 12 }}>{t("split")}</Text>
                </Pressable>
              ) : null}
            </View>
          );
        })}
      </ScrollView>
      {actions.pending?.key === entry.key ? (
        <ArchiveNotice c={c} actions={actions} target={entry.key} items={[entry]} />
      ) : (
        <Button colors={c} label={actions.busy ? t("archiving") + " " + actions.progress : t("archiveTopic")}
          disabled={actions.busy} onPress={() => actions.archive(entry.key, [entry])} />
      )}
    </View>
  );
}
