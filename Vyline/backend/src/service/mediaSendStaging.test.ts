import { expect, spyOn, test } from "bun:test";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Path constants and lineService are process-wide. Isolate the binary-route tests
// and let the parent remove the fixture after every SQLite/file handle has closed.
if (process.env.VYLINE_MEDIA_SEND_TEST_CHILD !== "1") {
  test("binary media send staging and BFF routes in an isolated process", async () => {
    const root = await fs.mkdtemp(join(tmpdir(), "vyline-media-send-test-"));
    try {
      const child = Bun.spawn([process.execPath, "test", fileURLToPath(import.meta.url)], {
        env: {
          ...process.env,
          VYLINE_MEDIA_SEND_TEST_CHILD: "1",
          VYLINE_MEDIA_SEND_TEST_ROOT: root,
        },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, code] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited,
      ]);
      if (code !== 0) throw new Error(`${stdout}\n${stderr}`);
      expect(code).toBe(0);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
} else {
  const root = process.env.VYLINE_MEDIA_SEND_TEST_ROOT!;
  process.env.VYLINE_DATA_DIR = join(root, "data");
  process.env.VYLINE_STORAGE_DIR = join(root, "storage");
  process.env.VYLINE_MEDIA_STORAGE_DIR = join(root, "storage", "saved-media");
  process.env.VYLINE_MEDIA_INDEX_PATH = join(root, "storage", "media-index.sqlite");

  const staging = await import("./mediaSendStaging.js");
  test("new uploads wait until a paused orphan sweep has finished", async () => {
    await fs.mkdir(join(process.env.VYLINE_DATA_DIR!, "tmp", "media-send"), { recursive: true });
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const read = fs.readdir;
    let reads = 0;
    const mkdir = spyOn(fs, "mkdir").mockResolvedValue(undefined);
    const readdir = spyOn(fs, "readdir").mockImplementation((async (...args: Parameters<typeof fs.readdir>) => {
      if (++reads === 1) { entered.resolve(); await release.promise; }
      return read(...args);
    }) as typeof fs.readdir);
    const sweep = staging.pruneStaleMediaUploads();
    await entered.promise;
    const creating = staging.createMediaBatchUpload("race", "chat", 1);
    try {
      await new Promise(resolve => setImmediate(resolve));
      expect(reads).toBe(1);
    } finally {
      release.resolve(); await sweep;
      const batch = await creating;
      readdir.mockRestore(); mkdir.mockRestore();
      try {
        const result = await staging.stageMediaBatchItem("race", batch.uploadId, 0,
          new Request("http://localhost/upload", { method: "POST", body: Uint8Array.of(1) }), {});
        expect(result.receivedBytes).toBe(1);
      } finally { await staging.removeMediaBatchUpload("race", batch.uploadId); }
    }
  });
  test("preserves measured duration and rejects invalid upload metadata", async () => {
    const request = () => new Request("http://localhost/upload", { method: "POST", body: new Uint8Array([1]) });
    for (const durationMs of [Number.NaN, Number.POSITIVE_INFINITY, -1, 0, 1.5, 86_400_001]) {
      await expect(staging.stageStandaloneMediaUpload(request(), { mediaType: "audio", durationMs })).rejects.toThrow("invalid media duration");
    }
    const upload = await staging.stageStandaloneMediaUpload(request(), { mediaType: "audio", durationMs: 3750 });
    expect(upload.durationMs).toBe(3750);
    await staging.removeStandaloneMediaUpload(upload);
  });


  test("streams request chunks to a managed file and removes it explicitly", async () => {
    const chunks = [Uint8Array.from([1, 2]), Uint8Array.from([3, 4, 5])];
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        const next = chunks.shift();
        if (next) controller.enqueue(next);
        else controller.close();
      },
    });
    const upload = await staging.stageStandaloneMediaUpload(
      new Request("http://localhost/upload", { method: "POST", body }),
      { mimeType: "application/octet-stream", filename: "stream.bin", mediaType: "file" },
    );
    expect(upload.path.startsWith(process.env.VYLINE_DATA_DIR!)).toBe(true);
    expect(upload.sizeBytes).toBe(5);
    expect(new Uint8Array(await Bun.file(upload.path).arrayBuffer())).toEqual(
      Uint8Array.from([1, 2, 3, 4, 5]),
    );
    await staging.removeStandaloneMediaUpload(upload);
    expect(await fs.stat(upload.path).catch(() => null)).toBeNull();
  });

  test("accepts large streamed videos (30 MiB+) without an artificial 11 MB cap and enforces explicit limits", async () => {
    const targetBytes = 32 * 1024 * 1024;
    const chunkSize = 1024 * 1024;
    let emitted = 0;
    const largeBody = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (emitted >= targetBytes) {
          controller.close();
          return;
        }
        controller.enqueue(new Uint8Array(chunkSize));
        emitted += chunkSize;
      },
    });
    const upload = await staging.stageStandaloneMediaUpload(
      new Request("http://localhost/upload", { method: "POST", body: largeBody }),
      { mimeType: "video/mp4", filename: "large-32mb.mp4", mediaType: "video" },
    );
    expect(upload.sizeBytes).toBe(targetBytes);
    await staging.removeStandaloneMediaUpload(upload);

    // Explicit maxBytes limit is still enforced with HTTP 413.
    let explicitEmitted = 0;
    const boundedBody = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (explicitEmitted > 4096) {
          controller.close();
          return;
        }
        controller.enqueue(new Uint8Array(2048));
        explicitEmitted += 2048;
      },
    });
    await expect(
      staging.stageStandaloneMediaUpload(
        new Request("http://localhost/upload", { method: "POST", body: boundedBody }),
        {},
        3000,
      ),
    ).rejects.toMatchObject({ status: 413 });
  });

  test("bounds active batch sessions and reclaims abandoned staging", async () => {
    const uploadIds: string[] = [];
    for (let index = 0; index < 16; index++) {
      const upload = await staging.createMediaBatchUpload("account", `chat-${index}`, 1);
      uploadIds.push(upload.uploadId);
    }
    await expect(staging.createMediaBatchUpload("account", "overflow", 1)).rejects.toMatchObject({
      status: 409,
    });
    for (const uploadId of uploadIds) {
      await staging.removeMediaBatchUpload("account", uploadId);
    }

    const abandoned = await staging.createMediaBatchUpload("account", "abandoned", 1);
    await Bun.sleep(2);
    await staging.pruneStaleMediaUploads(0);
    await expect(
      staging.stageMediaBatchItem(
        "account",
        abandoned.uploadId,
        0,
        new Request("http://localhost/upload", {
          method: "POST",
          body: Uint8Array.of(1),
        }),
        {},
      ),
    ).rejects.toMatchObject({ status: 404 });
  });

  test("allows concurrent batch item PUTs without an artificial 128 MiB batch cap", async () => {
    const batch = await staging.createMediaBatchUpload("parallel-account", "parallel-chat", 13);
    let releaseBodies!: () => void;
    const bodyGate = new Promise<void>((resolve) => {
      releaseBodies = resolve;
    });
    const uploads = Array.from({ length: 13 }, (_, index) => {
      let sent = false;
      const body = new ReadableStream<Uint8Array>({
        async pull(controller) {
          await bodyGate;
          if (sent) controller.close();
          else {
            sent = true;
            controller.enqueue(Uint8Array.of(index));
          }
        },
      });
      return staging.stageMediaBatchItem(
        "parallel-account",
        batch.uploadId,
        index,
        new Request("http://localhost/upload", { method: "POST", body }),
        {},
      );
    });
    const settledPromise = Promise.allSettled(uploads);
    await Bun.sleep(100);
    releaseBodies();
    const settled = await settledPromise;
    expect(settled.filter((result) => result.status === "fulfilled")).toHaveLength(13);
    await staging.removeMediaBatchUpload("parallel-account", batch.uploadId, true);
  });

  test("single and batch BFF routes pass disk paths to the service and clean them", async () => {
    const lineService = await import("./lineService.js");
    const clientManager = await import("../line/clientManager.js");
    const noteService = await import("./noteService.js");
    const albumService = await import("./albumService.js");
    let singlePath = "";
    const singleSpy = spyOn(lineService, "sendMedia").mockImplementation(
      async (_accountId, _chatMid, source, options) => {
        singlePath = source.path;
        expect(options).toMatchObject({
          mimeType: "image/png",
          filename: "写真.png",
          mediaType: "image",
          mute: true,
        });
        expect(new Uint8Array(await Bun.file(source.path).arrayBuffer())).toEqual(
          Uint8Array.from([10, 11, 12]),
        );
      },
    );
    let batchPaths: string[] = [];
    let partialBatchPaths: string[] = [];
    const batchSpy = spyOn(lineService, "sendMediaBatch").mockImplementation(
      async (_accountId, chatMid, items, options) => {
        if (chatMid === "c-batch") {
          expect(options?.mute).toBe(true);
          batchPaths = items.map((item) => item.path);
          expect(
            await Promise.all(
              items.map(async (item) => new Uint8Array(await Bun.file(item.path).arrayBuffer())),
            ),
          ).toEqual([Uint8Array.from([1, 2]), Uint8Array.from([3, 4, 5])]);
          return { count: items.length, messageIds: items.map((_, index) => `confirmed-${index}`) };
        }
        expect(chatMid).toBe("c-partial");
        expect(options?.mute).toBe(false);
        partialBatchPaths = items.map((item) => item.path);
        return { count: 1, messageIds: items.map((_, index) => index === 0 ? "confirmed-first" : null) };
      },
    );
    const contentClientSpy = spyOn(clientManager, "getContentClient").mockImplementation(
      async () => ({}) as never,
    );
    const ancillaryPaths: string[] = [];
    const noteSpy = spyOn(noteService, "uploadNoteMedia").mockImplementation(
      async (_client, type, data) => {
        expect(type).toBe("video");
        expect(data.type).toBe("video/mp4");
        expect(data.size).toBe(4);
        ancillaryPaths.push((data as File).name);
        return { objId: "note-object", objHash: "note-hash" };
      },
    );
    const albumSpy = spyOn(albumService, "uploadAlbumMedia").mockImplementation(
      async (_client, _albumId, input) => {
        expect(input.data.type).toBe("image/jpeg");
        expect(input.data.size).toBe(3);
        ancillaryPaths.push((input.data as File).name);
        return { oid: "album-object" };
      },
    );
    const { lineRouter } = await import("../api/line.js");

    const single = await lineRouter.request("http://localhost/account/send-media", {
      method: "POST",
      headers: {
        "Content-Type": "image/png",
        "X-Vyline-Chat-Mid": "c-single",
        "X-Vyline-Media-Filename": encodeURIComponent("写真.png"),
        "X-Vyline-Media-Type": "image",
        "X-Vyline-Media-Mute": "true",
      },
      body: Uint8Array.from([10, 11, 12]),
    });
    expect(single.status).toBe(200);
    expect(await single.json()).toEqual({ ok: true });
    expect(singleSpy).toHaveBeenCalledTimes(1);
    expect(await fs.stat(singlePath).catch(() => null)).toBeNull();

    const started = await lineRouter.request("http://localhost/account/send-media-batch/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chatMid: "c-batch", itemCount: 2, mute: true }),
    });
    const startBody = (await started.json()) as { ok: boolean; uploadId: string };
    expect(startBody.ok).toBe(true);
    for (const [index, bytes] of [Uint8Array.from([1, 2]), Uint8Array.from([3, 4, 5])].entries()) {
      const uploaded = await lineRouter.request(
        `http://localhost/account/send-media-batch/${startBody.uploadId}/items/${index}`,
        {
          method: "POST",
          headers: {
            "Content-Type": "image/jpeg",
            "X-Vyline-Media-Filename": encodeURIComponent(`image-${index}.jpg`),
            "X-Vyline-Media-Type": "image",
          },
          body: bytes,
        },
      );
      expect(uploaded.status).toBe(200);
    }
    const completed = await lineRouter.request(
      `http://localhost/account/send-media-batch/${startBody.uploadId}/complete`,
      { method: "POST" },
    );
    expect(completed.status).toBe(200);
    expect(await completed.json()).toEqual({ ok: true, count: 2, messageIds: ["confirmed-0", "confirmed-1"] });
    expect(batchSpy).toHaveBeenCalledTimes(1);
    for (const path of batchPaths) expect(await fs.stat(path).catch(() => null)).toBeNull();

    const partialStarted = await lineRouter.request(
      "http://localhost/account/send-media-batch/start",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatMid: "c-partial", itemCount: 2 }),
      },
    );
    const partialStartBody = (await partialStarted.json()) as { ok: boolean; uploadId: string };
    expect(partialStartBody.ok).toBe(true);
    for (const [index, bytes] of [Uint8Array.of(6), Uint8Array.of(7)].entries()) {
      const uploaded = await lineRouter.request(
        `http://localhost/account/send-media-batch/${partialStartBody.uploadId}/items/${index}`,
        {
          method: "POST",
          headers: {
            "Content-Type": "image/jpeg",
            "X-Vyline-Media-Filename": encodeURIComponent(`partial-${index}.jpg`),
            "X-Vyline-Media-Type": "image",
          },
          body: bytes,
        },
      );
      expect(uploaded.status).toBe(200);
    }
    const partialCompleted = await lineRouter.request(
      `http://localhost/account/send-media-batch/${partialStartBody.uploadId}/complete`,
      { method: "POST" },
    );
    expect(partialCompleted.status).toBe(200);
    expect(await partialCompleted.json()).toEqual({
      ok: false,
      count: 1,
      messageIds: ["confirmed-first", null],
      error: "LINE履歴で確認できた送信は 1/2 件です",
    });
    expect(batchSpy).toHaveBeenCalledTimes(2);
    for (const path of partialBatchPaths) expect(await fs.stat(path).catch(() => null)).toBeNull();

    const note = await lineRouter.request("http://localhost/account/notes/media/video", {
      method: "POST",
      headers: { "Content-Type": "video/mp4" },
      body: Uint8Array.from([21, 22, 23, 24]),
    });
    expect(note.status).toBe(200);
    expect(await note.json()).toEqual({ objId: "note-object", objHash: "note-hash" });

    const album = await lineRouter.request(
      "http://localhost/account/albums/album-id/media?chatId=c-album",
      {
        method: "POST",
        headers: { "Content-Type": "image/jpeg" },
        body: Uint8Array.from([31, 32, 33]),
      },
    );
    expect(album.status).toBe(200);
    expect(await album.json()).toEqual({ oid: "album-object" });
    expect(noteSpy).toHaveBeenCalledTimes(1);
    expect(albumSpy).toHaveBeenCalledTimes(1);
    for (const path of ancillaryPaths) expect(await fs.stat(path).catch(() => null)).toBeNull();

    for (const invalidMute of ["true", "false", 1, null]) {
      const invalid = await lineRouter.request("http://localhost/account/send-media-batch/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatMid: "c-batch", itemCount: 1, mute: invalidMute }),
      });
      expect(invalid.status).toBe(400);
    }
    const invalidHeader = await lineRouter.request("http://localhost/account/send-media", {
      method: "POST",
      headers: { "X-Vyline-Chat-Mid": "c-single", "X-Vyline-Media-Mute": "1" },
      body: Uint8Array.of(1),
    });
    expect(invalidHeader.status).toBe(400);
    expect(singleSpy).toHaveBeenCalledTimes(1);

    singleSpy.mockRestore();
    batchSpy.mockRestore();
    contentClientSpy.mockRestore();
    noteSpy.mockRestore();
    albumSpy.mockRestore();
  });
}
