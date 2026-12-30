import { useRef, useState } from "react";
import { View, Text, type TextInput as NativeInput } from "react-native";
import {
  usePaseo,
  useSettings,
  type PluginHostSummary,
  type PluginOpenScreenInput,
  type PluginScreenParams,
  type PluginSidebarViewProps,
} from "@getpaseo/plugin/client";
import { ScrollView, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { trySettings } from "../shared/settings.ts";
import { Button, row, useSubmission, type Colors } from "./controls.tsx";
import { DevicePicker } from "./device-picker.tsx";
import { errorText, useText, type MessageKey } from "./i18n.ts";
import { OtherDevicesSection } from "./other-devices-section.tsx";
import { buildKnownHosts, type DeviceHost } from "./remote-host.ts";
import { buildPopoverJumpParams } from "./sidebar-header.tsx";
import { resolveTargetSelection, type Pending, type TargetResolution } from "./try-screen-state.ts";
import {
  useHostLauncher,
  useLiveActionContext,
  usePendingSubmitEffect,
  usePinDefaultHost,
} from "./use-host-executor.ts";
import { useLocalHostIdentity, type LocalHostIdentityState } from "./use-local-host-identity.ts";
import { useMultiHostCatalog, type OtherHostGroup } from "./use-multi-host-catalog.ts";
import { useTryRpc, type Catalog, type CatalogReply, type Intent } from "./use-try-rpc.ts";
import { useWebInputKeydown, type InputKeyEvent, type WebPlatform } from "./web.ts";

export interface QuickDrawerProps {
  readonly theme: PluginSidebarViewProps["theme"];
  readonly layout?: PluginSidebarViewProps["layout"];
  readonly rawHosts: readonly PluginHostSummary[];
  readonly dismiss?: () => void;
  readonly onClose: () => void;
  readonly openScreen: (input: PluginOpenScreenInput) => void;
}

interface DrawerState {
  readonly query: string;
  readonly targetHostId: string | null;
  readonly localReturnSeq: number;
  readonly epoch: number;
  readonly pending: Pending | null;
}

function topDrawerIntent(data: Catalog, query: string, isLocalHost: boolean): Intent | null {
  const first = data.entries[0]?.item;
  if (first) return { action: "open", targetPath: first.realPath };
  if (isLocalHost && query.trim().length > 0 && data.observationComplete && data.rootErrors.length === 0) {
    return { action: "create", query };
  }
  return null;
}

function isDrawerEnterKey(e: InputKeyEvent, platform: WebPlatform): boolean {
  return platform === "web" && e.key === "Enter" && !e.isComposing && !e.repeat && !e.altKey && !e.ctrlKey && !e.metaKey;
}

function isRemotePartial(targetReady: boolean, isLocalTarget: boolean, catalog: CatalogReply): boolean {
  return targetReady && !isLocalTarget && catalog.status === "ready"
    && (!catalog.data.observationComplete || catalog.data.rootErrors.length > 0);
}

const UNREADY_TARGET: TargetResolution = {
  status: "settings_loading",
  ready: false,
  targetHost: null,
  effectiveDefaultHostId: null,
  reasonDetail: null,
};

interface QuickDrawerIdentityBarProps {
  readonly identity: LocalHostIdentityState;
  readonly hosts: readonly DeviceHost[];
  readonly target: TargetResolution;
  readonly targetHost: DeviceHost | null;
  readonly unsupportedHosts: readonly string[];
  readonly colors: Colors;
  readonly busy: boolean;
  readonly onSelectHost: (serverId: string) => void;
  readonly onPinDefault?: (serverId: string) => void;
  readonly t: (key: MessageKey) => string;
}

function QuickDrawerIdentityBar(props: QuickDrawerIdentityBarProps) {
  const { identity, colors, t } = props;
  if (identity.status === "loading") {
    return <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>{t("hostIdentityLoading")}</Text>;
  }
  if (identity.status === "error") {
    return (
      <View style={{ ...row, justifyContent: "space-between" }}>
        <Text style={{ color: colors.statusDanger, fontSize: 12, flex: 1 }}>
          {t("hostIdentityError")} · {identity.error}
        </Text>
        <Button colors={colors} label={t("retry")} onPress={identity.retry} />
      </View>
    );
  }
  return (
    <DevicePicker
      hosts={props.hosts}
      targetHost={props.targetHost}
      targetStatus={props.target.status}
      targetReasonDetail={props.target.reasonDetail}
      defaultHostId={props.target.effectiveDefaultHostId}
      unsupportedHostIds={new Set(props.unsupportedHosts)}
      colors={colors}
      compact
      presentation="inline"
      disabled={props.busy}
      onSelectHost={props.onSelectHost}
      onPinDefault={props.onPinDefault}
    />
  );
}

interface QuickDrawerResultsProps {
  readonly query: string;
  readonly scope: "full_disk" | "registered_only" | "unready";
  readonly remotePartial: boolean;
  readonly targetReady: boolean;
  readonly catalog: CatalogReply;
  readonly otherGroups: readonly OtherHostGroup[];
  readonly disabled: boolean;
  readonly colors: Colors;
  readonly t: (key: MessageKey) => string;
  readonly onPressIntent: (intent: Intent) => void;
  readonly onOpenOther: (hostId: string, targetPath: string, spawnAgent: boolean) => void;
}

function QuickDrawerResults(props: QuickDrawerResultsProps) {
  const { colors, t, catalog, targetReady } = props;
  const entries = targetReady && catalog.status === "ready" ? catalog.data.entries : [];
  return (
    <>
      {props.scope === "registered_only" && (
        <Text style={{ color: props.remotePartial ? colors.statusWarning : colors.foregroundMuted, fontSize: 11 }}>
          {props.remotePartial ? `${t("ERR_OBSERVATION_INCOMPLETE")} · ${t("remoteScopeHint")}` : t("remoteScopeHint")}
        </Text>
      )}
      {targetReady && catalog.status === "error" && (
        <Text style={{ color: colors.statusDanger, fontSize: 12 }}>{errorText(catalog.error, t)}</Text>
      )}
      <ScrollView style={{ maxHeight: 220 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 4 }}>
        {entries.map(({ item }) => (
          <Button
            key={item.id}
            colors={colors}
            disabled={props.disabled}
            label={item.basename}
            onPress={() => props.onPressIntent({ action: "open", targetPath: item.realPath })}
          />
        ))}
        <Button
          colors={colors}
          disabled={props.disabled}
          label={t("create")}
          onPress={() => props.onPressIntent({ action: "create", query: props.query })}
        />
        <OtherDevicesSection
          groups={props.otherGroups}
          colors={colors}
          busy={props.disabled}
          onOpen={props.onOpenOther}
        />
      </ScrollView>
    </>
  );
}

export function QuickDrawer(props: QuickDrawerProps) {
  const [ui, setUi] = useState<DrawerState>({
    query: "",
    targetHostId: null,
    localReturnSeq: 0,
    epoch: 0,
    pending: null,
  });
  const { t } = useText();
  const toast = useToast();
  const settings = useSettings(trySettings);
  const paseo = usePaseo();
  const identity = useLocalHostIdentity(paseo, props.rawHosts);
  const localHost = identity.status === "ready" ? identity.host : null;
  const hosts = localHost ? buildKnownHosts(localHost, props.rawHosts) : [];
  const target = localHost
    ? resolveTargetSelection(hosts, localHost.id, ui.targetHostId, settings)
    : UNREADY_TARGET;
  const targetHost = localHost ? target.targetHost : null;
  const targetReady = localHost !== null && target.ready && targetHost !== null;
  const isLocalTarget = targetReady && targetHost.isLocal;

  const { targetCatalog: catalog, scope, worktreeProjectId, otherGroups } = useMultiHostCatalog({
    hosts,
    targetHost,
    targetReady,
    query: ui.query,
    tier: "all",
    limit: 6,
    revision: 0,
    localRevisionOffset: ui.localReturnSeq,
    includeOtherHosts: hosts.length > 1,
  });

  const { executeIntent } = useTryRpc();
  const { submit, busy, isSubmitting, isMounted } = useSubmission();
  const colors = props.theme.colors;
  const platform: WebPlatform = props.layout?.platform;

  function jumpToTry(params?: PluginScreenParams) {
    props.dismiss?.();
    props.onClose();
    props.openScreen(params ? { screenId: "try", params } : { screenId: "try" });
  }

  const { unsupportedHosts, contextGen, isLiveContext, executeOnHost, openOtherHost } = useHostLauncher({
    localHostId: localHost?.id ?? "",
    targetHostId: targetHost?.serverId ?? null,
    targetReady,
    hosts,
    agentProfile: settings.status === "ready" ? settings.values.shiftEnterAgentProfile : "auto",
    worktreeProjectId,
    executeLocal: executeIntent,
    submit,
    onWarning: message => toast.show(errorText(message, t)),
    onPendingConfirmation: () => toast.show(t("remotePendingConfirmation")),
    onComplete: outcome => jumpToTry(buildPopoverJumpParams(outcome)),
  });

  const expected = {
    epoch: ui.epoch,
    requestId: catalog.requestId,
    status: catalog.status as CatalogReply["status"],
    hostId: targetHost?.serverId ?? null,
    targetReady,
    contextGen,
  };
  const { isLive: isLiveDrawer, supersede, supersededEpochs } = useLiveActionContext(expected, isMounted, isLiveContext);
  const canSubmit = () => isLiveDrawer() && targetReady && !busy && !isSubmitting();

  const press = (intent: Intent) => {
    if (!canSubmit() || !targetHost) return;
    supersede();
    setUi(prev => ({ ...prev, epoch: prev.epoch + 1, pending: null }));
    void executeOnHost(targetHost, intent, intent.spawnAgent);
  };
  const openOther = (hostId: string, targetPath: string, spawnAgent: boolean) => {
    if (!canSubmit()) return;
    supersede();
    setUi(prev => ({ ...prev, epoch: prev.epoch + 1, pending: null }));
    void openOtherHost(hostId, targetPath, spawnAgent);
  };
  const edit = (query: string) => {
    if (isMounted()) setUi(prev => ({ ...prev, query, epoch: prev.epoch + 1, pending: null }));
  };
  const selectHost = (serverId: string) => {
    if (!isMounted() || !localHost || busy || isSubmitting() || (targetReady && serverId === targetHost.serverId)) return;
    supersede();
    setUi(prev => ({
      ...prev,
      targetHostId: serverId,
      localReturnSeq: serverId === localHost.id ? prev.localReturnSeq + 1 : prev.localReturnSeq,
      epoch: prev.epoch + 1,
      pending: null,
    }));
  };
  const pinDefaultHost = usePinDefaultHost({
    localHostId: localHost?.id ?? "",
    settings,
    canAct: () => isMounted() && localHost !== null && !busy && !isSubmitting(),
    submit,
    onSaved: () => toast.show(t("saved")),
  });

  function submitTop(spawnAgent = false) {
    if (!canSubmit() || !targetHost) return;
    if (catalog.status === "ready") {
      const intent = topDrawerIntent(catalog.data, ui.query, isLocalTarget);
      if (intent) void executeOnHost(targetHost, intent, spawnAgent || undefined);
    } else if (catalog.status === "loading" && expected.hostId) {
      const { requestId, epoch, hostId } = expected;
      setUi(prev => prev.epoch !== epoch ? prev : { ...prev, pending: { requestId, hostId, epoch, contextGen, spawnAgent } });
    }
  }

  const keyPress = (e: InputKeyEvent, prevent: () => void) => {
    if (!canSubmit() || !isDrawerEnterKey(e, platform)) return;
    prevent();
    submitTop(Boolean(e.shiftKey));
  };
  const inputRef = useRef<NativeInput | null>(null);
  const webNode = useWebInputKeydown(platform, inputRef, keyPress);

  usePendingSubmitEffect({
    pending: ui.pending,
    catalog,
    targetHostId: targetHost?.serverId ?? null,
    targetReady,
    contextGen,
    epoch: ui.epoch,
    blocked: busy || isSubmitting() || !targetReady,
    supersededEpochs,
    clearPending: pending => setUi(prev => prev.pending === pending ? { ...prev, pending: null } : prev),
    resolveIntent: readyData => topDrawerIntent(readyData, ui.query, isLocalTarget),
    onExecute: (intent, spawnAgent) => { if (targetHost) void executeOnHost(targetHost, intent, spawnAgent || undefined); },
  });

  const idleCount = isLocalTarget && catalog.status === "ready" ? catalog.data.idleCandidateCount : 0;
  const disabled = busy || !targetReady;

  return (
    <View style={{ padding: 8, gap: 6, borderBottomWidth: 1, borderBottomColor: colors.border, backgroundColor: colors.surface1 }}>
      <QuickDrawerIdentityBar
        identity={identity}
        hosts={hosts}
        target={target}
        targetHost={targetHost}
        unsupportedHosts={unsupportedHosts}
        colors={colors}
        busy={busy}
        onSelectHost={selectHost}
        onPinDefault={settings.status === "ready" ? pinDefaultHost : undefined}
        t={t}
      />
      <View style={{ ...row, flexWrap: "nowrap" }}>
        <TextInput
          ref={inputRef}
          autoFocus={!props.layout?.compact}
          value={ui.query}
          onChangeText={edit}
          returnKeyType="go"
          blurOnSubmit={platform === "web" ? false : undefined}
          submitBehavior={platform === "web" ? "submit" : undefined}
          style={{
            flex: 1,
            minHeight: 36,
            outlineWidth: 0,
            outlineColor: "transparent",
            paddingHorizontal: 8,
            color: colors.foreground,
            backgroundColor: colors.surface0,
            borderColor: colors.border,
            borderWidth: 1,
            borderRadius: 6,
          }}
          accessibilityLabel={t("search")}
          placeholder={t("search")}
          placeholderTextColor={colors.foregroundMuted}
          onSubmitEditing={platform === "ios" ? () => submitTop(false) : undefined}
          onKeyPress={event => { if (!webNode.current) keyPress(event.nativeEvent, () => event.preventDefault()); }}
        />
        <Button colors={colors} disabled={disabled} label={t("go")} onPress={() => submitTop(false)} />
        {idleCount > 0 ? (
          <Button colors={colors} disabled={busy} label={"🧹 " + idleCount} onPress={() => jumpToTry()} />
        ) : null}
      </View>
      <QuickDrawerResults
        query={ui.query}
        scope={scope}
        remotePartial={isRemotePartial(targetReady, isLocalTarget, catalog)}
        targetReady={targetReady}
        catalog={catalog}
        otherGroups={otherGroups}
        disabled={disabled}
        colors={colors}
        t={t}
        onPressIntent={press}
        onOpenOther={openOther}
      />
    </View>
  );
}
