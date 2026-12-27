"use client";

import { useEffect } from "react";
import { motion, type TargetAndTransition } from "framer-motion";
import type { PetRenderProps, PetSpriteKey } from "./types";

function resolveSpriteKey(state: PetRenderProps["state"]): PetSpriteKey {
  switch (state) {
    case "snoozing":
      return "snoozing";
    case "celebrating":
    case "petted":
    case "easter_egg":
      return "celebrating";
    case "listening":
      return "listening";
    case "picked_up":
    case "walking":
    case "idle":
    default:
      return "idle";
  }
}

/**
 * 透明底插画贴图（Sprite）+ Framer Motion 物理果冻动效渲染器
 * - 通用配置式引擎：支持柴团子 / 橘团子 / 卡皮团子各自独立的呼吸周期、跳跃高度与饰品锚点
 * - 所有形变以 transformOrigin: 'bottom center' 为锚点
 * - 贴合透明底轮廓渲染淡金色晨光外光晕 + 柔和立体投影
 */
export function PetSpriteRenderer({
  pet,
  state,
  accessory,
  facing,
  lightMood,
  size = 104,
  celebrationTier = "normal",
}: PetRenderProps) {
  // Preload all 4 state sprites of active pet for zero-flicker transitions
  useEffect(() => {
    if (typeof window === "undefined") return;
    Object.values(pet.sprites).forEach((src) => {
      const img = new window.Image();
      img.src = src;
    });
  }, [pet.sprites]);

  const spriteKey = resolveSpriteKey(state);
  const spriteSrc = pet.sprites[spriteKey];

  const isSnoozing = state === "snoozing";
  const isWalking = state === "walking";
  const isCelebrating = state === "celebrating";
  const isListening = state === "listening";
  const isPickedUp = state === "picked_up";
  const isPetted = state === "petted";
  const isEasterEgg = state === "easter_egg";

  // Horizontal mirror flip on directional sprites (idle / walking / picked_up)
  const shouldFlip = spriteKey === "idle" && facing !== pet.defaultFacing;
  const directionScaleX = shouldFlip ? -1 : 1;

  const { breatheDuration, jumpHeight, walkSpeedFactor } = pet.physics;
  const walkStepDuration = Math.max(0.38, Math.min(0.68, 0.44 / walkSpeedFactor));

  // Jelly physics animation anchored at bottom center
  const jellyAnimate: TargetAndTransition = (() => {
    if (isSnoozing) {
      return {
        scaleY: [1, 1.022, 1],
        scaleX: [1, 0.986, 1],
        y: 0,
        rotate: 0,
        transition: {
          duration: breatheDuration + 1.0,
          repeat: Infinity,
          ease: "easeInOut",
        },
      };
    }
    if (isWalking) {
      return {
        y: [0, -7, 0],
        rotate: [-2.5, 2.5, -2.5],
        scaleX: [1, 0.96, 1.04, 1],
        scaleY: [1, 1.05, 0.95, 1],
        transition: {
          duration: walkStepDuration,
          repeat: Infinity,
          ease: "easeInOut",
        },
      };
    }
    if (isPetted) {
      return {
        scaleX: [1, 1.14, 0.94, 1],
        scaleY: [1, 0.86, 1.08, 1],
        y: [0, 3, -3, 0],
        rotate: [0, -2, 2, 0],
        transition: {
          duration: 0.72,
          ease: "easeOut",
        },
      };
    }
    if (isCelebrating) {
      return {
        y: [0, jumpHeight, 0],
        scaleX: [1, 0.92, 1.08, 1],
        scaleY: [1, 1.1, 0.92, 1],
        rotate: [-2, 2, -2],
        transition: {
          duration: pet.id === "capybara_mochi" ? 1.05 : 0.88,
          repeat: Infinity,
          ease: "easeInOut",
        },
      };
    }
    if (isEasterEgg) {
      // Capybara stays adorably zen while gently bouncing; shiba/cat do a playful wiggle/roll
      if (pet.id === "capybara_mochi") {
        return {
          y: [0, -10, 0, -6, 0],
          scaleX: [1, 1.07, 0.96, 1.04, 1],
          scaleY: [1, 0.93, 1.05, 0.97, 1],
          rotate: [-2, 2, -1, 0],
          transition: { duration: 1.0, ease: "easeInOut" },
        };
      }
      if (pet.id === "orange_cat_mochi") {
        return {
          y: [0, -12, 0],
          rotate: [0, -10, 10, -6, 0],
          scaleX: [1, 1.12, 0.94, 1],
          scaleY: [1, 0.88, 1.06, 1],
          transition: { duration: 0.85, ease: "easeOut" },
        };
      }
      return {
        rotate: [0, 360],
        y: [0, -18, 2, 0],
        scaleX: [1, 0.92, 1.1, 1],
        scaleY: [1, 1.08, 0.9, 1],
        transition: {
          duration: 0.92,
          ease: [0.34, 1.45, 0.64, 1],
        },
      };
    }
    if (isPickedUp) {
      return {
        scaleX: 0.9,
        scaleY: 1.12,
        y: -2,
        rotate: pet.id === "capybara_mochi" ? [-1, 1, -1] : [-2.5, 2.5, -2.5],
        transition: {
          rotate: { duration: 1.2, repeat: Infinity, ease: "easeInOut" },
          scaleX: { type: "spring", stiffness: 280, damping: 18 },
          scaleY: { type: "spring", stiffness: 280, damping: 18 },
        },
      };
    }
    if (isListening) {
      return {
        scaleY: [1, 1.024, 1],
        scaleX: [1, 0.985, 1],
        y: 0,
        rotate: 0,
        transition: {
          duration: Math.max(2.6, breatheDuration - 0.4),
          repeat: Infinity,
          ease: "easeInOut",
        },
      };
    }
    // idle: personality-tuned jelly breathing
    return {
      scaleY: [1, 1.035, 1],
      scaleX: [1, 0.975, 1],
      y: 0,
      rotate: 0,
      transition: {
        duration:
          lightMood === "afternoon" ? breatheDuration + 0.5 : breatheDuration,
        repeat: Infinity,
        ease: "easeInOut",
      },
    };
  })();

  const haloFilter =
    lightMood === "evening"
      ? "drop-shadow(0 0 15px rgba(244, 184, 114, 0.44)) drop-shadow(0 6px 8px rgba(140, 90, 60, 0.16))"
      : "drop-shadow(0 0 14px rgba(244, 184, 114, 0.36)) drop-shadow(0 6px 8px rgba(140, 90, 60, 0.14))";

  const anchor = !isSnoozing ? pet.accessoryAnchors[spriteKey] : undefined;
  const accessoryScale = size / 104;
  const isGrandCelebrate =
    isCelebrating && (celebrationTier === "luxury" || celebrationTier === "matter");

  return (
    <div
      className="relative select-none"
      style={{ width: size, height: size }}
    >
      {/* Snoozing: warm brown zZz floating at top-right */}
      {isSnoozing && (
        <div className="pointer-events-none absolute top-[18%] right-[6%] flex items-end gap-0.5 z-20">
          {[
            { label: "z", delay: 0, cls: "text-[10px]" },
            { label: "Z", delay: 0.55, cls: "text-[13px]" },
            { label: "z", delay: 1.1, cls: "text-[11px]" },
          ].map((item, idx) => (
            <motion.span
              key={idx}
              initial={{ opacity: 0, y: 4, x: 0 }}
              animate={{
                opacity: [0, 0.85, 0],
                y: [4, -10, -20],
                x: [0, 4, 8],
              }}
              transition={{
                duration: 2.5,
                delay: item.delay,
                repeat: Infinity,
                ease: "easeOut",
              }}
              className={`font-serif-journal font-semibold text-[#8C5A3C]/75 ${item.cls}`}
            >
              {item.label}
            </motion.span>
          ))}
        </div>
      )}

      {/* Petted / Easter Egg: 3 warm terracotta (#D46A43) hearts */}
      {(isPetted || isEasterEgg) && (
        <div className="pointer-events-none absolute top-[6%] inset-x-0 flex justify-center gap-1.5 z-20">
          {[
            { delay: 0, dx: -10, sz: 13 },
            { delay: 0.15, dx: 2, sz: 15 },
            { delay: 0.3, dx: 12, sz: 11 },
          ].map((h, i) => (
            <motion.svg
              key={i}
              width={h.sz}
              height={h.sz}
              viewBox="0 0 16 16"
              initial={{ opacity: 0, y: 8, x: 0, scale: 0.4 }}
              animate={{
                opacity: [0, 1, 1, 0],
                y: [8, -10, -22, -28],
                x: [0, h.dx * 0.6, h.dx],
                scale: [0.4, 1.15, 0.95, 0.7],
              }}
              transition={{ duration: 1.05, delay: h.delay, ease: "easeOut" }}
            >
              <path
                d="M8 13.5S2.2 9.9 2.2 5.9C2.2 4 3.7 2.5 5.5 2.5c1.1 0 2 .6 2.5 1.5.5-.9 1.4-1.5 2.5-1.5 1.8 0 3.3 1.5 3.3 3.4 0 4-5.8 7.6-5.8 7.6z"
                fill="#D46A43"
              />
            </motion.svg>
          ))}
        </div>
      )}

      {/* Celebrating: biscuit & golden stardust (extra golden burst on luxury/matter tier!) */}
      {isCelebrating && (
        <div className="pointer-events-none absolute -top-1 inset-x-0 flex items-center justify-center gap-1.5 z-20">
          <motion.span
            initial={{ opacity: 0, y: 6, scale: 0.5 }}
            animate={{
              opacity: [0, 1, 0],
              y: [6, -14, -24],
              x: [-2, -14],
              scale: [0.5, isGrandCelebrate ? 1.35 : 1.1, 0.6],
            }}
            transition={{ duration: 1.05, repeat: Infinity, ease: "easeOut" }}
            className="text-[12px] text-[#E5A24B]"
          >
            ✦
          </motion.span>
          <motion.svg
            width={isGrandCelebrate ? 21 : 18}
            height={isGrandCelebrate ? 21 : 18}
            viewBox="0 0 20 20"
            initial={{ opacity: 0, y: 8, scale: 0.6 }}
            animate={{
              opacity: [0, 1, 1, 0],
              y: [8, -12, -16, 0],
              scale: [0.6, 1.15, 1, 0.5],
              rotate: [-10, 14, -6],
            }}
            transition={{ duration: 1.15, repeat: Infinity, ease: "easeOut" }}
          >
            <circle
              cx="10"
              cy="10"
              r="7.5"
              fill={isGrandCelebrate ? "#F6C86E" : "#F4C784"}
              stroke="#8C5A3C"
              strokeWidth="1.2"
            />
            <circle cx="7.5" cy="8" r="1" fill="#8C5A3C" />
            <circle cx="12.5" cy="8.5" r="0.9" fill="#8C5A3C" />
            <circle cx="10" cy="12.2" r="1" fill="#8C5A3C" />
          </motion.svg>
          <motion.span
            initial={{ opacity: 0, y: 6, scale: 0.5 }}
            animate={{
              opacity: [0, 1, 0],
              y: [6, -16, -26],
              x: [2, 14],
              scale: [0.5, isGrandCelebrate ? 1.3 : 1.1, 0.6],
            }}
            transition={{
              duration: 1.05,
              delay: 0.28,
              repeat: Infinity,
              ease: "easeOut",
            }}
            className="text-[11px] text-[#D46A43]"
          >
            ✦
          </motion.span>
          {isGrandCelebrate && (
            <motion.span
              initial={{ opacity: 0, y: 10, scale: 0.5 }}
              animate={{
                opacity: [0, 1, 0],
                y: [10, -20, -32],
                scale: [0.6, 1.2, 0.7],
              }}
              transition={{
                duration: 1.2,
                delay: 0.15,
                repeat: Infinity,
                ease: "easeOut",
              }}
              className="absolute -top-3 text-[12px] text-[#E5A24B]"
            >
              ✦
            </motion.span>
          )}
        </div>
      )}

      {/* Horizontal direction mirror wrapper */}
      <motion.div
        className="w-full h-full"
        animate={{ scaleX: directionScaleX }}
        transition={{ type: "spring", stiffness: 360, damping: 28 }}
      >
        {/* Jelly physics container anchored at bottom center */}
        <motion.div
          className="relative w-full h-full"
          style={{ transformOrigin: "bottom center" }}
          animate={jellyAnimate}
        >
          {/* Sprite illustration with golden morning halo + soft contact depth */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={spriteSrc}
            alt={pet.defaultName}
            draggable={false}
            className="w-full h-full object-contain select-none pointer-events-none"
            style={{ filter: haloFilter }}
          />

          {/* 1. Sprout (free) */}
          {anchor && accessory === "sprout" && (
            <motion.svg
              width={20 * accessoryScale * (anchor.sprout.scale ?? 1)}
              height={19 * accessoryScale * (anchor.sprout.scale ?? 1)}
              viewBox="0 0 28 24"
              className="pointer-events-none absolute"
              style={{
                left: `${anchor.sprout.left}%`,
                top: `${anchor.sprout.top}%`,
                x: "-50%",
                y: "-100%",
                transformOrigin: "bottom center",
              }}
              animate={{
                rotate: [
                  (anchor.sprout.rotate ?? 0) - 5,
                  (anchor.sprout.rotate ?? 0) + 5,
                  (anchor.sprout.rotate ?? 0) - 5,
                ],
              }}
              transition={{ duration: 2.6, repeat: Infinity, ease: "easeInOut" }}
            >
              <path
                d="M 14 23 Q 14 13 16 9"
                fill="none"
                stroke="#6B7C6E"
                strokeWidth="2.2"
                strokeLinecap="round"
              />
              <path
                d="M 15 13 C 8 7, 2 10, 5 15 C 8 18, 13 16, 15 13 Z"
                fill="#89A88C"
                stroke="#586B5B"
                strokeWidth="1.4"
              />
              <path
                d="M 16 11 C 21 5, 27 7, 24 12 C 22 15, 18 14, 16 11 Z"
                fill="#9BB89E"
                stroke="#586B5B"
                strokeWidth="1.4"
              />
            </motion.svg>
          )}

          {/* 2. Sunglasses (free) */}
          {anchor && accessory === "sunglasses" && (
            <svg
              width={27 * accessoryScale * (anchor.sunglasses.scale ?? 1)}
              height={10 * accessoryScale * (anchor.sunglasses.scale ?? 1)}
              viewBox="0 0 42 15"
              className="pointer-events-none absolute"
              style={{
                left: `${anchor.sunglasses.left}%`,
                top: `${anchor.sunglasses.top}%`,
                transform: `translate(-50%, -50%) rotate(${anchor.sunglasses.rotate ?? 0}deg)`,
              }}
            >
              <rect
                x="1.5"
                y="2.2"
                width="16"
                height="10.2"
                rx="4.6"
                fill="#3A322C"
                fillOpacity="0.9"
                stroke="#8C5A3C"
                strokeWidth="1.4"
              />
              <rect
                x="24.5"
                y="2.2"
                width="16"
                height="10.2"
                rx="4.6"
                fill="#3A322C"
                fillOpacity="0.9"
                stroke="#8C5A3C"
                strokeWidth="1.4"
              />
              <path
                d="M 17.5 6.2 Q 21 4.4 24.5 6.2"
                fill="none"
                stroke="#8C5A3C"
                strokeWidth="1.7"
              />
              <line
                x1="5"
                y1="5.2"
                x2="9"
                y2="5.2"
                stroke="#FFF6E8"
                strokeWidth="1.4"
                strokeLinecap="round"
                opacity="0.7"
              />
              <line
                x1="28"
                y1="5.2"
                x2="32"
                y2="5.2"
                stroke="#FFF6E8"
                strokeWidth="1.4"
                strokeLinecap="round"
                opacity="0.7"
              />
            </svg>
          )}

          {/* 3. Warm Red Scarf (free) */}
          {anchor && accessory === "scarf" && (
            <svg
              width={38 * accessoryScale * (anchor.scarf.scale ?? 1)}
              height={20 * accessoryScale * (anchor.scarf.scale ?? 1)}
              viewBox="0 0 54 28"
              className="pointer-events-none absolute overflow-visible"
              style={{
                left: `${anchor.scarf.left}%`,
                top: `${anchor.scarf.top}%`,
                transform: `translate(-50%, -50%) rotate(${anchor.scarf.rotate ?? 0}deg)`,
              }}
            >
              <path
                d="M 5 7 C 17 13, 37 13, 49 7 C 51 11, 49 15, 45 16 C 33 19, 20 19, 8 15 C 4 14, 3 10, 5 7 Z"
                fill="#D46A43"
                stroke="#8C5A3C"
                strokeWidth="1.6"
                strokeLinejoin="round"
              />
              <path
                d="M 38 13 L 45 25 L 37 27 L 32 15 Z"
                fill="#C45C37"
                stroke="#8C5A3C"
                strokeWidth="1.5"
                strokeLinejoin="round"
              />
              <path
                d="M 12 12 C 23 15.5, 34 15.5, 43 12"
                fill="none"
                stroke="#FAF6F0"
                strokeWidth="1.3"
                strokeDasharray="3 3"
                opacity="0.72"
              />
            </svg>
          )}

          {/* 4. Mini Pour-Over Coffee Mug (6 snacks) */}
          {anchor && accessory === "coffee" && (
            <svg
              width={20 * accessoryScale * (anchor.coffee.scale ?? 1)}
              height={22 * accessoryScale * (anchor.coffee.scale ?? 1)}
              viewBox="0 0 26 28"
              className="pointer-events-none absolute overflow-visible"
              style={{
                left: `${anchor.coffee.left}%`,
                top: `${anchor.coffee.top}%`,
                transform: `translate(-50%, -50%) rotate(${anchor.coffee.rotate ?? 0}deg)`,
              }}
            >
              {/* Gentle steam */}
              <motion.path
                d="M 9 6 Q 7.5 3.5 9.5 1.5"
                fill="none"
                stroke="#8C5A3C"
                strokeWidth="1.2"
                strokeLinecap="round"
                animate={{ opacity: [0.25, 0.7, 0.25], y: [0, -2, 0] }}
                transition={{ duration: 2.2, repeat: Infinity }}
              />
              <motion.path
                d="M 14 6.5 Q 15.5 4 13.5 2"
                fill="none"
                stroke="#8C5A3C"
                strokeWidth="1.2"
                strokeLinecap="round"
                animate={{ opacity: [0.25, 0.65, 0.25], y: [0, -2, 0] }}
                transition={{ duration: 2.2, delay: 0.5, repeat: Infinity }}
              />
              {/* Cup handle */}
              <path
                d="M 18 12.5 C 22.5 12.5, 22.5 19.5, 18 19.5"
                fill="none"
                stroke="#8C5A3C"
                strokeWidth="1.8"
                strokeLinecap="round"
              />
              {/* Cup body */}
              <rect
                x="4"
                y="9.5"
                width="14.5"
                height="13.5"
                rx="3.8"
                fill="#FFFDF9"
                stroke="#8C5A3C"
                strokeWidth="1.6"
              />
              {/* Warm coffee sleeve */}
              <rect
                x="4.8"
                y="14"
                width="12.9"
                height="4.8"
                rx="1.2"
                fill="#E5A24B"
                opacity="0.82"
              />
              <ellipse
                cx="11.2"
                cy="10"
                rx="6.2"
                ry="1.8"
                fill="#8C5A3C"
              />
            </svg>
          )}

          {/* 5. Starry Nightcap (8 snacks) */}
          {anchor && accessory === "nightcap" && (
            <svg
              width={28 * accessoryScale * (anchor.nightcap.scale ?? 1)}
              height={21 * accessoryScale * (anchor.nightcap.scale ?? 1)}
              viewBox="0 0 38 28"
              className="pointer-events-none absolute overflow-visible"
              style={{
                left: `${anchor.nightcap.left}%`,
                top: `${anchor.nightcap.top}%`,
                transform: `translate(-50%, -100%) rotate(${anchor.nightcap.rotate ?? 0}deg)`,
              }}
            >
              {/* Soft tilted cap */}
              <path
                d="M 6 22 C 8 9, 20 4, 30 9 C 24 12, 23 17, 25 22 Z"
                fill="#6C6287"
                stroke="#4F4668"
                strokeWidth="1.5"
                strokeLinejoin="round"
              />
              {/* Brim */}
              <rect
                x="4.5"
                y="20.5"
                width="21.5"
                height="5"
                rx="2.5"
                fill="#FFF8EC"
                stroke="#8C5A3C"
                strokeWidth="1.3"
              />
              {/* Pom-pom */}
              <circle
                cx="31.5"
                cy="9.5"
                r="3.2"
                fill="#FFF8EC"
                stroke="#8C5A3C"
                strokeWidth="1.2"
              />
              {/* Tiny golden star */}
              <path
                d="M 16 11 L 17 13.4 L 19.5 13.7 L 17.6 15.2 L 18.2 17.6 L 16 16.3 L 13.8 17.6 L 14.4 15.2 L 12.5 13.7 L 15 13.4 Z"
                fill="#F4C784"
              />
            </svg>
          )}

          {/* 6. Worker's Red Bowtie (10 snacks) */}
          {anchor && accessory === "bowtie" && (
            <svg
              width={22 * accessoryScale * (anchor.bowtie.scale ?? 1)}
              height={13 * accessoryScale * (anchor.bowtie.scale ?? 1)}
              viewBox="0 0 34 18"
              className="pointer-events-none absolute"
              style={{
                left: `${anchor.bowtie.left}%`,
                top: `${anchor.bowtie.top}%`,
                transform: `translate(-50%, -50%) rotate(${anchor.bowtie.rotate ?? 0}deg)`,
              }}
            >
              <path
                d="M 16 9 L 4 3.5 C 2.5 6.5, 2.5 11.5, 4 14.5 Z"
                fill="#D46A43"
                stroke="#8C5A3C"
                strokeWidth="1.4"
                strokeLinejoin="round"
              />
              <path
                d="M 18 9 L 30 3.5 C 31.5 6.5, 31.5 11.5, 30 14.5 Z"
                fill="#D46A43"
                stroke="#8C5A3C"
                strokeWidth="1.4"
                strokeLinejoin="round"
              />
              <circle
                cx="17"
                cy="9"
                r="3.2"
                fill="#C45C37"
                stroke="#8C5A3C"
                strokeWidth="1.3"
              />
            </svg>
          )}
        </motion.div>
      </motion.div>
    </div>
  );
}
