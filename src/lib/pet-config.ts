import { BEIJING_TIMEZONE, getBeijingDateStr } from "@/lib/date";

export const VALID_PET_IDS = [
  "shiba_mochi",
  "orange_cat_mochi",
  "capybara_mochi",
] as const;

export type PetId = (typeof VALID_PET_IDS)[number];

export const VALID_ACCESSORY_IDS = [
  "none",
  "sprout",
  "sunglasses",
  "scarf",
  "coffee",
  "nightcap",
  "bowtie",
] as const;

export type PetAccessoryId = (typeof VALID_ACCESSORY_IDS)[number];

export const PET_UNLOCK_PRICES: Record<PetId, number> = {
  shiba_mochi: 0,
  orange_cat_mochi: 12,
  capybara_mochi: 28,
};

export const ACCESSORY_PRICES: Record<PetAccessoryId, number> = {
  none: 0,
  sprout: 0,
  sunglasses: 0,
  scarf: 0,
  coffee: 6,
  nightcap: 8,
  bowtie: 10,
};

export const DEFAULT_PET_NAMES: Record<PetId, string> = {
  shiba_mochi: "柴团子",
  orange_cat_mochi: "橘团子",
  capybara_mochi: "卡皮团子",
};

export const DEFAULT_EQUIPPED_ACCESSORIES: Record<PetId, PetAccessoryId> = {
  shiba_mochi: "none",
  orange_cat_mochi: "none",
  capybara_mochi: "none",
};

export const PET_PERSONALITY_PROMPTS: Record<PetId, string> = {
  shiba_mochi:
    "元气忠犬型小柴犬，热情捧场、仪式感拉满、温柔打气小能手，喜欢为主人每一次小小推进欢呼。",
  orange_cat_mochi:
    "傲娇慢热型焦糖橘猫，嘴硬心软、自带猫系松弛幽默与轻轻吐槽，爱晒太阳打盹，但在关键时刻很护着主人。",
  capybara_mochi:
    "佛系降温型温泉水豚，头顶永远稳稳顶着一颗小橘子，情绪极其稳定、语调舒缓从容，擅长在忙碌高压日给主人轻柔降温。",
};

export const LOCAL_FALLBACK_GREETINGS: Record<
  PetId,
  Record<"morning" | "afternoon" | "evening", string[]>
> = {
  shiba_mochi: {
    morning: [
      "早安！今天的晨光刚刚好，先挑一件轻松的开始吧~",
      "汪呜~ 伸个懒腰，陪你一起开启元气一天！",
    ],
    afternoon: [
      "午后阳光暖洋洋的，记得喝口水歇一分钟~",
      "慢慢来不着急，我就在卡片上沿陪着你呢！",
    ],
    evening: [
      "傍晚的风很温柔，今天已经推进不少啦，辛苦啦~",
      "夕阳色好配手账，我陪你把今日小闭环稳稳画圆！",
    ],
  },
  orange_cat_mochi: {
    morning: [
      "喵…起挺早嘛，先别急着忙，本喵刚占好晒太阳的位置。",
      "早安咯，顺手把最烦的那件先清掉，下午才好摸鱼呀。",
    ],
    afternoon: [
      "午后最适合眯一会儿了…你先忙，我替你守着这张白卡片。",
      "别一直盯着屏幕啦，喝口温水，顺便摸摸我充点电。",
    ],
    evening: [
      "天快黑咯，今天也算勉强及格吧…其实干得还不错啦。",
      "傍晚啦，剩下的收个尾就早点歇着，别熬太晚呀。",
    ],
  },
  capybara_mochi: {
    morning: [
      "早安，小橘子顶稳了，今天也一件一件慢慢来就好。",
      "晨光柔和，先深呼吸一口，不必赶路，节奏在你手里。",
    ],
    afternoon: [
      "午后微微泛暖，心急的事放缓半拍，反而更容易解开。",
      "稳住，头顶的小橘子还没掉，天塌不下来，先喝口水。",
    ],
    evening: [
      "傍晚降至，今天已经做得够好了，给紧绷的神经松松绑吧。",
      "泡完温泉般的松弛感送给你，剩下的留给明天的晨光就好。",
    ],
  },
};

export function isValidPetId(id: unknown): id is PetId {
  return typeof id === "string" && (VALID_PET_IDS as readonly string[]).includes(id);
}

export function isValidAccessoryId(id: unknown): id is PetAccessoryId {
  return (
    typeof id === "string" &&
    (VALID_ACCESSORY_IDS as readonly string[]).includes(id)
  );
}

/**
 * Compute ISO 8601 week key ("2026-W52"), Chinese readable range ("12月21日 - 12月27日"),
 * and Beijing-timezone ISO boundaries [startIso, endIso] for the current week (Mon - Sun).
 */
export function getBeijingIsoWeekInfo(now = new Date()): {
  periodKey: string;
  periodLabel: string;
  weekTitle: string;
  startIso: string;
  endIso: string;
  startDateStr: string;
  endDateStr: string;
} {
  const todayStr = getBeijingDateStr(now); // YYYY-MM-DD in Asia/Shanghai
  const [y, m, d] = todayStr.split("-").map(Number);

  // Use UTC noon arithmetic on the Beijing civil date to avoid DST/TZ drift
  const utcDate = new Date(Date.UTC(y, m - 1, d));
  const dayNum = utcDate.getUTCDay() || 7; // Mon=1 .. Sun=7

  // Monday & Sunday of current ISO week
  const monday = new Date(utcDate);
  monday.setUTCDate(utcDate.getUTCDate() - (dayNum - 1));
  const sunday = new Date(monday);
  sunday.setUTCDate(monday.getUTCDate() + 6);

  // ISO week-year & week number (Thursday determines ISO year)
  const thursday = new Date(monday);
  thursday.setUTCDate(monday.getUTCDate() + 3);
  const isoYear = thursday.getUTCFullYear();
  const jan1 = new Date(Date.UTC(isoYear, 0, 1));
  const weekNo = Math.ceil(
    ((thursday.getTime() - jan1.getTime()) / 86400000 + 1) / 7
  );

  const pad = (n: number) => String(n).padStart(2, "0");
  const fmtYmd = (dt: Date) =>
    `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
  const fmtZh = (dt: Date) =>
    `${dt.getUTCMonth() + 1}月${dt.getUTCDate()}日`;

  const startDateStr = fmtYmd(monday);
  const endDateStr = fmtYmd(sunday);

  return {
    periodKey: `${isoYear}-W${pad(weekNo)}`,
    periodLabel: `${fmtZh(monday)} - ${fmtZh(sunday)}`,
    weekTitle: `${isoYear}年第${weekNo}周`,
    startIso: `${startDateStr}T00:00:00.000+08:00`,
    endIso: `${endDateStr}T23:59:59.999+08:00`,
    startDateStr,
    endDateStr,
  };
}

export function getYesterdayBeijingDateStr(now = new Date()): string {
  const yest = new Date(now.getTime() - 86400000);
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: BEIJING_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(yest);
}
