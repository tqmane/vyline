import { useState } from "react";
import { MediaLightbox } from "./media-lightbox";
import { albumMediaUrl } from "../api/album";
import type { AlbumPhoto } from "../lib/albumPresentation";
import { IconCheck, IconPhoto, IconTrash, IconVideo } from "./icons";

export function AlbumPhotoGrid({ accountId, chatId, albumId, photos, loading, onDelete }: { accountId: string; chatId: string; albumId: string; photos: AlbumPhoto[]; loading: boolean; onDelete?: (photoIds: string[]) => void }) {
  const [zoomIndex, setZoomIndex] = useState<number | null>(null);
  const [failed, setFailed] = useState<Record<string, boolean>>({});
  const [retries, setRetries] = useState<Record<string, number>>({});
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const zoom = zoomIndex === null ? null : photos[zoomIndex] ?? null;


  const toggleSelected = (id: string) => {
    setSelected(previous => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const stopSelecting = () => {
    setSelecting(false);
    setSelected(new Set());
  };

  return <>
    {photos.length > 0 && onDelete && (
      <div className="mb-2 flex min-h-9 flex-wrap items-center justify-end gap-2">
        {selecting && (
          <>
            <span role="status" className="mr-auto whitespace-nowrap text-xs text-[var(--vy-text-dim)]">{selected.size}件選択中</span>
            <button type="button" className="min-h-9 whitespace-nowrap rounded-lg border border-[var(--vy-border)] px-3 text-xs hover:bg-[var(--vy-surface-2)]" onClick={() => setSelected(new Set(photos.map(photo => photo.id)))}>
              全選択
            </button>
            <button
              type="button"
              disabled={loading || selected.size === 0}
              className="flex min-h-9 items-center gap-1 whitespace-nowrap rounded-lg border border-red-500/40 px-3 text-xs text-red-400 hover:bg-red-500/10 disabled:opacity-50"
              onClick={() => {
                onDelete([...selected]);
                stopSelecting();
              }}
            >
              <IconTrash size={14} />
              削除
            </button>
          </>
        )}
        <button type="button" className="min-h-9 whitespace-nowrap rounded-lg border border-[var(--vy-border)] px-3 text-xs hover:bg-[var(--vy-surface-2)]" onClick={() => selecting ? stopSelecting() : setSelecting(true)}>
          {selecting ? "終了" : "選択"}
        </button>
      </div>
    )}
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5">
      {!photos.length && (
        <div role="status" className="col-span-full flex min-h-72 flex-col items-center justify-center gap-3 rounded-lg text-center">
          <span className="flex h-14 w-14 items-center justify-center rounded-full bg-[var(--vy-surface-2)] text-[var(--vy-text-dim)]">
            <IconPhoto size={26} />
          </span>
          <div>
            <p className="text-sm font-medium">{loading ? "写真を読み込み中…" : "写真がありません"}</p>
            {!loading && <p className="mt-1 text-xs text-[var(--vy-text-dim)]">「写真追加」からこのアルバムへ写真を入れられます。</p>}
          </div>
        </div>
      )}
      {photos.map((photo, index) => {
        const retry = retries[photo.id] ? `&retry=${retries[photo.id]}` : "";
        const mediaUrl = `${albumMediaUrl(accountId, chatId, albumId, photo)}${retry}`;
        const chosen = selected.has(photo.id);
        return <div key={photo.id} className={`group relative aspect-square overflow-hidden rounded-lg border bg-black ${chosen ? "border-[var(--vy-accent)] ring-2 ring-[var(--vy-accent)]" : "border-[var(--vy-border)]"}`}>
          {failed[photo.id] ? (
            <button
              type="button"
              aria-label={selecting ? `${photo.kind === "video" ? "動画" : "写真"} ${index + 1} を選択` : photo.kind === "video" ? "動画を再読み込み" : "写真を再読み込み"}
              aria-pressed={selecting ? chosen : undefined}
              onClick={() => {
                if (selecting) {
                  toggleSelected(photo.id);
                  return;
                }
                setFailed(previous => ({ ...previous, [photo.id]: false }));
                setRetries(previous => ({ ...previous, [photo.id]: (previous[photo.id] ?? 0) + 1 }));
              }}
              className="flex h-full w-full flex-col items-center justify-center gap-1 p-3 text-xs text-white/80"
            >
              {selecting ? "読み込めませんでした" : (
                <>
                  読み込めませんでした
                  <span className="underline">再読み込み</span>
                </>
              )}
              {selecting && (
                <span className={`absolute right-1.5 top-1.5 flex h-7 w-7 items-center justify-center rounded-full border ${chosen ? "border-[var(--vy-accent)] bg-[var(--vy-accent)] text-white" : "border-white/70 bg-black/35 text-transparent"}`}>
                  <IconCheck size={15} />
                </span>
              )}
            </button>
          ) : (
            <button type="button" aria-label={`${photo.kind === "video" ? "動画" : "写真"} ${index + 1} を${selecting ? "選択" : "表示"}`} aria-pressed={selecting ? chosen : undefined} onClick={() => selecting ? toggleSelected(photo.id) : setZoomIndex(index)} className="block h-full w-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--vy-accent)]">
              {photo.kind === "video" ? (
                <>
                  <video src={`${albumMediaUrl(accountId, chatId, albumId, photo, true)}${retry}`} preload="metadata" muted playsInline onError={() => setFailed(previous => ({ ...previous, [photo.id]: true }))} className="h-full w-full object-cover" />
                  <span className="absolute inset-0 flex items-center justify-center bg-black/25 text-white">
                    <span className="flex h-11 w-11 items-center justify-center rounded-full bg-black/60">
                      <IconVideo size={22} />
                    </span>
                  </span>
                </>
              ) : (
                <img src={mediaUrl} alt={`アルバム写真 ${index + 1}`} loading="lazy" onError={() => setFailed(previous => ({ ...previous, [photo.id]: true }))} className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]" />
              )}
              <span className="absolute bottom-1.5 left-1.5 rounded bg-black/65 px-1.5 py-0.5 text-[10px] text-white">
                {index + 1}
              </span>
              {selecting && (
                <span className={`absolute right-1.5 top-1.5 flex h-7 w-7 items-center justify-center rounded-full border ${chosen ? "border-[var(--vy-accent)] bg-[var(--vy-accent)] text-white" : "border-white/70 bg-black/35 text-transparent"}`}>
                  <IconCheck size={15} />
                </span>
              )}
            </button>
          )}
        </div>;
      })}
    </div>
    {zoom && zoomIndex !== null && <MediaLightbox src={albumMediaUrl(accountId, chatId, albumId, zoom, true)} kind={zoom.kind} alt={`アルバム写真 ${zoomIndex + 1}`} position={`${zoomIndex + 1} / ${photos.length}`} onPrevious={zoomIndex > 0 ? () => setZoomIndex(zoomIndex - 1) : undefined} onNext={zoomIndex < photos.length - 1 ? () => setZoomIndex(zoomIndex + 1) : undefined} onClose={() => setZoomIndex(null)} />}
  </>;
}
