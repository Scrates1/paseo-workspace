import { useLayoutEffect, useRef } from "react";
import type { TextInput as NativeInput } from "react-native";
import type { PluginHostProps } from "@getpaseo/plugin/client";

export type WebPlatform = PluginHostProps["layout"]["platform"] | undefined;

export interface InputKeyEvent {
  key: string;
  code?: string;
  isComposing?: boolean;
  repeat?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  metaKey?: boolean;
  ctrlKey?: boolean;
}

interface WebStorageLike {
  getItem?(key: string): string | null;
  setItem?(key: string, value: string): void;
  removeItem?(key: string): void;
}

interface WebEventTargetLike {
  addEventListener?(type: string, listener: () => void): void;
  removeEventListener?(type: string, listener: () => void): void;
}

interface WebDocumentLike extends WebEventTargetLike {
  readonly hidden?: boolean;
}

interface GlobalWebHost {
  readonly localStorage?: WebStorageLike;
  readonly window?: WebEventTargetLike;
  readonly document?: WebDocumentLike;
}

function getWebStorage(platform: WebPlatform): WebStorageLike | null {
  if (platform !== "web") return null;
  try {
    return (globalThis as unknown as GlobalWebHost).localStorage ?? null;
  } catch (error) {
    void error;
    return null;
  }
}

/** Reads and JSON-parses a key from browser localStorage when `platform === "web"`. */
export function readWebStorageJson(platform: WebPlatform, key: string): unknown {
  const storage = getWebStorage(platform);
  if (!storage?.getItem) return null;
  try {
    const raw = storage.getItem(key);
    return typeof raw === "string" ? JSON.parse(raw) : null;
  } catch (error) {
    void error;
    return null;
  }
}

/** Serializes and writes a JSON value to browser localStorage when `platform === "web"`. */
export function writeWebStorageJson(platform: WebPlatform, key: string, value: unknown): boolean {
  const storage = getWebStorage(platform);
  if (!storage?.setItem) return false;
  try {
    storage.setItem(key, JSON.stringify(value));
    return true;
  } catch (error) {
    void error;
    return false;
  }
}

/** Removes a key from browser localStorage when `platform === "web"`. */
export function removeWebStorageItem(platform: WebPlatform, key: string): boolean {
  const storage = getWebStorage(platform);
  if (!storage?.removeItem) return false;
  try {
    storage.removeItem(key);
    return true;
  } catch (error) {
    void error;
    return false;
  }
}

/**
 * Subscribes to web preference-sync signals (`storage`, `focus`, `visibilitychange`,
 * and visible-tab polling) only when `platform === "web"`.
 */
export function subscribeWebPreferenceSync(
  platform: WebPlatform,
  onSync: () => void,
  intervalMs = 1200,
): () => void {
  if (platform !== "web") return () => {};
  let win: WebEventTargetLike | undefined;
  let doc: WebDocumentLike | undefined;
  try {
    const host = globalThis as unknown as GlobalWebHost;
    win = host.window;
    doc = host.document;
  } catch (error) {
    void error;
    return () => {};
  }
  if (!win) return () => {};
  const timer = setInterval(() => {
    try {
      if (!doc?.hidden) onSync();
    } catch (error) {
      void error;
    }
  }, intervalMs);
  win.addEventListener?.("storage", onSync);
  win.addEventListener?.("focus", onSync);
  doc?.addEventListener?.("visibilitychange", onSync);
  return () => {
    clearInterval(timer);
    win?.removeEventListener?.("storage", onSync);
    win?.removeEventListener?.("focus", onSync);
    doc?.removeEventListener?.("visibilitychange", onSync);
  };
}

/**
 * Listens on the native browser keydown event in capture phase on web so plugin
 * shortcuts run before React Native normalizes them, without leaking outside the input.
 */
export function useWebInputKeydown(
  platform: WebPlatform,
  inputRef: { current: NativeInput | null },
  keyPress: (e: InputKeyEvent, prevent: () => void) => void,
) {
  const keyPressRef = useRef(keyPress);
  const listenRef = useRef((event: Event) =>
    keyPressRef.current(event as unknown as InputKeyEvent, () => {
      event.preventDefault();
      event.stopPropagation();
    }),
  );
  const webNode = useRef<EventTarget | null>(null);
  useLayoutEffect(() => {
    keyPressRef.current = keyPress;
    const node = inputRef.current as (NativeInput & Partial<EventTarget>) | null;
    if (platform !== "web" || !node?.addEventListener || !node.removeEventListener) return;
    const target = node as NativeInput & EventTarget;
    const listen = listenRef.current;
    webNode.current = target;
    target.addEventListener("keydown", listen, true);
    return () => {
      target.removeEventListener("keydown", listen, true);
      webNode.current = null;
    };
  });
  return webNode;
}
