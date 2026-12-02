import { describe, expect, it } from "bun:test";
import type { Chat, Message } from "../types/index.js";
import {
  hydrateBootstrapChatPreviews,
  isSameLastMessage,
  isUnresolvedChatPreview,
  mergeResolvedChatPreviews,
} from "./chatPreview.js";

function chat(
  mid: string,
  lastMessageId: string,
  lastMessageTime: number,
  lastMessagePreview: string,
): Chat {
  return {
    mid,
    name: mid,
    hasMessages: true,
    kind: "direct",
    lastMessageId,
    lastMessageTime,
    lastMessagePreview,
  };
}

function message(id: string, createdTime: number, text: string): Message {
  return {
    id,
    from: "u-peer",
    to: "u-me",
    text,
    contentType: "NONE",
    createdTime,
    isMyMessage: false,
  };
}

describe("chat preview hydration", () => {
  it("recognizes placeholders that must not overwrite a resolved preview", () => {
    expect(isUnresolvedChatPreview("")).toBe(true);
    expect(isUnresolvedChatPreview("暗号化メッセージ")).toBe(true);
    expect(isUnresolvedChatPreview("UNSENT")).toBe(true);
    expect(isUnresolvedChatPreview("hello")).toBe(false);
  });

  it("preserves a resolved preview for the same message during a light refresh", () => {
    const previous = [chat("u-chat", "100", 1000, "あなた: hello")];
    const incoming = [chat("u-chat", "100", 1000, "暗号化メッセージ")];

    expect(mergeResolvedChatPreviews(previous, incoming)[0]?.lastMessagePreview).toBe(
      "あなた: hello",
    );
  });

  it("does not preserve a stale preview when a newer message arrived", () => {
    const previous = [chat("u-chat", "100", 1000, "old")];
    const incoming = [chat("u-chat", "101", 1100, "暗号化メッセージ")];

    expect(mergeResolvedChatPreviews(previous, incoming)[0]?.lastMessagePreview).toBe(
      "暗号化メッセージ",
    );
    expect(isSameLastMessage(previous[0]!, incoming[0]!)).toBe(false);
  });

  it("does not let an older light refresh replace a newer local message", () => {
    const previous = [chat("u-chat", "102", 1200, "あなた: newest")];
    const incoming = [chat("u-chat", "101", 1100, "older")];

    const merged = mergeResolvedChatPreviews(previous, incoming)[0];
    expect(merged?.lastMessageId).toBe("102");
    expect(merged?.lastMessageTime).toBe(1200);
    expect(merged?.lastMessagePreview).toBe("あなた: newest");
  });

  it("compares numeric message cursors before differing creation/delivery clocks", () => {
    const previous = [chat("u-chat", "102", 1200, "あなた: newest")];
    const incoming = [chat("u-chat", "101", 1500, "older delivered later")];
    expect(mergeResolvedChatPreviews(previous, incoming)[0]?.lastMessagePreview).toBe("あなた: newest");
  });

  it("hydrates the list from the newest decoded bootstrap message without opening a chat", () => {
    const chats = [chat("u-chat", "100", 1000, "暗号化メッセージ")];
    const messagesByChat = { "u-chat": [message("100", 1000, "hello")] };

    expect(
      hydrateBootstrapChatPreviews(chats, messagesByChat, (m) => m.text ?? "")[0]
        ?.lastMessagePreview,
    ).toBe("hello");
  });

  it("ignores a bootstrap message that is older than the chat cursor", () => {
    const chats = [chat("u-chat", "101", 1100, "暗号化メッセージ")];
    const messagesByChat = { "u-chat": [message("100", 1000, "old")] };

    expect(
      hydrateBootstrapChatPreviews(chats, messagesByChat, (m) => m.text ?? "")[0]
        ?.lastMessagePreview,
    ).toBe("暗号化メッセージ");
  });
});

import { buildPreviewMap } from "./chatListPresentation.js";
import type { Chat as StoreChat, Message as StoreMessage } from "./store-types.js";

describe("buildPreviewMap sidebar preview freshness", () => {
  it("uses newer server chat preview when locally cached messages are older", () => {
    const storeChat: StoreChat = {
      id: "u-peer",
      name: "Peer User",
      type: "friend",
      avatar: "P",
      color: "#06c755",
      unread: 0,
      status: "",
      lastMessageId: "200",
      lastMessageTime: 2000,
      lastMessagePreview: "あなた: newer message",
    };
    const staleLocal: StoreMessage = {
      id: "100",
      chatId: "u-peer",
      authorId: "u-peer",
      kind: "text",
      text: "older cached message",
      createdAt: 1000,
      read: true,
      status: "read",
      messageState: "normal",
    };
    const map = buildPreviewMap([staleLocal], [storeChat]);
    expect(map.get("u-peer")).toEqual({ text: "あなた: newer message", time: 2000 });
  });
});
