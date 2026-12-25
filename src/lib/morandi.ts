export type LightMood = "morning" | "afternoon" | "evening";

export type MorandiKey = "sage" | "apricot" | "blue" | "lavender" | "terra";

export const MORANDI: Record<MorandiKey, { color: string; bg: string }> = {
  sage: { color: "#5A8F7B", bg: "#EEF6F2" },
  apricot: { color: "#D9824C", bg: "#FDF2EA" },
  blue: { color: "#5B7FA6", bg: "#EEF4FA" },
  lavender: { color: "#8B7AA8", bg: "#F4F0F9" },
  terra: { color: "#C65D4B", bg: "#FCEEEB" },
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
  const h = new Date().getHours();
  if (h >= 5 && h < 12) return "morning";
  if (h >= 12 && h < 18) return "afternoon";
  return "evening";
}

export function getGreetingText(mood: LightMood, serverDate: string): {
  greeting: string;
  dateLabel: string;
} {
  const d = new Date(`${serverDate}T12:00:00+08:00`);
  const weekdays = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
  const wd = Number.isNaN(d.getTime()) ? "今日" : weekdays[d.getDay()];
  const month = Number.isNaN(d.getTime()) ? "" : `${d.getMonth() + 1}月`;
  const day = Number.isNaN(d.getTime()) ? serverDate : `${d.getDate()}日`;

  const prefix =
    mood === "morning" ? "早安" : mood === "afternoon" ? "午安" : "傍晚好";

  return {
    greeting: `${prefix}，${wd}`,
    dateLabel: `${month}${day}`,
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
  const colors = ["#5A8F7B", "#D9824C", "#E6B86A", "#8AB49F"];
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

export function getInitial(name?: string | null): string {
  const clean = (name || "").trim();
  return clean ? clean[0] : "协";
}
