import { useProfileController } from "@/hooks/useProfileController";
import { useEffect, useMemo, useRef, useState } from "react";
import { displayName, formatTime, useStore, type Chat } from "@/lib/store";
import { useBackNavigation } from "@/hooks/useBackNavigation";
import { IconPaperclip } from "@/components/icons";
import { previewUrlsForText } from "@/lib/messageUrls";
import { hideBrokenMedia } from "@/utils/lineMedia";
import { cn } from "@/lib/utils";
import { api } from "@/api/client";
import { Avatar } from "@/components/vy-ui";
import { PremiumBadge } from "@/components/premium-badge";
import { OfficialBadge } from "@/components/official-badge";
import {
  IconClose,
  IconPhone,
  IconVideo,
  IconEdit,
  IconLogout,
  IconUsers,
  IconCheck,
  IconDownload,
  IconMemo,
  IconPhoto,
} from "@/components/icons";
import { looksLikeMid } from "@/lib/mappers";
import { canStartCall } from "@/utils/callAllowlist";
import { AgentIActionDialog } from "@/components/agent-i-action-dialog";
import { MediaLightbox } from "./media-lightbox";
import { AlbumModal } from "./album-modal";
import { lineAvatarUrl } from "@/utils/lineMedia";
import { maskPrivacyText } from "@/lib/settingsPreferences";

type DrawerTab = "overview" | "media" | "files" | "links";

export function ProfileDrawer({ chat }: { chat: Chat }) {
  const [albumOpen, setAlbumOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<DrawerTab>("overview");
  const [sharedZoomIdx, setSharedZoomIdx] = useState<number | null>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const allMessages = useStore((s) => s.messages);
  const scrollToMessage = useStore((s) => s.scrollToMessage);
  const { setProfileDrawer, openChat, openMemberProfile, streamerMode, settings, accountId, selfPremium, editing, setEditing, nameInput, setNameInput, rich, busy, actionMsg, setActionMsg, membersLoading, isBlocked, verifyBusy, verifyMsg, commonGroups, agentPrompt, setAgentPrompt, name, backgroundUrl, showBackground, placeCall, saveName, leaveOrBlock, conversationText, exportConversation, verifyBlockStatus, friendship, zoomImage, setZoomImage, privacy, canEditName } = useProfileController(chat, undefined, albumOpen);

  useBackNavigation(typeof window !== "undefined" && window.innerWidth < 1280, () => setProfileDrawer(false));

  useEffect(() => {
    setActiveTab("overview");
    setSharedZoomIdx(null);
  }, [chat.id]);

  const chatMessages = useMemo(
    () =>
      allMessages.filter(
        (m) => m.chatId === chat.id && !m.messageState.startsWith("revoked"),
      ),
    [allMessages, chat.id],
  );

  const sharedMedia = useMemo(
    () =>
      chatMessages
        .filter((m) => (m.kind === "image" || m.kind === "video") && Boolean(m.imageSrc))
        .reverse(),
    [chatMessages],
  );

  const sharedFiles = useMemo(
    () => chatMessages.filter((m) => m.kind === "file" && Boolean(m.file)).reverse(),
    [chatMessages],
  );

  const sharedLinks = useMemo(() => {
    const out: Array<{ messageId: string; url: string; text: string; createdAt: number }> = [];
    for (const m of [...chatMessages].reverse()) {
      if (!m.text) continue;
      for (const url of previewUrlsForText(m.text, 8)) {
        out.push({ messageId: m.id, url, text: m.text, createdAt: m.createdAt });
      }
    }
    return out;
  }, [chatMessages]);

  useEffect(() => {
    if (editing) nameInputRef.current?.focus();
  }, [editing]);


  return (
    <>
      <div
        className="vy-fade-in vy-viewport-overlay z-30 bg-black/40 xl:hidden"
        onClick={() => setProfileDrawer(false)}
        aria-hidden
      />
      <aside className="vy-drawer-in vy-profile-drawer z-40 flex w-[min(360px,88vw)] flex-col border-l border-[var(--vy-border)] bg-[var(--vy-surface)] xl:z-0 xl:w-[340px]">
        <div className="flex items-center justify-between px-4 py-3">
          <span className="text-sm font-semibold">トーク情報</span>
          <button
            type="button"
            onClick={() => setProfileDrawer(false)}
            aria-label="閉じる"
            className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--vy-text-dim)] transition-colors hover:bg-[var(--vy-surface-2)] hover:text-[var(--vy-text)] focus-visible:ring-2 focus-visible:ring-[var(--vy-accent)] focus-visible:outline-none"
          >
            <IconClose size={18} />
          </button>
        </div>

        <div
          role="tablist"
          aria-label="トーク情報タブ"
          className="mx-4 mb-3 grid grid-cols-4 gap-1 rounded-xl bg-[var(--vy-surface-2)] p-1 text-xs"
        >
          {(
            [
              { key: "overview", label: "概要" },
              { key: "media", label: `写真${sharedMedia.length ? ` ${sharedMedia.length}` : ""}` },
              { key: "files", label: `ファイル${sharedFiles.length ? ` ${sharedFiles.length}` : ""}` },
              { key: "links", label: `リンク${sharedLinks.length ? ` ${sharedLinks.length}` : ""}` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.key}
              onClick={() => setActiveTab(tab.key)}
              className={cn(
                "truncate rounded-lg px-1.5 py-1.5 font-medium transition-colors",
                activeTab === tab.key
                  ? "bg-[var(--vy-accent)] text-[var(--vy-accent-contrast)] shadow-sm"
                  : "text-[var(--vy-text-dim)] hover:text-[var(--vy-text)]",
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {activeTab === "media" ? (
          <div className="vy-scroll flex-1 overflow-y-auto px-4 pb-6">
            {sharedMedia.length === 0 ? (
              <p className="py-12 text-center text-xs text-[var(--vy-text-dim)]">
                このトークに読み込まれた写真・動画はありません
              </p>
            ) : (
              <div className="grid grid-cols-3 gap-1.5">
                {sharedMedia.map((item, idx) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSharedZoomIdx(idx)}
                    aria-label={item.kind === "video" ? "動画を拡大" : "写真を拡大"}
                    className="group relative aspect-square overflow-hidden rounded-lg border border-[var(--vy-border)] bg-[var(--vy-surface-2)]"
                  >
                    <img
                      src={item.imageSrc}
                      alt=""
                      loading="lazy"
                      onError={hideBrokenMedia}
                      className="h-full w-full object-cover transition-transform group-hover:scale-105"
                    />
                    {item.kind === "video" && (
                      <span className="absolute bottom-1 right-1 rounded bg-black/70 px-1.5 py-0.5 text-[10px] font-medium text-white">
                        動画
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : activeTab === "files" ? (
          <div className="vy-scroll flex-1 overflow-y-auto px-4 pb-6">
            {sharedFiles.length === 0 ? (
              <p className="py-12 text-center text-xs text-[var(--vy-text-dim)]">
                このトークに読み込まれたファイルはありません
              </p>
            ) : (
              <div className="space-y-1.5">
                {sharedFiles.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      scrollToMessage(item.id);
                      if (window.innerWidth < 1280) setProfileDrawer(false);
                    }}
                    className="flex w-full items-center gap-2.5 rounded-xl border border-[var(--vy-border)] bg-[var(--vy-surface-2)]/60 p-2.5 text-left transition-colors hover:bg-[var(--vy-surface-2)]"
                  >
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--vy-accent)]/15 text-[var(--vy-accent)]">
                      <IconPaperclip size={17} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-semibold text-[var(--vy-text)]">
                        {maskPrivacyText(item.file?.name || "ファイル", settings)}
                      </span>
                      <span className="block text-[0.68rem] text-[var(--vy-text-dim)]">
                        {item.file?.size != null
                          ? item.file.size > 1024 * 1024
                            ? `${(item.file.size / 1024 / 1024).toFixed(1)} MB`
                            : `${Math.max(1, Math.round(item.file.size / 1024))} KB`
                          : ""}{" "}
                        · {formatTime(item.createdAt)}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : activeTab === "links" ? (
          <div className="vy-scroll flex-1 overflow-y-auto px-4 pb-6">
            {sharedLinks.length === 0 ? (
              <p className="py-12 text-center text-xs text-[var(--vy-text-dim)]">
                このトークに読み込まれたリンクはありません
              </p>
            ) : (
              <div className="space-y-1.5">
                {sharedLinks.map((entry, idx) => (
                  <div
                    key={`${entry.messageId}-${idx}`}
                    className="rounded-xl border border-[var(--vy-border)] bg-[var(--vy-surface-2)]/60 p-2.5"
                  >
                    <a
                      href={entry.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="block truncate text-xs font-medium text-[var(--vy-accent)] hover:underline"
                    >
                      {maskPrivacyText(entry.url, settings)}
                    </a>
                    <div className="mt-1 flex items-center justify-between gap-2 text-[0.68rem] text-[var(--vy-text-dim)]">
                      <span className="truncate">{maskPrivacyText(entry.text, settings)}</span>
                      <button
                        type="button"
                        onClick={() => {
                          scrollToMessage(entry.messageId);
                          if (window.innerWidth < 1280) setProfileDrawer(false);
                        }}
                        className="shrink-0 font-medium text-[var(--vy-text)] hover:text-[var(--vy-accent)]"
                      >
                        移動
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
        <div className="vy-scroll flex-1 overflow-y-auto px-5 pb-6">
          <div className="overflow-hidden rounded-2xl border border-[var(--vy-border)]">
            <button type="button" aria-label="背景を拡大" disabled={!showBackground} onClick={() => setZoomImage(backgroundUrl ?? null)}
              className="block h-28 w-full bg-[color-mix(in_oklab,var(--vy-accent)_18%,var(--vy-surface-2))]"
              style={
                showBackground
                  ? {
                      backgroundImage: `linear-gradient(180deg, color-mix(in oklab, black 8%, transparent), color-mix(in oklab, black 20%, transparent)), url(${backgroundUrl})`,
                      backgroundSize: "cover",
                      backgroundPosition: "center",
                    }
                  : { background: `color-mix(in oklab, ${chat.color} 22%, var(--vy-surface-2))` }
              }
            />
            <div className="-mt-12 flex flex-col items-center px-4 pb-4 text-center">
              <button type="button" aria-label="アイコンを拡大" disabled={privacy.avatars || !chat.avatarUrl || chat.isSelf} onClick={() => setZoomImage(chat.avatarUrl ?? null)} className="relative rounded-full">
              <Avatar
                glyph={privacy.avatars ? "•" : chat.avatar}
                color={chat.color}
                size={88}
                online={chat.online}
                imageUrl={privacy.avatars ? undefined : chat.avatarUrl}
                icon={!privacy.avatars && chat.isSelf ? <IconMemo size={44} /> : undefined}
              />
              </button>
              {editing && canEditName ? (
                <div className="mt-3 flex w-full items-center gap-2">
                  <input
                    ref={nameInputRef}
                    value={nameInput}
                    onChange={(e) => setNameInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void saveName();
                      } else if (e.key === "Escape") {
                        e.preventDefault();
                        e.stopPropagation();
                        setEditing(false);
                      }
                    }}
                    className="w-full rounded-lg border border-[var(--vy-border)] bg-[var(--vy-surface-2)] px-3 py-2 text-center text-lg font-semibold outline-none focus-visible:ring-2 focus-visible:ring-[var(--vy-accent)]"
                    aria-label={chat.type === "friend" ? "友だち表示名" : "表示名（ローカル）"}
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void saveName()}
                    aria-label="保存"
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[var(--vy-accent-contrast)] disabled:opacity-50"
                    style={{ background: "var(--vy-accent)" }}
                  >
                    <IconCheck size={18} />
                  </button>
                </div>
              ) : (
                <div className="mt-3 flex items-center gap-2">
                  <h2 className="text-xl font-bold">{name}</h2>
                  {!streamerMode && chat.isOfficial && <OfficialBadge />}
                  {chat.isSelf && selfPremium && <PremiumBadge size={14} compact />}
                  {!streamerMode && !chat.isSelf && (
                    <button
                      type="button"
                      disabled={!canEditName}
                      onClick={() => setEditing(true)}
                      aria-label="表示名を変更"
                      className="text-[var(--vy-text-dim)] transition-colors hover:text-[var(--vy-accent)]"
                    >
                      <IconEdit size={16} />
                    </button>
                  )}
                </div>
              )}
              {chat.left && (
                <span className="mt-2 rounded-full bg-[color-mix(in_oklab,var(--vy-danger)_18%,transparent)] px-2.5 py-0.5 text-xs font-medium text-[var(--vy-danger)]">
                  {chat.type === "friend" ? "アカウント削除済み" : "退出済み"}
                </span>
              )}
              {isBlocked && (
                <span className="mt-2 rounded-full bg-[color-mix(in_oklab,var(--vy-danger)_18%,transparent)] px-2.5 py-0.5 text-xs font-medium text-[var(--vy-danger)]">
                  ブロック中
                </span>
              )}
              {!streamerMode && (
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(chat.id).then(() => {
                      useStore.getState().showNotice("ID をコピーしました");
                    });
                  }}
                  title={`ID をコピー: ${chat.id}`}
                  className="mt-1 inline-flex items-center gap-1 rounded-full bg-[var(--vy-surface-2)]/80 px-2 py-0.5 font-mono text-[0.62rem] text-[var(--vy-text-dim)] transition-colors hover:bg-[var(--vy-surface-2)] hover:text-[var(--vy-text)]"
                >
                  <span>ID: {chat.id.length > 12 ? `${chat.id.slice(0, 8)}…${chat.id.slice(-4)}` : chat.id}</span>
                </button>
              )}
              {settings.showStatusMessage &&
                (chat.statusMessage ?? rich.statusMessage) && (
                  <p className="mt-1 text-sm text-[var(--vy-text-dim)]">
                    {maskPrivacyText(chat.statusMessage ?? rich.statusMessage ?? "", settings)}
                  </p>
                )}
            </div>
          </div>

          {!streamerMode && (chat.isOfficial || rich.userType === 2) && (
            <div className="mt-4">
              <span className="inline-flex w-fit items-center gap-1.5 rounded-full bg-[color-mix(in_oklab,var(--vy-accent)_16%,transparent)] px-2.5 py-1 text-xs font-medium text-[var(--vy-accent)]">
                <OfficialBadge className="ml-0" />
                公式アカウント
              </span>
            </div>
          )}

          {!streamerMode && (chat.left || isBlocked) && (
            <div className="mt-4 space-y-1 rounded-xl border border-[var(--vy-border)] bg-[var(--vy-surface-2)] px-3 py-2 text-sm">
              {chat.left && <p className="text-[var(--vy-danger)]">アカウントは削除済みです</p>}
              {isBlocked && (
                <p className="text-[var(--vy-danger)]">アカウントをブロックしています</p>
              )}
            </div>
          )}

          <div className="mt-6 grid grid-cols-3 gap-2">
            <Action
              icon={<IconPhone size={20} />}
              label="音声通話"
              disabled={!canStartCall(chat.id, "voice")}
              onClick={() => placeCall("voice")}
            />
            <Action
              icon={<IconVideo size={20} />}
              label="ビデオ通話"
              disabled={!canStartCall(chat.id, "video")}
              onClick={() => placeCall("video")}
            />
            <Action icon={<IconDownload size={20} />} label="トーク保存" onClick={() => void exportConversation()} />
          </div>

          {!streamerMode && accountId && chat.type === "group" && !chat.left && (
            <button
              type="button"
              onClick={() => setAlbumOpen(true)}
              className="mt-3 flex w-full items-center gap-3 rounded-xl border border-[var(--vy-border)] px-3 py-2.5 text-left transition-colors hover:bg-[var(--vy-surface-2)] focus-visible:ring-2 focus-visible:ring-[var(--vy-accent)] focus-visible:outline-none"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--vy-accent)]/15 text-[var(--vy-accent)]">
                <IconPhoto size={18} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium">アルバム</span>
                <span className="block text-xs text-[var(--vy-text-dim)]">共有された写真・動画を見る</span>
              </span>
            </button>
          )}

          {!streamerMode && settings.betaAgentI && chat.type === "friend" && !chat.isSelf && (
            <button
              type="button"
              disabled={!conversationText}
              onClick={() =>
                setAgentPrompt(
                  `次の「${name}」とのこれまでの会話を日本語で5行以内に要約してください。重要な決定、約束、TODOを含めてください。\n\n${conversationText}`,
                )
              }
              className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl border border-[var(--vy-border)] px-3 py-2.5 text-sm disabled:opacity-50"
            >
              AIでこの人との会話を要約
            </button>
          )}

          {!streamerMode &&
            settings.betaBlockCheckManual &&
            chat.type === "friend" &&
            !chat.isOfficial && (
              <div className="mt-3">
                <button
                  type="button"
                  disabled={verifyBusy}
                  onClick={() => void verifyBlockStatus()}
                  className="w-full rounded-xl border border-[var(--vy-border)] px-3 py-2 text-sm transition-colors hover:bg-[var(--vy-surface-2)] disabled:opacity-50"
                >
                  {verifyBusy ? "ブロック状態を確認中…" : "ブロック状態を確認"}
                </button>
                {verifyMsg && <p className="mt-1 text-xs text-[var(--vy-text-dim)]">{maskPrivacyText(verifyMsg, settings)}</p>}
              </div>
            )}

          {!streamerMode && !chat.isSelf && chat.type === "friend" && !chat.left && <div className="mt-3 space-y-2">
            {friendship.contact && <button type="button" disabled={friendship.busy || (!friendship.contact.isFriend && (isBlocked || friendship.contact.isBlocked || friendship.contact.blockedStale))} onClick={() => void friendship.changeFriend()} className="w-full rounded-xl border border-[var(--vy-border)] p-2 text-sm disabled:opacity-50">{friendship.busy ? "処理中…" : friendship.contact.isFriend ? "友だちから削除" : "友だちに追加"}</button>}
            {friendship.contact?.blockedStale && <p role="status" className="text-xs">ブロック情報は古い可能性があります。</p>}
            {friendship.error && <p role="alert" className="text-xs">{friendship.error}<button type="button" onClick={friendship.retry} className="ml-2 underline">再試行</button></p>}
          </div>}
          {chat.type === "friend" && !chat.isSelf && commonGroups.length > 0 && (
            <div className="mt-6">
              <div className="mb-2 flex items-center gap-2 text-xs font-medium text-[var(--vy-text-dim)]">
                <IconUsers size={15} />
                共通のグループ ({commonGroups.length})
              </div>
              <div className="overflow-hidden rounded-xl border border-[var(--vy-border)]">
                {commonGroups.map((g, i) => (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => {
                      setProfileDrawer(false);
                      openChat(g.id);
                    }}
                    className="flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors hover:bg-[var(--vy-surface-2)] focus-visible:ring-2 focus-visible:ring-[var(--vy-accent)] focus-visible:outline-none"
                    style={i > 0 ? { borderTop: "1px solid var(--vy-border)" } : undefined}
                  >
                    <Avatar glyph={privacy.avatars ? "•" : g.avatar} color={g.color} size={36} imageUrl={privacy.avatars ? undefined : g.avatarUrl} />
                    <span className="truncate text-sm font-medium">{maskPrivacyText(displayName(g, privacy.names), settings)}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {chat.type === "group" && chat.members && !chat.left && (
            <div className="mt-6">
              <div className="mb-2 flex items-center gap-2 text-xs font-medium text-[var(--vy-text-dim)]">
                <IconUsers size={15} />
                メンバー {chat.members.length}人
              </div>
              <div className="overflow-hidden rounded-xl border border-[var(--vy-border)]">
                {chat.members.map((m, i) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => openMemberProfile(chat.id, m.id)}
                    className="flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors hover:bg-[var(--vy-surface-2)] focus-visible:ring-2 focus-visible:ring-[var(--vy-accent)] focus-visible:outline-none"
                    style={i > 0 ? { borderTop: "1px solid var(--vy-border)" } : undefined}
                  >
                    <Avatar
                      glyph={privacy.avatars ? "•" : m.avatar}
                      color={m.color}
                      size={36}
                      imageUrl={privacy.avatars ? undefined : m.avatarUrl}
                    />
                    <span className="truncate text-sm font-medium">
                      {streamerMode
                        ? "メンバー"
                        : looksLikeMid(m.name)
                          ? membersLoading
                            ? "取得中…"
                            : `${m.name.slice(0, 12)}…`
                          : maskPrivacyText(m.name, settings)}
                    </span>
                  </button>
                ))}
              </div>
              {!streamerMode && accountId && (
                <InviteToGroupRow
                  chatMid={chat.id}
                  accountId={accountId}
                  onDone={(msg) => setActionMsg(msg)}
                />
              )}
            </div>
          )}

          {!streamerMode && !chat.isSelf && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void leaveOrBlock()}
              className="mt-6 flex w-full items-center gap-3 rounded-xl border border-[var(--vy-border)] px-4 py-3 text-sm font-medium text-[var(--vy-danger)] transition-colors hover:bg-[color-mix(in_oklab,var(--vy-danger)_12%,transparent)] focus-visible:ring-2 focus-visible:ring-[var(--vy-danger)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
            >
              <IconLogout size={18} />
              {chat.type === "group"
                ? chat.left
                  ? busy
                    ? "削除中…"
                    : "一覧から削除"
                  : busy
                    ? "退出中…"
                    : "グループを退出"
                : isBlocked
                  ? busy
                    ? "解除中…"
                    : "ブロックを解除"
                  : busy
                    ? "処理中…"
                    : "ブロック"}
            </button>
          )}
          {!privacy.names && actionMsg && <p className="mt-2 text-xs text-[var(--vy-text-dim)]">{maskPrivacyText(actionMsg, settings)}</p>}
        </div>
        )}
      </aside>
      {sharedZoomIdx !== null && sharedMedia[sharedZoomIdx]?.imageSrc && (
        <MediaLightbox
          src={sharedMedia[sharedZoomIdx]!.imageSrc!}
          kind={sharedMedia[sharedZoomIdx]!.kind === "video" ? "video" : "image"}
          position={`${sharedZoomIdx + 1} / ${sharedMedia.length}`}
          onPrevious={
            sharedZoomIdx > 0 ? () => setSharedZoomIdx((i) => (i !== null && i > 0 ? i - 1 : i)) : undefined
          }
          onNext={
            sharedZoomIdx < sharedMedia.length - 1
              ? () => setSharedZoomIdx((i) => (i !== null && i < sharedMedia.length - 1 ? i + 1 : i))
              : undefined
          }
          onClose={() => setSharedZoomIdx(null)}
        />
      )}
      {albumOpen && accountId && <AlbumModal accountId={accountId} chatId={chat.id} onClose={() => setAlbumOpen(false)} />}
      {zoomImage && !privacy.avatars && <MediaLightbox src={lineAvatarUrl(zoomImage) ?? ""} alt="プロフィール画像" onClose={() => setZoomImage(null)} />}
      {agentPrompt && !privacy.names && maskPrivacyText(agentPrompt, settings) === agentPrompt && (
        <AgentIActionDialog
          title={`${name}との会話の要約`}
          prompt={agentPrompt}
          onClose={() => setAgentPrompt(null)}
        />
      )}
    </>
  );
}

function Action({
  icon,
  label,
  onClick,
  disabled,
}: {
  icon: React.ReactNode;
  label: string;
  onClick?: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex flex-col items-center gap-1.5 rounded-xl bg-[var(--vy-surface-2)] py-3 text-xs font-medium transition-colors hover:bg-[color-mix(in_oklab,var(--vy-accent)_16%,var(--vy-surface-2))] focus-visible:ring-2 focus-visible:ring-[var(--vy-accent)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40"
    >
      <span style={{ color: "var(--vy-accent)" }}>{icon}</span>
      {label}
    </button>
  );
}

function InviteToGroupRow({
  chatMid,
  accountId,
  onDone,
}: {
  chatMid: string;
  accountId: string;
  onDone: (msg: string) => void;
}) {
  const { open, setOpen, mids, setMids, busy, invite } = useGroupInvitation(chatMid, accountId, onDone);

  return (
    <div className="mt-3">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="text-xs font-medium text-[var(--vy-accent)]"
      >
        {open ? "招待を閉じる" : "メンバーを招待"}
      </button>
      {open && (
        <div className="mt-2 space-y-2 rounded-xl border border-[var(--vy-border)] p-3">
          <textarea
            value={mids}
            onChange={(e) => setMids(e.target.value)}
            placeholder="招待する mid（改行またはカンマ区切り）"
            rows={3}
            className="w-full rounded-lg border border-[var(--vy-border)] bg-[var(--vy-surface-2)] px-3 py-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-[var(--vy-accent)]"
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => void invite()}
            className="w-full rounded-lg py-2 text-xs font-semibold text-[var(--vy-accent-contrast)] disabled:opacity-50"
            style={{ background: "var(--vy-accent)" }}
          >
            {busy ? "招待中…" : "招待する"}
          </button>
        </div>
      )}
    </div>
  );
}

export function useGroupInvitation(chatMid: string, accountId: string | null, onDone: (message: string) => void) {
  const [open, setOpen] = useState(false);
  const [mids, setMids] = useState("");
  const [busy, setBusy] = useState(false);

  const invite = async () => {
    if (!accountId) return;
    const list = mids
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter((s) => s.startsWith("u"));
    if (list.length === 0) {
      onDone("招待する mid（u…）を入力してください");
      return;
    }
    setBusy(true);
    try {
      const res = await api.line.inviteToGroup(accountId, chatMid, list);
      if (!res.ok) {
        onDone(res.error || "招待に失敗しました");
        return;
      }
      onDone(`${list.length}人を招待しました`);
      setMids("");
      setOpen(false);
    } catch (e) {
      onDone(e instanceof Error ? e.message : "招待に失敗しました");
    } finally {
      setBusy(false);
    }
  };

  return { open, setOpen, mids, setMids, busy, invite };
}
