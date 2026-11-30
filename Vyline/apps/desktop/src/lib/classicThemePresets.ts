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

export const FACTORY_TELEGRAM_NIGHT = baseTelegramNight;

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

export const THEME_PRESETS: VyTheme[] = [
  SIGNAL_TELEGRAM_NIGHT,
  ...BASE_THEME_PRESETS.filter((preset) => preset.id !== "telegram-night"),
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

export function migrateFactoryTelegramNightTheme(theme: VyTheme): VyTheme {
  return {
    ...SIGNAL_TELEGRAM_NIGHT,
    radius:
      theme.radius === FACTORY_TELEGRAM_NIGHT.radius ? SIGNAL_TELEGRAM_NIGHT.radius : theme.radius,
    pattern: theme.pattern,
    chatImage: theme.chatImage,
  };
}

export function resolveRehydratedTheme(theme: VyTheme, shouldMigrateFactoryTheme: boolean): VyTheme {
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
