import { expect, test } from "bun:test";
import { resolveReplyAuthorName, type Chat } from "./store";

const friendChat: Chat = {
  id: "u1234567890abcdef1234567890abcdef",
  name: "Friend A",
  type: "friend",
  avatar: "F",
  color: "#06c755",
  unread: 0,
  status: "",
};

const groupChat: Chat = {
  id: "c1234567890abcdef1234567890abcdef",
  name: "Test Group",
  type: "group",
  avatar: "G",
  color: "#2c6bed",
  unread: 0,
  status: "",
  members: [
    { id: "u11111111111111111111111111111111", name: "Member One", avatar: "M", color: "#fff" },
  ],
};

test("1:1 friend chat resolves friend display name instead of メンバー when members is empty", () => {
  expect(resolveReplyAuthorName(friendChat, friendChat.id, "Self User", false)).toBe("Friend A");
  expect(
    resolveReplyAuthorName({ ...friendChat, localName: "Alias A" }, friendChat.id, "Self User", false),
  ).toBe("Alias A");
});

test("group chat resolves member name, fallback peer name, and respects streamer mode", () => {
  expect(
    resolveReplyAuthorName(groupChat, "u11111111111111111111111111111111", "Self User", false),
  ).toBe("Member One");
  expect(
    resolveReplyAuthorName(groupChat, "u22222222222222222222222222222222", "Self User", false, "Peer Two"),
  ).toBe("Peer Two");
  expect(
    resolveReplyAuthorName(groupChat, "u33333333333333333333333333333333", "Self User", false),
  ).toBe("メンバー");
  expect(resolveReplyAuthorName(friendChat, friendChat.id, "Self User", true)).toBe("メンバー");
  expect(resolveReplyAuthorName(friendChat, "me", "Self User", false)).toBe("Self User");
  expect(resolveReplyAuthorName(friendChat, "me", "Self User", true)).toBe("自分");
});
