import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { Message } from "./store-types";

export type PredefinedReactionType = 2 | 3 | 4 | 5 | 6 | 7;

export type EmojiReactionPayload = NonNullable<
  NonNullable<Message["reactions"]>[number]["emoji"]
>;

export type QuickReactionPreset =
  | { kind: "predefined"; type: PredefinedReactionType }
  | {
      kind: "emoji";
      productId: string;
      emojiId: string;
      resourceType: number;
      version: number;
      label?: string;
    };

export const PREDEFINED_REACTION_LABELS: Record<PredefinedReactionType, string> = {
  2: "いいね",
  3: "ハート",
  4: "面白い",
  5: "すごい",
  6: "悲しい",
  7: "びっくり",
};

export const DEFAULT_QUICK_REACTIONS: readonly QuickReactionPreset[] = [
  { kind: "predefined", type: 2 },
  { kind: "predefined", type: 3 },
  { kind: "predefined", type: 4 },
  { kind: "predefined", type: 5 },
  { kind: "predefined", type: 6 },
  { kind: "predefined", type: 7 },
];

export const QUICK_REACTION_SLOTS = DEFAULT_QUICK_REACTIONS.length;

export function quickReactionScopeKey(
  accountId: string | null | undefined,
  demoMode: boolean,
): string {
  if (demoMode) return "demo";
  return accountId?.trim() || "default";
}

export function quickReactionKey(preset: QuickReactionPreset): string {
  return preset.kind === "predefined"
    ? `predefined:${preset.type}`
    : `emoji:${preset.productId}:${preset.emojiId}`;
}

export function quickReactionLabel(preset: QuickReactionPreset): string {
  if (preset.kind === "predefined") return PREDEFINED_REACTION_LABELS[preset.type];
  return preset.label?.trim() || "絵文字";
}

export function presetToReactionTarget(
  preset: QuickReactionPreset,
): number | EmojiReactionPayload {
  if (preset.kind === "predefined") return preset.type;
  return {
    productId: preset.productId,
    emojiId: preset.emojiId,
    resourceType: preset.resourceType,
    version: preset.version,
  };
}

export function matchesMessageReaction(
  preset: QuickReactionPreset,
  reaction: NonNullable<Message["reactions"]>[number],
): boolean {
  if (preset.kind === "predefined") {
    return !reaction.emoji && reaction.type === preset.type;
  }
  return (
    reaction.emoji?.productId === preset.productId &&
    reaction.emoji?.emojiId === preset.emojiId
  );
}

function isValidPreset(value: unknown): value is QuickReactionPreset {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  if (record.kind === "predefined") {
    return [2, 3, 4, 5, 6, 7].includes(Number(record.type));
  }
  if (record.kind === "emoji") {
    return (
      typeof record.productId === "string" &&
      record.productId.length > 0 &&
      typeof record.emojiId === "string" &&
      record.emojiId.length > 0 &&
      Number.isInteger(record.resourceType) &&
      Number.isSafeInteger(record.version)
    );
  }
  return false;
}

export function normalizeQuickReactionPresets(
  raw: unknown,
): QuickReactionPreset[] {
  if (!Array.isArray(raw)) return [...DEFAULT_QUICK_REACTIONS];
  const out: QuickReactionPreset[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!isValidPreset(item)) continue;
    const key = quickReactionKey(item);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
    if (out.length >= QUICK_REACTION_SLOTS) break;
  }
  for (const fallback of DEFAULT_QUICK_REACTIONS) {
    if (out.length >= QUICK_REACTION_SLOTS) break;
    const key = quickReactionKey(fallback);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(fallback);
  }
  return out;
}

type QuickReactionPresetStore = {
  byAccount: Record<string, QuickReactionPreset[]>;
  setSlot: (scopeKey: string, index: number, preset: QuickReactionPreset) => void;
  moveSlot: (scopeKey: string, index: number, delta: -1 | 1) => void;
  resetPresets: (scopeKey: string) => void;
};

export const useQuickReactionPresetStore = create<QuickReactionPresetStore>()(
  persist(
    (set) => ({
      byAccount: {},
      setSlot: (scopeKey, index, preset) =>
        set((state) => {
          if (index < 0 || index >= QUICK_REACTION_SLOTS) return state;
          const current = normalizeQuickReactionPresets(state.byAccount[scopeKey]);
          const next = [...current];
          const incomingKey = quickReactionKey(preset);
          const duplicateIndex = next.findIndex(
            (item, i) => i !== index && quickReactionKey(item) === incomingKey,
          );
          if (duplicateIndex >= 0) {
            // 既に別スロットにある場合は入れ替えて重複させない
            next[duplicateIndex] = next[index]!;
          }
          next[index] = preset;
          return { byAccount: { ...state.byAccount, [scopeKey]: next } };
        }),
      moveSlot: (scopeKey, index, delta) =>
        set((state) => {
          const target = index + delta;
          if (
            index < 0 ||
            index >= QUICK_REACTION_SLOTS ||
            target < 0 ||
            target >= QUICK_REACTION_SLOTS
          ) {
            return state;
          }
          const current = normalizeQuickReactionPresets(state.byAccount[scopeKey]);
          const next = [...current];
          const tmp = next[index]!;
          next[index] = next[target]!;
          next[target] = tmp;
          return { byAccount: { ...state.byAccount, [scopeKey]: next } };
        }),
      resetPresets: (scopeKey) =>
        set((state) => {
          if (!(scopeKey in state.byAccount)) return state;
          const next = { ...state.byAccount };
          delete next[scopeKey];
          return { byAccount: next };
        }),
    }),
    {
      name: "vyline:quick-reactions",
      partialize: (state) => ({ byAccount: state.byAccount }),
    },
  ),
);

export function useQuickReactionPresets(
  accountId: string | null | undefined,
  demoMode: boolean,
): QuickReactionPreset[] {
  const scopeKey = quickReactionScopeKey(accountId, demoMode);
  const custom = useQuickReactionPresetStore((state) => state.byAccount[scopeKey]);
  return custom ? normalizeQuickReactionPresets(custom) : [...DEFAULT_QUICK_REACTIONS];
}
