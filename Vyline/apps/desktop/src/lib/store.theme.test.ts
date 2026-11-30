import { expect, test } from "bun:test";
import { THEME_PRESETS } from "@vyline/themes";
import { useStore } from "./store";

test("non-color theme edits keep the matching preset identity", () => {
  const originalTheme = useStore.getState().theme;
  try {
    useStore.setState({ theme: { ...THEME_PRESETS[0]! } });

    useStore.getState().updateThemeField("pattern", 0);

    expect(useStore.getState().theme.id).toBe("telegram-night");
    expect(useStore.getState().theme.pattern).toBe(0);

    useStore.getState().updateThemeField("accent", "#123456");

    expect(useStore.getState().theme.id).toBe("custom");
  } finally {
    useStore.setState({ theme: originalTheme });
  }
});
