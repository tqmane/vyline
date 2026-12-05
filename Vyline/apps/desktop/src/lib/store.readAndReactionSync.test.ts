import { afterEach, describe, expect, test } from "bun:test";
import { api } from "../api/client.js";
import { formatChatPreviewText } from "./chatListPresentation.js";
import { messageReaders } from "./messageReaders.js";
import { useStore } from "./store.js";
import type { Chat, Message } from "./store-types.js";

const origReadReceipts = api.line.readReceipts;
const origMessagesDelta = api.line.messagesDelta;
const origContactProfile = api.line.contactProfile;
const origChatMembers = api.line.chatMembers;
const origVylineWarm = api.line.vylineWarm;
const origAnnounceList = api.line.announce.list;
const origMarkAsRead = api.line.markAsRead;

const initialSettings = { ...useStore.getState().settings };

afterEach(() => {
  api.line.readReceipts = origReadReceipts;
  api.line.messagesDelta = origMessagesDelta;
  api.line.contactProfile = origContactProfile;
  api.line.chatMembers = origChatMembers;
  api.line.vylineWarm = origVylineWarm;
  api.line.announce.list = origAnnounceList;
  api.line.markAsRead = origMarkAsRead;
  useStore.getState().setAccountId(null);
  useStore.setState({
    chats: [],
    messages: [],
    activeChatId: null,
    chatPaneIds: [],
    readWatermarks: {},
    localReadMarks: {},
    unreadBoundaries: {},
    settings: { ...initialSettings },
  });
});

describe("auto read receipts, reader icons, and reaction retention", () => {
  test("opening a chat triggers automatic read receipts and forced delta sync without manual reload", async () => {
    const chatId = "c11111111111111111111111111111111";
    const readCalls: Array<{ chatMid: string; force?: boolean }> = [];
    const deltaCalls: Array<{ chatMid: string; force?: boolean }> = [];
    const memberCalls: string[] = [];

    api.line.contactProfile = (async () => ({
      ok: true,
      profile: { mid: chatId, displayName: "テストグループ" },
    })) as unknown as typeof api.line.contactProfile;
    api.line.announce.list = (async () => ({ ok: true, data: [] })) as typeof api.line.announce.list;
    api.line.markAsRead = (async () => ({ ok: true })) as typeof api.line.markAsRead;
    api.line.vylineWarm = (async () => ({ ok: true, profiles: {} })) as typeof api.line.vylineWarm;
    api.line.chatMembers = (async (_acc, mid) => {
      memberCalls.push(mid);
      return {
        ok: true,
        members: [
          { mid: "u22222222222222222222222222222222", displayName: "既読メンバー", thumbnailUrl: "https://example.com/reader.jpg" },
        ],
      };
    }) as typeof api.line.chatMembers;
    api.line.readReceipts = (async (_acc, chatMid, _ids, opts) => {
      readCalls.push({ chatMid, force: opts?.force });
      return {
        ok: true,
        receipts: {
          "1000": {
            readCount: 1,
            readBy: ["u22222222222222222222222222222222"],
            readByAt: { u22222222222222222222222222222222: Date.now() },
          },
        },
      };
    }) as typeof api.line.readReceipts;
    api.line.messagesDelta = (async (_acc, chatMid, _after, _limit, opts) => {
      deltaCalls.push({ chatMid, force: opts?.force });
      return { ok: true, messages: [] };
    }) as typeof api.line.messagesDelta;

    const oldTimestamp = Date.now() - 3 * 60 * 60_000; // 3時間前（旧15分制限外）
    useStore.setState({
      accountId: "acc-sync-test",
      demoMode: false,
      self: { name: "自分", avatar: "自", status: "", mid: "u00000000000000000000000000000000" },
      settings: { ...useStore.getState().settings, readReceipts: true },
      chats: [
        {
          id: chatId,
          type: "group",
          name: "テストグループ",
          avatar: "テ",
          color: "#2aabee",
          status: "",
          online: false,
          unread: 0,
          members: [],
        },
      ],
      messages: [
        {
          id: "1000",
          chatId,
          authorId: "me",
          kind: "text",
          text: "3時間前のメッセージ",
          createdAt: oldTimestamp,
          status: "sent",
          read: false,
          messageState: "normal",
        },
      ],
    });

    useStore.getState().openChat(chatId);
    await new Promise((resolve) => setTimeout(resolve, 40));

    expect(readCalls.some((call) => call.chatMid === chatId && call.force === true)).toBe(true);
    expect(deltaCalls.some((call) => call.chatMid === chatId && call.force === true)).toBe(true);
    expect(memberCalls).toContain(chatId);

    const updatedMsg = useStore.getState().messages.find((m) => m.id === "1000");
    expect(updatedMsg?.read).toBe(true);
    expect(updatedMsg?.readBy).toContain("u22222222222222222222222222222222");

    const updatedChat = useStore.getState().chats.find((c) => c.id === chatId);
    const readerMember = updatedChat?.members?.find((m) => m.id === "u22222222222222222222222222222222");
    expect(readerMember?.avatarUrl).toBe("https://example.com/reader.jpg");
  });

  test("hydrateLineData preserves local reactions and non-speaking group reader avatars", () => {
    const chatId = "c22222222222222222222222222222222";
    const readerMid = "u33333333333333333333333333333333";
    const senderMid = "u44444444444444444444444444444444";
    const myMid = "u00000000000000000000000000000000";

    useStore.setState({
      accountId: "acc-hydrate-test",
      activeChatId: chatId,
      chatPaneIds: [chatId],
      self: { name: "自分", avatar: "自", status: "", mid: myMid },
      chats: [
        {
          id: chatId,
          type: "group",
          name: "保持テスト",
          avatar: "保",
          color: "#2aabee",
          status: "",
          online: false,
          unread: 0,
          members: [
            { id: readerMid, name: "未発言の既読者", avatar: "未", color: "#10b981", avatarUrl: "https://example.com/silent-reader.jpg" },
          ],
        },
      ],
      messages: [
        {
          id: "2000",
          chatId,
          authorId: senderMid,
          kind: "text",
          text: "リアクション対象",
          createdAt: Date.now() - 10_000,
          status: "read",
          read: true,
          messageState: "normal",
          reactions: [{ fromMid: myMid, atMillis: Date.now(), type: 2 }],
        },
      ],
    });

    // 古いローカルキャッシュ由来の hydrateLineData（reactions なし・発言者のみ）が流れてくる
    useStore.getState().hydrateLineData({
      profile: null,
      chats: [{ mid: chatId, name: "保持テスト", hasMessages: true, kind: "group", lastMessageTime: Date.now() }],
      messages: [
        {
          id: "2000",
          from: senderMid,
          to: chatId,
          text: "リアクション対象",
          contentType: "NONE",
          createdTime: Date.now() - 10_000,
          isMyMessage: false,
        },
      ],
      hiddenMids: new Set(),
      contactCache: new Map(),
    });

    const msg = useStore.getState().messages.find((m) => m.id === "2000");
    expect(msg?.reactions?.length).toBe(1);
    expect(msg?.reactions?.[0]?.type).toBe(2);

    const chat = useStore.getState().chats.find((c) => c.id === chatId);
    const reader = chat?.members?.find((m) => m.id === readerMid);
    expect(reader?.name).toBe("未発言の既読者");
    expect(reader?.avatarUrl).toBe("https://example.com/silent-reader.jpg");
  });

  test("messageReaders excludes the sender and includes resolved avatarUrl", () => {
    const chat: Chat = {
      id: "c33333333333333333333333333333333",
      type: "group",
      name: "グループ",
      avatar: "グ",
      color: "#2aabee",
      status: "",
      online: false,
      unread: 0,
      members: [
        { id: "u-sender", name: "送信者", avatar: "送", color: "#f59e0b", avatarUrl: "https://example.com/s.jpg" },
        { id: "u-reader", name: "既読者", avatar: "既", color: "#10b981", avatarUrl: "https://example.com/r.jpg" },
      ],
    };
    const msg: Message = {
      id: "3000",
      chatId: chat.id,
      authorId: "u-sender",
      kind: "text",
      text: "テスト",
      createdAt: Date.now(),
      status: "read",
      read: true,
      messageState: "normal",
      readBy: ["u-sender", "u-reader"],
    };

    const list = messageReaders(msg, chat, false);
    expect(list.map((r) => r.id)).toEqual(["u-reader"]);
    expect(list[0]?.avatarUrl).toBe("https://example.com/r.jpg");
  });

  test("formatChatPreviewText replaces raw CHATEVENT, POSTNOTIFICATION, and Call History strings", () => {
    expect(formatChatPreviewText("(CHATEVENT)")).toBe("グループイベント");
    expect(formatChatPreviewText("POSTNOTIFICATION")).toBe("ノート・投稿");
    expect(formatChatPreviewText("Call History : 0 millisecs, Result: 77")).toBe("通話履歴");
    expect(formatChatPreviewText("あなた: (CHATEVENT)")).toBe("あなた: グループイベント");
  });
});
