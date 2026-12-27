"use client";

import { useEffect, useRef } from "react";
import { motion } from "framer-motion";
import { Moon, Sparkles, X } from "lucide-react";
import {
  PET_ACCESSORIES,
  UPCOMING_PET_PREVIEWS,
  getPetDefinition,
} from "./PetRegistry";
import { usePet } from "./PetContext";

interface PetNestPopoverProps {
  onClose: () => void;
  align?: "left" | "right";
}

/**
 * 双击或右键唤出的极简毛玻璃「小窝浮层」
 * 仅包含 3 项：
 * 1. 温柔藏起来的今日微统计（替代原今日闭环）
 * 2. 专注勿扰开关（「让它去打盹」）
 * 3. 轻换装（3 款饰品）与伙伴图鉴预告
 */
export function PetNestPopover({
  onClose,
  align = "right",
}: PetNestPopoverProps) {
  const {
    preferences,
    treatsFedToday,
    todayDone,
    todayTotal,
    setAccessory,
    setDndSnooze,
  } = usePet();

  const panelRef = useRef<HTMLDivElement>(null);
  const activePet = getPetDefinition(preferences.activePetId);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (target && panelRef.current && !panelRef.current.contains(target)) {
        onClose();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose]);

  const ratio =
    todayTotal > 0 ? Math.min(100, Math.round((todayDone / todayTotal) * 100)) : 0;

  return (
    <motion.div
      ref={panelRef}
      initial={{ opacity: 0, y: 6, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 4, scale: 0.96 }}
      transition={{ type: "spring", stiffness: 420, damping: 30 }}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      className={`pointer-events-auto absolute top-full mt-2 z-40 w-[276px] rounded-[22px] bg-[#FFFDF9]/92 backdrop-blur-xl border border-[#8C5A3C]/12 shadow-[0_18px_42px_-12px_rgba(72,54,34,0.20)] p-4 text-[#3A322C] select-none ${
        align === "right" ? "right-0" : "left-0"
      }`}
    >
      {/* 1. 温柔藏起来的今日微统计 */}
      <div className="pb-3.5 border-b border-[#8C5A3C]/10">
        <div className="flex items-center justify-between gap-2 mb-1.5">
          <span className="text-[11.5px] font-medium text-[#8C5A3C] flex items-center gap-1.5">
            <Sparkles size={12} strokeWidth={1.8} className="text-[#E5A24B]" />
            <span>今日陪伴小记</span>
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭小窝浮层"
            className="w-5 h-5 rounded-full flex items-center justify-center text-[#9A9084] hover:text-[#3A322C] hover:bg-[#FAF6F0] transition-colors cursor-pointer"
          >
            <X size={12} strokeWidth={1.8} />
          </button>
        </div>

        <p className="text-[12.5px] leading-relaxed text-[#3A322C] tabular">
          今日已陪你搞定{" "}
          <span className="font-semibold text-[#D46A43]">
            {todayDone}/{todayTotal}
          </span>{" "}
          件事 · 投喂{" "}
          <span className="font-semibold text-[#E5A24B]">{treatsFedToday}</span>{" "}
          颗小饼干
        </p>

        <div className="mt-2 h-[4px] w-full rounded-full bg-[#F3ECE2] overflow-hidden">
          <div
            className="h-full rounded-full transition-all duration-500"
            style={{
              width: `${todayTotal === 0 ? 0 : ratio}%`,
              background: "linear-gradient(90deg, #E5A24B, #D46A43)",
            }}
          />
        </div>
      </div>

      {/* 2. 专注勿扰开关：「让它去打盹」 */}
      <div className="py-3 border-b border-[#8C5A3C]/10 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[12.5px] font-medium text-[#3A322C] flex items-center gap-1.5">
            <Moon size={12} strokeWidth={1.7} className="text-[#8C5A3C]" />
            <span>让它去打盹</span>
          </div>
          <div className="text-[11px] text-[#9A9084] mt-0.5">
            开启后在角落安静闭眼，零动画干扰
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={preferences.dndSnooze}
          onClick={() => setDndSnooze(!preferences.dndSnooze)}
          className={`relative w-10 h-5.5 rounded-full transition-colors shrink-0 cursor-pointer ${
            preferences.dndSnooze ? "bg-[#6B7C6E]" : "bg-[#E7DFD3]"
          }`}
        >
          <span
            className={`absolute top-[3px] left-[3px] w-4 h-4 rounded-full bg-white shadow-xs transition-transform ${
              preferences.dndSnooze ? "translate-x-[18px]" : "translate-x-0"
            }`}
          />
        </button>
      </div>

      {/* 3. 轻换装与伙伴预告 */}
      <div className="pt-3 space-y-3">
        <div>
          <div className="text-[11.5px] text-[#9A9084] mb-1.5">随身小饰品</div>
          <div className="grid grid-cols-4 gap-1.5">
            {PET_ACCESSORIES.filter((acc) =>
              activePet.supportedAccessories.includes(acc.id)
            ).map((acc) => {
              const selected = preferences.accessory === acc.id;
              return (
                <button
                  key={acc.id}
                  type="button"
                  onClick={() => setAccessory(acc.id)}
                  className={`py-1.5 px-1 rounded-[11px] text-[11.5px] transition-all cursor-pointer ${
                    selected
                      ? "bg-[#3A322C] text-[#FAF6F0] font-medium shadow-2xs"
                      : "bg-[#FAF6F0] text-[#635B52] hover:bg-[#F2EAE0]"
                  }`}
                >
                  {acc.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="pt-2 border-t border-[#8C5A3C]/8">
          <div className="flex items-center justify-between text-[11px] text-[#9A9084] mb-1.5">
            <span>当前伙伴</span>
            <span>更多伙伴敬请期待</span>
          </div>
          <div className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-[13px] bg-[#FAF6F0] border border-[#E5A24B]/30">
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-2 h-2 rounded-full bg-[#E5A24B] shrink-0" />
              <span className="text-[12px] font-medium text-[#3A322C] truncate">
                {activePet.name}
              </span>
            </div>
            <span className="text-[10.5px] px-1.5 py-0.5 rounded-full bg-[#FDF4E6] text-[#D46A43] shrink-0">
              陪伴中
            </span>
          </div>
          <div className="mt-1.5 flex items-center gap-1.5 flex-wrap">
            {UPCOMING_PET_PREVIEWS.map((item) => (
              <span
                key={item.id}
                className="text-[10.5px] px-2 py-0.5 rounded-full bg-[#F5F0E8]/80 text-[#9A9084]"
              >
                {item.name} · 即将上线
              </span>
            ))}
          </div>
        </div>
      </div>
    </motion.div>
  );
}
