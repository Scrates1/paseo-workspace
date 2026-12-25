import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PluginHostSummary, PluginPaseoApi } from "@getpaseo/plugin/client";
import { errorMessage } from "../shared/try-core/index.ts";

export interface LocalHostInfo {
  readonly id: string;
  readonly label: string;
}

export type LocalHostIdentityState =
  | { readonly status: "loading"; readonly host: null; readonly error: null; readonly retry: () => void }
  | { readonly status: "ready"; readonly host: LocalHostInfo; readonly error: null; readonly retry: () => void }
  | { readonly status: "error"; readonly host: null; readonly error: string; readonly retry: () => void };

type InternalIdentity =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly id: string; readonly fallbackLabel: string }
  | { readonly status: "error"; readonly error: string; readonly failedOnlineSig: string };

function onlineHostSignature(rawHosts: readonly PluginHostSummary[]): string {
  return rawHosts
    .filter(h => h.status === "online")
    .map(h => h.serverId)
    .sort()
    .join("\n");
}

/**
 * Resolves the authoritative local daemon identity (`hosts.list().self.serverId`)
 * for surfaces such as `SidebarView` that do not receive `props.host`.
 *
 * Enforces monotonic request sequencing, unmount / `paseo`-swap cancellation,
 * manual retry, and automatic re-probing when the online host signature changes
 * after a transient error.
 */
export function useLocalHostIdentity(
  paseo: PluginPaseoApi | null | undefined,
  rawHosts: readonly PluginHostSummary[],
): LocalHostIdentityState {
  const onlineSig = onlineHostSignature(rawHosts);
  const onlineSigRef = useRef(onlineSig);
  onlineSigRef.current = onlineSig;

  const mountedRef = useRef(true);
  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const seqRef = useRef(0);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<InternalIdentity>({ status: "loading" });

  useEffect(() => {
    if (state.status === "error" && onlineSig !== state.failedOnlineSig) {
      setState({ status: "loading" });
      setAttempt(prev => prev + 1);
    }
  }, [state.status, state.status === "error" ? state.failedOnlineSig : "", onlineSig]);

  useEffect(() => {
    let active = true;
    const seq = ++seqRef.current;
    setState({ status: "loading" });

    if (!paseo?.hosts || typeof paseo.hosts.list !== "function") {
      setState({
        status: "error",
        error: "Host directory API unavailable",
        failedOnlineSig: onlineSigRef.current,
      });
      return () => {
        active = false;
      };
    }

    void paseo.hosts
      .list()
      .then(res => {
        if (!active || !mountedRef.current || seqRef.current !== seq) return;
        const id = typeof res?.self?.serverId === "string" ? res.self.serverId.trim() : "";
        if (!id) {
          setState({
            status: "error",
            error: "Empty local host identity",
            failedOnlineSig: onlineSigRef.current,
          });
          return;
        }
        const label = typeof res?.self?.label === "string" ? res.self.label.trim() : "";
        setState({ status: "ready", id, fallbackLabel: label || id });
      })
      .catch(error => {
        if (!active || !mountedRef.current || seqRef.current !== seq) return;
        setState({
          status: "error",
          error: errorMessage(error),
          failedOnlineSig: onlineSigRef.current,
        });
      });

    return () => {
      active = false;
    };
  }, [paseo, attempt]);

  const retry = () => {
    if (!mountedRef.current) return;
    setState({ status: "loading" });
    setAttempt(prev => prev + 1);
  };

  if (state.status === "ready") {
    const matched = rawHosts.find(h => h.serverId === state.id);
    const label = matched?.label?.trim() || state.fallbackLabel || state.id;
    return { status: "ready", host: { id: state.id, label }, error: null, retry };
  }
  if (state.status === "error") {
    return { status: "error", host: null, error: state.error, retry };
  }
  return { status: "loading", host: null, error: null, retry };
}
