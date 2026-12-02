import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type UIEvent,
  type DragEvent,
} from "react";
import { useStore, displayName, formatTime, type Message } from "@/lib/store";
import { cn } from "@/lib/utils";
import { useVirtualList, type VirtualRow } from "@/hooks/useVirtualList";
import { useGroupCallStatus } from "@/hooks/useGroupCallStatus";
import { GroupCallBanner } from "@/components/call-event-message";
import { MessageBubble } from "@/components/message-bubble";
import { MessageInput } from "@/components/message-input";
import { ProfileDrawer } from "@/components/profile-drawer";
import { MemberProfilePopover } from "@/components/member-profile";
import { MessageContextMenu, type MenuItem } from "@/components/message-context-menu";
import { Avatar } from "@/components/vy-ui";
import { OfficialBadge } from "@/components/official-badge";
import {
  IconArrowLeft,
  IconSearch,
  IconMore,
  IconClose,
  IconChevron,
  IconBell,
  IconBellOff,
  IconPalette,
  IconArrowDown,
  IconMemo,
  IconPin,
  IconRefresh,
  IconTag,
  IconPhoto,
  IconPaperclip,
  IconUsers,
  IconAtSign,
  IconCopy,
  IconDownload,
} from "@/components/icons";
import { useBackNavigation } from "@/hooks/useBackNavigation";
import { copyText, downloadUrl } from "@/utils/clipboard";
import { mediaDownloadName } from "@/utils/mediaDownloadName";
import { isExternalFileDrag, hasVisualMediaFiles } from "@/lib/fileDrop";
import { AgentIActionDialog } from "@/components/agent-i-action-dialog";
import { isNearScrollBottom } from "@/lib/chatScroll";
import { shareImageMediaGroup } from "@/lib/mediaGroup";
import { emitAppEvent, onAppEvent, type ChatPresentation } from "@/lib/appEvents";
import { isDesktopInteraction } from "@/lib/interactionEnvironment";
import { useDesignTheme } from "@/ui/design-theme";
import { isComposeMode } from "@/ui/design-system-store";
import { compareMessagesOldestFirst } from "@/lib/messageOrder";
import { announcementMessageId, removeChatAnnouncement } from "@/lib/chatActions";
import { useMessageSearch } from "@/lib/searchMessages";
import { searchPaneMessages } from "@/lib/searchPane";
import { dispatchSearchCommand, searchPresentation } from "@/lib/searchController";
import { maskPrivacyText, privacyPresentation } from "@/lib/settingsPreferences";

function dayLabel(ts: number): string {
  const d = new Date(ts);
  const today = new Date();
  const isToday = d.toDateString() === today.toDateString();
  if (isToday) return "今日";
  const y = new Date(today);
  y.setDate(today.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return "昨日";
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

type MsgRow =
  | { key: string; kind: "day"; label: string }
  | { key: string; kind: "unread"; label: string }
  | {
      key: string;
      kind: "msg";
      message: Message;
      mediaGroup?: Message[];
      index: number;
      sameAuthorAsPrev: boolean;
      sameAuthorAsNext: boolean;
      isMatch: boolean;
      isActive: boolean;
      flash: boolean;
      searching: boolean;
      highlight?: string;
    };

type ChatAreaProps = {
  chatId?: string;
  paneCount?: number;
  onFocus?: () => void;
  onClosePane?: () => void;
  reserveSidebarToggle?: boolean;
  onPaneDragStart?: (event: DragEvent<HTMLDivElement>) => void;
};

function ChatAreaBase({
  chatId,
  paneCount = 1,
  onFocus,
  onClosePane,
  reserveSidebarToggle = true,
  onPaneDragStart,
}: ChatAreaProps) {
  const desktopInteraction = isDesktopInteraction();
  const storeActiveChatId = useStore((s) => s.activeChatId);
  const { theme, mode } = useDesignTheme();
  const activeChatId = chatId ?? storeActiveChatId;
  const isFocusedPane = !chatId || storeActiveChatId === activeChatId;
  const chats = useStore((s) => s.chats);
  const messages = useStore((s) => s.messages);
  const unreadStart = useStore((s) => activeChatId ? s.unreadBoundaries[activeChatId]?.messageId : null);
  const setScreen = useStore((s) => s.setScreen);
  const closeChat = useStore((s) => s.closeChat);
  const storedProfileOpen = useStore((s) => s.profileDrawerOpen);
  const profileOpen = storedProfileOpen && isFocusedPane;
  const setProfileDrawer = useStore((s) => s.setProfileDrawer);
  const streamerMode = useStore((s) => s.settings.streamerMode);
  const privacySettings = useStore(s => s.settings);
  const privacy = privacyPresentation(privacySettings);
  const agentEnabled = useStore((s) => s.settings.betaAgentI);
  const toggleMute = useStore((s) => s.toggleMute);
  const memberProfile = useStore((s) => s.memberProfile);
  const highlightMessageId = useStore((s) => s.highlightMessageId);
  const accountId = useStore((s) => s.accountId);
  const demoMode = useStore((s) => s.demoMode);
  const callRequest = useStore((s) => s.callRequest);
  const requestCall = useStore((s) => s.requestCall);
  const refreshMessages = useStore((s) => s.refreshMessages);
  const showNotice = useStore((s) => s.showNotice);
  const markChatRead = useStore((s) => s.markChatRead);
  const scrollToMessage = useStore((s) => s.scrollToMessage);
  const announcements = useStore((s) => s.announcements);
  const openReadersMessageId = useStore((s) =>
    s.readersPanel?.chatId === activeChatId ? s.readersPanel.messageId : null,
  );
  const blockedMids = useStore((s) => s.blockedMids);
  const lockedChatMids = useStore((s) => s.lockedChatMids);

  const { controller: searchController, state: search } = useMessageSearch(accountId, activeChatId, demoMode);
  const [panel, setPanel] = useState<{ x: number; y: number } | null>(null);
  const [refreshingChat, setRefreshingChat] = useState<string | null>(null);
  const refreshKey = `${accountId}:${activeChatId}`;
  const refreshCurrentChat = async () => {
    if (!activeChatId || !accountId || demoMode || refreshingChat === refreshKey) return;
    const key = refreshKey;
    setRefreshingChat(key);
    try {
      await refreshMessages(activeChatId, { force: true });
    } catch {
      if (useStore.getState().accountId === accountId) {
        showNotice("トークを再取得できませんでした。もう一度お試しください");
      }
    } finally {
      setRefreshingChat((current) => (current === key ? null : current));
    }
  };
  const [agentPrompt, setAgentPrompt] = useState<string | null>(null);
  const [olderState, setOlderState] = useState({ hasMore: true, loading: false });
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const [announcementExpandedByChat, setAnnouncementExpandedByChat] = useState<
    Record<string, boolean>
  >({});
  const dragDepthRef = useRef(0);
  const [fileDragActive, setFileDragActive] = useState(false);
  const [dropZone, setDropZone] = useState<"media" | "file">("media");
  const [floatingDate, setFloatingDate] = useState<string | null>(null);
  const floatingDateTimerRef = useRef<number | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const lastSelectedIdRef = useRef<string | null>(null);
  const [mentionCursor, setMentionCursor] = useState(0);
  const selectionMode = selectedIds.length > 0;
  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selfMid = useStore((s) => s.self?.mid);

  const clearSelection = useCallback(() => {
    setSelectedIds([]);
    lastSelectedIdRef.current = null;
  }, []);

  useBackNavigation(selectionMode && isFocusedPane, clearSelection);

  useEffect(() => {
    clearSelection();
    setMentionCursor(0);
    setFloatingDate(null);
  }, [activeChatId, clearSelection]);

  // Ctrl+F / Cmd+F でフォーカス中ペインのトーク内検索を開く
  useEffect(() => {
    const onOpenSearch = () => {
      if (!isFocusedPane) return;
      searchController.open();
    };
    window.addEventListener("vyline:open-chat-search", onOpenSearch);
    return () => window.removeEventListener("vyline:open-chat-search", onOpenSearch);
  }, [isFocusedPane, searchController]);

  // Escape で複数選択モードを解除
  useEffect(() => {
    if (!selectionMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        clearSelection();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectionMode, clearSelection]);
  const [dragHasVisualMedia, setDragHasVisualMedia] = useState(true);

  const chat = chats.find((c) => c.id === activeChatId) ?? null;
  const announcementExpanded = activeChatId
    ? (announcementExpandedByChat[activeChatId] ?? false)
    : false;
  const updateProfileDrawer = useCallback(
    (open: boolean) => {
      onFocus?.();
      setProfileDrawer(open);
    },
    [onFocus, setProfileDrawer],
  );
  const closeCurrentChat = useCallback(() => {
    onFocus?.();
    if (onClosePane) onClosePane();
    else closeChat();
  }, [closeChat, onClosePane, onFocus]);

  const chatMessages = useMemo(
    () => messages.filter((m) => m.chatId === activeChatId).sort(compareMessagesOldestFirst),
    [messages, activeChatId],
  );
  const displayMessages = useMemo(
    () => searchPaneMessages(search, messages, accountId, activeChatId)
      .filter((m) => m.chatId === activeChatId).sort(compareMessagesOldestFirst),
    [messages, activeChatId, accountId, search.window],
  );

  const latestGroupCallEvent = chatMessages
    .filter((message) => message.kind === "call" && message.callMeta?.group)
    .at(-1);
  const groupCall = useGroupCallStatus(
    demoMode ? null : accountId,
    activeChatId ?? undefined,
    latestGroupCallEvent?.id,
  );
  const joinGroupCall = useCallback(() => {
    if (!chat || !groupCall || callRequest || useStore.getState().accountId !== accountId) return;
    const label = groupCall.kind === "video" ? "ビデオ通話" : "音声通話";
    if (!window.confirm(`${displayName(chat, streamerMode)} の${label}に参加しますか？`)) return;
    requestCall(chat.id, groupCall.kind, true);
  }, [accountId, callRequest, chat, groupCall, requestCall, streamerMode]);

  const matches = useMemo(() => search.hits.map((hit) => hit.id), [search.hits]);

  const activeMatchId = matches.length ? matches[search.index % matches.length] : null;
  const presentation = useMemo<ChatPresentation | null>(
    () =>
      activeChatId
        ? {
            chatId: activeChatId,
            accountId,
            search: searchPresentation(search, privacySettings),
            groupCall: groupCall
              ? { kind: groupCall.kind, memberCount: groupCall.memberCount }
              : null,
            joiningCall: !!callRequest,
            refreshing: refreshingChat === refreshKey,
            announcementExpanded,
          }
        : null,
    [
      activeChatId,
      accountId,
      search,
      privacySettings,
      matches.length,
      activeMatchId,
      groupCall,
      callRequest,
      refreshingChat,
      refreshKey,
      announcementExpanded,
    ],
  );
  useEffect(() => {
    if (!presentation) return;
    emitAppEvent("chat:presentation", presentation);
    return onAppEvent("chat:presentation-request", ({ chatId }) => {
      if (chatId === presentation.chatId) emitAppEvent("chat:presentation", presentation);
    });
  }, [presentation]);
  useEffect(
    () =>
      onAppEvent("chat:ui-command", (command) => {
        if (command.chatId !== activeChatId || useStore.getState().accountId !== accountId) return;
        if (dispatchSearchCommand(searchController, command.action, command.value)) return;
        switch (command.action) {
          case "announcement-toggle":
            if (activeChatId)
              setAnnouncementExpandedByChat((current) => ({
                ...current,
                [activeChatId]: !(current[activeChatId] ?? false),
              }));
            break;
          case "refresh":
            void refreshCurrentChat();
            break;
          case "join-call":
            joinGroupCall();
            break;
          case "menu":
            setPanel({ x: command.x ?? 16, y: command.y ?? 16 });
            break;
        }
      }),
    [activeChatId, accountId, searchController, refreshCurrentChat, joinGroupCall],
  );

  const rows = useMemo<VirtualRow<MsgRow>[]>(() => {
    const out: VirtualRow<MsgRow>[] = [];
    let lastDay = "";
    const searching = search.open && search.hits.length > 0;
    const q = search.query;
    for (let i = 0; i < displayMessages.length; i++) {
      const m = displayMessages[i]!;
      if (m.id === unreadStart) out.push({ key: `unread-${m.id}`, item: { key: `unread-${m.id}`, kind: "unread", label: "ここから未読メッセージ" } });
      const dl = dayLabel(m.createdAt);
      if (dl !== lastDay) {
        lastDay = dl;
        out.push({ key: `day-${m.id}`, item: { key: `day-${m.id}`, kind: "day", label: dl } });
      }
      const prev = displayMessages[i - 1];
      const mediaGroup = m.mediaGroup && !m.replyToId ? [m] : undefined;
      if (mediaGroup) {
        while (
          i + 1 < displayMessages.length &&
          displayMessages[i + 1]!.id !== unreadStart &&
          shareImageMediaGroup(mediaGroup[mediaGroup.length - 1]!, displayMessages[i + 1]!)
        ) {
          mediaGroup.push(displayMessages[i + 1]!);
          i++;
        }
        mediaGroup.sort(
          (left, right) =>
            (left.mediaGroup?.sequence ?? Number.MAX_SAFE_INTEGER) -
            (right.mediaGroup?.sequence ?? Number.MAX_SAFE_INTEGER),
        );
      }
      const primaryMessage = mediaGroup?.[0] ?? m;
      const lastInRow = mediaGroup?.[mediaGroup.length - 1] ?? primaryMessage;
      const next = displayMessages[i + 1];
      const sameAuthorAsNext =
        next && next.id !== unreadStart && next.authorId === lastInRow.authorId && dayLabel(next.createdAt) === dl;
      const sameAuthorAsPrev =
        prev && primaryMessage.id !== unreadStart && prev.authorId === primaryMessage.authorId && dayLabel(prev.createdAt) === lastDay;
      const groupIds = mediaGroup?.map((item) => item.id) ?? [primaryMessage.id];
      out.push({
        key: `msg-${primaryMessage.id}`,
        item: {
          key: `msg-${primaryMessage.id}`,
          kind: "msg",
          message: primaryMessage,
          mediaGroup: mediaGroup && mediaGroup.length > 1 ? mediaGroup : undefined,
          index: i,
          sameAuthorAsPrev: Boolean(sameAuthorAsPrev),
          sameAuthorAsNext: Boolean(sameAuthorAsNext),
          isMatch: groupIds.some((id) => matches.includes(id)),
          isActive: groupIds.includes(activeMatchId ?? ""),
          flash: groupIds.includes(highlightMessageId ?? ""),
          searching,
          highlight: searching ? (search.regex ? search.hits.find((hit) => groupIds.includes(hit.id))?.highlight : q) : undefined,
        },
      });
    }
    return out;
  }, [displayMessages, matches, search.open, search.query, search.regex, search.hits, activeMatchId, highlightMessageId, unreadStart]);

  const estimateMsgHeight = useCallback((row: MsgRow): number => {
    if (row.kind === "unread") return 56;
    if (row.kind === "day") return 40;
    if (row.mediaGroup && row.mediaGroup.length > 1) {
      return row.mediaGroup.length <= 2 ? 210 : 300;
    }
    const m = row.message!;
    if (m.kind === "sticker") return 160;
    if (m.kind === "image" || m.kind === "video") return 220;
    if (m.kind === "flex" || m.kind === "rich") return 300;
    if (m.kind === "emoji") return 90;
    if (m.kind === "call") return 60;
    return 60 + (m.text?.length ?? 0) * 0.35;
  }, []);
  const {
    containerRef,
    onScroll,
    visibleRows,
    hasMeasured,
    topSpacer,
    bottomSpacer,
    rowRef,
    scrollToMessagePosition,
    scrollToBottom,
    releaseAutoPosition,
  } = useVirtualList<MsgRow>({
    rows,
    estimateHeight: estimateMsgHeight,
    resetKey: activeChatId ?? null,
    initialScrollToBottom: true,
  });
  const messageListRef = useRef<HTMLDivElement>(null);
  const latestSyncRef = useRef<{ chatId: string; task: Promise<void> } | null>(null);
  const scrollToLatest = useCallback(
    (behavior: ScrollBehavior = "smooth") => {
      searchController.latest();
      scrollToBottom(behavior);
      if (!activeChatId || demoMode || latestSyncRef.current?.chatId === activeChatId) return;
      const syncingChatId = activeChatId;
      let task!: Promise<void>;
      task = refreshMessages(syncingChatId, { force: true })
        .catch(() => undefined)
        .finally(() => {
          if (latestSyncRef.current?.task === task) latestSyncRef.current = null;
        });
      latestSyncRef.current = { chatId: syncingChatId, task };
    },
    [activeChatId, demoMode, refreshMessages, scrollToBottom, searchController],
  );

  const syncedChatRef = useRef<string | null>(null);
  useEffect(() => {
    if (!activeChatId) {
      syncedChatRef.current = null;
      return;
    }
    const firstVisibleSync = syncedChatRef.current !== activeChatId;
    if (!firstVisibleSync && !isFocusedPane) return;
    syncedChatRef.current = activeChatId;
    if (demoMode) return;

    let cancelled = false;
    const syncingChatId = activeChatId;
    void (async () => {
      // 再入室時はまずSQLite/ローカルキャッシュを即表示する。
      // foreground の強制同期が一時的にタイムアウトしても空画面を確定させない。
      await refreshMessages(syncingChatId).catch(() => undefined);
      if (cancelled) return;

      try {
        await refreshMessages(syncingChatId, { force: true });
      } catch {
        if (!cancelled && syncedChatRef.current === syncingChatId) {
          syncedChatRef.current = null;
        }
        return;
      }
      if (cancelled) return;

      // 非フォーカスペインは表示だけ同期し、既読通知は現在操作中のペインだけ送る。
      if (useStore.getState().activeChatId !== syncingChatId) return;
      await markChatRead(syncingChatId).catch(() => undefined);
    })();
    return () => {
      cancelled = true;
    };
  }, [activeChatId, demoMode, isFocusedPane, markChatRead, refreshMessages]);

  const syncBottomButton = useCallback(
    (element: HTMLDivElement | null = containerRef.current) => {
      if (!element) {
        setShowScrollToBottom(false);
        return;
      }
      setShowScrollToBottom(
        !isNearScrollBottom({
          scrollTop: element.scrollTop,
          scrollHeight: element.scrollHeight,
          clientHeight: element.clientHeight,
        }),
      );
    },
    [containerRef],
  );

  const toggleAnnouncementExpanded = useCallback(() => {
    if (!activeChatId) return;
    setAnnouncementExpandedByChat((current) => ({
      ...current,
      [activeChatId]: !(current[activeChatId] ?? false),
    }));
  }, [activeChatId]);

  const olderBoundaryArmedRef = useRef(true);
  const lastUserScrollIntentAtRef = useRef(0);
  const nearBottomRef = useRef(true);
  const requestOlderMessages = useCallback(() => {
    if (search.window) {
      if (search.window.hasOlder) void searchController.pageContext("before");
      return;
    }
    if (!activeChatId || olderState.loading || !olderState.hasMore) return;
    releaseAutoPosition();
    emitAppEvent("history:load-older", { chatMid: activeChatId });
  }, [activeChatId, olderState, releaseAutoPosition, search.window, searchController]);

  const mentionMessageIds = useMemo(() => {
    if (!selfMid) return [];
    return displayMessages
      .filter(
        (m) =>
          m.authorId !== "me" &&
          !m.messageState.startsWith("revoked") &&
          m.mentions?.some((mt) => mt.all || mt.mid === selfMid),
      )
      .map((m) => m.id);
  }, [displayMessages, selfMid]);

  const handleToggleSelect = useCallback(
    (messageId: string, shiftKey: boolean) => {
      setSelectedIds((prev) => {
        if (shiftKey && lastSelectedIdRef.current) {
          const ordered = displayMessages
            .filter((m) => !m.messageState.startsWith("revoked"))
            .map((m) => m.id);
          const a = ordered.indexOf(lastSelectedIdRef.current);
          const b = ordered.indexOf(messageId);
          if (a !== -1 && b !== -1) {
            const [lo, hi] = a < b ? [a, b] : [b, a];
            const merged = new Set(prev);
            for (let i = lo; i <= hi; i += 1) merged.add(ordered[i]!);
            return [...merged];
          }
        }
        lastSelectedIdRef.current = messageId;
        return prev.includes(messageId)
          ? prev.filter((id) => id !== messageId)
          : [...prev, messageId];
      });
    },
    [displayMessages],
  );

  const handleStartSelect = useCallback((messageId: string) => {
    lastSelectedIdRef.current = messageId;
    setSelectedIds([messageId]);
  }, []);

  const selectedMessages = useMemo(
    () => displayMessages.filter((m) => selectedIdSet.has(m.id)),
    [displayMessages, selectedIdSet],
  );

  const selectedMediaMessages = useMemo(
    () =>
      selectedMessages.filter(
        (m) => (m.kind === "image" || m.kind === "video") && Boolean(m.imageSrc),
      ),
    [selectedMessages],
  );

  const copySelectedMessages = useCallback(() => {
    if (!selectedMessages.length || !chat) return;
    const text = selectedMessages
      .map((m) => {
        const who =
          m.authorId === "me"
            ? "自分"
            : chat.members?.find((mem) => mem.id === m.authorId)?.name ?? chat.name;
        const body = m.text || m.altText || `[${m.kind}]`;
        return `${who} (${formatTime(m.createdAt)}): ${body}`;
      })
      .join("\n");
    void copyText(text);
    useStore.getState().showNotice(`${selectedMessages.length}件のメッセージをコピーしました`);
    clearSelection();
  }, [selectedMessages, chat, clearSelection]);

  const downloadSelectedMedia = useCallback(() => {
    selectedMediaMessages.forEach((item, idx) => {
      if (!item.imageSrc) return;
      const base = item.imageSrc.replace(/preview=1/, "preview=0");
      const href = `${base}${base.includes("?") ? "&" : "?"}download=1`;
      const filename = mediaDownloadName(
        item.createdAt,
        item.id,
        item.kind === "video" ? "mp4" : "jpg",
      );
      if (idx === 0) downloadUrl(href, filename);
      else window.setTimeout(() => downloadUrl(href, filename), idx * 180);
    });
    clearSelection();
  }, [selectedMediaMessages, clearSelection]);

  const jumpToNextMention = useCallback(() => {
    if (!mentionMessageIds.length) return;
    const idx = mentionCursor % mentionMessageIds.length;
    const targetId = mentionMessageIds[mentionMessageIds.length - 1 - idx];
    setMentionCursor((c) => (c + 1) % mentionMessageIds.length);
    if (targetId) scrollToMessage(targetId);
  }, [mentionCursor, mentionMessageIds, scrollToMessage]);

  const handleMessageScroll = useCallback(
    (event: UIEvent<HTMLDivElement>) => {
      onScroll(event);
      syncBottomButton(event.currentTarget);
      // 手動スクロール中かつ上部日付ラベルが流れた時だけフローティング日付ピルを表示
      const userScrolling = performance.now() - lastUserScrollIntentAtRef.current < 1_500;
      if (userScrolling && event.currentTarget.scrollTop > 140) {
        const firstMsgRow = visibleRows.find((r) => r.item.kind === "msg");
        if (firstMsgRow && firstMsgRow.item.kind === "msg") {
          const label = dayLabel(firstMsgRow.item.message.createdAt);
          setFloatingDate(label);
          if (floatingDateTimerRef.current) window.clearTimeout(floatingDateTimerRef.current);
          floatingDateTimerRef.current = window.setTimeout(() => setFloatingDate(null), 1100);
        }
      }
      const viewport = event.currentTarget;
      nearBottomRef.current = viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop < 120;
      const top = event.currentTarget.scrollTop;
      if (top > 240) {
        olderBoundaryArmedRef.current = true;
        return;
      }
      const userDriven = performance.now() - lastUserScrollIntentAtRef.current < 1_500;
      if (
        top <= 80 &&
        userDriven &&
        olderBoundaryArmedRef.current &&
        olderState.hasMore &&
        !olderState.loading
      ) {
        // wheel / touch / scrollbar 操作で実際に上端へ到達した時だけ1ページ。
        // 初期レイアウトやプログラムによる scrollTop 変更では取得しない。
        olderBoundaryArmedRef.current = false;
        requestOlderMessages();
      }
    },
    [olderState.hasMore, olderState.loading, onScroll, requestOlderMessages, syncBottomButton, visibleRows],
  );

  useLayoutEffect(() => {
    const frame = requestAnimationFrame(() => syncBottomButton());
    return () => cancelAnimationFrame(frame);
  }, [activeChatId, bottomSpacer, displayMessages.length, hasMeasured, syncBottomButton, topSpacer]);

  useEffect(() => {
    const viewport = containerRef.current;
    const content = messageListRef.current;
    if (!viewport || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => syncBottomButton(viewport));
    observer.observe(viewport);
    if (content) observer.observe(content);
    return () => observer.disconnect();
  }, [activeChatId, containerRef, syncBottomButton]);

  useEffect(() => {
    olderBoundaryArmedRef.current = true;
    // 前のトークの検索語を持ち越すと、新しいトークの非一致メッセージが薄く表示される。
    setOlderState({ hasMore: true, loading: false });
    return onAppEvent("history:state", (detail) => {
      if (detail.chatMid !== activeChatId) return;
      const next = { hasMore: detail.hasMore, loading: detail.loading };
      setOlderState(next);
    });
  }, [activeChatId]);

  const openedChatRef = useRef<string | null>(null);
  const openedTargetRef = useRef<string | null>(null);
  const chatOpenedAtRef = useRef(0);

  useEffect(() => {
    openedChatRef.current = null;
    openedTargetRef.current = null;
    chatOpenedAtRef.current = performance.now();
  }, [activeChatId]);

  // トークを開いた瞬間は「未読があれば未読境界、なければ最下部」へ確実に配置する。
  // チャット切替直後に最新メッセージや未読境界が遅延到着した場合も、ユーザー操作前であれば追従する。
  useEffect(() => {
    if (!activeChatId || !rows.length || !hasMeasured) return;
    const userActedSinceOpen = lastUserScrollIntentAtRef.current > chatOpenedAtRef.current;
    if (userActedSinceOpen) return;

    const hasUnreadRow = Boolean(
      unreadStart && rows.some((row) => row.key === `unread-${unreadStart}`),
    );
    const targetKey = hasUnreadRow && unreadStart ? `unread-${unreadStart}` : "__bottom__";
    if (openedChatRef.current === activeChatId && openedTargetRef.current === targetKey) return;

    const frame = requestAnimationFrame(() => {
      if (lastUserScrollIntentAtRef.current > chatOpenedAtRef.current) return;
      openedChatRef.current = activeChatId;
      openedTargetRef.current = targetKey;
      if (hasUnreadRow && unreadStart) {
        scrollToMessagePosition(unreadStart, { behavior: "auto", center: false }, `unread-${unreadStart}`);
      } else {
        scrollToBottom("auto");
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [activeChatId, hasMeasured, rows, scrollToBottom, scrollToMessagePosition, unreadStart]);

  const lastMessageId = chatMessages.at(-1)?.id;
  const followRef = useRef<{ chatId: string | null | undefined; lastId: string | undefined }>({ chatId: null, lastId: undefined });
  useLayoutEffect(() => {
    const previous = followRef.current;
    followRef.current = { chatId: activeChatId, lastId: lastMessageId };
    if (previous.chatId !== activeChatId) { nearBottomRef.current = true; return; }
    if (search.window || !previous.lastId || previous.lastId === lastMessageId || openedChatRef.current !== activeChatId) return;
    if (nearBottomRef.current) scrollToBottom("auto");
  }, [activeChatId, lastMessageId, search.window, scrollToBottom]);

  // 返信ジャンプ（store.scrollToMessage → highlightMessageId）
  useEffect(() => {
    if (!highlightMessageId) return;
    const frame = requestAnimationFrame(() =>
      scrollToMessagePosition(highlightMessageId, { center: true }),
    );
    return () => cancelAnimationFrame(frame);
  }, [highlightMessageId, scrollToMessagePosition]);

  // 既読者一覧を開いた行が、最下部追従で画面外へ飛ばされないようにする。
  useEffect(() => {
    if (!openReadersMessageId) return;
    releaseAutoPosition();
  }, [openReadersMessageId, releaseAutoPosition]);

  // 検索ヒットへジャンプ
  const searchScrollId = rows.find(({ item }) => item.kind === "msg" &&
    (item.message.id === search.scrollId || item.mediaGroup?.some((message) => message.id === search.scrollId)))?.key.replace(/^msg-/, "");
  useEffect(() => {
    if (!searchScrollId) return;
    const frame = requestAnimationFrame(() => scrollToMessagePosition(searchScrollId, { center: true }));
    return () => cancelAnimationFrame(frame);
  }, [searchScrollId, search.window, scrollToMessagePosition]);

  if (!chat) {
    return (
      <div
        className="hidden h-full min-h-0 w-full flex-1 items-center justify-center bg-[var(--vy-chat-bg)] md:flex"
        data-pattern="0"
      >
        <div className="flex flex-col items-center gap-3 text-center">
          <span className="flex h-16 w-16 items-center justify-center rounded-full bg-[var(--vy-surface-2)] text-3xl opacity-60">
            💬
          </span>
          <div>
            <p className="text-sm font-medium text-[var(--vy-text-dim)]">
              チャットを選択してください
            </p>
            <p className="mt-1 text-xs text-[var(--vy-text-dim)] opacity-60">
              左のリストからトークを開くか、新しい会話を始めましょう
            </p>
          </div>
        </div>
      </div>
    );
  }

  const name = maskPrivacyText(displayName(chat, privacy.names), privacySettings);

  const todayText = chatMessages
    .filter(
      (m) => new Date(m.createdAt).toDateString() === new Date().toDateString() && m.text?.trim(),
    )
    .slice(-120)
    .map((m) => `${m.authorId === "me" ? "自分" : name}: ${m.text!.trim().slice(0, 800)}`)
    .join("\n");

  const panelItems: MenuItem[] = [
    {
      label: "このトークを再取得",
      icon: <IconRefresh size={16} />,
      onClick: () => void refreshCurrentChat(),
    },
    {
      label: "メッセージを検索",
      icon: <IconSearch size={16} />,
      onClick: searchController.open,
    },
    ...(agentEnabled
      ? [
          {
            label: "今日の会話をAIで要約",
            icon: <IconMemo size={16} />,
            onClick: () =>
              setAgentPrompt(
                todayText
                  ? `次の今日の会話を日本語で5行以内に要約してください。重要な話題、決定、TODOを含めてください。\n\n${todayText}`
                  : "今日の会話に要約できるテキストメッセージはありません。",
              ),
          },
        ]
      : []),
    {
      label: "一番下へスクロール",
      icon: <IconArrowDown size={16} />,
      onClick: () => {
        scrollToLatest("smooth");
        emitAppEvent("chat:scroll-latest", { chatId: chat.id });
      },
    },
    {
      label: chat.muted ? "ミュートを解除" : "通知をミュート",
      icon: chat.muted ? <IconBell size={16} /> : <IconBellOff size={16} />,
      onClick: () => toggleMute(chat.id),
    },
    {
      label: "VyTheme を開く",
      icon: <IconPalette size={16} />,
      onClick: () => setScreen("settings"),
    },
    {
      label: "プロフィールを表示",
      icon: <IconMore size={16} />,
      onClick: () => updateProfileDrawer(true),
    },
  ];

  const canDropFiles = Boolean(
    chat &&
      !(chat.type === "friend" && blockedMids.includes(chat.id)) &&
      !lockedChatMids.includes(chat.id),
  );

  const resolveDropZone = (event: DragEvent<HTMLDivElement>): "media" | "file" => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.height <= 0) return "media";
    return event.clientY - rect.top > rect.height * 0.56 ? "file" : "media";
  };

  return (
    <div className="flex h-full min-w-0 flex-1">
      <div
        data-vy-chat-drop-root="true"
        className="relative flex min-w-0 flex-1 flex-col"
        onDragEnter={(event) => {
          if (!canDropFiles || !isExternalFileDrag(event.dataTransfer)) return;
          event.preventDefault();
          dragDepthRef.current += 1;
          const items = Array.from(event.dataTransfer.items ?? []);
          const hasVisual =
            items.length === 0 ||
            items.some(
              (item) =>
                item.kind === "file" &&
                (!item.type || item.type.startsWith("image/") || item.type.startsWith("video/")),
            );
          setDragHasVisualMedia(hasVisual);
          setDropZone(resolveDropZone(event));
          setFileDragActive(true);
        }}
        onDragOver={(event) => {
          if (!canDropFiles || !isExternalFileDrag(event.dataTransfer)) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "copy";
          setDropZone(resolveDropZone(event));
          if (!fileDragActive) setFileDragActive(true);
        }}
        onDragLeave={(event) => {
          if (!isExternalFileDrag(event.dataTransfer)) return;
          dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
          if (dragDepthRef.current === 0 || !event.currentTarget.contains(event.relatedTarget as Node | null)) {
            dragDepthRef.current = 0;
            setFileDragActive(false);
          }
        }}
        onDrop={(event) => {
          if (!isExternalFileDrag(event.dataTransfer)) return;
          event.preventDefault();
          dragDepthRef.current = 0;
          setFileDragActive(false);
          if (!canDropFiles || !chat) return;
          const files = Array.from(event.dataTransfer.files ?? []);
          if (files.length === 0) return;
          const zone = resolveDropZone(event);
          const forceFile = zone === "file" || !hasVisualMediaFiles(files);
          onFocus?.();
          emitAppEvent("composer:drop-files", {
            chatId: chat.id,
            files,
            forceFile,
          });
        }}
      >
        {/* header */}
        <header
          className={cn(
            "vy-chat-header relative flex items-center gap-2 border-b border-[var(--vy-border)] bg-[var(--vy-surface)] px-3 py-2.5 md:gap-3 md:pr-4",
            reserveSidebarToggle ? "md:pl-16" : "md:pl-4",
          )}
        >
          <button
            type="button"
            onClick={closeCurrentChat}
            aria-label={paneCount > 1 ? "このトーク画面を閉じる" : "このトークを閉じて一覧に戻る"}
            title={paneCount > 1 ? "このトーク画面を閉じる" : "一覧に戻る"}
            className={cn(
              "vy-mobile-back vy-touch-target flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--vy-text-dim)] transition-colors hover:bg-[var(--vy-surface-2)] hover:text-[var(--vy-text)] focus-visible:ring-2 focus-visible:ring-[var(--vy-accent)] focus-visible:outline-none",
              paneCount <= 1 && "md:hidden",
            )}
          >
            {paneCount > 1 ? <IconClose size={18} /> : <IconArrowLeft size={20} />}
          </button>
          <button
            type="button"
            onClick={() => updateProfileDrawer(true)}
            className="flex min-w-0 flex-1 items-center gap-3 rounded-lg py-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-[var(--vy-accent)]"
          >
            <Avatar
              glyph={privacy.avatars ? "•" : chat.avatar}
              color={chat.color}
              size={36}
              online={chat.online}
              imageUrl={privacy.avatars ? undefined : chat.avatarUrl}
              icon={!privacy.avatars && chat.isSelf ? <IconMemo size={22} /> : undefined}
            />
            <span className="min-w-0">
              <span className="flex items-center gap-1.5">
                <span className="vy-chat-header-title truncate text-sm font-semibold">{name}</span>
                {chat.isOfficial && <OfficialBadge />}
                {chat.muted && (
                  <IconBellOff size={13} className="shrink-0 text-[var(--vy-text-dim)]" />
                )}
              </span>
              <span
                className="block truncate text-xs"
                style={{ color: chat.online ? "#3fd07d" : "var(--vy-text-dim)" }}
              >
                {maskPrivacyText(chat.status, privacySettings)}
              </span>
            </span>
          </button>
          {desktopInteraction && paneCount > 1 && onPaneDragStart && (
            <div
              data-vy-pane-drag-handle
              draggable
              onDragStart={onPaneDragStart}
              onPointerDown={(event) => event.stopPropagation()}
              title="ドラッグしてトーク画面を移動"
              aria-label="トーク画面をドラッグして再配置"
              className="vy-desktop-manipulator absolute left-1/2 top-1/2 z-20 hidden h-7 w-14 -translate-x-1/2 -translate-y-1/2 cursor-grab items-center justify-center rounded-full border border-[var(--vy-border)] bg-[var(--vy-surface-2)]/95 shadow-sm active:cursor-grabbing md:flex"
            >
              <span className="grid grid-cols-3 gap-1" aria-hidden>
                {Array.from({ length: 6 }, (_, index) => (
                  <span key={index} className="h-1 w-1 rounded-full bg-[var(--vy-text-dim)]" />
                ))}
              </span>
            </div>
          )}
          <HeaderButton
            className="max-sm:hidden"
            label="このトークを再取得"
            disabled={!accountId || demoMode || refreshingChat === refreshKey}
            busy={refreshingChat === refreshKey}
            onClick={() => void refreshCurrentChat()}
          >
            <IconRefresh
              size={19}
              className={refreshingChat === refreshKey ? "motion-safe:animate-spin" : undefined}
            />
          </HeaderButton>
          <HeaderButton
            label="検索"
            active={search.open}
            onClick={search.open ? searchController.close : searchController.open}
          >
            <IconSearch size={19} />
          </HeaderButton>
          <HeaderButton
            className="max-md:hidden"
            label={profileOpen ? "プロフィール・メンバーを閉じる" : "プロフィール・メンバーを開く"}
            active={profileOpen}
            onClick={() => updateProfileDrawer(!profileOpen)}
          >
            <IconUsers size={19} />
          </HeaderButton>
          <HeaderButton
            label="メニュー"
            onClick={(event) => {
              const rect = event.currentTarget.getBoundingClientRect();
              setPanel({ x: rect.right - 224, y: rect.bottom + 8 });
            }}
          >
            <IconMore size={19} />
          </HeaderButton>
        </header>

        {groupCall && (
          <GroupCallBanner
            memberCount={groupCall.memberCount}
            video={groupCall.kind === "video"}
            onJoin={joinGroupCall}
            joining={Boolean(callRequest)}
          />
        )}

        {/* in-chat search bar */}
        {search.open && (
          <div className="vy-fade-in flex items-center gap-2 border-b border-[var(--vy-border)] bg-[var(--vy-surface)] px-3 py-2 md:px-4">
            <div className="flex flex-1 items-center gap-2 rounded-xl bg-[var(--vy-surface-2)] px-3 py-2">
              <IconSearch size={16} className="text-[var(--vy-text-dim)]" />
              <input
                value={search.query}
                onChange={(e) => searchController.setQuery(e.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") searchController.close();
                  if (event.key === "Enter") void (event.shiftKey ? searchController.previous() : searchController.next());
                }}
                maxLength={512}
                placeholder={search.regex ? "正規表現で検索" : "このトーク内を検索"}
                aria-label="トーク内を検索"
                className="w-full bg-transparent text-sm outline-none placeholder:text-[var(--vy-text-dim)]"
              />
              <span className="shrink-0 text-xs tabular-nums text-[var(--vy-text-dim)]">
                {search.query.trim()
                  ? `${matches.length ? (search.index % matches.length) + 1 : 0}/${matches.length}${search.nextCursor ? "+" : ""}`
                  : ""}
              </span>
            </div>
            <button type="button" aria-label="正規表現検索を切り替え" aria-pressed={search.regex}
              onClick={() => searchController.setRegex(!search.regex)}
              className={cn("vy-touch-target h-9 rounded-lg border px-2 font-mono text-xs", search.regex
                ? "border-[var(--vy-accent)] text-[var(--vy-accent)]" : "border-[var(--vy-border)] text-[var(--vy-text-dim)]")}>
              .*
            </button>
            <button
              type="button"
              disabled={!matches.length || search.loading}
              onClick={() => void searchController.previous()}
              aria-label="前の一致"
              className="vy-touch-target flex h-9 w-9 items-center justify-center rounded-lg text-[var(--vy-text-dim)] transition-colors hover:bg-[var(--vy-surface-2)] hover:text-[var(--vy-text)] disabled:opacity-30"
            >
              <IconChevron size={16} className="-rotate-90" />
            </button>
            <button
              type="button"
              disabled={!matches.length || search.loading}
              onClick={() => void searchController.next()}
              aria-label="次の一致"
              className="vy-touch-target flex h-9 w-9 items-center justify-center rounded-lg text-[var(--vy-text-dim)] transition-colors hover:bg-[var(--vy-surface-2)] hover:text-[var(--vy-text)] disabled:opacity-30"
            >
              <IconChevron size={16} className="rotate-90" />
            </button>
            <button
              type="button"
              onClick={searchController.close}
              aria-label="検索を閉じる"
              className="vy-touch-target flex h-9 w-9 items-center justify-center rounded-lg text-[var(--vy-text-dim)] transition-colors hover:bg-[var(--vy-surface-2)] hover:text-[var(--vy-text)]"
            >
              <IconClose size={16} />
            </button>
          </div>
        )}

        {search.open && (
          <div className="border-b border-[var(--vy-border)] bg-[var(--vy-surface)] px-3 py-2 text-xs text-[var(--vy-text-dim)]">
            <div role="status" aria-live="polite" className="flex flex-wrap items-center gap-2">
              <span>{demoMode ? "表示中のトークを検索" : "このアカウントの端末に保存済みのトーク本文を検索（100件ずつ）"}</span>
              {(search.loading || search.contextLoading) && <span>読み込み中…</span>}
              {(search.loading || search.contextLoading) && <button type="button" onClick={searchController.cancel}>中断</button>}
              {search.nextCursor && <button type="button" disabled={search.loading} onClick={() => void searchController.more()}>さらに100件を検索</button>}
              {search.error && <><span role="alert">{search.error}</span><button type="button" onClick={searchController.retry}>再試行</button></>}
              {!!search.query.trim() && !search.loading && !search.error && !matches.length && <span>一致するメッセージはありません</span>}
            </div>
            {!!matches.length && <ol aria-label="検索結果" className="mt-2 max-h-32 overflow-y-auto">
              {search.hits.map((hit, index) => <li key={hit.id}>
                <button type="button" aria-current={index === search.index ? "true" : undefined}
                  onClick={() => void searchController.select(index)}
                  className={cn("block w-full truncate rounded px-2 py-1 text-left hover:bg-[var(--vy-surface-2)]", index === search.index && "text-[var(--vy-accent)]")}>
                  {new Date(hit.createdTime).toLocaleString()} · {hit.text.slice(0, 160)}
                </button>
              </li>)}
            </ol>}
          </div>
        )}
        {search.window && <div className="flex flex-wrap items-center justify-center gap-3 border-b border-[var(--vy-border)] px-3 py-2 text-xs text-[var(--vy-text-dim)]">
          <span>検索した履歴を表示中</span>
          <button type="button" disabled={search.contextLoading || !search.window.hasOlder} onClick={() => void searchController.pageContext("before")}>前を読む</button>
          <button type="button" disabled={search.contextLoading || !search.window.hasNewer} onClick={() => void searchController.pageContext("after")}>後を読む</button>
          <button type="button" onClick={() => scrollToLatest("auto")}>最新へ戻る</button>
        </div>}

        {/* pinned announcement banner */}
        {(() => {
          const list = activeChatId ? (announcements[activeChatId] ?? []) : [];
          if (!list.length) return null;
          const panelId = `vy-announcements-${encodeURIComponent(activeChatId ?? "chat")}`;
          const jumpToAnnouncement = (link: string) => {
            const messageId = announcementMessageId(link);
            if (messageId) scrollToMessage(messageId);
          };
          const removePinnedAnnouncement = (announcementSeq: string) => {
            if (activeChatId) void removeChatAnnouncement(activeChatId, announcementSeq);
          };
          const first = list[0]!;
          return (
            <div className="relative z-30 px-3 py-2">
              <div className="mx-auto w-full max-w-2xl overflow-hidden rounded-2xl border border-[var(--vy-border)] bg-[var(--vy-surface)] text-xs text-[var(--vy-text)] shadow-sm">
                <div className="flex min-h-10 items-center gap-2 px-3 py-1.5">
                  <IconPin size={14} className="shrink-0 text-[var(--vy-accent)]" />
                  <span className="font-semibold">アナウンス</span>
                  <span className="text-[var(--vy-text-dim)]">({list.length}件)</span>
                  {!announcementExpanded && (
                    <button
                      type="button"
                      onClick={() => jumpToAnnouncement(first.link)}
                      className="ml-1 min-w-0 flex-1 truncate text-left text-[var(--vy-text-dim)] transition-colors hover:text-[var(--vy-text)]"
                      title={maskPrivacyText(first.text, privacySettings)}
                    >
                      {maskPrivacyText(first.text, privacySettings)}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={toggleAnnouncementExpanded}
                    aria-expanded={announcementExpanded}
                    aria-controls={panelId}
                    aria-label={announcementExpanded ? "アナウンスをたたむ" : "アナウンスを広げる"}
                    className="vy-touch-target ml-auto flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-base font-semibold text-[var(--vy-text-dim)] transition-colors hover:bg-[var(--vy-surface-2)] hover:text-[var(--vy-text)]"
                  >
                    <span aria-hidden>{announcementExpanded ? "∧" : "∨"}</span>
                  </button>
                </div>
                {announcementExpanded && (
                  <div
                    id={panelId}
                    className="vy-scroll max-h-[min(18rem,38vh)] overflow-y-auto border-t border-[var(--vy-border)] p-1"
                  >
                    {list.map((announcement) => (
                      <div
                        key={announcement.announcementSeq}
                        className="flex items-center gap-2 rounded-xl px-2 py-2 hover:bg-[var(--vy-surface-2)]"
                      >
                        <button
                          type="button"
                          onClick={() => jumpToAnnouncement(announcement.link)}
                          className="min-w-0 flex-1 truncate text-left underline-offset-2 hover:underline"
                          title={maskPrivacyText(announcement.text, privacySettings)}
                        >
                          {maskPrivacyText(announcement.text, privacySettings)}
                        </button>
                        <button
                          type="button"
                          onClick={() => removePinnedAnnouncement(announcement.announcementSeq)}
                          className="shrink-0 rounded-lg p-1 transition-colors hover:bg-[var(--vy-bg)]"
                          aria-label={`「${maskPrivacyText(announcement.text, privacySettings)}」のアナウンスを解除`}
                        >
                          <IconClose size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          );
        })()}

        {/* messages */}
        <div className="relative min-h-0 flex-1">
          {floatingDate && (
            <div className="pointer-events-none absolute inset-x-0 top-3 z-20 flex justify-center">
              <span className="vy-fade-in rounded-full border border-[var(--vy-border)] bg-[color-mix(in_oklab,var(--vy-surface)_92%,transparent)] px-3.5 py-1 text-[0.72rem] font-medium text-[var(--vy-text)] shadow-md backdrop-blur-md">
                {floatingDate}
              </span>
            </div>
          )}
          <div
            ref={containerRef}
            style={{ overflowAnchor: "none" }}
            onScroll={handleMessageScroll}
            onWheel={() => {
              lastUserScrollIntentAtRef.current = performance.now();
            }}
            onTouchStart={() => {
              lastUserScrollIntentAtRef.current = performance.now();
            }}
            onTouchMove={() => {
              lastUserScrollIntentAtRef.current = performance.now();
            }}
            onPointerDown={() => {
              lastUserScrollIntentAtRef.current = performance.now();
            }}
            onContextMenu={(e) => {
              // Mobile long-press is reserved for message actions. Do not let the
              // generic chat menu race the message gesture/native context event.
              if (!isDesktopInteraction()) return;
              const target = e.target as HTMLElement;
              if (
                target.closest("[data-vy-message='true']") ||
                target.closest("button, input, textarea, a, [data-message-actionable='true']")
              ) {
                return;
              }
              e.preventDefault();
              setPanel({ x: e.clientX, y: e.clientY });
            }}
            className="vy-scroll vy-chat-surface vy-chat-messages h-full w-full overflow-y-auto px-3 py-4 md:px-6"
            data-pattern={theme.pattern}
            data-image={theme.chatImage ? "" : undefined}
          >
            <div ref={messageListRef} className="mx-auto flex w-full max-w-3xl flex-col">
              <div className="mb-4 flex justify-center">
                {search.window ? (
                  <button type="button" disabled={search.contextLoading || !search.window.hasOlder}
                    onClick={() => void searchController.pageContext("before")}
                    className="rounded-xl bg-[var(--vy-surface-2)] px-4 py-2 text-xs text-[var(--vy-text-dim)] disabled:opacity-50">
                    {search.contextLoading ? "過去のメッセージを読み込み中…" : search.window.hasOlder ? "↑ 保存済みの前の履歴を読む" : "▲ 保存済み履歴の先頭です"}
                  </button>
                ) : olderState.hasMore ? (
                  <button
                    type="button"
                    onClick={requestOlderMessages}
                    disabled={olderState.loading}
                    className="rounded-xl bg-[color-mix(in_oklab,var(--vy-text)_10%,transparent)] px-4 py-2 text-center text-xs leading-relaxed text-[var(--vy-text-dim)] transition-colors hover:text-[var(--vy-text)] disabled:cursor-wait disabled:opacity-70"
                  >
                    {olderState.loading
                      ? "過去のメッセージを読み込み中…"
                      : "↑ 過去のメッセージを読み込む"}
                  </button>
                ) : (
                  <span className="rounded-xl bg-[color-mix(in_oklab,var(--vy-text)_10%,transparent)] px-4 py-2 text-center text-xs leading-relaxed text-[var(--vy-text-dim)]">
                    {chat.type === "group"
                      ? "▲ ここがトークの一番上です"
                      : "▲ ここから会話が始まります"}
                  </span>
                )}
              </div>
              {topSpacer > 0 && <div style={{ height: topSpacer }} aria-hidden />}
              {visibleRows.map(({ key, item }) =>
                item.kind === "unread" ? (
                  <div key={key} ref={rowRef(key)} data-vy-unread-boundary role="separator" aria-label={item.label}
                    className="py-2">
                    <div className="flex min-h-9 items-center gap-3 rounded-full bg-[color-mix(in_oklab,var(--vy-text)_8%,var(--vy-bg))] px-3 py-2 text-xs font-medium text-[var(--vy-text)]">
                    <IconTag size={16} />
                    <span className="flex-1 text-center">{item.label}</span>
                    <span className="w-4" aria-hidden />
                    </div>
                  </div>
                ) : item.kind === "day" ? (
                  <div key={key} ref={rowRef(key)} className="my-3.5 flex justify-center">
                    <span className="rounded-full border border-[var(--vy-border)] bg-[color-mix(in_oklab,var(--vy-surface)_86%,transparent)] px-3.5 py-1 text-[0.7rem] font-medium text-[var(--vy-text)] shadow-sm backdrop-blur-md">
                      {item.label}
                    </span>
                  </div>
                ) : (
                  <div
                    key={key}
                    id={key}
                    ref={rowRef(key)}
                    className={cnRow(
                      item.searching,
                      item.isMatch,
                      item.isActive,
                      item.sameAuthorAsPrev,
                      item.flash,
                    )}
                  >
                    <MessageBubble
                      message={item.message}
                      mediaGroup={item.mediaGroup}
                      chat={chat}
                      showAvatar={!item.sameAuthorAsNext}
                      showName={!item.sameAuthorAsPrev}
                      sameAuthorAsPrev={item.sameAuthorAsPrev}
                      sameAuthorAsNext={item.sameAuthorAsNext}
                      highlight={item.searching ? (item.highlight as string) : undefined}
                      selectionMode={selectionMode}
                      selected={selectedIdSet.has(item.message.id)}
                      onToggleSelect={handleToggleSelect}
                      onStartSelect={handleStartSelect}
                      onJoinGroupCall={
                        groupCall && item.message.callMeta?.group ? joinGroupCall : undefined
                      }
                      joiningGroupCall={Boolean(callRequest)}
                    />
                  </div>
                ),
              )}
              {bottomSpacer > 0 && <div style={{ height: bottomSpacer }} aria-hidden />}
            </div>
          </div>
          <div className="pointer-events-none absolute bottom-4 right-4 z-20 flex flex-col items-end gap-2.5 md:right-5">
            {mentionMessageIds.length > 0 && (
              <button
                type="button"
                onClick={jumpToNextMention}
                aria-label={`自分宛てのメンションへ移動 (${mentionMessageIds.length}件)`}
                title={`メンションへ移動 (${mentionMessageIds.length}件)`}
                className="pointer-events-auto relative flex h-10 w-10 items-center justify-center rounded-full border border-[var(--vy-border)] bg-[var(--vy-surface)] text-[var(--vy-accent)] shadow-lg transition-[transform,background-color] hover:scale-105 hover:border-[var(--vy-accent)] active:scale-95"
              >
                <IconAtSign size={18} />
                <span className="absolute -top-1.5 right-0 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--vy-accent)] px-1 text-[0.6rem] font-bold text-[var(--vy-accent-contrast)] shadow">
                  {mentionMessageIds.length > 99 ? "99+" : mentionMessageIds.length}
                </span>
              </button>
            )}
            {showScrollToBottom && (
              <button
                type="button"
                onClick={() => scrollToLatest("smooth")}
                aria-label="トークの一番下へ移動"
                title="トークの一番下へ"
                className="pointer-events-auto relative flex h-11 w-11 items-center justify-center rounded-full border border-[var(--vy-border)] bg-[var(--vy-surface)] text-[var(--vy-text)] shadow-lg transition-[transform,opacity,background-color] hover:scale-105 hover:border-[var(--vy-accent)] hover:text-[var(--vy-accent)] active:scale-95"
              >
                <IconArrowDown size={21} />
                {chat.unread > 0 && (
                  <span className="absolute -top-2 right-0 flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--vy-accent)] px-1.5 text-[0.65rem] font-bold text-[var(--vy-accent-contrast)] shadow">
                    {chat.unread > 99 ? "99+" : chat.unread}
                  </span>
                )}
              </button>
            )}
          </div>
        </div>

        {/* input or multi-select action bar */}
        {selectionMode ? (
          <div
            role="toolbar"
            aria-label="選択中メッセージの操作"
            className="vy-fade-in flex flex-wrap items-center justify-between gap-2 border-t border-[var(--vy-border)] bg-[var(--vy-surface)] px-3 py-2.5 md:px-5"
          >
            <span className="text-sm font-semibold text-[var(--vy-text)] tabular-nums">
              {selectedIds.length}件選択中
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={copySelectedMessages}
                className="flex h-9 items-center gap-1.5 rounded-lg bg-[var(--vy-accent)] px-3.5 text-xs font-semibold text-[var(--vy-accent-contrast)] transition-opacity hover:opacity-90"
              >
                <IconCopy size={15} />
                まとめてコピー
              </button>
              {selectedMediaMessages.length > 0 && (
                <button
                  type="button"
                  onClick={downloadSelectedMedia}
                  className="flex h-9 items-center gap-1.5 rounded-lg border border-[var(--vy-border)] bg-[var(--vy-surface-2)] px-3 text-xs font-medium text-[var(--vy-text)] hover:border-[var(--vy-accent)]"
                >
                  <IconDownload size={15} />
                  メディア保存 ({selectedMediaMessages.length})
                </button>
              )}
              <button
                type="button"
                onClick={clearSelection}
                className="flex h-9 items-center gap-1 rounded-lg border border-[var(--vy-border)] px-3 text-xs text-[var(--vy-text-dim)] hover:bg-[var(--vy-surface-2)] hover:text-[var(--vy-text)]"
              >
                <IconClose size={14} />
                解除
              </button>
            </div>
          </div>
        ) : (
          <MessageInput chatId={chat.id} />
        )}

        {fileDragActive && canDropFiles && (
          <div data-vy-file-drop-overlay="true" className="vy-fade-in pointer-events-none absolute inset-0 z-40 flex flex-col gap-3 bg-[color-mix(in_oklab,var(--vy-bg)_72%,transparent)] p-4 backdrop-blur-sm md:p-6">
            {dragHasVisualMedia && (
              <div
                className={cn(
                  "flex flex-[1.2] flex-col items-center justify-center gap-2 rounded-3xl border-2 border-dashed p-6 text-center transition-all",
                  dropZone === "media"
                    ? "border-[var(--vy-accent)] bg-[color-mix(in_oklab,var(--vy-accent)_16%,var(--vy-surface))] shadow-xl"
                    : "border-[var(--vy-border)] bg-[color-mix(in_oklab,var(--vy-surface)_78%,transparent)] opacity-75",
                )}
              >
                <span
                  className={cn(
                    "flex h-14 w-14 items-center justify-center rounded-2xl",
                    dropZone === "media"
                      ? "bg-[var(--vy-accent)] text-[var(--vy-accent-contrast)]"
                      : "bg-[var(--vy-surface-2)] text-[var(--vy-text-dim)]",
                  )}
                >
                  <IconPhoto size={28} />
                </span>
                <p className="text-base font-semibold text-[var(--vy-text)]">
                  写真・動画として送信
                </p>
                <p className="text-xs text-[var(--vy-text-dim)]">
                  ここにドロップするとプレビューと圧縮設定を確認して送信できます
                </p>
              </div>
            )}
            <div
              className={cn(
                "flex flex-1 flex-col items-center justify-center gap-2 rounded-3xl border-2 border-dashed p-6 text-center transition-all",
                !dragHasVisualMedia || dropZone === "file"
                  ? "border-[var(--vy-accent)] bg-[color-mix(in_oklab,var(--vy-accent)_16%,var(--vy-surface))] shadow-xl"
                  : "border-[var(--vy-border)] bg-[color-mix(in_oklab,var(--vy-surface)_78%,transparent)] opacity-75",
              )}
            >
              <span
                className={cn(
                  "flex h-14 w-14 items-center justify-center rounded-2xl",
                  !dragHasVisualMedia || dropZone === "file"
                    ? "bg-[var(--vy-accent)] text-[var(--vy-accent-contrast)]"
                    : "bg-[var(--vy-surface-2)] text-[var(--vy-text-dim)]",
                )}
              >
                <IconPaperclip size={28} />
              </span>
              <p className="text-base font-semibold text-[var(--vy-text)]">
                ファイルとして送信
              </p>
              <p className="text-xs text-[var(--vy-text-dim)]">
                圧縮せず元の形式・ファイル名のまま送信します
              </p>
            </div>
          </div>
        )}
      </div>

      {profileOpen && !isComposeMode(mode) && <ProfileDrawer chat={chat} />}
      {isFocusedPane &&
        memberProfile &&
        memberProfile.chatId === chat.id &&
        !isComposeMode(mode) && <MemberProfilePopover chat={chat} />}
      {panel && (
        <MessageContextMenu
          x={panel.x}
          y={panel.y}
          items={panelItems}
          onClose={() => setPanel(null)}
        />
      )}
      {agentPrompt && (
        <AgentIActionDialog
          title="今日の会話の要約"
          prompt={agentPrompt}
          onClose={() => setAgentPrompt(null)}
        />
      )}
    </div>
  );
}

export const ChatArea = memo(ChatAreaBase);

function cnRow(
  searching: boolean,
  isMatch: boolean,
  isActive: boolean,
  sameAuthorAsPrev: boolean,
  flashHighlight: boolean,
) {
  const base = sameAuthorAsPrev ? "mt-0.5 vy-msg-stack-gap-tight" : "mt-3 vy-msg-stack-gap";
  if (flashHighlight) {
    return `${base} rounded-xl ring-2 ring-[var(--vy-accent)] vy-fade-in transition-all`;
  }
  if (!searching) return base;
  if (isActive) return `${base} rounded-xl ring-2 ring-[var(--vy-accent)] transition-all`;
  if (isMatch) return base;
  return `${base} opacity-40 transition-opacity`;
}

function HeaderButton({
  children,
  label,
  onClick,
  active,
  disabled,
  busy,
  className,
}: {
  children: React.ReactNode;
  label: string;
  onClick?: (event: React.MouseEvent<HTMLButtonElement>) => void;
  active?: boolean;
  disabled?: boolean;
  busy?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      disabled={disabled}
      aria-busy={busy}
      aria-pressed={active}
      className={cn(
        "vy-touch-target flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors focus-visible:ring-2 focus-visible:ring-[var(--vy-accent)] focus-visible:outline-none disabled:opacity-50",
        active
          ? "bg-[color-mix(in_oklab,var(--vy-accent)_18%,transparent)] text-[var(--vy-accent)]"
          : "text-[var(--vy-text-dim)] hover:bg-[var(--vy-surface-2)] hover:text-[var(--vy-text)]",
        className,
      )}
    >
      {children}
    </button>
  );
}
