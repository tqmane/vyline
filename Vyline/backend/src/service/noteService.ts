/**
 * service/noteService.ts — LINE ノート（VOOM/Timeline）操作の BFF ロジック
 *
 * プロトコル: packages/protocol/stack/base/timeline/mod.ts (client.base.timeline)
 * homeId はユーザーホームなら u<mid>、グループノートなら g<id>。
 */

import type { VylineClient } from "@vyline/protocol";
import { childLogger } from "../logger.js";

const log = childLogger("note");

export const NOTE_CHANNEL_ID = "1341209850";

export type NoteApiErrorStatus = 400 | 401 | 403 | 404 | 429 | 502 | 503;

export class NoteApiError extends Error {
  constructor(
    readonly status: NoteApiErrorStatus,
    readonly code: number | null,
    readonly userMessage: string,
    detail?: string,
  ) {
    super(detail ?? userMessage);
    this.name = "NoteApiError";
  }
}

async function ensureNoteProfile(client: VylineClient): Promise<void> {
  if (client.base.profile?.mid) return;
  const talk = client.base.talk as
    | { getProfile?: () => Promise<typeof client.base.profile> }
    | undefined;
  if (typeof talk?.getProfile !== "function") return;
  const profile = await talk.getProfile();
  if (profile?.mid) client.base.profile = profile;
}

function noteCodeOf(value: unknown): number | null {
  if (!value || typeof value !== "object") return null;
  const raw = (value as { code?: unknown }).code;
  if (raw === undefined || raw === null || raw === "") return null;
  const num = Number(raw);
  return Number.isFinite(num) ? num : null;
}

function isNoteChannelAuthPayload(value: unknown): boolean {
  const code = noteCodeOf(value);
  return code === 401 || code === 101002;
}

function isNoteChannelAuthError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return /\bHTTP 401\b|\bcode=(?:401|101002)\b/.test(error.message);
}

function mapNoteCodeToError(rawCode: number, detail: string): NoteApiError {
  if (rawCode === 401 || rawCode === 101002) {
    return new NoteApiError(
      401,
      rawCode,
      "ノートの認証に失敗しました。再読み込みしてください。",
      detail,
    );
  }
  if (rawCode === 403) {
    return new NoteApiError(403, rawCode, "ノートの閲覧・操作権限がありません。", detail);
  }
  if (rawCode === 404) {
    return new NoteApiError(404, rawCode, "ノートが見つかりませんでした。", detail);
  }
  if (rawCode === 429) {
    return new NoteApiError(
      429,
      rawCode,
      "リクエストが多すぎます。しばらくしてから再試行してください。",
      detail,
    );
  }
  if (rawCode === 503 || rawCode === 520) {
    return new NoteApiError(
      503,
      rawCode,
      "ノートサービスが一時的に利用できません。",
      detail,
    );
  }
  if (rawCode === 400) {
    return new NoteApiError(400, rawCode, "ノートのリクエストを処理できませんでした。", detail);
  }
  return new NoteApiError(502, rawCode, "ノートの処理に失敗しました。", detail);
}

function notePayloadError(value: unknown): NoteApiError | null {
  const code = noteCodeOf(value);
  if (code === null || code === 0) return null;
  return mapNoteCodeToError(code, `Note code=${code}`);
}

function toNoteApiError(error: unknown): Error {
  if (error instanceof NoteApiError) return error;
  if (!(error instanceof Error)) return new Error(String(error));
  const match = /\bNote\b.*?(?:\bHTTP (\d{3})\b|\bcode=(\d+)\b)/.exec(error.message);
  if (!match) return error;
  const rawCode = Number(match[1] ?? match[2]);
  if (
    rawCode === 400 ||
    rawCode === 401 ||
    rawCode === 403 ||
    rawCode === 404 ||
    rawCode === 429 ||
    rawCode === 503 ||
    rawCode === 520 ||
    rawCode === 101002
  ) {
    return mapNoteCodeToError(rawCode, error.message);
  }
  return error;
}

async function withNoteChannelRetry<T>(
  client: VylineClient,
  run: () => Promise<T>,
): Promise<T> {
  await ensureNoteProfile(client);
  let first: T;
  try {
    first = await run();
  } catch (error) {
    if (!isNoteChannelAuthError(error)) throw toNoteApiError(error);
    await client.base.channelTokens.reissue(NOTE_CHANNEL_ID, true);
    try {
      const retried = await run();
      const retriedErr = notePayloadError(retried);
      if (retriedErr) throw retriedErr;
      return retried;
    } catch (retryError) {
      throw toNoteApiError(retryError);
    }
  }
  if (isNoteChannelAuthPayload(first)) {
    await client.base.channelTokens.reissue(NOTE_CHANNEL_ID, true);
    try {
      const retried = await run();
      const retriedErr = notePayloadError(retried);
      if (retriedErr) throw retriedErr;
      return retried;
    } catch (retryError) {
      throw toNoteApiError(retryError);
    }
  }
  const firstErr = notePayloadError(first);
  if (firstErr) throw firstErr;
  return first;
}

export type NoteContentInput = {
  text?: string;
  sharedPostId?: string;
  stickerIds?: string[];
  stickerPackageIds?: string[];
  mediaObjectIds?: string[];
  mediaObjectTypes?: string[];
  textSizeMode?: "AUTO" | "NORMAL";
  backgroundColor?: string;
  textAnimation?: "NONE" | "SLIDE" | "ZOOM" | "BUZZ" | "BOUNCE" | "BLINK";
  contents?: Record<string, unknown>;
  postInfo?: Record<string, unknown>;
};

export async function listNotes(
  accountId: string,
  client: VylineClient,
  homeId: string,
): Promise<unknown> {
  return await withNoteChannelRetry(client, () =>
    client.base.timeline.listPost({ homeId, sourceType: "GROUPHOME" }),
  );
}

export async function getGroupHomeUpdates(
  client: VylineClient,
  revision: number,
): Promise<unknown> {
  return await withNoteChannelRetry(client, () =>
    client.base.timeline.getGroupHomeUpdates(revision),
  );
}

export async function createNote(
  accountId: string,
  client: VylineClient,
  homeId: string,
  input: NoteContentInput,
): Promise<unknown> {
  const res = await withNoteChannelRetry(client, () =>
    client.base.timeline.createPost({
      homeId,
      ...input,
      readPermissionType: "ALL",
      sourceType: "GROUPHOME",
    }),
  );
  log.info({ accountId, homeId }, "note created");
  return res;
}

export async function getNote(
  accountId: string,
  client: VylineClient,
  homeId: string,
  postId: string,
): Promise<unknown> {
  return await withNoteChannelRetry(client, () =>
    client.base.timeline.getPost({ homeId, postId }),
  );
}

export async function deleteNote(
  accountId: string,
  client: VylineClient,
  homeId: string,
  postId: string,
): Promise<unknown> {
  const res = await withNoteChannelRetry(client, () =>
    client.base.timeline.deletePost({ homeId, postId }),
  );
  log.info({ accountId, homeId, postId }, "note deleted");
  return res;
}

export async function shareNoteToChat(
  accountId: string,
  client: VylineClient,
  homeId: string,
  postId: string,
): Promise<unknown> {
  const res = await withNoteChannelRetry(client, () =>
    client.base.timeline.sharePost({ postId, homeId }),
  );
  log.info({ accountId, homeId, postId }, "note shared");
  return res;
}

export async function updateNote(
  client: VylineClient,
  homeId: string,
  postId: string,
  input: NoteContentInput,
): Promise<unknown> {
  return await withNoteChannelRetry(client, () =>
    client.base.timeline.updatePost({ ...input, homeId, postId }),
  );
}

export async function likeNote(
  client: VylineClient,
  homeId: string,
  postId: string,
  likeType?: "1001" | "1002" | "1003" | "1004" | "1005" | "1006",
): Promise<unknown> {
  return await withNoteChannelRetry(client, () =>
    client.base.timeline.likePost({
      contentId: postId,
      homeId,
      ...(likeType ? { likeType } : {}),
    }),
  );
}

export async function unlikeNote(
  client: VylineClient,
  homeId: string,
  postId: string,
): Promise<unknown> {
  return await withNoteChannelRetry(client, () =>
    client.base.timeline.unlikePost({ contentId: postId, homeId }),
  );
}

export async function getNoteLike(
  client: VylineClient,
  homeId: string,
  postId: string,
): Promise<unknown> {
  return await withNoteChannelRetry(client, () =>
    client.base.timeline.getLike({ contentId: postId, homeId }),
  );
}

export async function listNoteLikes(
  client: VylineClient,
  homeId: string,
  postId: string,
): Promise<unknown> {
  return await withNoteChannelRetry(client, () =>
    client.base.timeline.listLikes({ contentId: postId, homeId }),
  );
}

export async function commentNote(
  client: VylineClient,
  homeId: string,
  postId: string,
  commentText: string,
  contentsList?: unknown[],
): Promise<unknown> {
  return await withNoteChannelRetry(client, () =>
    client.base.timeline.createComment({
      contentId: postId,
      homeId,
      commentText,
      ...(contentsList ? { contentsList } : {}),
    }),
  );
}

export async function uploadNoteMedia(
  client: VylineClient,
  type: "image" | "video",
  data: Blob,
): Promise<{ objId: string; objHash: string }> {
  return await withNoteChannelRetry(client, () =>
    client.base.timeline.uploadNoteMedia(type, data),
  );
}

export async function uploadNoteCommentImage(
  client: VylineClient,
  data: Blob,
): Promise<{ objId: string; objHash: string }> {
  return await withNoteChannelRetry(client, () =>
    client.base.timeline.uploadNoteCommentImage(data),
  );
}
