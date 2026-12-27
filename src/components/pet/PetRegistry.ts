import type { PetAccessoryMeta, PetDefinition } from "./types";

export const PET_ACCESSORIES: PetAccessoryMeta[] = [
  { id: "none", label: "素颜" },
  { id: "sprout", label: "小发芽" },
  { id: "sunglasses", label: "小墨镜" },
  { id: "scarf", label: "小围巾" },
];

export const UPCOMING_PET_PREVIEWS = [
  { id: "orange_cat", name: "暖橘团子猫", status: "敬请期待" },
  { id: "capybara", name: "佛系水豚君", status: "敬请期待" },
  { id: "morning_duck", name: "晨光小黄鸭", status: "敬请期待" },
] as const;

export const PET_REGISTRY: Record<string, PetDefinition> = {
  shiba_mochi: {
    id: "shiba_mochi",
    name: "晨光团子柴犬",
    shortName: "团子柴",
    tagline: "软绵绵的晨光小柴，陪你把每一件小事安稳收工",
    accentColor: "#E5A24B",
    defaultFacing: "right",
    visibleBottomRatio: 0.8,
    sprites: {
      idle: "/pets/shiba-mochi/idle.png",
      snoozing: "/pets/shiba-mochi/snoozing.png",
      celebrating: "/pets/shiba-mochi/celebrating.png",
      listening: "/pets/shiba-mochi/listening.png",
    },
    accessoryAnchors: {
      idle: {
        sprout: { left: 58, top: 26 },
        sunglasses: { left: 63, top: 43 },
        scarf: { left: 59, top: 63 },
      },
      celebrating: {
        sprout: { left: 47, top: 18 },
        sunglasses: { left: 45, top: 32 },
        scarf: { left: 46, top: 48 },
      },
      listening: {
        sprout: { left: 41, top: 24 },
        sunglasses: { left: 39, top: 43 },
        scarf: { left: 42, top: 60 },
      },
    },
    supportedAccessories: ["none", "sprout", "sunglasses", "scarf"],
    lines: {
      morning: [
        "早安！今天的晨光刚刚好，先挑一件轻松的开始吧~",
        "汪呜~ 伸个懒腰，陪你一起开启元气一天！",
        "晒着太阳等你呢，按 ⌘K 随时丢给我记下哦",
      ],
      afternoon: [
        "午后阳光暖洋洋的，记得喝口水歇一分钟~",
        "慢慢来不着急，我就在卡片上沿陪着你",
        "有点犯困的话，摸摸我充点电吧~",
      ],
      evening: [
        "傍晚的风很温柔，今天已经推进不少啦！",
        "辛苦啦，把剩下的收个尾就好好放松吧~",
        "夕阳色好配手账，我陪你把今日小闭环画圆",
      ],
      lateNight: [
        "夜深了，早点休息哦~",
        "已经很晚啦，剩下的事交给明天的晨光吧~",
      ],
      celebrate: [
        "太棒啦！奖励自己一颗小饼干，我先替你吃啦~",
        "耶！又搞定一件，给你摇摇小尾巴！",
        "咔嚓咔嚓~ 这颗小饼干真香，继续保持节奏！",
        "漂亮！离今天稳稳收工又近了一步~",
      ],
      petted: [
        "嘿嘿，再多摸一下下~",
        "被顺毛了，好舒服呀~",
        "呜噜噜… 心情瞬间变亮了！",
        "贴贴！祝你今天顺顺利利~",
      ],
      easterEgg: [
        "呀！太痒啦，团子要翻跟头啦——",
        "被你发现隐藏技了！给你表演一个糯米打滚~",
      ],
      pickedUp: [
        "哎呀呀，被拎起来拉长啦~",
        "悬空啦！轻一点放我回卡片上哦~",
      ],
      listening: ["竖起耳朵认真听着呢…"],
      snoozing: ["去角落眯一会儿，有事双击叫醒我哦… zZz"],
    },
  },
};

export const DEFAULT_PET_ID = "shiba_mochi";

export function getPetDefinition(id?: string): PetDefinition {
  if (id && PET_REGISTRY[id]) {
    return PET_REGISTRY[id];
  }
  return PET_REGISTRY[DEFAULT_PET_ID];
}

export function pickRandomLine(lines: string[]): string {
  if (lines.length === 0) return "";
  return lines[Math.floor(Math.random() * lines.length)];
}
