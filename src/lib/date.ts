export const BEIJING_TIMEZONE = "Asia/Shanghai";

export function getTimezone(): string {
  return process.env.APP_TIMEZONE || BEIJING_TIMEZONE;
}

const WEEKDAYS_ZH = ["日", "一", "二", "三", "四", "五", "六"];

export function getBeijingDateStr(date = new Date()): string {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: BEIJING_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export function getBeijingHour(date = new Date()): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: BEIJING_TIMEZONE,
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const hourStr = parts.find((p) => p.type === "hour")?.value;
  const parsed = Number(hourStr);
  return Number.isNaN(parsed) ? (date.getUTCHours() + 8) % 24 : parsed % 24;
}

export function getNowContext(date = new Date()) {
  const tz = getTimezone();

  const formatter = new Intl.DateTimeFormat("sv-SE", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });

  const parts = formatter.formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value || "00";

  const year = get("year");
  const month = get("month");
  const day = get("day");
  const hour = get("hour");
  const minute = get("minute");
  const second = get("second");

  const todayDateStr = `${year}-${month}-${day}`;
  const currentDatetime = `${todayDateStr} ${hour}:${minute}:${second}`;

  // Calculate weekday in target timezone
  const weekdayFormatter = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    weekday: "short",
  });
  const shortDay = weekdayFormatter.format(date);
  const map: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  const weekday = WEEKDAYS_ZH[map[shortDay] ?? date.getDay()];

  return {
    currentDatetime,
    todayDateStr,
    monthDayStr: `${month}/${day}`,
    weekday,
    timezone: tz,
  };
}

export function calcDaysSince(isoOrDateStr: string | null | undefined): number {
  if (!isoOrDateStr) return 0;
  const trimmed = isoOrDateStr.trim();
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
    ? `${trimmed}T00:00:00+08:00`
    : trimmed;
  const target = new Date(normalized);
  if (Number.isNaN(target.getTime())) return 0;
  const diffMs = Date.now() - target.getTime();
  return Math.max(0, Math.floor(diffMs / (1000 * 60 * 60 * 24)));
}

export function isSameDayInTimezone(
  isoStr: string | null | undefined,
  dateStr: string,
  tz = BEIJING_TIMEZONE
): boolean {
  if (!isoStr) return false;
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return false;
  const formatted = new Intl.DateTimeFormat("sv-SE", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
  return formatted === dateStr;
}

export function formatTimeHM(
  isoStr: string | null | undefined,
  tz = BEIJING_TIMEZONE
): string {
  if (!isoStr) return "";
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: tz,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(d);
}

export function formatLogTimestamp(
  isoStr: string,
  tz = BEIJING_TIMEZONE
): string {
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return "";
  const parts = new Intl.DateTimeFormat("sv-SE", {
    timeZone: tz,
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value || "00";
  return `${get("month")}/${get("day")} ${get("hour")}:${get("minute")}`;
}

export function formatShortDateTime(
  isoStr: string,
  tz = BEIJING_TIMEZONE
): string {
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return "";
  const now = new Date();
  const fmtDay = (dt: Date) =>
    new Intl.DateTimeFormat("sv-SE", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(dt);
  const targetDay = fmtDay(d);
  const todayDay = fmtDay(now);
  const yesterday = new Date(now.getTime() - 86400000);
  const hm = formatTimeHM(isoStr, tz);
  if (targetDay === todayDay) return `今天 ${hm}`;
  if (targetDay === fmtDay(yesterday)) return `昨天 ${hm}`;
  return formatLogTimestamp(isoStr, tz);
}
