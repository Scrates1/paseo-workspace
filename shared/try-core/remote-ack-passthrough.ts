/**
 * Strict validator for upstream-transformed `workspace.create.before` v1 ack requests.
 *
 * Extracted as a standalone pure module inside `shared/try-core/` so `remote-protocol.ts`
 * remains under the 900-line file budget while preserving 100% zero-dependency purity.
 */

import {
  hasControlChars,
  hasParentSegment,
  isAbsolutePosix,
  isFilesystemRoot,
  normalizePosix,
} from "./posix-path.ts";
import {
  REMOTE_CREATE_METADATA_KEY,
  REMOTE_CREATE_PROTOCOL_VERSION,
  buildRemoteIdempotencyKey,
  isRemoteCreateSentinelPath,
  isValidRemoteNonce,
} from "./remote-protocol.ts";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSafeAbsolutePath(value: unknown): value is string {
  return (
    typeof value === "string"
    && value.length > 0
    && !hasControlChars(value)
    && !hasParentSegment(value)
    && isAbsolutePosix(value)
  );
}

function isValidAckAction(value: unknown): boolean {
  return value === "create" || value === "clone" || value === "checkout_pr";
}

function isNonEmptyTrimmedString(value: unknown): boolean {
  return typeof value === "string" && !hasControlChars(value) && value.trim().length > 0;
}

/**
 * Returns `true` ONLY when `rawRequest` is a verified v1 ack already transformed by an
 * upstream remote-create hook (defense-in-depth passthrough guard when legacy `paseo-try`
 * and `paseo-workspace` are accidentally co-enabled).
 *
 * Any forged, sentinel, traversal, root, agent-carrying, or schema-invalid ack returns
 * `false` so callers fall through to strict `parseRemoteCreateRequest` rejection.
 */
export function isVerifiedUpstreamRemoteCreateAck(rawRequest: unknown): boolean {
  if (!isRecord(rawRequest) || rawRequest.agent !== undefined) return false;
  if (!isRecord(rawRequest.source) || rawRequest.source.kind !== "directory") return false;
  if (!isRecord(rawRequest.metadata)) return false;
  const ack = rawRequest.metadata[REMOTE_CREATE_METADATA_KEY];
  if (!isRecord(ack)) return false;

  const sourcePath = rawRequest.source.path;
  const targetPath = ack.targetPath;
  if (!isSafeAbsolutePath(sourcePath) || !isSafeAbsolutePath(targetPath)) return false;

  const normSource = normalizePosix(sourcePath);
  const normTarget = normalizePosix(targetPath);
  if (
    isFilesystemRoot(normSource)
    || isRemoteCreateSentinelPath(sourcePath)
    || isRemoteCreateSentinelPath(normSource)
    || isRemoteCreateSentinelPath(targetPath)
    || isRemoteCreateSentinelPath(normTarget)
    || normSource !== normTarget
  ) {
    return false;
  }

  if (ack.phase !== "ack" || ack.version !== REMOTE_CREATE_PROTOCOL_VERSION) return false;
  if (!isValidRemoteNonce(ack.nonce)) return false;
  const expectedKey = buildRemoteIdempotencyKey(ack.nonce);
  if (ack.idempotencyKey !== expectedKey) return false;
  if (rawRequest.idempotencyKey !== undefined && rawRequest.idempotencyKey !== ack.idempotencyKey) return false;
  if (!isNonEmptyTrimmedString(ack.targetServerId) || !isNonEmptyTrimmedString(ack.basename)) return false;
  if (!isValidAckAction(ack.action)) return false;
  if (ack.warning !== null && typeof ack.warning !== "string") return false;
  return true;
}
