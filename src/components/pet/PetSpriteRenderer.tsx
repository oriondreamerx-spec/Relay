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
 * - 通用配置式引擎：V2 仅需在 PetRegistry 中新增 sprites 目录即可接入橘猫/水豚等新角色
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
}: PetRenderProps) {
  // Preload all 4 state sprites so transitions are instantaneous without flicker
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

  // Horizontal mirror flip only on directional sprites (idle / walking / picked_up)
  const shouldFlip =
    (spriteKey === "idle") && facing !== pet.defaultFacing;
  const directionScaleX = shouldFlip ? -1 : 1;

  // Jelly physics animation anchored at bottom center
  const jellyAnimate: TargetAndTransition = (() => {
    if (isSnoozing) {
      return {
        scaleY: [1, 1.022, 1],
        scaleX: [1, 0.985, 1],
        y: 0,
        rotate: 0,
        transition: {
          duration: 4.2,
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
          duration: 0.44,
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
        y: [0, -22, 0],
        scaleX: [1, 0.92, 1.08, 1],
        scaleY: [1, 1.1, 0.92, 1],
        rotate: [-2, 2, -2],
        transition: {
          duration: 0.88,
          repeat: Infinity,
          ease: "easeInOut",
        },
      };
    }
    if (isEasterEgg) {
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
        rotate: [-2.5, 2.5, -2.5],
        transition: {
          rotate: { duration: 1.1, repeat: Infinity, ease: "easeInOut" },
          scaleX: { type: "spring", stiffness: 280, damping: 18 },
          scaleY: { type: "spring", stiffness: 280, damping: 18 },
        },
      };
    }
    if (isListening) {
      return {
        scaleY: [1, 1.025, 1],
        scaleX: [1, 0.985, 1],
        y: 0,
        rotate: 0,
        transition: {
          duration: 2.6,
          repeat: Infinity,
          ease: "easeInOut",
        },
      };
    }
    // idle: soft 3.2s jelly breathing
    return {
      scaleY: [1, 1.035, 1],
      scaleX: [1, 0.975, 1],
      y: 0,
      rotate: 0,
      transition: {
        duration: lightMood === "afternoon" ? 3.8 : 3.2,
        repeat: Infinity,
        ease: "easeInOut",
      },
    };
  })();

  const haloFilter =
    lightMood === "evening"
      ? "drop-shadow(0 0 16px rgba(244, 184, 114, 0.46)) drop-shadow(0 6px 8px rgba(140, 90, 60, 0.16))"
      : "drop-shadow(0 0 14px rgba(244, 184, 114, 0.38)) drop-shadow(0 6px 8px rgba(140, 90, 60, 0.14))";

  const anchor = !isSnoozing ? pet.accessoryAnchors[spriteKey] : undefined;
  const accessoryScale = size / 104;

  return (
    <div
      className="relative select-none"
      style={{ width: size, height: size }}
    >
      {/* Snoozing: warm brown zZz floating at top-right */}
      {isSnoozing && (
        <div className="pointer-events-none absolute top-[12%] right-[6%] flex items-end gap-0.5 z-20">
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
        <div className="pointer-events-none absolute top-[4%] inset-x-0 flex justify-center gap-1.5 z-20">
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

      {/* Celebrating: biscuit & golden stardust */}
      {isCelebrating && (
        <div className="pointer-events-none absolute -top-2 inset-x-0 flex items-center justify-center gap-1.5 z-20">
          <motion.span
            initial={{ opacity: 0, y: 6, scale: 0.5 }}
            animate={{
              opacity: [0, 1, 0],
              y: [6, -12, -20],
              x: [-2, -10],
              scale: [0.5, 1.1, 0.6],
            }}
            transition={{ duration: 1.1, repeat: Infinity, ease: "easeOut" }}
            className="text-[11px] text-[#E5A24B]"
          >
            ✦
          </motion.span>
          <motion.svg
            width="18"
            height="18"
            viewBox="0 0 20 20"
            initial={{ opacity: 0, y: 8, scale: 0.6 }}
            animate={{
              opacity: [0, 1, 1, 0],
              y: [8, -10, -14, 0],
              scale: [0.6, 1.12, 1, 0.5],
              rotate: [-10, 14, -6],
            }}
            transition={{ duration: 1.15, repeat: Infinity, ease: "easeOut" }}
          >
            <circle
              cx="10"
              cy="10"
              r="7.5"
              fill="#F4C784"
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
              y: [6, -14, -22],
              x: [2, 10],
              scale: [0.5, 1.1, 0.6],
            }}
            transition={{
              duration: 1.1,
              delay: 0.3,
              repeat: Infinity,
              ease: "easeOut",
            }}
            className="text-[10px] text-[#D46A43]"
          >
            ✦
          </motion.span>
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
            alt={pet.name}
            draggable={false}
            className="w-full h-full object-contain select-none pointer-events-none"
            style={{ filter: haloFilter }}
          />

          {/* Lightweight SVG accessories anchored by percentage (auto-hidden while snoozing) */}
          {anchor && accessory === "sprout" && (
            <motion.svg
              width={24 * accessoryScale}
              height={22 * accessoryScale}
              viewBox="0 0 28 24"
              className="pointer-events-none absolute -translate-x-1/2 -translate-y-full"
              style={{
                left: `${anchor.sprout.left}%`,
                top: `${anchor.sprout.top}%`,
                transformOrigin: "bottom center",
              }}
              animate={{ rotate: [-6, 6, -6] }}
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

          {anchor && accessory === "sunglasses" && (
            <svg
              width={36 * accessoryScale}
              height={14 * accessoryScale}
              viewBox="0 0 42 16"
              className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2"
              style={{
                left: `${anchor.sunglasses.left}%`,
                top: `${anchor.sunglasses.top}%`,
              }}
            >
              <rect
                x="1.5"
                y="2"
                width="16"
                height="11"
                rx="4.8"
                fill="#3A322C"
                fillOpacity="0.88"
                stroke="#8C5A3C"
                strokeWidth="1.5"
              />
              <rect
                x="24.5"
                y="2"
                width="16"
                height="11"
                rx="4.8"
                fill="#3A322C"
                fillOpacity="0.88"
                stroke="#8C5A3C"
                strokeWidth="1.5"
              />
              <path
                d="M 17.5 6.2 Q 21 4.2 24.5 6.2"
                fill="none"
                stroke="#8C5A3C"
                strokeWidth="1.8"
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

          {anchor && accessory === "scarf" && (
            <svg
              width={46 * accessoryScale}
              height={24 * accessoryScale}
              viewBox="0 0 54 28"
              className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 overflow-visible"
              style={{
                left: `${anchor.scarf.left}%`,
                top: `${anchor.scarf.top}%`,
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
        </motion.div>
      </motion.div>
    </div>
  );
}
