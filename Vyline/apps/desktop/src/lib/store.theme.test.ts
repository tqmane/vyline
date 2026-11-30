import { expect, test } from "bun:test";
import { FACTORY_TELEGRAM_NIGHT, resolveRehydratedTheme } from "./classicThemePresets";
import { THEME_PRESETS, useStore } from "./store";

test("non-color theme edits keep the matching preset identity", () => {
  const originalTheme = useStore.getState().theme;
  try {
    useStore.setState({ theme: { ...THEME_PRESETS[0]! } });

    expect(useStore.getState().theme.msgIn).toBe("#262626");
    expect(useStore.getState().theme.msgOut).toBe("#2c6bed");

    useStore.getState().updateThemeField("pattern", 0);

    expect(useStore.getState().theme.id).toBe("telegram-night");
    expect(useStore.getState().theme.pattern).toBe(0);

    useStore.getState().updateThemeField("accent", "#123456");

    expect(useStore.getState().theme.id).toBe("custom");

    useStore.setState({ theme: { ...THEME_PRESETS[0]! } });
    useStore.getState().updateThemeField("msgIn", "#333333");

    expect(useStore.getState().theme.id).toBe("custom");
    expect(useStore.getState().theme.msgIn).toBe("#333333");
    expect(useStore.getState().theme.msgOut).toBe("#2c6bed");
  } finally {
    useStore.setState({ theme: originalTheme });
  }
});

test("legacy factory colors migrate once, including pattern-only custom themes", () => {
  const legacyPatternOnly = { ...FACTORY_TELEGRAM_NIGHT, id: "custom", pattern: 0 as const };
  const migrated = resolveRehydratedTheme(legacyPatternOnly, true);

  expect(migrated.id).toBe("telegram-night");
  expect(migrated.msgOut).toBe("#2c6bed");
  expect(migrated.pattern).toBe(0);
});

test("factory colors intentionally restored after migration stay custom", () => {
  const restoredFactoryTheme = { ...FACTORY_TELEGRAM_NIGHT, id: "custom" };
  const resolved = resolveRehydratedTheme(restoredFactoryTheme, false);

  expect(resolved.id).toBe("custom");
  expect(resolved.msgOut).toBe(FACTORY_TELEGRAM_NIGHT.msgOut);
});

test("an exact factory-colored custom theme is not claimed by migration", () => {
  const savedCustom = { ...FACTORY_TELEGRAM_NIGHT, id: "custom", name: "マイテーマ" };
  const resolved = resolveRehydratedTheme(savedCustom, true);

  expect(resolved.id).toBe("custom");
  expect(resolved.name).toBe("マイテーマ");
  expect(resolved.msgOut).toBe(FACTORY_TELEGRAM_NIGHT.msgOut);
});
