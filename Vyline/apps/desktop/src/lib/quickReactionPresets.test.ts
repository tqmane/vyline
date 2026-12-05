import { afterEach, describe, expect, test } from "bun:test";
import {
  DEFAULT_QUICK_REACTIONS,
  matchesMessageReaction,
  normalizeQuickReactionPresets,
  presetToReactionTarget,
  quickReactionKey,
  useQuickReactionPresetStore,
  type QuickReactionPreset,
} from "./quickReactionPresets.js";

afterEach(() => {
  useQuickReactionPresetStore.setState({ byAccount: {} });
});

describe("quickReactionPresets", () => {
  test("setSlot replaces slot with owned LINE emoji and swaps duplicates instead of duplicating", () => {
    const scope = "acc-preset-1";
    const emojiA: QuickReactionPreset = {
      kind: "emoji",
      productId: "670e0cce840a8236ddd4ee4c",
      emojiId: "001",
      resourceType: 1,
      version: 1,
    };

    useQuickReactionPresetStore.getState().setSlot(scope, 0, emojiA);
    let current = useQuickReactionPresetStore.getState().byAccount[scope]!;
    expect(current[0]).toEqual(emojiA);
    expect(current.length).toBe(DEFAULT_QUICK_REACTIONS.length);

    // 同じ絵文字を別スロットに設定すると重複せず入れ替わる
    useQuickReactionPresetStore.getState().setSlot(scope, 2, emojiA);
    current = useQuickReactionPresetStore.getState().byAccount[scope]!;
    expect(current[2]).toEqual(emojiA);
    expect(current.filter((p) => quickReactionKey(p) === quickReactionKey(emojiA)).length).toBe(1);
  });

  test("moveSlot reorders presets and resetPresets restores defaults", () => {
    const scope = "acc-preset-2";
    useQuickReactionPresetStore.getState().moveSlot(scope, 0, 1);
    const moved = useQuickReactionPresetStore.getState().byAccount[scope]!;
    expect(moved[0]).toEqual(DEFAULT_QUICK_REACTIONS[1]);
    expect(moved[1]).toEqual(DEFAULT_QUICK_REACTIONS[0]);

    useQuickReactionPresetStore.getState().resetPresets(scope);
    expect(useQuickReactionPresetStore.getState().byAccount[scope]).toBeUndefined();
  });

  test("matchesMessageReaction and presetToReactionTarget handle both predefined and owned emoji", () => {
    const emojiPreset: QuickReactionPreset = {
      kind: "emoji",
      productId: "670e0cce840a8236ddd4ee4c",
      emojiId: "012",
      resourceType: 2,
      version: 3,
    };
    expect(presetToReactionTarget(emojiPreset)).toEqual({
      productId: "670e0cce840a8236ddd4ee4c",
      emojiId: "012",
      resourceType: 2,
      version: 3,
    });
    expect(
      matchesMessageReaction(emojiPreset, {
        fromMid: "u00000000000000000000000000000001",
        atMillis: 1,
        type: 0,
        emoji: {
          productId: "670e0cce840a8236ddd4ee4c",
          emojiId: "012",
          resourceType: 2,
          version: 3,
        },
      }),
    ).toBe(true);
    expect(
      matchesMessageReaction(DEFAULT_QUICK_REACTIONS[0]!, {
        fromMid: "u00000000000000000000000000000001",
        atMillis: 1,
        type: 2,
      }),
    ).toBe(true);
  });

  test("normalizeQuickReactionPresets deduplicates and pads invalid persisted data", () => {
    const normalized = normalizeQuickReactionPresets([
      { kind: "predefined", type: 3 },
      { kind: "predefined", type: 3 },
      { kind: "emoji", productId: "", emojiId: "1", resourceType: 1, version: 1 },
    ]);
    expect(normalized.length).toBe(6);
    expect(normalized[0]).toEqual({ kind: "predefined", type: 3 });
    expect(new Set(normalized.map(quickReactionKey)).size).toBe(6);
  });
});
