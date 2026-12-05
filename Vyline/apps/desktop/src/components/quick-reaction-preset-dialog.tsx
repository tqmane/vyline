import { useState } from "react";
import { ActionDialog } from "@/components/action-dialog";
import { StickerEmojiPanel } from "@/components/sticker-emoji-panel";
import {
  DEFAULT_QUICK_REACTIONS,
  PREDEFINED_REACTION_LABELS,
  QUICK_REACTION_SLOTS,
  quickReactionKey,
  quickReactionLabel,
  quickReactionScopeKey,
  useQuickReactionPresets,
  useQuickReactionPresetStore,
  type QuickReactionPreset,
} from "@/lib/quickReactionPresets";
import { reactionSticonUrl } from "@/lib/reactionImages";
import { cn } from "@/lib/utils";
import { hideBrokenMedia } from "@/utils/lineMedia";

const FALLBACK_EMOJI: Record<number, string> = {
  2: "👍",
  3: "❤️",
  4: "😆",
  5: "🎉",
  6: "😢",
  7: "😲",
};

function PresetIcon({ preset, size = 24 }: { preset: QuickReactionPreset; size?: number }) {
  const src =
    preset.kind === "predefined"
      ? reactionSticonUrl(preset.type)
      : reactionSticonUrl(0, { productId: preset.productId, emojiId: preset.emojiId });
  const fallback = preset.kind === "predefined" ? FALLBACK_EMOJI[preset.type] : "✨";
  return (
    <span
      className="relative inline-flex shrink-0 items-center justify-center"
      style={{ width: size, height: size }}
    >
      <img
        src={src}
        alt={quickReactionLabel(preset)}
        decoding="async"
        draggable={false}
        onError={hideBrokenMedia}
        className="h-full w-full object-contain"
      />
      <span className="hidden h-full w-full items-center justify-center text-base">{fallback}</span>
    </span>
  );
}

export function QuickReactionPresetDialog({
  accountId,
  demoMode,
  onClose,
}: {
  accountId: string | null;
  demoMode: boolean;
  onClose: () => void;
}) {
  const scopeKey = quickReactionScopeKey(accountId, demoMode);
  const presets = useQuickReactionPresets(accountId, demoMode);
  const setSlot = useQuickReactionPresetStore((state) => state.setSlot);
  const moveSlot = useQuickReactionPresetStore((state) => state.moveSlot);
  const resetPresets = useQuickReactionPresetStore((state) => state.resetPresets);
  const [selectedSlot, setSelectedSlot] = useState(0);

  const assignToSelected = (preset: QuickReactionPreset) => {
    setSlot(scopeKey, selectedSlot, preset);
    setSelectedSlot((current) => (current + 1) % QUICK_REACTION_SLOTS);
  };

  return (
    <ActionDialog
      title="クイックリアクションのプリセットを編集"
      onClose={onClose}
    >
      <p className="text-xs leading-relaxed text-[var(--vy-text-dim)]">
        変更したい枠を選んでから、LINE公式リアクションまたは所有しているLINE絵文字をクリックしてください。先頭（1番目）はホバー時のワンクリックリアクションにも使われます。
      </p>

      {/* 現在の6スロット */}
      <div className="mt-3 rounded-xl border border-[var(--vy-border)] bg-[var(--vy-surface-2)]/60 p-2.5">
        <div className="mb-1.5 flex items-center justify-between text-[0.7rem] text-[var(--vy-text-dim)]">
          <span>編集中: {selectedSlot + 1}番目の枠</span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={selectedSlot === 0}
              onClick={() => {
                moveSlot(scopeKey, selectedSlot, -1);
                setSelectedSlot((s) => Math.max(0, s - 1));
              }}
              aria-label="選択中の枠を左へ移動"
              className="rounded-md border border-[var(--vy-border)] px-1.5 py-0.5 text-[0.68rem] transition-colors hover:bg-[var(--vy-surface-2)] hover:text-[var(--vy-text)] disabled:opacity-40"
            >
              ←
            </button>
            <button
              type="button"
              disabled={selectedSlot === QUICK_REACTION_SLOTS - 1}
              onClick={() => {
                moveSlot(scopeKey, selectedSlot, 1);
                setSelectedSlot((s) => Math.min(QUICK_REACTION_SLOTS - 1, s + 1));
              }}
              aria-label="選択中の枠を右へ移動"
              className="rounded-md border border-[var(--vy-border)] px-1.5 py-0.5 text-[0.68rem] transition-colors hover:bg-[var(--vy-surface-2)] hover:text-[var(--vy-text)] disabled:opacity-40"
            >
              →
            </button>
          </div>
        </div>
        <div className="grid grid-cols-6 gap-1.5" role="radiogroup" aria-label="リアクション枠">
          {presets.map((preset, index) => {
            const active = selectedSlot === index;
            return (
              <button
                key={`${index}:${quickReactionKey(preset)}`}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setSelectedSlot(index)}
                aria-label={`${index + 1}番目の枠: ${quickReactionLabel(preset)}`}
                className={cn(
                  "relative flex h-12 flex-col items-center justify-center rounded-xl border transition-all focus-visible:ring-2 focus-visible:ring-[var(--vy-accent)] focus-visible:outline-none",
                  active
                    ? "border-[var(--vy-accent)] bg-[color-mix(in_oklab,var(--vy-accent)_16%,var(--vy-surface))] shadow-sm"
                    : "border-[var(--vy-border)] bg-[var(--vy-surface)] hover:bg-[var(--vy-surface-2)]",
                )}
              >
                <PresetIcon preset={preset} size={24} />
                {index === 0 && (
                  <span className="mt-0.5 text-[0.55rem] font-semibold leading-none text-[var(--vy-accent)]">
                    1st
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* LINE公式リアクション */}
      <div className="mt-3">
        <p className="mb-1.5 text-[0.7rem] font-medium text-[var(--vy-text-dim)]">
          LINE 公式リアクション
        </p>
        <div className="flex items-center gap-1.5">
          {DEFAULT_QUICK_REACTIONS.map((preset) => {
            if (preset.kind !== "predefined") return null;
            const selected =
              quickReactionKey(presets[selectedSlot]!) === quickReactionKey(preset);
            return (
              <button
                key={preset.type}
                type="button"
                onClick={() => assignToSelected(preset)}
                title={PREDEFINED_REACTION_LABELS[preset.type]}
                aria-label={`${PREDEFINED_REACTION_LABELS[preset.type]}を${selectedSlot + 1}番目に設定`}
                className={cn(
                  "flex h-9 w-9 items-center justify-center rounded-full border transition-transform hover:scale-110 focus-visible:ring-2 focus-visible:ring-[var(--vy-accent)] focus-visible:outline-none",
                  selected
                    ? "border-[var(--vy-accent)] bg-[color-mix(in_oklab,var(--vy-accent)_18%,transparent)]"
                    : "border-[var(--vy-border)] bg-[var(--vy-surface-2)]/70 hover:bg-[var(--vy-surface-2)]",
                )}
              >
                <PresetIcon preset={preset} size={20} />
              </button>
            );
          })}
        </div>
      </div>

      {/* 所有しているLINE絵文字 */}
      <div className="mt-3">
        <p className="mb-1.5 text-[0.7rem] font-medium text-[var(--vy-text-dim)]">
          所有している LINE 絵文字から選ぶ
        </p>
        <div className="max-h-64 overflow-hidden rounded-xl border border-[var(--vy-border)]">
          <StickerEmojiPanel
            accountId={accountId}
            embedded
            emojiOnly
            onPickSticker={() => {}}
            onSendCombinationSticker={() => {}}
            onPickEmoji={(productId, emojiId, metadata) => {
              if (!metadata) return;
              assignToSelected({
                kind: "emoji",
                productId,
                emojiId,
                resourceType: metadata.resourceType,
                version: metadata.version,
              });
            }}
          />
        </div>
      </div>

      <div className="sticky bottom-0 mt-3 flex items-center justify-between gap-2 border-t border-[var(--vy-border)] bg-[var(--vy-surface)] pt-2.5">
        <button
          type="button"
          onClick={() => {
            resetPresets(scopeKey);
            setSelectedSlot(0);
          }}
          className="rounded-lg px-2.5 py-1.5 text-xs text-[var(--vy-text-dim)] transition-colors hover:bg-[var(--vy-surface-2)] hover:text-[var(--vy-text)]"
        >
          デフォルトに戻す
        </button>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg px-4 py-1.5 text-xs font-semibold text-[var(--vy-accent-contrast)] transition-opacity hover:opacity-90"
          style={{ background: "var(--vy-accent)" }}
        >
          完了
        </button>
      </div>
    </ActionDialog>
  );
}
