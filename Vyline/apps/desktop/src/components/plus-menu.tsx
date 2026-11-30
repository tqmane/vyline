import { AlbumModal } from "./album-modal";
import { GroupInviteReject } from "./group-invite-reject";
import { requestControllerConfirm } from "@/ui/controller-dialog";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "@/api/client";
import { useStore } from "@/lib/store";
import { mapMember } from "@/lib/mappers";
import type { Member } from "@/lib/store";
import { cn } from "@/lib/utils";
import { ActionDialog as Modal } from "@/components/action-dialog";
import { PlusIcon } from "@/ui/plus-icon";
import { assertNoteResponse, noteView, type NoteView } from "@/lib/notePresentation";
import { segmentTextWithSticon } from "@/utils/lineSticon";
import { lineStickerUrl, hideBrokenMedia } from "@/utils/lineMedia";
import { captureAccountContext } from "@/lib/accountContext";
import { MediaLightbox } from "./media-lightbox";

const withTimeout = <T,>(promise: Promise<T>, ms: number): Promise<T | "timeout"> => {
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve("timeout" as const), ms);
    promise.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      () => {
        clearTimeout(t);
        resolve("timeout" as const);
      },
    );
  });
};

const PLUS_KEYFRAMES = `
@keyframes vy-pop { from { opacity: 0; transform: translateY(6px) scale(0.96); } to { opacity: 1; transform: translateY(0) scale(1); } }
@keyframes vy-bounce-in { 0% { transform: rotate(0) scale(1); } 40% { transform: rotate(180deg) scale(1.25); } 100% { transform: rotate(225deg) scale(1); } }
`;

/** LINE の日時入力 → エポック ms（candidate 用） */
function toEpochMs(isoLocal: string): number {
  if (!isoLocal) return 0;
  const d = new Date(isoLocal);
  return Number.isNaN(d.getTime()) ? 0 : d.getTime();
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="mb-3 block">
      <span className="mb-1 block text-xs text-[var(--vy-text-dim)]">{label}</span>
      {children}
    </label>
  );
}

const inputCls =
  "w-full rounded-lg border border-[var(--vy-border)] bg-[var(--vy-surface-2)] px-3 py-1.5 text-sm text-[var(--vy-text)] outline-none focus:border-[var(--vy-accent)]";

function ErrorText({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <p
      role="alert"
      className="mb-3 break-words rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-400 [overflow-wrap:anywhere]"
    >
      {error}
    </p>
  );
}


function collectPosts(value: unknown): Array<Record<string, unknown>> {
  assertNoteResponse(value);
  if (!value || typeof value !== "object") return [];
  const root = value as Record<string, unknown>;
  const result =
    root.result && typeof root.result === "object"
      ? (root.result as Record<string, unknown>)
      : root;
  for (const key of ["posts", "items", "postList", "feeds"]) {
    const list = result[key];
    if (Array.isArray(list))
      return list.filter((x): x is Record<string, unknown> => !!x && typeof x === "object");
  }
  return [];
}

function noteSummary(post: Record<string, unknown>): { id: string; text: string } {
  return noteView(post);
}

function NoteBody({ item }: { item: NoteView }) {
  const [zoom, setZoom] = useState<{ url: string; kind: "image" | "video" } | null>(null);
  return <div className="space-y-3">
    <p className="whitespace-pre-wrap break-words">{segmentTextWithSticon(item.text, item.sticons).map((segment, index) => segment.type === "text" ? <span key={index}>{segment.value}</span> : <img key={index} src={segment.url} alt={segment.alt} className="inline-block h-6 w-6 align-text-bottom" />)}</p>
    <div className="flex flex-wrap gap-2">{item.stickers.map((sticker, index) => <span key={`${sticker.id}-${index}`}><img src={lineStickerUrl(sticker.id)} alt="ノートのスタンプ" onError={hideBrokenMedia} className="h-24 w-24 object-contain" /><span className="hidden text-xs">スタンプを読み込めません</span></span>)}</div>
    <div className="grid grid-cols-2 gap-2">{item.media.map((media, index) => <div key={`${media.id}-${index}`}>
      {media.type === "VIDEO" ? <video src={media.url} controls preload="none" playsInline className="max-h-48 w-full" /> : <><button type="button" aria-label={`ノート画像${index + 1}を拡大`} onClick={() => setZoom({ url: media.url, kind: "image" })}><img src={media.url} alt={`ノート画像${index + 1}`} onError={hideBrokenMedia} className="max-h-48 w-full object-contain" /><span className="hidden text-xs">画像を読み込めません</span></button></>}
    </div>)}</div>
    <p className="text-xs text-[var(--vy-text-dim)]">リアクション {item.reactionCount}件・コメント {item.commentCount}件</p>
    {item.comments.length ? <ul className="space-y-2">{item.comments.map((comment, index) => <li key={comment.id || index} className="rounded-lg bg-[var(--vy-surface-2)] p-2"><p className="text-xs font-semibold">{comment.author}</p><p className="whitespace-pre-wrap break-words text-sm">{comment.text}</p></li>)}</ul> : <p className="text-xs">{item.commentCount ? "この応答にはコメント本文が含まれていません。" : "コメントはありません。"}</p>}
    {zoom && <MediaLightbox src={zoom.url} kind={zoom.kind} onClose={() => setZoom(null)} />}
  </div>;
}

function NoteModal({
  accountId,
  chatId,
  onClose,
}: { accountId: string; chatId: string; onClose: () => void }) {
  const [posts, setPosts] = useState<Array<Record<string, unknown>>>([]);
  const [selectedId, setSelectedId] = useState("");
  const [text, setText] = useState("");
  const [stickerId, setStickerId] = useState("");
  const [stickerPackageId, setStickerPackageId] = useState("");
  const [sharedPostId, setSharedPostId] = useState("");
  const [comment, setComment] = useState("");
  const [media, setMedia] = useState<Array<{ id: string; type: "PHOTO" | "VIDEO" }>>([]);
  const [likeType, setLikeType] = useState("1001");
  const [likeInfo, setLikeInfo] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selfMid = useStore(s => s.self.mid);
  const [detail, setDetail] = useState<NoteView | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const detailRequest = useRef(0);

  const openNote = async (id: string) => {
    const sequence = ++detailRequest.current;
    const context = captureAccountContext(useStore);
    setSelectedId(id); setDetail(null); setDetailLoading(true); setError(null);
    setText(""); setStickerId(""); setStickerPackageId(""); setMedia([]); setSharedPostId("");
    if (id !== selectedId) setLikeInfo("");
    try {
      const value = await api.line.notes.get(accountId, chatId, id);
      if (!context.isCurrent() || sequence !== detailRequest.current) return;
      const next = noteView(value, selfMid);
      setDetail(next); setText(next.text); setMedia(next.media.map(item => ({ id: item.id, type: item.type })));
      setStickerId(next.stickers[0]?.id ?? ""); setStickerPackageId(next.stickers[0]?.packageId ?? ""); setSharedPostId(next.sharedPostId);
    } catch (error) {
      if (context.isCurrent() && sequence === detailRequest.current) setError(error instanceof Error ? error.message : String(error));
    } finally {
      if (context.isCurrent() && sequence === detailRequest.current) setDetailLoading(false);
      context.dispose();
    }
  };

  const refresh = async () => {
    setError(null);
    try {
      setPosts(collectPosts(await api.line.notes.list(accountId, chatId)));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  useEffect(() => {
    void refresh();
    return () => { detailRequest.current++; };
  }, [accountId, chatId]);

  const noteInput = () => ({
    homeId: chatId,
    ...(text.trim() ? { text: text.trim() } : {}),
    ...(sharedPostId.trim() ? { sharedPostId: sharedPostId.trim() } : {}),
    ...(stickerId.trim()
      ? { stickerIds: [stickerId.trim(), ...(detail?.stickers.slice(1).map(item => item.id) ?? [])], stickerPackageIds: [stickerPackageId.trim() || "1", ...(detail?.stickers.slice(1).map(item => item.packageId || "1") ?? [])] }
      : {}),
    ...(media.length
      ? { mediaObjectIds: media.map((m) => m.id), mediaObjectTypes: media.map((m) => m.type) }
      : {}),
  });

  const run = async (task: () => Promise<unknown>, after = true, reloadDetail = true) => {
    if (busy) return;
    const context = captureAccountContext(useStore);
    setBusy(true);
    setError(null);
    try {
      assertNoteResponse(await task());
      if (!context.isCurrent()) return;
      if (after) await refresh();
      if (context.isCurrent() && selectedId && reloadDetail) await openNote(selectedId);
    } catch (e) {
      if (context.isCurrent()) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (context.isCurrent()) setBusy(false);
      context.dispose();
    }
  };

  const upload = async (file: File) => {
    const type = file.type.startsWith("video/") ? "video" : "image";
    setBusy(true);
    try {
      const result = await api.line.notes.uploadMedia(accountId, type, file);
      if (!result.objId) throw new Error("メディアIDを取得できませんでした");
      setMedia((prev) => [
        ...prev,
        { id: result.objId, type: type === "video" ? "VIDEO" : "PHOTO" },
      ]);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="ノート" onClose={onClose}>
      <ErrorText error={error} />
      <Field label="本文">
        <textarea
          className={cn(inputCls, "min-h-24 resize-y")}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="ノート本文"
        />
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label="スタンプID（任意）">
          <input
            className={inputCls}
            value={stickerId}
            onChange={(e) => setStickerId(e.target.value)}
          />
        </Field>
        <Field label="パッケージID">
          <input
            className={inputCls}
            value={stickerPackageId}
            onChange={(e) => setStickerPackageId(e.target.value)}
          />
        </Field>
      </div>
      <Field label="共有元 postId（任意）">
        <input
          className={inputCls}
          value={sharedPostId}
          onChange={(e) => setSharedPostId(e.target.value)}
        />
      </Field>
      <Field label="画像・動画">
        <input
          type="file"
          className="w-full min-w-0 max-w-full"
          accept="image/*,video/*"
          multiple
          onChange={(e) => {
            for (const file of Array.from(e.target.files ?? [])) void upload(file);
            e.currentTarget.value = "";
          }}
        />
        {media.length > 0 && (
          <p className="mt-1 text-xs text-[var(--vy-text-dim)]">
            アップロード済み {media.length}件
          </p>
        )}
      </Field>
      <div className="mb-4 grid grid-cols-2 gap-2">
        <button
          type="button"
          disabled={busy}
          className="rounded-lg bg-[var(--vy-accent)] py-2 font-semibold text-[var(--vy-accent-contrast)] disabled:opacity-50"
          onClick={() => void run(() => api.line.notes.create(accountId, noteInput()))}
        >
          新規作成
        </button>
        <button
          type="button"
          disabled={busy || detailLoading || !selectedId || !detail?.canEdit}
          className="rounded-lg border border-[var(--vy-border)] py-2 disabled:opacity-50"
          onClick={() => void run(() => api.line.notes.update(accountId, selectedId, noteInput()))}
        >
          選択ノートを更新
        </button>
      </div>
      <div className="mb-3 flex items-center justify-between">
        <span className="text-xs text-[var(--vy-text-dim)]">ノート一覧</span>
        <button
          type="button"
          className="text-xs text-[var(--vy-accent)]"
          onClick={() => void refresh()}
        >
          再読み込み
        </button>
      </div>
      <div className="mb-4 max-h-48 space-y-1 overflow-y-auto">
        {posts.length === 0 ? (
          <p className="py-4 text-center text-xs text-[var(--vy-text-dim)]">ノートがありません</p>
        ) : (
          posts.map((post, index) => {
            const item = noteSummary(post);
            return (
              <button
                type="button"
                key={item.id || index}
                className={cn(
                  "w-full rounded-lg border px-3 py-2 text-left",
                  selectedId === item.id
                    ? "border-[var(--vy-accent)]"
                    : "border-[var(--vy-border)]",
                )}
                disabled={!item.id || busy}
                onClick={() => void openNote(item.id)}
              >
                <span className="block truncate text-sm">
                  {item.text || "（メディア/スタンプノート）"}
                </span>
                <span className="block truncate text-[10px] text-[var(--vy-text-dim)]">
                  {item.id}
                </span>
              </button>
            );
          })
        )}
      </div>
      {detailLoading && <p role="status" className="mb-3 text-sm">ノートを読み込み中…</p>}
      {selectedId && !detailLoading && !detail && <button type="button" onClick={() => void openNote(selectedId)} className="mb-3 underline">ノート詳細を再取得</button>}
      {detail && <section aria-label="ノートの詳細" className="mb-4 rounded-xl border border-[var(--vy-border)] p-3"><NoteBody key={selectedId} item={detail} />{!detail.canEdit && <p className="mt-2 text-xs text-[var(--vy-text-dim)]">編集権限が確認できないため、本文の更新は利用できません。</p>}</section>}
      <Field label="コメント">
        <div className="flex gap-2">
          <input
            className={cn(inputCls, "flex-1")}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
          />
          <button
            type="button"
            disabled={busy || !selectedId || !comment.trim()}
            className="rounded-lg border border-[var(--vy-border)] px-3 disabled:opacity-50"
            onClick={() =>
              void run(
                () => api.line.notes.comment(accountId, selectedId, chatId, comment.trim()),
                false,
              )
            }
          >
            送信
          </button>
        </div>
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <select
          aria-label="リアクションの種類"
          className={inputCls}
          value={likeType}
          onChange={(e) => setLikeType(e.target.value)}
        >
          {["1001", "1002", "1003", "1004", "1005", "1006"].map((v) => (
            <option key={v} value={v}>
              リアクション {v}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={busy || !selectedId}
          className="rounded-lg border border-[var(--vy-border)] py-2 disabled:opacity-50"
          onClick={() =>
            void run(() => api.line.notes.like(accountId, selectedId, chatId, likeType), false)
          }
        >
          リアクション
        </button>
        <button
          type="button"
          disabled={busy || !selectedId}
          className="rounded-lg border border-[var(--vy-border)] py-2 disabled:opacity-50"
          onClick={() =>
            void run(() => api.line.notes.unlike(accountId, selectedId, chatId), false)
          }
        >
          リアクション解除
        </button>
        <button
          type="button"
          disabled={busy || !selectedId}
          className="rounded-lg border border-[var(--vy-border)] py-2 disabled:opacity-50"
          onClick={() =>
            void run(async () => {
              const [mine, list] = await Promise.all([
                api.line.notes.getLike(accountId, selectedId, chatId),
                api.line.notes.listLikes(accountId, selectedId, chatId),
              ]);
              setLikeInfo(JSON.stringify({ mine, list }));
            }, false)
          }
        >
          リアクション確認
        </button>
        <button
          type="button"
          disabled={busy || !selectedId}
          className="rounded-lg border border-[var(--vy-border)] py-2 disabled:opacity-50"
          onClick={() => void run(() => api.line.notes.share(accountId, selectedId, chatId), false)}
        >
          このチャットへ共有
        </button>
        <label className="relative cursor-pointer rounded-lg border border-[var(--vy-border)] py-2 text-center focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[var(--vy-accent)] has-[:disabled]:opacity-50">
          コメント画像
          <input
            type="file"
            accept="image/*"
            className="sr-only"
            disabled={busy || !selectedId}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (!file || !selectedId) return;
              void run(async () => {
                const uploaded = await api.line.notes.uploadCommentImage(accountId, file);
                await api.line.notes.comment(
                  accountId,
                  selectedId,
                  chatId,
                  comment.trim(),
                  uploaded.objId,
                );
              }, false);
              e.currentTarget.value = "";
            }}
          />
        </label>
        <button
          type="button"
          disabled={busy || detailLoading || !selectedId || !detail?.canDelete}
          className="rounded-lg border border-red-500/40 py-2 text-red-400 disabled:opacity-50"
          onClick={() =>
            void run(async () => {
              if (!await requestControllerConfirm("このノートを削除しますか？", { cancelFirst: true })) return;
              await api.line.notes.remove(accountId, chatId, selectedId);
              setSelectedId("");
              setDetail(null);
              setText("");
            }, true, false)
          }
        >
          削除
        </button>
      </div>
      {likeInfo && (
        <p className="mt-2 break-all text-[10px] text-[var(--vy-text-dim)]">{likeInfo}</p>
      )}
    </Modal>
  );
}

// ── あみだくじ ──────────────────────────────────────────────

function LadderModal({
  accountId,
  chatId,
  onClose,
}: {
  accountId: string;
  chatId: string;
  onClose: () => void;
}) {
  const chat = useStore((s) => s.chats.find((c) => c.id === chatId));
  const storeMembers = chat?.members ?? [];
  // 参加者一覧はグループと同じ処理（VylineCache + バッチプロフィール）で取得する。
  // ストアの members が空/未解決の場合は専用 API で取得して安定化する。
  const [members, setMembers] = useState<Member[]>(storeMembers);
  const [membersLoading, setMembersLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const needFetch =
      storeMembers.length === 0 || storeMembers.some((m) => /^u[0-9a-f]{32}$/i.test(m.name));
    if (!needFetch) {
      setMembers(storeMembers);
      return;
    }
    (async () => {
      setMembersLoading(true);
      try {
        const res = await withTimeout(api.line.chatMembers(accountId, chatId), 10_000);
        if (cancelled || res === "timeout" || !res.ok || !res.members?.length) return;
        const fetched = res.members.map((m) => mapMember(m.mid, m.displayName, m.thumbnailUrl));
        setMembers(fetched);
      } catch {
        /* 取得失敗はストアの members をそのまま使う */
      } finally {
        if (!cancelled) setMembersLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [accountId, chatId, storeMembers]);

  // 作成/共有時に issueLiffView が遅いため、モーダル展開時に先読みする
  useEffect(() => {
    void api.line.liff.warm(accountId, "ladder", chatId);
  }, [accountId, chatId]);

  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [options, setOptions] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  const memberIds = members.map((m) => m.id);
  const selectedIds = memberIds.filter((id) => selected[id]);

  const allSelected = () => {
    const o: Record<string, boolean> = {};
    for (const m of members) o[m.id] = true;
    setSelected(o);
  };

  useEffect(() => {
    setOptions((prev) => {
      const next = [...prev];
      while (next.length > selectedIds.length) next.pop();
      while (next.length < selectedIds.length) next.push("");
      return next;
    });
  }, [selectedIds.length]);

  const generate = async () => {
    if (selectedIds.length < 2) {
      setError("参加者を 2 人以上選択してください");
      return;
    }
    const filled = selectedIds.length;
    if (options.filter((o) => o.trim()).length < filled) {
      setError(`結果を${filled}個入力してください`);
      return;
    }
    onClose();
    // 生成はバックグラウンドで実行（モーダルをブロックしない）
    void (async () => {
      try {
        const res = await api.line.ladder.generate(
          accountId,
          chatId,
          selectedIds,
          options.slice(0, selectedIds.length),
        );
        if (!res.ok) throw new Error("生成に失敗しました");
        const r = res.data as { ladderHash?: string };
        // 生成後は自動で flex を送信
        if (r?.ladderHash) {
          await api.line.ladder.message(accountId, chatId, r.ladderHash);
        }
      } catch (e) {
        window.alert(e instanceof Error ? e.message : "あみだくじの作成に失敗しました");
      }
    })();
  };

  return (
    <Modal title="あみだくじ" onClose={onClose}>
      <ErrorText error={error} />
      <div className="mb-3 flex items-center justify-between">
        <span className="text-xs text-[var(--vy-text-dim)]">参加者（{selectedIds.length}人）</span>
        <button
          type="button"
          className="text-xs text-[var(--vy-accent)] disabled:opacity-40"
          onClick={allSelected}
          disabled={membersLoading}
        >
          全員選択
        </button>
      </div>
      {membersLoading ? (
        <p className="mb-3 py-6 text-center text-xs text-[var(--vy-text-dim)]">
          参加者を読み込み中…
        </p>
      ) : (
        <div className="mb-3 max-h-56 space-y-1 overflow-y-auto">
          {members.map((m) => (
            <label
              key={m.id}
              className="flex items-center gap-2 rounded-lg px-2 py-1 hover:bg-[var(--vy-surface-2)]"
            >
              <input
                type="checkbox"
                checked={!!selected[m.id]}
                onChange={(e) => setSelected((p) => ({ ...p, [m.id]: e.target.checked }))}
              />
              <span className="flex-1 truncate">{m.name}</span>
            </label>
          ))}
        </div>
      )}
      {selectedIds.length > 0 && (
        <div className="mb-3">
          <p className="block text-xs text-[var(--vy-text-dim)] mb-1">
            結果 ({selectedIds.length}個を入力)
          </p>
          <div className="space-y-1">
            {selectedIds.map((_, i) => (
              <input
                key={i}
                aria-label={`結果 ${i + 1}`}
                className={cn(inputCls, "text-xs")}
                placeholder={`結果${i + 1}を入力（例: お皿洗い）`}
                value={options[i] ?? ""}
                onChange={(e) =>
                  setOptions((prev) => {
                    const next = [...prev];
                    next[i] = e.target.value;
                    return next;
                  })
                }
              />
            ))}
          </div>
        </div>
      )}
      <button
        type="button"
        onClick={generate}
        className="w-full rounded-lg bg-[var(--vy-accent)] py-2 font-semibold text-[var(--vy-accent-contrast)]"
      >
        作成して送信
      </button>
    </Modal>
  );
}

// ── イベント作成（スケジュール） ─────────────────────────────

function ScheduleModal({
  accountId,
  chatId,
  onClose,
}: {
  accountId: string;
  chatId: string;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  const [candidates, setCandidates] = useState<string[]>([""]);
  const [error, setError] = useState<string | null>(null);

  // 共有時に issueLiffView が遅いため、モーダル展開時に先読みする
  useEffect(() => {
    void api.line.liff.warm(accountId, "schedule", chatId);
  }, [accountId, chatId]);

  const create = async () => {
    const times = candidates.map(toEpochMs).filter(Boolean);
    if (!name.trim() || times.length === 0) {
      setError("タイトルと日時を 1 つ以上入力してください");
      return;
    }
    onClose();
    // 作成〜共有はバックグラウンドで実行（モーダルをブロックしない）
    void (async () => {
      try {
        const res = await api.line.schedule.create(accountId, chatId, {
          name: name.trim(),
          description: desc.trim(),
          candidates: times,
        });
        if (!res.ok) throw new Error("作成に失敗しました");
        // 現在のチャットに共有（best effort）: encId を直接取得（名前マッチング不要）
        const group = (await api.line.schedule.group(accountId, chatId)) as {
          ok: boolean;
          data?: { encId?: string; groupName?: string };
        };
        const encId = group?.data?.encId;
        if (!encId) throw new Error("共有先グループが見つかりませんでした");
        const data = res.data as { urlKey?: string };
        const eventKey = data?.urlKey ?? null;
        if (!eventKey) throw new Error("イベントの共有用 URL を取得できませんでした");
        await api.line.schedule.share(
          accountId,
          chatId,
          eventKey,
          [encId],
          "イベントを作成しました。日程を回答してください。",
        );
      } catch (e) {
        window.alert(e instanceof Error ? e.message : "イベントの作成に失敗しました");
      }
    })();
  };

  return (
    <Modal title="イベントを作成" onClose={onClose}>
      <ErrorText error={error} />
      <Field label="タイトル">
        <input
          className={inputCls}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="例: 忘年会"
        />
      </Field>
      <Field label="詳細（任意）">
        <textarea
          className={cn(inputCls, "min-h-16")}
          value={desc}
          onChange={(e) => setDesc(e.target.value)}
        />
      </Field>
      <fieldset className="mb-3 min-w-0">
        <legend className="mb-1 text-xs text-[var(--vy-text-dim)]">候補日時</legend>
        <div className="space-y-1">
          {candidates.map((c, i) => (
            <div key={i} className="flex items-center gap-1">
              <input
                type="datetime-local"
                aria-label={`候補日時 ${i + 1}`}
                className={cn(inputCls, "min-w-0 flex-1")}
                value={c}
                onChange={(e) =>
                  setCandidates((p) => p.map((x, j) => (j === i ? e.target.value : x)))
                }
              />
              <button
                type="button"
                aria-label={`候補日時 ${i + 1} を削除`}
                className="rounded px-1 text-[var(--vy-text-dim)] hover:text-red-400"
                onClick={() => setCandidates((p) => p.filter((_, j) => j !== i))}
              >
                ×
              </button>
            </div>
          ))}
        </div>
        <button
          type="button"
          className="mt-1 text-xs text-[var(--vy-accent)]"
          onClick={() => setCandidates((p) => [...p, ""])}
        >
          + 日時を追加
        </button>
      </fieldset>
      <button
        type="button"
        onClick={create}
        className="mt-2 w-full rounded-lg bg-[var(--vy-accent)] py-2 font-semibold text-[var(--vy-accent-contrast)]"
      >
        作成して共有
      </button>
    </Modal>
  );
}

// ── アンケート作成 ─────────────────────────────────────────

function PollModal({
  accountId,
  chatId,
  onClose,
}: {
  accountId: string;
  chatId: string;
  onClose: () => void;
}) {
  const [title, setTitle] = useState("");
  const [choices, setChoices] = useState<string[]>(["", ""]);
  const [multiple, setMultiple] = useState(true);

  // 共有時に issueLiffView が遅いため、モーダル展開時に先読みする
  useEffect(() => {
    void api.line.liff.warm(accountId, "poll", chatId);
  }, [accountId, chatId]);
  const [anonymous, setAnonymous] = useState(false);
  const [closeDate, setCloseDate] = useState("");
  const [error, setError] = useState<string | null>(null);

  const create = async () => {
    const choiceList = choices
      .map((c) => c.trim())
      .filter(Boolean)
      .map((text) => ({ text }));
    if (!title.trim() || choiceList.length < 2) {
      setError("タイトルと選択肢を 2 つ以上入力してください");
      return;
    }
    onClose();
    // 作成〜共有はバックグラウンドで実行（モーダルをブロックしない）
    void (async () => {
      try {
        const res = await api.line.poll.create(accountId, chatId, {
          title: title.trim(),
          multiple,
          anonymous,
          closeDate: toEpochMs(closeDate),
          choiceList,
        });
        if (!res.ok) throw new Error((res as { error?: string }).error || "作成に失敗しました");
        const data = (res.data ?? {}) as Record<string, unknown>;
        const questionId =
          String(
            data.result ??
              data.questionId ??
              (data.question as Record<string, unknown> | undefined)?.questionId ??
              "",
          ) || "";
        if (!questionId)
          throw new Error("アンケートを作成しましたが、共有用 ID を取得できませんでした");
        const a = await api.line.poll.announce(accountId, chatId, questionId);
        if (!a.ok) {
          window.alert("アンケートを作成しましたが、共有に失敗しました（再度共有してください）");
        }
      } catch (e) {
        window.alert(e instanceof Error ? e.message : "アンケートの作成に失敗しました");
      }
    })();
  };

  return (
    <Modal title="アンケートを作成" onClose={onClose}>
      <ErrorText error={error} />
      <Field label="質問">
        <input
          className={inputCls}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="例: どこで飲む？"
        />
      </Field>
      <fieldset className="mb-3 min-w-0">
        <legend className="mb-1 text-xs text-[var(--vy-text-dim)]">選択肢（2 つ以上）</legend>
        <div className="space-y-1">
          {choices.map((c, i) => (
            <div key={i} className="flex items-center gap-1">
              <input
                aria-label={`選択肢 ${i + 1}`}
                className={cn(inputCls, "min-w-0 flex-1")}
                value={c}
                onChange={(e) => setChoices((p) => p.map((x, j) => (j === i ? e.target.value : x)))}
              />
              <button
                type="button"
                aria-label={`選択肢 ${i + 1} を削除`}
                disabled={choices.length <= 2}
                className="rounded px-1 text-[var(--vy-text-dim)] hover:text-red-400 disabled:opacity-40"
                onClick={() => setChoices((p) => (p.length > 2 ? p.filter((_, j) => j !== i) : p))}
              >
                ×
              </button>
            </div>
          ))}
        </div>
        <button
          type="button"
          className="mt-1 text-xs text-[var(--vy-accent)]"
          onClick={() => setChoices((p) => [...p, ""])}
        >
          + 選択肢を追加
        </button>
      </fieldset>
      <div className="mb-3 flex gap-4">
        <label className="flex items-center gap-1.5">
          <input
            type="checkbox"
            checked={multiple}
            onChange={(e) => setMultiple(e.target.checked)}
          />{" "}
          複数回答可
        </label>
        <label className="flex items-center gap-1.5">
          <input
            type="checkbox"
            checked={anonymous}
            onChange={(e) => setAnonymous(e.target.checked)}
          />{" "}
          匿名
        </label>
      </div>
      <Field label="締切（任意）">
        <input
          type="datetime-local"
          className={inputCls}
          value={closeDate}
          onChange={(e) => setCloseDate(e.target.value)}
        />
      </Field>
      <button
        type="button"
        onClick={create}
        className="mt-2 w-full rounded-lg bg-[var(--vy-accent)] py-2 font-semibold text-[var(--vy-accent-contrast)]"
      >
        作成
      </button>
    </Modal>
  );
}

// ── メイン: 「+」ボタンとメニュー ───────────────────────────

type ComposerAccessoryItem = {
  key: string;
  label: string;
  icon: React.ReactNode;
  onClick: () => void;
  active?: boolean;
};

export function PlusMenu({
  chatId,
  embedded = false,
  accessoryItems = [],
}: {
  chatId: string;
  embedded?: boolean;
  accessoryItems?: ComposerAccessoryItem[];
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [menuPosition, setMenuPosition] = useState<{
    left: number;
    bottom: number;
    maxHeight: number;
  } | null>(null);

  const updateMenuPosition = useCallback(() => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const width = 208;
    setMenuPosition({
      left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)),
      bottom: Math.max(8, window.innerHeight - rect.top + 8),
      maxHeight: Math.max(120, Math.min(window.innerHeight * 0.7, rect.top - 16)),
    });
  }, []);
  const accountId = useStore((s) => s.accountId);
  const chat = useStore((s) => s.chats.find((c) => c.id === chatId));
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"schedule" | "ladder" | "poll" | "note" | "album" | "reject" | null>(null);

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!wrapRef.current?.contains(target) && !menuRef.current?.contains(target)) setOpen(false);
    };
    const closeWithEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeWithEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeWithEscape);
    };
  }, [open]);

  useEffect(() => {
    if (!open || embedded) return;
    updateMenuPosition();
    const frame = requestAnimationFrame(() => {
      menuRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
    });
    window.addEventListener("resize", updateMenuPosition);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", updateMenuPosition);
    };
  }, [embedded, open, updateMenuPosition]);

  const items: {
    key: "schedule" | "ladder" | "poll" | "note" | "album" | "reject";
    label: string;
    disabled?: boolean;
  }[] = [
    { key: "schedule", label: "イベントを作成" },
    { key: "ladder", label: "あみだくじ", disabled: chat?.type !== "group" },
    { key: "poll", label: "アンケート" },
    { key: "note", label: "ノート", disabled: chat?.type !== "group" },
    { key: "album", label: "アルバム", disabled: chat?.type !== "group" },
    { key: "reject", label: "招待拒否", disabled: chat?.type !== "group" },
  ];

  return (
    <>
      <style>{PLUS_KEYFRAMES}</style>
      <div ref={wrapRef} className="relative">
        {!embedded && (
          <button
            ref={triggerRef}
            type="button"
            className={cn(
              "flex h-8 w-8 items-center justify-center rounded-full text-lg text-[var(--vy-text-dim)] transition-transform duration-200 hover:bg-[var(--vy-surface-2)] hover:text-[var(--vy-text)]",
              open && "rotate-45 text-[var(--vy-accent)]",
            )}
            onClick={() => {
              if (!open) updateMenuPosition();
              setOpen((p) => !p);
            }}
            aria-label="メニューを開く"
            aria-expanded={open}
          >
            ＋
          </button>
        )}
        {(() => {
          const menu = (open || embedded) ? (
            <div
              ref={menuRef}
              className={cn(
                "vy-plus-menu max-h-[70dvh] overflow-x-hidden overflow-y-auto rounded-xl border border-[var(--vy-border)] bg-[var(--vy-surface)]",
                embedded
                  ? "relative w-full"
                  : "fixed z-[70] w-52 shadow-xl",
              )}
              role="group"
              aria-label="作成メニュー"
              data-native-tools="true"
              style={embedded
                ? { animation: "vy-pop 0.16s ease-out" }
                : {
                    animation: "vy-pop 0.16s ease-out",
                    left: menuPosition?.left ?? 8,
                    bottom: menuPosition?.bottom ?? 8,
                    maxHeight: menuPosition?.maxHeight ?? "70dvh",
                  }}
            >
            {accessoryItems.length > 0 && (
              <>
                {accessoryItems.map((item) => (
                  <button
                    key={item.key}
                    data-native-symbol={item.key}
                    type="button"
                    className="flex min-h-11 w-full items-center gap-2 px-3 py-2.5 text-left text-sm text-[var(--vy-text)] hover:bg-[var(--vy-surface-2)]"
                    onClick={() => {
                      triggerRef.current?.focus();
                      setOpen(false);
                      item.onClick();
                    }}
                  >
                    <span className={cn("flex h-5 w-5 items-center justify-center", item.active && "text-[var(--vy-accent)]")}>{item.icon}</span>
                    {item.label}
                    {item.active && (
                      <span className="ml-auto text-[10px] font-semibold text-[var(--vy-accent)]">ON</span>
                    )}
                  </button>
                ))}
                <div className="my-1 border-t border-[var(--vy-border)]" aria-hidden />
              </>
            )}
            {items.map((item) => (
              <button
                key={item.key}
                data-native-symbol={item.key}
                type="button"
                disabled={item.disabled || !accountId}
                className="flex min-h-11 w-full items-center gap-2 px-3 py-2.5 text-left text-sm text-[var(--vy-text)] hover:bg-[var(--vy-surface-2)] disabled:opacity-40"
                onClick={() => {
                  // The menu item is removed; give the native dialog a persistent return target.
                  triggerRef.current?.focus();
                  setOpen(false);
                  setMode(item.key);
                }}
              >
                <PlusIcon name={item.key} />
                {item.label}
                {item.disabled && (
                  <span className="ml-auto text-[10px] text-[var(--vy-text-dim)]">
                    グループのみ
                  </span>
                )}
              </button>
            ))}
            {!accountId && (
              <p className="border-t border-[var(--vy-border)] px-3 py-2 text-xs text-[var(--vy-text-dim)]">
                ログイン後に利用できます。
              </p>
            )}
            </div>
          ) : null;
          return embedded ? menu : menu ? createPortal(menu, document.body) : null;
        })()}
      </div>
      {mode === "reject" && accountId && <GroupInviteReject accountId={accountId} chatId={chatId} onClose={() => setMode(null)} />}
      {mode === "schedule" && accountId && (
        <ScheduleModal accountId={accountId} chatId={chatId} onClose={() => setMode(null)} />
      )}
      {mode === "ladder" && accountId && (
        <LadderModal accountId={accountId} chatId={chatId} onClose={() => setMode(null)} />
      )}
      {mode === "poll" && accountId && (
        <PollModal accountId={accountId} chatId={chatId} onClose={() => setMode(null)} />
      )}
      {mode === "note" && accountId && (
        <NoteModal accountId={accountId} chatId={chatId} onClose={() => setMode(null)} />
      )}
      {mode === "album" && accountId && (
        <AlbumModal accountId={accountId} chatId={chatId} onClose={() => setMode(null)} />
      )}
    </>
  );
}
