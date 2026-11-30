import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useStore, displayName } from "@/lib/store";
import { Avatar } from "@/components/vy-ui";
import { IconClose, IconMemo, IconPin, IconSearch } from "@/components/icons";
import { maskPrivacyText, privacyPresentation } from "@/lib/settingsPreferences";
import { useBackNavigation } from "@/hooks/useBackNavigation";
import { cn } from "@/lib/utils";

export function QuickSwitcher({ open, onClose }: { open: boolean; onClose: () => void }) {
  const chats = useStore((s) => s.chats);
  const activeChatId = useStore((s) => s.activeChatId);
  const openChat = useStore((s) => s.openChat);
  const settings = useStore((s) => s.settings);
  const privacy = privacyPresentation(settings);

  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useBackNavigation(open, onClose);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setIndex(0);
    const timer = window.setTimeout(() => inputRef.current?.focus(), 10);
    return () => window.clearTimeout(timer);
  }, [open]);

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = chats.filter((chat) => {
      if (!q) return true;
      const name = displayName(chat, privacy.names).toLowerCase();
      const preview = (chat.lastMessagePreview ?? "").toLowerCase();
      return name.includes(q) || preview.includes(q);
    });
    return list.slice(0, 24);
  }, [chats, query, privacy.names]);

  useEffect(() => {
    setIndex(0);
  }, [query]);

  if (!open || typeof document === "undefined") return null;

  const choose = (chatId: string) => {
    openChat(chatId);
    onClose();
  };

  return createPortal(
    <div
      className="vy-fade-in vy-viewport-overlay z-[120] flex items-start justify-center bg-black/55 px-4 pt-[12dvh] backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="トークをすばやく切り替え"
      onClick={onClose}
    >
      <div
        className="vy-scale-in flex max-h-[70dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-[var(--vy-border)] bg-[var(--vy-surface)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 border-b border-[var(--vy-border)] px-4 py-3">
          <IconSearch size={18} className="shrink-0 text-[var(--vy-text-dim)]" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === "Escape") {
                e.preventDefault();
                onClose();
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                setIndex((i) => (items.length ? (i + 1) % items.length : 0));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setIndex((i) => (items.length ? (i - 1 + items.length) % items.length : 0));
              } else if (e.key === "Enter" && items[index]) {
                e.preventDefault();
                choose(items[index]!.id);
              }
            }}
            placeholder="トーク名やメッセージで検索して移動…"
            aria-label="トークを検索"
            className="min-w-0 flex-1 bg-transparent text-sm text-[var(--vy-text)] outline-none placeholder:text-[var(--vy-text-dim)]"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="閉じる"
            className="flex h-7 w-7 items-center justify-center rounded-full text-[var(--vy-text-dim)] transition-colors hover:bg-[var(--vy-surface-2)] hover:text-[var(--vy-text)]"
          >
            <IconClose size={16} />
          </button>
        </div>

        <div className="vy-scroll flex-1 overflow-y-auto p-2" role="listbox" aria-label="トーク候補">
          {items.length === 0 ? (
            <p className="px-3 py-8 text-center text-xs text-[var(--vy-text-dim)]">
              一致するトークが見つかりませんでした
            </p>
          ) : (
            items.map((chat, i) => {
              const selected = i === index;
              const current = chat.id === activeChatId;
              const name = maskPrivacyText(displayName(chat, privacy.names), settings);
              return (
                <button
                  key={chat.id}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onMouseEnter={() => setIndex(i)}
                  onClick={() => choose(chat.id)}
                  className={cn(
                    "flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition-colors",
                    selected
                      ? "bg-[color-mix(in_oklab,var(--vy-accent)_16%,var(--vy-surface-2))]"
                      : "hover:bg-[var(--vy-surface-2)]",
                  )}
                >
                  <Avatar
                    glyph={privacy.avatars ? "•" : chat.avatar}
                    color={chat.color}
                    size={36}
                    online={chat.online}
                    imageUrl={privacy.avatars ? undefined : chat.avatarUrl}
                    icon={!privacy.avatars && chat.isSelf ? <IconMemo size={18} /> : undefined}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      {chat.pinned && <IconPin size={12} className="shrink-0 text-[var(--vy-accent)]" />}
                      <span className="truncate text-sm font-semibold text-[var(--vy-text)]">{name}</span>
                      {current && (
                        <span className="shrink-0 rounded-full bg-[color-mix(in_oklab,var(--vy-accent)_16%,transparent)] px-1.5 py-0.5 text-[0.62rem] font-medium text-[var(--vy-accent)]">
                          表示中
                        </span>
                      )}
                    </div>
                    {chat.lastMessagePreview && (
                      <p className="truncate text-xs text-[var(--vy-text-dim)]">
                        {maskPrivacyText(chat.lastMessagePreview, settings)}
                      </p>
                    )}
                  </div>
                  {chat.unread > 0 && (
                    <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-[var(--vy-accent)] px-1.5 text-[0.68rem] font-bold tabular-nums text-[var(--vy-accent-contrast)]">
                      {chat.unread > 99 ? "99+" : chat.unread}
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-between border-t border-[var(--vy-border)] bg-[var(--vy-surface-2)]/60 px-4 py-2 text-[0.68rem] text-[var(--vy-text-dim)]">
          <span>上下キーで選択 · Enter で移動 · Esc で閉じる</span>
          <span>Ctrl+K</span>
        </div>
      </div>
    </div>,
    document.body,
  );
}
