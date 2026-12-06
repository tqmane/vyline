import type { VylineClient } from "@vyline/protocol";

type AlbumClient = {
  list(options: {
    chatId: string;
    cursor?: string;
    orderBy?: string;
    include?: string;
  }): Promise<unknown>;
  preview(options: {
    chatId: string;
    pageSize?: number;
    thumbnailCount?: number;
    viewType?: string;
  }): Promise<unknown>;
  create(options: {
    chatId: string;
    title: string;
    modifyDuplicateTitle?: boolean;
  }): Promise<unknown>;
  update(options: { chatId: string; albumId: string; title: string }): Promise<unknown>;
  delete(options: { chatId: string; albumId: string }): Promise<unknown>;
  share(options: { chatId: string; albumId: string }): Promise<unknown>;
  photos(options: {
    chatId: string;
    albumId: string;
    cursor?: string;
    pageSize?: number;
    orderBy?: string;
    include?: string;
    filterType?: string;
    targetUser?: string;
  }): Promise<unknown>;
  addPhotos(options: {
    chatId: string;
    albumId: string;
    photos: Array<{
      obsResourceId: { oid: string; sid?: string; svc?: string };
      width: number;
      height: number;
      shotTime?: number;
      resourceType?: string;
    }>;
  }): Promise<unknown>;
  deletePhotos(options: { chatId: string; albumId: string; photoIds: string[] }): Promise<unknown>;
  upload(options: {
    chatId: string;
    albumId: string;
    oid: string;
    data: Blob;
    contentType?: string;
  }): Promise<{ oid: string }>;
  download(options: {
    chatId: string;
    albumId: string;
    oid: string;
    mediaType?: "image" | "video";
  }): Promise<Response>;
};

export const ALBUM_CHANNEL_ID = "1375220249";

export type AlbumApiErrorStatus = 400 | 401 | 403 | 404 | 429 | 502 | 503;

export class AlbumApiError extends Error {
  constructor(
    readonly status: AlbumApiErrorStatus,
    readonly code: number | null,
    readonly userMessage: string,
    detail?: string,
  ) {
    super(detail ?? userMessage);
    this.name = "AlbumApiError";
  }
}

const STRIPPED_OBS_HEADERS = new Set(["host", "accept", "content-type", "x-lhm"]);

function albumObsBaseHeaders(
  client: VylineClient,
  method: "GET" | "POST",
): Record<string, string> {
  const raw = client.base.request.getHeader(method);
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (STRIPPED_OBS_HEADERS.has(key.toLowerCase())) continue;
    out[key] = value;
  }
  return out;
}

async function ensureAlbumProfile(client: VylineClient): Promise<void> {
  if (client.base.profile?.mid) return;
  const talk = client.base.talk as
    | { getProfile?: () => Promise<typeof client.base.profile> }
    | undefined;
  if (typeof talk?.getProfile !== "function") return;
  const profile = await talk.getProfile();
  if (profile?.mid) client.base.profile = profile;
}

function isAlbumChannelAuthError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return /\bHTTP 401\b|\bcode=(?:401|101002)\b/.test(error.message);
}

function isAlbumChannelAuthPayload(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const code = (value as { code?: unknown }).code;
  return code === 401 || code === 101002;
}

function toAlbumApiError(error: unknown): Error {
  if (error instanceof AlbumApiError || error instanceof AlbumMediaError) return error;
  if (!(error instanceof Error)) return new Error(String(error));
  const match = /\bAlbum\b.*?(?:\bHTTP (\d{3})\b|\bcode=(\d+)\b)/.exec(error.message);
  if (!match) return error;
  const rawCode = Number(match[1] ?? match[2]);
  if (rawCode === 401 || rawCode === 101002) {
    return new AlbumApiError(
      401,
      rawCode,
      "アルバムの認証に失敗しました。再読み込みしてください。",
      error.message,
    );
  }
  if (rawCode === 403) {
    return new AlbumApiError(403, rawCode, "アルバムの閲覧・操作権限がありません。", error.message);
  }
  if (rawCode === 404) {
    return new AlbumApiError(404, rawCode, "アルバムが見つかりませんでした。", error.message);
  }
  if (rawCode === 429) {
    return new AlbumApiError(
      429,
      rawCode,
      "リクエストが多すぎます。しばらくしてから再試行してください。",
      error.message,
    );
  }
  if (rawCode === 503 || rawCode === 520) {
    return new AlbumApiError(
      503,
      rawCode,
      "アルバムサービスが一時的に利用できません。",
      error.message,
    );
  }
  if (rawCode === 400) {
    return new AlbumApiError(
      400,
      rawCode,
      "アルバムのリクエストを処理できませんでした。",
      error.message,
    );
  }
  return error;
}

async function withAlbumChannelRetry<T>(
  client: VylineClient,
  run: () => Promise<T>,
): Promise<T> {
  await ensureAlbumProfile(client);
  let first: T;
  try {
    first = await run();
  } catch (error) {
    if (!isAlbumChannelAuthError(error)) throw toAlbumApiError(error);
    await client.base.channelTokens.reissue(ALBUM_CHANNEL_ID, true);
    try {
      const retried = await run();
      if (isAlbumChannelAuthPayload(retried)) {
        const code = Number((retried as { code?: unknown }).code ?? 401);
        throw new AlbumApiError(
          401,
          code,
          "アルバムの認証に失敗しました。再読み込みしてください。",
          `Album code=${code}`,
        );
      }
      return retried;
    } catch (retryError) {
      throw toAlbumApiError(retryError);
    }
  }
  if (!isAlbumChannelAuthPayload(first)) return first;
  await client.base.channelTokens.reissue(ALBUM_CHANNEL_ID, true);
  try {
    const retried = await run();
    if (isAlbumChannelAuthPayload(retried)) {
      const code = Number((retried as { code?: unknown }).code ?? 401);
      throw new AlbumApiError(
        401,
        code,
        "アルバムの認証に失敗しました。再読み込みしてください。",
        `Album code=${code}`,
      );
    }
    return retried;
  } catch (retryError) {
    throw toAlbumApiError(retryError);
  }
}

const albumClient = (client: VylineClient) =>
  (client.base as typeof client.base & { album: AlbumClient }).album;

export function listAlbums(
  client: VylineClient,
  query: { chatId: string; cursor?: string; orderBy?: string; include?: string },
) {
  if (!query.chatId) throw new Error("chatId required");
  return withAlbumChannelRetry(client, () => albumClient(client).list(query));
}

export function previewAlbums(
  client: VylineClient,
  query: { chatId: string; pageSize?: string; thumbnailCount?: string; viewType?: string },
) {
  return withAlbumChannelRetry(client, () =>
    albumClient(client).preview({
      chatId: query.chatId,
      ...(query.pageSize ? { pageSize: Number(query.pageSize) } : {}),
      ...(query.thumbnailCount ? { thumbnailCount: Number(query.thumbnailCount) } : {}),
      ...(query.viewType ? { viewType: query.viewType } : {}),
    }),
  );
}

export function createAlbum(
  client: VylineClient,
  input: { chatId: string; title: string; modifyDuplicateTitle?: boolean },
) {
  return withAlbumChannelRetry(client, () => albumClient(client).create(input));
}

export function updateAlbum(
  client: VylineClient,
  albumId: string,
  input: { chatId: string; title: string },
) {
  return withAlbumChannelRetry(client, () => albumClient(client).update({ albumId, ...input }));
}

export function deleteAlbum(client: VylineClient, albumId: string, chatId: string) {
  return withAlbumChannelRetry(client, () => albumClient(client).delete({ albumId, chatId }));
}

export function shareAlbum(client: VylineClient, albumId: string, chatId: string) {
  return withAlbumChannelRetry(client, () => albumClient(client).share({ albumId, chatId }));
}

export function listAlbumPhotos(
  client: VylineClient,
  albumId: string,
  query: {
    chatId: string;
    cursor?: string;
    pageSize?: string;
    orderBy?: string;
    include?: string;
    filterType?: string;
    targetUser?: string;
  },
) {
  if (!query.chatId || !albumId) throw new Error("chatId and albumId required");
  if (query.pageSize !== undefined && (!Number.isInteger(Number(query.pageSize)) || Number(query.pageSize) < 1 || Number(query.pageSize) > 100)) throw new Error("invalid pageSize");
  return withAlbumChannelRetry(client, () =>
    albumClient(client).photos({
      chatId: query.chatId,
      albumId,
      ...(query.cursor !== undefined ? { cursor: query.cursor } : {}),
      ...(query.pageSize !== undefined ? { pageSize: Number(query.pageSize) } : {}),
      ...(query.orderBy !== undefined ? { orderBy: query.orderBy } : {}),
      ...(query.include !== undefined ? { include: query.include } : {}),
      ...(query.filterType !== undefined ? { filterType: query.filterType } : {}),
      ...(query.targetUser !== undefined ? { targetUser: query.targetUser } : {}),
    }),
  );
}

export function addAlbumPhotos(
  client: VylineClient,
  albumId: string,
  input: Parameters<AlbumClient["addPhotos"]>[0],
) {
  return withAlbumChannelRetry(client, () => albumClient(client).addPhotos({ ...input, albumId }));
}

export function deleteAlbumPhotos(
  client: VylineClient,
  albumId: string,
  chatId: string,
  photoIds: string[],
) {
  return withAlbumChannelRetry(client, () =>
    albumClient(client).deletePhotos({ albumId, chatId, photoIds }),
  );
}

export async function uploadAlbumMedia(
  client: VylineClient,
  albumId: string,
  input: { chatId: string; data: Blob; oid?: string; contentType?: string },
): Promise<{ oid: string }> {
  const now = new Date();
  const yy = String(now.getUTCFullYear()).slice(-2);
  const mm = String(now.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(now.getUTCDate()).padStart(2, "0");
  const hh = String(now.getUTCHours()).padStart(2, "0");
  const oid = input.oid ?? `${crypto.randomUUID().replaceAll("-", "")}.${yy}${mm}${dd}${hh}`;
  const params = {
    ver: "2.0",
    type: "image",
    name: `${oid}.jpeg`,
  };
  const url = `https://obs-jp.line-apps.com/r/album/a/${encodeURIComponent(oid)}`;
  const invoke = (token: string) =>
    client.base.fetch(url, {
      method: "POST",
      headers: {
        ...albumObsBaseHeaders(client, "POST"),
        "X-Line-ChannelToken": token,
        "X-Line-Mid": input.chatId,
        "X-Line-Album": String(albumId),
        "Upload-Draft-Interop-Version": "6",
        "Upload-Complete": "?1",
        "content-type": "application/octet-stream",
        "content-length": String(input.data.size),
        "x-obs-params": Buffer.from(JSON.stringify(params)).toString("base64"),
      },
      body: input.data,
    });
  let response = await invoke(
    await client.base.channelTokens.get(ALBUM_CHANNEL_ID, { approve: true }),
  );
  if (response.status === 401 || response.headers.get("x-lc") === "401") {
    await response.body?.cancel();
    response = await invoke(await client.base.channelTokens.reissue(ALBUM_CHANNEL_ID, true));
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw toAlbumApiError(new Error(`Album upload ${oid} HTTP ${response.status}`));
  }
  const assignedOid = response.headers.get("x-obs-oid") ?? oid;
  await response.body?.cancel();
  return { oid: assignedOid };
}

export class AlbumMediaError extends Error {
  constructor(readonly status: number, readonly retryAfter: string | null) {
    super(`Album media HTTP ${status}`);
    this.name = "AlbumMediaError";
  }
}

export async function downloadAlbumMedia(
  client: VylineClient,
  albumId: string,
  options: { chatId: string; oid: string; mediaType?: "image" | "video"; sid?: string; full?: boolean; signal?: AbortSignal; range?: string },
) {
  if (!options.chatId || !albumId || !options.oid) throw new Error("chatId, albumId and oid required");
  const sid = options.sid ?? (options.mediaType === "video" ? "v" : "a");
  if (!["a", "o", "v"].includes(sid)) throw new Error("invalid album resource sid");
  // Android b30/p builds OBS /r/{svc}/{sid}/{oid}/{optional tid}; channel/chat/album headers stay on the server.
  const suffix = options.full || sid === "v" ? "" : "/m1200";
  const url = `https://obs-jp.line-apps.com/r/album/${sid}/${encodeURIComponent(options.oid)}${suffix}`;
  const invoke = (token: string) => client.base.fetch(url, {
    method: "GET", ...(options.signal ? { signal: options.signal } : {}),
    headers: { ...albumObsBaseHeaders(client, "GET"), "X-Line-ChannelToken": token, "X-Line-Mid": options.chatId, "X-Line-Album": albumId, ...(options.range ? { Range: options.range } : {}) },
  });
  let response = await invoke(await client.base.channelTokens.get(ALBUM_CHANNEL_ID, { approve: true }));
  if (response.status === 401 || response.headers.get("x-lc") === "401") {
    await response.body?.cancel();
    response = await invoke(await client.base.channelTokens.reissue(ALBUM_CHANNEL_ID, true));
  }
  if (!response.ok && response.status !== 416) {
    await response.body?.cancel();
    throw new AlbumMediaError(response.status, response.headers.get("Retry-After"));
  }
  return response;
}
