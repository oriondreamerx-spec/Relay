import { BEIJING_TIMEZONE, getBeijingHour } from "@/lib/date";

export type LightMood = "morning" | "afternoon" | "evening";

export type MorandiKey = "sage" | "apricot" | "blue" | "lavender" | "terra";

export const MORANDI: Record<MorandiKey, { color: string; bg: string }> = {
  sage: { color: "#6B7C6E", bg: "#EEF3EF" },
  apricot: { color: "#E5A24B", bg: "#FDF4E6" },
  blue: { color: "#6286A8", bg: "#EEF4FA" },
  lavender: { color: "#8B7AA8", bg: "#F4F0F9" },
  terra: { color: "#D46A43", bg: "#FBEFE9" },
};

const MORANDI_KEYS: MorandiKey[] = [
  "blue",
  "sage",
  "apricot",
  "lavender",
  "terra",
];

export function pickMorandi(seed: string): { color: string; bg: string } {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return MORANDI[MORANDI_KEYS[hash % MORANDI_KEYS.length]];
}

export function getDefaultLightMood(): LightMood {
  const h = getBeijingHour();
  if (h >= 5 && h < 12) return "morning";
  if (h >= 12 && h < 18) return "afternoon";
  return "evening";
}

const WEEKDAY_MAP: Record<string, string> = {
  Sun: "周日",
  Mon: "周一",
  Tue: "周二",
  Wed: "周三",
  Thu: "周四",
  Fri: "周五",
  Sat: "周六",
};

export function getGreetingText(mood: LightMood, serverDate: string): {
  greeting: string;
  dateLabel: string;
} {
  const d = new Date(`${serverDate}T12:00:00+08:00`);
  let wd = "今日";
  let dateLabel = serverDate;
  if (!Number.isNaN(d.getTime())) {
    const shortWd = new Intl.DateTimeFormat("en-US", {
      timeZone: BEIJING_TIMEZONE,
      weekday: "short",
    }).format(d);
    wd = WEEKDAY_MAP[shortWd] ?? "今日";
    const parts = new Intl.DateTimeFormat("zh-CN", {
      timeZone: BEIJING_TIMEZONE,
      month: "numeric",
      day: "numeric",
    }).formatToParts(d);
    const m = parts.find((p) => p.type === "month")?.value;
    const day = parts.find((p) => p.type === "day")?.value;
    if (m && day) dateLabel = `${m}月${day}日`;
  }

  const prefix =
    mood === "morning" ? "早安" : mood === "afternoon" ? "午安" : "傍晚好";

  return {
    greeting: `${prefix}，${wd}`,
    dateLabel,
  };
}

export function getCountdownText(dueTime: string | null): string | null {
  if (!dueTime) return null;
  const target = new Date(dueTime).getTime();
  if (Number.isNaN(target)) return null;
  const diffMin = Math.round((target - Date.now()) / 60000);
  if (diffMin <= 0) return null;
  if (diffMin < 60) return `${diffMin}m`;
  const h = Math.floor(diffMin / 60);
  const m = diffMin % 60;
  if (h >= 24) return null;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

export function burstSparkles(clientX: number, clientY: number) {
  if (typeof document === "undefined" || (!clientX && !clientY)) return;
  const colors = ["#6B7C6E", "#E5A24B", "#D46A43", "#8FA393"];
  for (let i = 0; i < 8; i++) {
    const dot = document.createElement("span");
    dot.className = "sparkle-dot";
    const angle = (Math.PI * 2 * i) / 8 + (Math.random() - 0.5) * 0.35;
    const dist = 18 + Math.random() * 18;
    dot.style.left = `${clientX}px`;
    dot.style.top = `${clientY}px`;
    dot.style.backgroundColor = colors[i % colors.length];
    dot.style.setProperty("--dx", `${Math.cos(angle) * dist}px`);
    dot.style.setProperty("--dy", `${Math.sin(angle) * dist}px`);
    document.body.appendChild(dot);
    setTimeout(() => dot.remove(), 680);
  }
}

export interface DewdropColor {
  dot: string;
  halo: string;
  sub: string;
}

/** 全局事项画廊 6 色清透微光露珠色池（按顺序轮换，避免相邻撞色） */
export const DEWDROP_PALETTE: DewdropColor[] = [
  { dot: "#FF7A59", halo: "rgba(255, 122, 89, 0.20)", sub: "#F7B4A2" }, // 1. 珊瑚橘
  { dot: "#3B9EFF", halo: "rgba(59, 158, 255, 0.20)", sub: "#9FD0FA" }, // 2. 晴空蓝
  { dot: "#2BB67D", halo: "rgba(43, 182, 125, 0.20)", sub: "#94DBBE" }, // 3. 薄荷翠
  { dot: "#8B7CF6", halo: "rgba(139, 124, 246, 0.20)", sub: "#C5BDFA" }, // 4. 鸢尾紫
  { dot: "#F5A623", halo: "rgba(245, 166, 35, 0.22)", sub: "#F9D28C" }, // 5. 晨琥珀
  { dot: "#F06A98", halo: "rgba(240, 106, 152, 0.20)", sub: "#F7B2CA" }, // 6. 蔷薇粉
];

export function getDewdropColor(index: number): DewdropColor {
  const safe = ((index % DEWDROP_PALETTE.length) + DEWDROP_PALETTE.length) % DEWDROP_PALETTE.length;
  return DEWDROP_PALETTE[safe];
}

export function getInitial(name?: string | null): string {
  const clean = (name || "").trim();
  return clean ? clean[0] : "协";
}
