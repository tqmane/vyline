import { memberDisplayName } from "./store";
import type { Chat, Message } from "./store-types";
import { vylineClientGetProfile } from "./vyline-cache";

export type ResolvedMessageReader = {
  id: string;
  readAt?: number;
  name: string;
  avatar: string;
  avatarUrl?: string;
  color: string;
};

/** The same known readers and first-read times for every presentation. */
export function messageReaders(
  message: Message,
  chat: Chat,
  streamerMode: boolean,
  opts?: { selfMid?: string; accountId?: string | null },
): ResolvedMessageReader[] {
  if (chat.type !== "group") return [];
  const senderMid = message.authorId === "me" ? opts?.selfMid : message.authorId;
  return [...new Set([...(message.readBy ?? []), ...Object.keys(message.readByAt ?? {})])]
    .filter((id) => !senderMid || id !== senderMid)
    .map((id) => {
      const mem = chat.members?.find((member) => member.id === id);
      const cached = vylineClientGetProfile(opts?.accountId, id);
      const rawName = mem?.name || cached?.displayName || id;
      const name = memberDisplayName(rawName, streamerMode);
      const avatarUrl = mem?.avatarUrl || cached?.thumbnailUrl;
      const avatar = mem?.avatar || (name ? name.charAt(0).toUpperCase() : "•");
      return {
        id,
        readAt: message.readByAt?.[id],
        name,
        avatar,
        avatarUrl,
        color: mem?.color ?? "#637381",
      };
    })
    .sort((a, b) => (a.readAt ?? Number.MAX_SAFE_INTEGER) - (b.readAt ?? Number.MAX_SAFE_INTEGER));
}
