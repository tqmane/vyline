import { useEffect, useState } from "react";
import { api } from "@/api/client";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";
import { IconPhoto, IconPlus, IconRefresh, IconTrash, IconVideo } from "@/components/icons";
import { ActionDialog as Modal } from "@/components/action-dialog";
import { requestControllerPrompt } from "@/ui/controller-dialog";
import { captureAccountContext } from "@/lib/accountContext";
import { useAlbumBrowser } from "../hooks/useAlbumBrowser";
import { AlbumPhotoGrid } from "./album-photo-grid";
import { maskPrivacyText } from "../lib/settingsPreferences";
import { useBackNavigation } from "@/hooks/useBackNavigation";

export function AlbumModal({
  accountId,
  chatId,
  onClose,
  initialAlbumId = "",
}: { accountId: string; chatId: string; onClose: () => void; initialAlbumId?: string }) {
  const browser = useAlbumBrowser(accountId, chatId, initialAlbumId, onClose);
  const { albums, photos, setPhotos, selectedId, setSelectedId, error, setError, refresh, openAlbum } = browser;
  const [actionBusy, setBusy] = useState(false);
  const busy = actionBusy || browser.busy;
  const settings = useStore(state => state.settings);
  useBackNavigation(true, onClose);

  useEffect(() => {
    if (!selectedId && albums[0]?.id && !browser.listLoading) void openAlbum(albums[0].id);
  }, [albums, browser.listLoading, selectedId]);

  const runAlbum = async (task: () => Promise<unknown>, reopen = false) => {
    if (busy || useStore.getState().accountId !== accountId) return;
    const context = captureAccountContext(useStore);
    setBusy(true);
    setError(null);
    try {
      await task();
      if (!context.isCurrent()) return;
      await refresh();
      if (context.isCurrent() && reopen && selectedId) await openAlbum(selectedId);
    } catch (e) {
      if (context.isCurrent()) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (context.isCurrent()) setBusy(false);
      context.dispose();
    }
  };

  const uploadAlbumImages = async (files: File[]) => {
    if (!selectedId || files.length === 0) return;
    await runAlbum(async () => {
      const entries: Array<{
        obsResourceId: { oid: string; sid: string; svc: string };
        width: number;
        height: number;
        shotTime: number;
        resourceType: "IMAGE";
      }> = [];
      for (const file of files) {
        const objectUrl = URL.createObjectURL(file);
        try {
          const dimensions = await new Promise<{ width: number; height: number }>((resolve, reject) => {
            const image = new Image();
            image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
            image.onerror = () => reject(new Error("画像サイズを取得できませんでした"));
            image.src = objectUrl;
          });
          const uploaded = await api.line.albums.uploadMedia(accountId, selectedId, chatId, file);
          entries.push({
            obsResourceId: { oid: uploaded.oid, sid: "a", svc: "album" },
            width: dimensions.width,
            height: dimensions.height,
            shotTime: Date.now(),
            resourceType: "IMAGE",
          });
        } finally {
          URL.revokeObjectURL(objectUrl);
        }
      }
      if (entries.length > 0) {
        await api.line.albums.addPhotos(accountId, selectedId, chatId, entries);
      }
    }, true);
  };

  const createAlbum = async () => {
    const title = await requestControllerPrompt("アルバム名");
    if (title?.trim())
      void runAlbum(() => api.line.albums.create(accountId, chatId, title.trim()));
  };

  const selectedAlbum = albums.find((album) => album.id === selectedId);
  const selectedTitle = selectedAlbum
    ? maskPrivacyText(selectedAlbum.title || "アルバム", settings)
    : "";

  return (
    <Modal title="アルバム" onClose={onClose} wide>
      <div className="flex min-h-[min(72dvh,44rem)] flex-col gap-3">
        <p role="alert" hidden={!error} className="break-words rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
          {error ? maskPrivacyText(error, settings) : null}
        </p>
        {error && (
          <button type="button" disabled={busy} className="w-fit text-xs underline" onClick={browser.retry}>
            再読み込み
          </button>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-0 w-full sm:flex-1">
            <h4 className="truncate text-base font-semibold">{selectedTitle || "アルバム"}</h4>
            <p className="text-xs text-[var(--vy-text-dim)]">
              {selectedId ? `${photos.length}件のメディア` : `${albums.length}個のアルバム`}
            </p>
          </div>
          {selectedId && (
            <>
              <label className="flex min-h-10 cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--vy-accent)] px-3 text-xs font-medium text-white focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[var(--vy-accent)] has-[:disabled]:opacity-50">
                <IconPlus size={15} />
                写真追加
                <input
                  className="sr-only"
                  type="file"
                  accept="image/*"
                  multiple
                  disabled={busy}
                  onChange={(e) => {
                    const list = Array.from(e.target.files ?? []);
                    if (list.length > 0) void uploadAlbumImages(list);
                    e.currentTarget.value = "";
                  }}
                />
              </label>
              <button
                type="button"
                disabled={busy}
                className="min-h-10 rounded-lg border border-[var(--vy-border)] px-3 text-xs hover:bg-[var(--vy-surface-2)] disabled:opacity-50"
                onClick={() =>
                  void runAlbum(() => api.line.albums.share(accountId, selectedId, chatId), false)
                }
              >
                共有
              </button>
              <button
                type="button"
                disabled={busy}
                className="min-h-10 rounded-lg border border-[var(--vy-border)] px-3 text-xs hover:bg-[var(--vy-surface-2)] disabled:opacity-50"
                onClick={async () => {
                  const title = await requestControllerPrompt("新しいアルバム名");
                  if (title?.trim())
                    void runAlbum(() =>
                      api.line.albums.rename(accountId, selectedId, chatId, title.trim()),
                    );
                }}
              >
                名前変更
              </button>
              <button
                type="button"
                disabled={busy}
                aria-label="アルバムを削除"
                className="flex min-h-10 items-center gap-1 rounded-lg border border-red-500/40 px-3 text-xs text-red-400 hover:bg-red-500/10 disabled:opacity-50"
                onClick={() =>
                  void runAlbum(async () => {
                    await api.line.albums.remove(accountId, selectedId, chatId);
                    setSelectedId("");
                    setPhotos([]);
                  })
                }
              >
                <IconTrash size={14} />
                削除
              </button>
            </>
          )}
        </div>

        <div className="flex items-center gap-2 overflow-x-auto pb-1" role="listbox" aria-label="アルバム一覧">
          {albums.map((album, index) => {
            const id = album.id;
            const title = maskPrivacyText(album.title || `アルバム ${index + 1}`, settings);
            const selected = selectedId === id;
            return (
              <button
                key={id || index}
                type="button"
                role="option"
                aria-selected={selected}
                disabled={actionBusy || browser.listLoading}
                className={cn(
                  "flex h-14 w-36 shrink-0 items-center gap-2.5 rounded-xl border px-2.5 text-left transition-colors sm:h-16 sm:w-44 sm:gap-3 sm:px-3",
                  selected
                    ? "border-[var(--vy-accent)] bg-[var(--vy-surface-2)]"
                    : "border-[var(--vy-border)] bg-[var(--vy-bg)] hover:bg-[var(--vy-surface-2)]",
                )}
                onClick={() => id && void openAlbum(id)}
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--vy-accent)]/15 text-[var(--vy-accent)] sm:h-10 sm:w-10">
                  <IconPhoto size={17} />
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold">{title}</span>
                  <span className="block truncate text-[11px] text-[var(--vy-text-dim)]">
                    {selected ? `${photos.length}件表示中` : "開く"}
                  </span>
                </span>
              </button>
            );
          })}
          <button
            type="button"
            disabled={busy}
            className="flex h-14 w-32 shrink-0 flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-[var(--vy-border)] text-xs text-[var(--vy-text-dim)] hover:bg-[var(--vy-surface-2)] disabled:opacity-50 sm:h-16 sm:w-36"
            onClick={() => void createAlbum()}
          >
            <IconPlus size={18} />
            新規作成
          </button>
          <button
            type="button"
            disabled={busy}
            aria-label="アルバム一覧を更新"
            title="更新"
            className="flex h-14 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--vy-border)] text-[var(--vy-text-dim)] hover:bg-[var(--vy-surface-2)] disabled:opacity-50 sm:h-16 sm:w-12"
            onClick={() => void refresh()}
          >
            <IconRefresh size={17} />
          </button>
          {browser.listMore && (
            <button type="button" disabled={actionBusy || browser.listLoading} onClick={() => void browser.moreAlbums()} className="h-14 shrink-0 rounded-xl border border-[var(--vy-border)] px-4 text-xs hover:bg-[var(--vy-surface-2)] sm:h-16">
              さらに読み込む
            </button>
          )}
        </div>

        <section className="min-h-0 flex-1 rounded-xl border border-[var(--vy-border)] bg-[var(--vy-bg)] p-2 sm:p-3" aria-label="アルバムの写真">
          {selectedId ? (
            <>
              <AlbumPhotoGrid key={`${accountId}:${chatId}:${selectedId}`} accountId={accountId} chatId={chatId} albumId={selectedId} photos={photos} loading={busy} onDelete={photoIds => void runAlbum(() => api.line.albums.deletePhotos(accountId, selectedId, chatId, photoIds), true)} />
              {browser.photoMore && <button type="button" disabled={busy} onClick={() => void browser.morePhotos()} className="mt-2 min-h-11 w-full rounded-lg border border-[var(--vy-border)] text-sm hover:bg-[var(--vy-surface-2)]">さらに読み込む</button>}
            </>
          ) : albums.length === 0 && !browser.listLoading ? (
            <div className="flex h-full min-h-80 flex-col items-center justify-center gap-3 text-center">
              <span className="flex h-14 w-14 items-center justify-center rounded-full bg-[var(--vy-surface-2)] text-[var(--vy-text-dim)]">
                <IconPhoto size={26} />
              </span>
              <div>
                <p className="text-sm font-medium">アルバムがありません</p>
                <p className="mt-1 text-xs text-[var(--vy-text-dim)]">写真を整理するアルバムを作成できます。</p>
              </div>
              <button type="button" className="min-h-10 rounded-lg bg-[var(--vy-accent)] px-4 text-sm font-medium text-white" onClick={() => void createAlbum()}>
                アルバムを作成
              </button>
            </div>
          ) : (
            <div className="flex h-full min-h-80 flex-col items-center justify-center gap-2 text-center">
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-[var(--vy-surface-2)] text-[var(--vy-text-dim)]">
                {browser.listLoading ? <IconRefresh size={22} /> : <IconVideo size={22} />}
              </span>
              <p className="text-sm font-medium">{browser.listLoading ? "アルバムを読み込み中…" : "アルバムを選択してください"}</p>
            </div>
          )}
        </section>

        <button
          type="button"
          disabled={busy}
          className="w-fit text-xs text-[var(--vy-text-dim)] underline hover:text-[var(--vy-text)] disabled:opacity-50"
          onClick={() =>
            void api.line.albums
              .preview(accountId, chatId)
              .catch((e) => setError(e instanceof Error ? e.message : String(e)))
          }
        >
          LINE側のアルバムプレビューを更新
        </button>
      </div>
    </Modal>
  );
}
