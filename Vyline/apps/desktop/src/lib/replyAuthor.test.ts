import { expect, test } from "bun:test";
import { resolveReplyAuthorName, type Chat } from "./store";

const friendChat: Chat = {
  id: "u1234567890abcdef1234567890abcdef",
  name: "神成なみ",
  type: "friend",
  avatar: "神",
  color: "#06c755",
  unread: 0,
  status: "",
};

const groupChat: Chat = {
  id: "c1234567890abcdef1234567890abcdef",
  name: "開発グループ",
  type: "group",
  avatar: "開",
  color: "#2c6bed",
  unread: 0,
  status: "",
  members: [
    { id: "u11111111111111111111111111111111", name: "田中太郎", avatar: "田", color: "#fff" },
  ],
};

test("1:1 friend chat resolves friend display name instead of メンバー when members is empty", () => {
  expect(resolveReplyAuthorName(friendChat, friendChat.id, "自分名", false)).toBe("神成なみ");
  expect(
    resolveReplyAuthorName({ ...friendChat, localName: "なみ" }, friendChat.id, "自分名", false),
  ).toBe("なみ");
});

test("group chat resolves member name, fallback peer name, and respects streamer mode", () => {
  expect(
    resolveReplyAuthorName(groupChat, "u11111111111111111111111111111111", "自分名", false),
  ).toBe("田中太郎");
  expect(
    resolveReplyAuthorName(groupChat, "u22222222222222222222222222222222", "自分名", false, "佐藤花子"),
  ).toBe("佐藤花子");
  expect(
    resolveReplyAuthorName(groupChat, "u33333333333333333333333333333333", "自分名", false),
  ).toBe("メンバー");
  expect(resolveReplyAuthorName(friendChat, friendChat.id, "自分名", true)).toBe("メンバー");
  expect(resolveReplyAuthorName(friendChat, "me", "自分名", false)).toBe("自分名");
  expect(resolveReplyAuthorName(friendChat, "me", "自分名", true)).toBe("自分");
});
