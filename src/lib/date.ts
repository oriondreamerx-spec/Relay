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

/**
 * Format a scheduled task's leading date/time phrase for the Overview greeting,
 * accurately distinguishing 今日 / 明日 / other dates without ever showing
 * "今日 12月26日" when the schedule is actually tomorrow.
 */
export function formatScheduleOverviewPhrase(
  dueTime: string | null | undefined,
  dueTimeLabel: string | null | undefined,
  serverDate: string,
  tz = BEIJING_TIMEZONE
): string | null {
  const rawLabel = (dueTimeLabel || "").trim();
  const baseDate = new Date(`${serverDate}T00:00:00+08:00`);
  const validBase = !Number.isNaN(baseDate.getTime());

  const diffDaysFromYMD = (targetYmd: string): number | null => {
    if (!validBase) return null;
    const targetDate = new Date(`${targetYmd}T00:00:00+08:00`);
    if (Number.isNaN(targetDate.getTime())) return null;
    return Math.round((targetDate.getTime() - baseDate.getTime()) / 86400000);
  };

  let dayDiff: number | null = null;
  let targetMonthDay: string | null = null;
  let fallbackHM = "";

  if (dueTime) {
    const d = new Date(dueTime);
    if (!Number.isNaN(d.getTime())) {
      const targetYmd = new Intl.DateTimeFormat("sv-SE", {
        timeZone: tz,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(d);
      dayDiff = diffDaysFromYMD(targetYmd);
      const parts = new Intl.DateTimeFormat("zh-CN", {
        timeZone: tz,
        month: "numeric",
        day: "numeric",
      }).formatToParts(d);
      const m = parts.find((p) => p.type === "month")?.value;
      const day = parts.find((p) => p.type === "day")?.value;
      if (m && day) targetMonthDay = `${m}月${day}日`;
      fallbackHM = formatTimeHM(dueTime, tz);
    }
  }

  // If dueTime wasn't available or parseable, try inferring from dueTimeLabel
  if (dayDiff === null && rawLabel) {
    if (/^(今日|今天)/.test(rawLabel)) {
      dayDiff = 0;
    } else if (/^(明日|明天)/.test(rawLabel)) {
      dayDiff = 1;
    } else if (/^(后日|后天)/.test(rawLabel)) {
      dayDiff = 2;
    } else if (validBase) {
      const mdMatch = rawLabel.match(/^(\d{1,2})月(\d{1,2})[日号]/);
      if (mdMatch) {
        const year = Number(serverDate.slice(0, 4));
        const m = String(Number(mdMatch[1])).padStart(2, "0");
        const day = String(Number(mdMatch[2])).padStart(2, "0");
        let diff = diffDaysFromYMD(`${year}-${m}-${day}`);
        // Handle year rollover (e.g. Dec 31 -> Jan 1)
        if (diff !== null && diff < -180) {
          diff = diffDaysFromYMD(`${year + 1}-${m}-${day}`);
        }
        dayDiff = diff;
        targetMonthDay = `${Number(mdMatch[1])}月${Number(mdMatch[2])}日`;
      }
    }
  }

  const timePart = rawLabel || fallbackHM;
  if (!timePart) return null;

  // Strip redundant leading day words from label when we supply our own day prefix
  const stripLeadingDayWord = (s: string) =>
    s.replace(/^(今日|今天|明日|明天|后日|后天)\s*/, "").trim();

  if (dayDiff === 0) {
    const cleaned = stripLeadingDayWord(timePart);
    return cleaned ? `今日 ${cleaned}` : "今日";
  }

  if (dayDiff === 1) {
    let cleaned = stripLeadingDayWord(timePart);
    // Avoid "明日 12月26日 10:00" if we can cleanly show "明日 10:00", or "明日（12月26日）" if no time
    if (targetMonthDay && cleaned.startsWith(targetMonthDay)) {
      const rest = cleaned.slice(targetMonthDay.length).trim();
      cleaned = rest || targetMonthDay;
    }
    return cleaned ? `明日 ${cleaned}` : "明日";
  }

  if (dayDiff === 2) {
    const cleaned = stripLeadingDayWord(timePart);
    return cleaned ? `后日 ${cleaned}` : "后日";
  }

  // Other dates (past or >2 days away): don't force "今日"
  if (targetMonthDay && !timePart.includes(targetMonthDay)) {
    return `${targetMonthDay} ${stripLeadingDayWord(timePart)}`.trim();
  }
  return timePart;
}

/**
 * Ultra-compact time hint for matter gallery cards & drawer subtasks.
 * e.g. "今日 16:00", "明日 10:00", "12/28 14:00", or fallback to due_time_label.
 */
export function formatCompactTaskTime(
  dueTime: string | null | undefined,
  dueTimeLabel: string | null | undefined,
  serverDate: string,
  tz = BEIJING_TIMEZONE
): string | null {
  if (dueTime) {
    const d = new Date(dueTime);
    if (!Number.isNaN(d.getTime())) {
      const targetYmd = new Intl.DateTimeFormat("sv-SE", {
        timeZone: tz,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(d);
      const hm = formatTimeHM(dueTime, tz);
      const base = new Date(`${serverDate}T00:00:00+08:00`);
      const target = new Date(`${targetYmd}T00:00:00+08:00`);
      if (!Number.isNaN(base.getTime()) && !Number.isNaN(target.getTime())) {
        const diff = Math.round((target.getTime() - base.getTime()) / 86400000);
        if (diff === 0) return `今日 ${hm}`;
        if (diff === 1) return `明日 ${hm}`;
        if (diff === 2) return `后日 ${hm}`;
      }
      const parts = new Intl.DateTimeFormat("sv-SE", {
        timeZone: tz,
        month: "2-digit",
        day: "2-digit",
      }).formatToParts(d);
      const m = parts.find((p) => p.type === "month")?.value || "";
      const day = parts.find((p) => p.type === "day")?.value || "";
      return m && day ? `${Number(m)}/${Number(day)} ${hm}` : hm;
    }
  }
  const raw = (dueTimeLabel || "").trim();
  return raw || null;
}
