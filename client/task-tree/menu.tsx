import { useState, type ReactElement } from "react";
import { Pressable, Text, View } from "react-native";
import type { PluginHostProps } from "@getpaseo/plugin/client";
import { useText } from "../i18n.ts";
import { parsePlacementHost } from "./catalog.ts";
import type {
  TaskCatalogOptions,
  TaskFilterField,
  TaskPreferenceState,
  TaskSelections,
} from "./types.ts";

type Colors = PluginHostProps["theme"]["colors"];

const GROUP_OPTIONS = ["status", "project", "host"] as const;
const TITLE_OPTIONS = ["title", "branch"] as const;
const DISPLAY_ITEMS = ["project", "host", "branch", "labels", "time", "diff"] as const;

interface MenuEntryProps {
  readonly colors: Colors;
  readonly name: string;
  readonly onPress: () => void;
  readonly checked?: boolean;
  readonly detail?: string;
}

function MenuEntry({ colors: c, name, onPress, checked, detail = "" }: MenuEntryProps): ReactElement {
  return (
    <Pressable
      accessibilityLabel={name}
      accessibilityRole={checked === undefined ? "button" : "checkbox"}
      accessibilityState={checked === undefined ? {} : { checked }}
      onPress={onPress}
      style={({ pressed }) => ({
        backgroundColor: pressed ? c.surface2 : undefined,
        flexDirection: "row",
        alignItems: "center",
        borderRadius: 5,
        paddingHorizontal: 10,
        minHeight: 32,
      })}
    >
      <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, fontSize: 13, color: c.foreground }}>
        {name}
      </Text>
      <Text numberOfLines={1} style={{ fontSize: 13, color: checked ? c.accent : c.foregroundMuted }}>
        {checked ? "✓" : detail}
      </Text>
    </Pressable>
  );
}

interface MenuFilterPageProps {
  readonly colors: Colors;
  readonly field: TaskFilterField;
  readonly choices: ReadonlyMap<string, string>;
  readonly machines: ReadonlyMap<string, string>;
  readonly selections: TaskSelections;
  readonly settings: TaskPreferenceState;
}

function MenuFilterPage(props: MenuFilterPageProps): ReactElement {
  const { colors, field, choices, machines, selections, settings } = props;
  const { t } = useText();
  const selected = selections[field];
  return (
    <>
      <MenuEntry
        key="all"
        colors={colors}
        name={t("all")}
        checked={selected.size === 0}
        onPress={() => settings.change(field, [])}
      />
      {[...choices].map(([key, label]) => {
        const hostId = field === "projectFilters" ? parsePlacementHost(key) : null;
        const name = field === "projectFilters"
          ? label + " · " + (hostId ? (machines.get(hostId) ?? "") : "")
          : label;
        return (
          <MenuEntry
            key={"key:" + key}
            colors={colors}
            name={name}
            checked={selected.has(key)}
            onPress={() => {
              const next = new Set(settings.over[field] ?? selected);
              if (next.has(key)) next.delete(key);
              else next.add(key);
              settings.change(field, [...next]);
            }}
          />
        );
      })}
    </>
  );
}

export interface TaskMenuProps {
  readonly c: Colors;
  readonly settings: TaskPreferenceState;
  readonly options: TaskCatalogOptions;
  readonly selections: TaskSelections;
}

export function Menu({ c, settings, options, selections }: TaskMenuProps): ReactElement {
  const { t } = useText();
  const [page, setPage] = useState("");
  const { prefs: p, change, note } = settings;
  const { machines, repos, tags } = options;
  const count = (field: TaskFilterField) => String(selections[field].size || t("all"));
  const hasVisibleTags = tags.size > 1 || (!tags.has("") && tags.size > 0);

  return (
    <View
      style={{
        backgroundColor: c.surface1,
        borderWidth: 1,
        borderColor: c.border,
        borderRadius: 10,
        padding: 4,
      }}
    >
      {page ? <MenuEntry colors={c} name={"‹  " + page} onPress={() => setPage("")} /> : null}
      {page === t("groupBy") ? (
        GROUP_OPTIONS.map(key => (
          <MenuEntry
            key={key}
            colors={c}
            name={t(key)}
            checked={p.groupMode === key}
            onPress={() => {
              change("groupMode", key);
              setPage("");
            }}
          />
        ))
      ) : page === t("rowTitle") ? (
        TITLE_OPTIONS.map(key => (
          <MenuEntry
            key={key}
            colors={c}
            name={t(key === "title" ? "rowTitle" : key)}
            checked={p.title === key}
            onPress={() => {
              change("title", key);
              setPage("");
            }}
          />
        ))
      ) : page === t("display") ? (
        DISPLAY_ITEMS.map(key => (
          <MenuEntry
            key={key}
            colors={c}
            name={t(key)}
            checked={p[key]}
            onPress={() => change(key, !p[key])}
          />
        ))
      ) : page === t("host") ? (
        <MenuFilterPage colors={c} field="hostFilters" choices={machines} machines={machines} selections={selections} settings={settings} />
      ) : page === t("project") ? (
        <MenuFilterPage colors={c} field="projectFilters" choices={repos} machines={machines} selections={selections} settings={settings} />
      ) : page === t("filterLabels") ? (
        <MenuFilterPage colors={c} field="labelFilters" choices={tags} machines={machines} selections={selections} settings={settings} />
      ) : (
        <>
          <MenuEntry colors={c} name={t("groupBy")} detail={t(p.groupMode) + "  ›"} onPress={() => setPage(t("groupBy"))} />
          <MenuEntry colors={c} name={t("rowTitle")} detail={t(p.title === "title" ? "rowTitle" : p.title) + "  ›"} onPress={() => setPage(t("rowTitle"))} />
          <MenuEntry colors={c} name={t("display")} detail="  ›" onPress={() => setPage(t("display"))} />
          <View style={{ height: 1, backgroundColor: c.border, margin: 5 }} />
          <MenuEntry colors={c} name={t("host")} detail={count("hostFilters") + "  ›"} onPress={() => setPage(t("host"))} />
          <MenuEntry colors={c} name={t("project")} detail={count("projectFilters") + "  ›"} onPress={() => setPage(t("project"))} />
          <MenuEntry colors={c} name={t("flatWorkspace")} checked={p.flatWorkspace}
            onPress={() => change("flatWorkspace", !p.flatWorkspace)} />
          <MenuEntry
            colors={c}
            name={t("showBackground")}
            checked={p.showBackground}
            onPress={() => change("showBackground", !p.showBackground)}
          />
          {hasVisibleTags ? (
            <MenuEntry colors={c} name={t("filterLabels")} detail={count("labelFilters") + "  ›"} onPress={() => setPage(t("filterLabels"))} />
          ) : null}
          <View style={{ height: 1, backgroundColor: c.border, margin: 5 }} />
          <MenuEntry colors={c} name={t("followNative")} onPress={() => change()} />
          <Text style={{ color: c.foregroundMuted, fontSize: 11, padding: 9 }}>{note}</Text>
        </>
      )}
    </View>
  );
}
