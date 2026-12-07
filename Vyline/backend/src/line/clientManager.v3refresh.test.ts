import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import * as protocol from "@vyline/protocol";
import { InternalError } from "@vyline/protocol/stack/base";
import { MemoryStorage } from "@vyline/protocol/stack/storage";
import * as lineService from "../service/lineService.js";
import * as tokenStore from "../storage/tokenStore.js";
import * as profileBridge from "../vyline/profileBridge.js";
import * as clientManager from "./clientManager.js";
import * as pluginManager from "./pluginManager.js";

const SYNTHETIC_V3_TOKEN =
  "eyJhbGciOiJIUzI1NiJ9.eyJ2ZXIiOjMsInNjcCI6WyJ0YWxrIl0sImlhdCI6MTcwMDAwMDAwMH0.synthetic-v3";
const SYNTHETIC_ROTATED_TOKEN =
  "eyJhbGciOiJIUzI1NiJ9.eyJ2ZXIiOjMsInNjcCI6WyJ0YWxrIl0sImlhdCI6MTcwMDAwOTk5OX0.synthetic-v3-new";
const SYNTHETIC_REFRESH_TOKEN =
  "eyJhbGciOiJIUzI1NiJ9.eyJ2ZXIiOjMsInNjcCI6WyJyZWZyZXNoIl19.synthetic-refresh";

const activeAccountIds = new Set<string>();
let previousTalkListen: string | undefined;

async function loadTestProfile(): Promise<protocol.DesktopProfile> {
  return (await Bun.file(
    new URL("../../../packages/protocol/data/desktop-profile.fallback.json", import.meta.url),
  ).json()) as protocol.DesktopProfile;
}

function makeReadyClient(
  device: "ANDROIDSECONDARY" | "IOSIPAD",
  authToken: string,
  storage: MemoryStorage,
  mid = "u00000000000000000000000000000010",
): protocol.Client {
  const base = new protocol.BaseClient({ device, storage });
  base.authToken = authToken;
  base.profile = { mid, displayName: "Test User" } as never;
  return new protocol.Client(base);
}

async function flushMicrotasks(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 25));
}

beforeEach(() => {
  previousTalkListen = process.env.VYLINE_TALK_LISTEN;
  process.env.VYLINE_TALK_LISTEN = "0";
});

afterEach(() => {
  for (const accountId of activeAccountIds) {
    clientManager.removeClient(accountId);
  }
  activeAccountIds.clear();
  mock.restore();
  if (previousTalkListen === undefined) {
    Reflect.deleteProperty(process.env, "VYLINE_TALK_LISTEN");
  } else {
    process.env.VYLINE_TALK_LISTEN = previousTalkListen;
  }
});

describe("clientManager V3 auto-refresh and token persistence", () => {
  test("persists rotated token immediately on update:authtoken and stops after removeClient", async () => {
    const accountId = "test-v3-immediate-persist";
    activeAccountIds.add(accountId);
    const storage = new MemoryStorage();
    const client = makeReadyClient("ANDROIDSECONDARY", SYNTHETIC_V3_TOKEN, storage);

    spyOn(profileBridge, "getVylineProfile").mockReturnValue(await loadTestProfile());
    spyOn(protocol, "loginWithToken").mockResolvedValue(client);
    const saveToken = spyOn(tokenStore, "saveToken").mockResolvedValue(undefined);
    spyOn(tokenStore, "updateSessionMeta").mockResolvedValue(undefined);
    spyOn(lineService, "warmLineCache").mockResolvedValue(undefined);
    spyOn(pluginManager, "restoreEnabledPlugins").mockResolvedValue(undefined);

    await clientManager.loginWithAuthToken(accountId, SYNTHETIC_V3_TOKEN, "ANDROIDSECONDARY");
    await flushMicrotasks();
    saveToken.mockClear();

    client.base.authToken = SYNTHETIC_ROTATED_TOKEN;
    client.base.emit("update:authtoken", SYNTHETIC_ROTATED_TOKEN);
    await flushMicrotasks();

    expect(saveToken).toHaveBeenCalledTimes(1);
    expect(saveToken.mock.calls[0]?.[0]).toBe(accountId);
    expect(saveToken.mock.calls[0]?.[1]).toBe(SYNTHETIC_ROTATED_TOKEN);

    saveToken.mockClear();
    clientManager.removeClient(accountId);
    client.base.emit("update:authtoken", `${SYNTHETIC_ROTATED_TOKEN}-after-remove`);
    await flushMicrotasks();

    expect(saveToken).not.toHaveBeenCalled();
  });

  test("proactively refreshes when expire is within 30 minutes and persists rotated token", async () => {
    const accountId = "test-v3-proactive-refresh";
    activeAccountIds.add(accountId);
    const storage = new MemoryStorage();
    const nowSec = Math.floor(Date.now() / 1000);
    await storage.set("refreshToken", SYNTHETIC_REFRESH_TOKEN);
    await storage.set("expire", nowSec + 10 * 60);

    const client = makeReadyClient("ANDROIDSECONDARY", SYNTHETIC_V3_TOKEN, storage);
    const tryRefreshToken = spyOn(client.base.auth, "tryRefreshToken").mockImplementation(
      async () => {
        client.base.authToken = SYNTHETIC_ROTATED_TOKEN;
        await storage.set("expire", nowSec + 4 * 24 * 3600);
        client.base.emit("update:authtoken", SYNTHETIC_ROTATED_TOKEN);
      },
    );

    spyOn(profileBridge, "getVylineProfile").mockReturnValue(await loadTestProfile());
    spyOn(protocol, "loginWithToken").mockResolvedValue(client);
    const saveToken = spyOn(tokenStore, "saveToken").mockResolvedValue(undefined);
    spyOn(tokenStore, "updateSessionMeta").mockResolvedValue(undefined);
    spyOn(lineService, "warmLineCache").mockResolvedValue(undefined);
    spyOn(pluginManager, "restoreEnabledPlugins").mockResolvedValue(undefined);

    await clientManager.loginWithAuthToken(accountId, SYNTHETIC_V3_TOKEN, "ANDROIDSECONDARY");
    await flushMicrotasks();

    expect(tryRefreshToken).toHaveBeenCalledTimes(1);
    expect(saveToken.mock.calls.some((call) => call[1] === SYNTHETIC_ROTATED_TOKEN)).toBe(true);
  });

  test("marks session reauthRequired when proactive refresh fails with a session-invalid error", async () => {
    const accountId = "test-v3-proactive-refresh-invalid";
    activeAccountIds.add(accountId);
    const storage = new MemoryStorage();
    const nowSec = Math.floor(Date.now() / 1000);
    await storage.set("refreshToken", SYNTHETIC_REFRESH_TOKEN);
    await storage.set("expire", nowSec + 60);

    const client = makeReadyClient("ANDROIDSECONDARY", SYNTHETIC_V3_TOKEN, storage);
    spyOn(client.base.auth, "tryRefreshToken").mockRejectedValue(
      new InternalError("RequestError", "Request internal failed, refresh", {
        code: "NOT_AUTHORIZED_DEVICE",
        reason: "EXPIRED",
      }),
    );

    spyOn(profileBridge, "getVylineProfile").mockReturnValue(await loadTestProfile());
    spyOn(protocol, "loginWithToken").mockResolvedValue(client);
    spyOn(tokenStore, "saveToken").mockResolvedValue(undefined);
    const updateMeta = spyOn(tokenStore, "updateSessionMeta").mockResolvedValue(undefined);
    spyOn(lineService, "warmLineCache").mockResolvedValue(undefined);
    spyOn(pluginManager, "restoreEnabledPlugins").mockResolvedValue(undefined);

    await clientManager.loginWithAuthToken(accountId, SYNTHETIC_V3_TOKEN, "ANDROIDSECONDARY");
    await flushMicrotasks();

    expect(clientManager.getClient(accountId)).toBeUndefined();
    expect(
      updateMeta.mock.calls.some(
        (call) => call[0] === accountId && call[1]?.reauthRequired === true,
      ),
    ).toBe(true);
  });

  test("skips proactive refresh when refreshToken is absent or expire is far in the future", async () => {
    const v1AccountId = "test-v1-no-proactive-refresh";
    const farAccountId = "test-v3-far-expire";
    activeAccountIds.add(v1AccountId);
    activeAccountIds.add(farAccountId);

    const v1Storage = new MemoryStorage();
    const v1Client = makeReadyClient("IOSIPAD", "opaque-v1-token", v1Storage);
    const v1TryRefresh = spyOn(v1Client.base.auth, "tryRefreshToken").mockResolvedValue(undefined);

    const farStorage = new MemoryStorage();
    await farStorage.set("refreshToken", SYNTHETIC_REFRESH_TOKEN);
    await farStorage.set("expire", Math.floor(Date.now() / 1000) + 24 * 3600);
    const farClient = makeReadyClient("ANDROIDSECONDARY", SYNTHETIC_V3_TOKEN, farStorage);
    const farTryRefresh = spyOn(farClient.base.auth, "tryRefreshToken").mockResolvedValue(
      undefined,
    );

    spyOn(profileBridge, "getVylineProfile").mockReturnValue(await loadTestProfile());
    spyOn(protocol, "loginWithToken")
      .mockResolvedValueOnce(v1Client)
      .mockResolvedValueOnce(farClient);
    spyOn(tokenStore, "saveToken").mockResolvedValue(undefined);
    spyOn(tokenStore, "updateSessionMeta").mockResolvedValue(undefined);
    spyOn(lineService, "warmLineCache").mockResolvedValue(undefined);
    spyOn(pluginManager, "restoreEnabledPlugins").mockResolvedValue(undefined);

    await clientManager.loginWithAuthToken(v1AccountId, "opaque-v1-token", "IOSIPAD");
    await clientManager.loginWithAuthToken(farAccountId, SYNTHETIC_V3_TOKEN, "ANDROIDSECONDARY");
    await flushMicrotasks();

    expect(v1TryRefresh).not.toHaveBeenCalled();
    expect(farTryRefresh).not.toHaveBeenCalled();
  });

  test("loginWithToken falls back to loginWithStoredRefreshToken on expired session and disables stale client", async () => {
    const accountId = "test-v3-restore-fallback-success";
    activeAccountIds.add(accountId);
    const expiredError = new InternalError("RequestError", "Request internal failed, getProfile", {
      code: "NOT_AUTHORIZED_DEVICE",
      reason: "EXPIRED",
    });

    const staleBase = new protocol.BaseClient({
      device: "ANDROIDSECONDARY",
      storage: new MemoryStorage(),
    });
    staleBase.authToken = SYNTHETIC_V3_TOKEN;
    spyOn(staleBase.loginProcess, "ready").mockRejectedValue(expiredError);
    const staleClient = new protocol.Client(staleBase);

    const refreshedStorage = new MemoryStorage();
    await refreshedStorage.set("refreshToken", SYNTHETIC_REFRESH_TOKEN);
    await refreshedStorage.set("expire", Math.floor(Date.now() / 1000) + 4 * 24 * 3600);
    const refreshedClient = makeReadyClient(
      "ANDROIDSECONDARY",
      SYNTHETIC_ROTATED_TOKEN,
      refreshedStorage,
    );

    spyOn(profileBridge, "getVylineProfile").mockReturnValue(await loadTestProfile());
    spyOn(tokenStore, "getToken").mockResolvedValue({
      authToken: SYNTHETIC_V3_TOKEN,
      storageFile: "/tmp/synthetic-protocol.json",
      savedAt: new Date().toISOString(),
      deviceMode: "ANDROIDSECONDARY",
    });
    spyOn(protocol, "loginWithToken").mockResolvedValue(staleClient);
    const refreshLogin = spyOn(protocol, "loginWithStoredRefreshToken").mockResolvedValue(
      refreshedClient,
    );
    spyOn(tokenStore, "saveToken").mockResolvedValue(undefined);
    spyOn(tokenStore, "updateSessionMeta").mockResolvedValue(undefined);
    spyOn(lineService, "warmLineCache").mockResolvedValue(undefined);
    spyOn(pluginManager, "restoreEnabledPlugins").mockResolvedValue(undefined);

    const restored = await clientManager.loginWithToken(accountId);

    expect(staleBase.disabled).toBe(true);
    expect(refreshLogin).toHaveBeenCalledTimes(1);
    expect(refreshLogin.mock.calls[0]?.[0]).toMatchObject({
      storagePath: "/tmp/synthetic-protocol.json",
      deviceMode: "ANDROIDSECONDARY",
      authToken: SYNTHETIC_V3_TOKEN,
    });
    expect(restored).toBe(refreshedClient);
    expect(clientManager.getClient(accountId)).toBe(refreshedClient);
  });

  test("loginWithToken rethrows original error when refreshToken is not found", async () => {
    const accountId = "test-v1-restore-no-refresh-token";
    activeAccountIds.add(accountId);
    const originalError = new InternalError("RequestError", "Request internal failed, getProfile", {
      code: "MUST_REFRESH_V3_TOKEN",
      reason: "EXPIRED",
    });

    spyOn(profileBridge, "getVylineProfile").mockReturnValue(await loadTestProfile());
    spyOn(tokenStore, "getToken").mockResolvedValue({
      authToken: "opaque-v1-token",
      storageFile: "/tmp/synthetic-v1-protocol.json",
      savedAt: new Date().toISOString(),
      deviceMode: "IOSIPAD",
    });
    spyOn(protocol, "loginWithToken").mockRejectedValue(originalError);
    spyOn(protocol, "loginWithStoredRefreshToken").mockRejectedValue(
      new InternalError("RefreshError", "refreshToken not found"),
    );

    await expect(clientManager.loginWithToken(accountId)).rejects.toBe(originalError);
  });
});
