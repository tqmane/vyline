import { expect, spyOn, test } from "bun:test";
import type { VylineClient } from "@vyline/protocol";
import * as manager from "../line/clientManager.js";
import {
  NOTE_CHANNEL_ID,
  NoteApiError,
  listNotes,
  uploadNoteCommentImage,
  uploadNoteMedia,
} from "./noteService.js";

function fixture() {
  const calls: Array<{ op: string; input: unknown }> = [];
  const client = {
    base: {
      profile: { mid: "u-fixture" },
      channelTokens: {
        reissue: async (channel: string, approve: unknown) => {
          calls.push({ op: `reissue:${channel}`, input: approve });
          return "fresh-note-token";
        },
      },
      timeline: {
        listPost: async () => ({ code: 0, message: "success", result: { feeds: [] } }),
        uploadNoteMedia: async () => ({ objId: "media-1", objHash: "hash-1" }),
        uploadNoteCommentImage: async () => ({ objId: "cmt-1", objHash: "hash-2" }),
      },
    },
  } as unknown as VylineClient;
  return { client, calls };
}

test("listNotes reissues channel 1341209850 once on code=401 or code=101002 and succeeds on retry", async () => {
  for (const authCode of [401, 101002]) {
    const f = fixture();
    let attempts = 0;
    (f.client.base.timeline as unknown as { listPost: () => Promise<unknown> }).listPost =
      async () => {
        attempts += 1;
        if (attempts === 1) return { code: authCode, message: "unauthorized" };
        return { code: 0, message: "success", result: { feeds: [{ id: "p1" }] } };
      };
    const res = await listNotes("fixture", f.client, "c-fixture");
    expect(attempts).toBe(2);
    expect(f.calls).toEqual([{ op: `reissue:${NOTE_CHANNEL_ID}`, input: true }]);
    expect(res).toEqual({ code: 0, message: "success", result: { feeds: [{ id: "p1" }] } });
  }
});

test("uploadNoteMedia and uploadNoteCommentImage reissue channel 1341209850 once on HTTP 401", async () => {
  const f = fixture();
  let mediaAttempts = 0;
  let commentAttempts = 0;
  (f.client.base.timeline as unknown as { uploadNoteMedia: () => Promise<unknown> }).uploadNoteMedia =
    async () => {
      mediaAttempts += 1;
      if (mediaAttempts === 1) throw new Error("Note media upload failed: HTTP 401");
      return { objId: "media-ok", objHash: "hash-ok" };
    };
  (
    f.client.base.timeline as unknown as { uploadNoteCommentImage: () => Promise<unknown> }
  ).uploadNoteCommentImage = async () => {
    commentAttempts += 1;
    if (commentAttempts === 1) throw new Error("Note media upload failed (myhome/cmt): HTTP 401");
    return { objId: "cmt-ok", objHash: "cmt-hash" };
  };

  expect(await uploadNoteMedia(f.client, "image", new Blob(["img"]))).toEqual({
    objId: "media-ok",
    objHash: "hash-ok",
  });
  expect(await uploadNoteCommentImage(f.client, new Blob(["img"]))).toEqual({
    objId: "cmt-ok",
    objHash: "cmt-hash",
  });
  expect(mediaAttempts).toBe(2);
  expect(commentAttempts).toBe(2);
  expect(f.calls).toEqual([
    { op: `reissue:${NOTE_CHANNEL_ID}`, input: true },
    { op: `reissue:${NOTE_CHANNEL_ID}`, input: true },
  ]);
});

test("persistent note 401 does not loop and BFF returns HTTP 401 with safe Japanese message", async () => {
  const f = fixture();
  let attempts = 0;
  (f.client.base.timeline as unknown as { listPost: () => Promise<unknown> }).listPost =
    async () => {
      attempts += 1;
      return { code: 401, message: "private-note-secret-token" };
    };
  await expect(listNotes("fixture", f.client, "c-fixture")).rejects.toBeInstanceOf(NoteApiError);
  expect(attempts).toBe(2);
  expect(f.calls).toEqual([{ op: `reissue:${NOTE_CHANNEL_ID}`, input: true }]);

  const spy = spyOn(manager, "getContentClient").mockResolvedValue(f.client);
  try {
    const { lineRouter } = await import("../api/line.js");
    const response = await lineRouter.request("/fixture/notes?homeId=c-fixture");
    expect(response.status).toBe(401);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    const body = await response.json();
    expect(body).toEqual({
      ok: false,
      error: "ノートの認証に失敗しました。再読み込みしてください。",
    });
    expect(JSON.stringify(body)).not.toContain("private-note-secret-token");
  } finally {
    spy.mockRestore();
  }
});

test("note operations hydrate missing base.profile via talk.getProfile", async () => {
  const f = fixture();
  (f.client.base as { profile?: unknown }).profile = undefined;
  let profileCalls = 0;
  (
    f.client.base as unknown as {
      talk?: { getProfile: () => Promise<{ mid: string }> };
    }
  ).talk = {
    getProfile: async () => {
      profileCalls += 1;
      return { mid: "u-note-hydrated" };
    },
  };
  await listNotes("fixture", f.client, "c-fixture");
  expect(profileCalls).toBe(1);
  expect(f.client.base.profile?.mid).toBe("u-note-hydrated");
  await listNotes("fixture", f.client, "c-fixture");
  expect(profileCalls).toBe(1);
});

test("unauthenticated GET /:accountId/notes returns HTTP 401 instead of HTTP 500", async () => {
  const spy = spyOn(manager, "getContentClient").mockRejectedValue(new Error("not logged in"));
  try {
    const { lineRouter } = await import("../api/line.js");
    const response = await lineRouter.request("/fixture/notes?homeId=c-fixture");
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ ok: false, error: "not logged in" });
  } finally {
    spy.mockRestore();
  }
});
