import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import {
  useHosts,
  type PluginOpenScreenInput,
  type PluginSidebarViewProps,
} from "@getpaseo/plugin/client";
import { FixedIcon, type Colors } from "./controls.tsx";
import { useText } from "./i18n.ts";
import { QuickDrawer } from "./quick-drawer.tsx";
import { catalog, projection } from "./task-tree/catalog.ts";
import { Menu } from "./task-tree/menu.tsx";
import { usePreferences, useSharedKeys } from "./task-tree/preferences.ts";
import { useSidebarActions } from "./task-tree/sidebar-actions.tsx";
import { buildTaskGroups, workspaceRows } from "./task-tree/row-model.ts";
import { TaskGroupList } from "./task-tree/task-group-list.tsx";
import { buildTopicIndex } from "./task-tree/topic.ts";
import { useSidebarCollections } from "./task-tree/use-collections.tsx";

export interface WorkspaceSidebarProps extends PluginSidebarViewProps {
  readonly openScreen: (input: PluginOpenScreenInput) => void;
}

function toggleKey(set: (fn: (prev: Set<string>) => Set<string>) => void, key: string): void {
  set(prev => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return next;
  });
}

function Tool({ c, compact, icon, label, dot, expanded, onPress }: {
  c: Colors; compact: boolean; icon: string; label: string; dot?: string; expanded?: boolean; onPress(): void;
}) {
  const size = compact ? 36 : 28;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label}
      accessibilityState={expanded === undefined ? {} : { expanded }} onPress={onPress}
      style={{
        width: size, height: size, alignItems: "center", justifyContent: "center", borderRadius: 6,
        backgroundColor: expanded ? c.surface2 : undefined,
      }}>
      <FixedIcon name={icon} size={15} color={expanded ? c.accent : c.foreground} />
      {dot ? <View style={{ position: "absolute", top: 4, right: 4, width: 5, height: 5, borderRadius: 3, backgroundColor: dot }} /> : null}
    </Pressable>
  );
}

export function WorkspaceSidebar(view: WorkspaceSidebarProps) {
  const { t } = useText();
  const hosts = useHosts();
  const { projects, spaces, sessions, agents, allAgents } = useSidebarCollections();
  const settings = usePreferences(view.layout?.platform);
  const { prefs } = settings;
  const [menu, setMenu] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  const [openKeys, setOpenKeys] = useState<Set<string>>(() => new Set());
  const [foldedKeys, setFoldedKeys] = useState(() => new Set(["finished"]));
  const options = catalog(hosts, projects.data.values(), spaces.data, agents, t);
  const shared = useSharedKeys(hosts, options.repos, settings.nativeProjects);
  const { describe, selections } = projection(options, spaces.data, prefs, shared, t);
  const activeAgentKey = view.active.agent?.key;
  const activeWorkspaceKey = view.active.workspace?.key;
  const input = { spaces: spaces.data, allAgents, activeAgentKey, activeWorkspaceKey };
  const { topics, workspaceBuckets } = buildTopicIndex({ ...input, include: item => describe(item).visible });
  const ctx = {
    t, prefs, describe, openKeys, activeAgentKey, activeWorkspaceKey,
    workspaceRows: workspaceRows(spaces.data, allAgents, workspaceBuckets),
  };
  const groups = buildTaskGroups(topics, ctx);
  const actions = useSidebarActions(input, hosts);
  const active = topics.filter(topic => topic.bucket !== "done");
  const warning = active.some(topic => topic.bucket === "needs_input" || topic.bucket === "failed");
  const filtered = prefs.hostFilters.length || prefs.labelFilters.length || prefs.projectFilters.length;
  const c = view.theme.colors;
  const compact = Boolean(view.layout?.compact);

  function open(screenId: "board" | "try"): void {
    view.dismiss?.();
    setQuickOpen(false);
    view.openScreen({ screenId });
  }

  return (
    <View style={{ flex: 1, minWidth: 0 }}>
      {sessions.subscriptions}
      {spaces.subscriptions}
      {projects.subscriptions}
      <View style={{
        height: compact ? 44 : 36, flexDirection: "row", alignItems: "center", paddingLeft: 10, paddingRight: 4,
        borderBottomWidth: 1, borderBottomColor: c.border,
      }}>
        <View style={{ flexDirection: "row", flex: 1, minWidth: 0, alignItems: "center", gap: 6 }}>
          <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 13, fontWeight: "600", color: c.foreground }}>
            {t("workspace")}
          </Text>
          {active.length > 0 ? (
            <View style={{ backgroundColor: c.surface2, borderRadius: 9, paddingVertical: 1, paddingHorizontal: 6 }}>
              <Text style={{ color: c.foreground, fontSize: 11, fontWeight: "600" }}>{active.length}</Text>
            </View>
          ) : null}
        </View>
        <Tool c={c} compact={compact} icon="LayoutDashboard" label={t("boardNav")}
          dot={warning ? c.statusWarning : undefined} onPress={() => open("board")} />
        <Tool c={c} compact={compact} icon="Search" label={t("quick")} expanded={quickOpen}
          onPress={() => {
            actions.cancel();
            setQuickOpen(prev => !prev);
            setMenu(false);
          }} />
        <Tool c={c} compact={compact} icon="Zap" label="Try" onPress={() => open("try")} />
        <Tool c={c} compact={compact} icon="SlidersHorizontal" label={t("displayPrefs")} expanded={menu}
          dot={filtered ? c.accent : undefined} onPress={() => {
            actions.cancel();
            setQuickOpen(false);
            setMenu(prev => !prev);
          }} />
      </View>
      {quickOpen ? (
        <QuickDrawer theme={view.theme} layout={view.layout} rawHosts={hosts}
          dismiss={view.dismiss} onClose={() => setQuickOpen(false)} openScreen={view.openScreen} />
      ) : null}
      <ScrollView key={String(menu) + String(prefs.flatWorkspace)} style={{ flex: 1 }} contentContainerStyle={{ padding: 5 }}>
        {menu ? (
          <Menu c={c} settings={settings} options={options} selections={selections} />
        ) : groups.length ? (
          <TaskGroupList groups={groups} ctx={ctx} actions={actions} foldedKeys={foldedKeys} c={c}
            compact={compact} navigation={view.navigation}
            onToggleFold={key => toggleKey(setFoldedKeys, key)}
            onToggleExpand={key => toggleKey(setOpenKeys, key)} />
        ) : (
          <Text style={{ color: c.foregroundMuted, padding: 10, fontSize: 12 }}>
            {t(shared === null ? "matchingProjects" : prefs.flatWorkspace ? "noWorkspaces" : "noTopics")}
          </Text>
        )}
      </ScrollView>
    </View>
  );
}
