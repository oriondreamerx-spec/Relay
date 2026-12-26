export type VoiceShortcutKey =
  | "meta"
  | "metaRight"
  | "metaLeft"
  | "alt"
  | "control";

export type VoiceReleaseAction = "send" | "fill";

export interface ShortcutSettings {
  voiceEnabled: boolean;
  voiceKey: VoiceShortcutKey;
  holdDelayMs: number;
  releaseAction: VoiceReleaseAction;
}

export const SHORTCUT_SETTINGS_STORAGE_KEY = "dawn_shortcut_settings_v1";

export const DEFAULT_SHORTCUT_SETTINGS: ShortcutSettings = {
  voiceEnabled: true,
  voiceKey: "meta",
  holdDelayMs: 350,
  releaseAction: "send",
};

export interface VoiceKeyOption {
  id: VoiceShortcutKey;
  label: string;
  symbol: string;
  hint: string;
}

export const VOICE_KEY_OPTIONS: VoiceKeyOption[] = [
  {
    id: "meta",
    label: "Command",
    symbol: "⌘",
    hint: "任意 Command 键（推荐）",
  },
  {
    id: "metaRight",
    label: "右 Command",
    symbol: "右 ⌘",
    hint: "仅右侧 Command，零快捷键冲突",
  },
  {
    id: "metaLeft",
    label: "左 Command",
    symbol: "左 ⌘",
    hint: "仅左侧 Command 键",
  },
  {
    id: "alt",
    label: "Option",
    symbol: "⌥",
    hint: "任意 Option / Alt 键",
  },
  {
    id: "control",
    label: "Control",
    symbol: "⌃",
    hint: "任意 Control 键",
  },
];

export const HOLD_DELAY_OPTIONS: Array<{
  ms: number;
  label: string;
  desc: string;
}> = [
  { ms: 250, label: "灵敏", desc: "0.25s" },
  { ms: 350, label: "标准", desc: "0.35s" },
  { ms: 500, label: "防误触", desc: "0.5s" },
];

export function getVoiceKeyOption(key: VoiceShortcutKey): VoiceKeyOption {
  return (
    VOICE_KEY_OPTIONS.find((item) => item.id === key) ?? VOICE_KEY_OPTIONS[0]
  );
}

export function loadShortcutSettings(): ShortcutSettings {
  if (typeof window === "undefined") {
    return DEFAULT_SHORTCUT_SETTINGS;
  }
  try {
    const raw = window.localStorage.getItem(SHORTCUT_SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_SHORTCUT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<ShortcutSettings>;

    const validKeys: VoiceShortcutKey[] = [
      "meta",
      "metaRight",
      "metaLeft",
      "alt",
      "control",
    ];
    const voiceKey =
      parsed.voiceKey && validKeys.includes(parsed.voiceKey)
        ? parsed.voiceKey
        : DEFAULT_SHORTCUT_SETTINGS.voiceKey;

    const holdDelayMs =
      typeof parsed.holdDelayMs === "number" &&
      parsed.holdDelayMs >= 150 &&
      parsed.holdDelayMs <= 1000
        ? parsed.holdDelayMs
        : DEFAULT_SHORTCUT_SETTINGS.holdDelayMs;

    const releaseAction: VoiceReleaseAction =
      parsed.releaseAction === "fill" ? "fill" : "send";

    return {
      voiceEnabled:
        typeof parsed.voiceEnabled === "boolean"
          ? parsed.voiceEnabled
          : DEFAULT_SHORTCUT_SETTINGS.voiceEnabled,
      voiceKey,
      holdDelayMs,
      releaseAction,
    };
  } catch {
    return DEFAULT_SHORTCUT_SETTINGS;
  }
}

export function saveShortcutSettings(settings: ShortcutSettings): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      SHORTCUT_SETTINGS_STORAGE_KEY,
      JSON.stringify(settings)
    );
  } catch {
    // Ignore storage quota or private mode errors
  }
}

export function matchesVoiceShortcutKey(
  e: KeyboardEvent,
  target: VoiceShortcutKey
): boolean {
  switch (target) {
    case "meta":
      return e.key === "Meta" || e.code === "MetaLeft" || e.code === "MetaRight";
    case "metaRight":
      return e.code === "MetaRight";
    case "metaLeft":
      return e.code === "MetaLeft";
    case "alt":
      return e.key === "Alt" || e.code === "AltLeft" || e.code === "AltRight";
    case "control":
      return (
        e.key === "Control" ||
        e.code === "ControlLeft" ||
        e.code === "ControlRight"
      );
  }
}

export function hasConflictingModifier(
  e: KeyboardEvent,
  target: VoiceShortcutKey
): boolean {
  switch (target) {
    case "meta":
    case "metaRight":
    case "metaLeft":
      return e.ctrlKey || e.altKey || e.shiftKey;
    case "alt":
      return e.metaKey || e.ctrlKey || e.shiftKey;
    case "control":
      return e.metaKey || e.altKey || e.shiftKey;
  }
}
