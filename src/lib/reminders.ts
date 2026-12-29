import type { Matter, Task } from "@/types/relay";
import { BEIJING_TIMEZONE, formatTimeHM } from "@/lib/date";

export type ReminderLeadMinutes = 5 | 10 | 15 | 30;

export interface ReminderSettings {
  enabled: boolean;
  leadMinutes: ReminderLeadMinutes;
  sound: boolean;
}

export type NotifyPermissionStatus =
  | "authorized"
  | "denied"
  | "notDetermined"
  | "provisional"
  | "unsupported";

export interface ScheduledReminderItem {
  id: string;
  taskId: string;
  matterId: string | null;
  taskTitle: string;
  matterTitle: string | null;
  dueMs: number;
  fireAtMs: number;
  dueDayLabel: string;
  dueTimeHM: string;
  fireTimeHM: string;
  title: string;
  subtitle: string;
  body: string;
}

export type NativeNotifyEvent =
  | { type: "status"; status: NotifyPermissionStatus }
  | {
      type: "permission";
      granted: boolean;
      status: NotifyPermissionStatus;
      message?: string;
    }
  | {
      type: "test_result";
      ok: boolean;
      status: NotifyPermissionStatus;
      message?: string;
    }
  | { type: "synced"; count: number; status: NotifyPermissionStatus }
  | { type: "clicked"; taskId: string };

interface NativeNotifyWebkitBridge {
  messageHandlers?: {
    dawnNotify?: {
      postMessage: (msg: unknown) => void;
    };
  };
}

export const REMINDER_SETTINGS_STORAGE_KEY = "dawn_reminder_settings_v1";
const BROWSER_FIRED_STORAGE_KEY = "dawn_browser_fired_reminders_v1";

export const DEFAULT_REMINDER_SETTINGS: ReminderSettings = {
  enabled: true,
  leadMinutes: 10,
  sound: true,
};

export const LEAD_MINUTE_OPTIONS: ReadonlyArray<{
  minutes: ReminderLeadMinutes;
  label: string;
}> = [
  { minutes: 5, label: "提前 5 分钟" },
  { minutes: 10, label: "提前 10 分钟" },
  { minutes: 15, label: "提前 15 分钟" },
  { minutes: 30, label: "提前 30 分钟" },
];

const VALID_LEAD_MINUTES = new Set<number>([5, 10, 15, 30]);

export function loadReminderSettings(): ReminderSettings {
  if (typeof window === "undefined") return DEFAULT_REMINDER_SETTINGS;
  try {
    const raw = window.localStorage.getItem(REMINDER_SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_REMINDER_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<ReminderSettings>;
    return {
      enabled:
        typeof parsed.enabled === "boolean"
          ? parsed.enabled
          : DEFAULT_REMINDER_SETTINGS.enabled,
      leadMinutes:
        typeof parsed.leadMinutes === "number" &&
        VALID_LEAD_MINUTES.has(parsed.leadMinutes)
          ? (parsed.leadMinutes as ReminderLeadMinutes)
          : DEFAULT_REMINDER_SETTINGS.leadMinutes,
      sound:
        typeof parsed.sound === "boolean"
          ? parsed.sound
          : DEFAULT_REMINDER_SETTINGS.sound,
    };
  } catch {
    return DEFAULT_REMINDER_SETTINGS;
  }
}

export function saveReminderSettings(settings: ReminderSettings): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      REMINDER_SETTINGS_STORAGE_KEY,
      JSON.stringify(settings)
    );
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function isNativeNotifyAvailable(): boolean {
  if (typeof window === "undefined") return false;
  const win = window as unknown as {
    __dawnNativeNotifyVersion?: number;
    webkit?: NativeNotifyWebkitBridge;
  };
  return Boolean(
    (win.__dawnNativeNotifyVersion ?? 0) >= 1 &&
      win.webkit?.messageHandlers?.dawnNotify
  );
}

function postNativeNotify(payload: Record<string, unknown>): boolean {
  if (typeof window === "undefined") return false;
  const win = window as unknown as { webkit?: NativeNotifyWebkitBridge };
  const handler = win.webkit?.messageHandlers?.dawnNotify;
  if (!handler) return false;
  try {
    handler.postMessage(payload);
    return true;
  } catch {
    return false;
  }
}

export function requestNativeNotifyStatus(): boolean {
  return postNativeNotify({ action: "get_status" });
}

export function requestNativeNotifyPermission(): boolean {
  return postNativeNotify({ action: "request_permission" });
}

export function openNativeNotifySettings(): boolean {
  return postNativeNotify({ action: "open_settings" });
}

export function sendNativeTestReminder(settings: ReminderSettings): boolean {
  return postNativeNotify({
    action: "test",
    sound: settings.sound,
    leadMinutes: settings.leadMinutes,
  });
}

export function syncNativeReminders(
  items: ScheduledReminderItem[],
  settings: ReminderSettings
): boolean {
  return postNativeNotify({
    action: "sync",
    enabled: settings.enabled,
    sound: settings.sound,
    leadMinutes: settings.leadMinutes,
    items: items.map((item) => ({
      id: item.id,
      taskId: item.taskId,
      title: item.title,
      subtitle: item.subtitle,
      body: item.body,
      fireAtMs: item.fireAtMs,
    })),
  });
}

export function getBrowserNotifyStatus(): NotifyPermissionStatus {
  if (typeof window === "undefined" || typeof Notification === "undefined") {
    return "unsupported";
  }
  switch (Notification.permission) {
    case "granted":
      return "authorized";
    case "denied":
      return "denied";
    default:
      return "notDetermined";
  }
}

export async function requestBrowserNotifyPermission(): Promise<NotifyPermissionStatus> {
  if (typeof window === "undefined" || typeof Notification === "undefined") {
    return "unsupported";
  }
  try {
    const res = await Notification.requestPermission();
    if (res === "granted") return "authorized";
    if (res === "denied") return "denied";
    return "notDetermined";
  } catch {
    return getBrowserNotifyStatus();
  }
}

export function fireBrowserNotification(
  title: string,
  body: string,
  onClick?: () => void
): boolean {
  if (typeof window === "undefined" || typeof Notification === "undefined") {
    return false;
  }
  if (Notification.permission !== "granted") return false;
  try {
    const n = new Notification(title, {
      body,
      icon: "/icons/icon-192.png",
    });
    if (onClick) {
      n.onclick = () => {
        window.focus();
        onClick();
        n.close();
      };
    }
    return true;
  } catch {
    return false;
  }
}

function loadFiredBrowserKeys(): Record<string, number> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(BROWSER_FIRED_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, number>;
    const cutoff = Date.now() - 3 * 24 * 60 * 60 * 1000;
    const cleaned: Record<string, number> = {};
    for (const [k, ts] of Object.entries(parsed)) {
      if (typeof ts === "number" && ts >= cutoff) cleaned[k] = ts;
    }
    return cleaned;
  } catch {
    return {};
  }
}

export function hasBrowserReminderFired(key: string): boolean {
  const map = loadFiredBrowserKeys();
  return Boolean(map[key]);
}

export function markBrowserReminderFired(key: string): void {
  if (typeof window === "undefined") return;
  try {
    const map = loadFiredBrowserKeys();
    map[key] = Date.now();
    window.localStorage.setItem(BROWSER_FIRED_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore
  }
}

function formatDayPrefix(
  dateIso: string,
  todayDateStr: string,
  timezone: string
): string {
  const d = new Date(dateIso);
  if (Number.isNaN(d.getTime())) return "";
  const dateStr = new Intl.DateTimeFormat("sv-SE", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);

  const base = new Date(`${todayDateStr}T00:00:00+08:00`);
  const target = new Date(`${dateStr}T00:00:00+08:00`);
  if (!Number.isNaN(base.getTime()) && !Number.isNaN(target.getTime())) {
    const diff = Math.round((target.getTime() - base.getTime()) / 86400000);
    if (diff === 0) return "今日";
    if (diff === 1) return "明日";
    if (diff === 2) return "后日";
  }

  const parts = dateStr.split("-");
  if (parts.length === 3) {
    return `${Number(parts[1])}月${Number(parts[2])}日`;
  }
  return dateStr;
}

export function computeUpcomingReminders(params: {
  tasks: Task[];
  matters: Matter[];
  settings: ReminderSettings;
  serverDate: string;
  timezone?: string;
  nowMs?: number;
}): ScheduledReminderItem[] {
  const {
    tasks,
    matters,
    settings,
    serverDate,
    timezone = BEIJING_TIMEZONE,
    nowMs = Date.now(),
  } = params;

  const archivedMatterIds = new Set(
    matters.filter((m) => m.status === "archived").map((m) => m.id)
  );
  const matterTitleMap = new Map(matters.map((m) => [m.id, m.title]));

  const leadMs = settings.leadMinutes * 60_000;
  const results: ScheduledReminderItem[] = [];

  for (const task of tasks) {
    if (task.status === "done" || task.status === "archived") continue;
    if (!task.due_time) continue;
    if (task.matter_id && archivedMatterIds.has(task.matter_id)) continue;

    const dueMs = Date.parse(task.due_time);
    if (Number.isNaN(dueMs)) continue;
    // Skip tasks that have already started
    if (dueMs <= nowMs) continue;

    const fireAtMs = dueMs - leadMs;
    // Skip if reminder trigger time already passed more than 30s ago
    if (fireAtMs < nowMs - 30_000) continue;

    const dueTimeHM = formatTimeHM(task.due_time, timezone);
    const fireTimeHM = formatTimeHM(new Date(fireAtMs).toISOString(), timezone);
    const dueDayLabel = formatDayPrefix(task.due_time, serverDate, timezone);
    const matterTitle = task.matter_id
      ? matterTitleMap.get(task.matter_id) ?? null
      : null;

    const noteSnippet = task.note?.trim()
      ? task.note.trim().replace(/\s+/g, " ").slice(0, 60)
      : null;

    results.push({
      id: `${task.id}-${dueMs}-${settings.leadMinutes}`,
      taskId: task.id,
      matterId: task.matter_id,
      taskTitle: task.title,
      matterTitle,
      dueMs,
      fireAtMs,
      dueDayLabel,
      dueTimeHM,
      fireTimeHM,
      title: `${settings.leadMinutes} 分钟后 · ${task.title}`,
      subtitle: `${dueDayLabel} ${dueTimeHM} 开始${
        matterTitle ? ` · ${matterTitle}` : ""
      }`,
      body: noteSnippet || "点击打开 Dawn 查看日程详情",
    });
  }

  return results.sort((a, b) => a.fireAtMs - b.fireAtMs);
}
