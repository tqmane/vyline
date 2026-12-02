/*
 * Signal-informed Telegram Night preset for Vyline's Classic UI.
 *
 * Contains palette and measurement choices adapted from Signal Desktop
 * (https://github.com/signalapp/Signal-Desktop). Signal Desktop is copyright
 * Signal Messenger, LLC and contributors.
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { THEME_PRESETS as BASE_THEME_PRESETS, type VyTheme } from "@vyline/themes";

const foundTelegramNight = BASE_THEME_PRESETS.find((preset) => preset.id === "telegram-night");
if (!foundTelegramNight) throw new Error("telegram-night preset is missing");
const baseTelegramNight: VyTheme = foundTelegramNight;

const foundLineDark = BASE_THEME_PRESETS.find((preset) => preset.id === "line-dark");
if (!foundLineDark) throw new Error("line-dark preset is missing");
const baseLineDark: VyTheme = foundLineDark;

export const FACTORY_TELEGRAM_NIGHT = baseTelegramNight;
export const FACTORY_LINE_DARK = baseLineDark;

export const SIGNAL_TELEGRAM_NIGHT: VyTheme = {
  ...baseTelegramNight,
  accent: "#2c6bed",
  bg: "#121212",
  surface: "#1b1b1b",
  surface2: "#262626",
  sidebar: "#1b1b1b",
  text: "#f6f6f6",
  textDim: "#a3a3a3",
  border: "rgba(255,255,255,0.08)",
  msgIn: "#262626",
  msgOut: "#2c6bed",
  msgInText: "#f6f6f6",
  msgOutText: "#ffffff",
  radius: 1.125,
  chatBg: "#121212",
};

export const REFINED_LINE_DARK: VyTheme = {
  ...baseLineDark,
  accent: "#06c755",
  accentContrast: "#04220f",
  bg: "#0e1013",
  surface: "#17191d",
  surface2: "#22252b",
  sidebar: "#17191d",
  text: "#f3f4f6",
  textDim: "#9ca3af",
  border: "rgba(255,255,255,0.09)",
  msgIn: "#252830",
  msgOut: "#1d5e3a",
  msgInText: "#f3f4f6",
  msgOutText: "#f4fbf6",
  chatBg: "#111317",
};

export const THEME_PRESETS: VyTheme[] = [
  SIGNAL_TELEGRAM_NIGHT,
  REFINED_LINE_DARK,
  ...BASE_THEME_PRESETS.filter(
    (preset) => preset.id !== "telegram-night" && preset.id !== "line-dark",
  ),
];

const COLOR_KEYS = [
  "accent",
  "accentContrast",
  "bg",
  "surface",
  "surface2",
  "sidebar",
  "text",
  "textDim",
  "border",
  "msgIn",
  "msgOut",
  "msgInText",
  "msgOutText",
  "chatBg",
] as const;

export function themeColorsEqual(left: VyTheme, right: VyTheme): boolean {
  return COLOR_KEYS.every((key) => left[key] === right[key]);
}

export function hasFactoryTelegramNightColors(theme: VyTheme): boolean {
  return themeColorsEqual(theme, baseTelegramNight);
}

export function hasFactoryLineDarkColors(theme: VyTheme): boolean {
  return themeColorsEqual(theme, baseLineDark);
}

export function migrateFactoryTelegramNightTheme(theme: VyTheme): VyTheme {
  return {
    ...SIGNAL_TELEGRAM_NIGHT,
    radius:
      theme.radius === FACTORY_TELEGRAM_NIGHT.radius ? SIGNAL_TELEGRAM_NIGHT.radius : theme.radius,
    pattern: theme.pattern,
    chatImage: theme.chatImage,
  };
}

export function migrateFactoryLineDarkTheme(theme: VyTheme): VyTheme {
  return {
    ...REFINED_LINE_DARK,
    radius: theme.radius === FACTORY_LINE_DARK.radius ? REFINED_LINE_DARK.radius : theme.radius,
    pattern: theme.pattern,
    chatImage: theme.chatImage,
  };
}

export function resolveRehydratedTheme(theme: VyTheme, shouldMigrateFactoryTheme: boolean): VyTheme {
  if (theme.id === "line-dark" && hasFactoryLineDarkColors(theme)) {
    return migrateFactoryLineDarkTheme(theme);
  }
  // Exact factory-colored custom themes may be intentional user themes. Migrate
  // those only when a non-color preset edit makes the legacy provenance explicit.
  const legacyCustomizedPreset =
    theme.id === "telegram-night" ||
    theme.pattern !== FACTORY_TELEGRAM_NIGHT.pattern ||
    theme.radius !== FACTORY_TELEGRAM_NIGHT.radius ||
    theme.chatImage !== FACTORY_TELEGRAM_NIGHT.chatImage;
  if (
    shouldMigrateFactoryTheme &&
    legacyCustomizedPreset &&
    hasFactoryTelegramNightColors(theme)
  ) {
    return migrateFactoryTelegramNightTheme(theme);
  }
  const match =
    THEME_PRESETS.find((preset) => preset.id === theme.id) ??
    THEME_PRESETS.find((preset) => themeColorsEqual(preset, theme));
  return match ? { ...match, ...theme, id: match.id, name: match.name } : theme;
}
