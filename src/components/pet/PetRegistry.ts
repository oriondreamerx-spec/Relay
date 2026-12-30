import {
  ACCESSORY_PRICES,
  PET_UNLOCK_PRICES,
  type PetAccessoryId,
  type PetId,
} from "@/lib/pet-config";
import type { PetAccessoryMeta, PetDefinition } from "./types";

export const PET_ACCESSORIES: PetAccessoryMeta[] = [
  { id: "none", label: "素颜", price: ACCESSORY_PRICES.none },
  { id: "sprout", label: "小发芽", price: ACCESSORY_PRICES.sprout },
  { id: "sunglasses", label: "小墨镜", price: ACCESSORY_PRICES.sunglasses },
  { id: "scarf", label: "小围巾", price: ACCESSORY_PRICES.scarf },
  { id: "coffee", label: "手冲咖啡", price: ACCESSORY_PRICES.coffee },
  { id: "nightcap", label: "晚安睡帽", price: ACCESSORY_PRICES.nightcap },
  { id: "bowtie", label: "红领结", price: ACCESSORY_PRICES.bowtie },
];

const ALL_ACCESSORIES: PetAccessoryId[] = [
  "none",
  "sprout",
  "sunglasses",
  "scarf",
  "coffee",
  "nightcap",
  "bowtie",
];

export const PET_ORDER: PetId[] = [
  "shiba_mochi",
  "orange_cat_mochi",
  "capybara_mochi",
];

export const PET_REGISTRY: Record<PetId, PetDefinition> = {
  shiba_mochi: {
    id: "shiba_mochi",
    defaultName: "柴团子",
    speciesLabel: "晨光柴犬",
    personalityTag: "元气忠犬型",
    tagline: "热情捧场、仪式感拉满的打气小能手，陪你把每件小事稳稳收工",
    unlockPrice: PET_UNLOCK_PRICES.shiba_mochi,
    accentColor: "#E5A24B",
    defaultFacing: "right",
    visibleBottomRatio: 0.91,
    sprites: {
      idle: "/pets/shiba-mochi/idle.png",
      snoozing: "/pets/shiba-mochi/snoozing.png",
      celebrating: "/pets/shiba-mochi/celebrating.png",
      listening: "/pets/shiba-mochi/listening.png",
    },
    physics: {
      breatheDuration: 3.2,
      jumpHeight: -22,
      walkSpeedFactor: 1.05,
      roamIntervalMs: 8500,
      autoSnoozeChance: 0.14,
      easterEggClicks: 5,
    },
    accessoryAnchors: {
      idle: {
        sprout: { left: 61, top: 40, rotate: -3 },
        sunglasses: { left: 66, top: 53.5, rotate: -3 },
        scarf: { left: 64, top: 72, rotate: -2 },
        coffee: { left: 86, top: 82 },
        nightcap: { left: 60, top: 41, rotate: -6 },
        bowtie: { left: 66, top: 71, rotate: -2 },
      },
      celebrating: {
        sprout: { left: 47, top: 21, rotate: 4 },
        sunglasses: { left: 45, top: 35, rotate: 6 },
        scarf: { left: 44, top: 52, rotate: 4 },
        coffee: { left: 19, top: 44 },
        nightcap: { left: 47, top: 22, rotate: 4 },
        bowtie: { left: 44, top: 51, rotate: 5 },
      },
      listening: {
        sprout: { left: 34, top: 39, rotate: -10 },
        sunglasses: { left: 36.5, top: 56.5, rotate: -14 },
        scarf: { left: 42, top: 73, rotate: -6 },
        coffee: { left: 15, top: 83 },
        nightcap: { left: 34, top: 40, rotate: -12 },
        bowtie: { left: 41, top: 72, rotate: -8 },
      },
    },
    supportedAccessories: ALL_ACCESSORIES,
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
        "太棒啦！奖励一颗晨星零食，我先替你欢呼~",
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
        "呀！太痒啦，柴团子要开心翻跟头啦——",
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

  orange_cat_mochi: {
    id: "orange_cat_mochi",
    defaultName: "橘团子",
    speciesLabel: "焦糖橘猫",
    personalityTag: "傲娇慢热型",
    tagline: "嘴硬心软的松弛感小橘猫，爱在白卡片上晒太阳打盹，关键时刻很护着你",
    unlockPrice: PET_UNLOCK_PRICES.orange_cat_mochi,
    accentColor: "#D46A43",
    defaultFacing: "right",
    visibleBottomRatio: 0.91,
    sprites: {
      idle: "/pets/orange-cat-mochi/idle.png",
      snoozing: "/pets/orange-cat-mochi/snoozing.png",
      celebrating: "/pets/orange-cat-mochi/celebrating.png",
      listening: "/pets/orange-cat-mochi/listening.png",
    },
    physics: {
      breatheDuration: 3.6,
      jumpHeight: -18,
      walkSpeedFactor: 0.78,
      roamIntervalMs: 11200,
      autoSnoozeChance: 0.48,
      easterEggClicks: 4,
    },
    accessoryAnchors: {
      idle: {
        sprout: { left: 59, top: 41, rotate: -3 },
        sunglasses: { left: 62.5, top: 55, rotate: -5 },
        scarf: { left: 62, top: 72, rotate: -2 },
        coffee: { left: 86, top: 82 },
        nightcap: { left: 58, top: 42, rotate: -6 },
        bowtie: { left: 63, top: 71, rotate: -2 },
      },
      celebrating: {
        sprout: { left: 46, top: 22, rotate: 4 },
        sunglasses: { left: 44, top: 36, rotate: 6 },
        scarf: { left: 44, top: 53, rotate: 4 },
        coffee: { left: 19, top: 44 },
        nightcap: { left: 46, top: 23, rotate: 4 },
        bowtie: { left: 44, top: 52, rotate: 4 },
      },
      listening: {
        sprout: { left: 34, top: 41, rotate: -10 },
        sunglasses: { left: 36.5, top: 57.2, rotate: -15 },
        scarf: { left: 42, top: 73, rotate: -6 },
        coffee: { left: 14, top: 83 },
        nightcap: { left: 34, top: 42, rotate: -12 },
        bowtie: { left: 41, top: 72, rotate: -8 },
      },
    },
    supportedAccessories: ALL_ACCESSORIES,
    lines: {
      morning: [
        "喵…起挺早嘛，先别急，本喵刚占好晒太阳的位置。",
        "早安咯，先把最烦的那件清掉，下午才好安心摸鱼呀。",
      ],
      afternoon: [
        "午后最适合眯一会儿了…你先忙，我帮你看着这张卡片。",
        "哼，别老盯着屏幕啦，喝口温水再继续。",
      ],
      evening: [
        "天快黑咯，今天也算勉强及格吧…其实干得还不错啦。",
        "傍晚啦，收个尾就早点歇着，本喵可不陪你熬夜。",
      ],
      lateNight: [
        "喂，都这么晚了还不睡？本喵眼睛都要睁不开啦…",
        "夜深了，早点休息哦，明天的事明天再说。",
      ],
      celebrate: [
        "勉勉强强夸你一句吧——干得漂亮，零食我收下咯！",
        "喵呜！居然真搞定了，本喵大发慈悲给你鼓个掌~",
        "这颗零食闻起来不错嘛，再接再厉哦。",
      ],
      petted: [
        "哼，只能摸两下哦…下不为例。",
        "呼噜呼噜…才、才不是因为舒服才发出声音的！",
        "手还挺暖和的嘛，那就准你多顺一会儿毛。",
      ],
      easterEgg: [
        "好了好了，毛都要撸秃了…不过看在你这么努力的份上准你再摸一下！",
        "喵呀！别一直戳我肚皮啦——真是拿你没办法。",
      ],
      pickedUp: [
        "喂喂！放本喵下来，形象都要没啦！",
        "拎、拎猫后颈犯规啊！轻点放我回去~",
      ],
      listening: ["耳朵动了一下…姑且听听你要记什么。"],
      snoozing: ["别吵，本喵进入省电打盹模式了… zZz"],
    },
  },

  capybara_mochi: {
    id: "capybara_mochi",
    defaultName: "卡皮团子",
    speciesLabel: "温泉水豚",
    personalityTag: "佛系降温型",
    tagline: "情绪极其稳定的慢哲学大师，头顶稳稳顶着小橘子，专治高压忙碌日",
    unlockPrice: PET_UNLOCK_PRICES.capybara_mochi,
    accentColor: "#6B7C6E",
    defaultFacing: "left",
    visibleBottomRatio: 0.91,
    sprites: {
      idle: "/pets/capybara-mochi/idle.png",
      snoozing: "/pets/capybara-mochi/snoozing.png",
      celebrating: "/pets/capybara-mochi/celebrating.png",
      listening: "/pets/capybara-mochi/listening.png",
    },
    physics: {
      breatheDuration: 4.4,
      jumpHeight: -14,
      walkSpeedFactor: 0.55,
      roamIntervalMs: 13500,
      autoSnoozeChance: 0.32,
      easterEggClicks: 4,
    },
    accessoryAnchors: {
      // Head accessories offset beside the ear so they NEVER cover the iconic tangerine!
      idle: {
        sprout: { left: 57, top: 37, rotate: 14 },
        sunglasses: { left: 39.5, top: 49.5, rotate: 0, scale: 1.08 },
        scarf: { left: 41, top: 70 },
        coffee: { left: 16, top: 82 },
        nightcap: { left: 58, top: 39, rotate: 16 },
        bowtie: { left: 40, top: 68 },
      },
      celebrating: {
        sprout: { left: 61, top: 30, rotate: 14 },
        sunglasses: { left: 47, top: 40, rotate: 0, scale: 1.05 },
        scarf: { left: 47, top: 59 },
        coffee: { left: 82, top: 58 },
        nightcap: { left: 61, top: 32, rotate: 16 },
        bowtie: { left: 47, top: 57 },
      },
      listening: {
        sprout: { left: 57, top: 44, rotate: 14 },
        sunglasses: { left: 40, top: 56.5, rotate: 0, scale: 1.08 },
        scarf: { left: 41, top: 75 },
        coffee: { left: 14, top: 84 },
        nightcap: { left: 57, top: 46, rotate: 16 },
        bowtie: { left: 40, top: 73 },
      },
    },
    supportedAccessories: ALL_ACCESSORIES,
    lines: {
      morning: [
        "早安，小橘子顶稳了，今天也一件一件慢慢来就好。",
        "晨光温和，深呼吸一口，节奏一直都在你手里。",
      ],
      afternoon: [
        "午后微暖，越急的事越适合放缓半拍，自然就顺了。",
        "泡温泉般的心情分你一半，先喝口水歇歇肩。",
      ],
      evening: [
        "傍晚到了，今天已经推进得很稳，给自己松松绑吧。",
        "不慌不忙又是一天，剩下的交给明天的晨光就好。",
      ],
      lateNight: [
        "夜深啦，早点休息哦，小橘子也准备下班了。",
        "把念头放下，安心睡一觉，明天醒来都会更清晰。",
      ],
      celebrate: [
        "嗯，稳稳搞定。头顶的小橘子都开心得弹起来了。",
        "不疾不徐，又收工一件，收下这颗晨星零食~",
        "漂亮，平静而有力量的推进，最让人安心了。",
      ],
      petted: [
        "嗯…情绪很稳定，被你摸得更松弛了。",
        "慢慢摸，不着急，小橘子不会掉的。",
        "感受到了你的温度，送你一份淡淡的橘子香。",
      ],
      easterEgg: [
        "稳住，头顶的小橘子还没掉，天塌不下来。",
        "深呼吸…你看，不管戳多少下，卡皮团子都稳如泰山。",
      ],
      pickedUp: [
        "哦，升空了…视野还挺开阔，心情依然很平静。",
        "悬在半空也没关系，小橘子还在头顶就好。",
      ],
      listening: ["静静听着呢，你慢慢说…"],
      snoozing: ["去角落泡一会儿隐形温泉… zZz"],
    },
  },
};

export const DEFAULT_PET_ID: PetId = "shiba_mochi";

export function getPetDefinition(id?: string): PetDefinition {
  if (id && id in PET_REGISTRY) {
    return PET_REGISTRY[id as PetId];
  }
  return PET_REGISTRY[DEFAULT_PET_ID];
}

export function pickRandomLine(lines: string[]): string {
  if (lines.length === 0) return "";
  return lines[Math.floor(Math.random() * lines.length)];
}
