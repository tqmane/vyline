import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, open, readdir, rm, statfs } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import { VYLINE_DATA_DIR } from "../storage/vylineStorageInfo.js";

function parseOptionalByteLimit(raw: string | undefined): number | null {
  if (!raw || !raw.trim()) return null;
  const parsed = Number(raw.trim());
  if (!Number.isSafeInteger(parsed) || parsed < 1) return null;
  return parsed;
}

/**
 * Optional per-item upload limit configured via VYLINE_MEDIA_SEND_MAX_BYTES.
 * Unset (null) means no artificial file-size cap; staging is bounded by real
 * disk free space (MEDIA_SEND_FREE_SPACE_FLOOR).
 */
export const MEDIA_SEND_MAX_BYTES: number | null = parseOptionalByteLimit(
  process.env.VYLINE_MEDIA_SEND_MAX_BYTES,
);
export const MEDIA_SEND_MAX_PREVIEW_BYTES = 4 * 1024 * 1024;
export const MEDIA_SEND_MAX_BATCH_ITEMS = 64;

const MEDIA_SEND_ROOT = resolve(VYLINE_DATA_DIR, "tmp", "media-send");
const STALE_UPLOAD_MS = 60 * 60 * 1000;
const MEDIA_SEND_MAX_WORK_DIRS = 16;
const MEDIA_SEND_FREE_SPACE_FLOOR = 512 * 1024 * 1024;
const FREE_SPACE_CHECK_INTERVAL_BYTES = 16 * 1024 * 1024;

export type StagedMediaType = "image" | "video" | "audio" | "file" | "gif";

export interface MediaUploadMetadata {
  mimeType?: string;
  filename?: string;
  mediaType?: StagedMediaType;
  durationMs?: number;
}

export interface StagedMediaSource extends MediaUploadMetadata {
  path: string;
  sizeBytes: number;
  previewPath?: string;
  previewSize?: number;
}

export interface StandaloneMediaUpload extends StagedMediaSource {
  workDir: string;
}

export class MediaSendUploadError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 | 413,
  ) {
    super(message);
    this.name = "MediaSendUploadError";
  }
}

interface MediaBatchUploadSession {
  id: string;
  accountId: string;
  chatMid: string;
  mute: boolean;
  expectedItems: number;
  workDir: string;
  createdAt: number;
  updatedAt: number;
  stagedBytes: number;
  reservedBytes: number;
  state: "open" | "completing" | "cleanup-pending";
  writing: Set<number>;
  items: Map<number, StagedMediaSource>;
}

const sessions = new Map<string, MediaBatchUploadSession>();
const standaloneUploads = new Map<string, { bytes: number; createdAt: number }>();
let totalStagedBytes = 0;
let totalReservedBytes = 0;
let directoryQueue: Promise<void> = Promise.resolve();

// ponytail: serialize directory ownership globally; partition the staging root if
// sweeps become a bottleneck. Upload bodies still stream concurrently.
function withStagingDirectories<T>(work: () => Promise<T>): Promise<T> {
  const next = directoryQueue.then(work);
  directoryQueue = next.then(() => undefined, () => undefined);
  return next;
}

function reserveStagingBytes(bytes: number): void {
  if (!Number.isSafeInteger(bytes) || bytes < 0) {
    throw new MediaSendUploadError("invalid staging reservation", 400);
  }
  totalReservedBytes += bytes;
}

function releaseReservedBytes(bytes: number): void {
  totalReservedBytes = Math.max(0, totalReservedBytes - bytes);
}

function commitStagedBytes(reserved: number, actual: number): void {
  releaseReservedBytes(reserved);
  totalStagedBytes += actual;
}

function releaseStagedBytes(bytes: number): void {
  totalStagedBytes = Math.max(0, totalStagedBytes - bytes);
}

async function assertMediaStagingFreeSpace(additionalBytes = 0): Promise<void> {
  await mkdir(MEDIA_SEND_ROOT, { recursive: true, mode: 0o700 });
  const info = await statfs(MEDIA_SEND_ROOT);
  const available = Number(info.bavail) * Number(info.bsize);
  if (
    !Number.isFinite(available) ||
    available - totalReservedBytes - additionalBytes < MEDIA_SEND_FREE_SPACE_FLOOR
  ) {
    throw new MediaSendUploadError("media staging disk capacity exceeded", 413);
  }
}

function assertManagedWorkDir(path: string): string {
  const target = resolve(path);
  const child = relative(MEDIA_SEND_ROOT, target);
  if (!child || child.startsWith("..") || isAbsolute(child)) {
    throw new Error("media upload directory escaped its persistent root");
  }
  return target;
}

function normalizeMetadata(metadata: MediaUploadMetadata): MediaUploadMetadata {
  const result: MediaUploadMetadata = {};
  if (metadata.mimeType != null) {
    const mimeType = metadata.mimeType.trim();
    if (!mimeType || mimeType.length > 160 || /[\r\n]/.test(mimeType)) {
      throw new MediaSendUploadError("invalid media content type", 400);
    }
    result.mimeType = mimeType;
  }
  if (metadata.filename != null) {
    const filename = metadata.filename.trim();
    if (!filename || filename.length > 255 || /[\u0000-\u001f\u007f]/.test(filename)) {
      throw new MediaSendUploadError("invalid media filename", 400);
    }
    result.filename = filename;
  }
  if (metadata.durationMs != null) {
    if (!Number.isSafeInteger(metadata.durationMs) || metadata.durationMs <= 0 || metadata.durationMs > 86_400_000) {
      throw new MediaSendUploadError("invalid media duration", 400);
    }
    result.durationMs = metadata.durationMs;
  }
  if (metadata.mediaType != null) {
    if (!(["image", "video", "audio", "file", "gif"] as const).includes(metadata.mediaType)) {
      throw new MediaSendUploadError("invalid media type", 400);
    }
    result.mediaType = metadata.mediaType;
  }
  return result;
}

function declaredContentLength(request: Request, maxBytes: number | null): number | null {
  const raw = request.headers.get("content-length");
  if (raw == null) return null;
  if (!/^\d+$/.test(raw)) throw new MediaSendUploadError("invalid Content-Length", 400);
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed)) throw new MediaSendUploadError("invalid Content-Length", 400);
  if (maxBytes != null && parsed > maxBytes) throw new MediaSendUploadError("file too large", 413);
  return parsed;
}

async function writeChunk(
  handle: Awaited<ReturnType<typeof open>>,
  chunk: Uint8Array,
): Promise<void> {
  let offset = 0;
  while (offset < chunk.byteLength) {
    const { bytesWritten } = await handle.write(chunk, offset, chunk.byteLength - offset, null);
    if (bytesWritten <= 0) throw new Error("media upload write made no progress");
    offset += bytesWritten;
  }
}

/** Stream a request body to disk one chunk at a time; awaited writes provide backpressure. */
async function streamRequestBody(
  request: Request,
  path: string,
  maxBytes: number | null,
): Promise<number> {
  if (!request.body) throw new MediaSendUploadError("media body required", 400);
  const contentEncoding = request.headers.get("content-encoding");
  if (contentEncoding && contentEncoding.toLowerCase() !== "identity") {
    throw new MediaSendUploadError("encoded media bodies are not supported", 400);
  }
  if (maxBytes != null && (!Number.isSafeInteger(maxBytes) || maxBytes < 1)) {
    throw new Error("invalid media upload byte limit");
  }
  const declaredBytes = declaredContentLength(request, maxBytes);
  const handle = await open(path, "wx", 0o600);
  const reader = request.body.getReader();
  let total = 0;
  let nextSpaceCheckAt = FREE_SPACE_CHECK_INTERVAL_BYTES;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      if (maxBytes != null && total + value.byteLength > maxBytes) {
        throw new MediaSendUploadError("file too large", 413);
      }
      await writeChunk(handle, value);
      total += value.byteLength;
      if (total >= nextSpaceCheckAt) {
        await assertMediaStagingFreeSpace();
        nextSpaceCheckAt = total + FREE_SPACE_CHECK_INTERVAL_BYTES;
      }
    }
    if (total === 0) throw new MediaSendUploadError("media body required", 400);
    if (declaredBytes != null && declaredBytes !== total) {
      throw new MediaSendUploadError("media body length mismatch", 400);
    }
    return total;
  } catch (error) {
    await reader.cancel(error).catch(() => undefined);
    throw error;
  } finally {
    await handle.close();
    if (total === 0 || (declaredBytes != null && declaredBytes !== total)) {
      await rm(path, { force: true }).catch(() => undefined);
    }
  }
}

async function createWorkDir(prefix: string): Promise<string> {
  if (sessions.size + standaloneUploads.size >= MEDIA_SEND_MAX_WORK_DIRS) {
    throw new MediaSendUploadError("too many active media uploads", 409);
  }
  await mkdir(MEDIA_SEND_ROOT, { recursive: true, mode: 0o700 });
  return assertManagedWorkDir(await mkdtemp(join(MEDIA_SEND_ROOT, `${prefix}-`)));
}

export async function removeStandaloneMediaUpload(upload: StandaloneMediaUpload): Promise<void> {
  const key = resolve(upload.workDir);
  const tracked = standaloneUploads.get(key);
  try {
    await rm(assertManagedWorkDir(upload.workDir), {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 50,
    });
  } catch {
    if (tracked) tracked.createdAt = 0;
    return;
  }
  if (tracked) {
    standaloneUploads.delete(key);
    releaseStagedBytes(tracked.bytes);
  }
}

export async function stageStandaloneMediaUpload(
  request: Request,
  metadata: MediaUploadMetadata,
  maxBytes: number | null = MEDIA_SEND_MAX_BYTES,
): Promise<StandaloneMediaUpload> {
  const normalized = normalizeMetadata(metadata);
  if (maxBytes != null && (!Number.isSafeInteger(maxBytes) || maxBytes < 1)) {
    throw new Error("invalid standalone media byte limit");
  }
  const declaredBytes = declaredContentLength(request, maxBytes);
  const reservedBytes = declaredBytes ?? 0;
  await pruneStaleMediaUploads().catch(() => undefined);
  reserveStagingBytes(reservedBytes);
  let reservationHeld = true;
  let workDir: string | undefined;
  let committed = false;
  try {
    await assertMediaStagingFreeSpace();
    workDir = await withStagingDirectories(async () => {
      const directory = await createWorkDir("single");
      standaloneUploads.set(resolve(directory), { bytes: 0, createdAt: Date.now() });
      return directory;
    });
  } catch (error) {
    releaseReservedBytes(reservedBytes);
    throw error;
  }
  const path = join(workDir, "media.bin");
  try {
    const sizeBytes = await streamRequestBody(request, path, maxBytes);
    commitStagedBytes(reservedBytes, sizeBytes);
    reservationHeld = false;
    committed = true;
    standaloneUploads.set(resolve(workDir), { bytes: sizeBytes, createdAt: Date.now() });
    return { workDir, path, sizeBytes, ...normalized };
  } catch (error) {
    if (reservationHeld) releaseReservedBytes(reservedBytes);
    if (committed) releaseStagedBytes(standaloneUploads.get(resolve(workDir))?.bytes ?? 0);
    standaloneUploads.delete(resolve(workDir));
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }
}

function getSession(accountId: string, uploadId: string): MediaBatchUploadSession {
  const session = sessions.get(uploadId);
  if (!session || session.accountId !== accountId) {
    throw new MediaSendUploadError("media batch upload not found", 404);
  }
  return session;
}

export async function createMediaBatchUpload(
  accountId: string,
  chatMid: string,
  expectedItems: number,
  mute = false,
): Promise<{ uploadId: string; maxItemBytes: number | null }> {
  if (!chatMid) throw new MediaSendUploadError("chatMid required", 400);
  if (typeof mute !== "boolean") throw new MediaSendUploadError("mute must be a boolean", 400);
  if (
    !Number.isSafeInteger(expectedItems) ||
    expectedItems < 1 ||
    expectedItems > MEDIA_SEND_MAX_BATCH_ITEMS
  ) {
    throw new MediaSendUploadError(
      `itemCount must be between 1 and ${MEDIA_SEND_MAX_BATCH_ITEMS}`,
      400,
    );
  }
  await pruneStaleMediaUploads().catch(() => undefined);
  const uploadId = randomUUID();
  await withStagingDirectories(async () => {
    const workDir = await createWorkDir("batch");
    sessions.set(uploadId, {
      id: uploadId,
      accountId,
      chatMid,
      mute,
      expectedItems,
      workDir,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      stagedBytes: 0,
      reservedBytes: 0,
      state: "open",
      writing: new Set(),
      items: new Map(),
    });
  });
  return { uploadId, maxItemBytes: MEDIA_SEND_MAX_BYTES };
}

export async function stageMediaBatchItem(
  accountId: string,
  uploadId: string,
  index: number,
  request: Request,
  metadata: MediaUploadMetadata,
  maxBytes: number | null = MEDIA_SEND_MAX_BYTES,
): Promise<{ receivedBytes: number; receivedItems: number; expectedItems: number }> {
  const session = getSession(accountId, uploadId);
  if (session.state !== "open") throw new MediaSendUploadError("media batch is completing", 409);
  if (!Number.isSafeInteger(index) || index < 0 || index >= session.expectedItems) {
    throw new MediaSendUploadError("media batch item index out of range", 400);
  }
  if (session.items.has(index) || session.writing.has(index)) {
    throw new MediaSendUploadError("media batch item already uploaded", 409);
  }
  const normalized = normalizeMetadata(metadata);
  const path = join(session.workDir, `item-${String(index).padStart(4, "0")}.bin`);
  const declaredBytes = declaredContentLength(request, maxBytes);
  const reservedBytes = declaredBytes ?? 0;
  // Reserve synchronously before the first await. Concurrent PUTs for the same
  // batch must observe each other's bytes and item index immediately.
  reserveStagingBytes(reservedBytes);
  session.reservedBytes += reservedBytes;
  session.updatedAt = Date.now();
  let reservationHeld = true;
  session.writing.add(index);
  try {
    await assertMediaStagingFreeSpace();
    const sizeBytes = await streamRequestBody(request, path, maxBytes);
    commitStagedBytes(reservedBytes, sizeBytes);
    reservationHeld = false;
    session.reservedBytes = Math.max(0, session.reservedBytes - reservedBytes);
    session.stagedBytes += sizeBytes;
    session.updatedAt = Date.now();
    session.items.set(index, { path, sizeBytes, ...normalized });
    return {
      receivedBytes: sizeBytes,
      receivedItems: session.items.size,
      expectedItems: session.expectedItems,
    };
  } catch (error) {
    if (reservationHeld) {
      releaseReservedBytes(reservedBytes);
      session.reservedBytes = Math.max(0, session.reservedBytes - reservedBytes);
    }
    await rm(path, { force: true }).catch(() => undefined);
    throw error;
  } finally {
    session.writing.delete(index);
  }
}

export async function stageMediaBatchItemPreview(
  accountId: string,
  uploadId: string,
  index: number,
  request: Request,
): Promise<{ previewBytes: number }> {
  const session = getSession(accountId, uploadId);
  if (session.state !== "open") throw new MediaSendUploadError("media batch is completing", 409);
  if (!Number.isSafeInteger(index) || index < 0 || index >= session.expectedItems) {
    throw new MediaSendUploadError("media batch item index out of range", 400);
  }
  const item = session.items.get(index);
  if (!item || session.writing.has(index)) {
    throw new MediaSendUploadError("media batch item must be uploaded before preview", 409);
  }
  if (item.previewPath) {
    throw new MediaSendUploadError("media batch item preview already uploaded", 409);
  }
  const path = join(session.workDir, `item-${String(index).padStart(4, "0")}-preview.jpg`);
  const previewLimit = MEDIA_SEND_MAX_PREVIEW_BYTES;
  const declaredBytes = declaredContentLength(request, previewLimit);
  const reservedBytes = declaredBytes ?? previewLimit;
  reserveStagingBytes(reservedBytes);
  session.reservedBytes += reservedBytes;
  session.updatedAt = Date.now();
  let reservationHeld = true;
  session.writing.add(index);
  try {
    await assertMediaStagingFreeSpace();
    const previewBytes = await streamRequestBody(request, path, previewLimit);
    commitStagedBytes(reservedBytes, previewBytes);
    reservationHeld = false;
    session.reservedBytes = Math.max(0, session.reservedBytes - reservedBytes);
    session.stagedBytes += previewBytes;
    session.updatedAt = Date.now();
    item.previewPath = path;
    item.previewSize = previewBytes;
    return { previewBytes };
  } catch (error) {
    if (reservationHeld) {
      releaseReservedBytes(reservedBytes);
      session.reservedBytes = Math.max(0, session.reservedBytes - reservedBytes);
    }
    await rm(path, { force: true }).catch(() => undefined);
    throw error;
  } finally {
    session.writing.delete(index);
  }
}

export function completeMediaBatchUpload(
  accountId: string,
  uploadId: string,
): { chatMid: string; items: StagedMediaSource[]; mute: boolean } {
  const session = getSession(accountId, uploadId);
  if (session.state !== "open") throw new MediaSendUploadError("media batch is completing", 409);
  if (session.writing.size > 0 || session.items.size !== session.expectedItems) {
    throw new MediaSendUploadError(
      `media batch incomplete (${session.items.size}/${session.expectedItems})`,
      400,
    );
  }
  const items: StagedMediaSource[] = [];
  for (let index = 0; index < session.expectedItems; index++) {
    const item = session.items.get(index);
    if (!item) throw new MediaSendUploadError(`media batch item ${index} missing`, 400);
    items.push(item);
  }
  session.state = "completing";
  session.updatedAt = Date.now();
  return { chatMid: session.chatMid, items, mute: session.mute };
}

export async function removeMediaBatchUpload(
  accountId: string,
  uploadId: string,
  force = false,
): Promise<void> {
  const session = getSession(accountId, uploadId);
  if (!force && (session.state === "completing" || session.writing.size > 0)) {
    throw new MediaSendUploadError("media batch is active", 409);
  }
  try {
    await rm(assertManagedWorkDir(session.workDir), {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 50,
    });
  } catch {
    session.state = "cleanup-pending";
    session.updatedAt = 0;
    return;
  }
  sessions.delete(uploadId);
  releaseStagedBytes(session.stagedBytes);
}

export function pruneStaleMediaUploads(staleAfterMs = STALE_UPLOAD_MS): Promise<void> {
  return withStagingDirectories(() => pruneStaleMediaUploadsLocked(staleAfterMs));
}

async function pruneStaleMediaUploadsLocked(staleAfterMs: number): Promise<void> {
  await mkdir(MEDIA_SEND_ROOT, { recursive: true, mode: 0o700 });
  const threshold = Date.now() - Math.max(0, staleAfterMs);
  for (const [uploadId, session] of sessions) {
    if (
      (session.state === "open" || session.state === "cleanup-pending") &&
      session.writing.size === 0 &&
      session.updatedAt < threshold
    ) {
      session.state = "cleanup-pending";
      try {
        await rm(assertManagedWorkDir(session.workDir), {
          recursive: true,
          force: true,
          maxRetries: 5,
          retryDelay: 50,
        });
      } catch {
        continue;
      }
      sessions.delete(uploadId);
      releaseStagedBytes(session.stagedBytes);
      releaseReservedBytes(session.reservedBytes);
    }
  }
  for (const [workDir, upload] of standaloneUploads) {
    // A returned standalone file remains owned until its send finishes. Only
    // retry explicit cleanup failures; age alone cannot revoke that ownership.
    if (upload.createdAt !== 0) continue;
    try {
      await rm(assertManagedWorkDir(workDir), {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 50,
      });
    } catch {
      continue;
    }
    standaloneUploads.delete(workDir);
    releaseStagedBytes(upload.bytes);
  }
  const activeDirs = new Set([
    ...[...sessions.values()].map((session) => resolve(session.workDir)),
    ...standaloneUploads.keys(),
  ]);
  const entries = await readdir(MEDIA_SEND_ROOT, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const path = assertManagedWorkDir(join(MEDIA_SEND_ROOT, entry.name));
    if (activeDirs.has(path)) continue;
    // No in-memory owner can survive a process restart. Untracked directories
    // are therefore abandoned and safe to remove immediately.
    await rm(path, { recursive: true, force: true }).catch(() => undefined);
  }
}
