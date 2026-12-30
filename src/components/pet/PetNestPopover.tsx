"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  BookOpen,
  Check,
  Home,
  Loader2,
  Lock,
  Moon,
  Pencil,
  Shirt,
  Sparkles,
  X,
} from "lucide-react";
import {
  PET_ACCESSORIES,
  PET_ORDER,
  PET_REGISTRY,
  getPetDefinition,
} from "./PetRegistry";
import { usePet } from "./PetContext";
import type { PetAccessoryId, PetId, PetMemoryRecord } from "./types";

interface PetNestPopoverProps {
  onClose: () => void;
  align?: "left" | "right";
}

type NestTab = "nest" | "wardrobe" | "diary";

interface DiaryApiGetResponse {
  diaries?: PetMemoryRecord[];
  current_period_key?: string;
  current_period_label?: string;
  current_week_title?: string;
  has_current_week_diary?: boolean;
  error?: string;
}

/**
 * 桌面端 V2「毛玻璃小窝浮层」（3-Tab 结构，约 324px 宽）
 * - Tab 1 · 小窝：当前伙伴头像、内联改名、陪伴天数/零食余额、今日微统计、「让它去打盹」勿扰开关
 * - Tab 2 · 伙伴与衣柜：3 位伙伴领养站（磨砂剪影+零食进度条，无一键全解锁）+ 6 款饰品衣柜
 * - Tab 3 · 秘密日记：每周一篇 Neon AI 第一人称手账秘密日记
 */
export function PetNestPopover({
  onClose,
  align = "right",
}: PetNestPopoverProps) {
  const {
    petState,
    activePetName,
    activeAccessory,
    todaySnacksEarned,
    todayDone,
    todayTotal,
    unlockPet,
    switchPet,
    renamePet,
    unlockAccessory,
    equipAccessory,
    toggleSnooze,
  } = usePet();

  const [tab, setTab] = useState<NestTab>("nest");
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  // Inline nickname editing
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState(activePetName);
  const nameInputRef = useRef<HTMLInputElement>(null);

  // Secret diary state
  const [diaries, setDiaries] = useState<PetMemoryRecord[]>([]);
  const [diaryLoaded, setDiaryLoaded] = useState(false);
  const [diaryLoading, setDiaryLoading] = useState(false);
  const [generatingDiary, setGeneratingDiary] = useState(false);
  const [weekTitle, setWeekTitle] = useState("本周");
  const [hasCurrentWeekDiary, setHasCurrentWeekDiary] = useState(false);

  const panelRef = useRef<HTMLDivElement>(null);
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activePet = getPetDefinition(petState.active_pet_id);

  useEffect(() => {
    setNameDraft(activePetName);
  }, [activePetName]);

  useEffect(() => {
    if (editingName) {
      requestAnimationFrame(() => {
        nameInputRef.current?.focus();
        nameInputRef.current?.select();
      });
    }
  }, [editingName]);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (target && panelRef.current && !panelRef.current.contains(target)) {
        onClose();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (editingName) {
          setEditingName(false);
          setNameDraft(activePetName);
        } else {
          onClose();
        }
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
      if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    };
  }, [onClose, editingName, activePetName]);

  const showFeedback = useCallback((msg: string) => {
    setFeedback(msg);
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    feedbackTimerRef.current = setTimeout(() => setFeedback(null), 2800);
  }, []);

  const fetchDiaries = useCallback(async () => {
    setDiaryLoading(true);
    try {
      const res = await fetch("/api/pet/diary", { cache: "no-store" });
      const json = (await res.json()) as DiaryApiGetResponse;
      if (!res.ok) {
        showFeedback(json.error || "加载秘密日记失败");
        return;
      }
      setDiaries(json.diaries ?? []);
      if (json.current_week_title) setWeekTitle(json.current_week_title);
      setHasCurrentWeekDiary(Boolean(json.has_current_week_diary));
      setDiaryLoaded(true);
    } catch {
      showFeedback("网络异常，暂时无法翻开秘密日记");
    } finally {
      setDiaryLoading(false);
    }
  }, [showFeedback]);

  useEffect(() => {
    if (tab === "diary" && !diaryLoaded && !diaryLoading) {
      void fetchDiaries();
    }
  }, [tab, diaryLoaded, diaryLoading, fetchDiaries]);

  async function handleSaveName() {
    const trimmed = nameDraft.trim();
    if (!trimmed) {
      setNameDraft(activePetName);
      setEditingName(false);
      return;
    }
    if (trimmed === activePetName) {
      setEditingName(false);
      return;
    }
    setBusyAction("rename");
    const res = await renamePet(petState.active_pet_id, trimmed);
    setBusyAction(null);
    if (!res.ok) {
      showFeedback(res.error || "修改昵称失败");
      return;
    }
    setEditingName(false);
    showFeedback(`已改名为「${trimmed}」`);
  }

  async function handleUnlockOrSwitchPet(petId: PetId) {
    const def = PET_REGISTRY[petId];
    const unlocked = petState.unlocked_pets.includes(petId);
    setBusyAction(`pet:${petId}`);
    if (unlocked) {
      const res = await switchPet(petId);
      setBusyAction(null);
      if (!res.ok) {
        showFeedback(res.error || "切换失败");
      } else {
        showFeedback(
          `${petState.pet_names[petId] || def.defaultName} 来到卡片上陪你啦`
        );
      }
      return;
    }

    const res = await unlockPet(petId);
    setBusyAction(null);
    if (!res.ok) {
      showFeedback(res.error || "晨星零食还不够哦");
    } else {
      showFeedback(`欢迎「${def.defaultName}」入住晨星小窝！`);
    }
  }

  async function handleAccessoryClick(accId: PetAccessoryId) {
    const meta = PET_ACCESSORIES.find((a) => a.id === accId);
    if (!meta) return;
    const isUnlocked = petState.unlocked_accessories.includes(accId);
    const isEquipped = activeAccessory === accId;

    setBusyAction(`acc:${accId}`);
    if (isUnlocked) {
      const targetAcc = isEquipped && accId !== "none" ? "none" : accId;
      const res = await equipAccessory(targetAcc);
      setBusyAction(null);
      if (!res.ok) showFeedback(res.error || "更换饰品失败");
      return;
    }

    if (petState.snacks_balance < meta.price) {
      setBusyAction(null);
      showFeedback(
        `兑换「${meta.label}」还差 ${meta.price - petState.snacks_balance} 颗零食`
      );
      return;
    }

    const res = await unlockAccessory(accId);
    setBusyAction(null);
    if (!res.ok) {
      showFeedback(res.error || "兑换失败");
    } else {
      showFeedback(`已兑换并戴上「${meta.label}」`);
    }
  }

  async function handleGenerateDiary() {
    if (generatingDiary || hasCurrentWeekDiary) return;
    setGeneratingDiary(true);
    try {
      const res = await fetch("/api/pet/diary", { method: "POST" });
      const json = (await res.json()) as {
        diary?: PetMemoryRecord;
        error?: string;
      };
      if (!res.ok || !json.diary) {
        showFeedback(json.error || "撰写秘密日记失败，请稍后重试");
        return;
      }
      setDiaries((prev) => {
        const filtered = prev.filter(
          (d) => d.period_key !== json.diary!.period_key
        );
        return [json.diary!, ...filtered];
      });
      setHasCurrentWeekDiary(true);
      showFeedback("本周秘密日记已轻轻归档");
    } catch {
      showFeedback("网络异常，请稍后再试");
    } finally {
      setGeneratingDiary(false);
    }
  }

  const ratio =
    todayTotal > 0
      ? Math.min(100, Math.round((todayDone / todayTotal) * 100))
      : 0;

  return (
    <motion.div
      ref={panelRef}
      initial={{ opacity: 0, y: 6, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 4, scale: 0.96 }}
      transition={{ type: "spring", stiffness: 420, damping: 30 }}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      className={`pointer-events-auto absolute top-full mt-2 z-40 w-[324px] rounded-2xl bg-[#FFFDF9]/94 backdrop-blur-xl border border-[#EFE6DC] shadow-[0_14px_40px_rgba(58,50,44,0.12)] text-[#3A322C] select-none overflow-hidden ${
        align === "right" ? "right-0" : "left-0"
      }`}
    >
      {/* Top 3-Tab Header */}
      <div className="px-3.5 pt-3 pb-2.5 border-b border-[#EFE6DC]/90 flex items-center justify-between gap-2">
        <div className="flex items-center p-0.5 rounded-full bg-[#F5EFE6] text-[11.5px]">
          {(
            [
              { id: "nest", label: "小窝", Icon: Home },
              { id: "wardrobe", label: "伙伴与衣柜", Icon: Shirt },
              { id: "diary", label: "秘密日记", Icon: BookOpen },
            ] as const
          ).map(({ id, label, Icon }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`px-2.5 py-1 rounded-full flex items-center gap-1 transition-all cursor-pointer ${
                  active
                    ? "bg-white text-[#3A322C] font-medium shadow-2xs"
                    : "text-[#7D7267] hover:text-[#3A322C]"
                }`}
              >
                <Icon size={11.5} strokeWidth={1.7} />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="关闭小窝浮层"
          className="w-6 h-6 rounded-full flex items-center justify-center text-[#9A9084] hover:text-[#3A322C] hover:bg-[#F5EFE6] transition-colors cursor-pointer shrink-0"
        >
          <X size={13} strokeWidth={1.8} />
        </button>
      </div>

      {/* Subtle inline feedback toast */}
      {feedback && (
        <div className="px-4 py-1.5 bg-[#FDF4E6] border-b border-[#EFE6DC] text-[11.5px] text-[#8C5A3C] flex items-center gap-1.5">
          <span className="text-[#E5A24B]">✦</span>
          <span className="truncate">{feedback}</span>
        </div>
      )}

      {/* ==================== Tab 1: 小窝 ==================== */}
      {tab === "nest" && (
        <div className="p-4 space-y-3.5">
          {/* Active pet profile + inline editable nickname */}
          <div className="flex items-center gap-3">
            <div className="w-14 h-14 rounded-2xl bg-[#FAF6F0] border border-[#EFE6DC] flex items-center justify-center overflow-hidden shrink-0">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={activePet.sprites.idle}
                alt={activePetName}
                draggable={false}
                className="w-12 h-12 object-contain"
              />
            </div>

            <div className="min-w-0 flex-1">
              {editingName ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleSaveName();
                  }}
                  className="flex items-center gap-1"
                >
                  <input
                    ref={nameInputRef}
                    type="text"
                    maxLength={12}
                    value={nameDraft}
                    onChange={(e) => setNameDraft(e.target.value)}
                    onBlur={() => void handleSaveName()}
                    className="w-full h-7 px-2 rounded-lg bg-white border border-[#E5A24B] text-[13px] font-medium text-[#3A322C] focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={busyAction === "rename"}
                    className="w-6 h-6 rounded-lg bg-[#3A322C] text-[#FAF6F0] flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <Check size={12} strokeWidth={2} />
                  </button>
                </form>
              ) : (
                <button
                  type="button"
                  onClick={() => setEditingName(true)}
                  title="点击修改昵称"
                  className="group inline-flex items-center gap-1.5 text-left max-w-full cursor-pointer"
                >
                  <span className="text-[14.5px] font-semibold text-[#3A322C] truncate">
                    {activePetName}
                  </span>
                  <Pencil
                    size={11.5}
                    strokeWidth={1.7}
                    className="text-[#9A9084] opacity-60 group-hover:opacity-100 transition-opacity shrink-0"
                  />
                </button>
              )}

              <div className="text-[11px] text-[#9A9084] mt-0.5 flex items-center gap-1.5">
                <span>{activePet.speciesLabel}</span>
                <span>·</span>
                <span>{activePet.personalityTag}</span>
              </div>

              {/* Companion days + snack balance badge */}
              <div className="mt-1.5 inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#FAF6F0] border border-[#EFE6DC] text-[11px] text-[#635B52] tabular">
                <span>并肩第 {petState.companion_days} 天</span>
                <span className="text-[#D5C9BA]">·</span>
                <span className="text-[#D46A43] font-medium">
                  ✦ 余额 {petState.snacks_balance} 颗晨星零食
                </span>
              </div>
            </div>
          </div>

          {/* Warm today's micro-stats */}
          <div className="p-3 rounded-[14px] bg-[#FAF6F0]/90 border border-[#EFE6DC]/80">
            <div className="flex items-center justify-between text-[11px] text-[#8C5A3C] mb-1">
              <span className="flex items-center gap-1 font-medium">
                <Sparkles size={11.5} strokeWidth={1.8} className="text-[#E5A24B]" />
                <span>今日陪伴小记</span>
              </span>
              <span className="tabular text-[#9A9084]">
                {todayTotal > 0 ? `${todayDone}/${todayTotal}` : "轻松节奏"}
              </span>
            </div>
            <p className="text-[12.5px] text-[#3A322C] tabular leading-relaxed">
              今日已陪你搞定{" "}
              <span className="font-semibold text-[#D46A43]">{todayDone}</span>{" "}
              件事 · 收获{" "}
              <span className="font-semibold text-[#E5A24B]">
                {todaySnacksEarned}
              </span>{" "}
              颗零食
            </p>
            <div className="mt-2 h-[4px] w-full rounded-full bg-[#EFE7DB] overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-500"
                style={{
                  width: `${todayTotal === 0 ? 0 : ratio}%`,
                  background: "linear-gradient(90deg, #E5A24B, #D46A43)",
                }}
              />
            </div>
          </div>

          {/* Focus DND toggle: 让它去打盹 */}
          <div className="pt-1 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[12.5px] font-medium text-[#3A322C] flex items-center gap-1.5">
                <Moon size={12.5} strokeWidth={1.7} className="text-[#8C5A3C]" />
                <span>让它去打盹</span>
              </div>
              <div className="text-[11px] text-[#9A9084] mt-0.5">
                开启后在角落安静闭眼，零动画干扰
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={petState.snooze_mode}
              onClick={() => void toggleSnooze(!petState.snooze_mode)}
              className={`relative w-10 h-[22px] rounded-full transition-colors shrink-0 cursor-pointer ${
                petState.snooze_mode ? "bg-[#6B7C6E]" : "bg-[#E7DFD3]"
              }`}
            >
              <span
                className={`absolute top-[3px] left-[3px] w-4 h-4 rounded-full bg-white shadow-xs transition-transform ${
                  petState.snooze_mode ? "translate-x-[18px]" : "translate-x-0"
                }`}
              />
            </button>
          </div>
        </div>
      )}

      {/* ==================== Tab 2: 伙伴与衣柜 ==================== */}
      {tab === "wardrobe" && (
        <div className="p-4 space-y-4 max-h-[420px] overflow-y-auto">
          {/* Snack balance header */}
          <div className="flex items-center justify-between text-[11.5px]">
            <span className="font-medium text-[#8C5A3C]">伙伴领养站</span>
            <span className="tabular px-2.5 py-0.5 rounded-full bg-[#FDF4E6] text-[#D46A43] font-medium">
              ✦ 余额 {petState.snacks_balance} 颗零食
            </span>
          </div>

          {/* 3 Pets Adoption & Switching Cards (No unlock-all shortcut!) */}
          <div className="space-y-2">
            {PET_ORDER.map((petId) => {
              const def = PET_REGISTRY[petId];
              const isUnlocked = petState.unlocked_pets.includes(petId);
              const isActive = petState.active_pet_id === petId;
              const displayName = petState.pet_names[petId] || def.defaultName;
              const remaining = Math.max(
                0,
                def.unlockPrice - petState.snacks_balance
              );
              const canAfford =
                !isUnlocked && petState.snacks_balance >= def.unlockPrice;
              const progressPct =
                def.unlockPrice > 0
                  ? Math.min(
                      100,
                      Math.round(
                        (petState.snacks_balance / def.unlockPrice) * 100
                      )
                    )
                  : 100;
              const isBusy = busyAction === `pet:${petId}`;

              return (
                <div
                  key={petId}
                  className={`p-2.5 rounded-[14px] border transition-colors ${
                    isActive
                      ? "bg-[#FAF6F0] border-[#E5A24B]/55"
                      : "bg-white/70 border-[#EFE6DC]"
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    {/* Avatar or frosted silhouette */}
                    <div className="relative w-11 h-11 rounded-xl bg-[#FAF6F0] border border-[#EFE6DC] flex items-center justify-center overflow-hidden shrink-0">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={def.sprites.idle}
                        alt={displayName}
                        draggable={false}
                        className={`w-9 h-9 object-contain transition-all ${
                          isUnlocked
                            ? ""
                            : "brightness-0 opacity-20 blur-[0.7px]"
                        }`}
                      />
                      {!isUnlocked && (
                        <Lock
                          size={11}
                          className="absolute text-[#8C5A3C]/70"
                        />
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[12.5px] font-semibold text-[#3A322C] truncate">
                          {displayName}
                        </span>
                        <span className="text-[10.5px] text-[#9A9084] shrink-0">
                          {def.personalityTag}
                        </span>
                      </div>

                      {isUnlocked ? (
                        <p className="text-[11px] text-[#8A7F73] truncate mt-0.5">
                          {def.speciesLabel}
                        </p>
                      ) : (
                        <div className="mt-1 space-y-1">
                          <div className="text-[10.5px] text-[#8C5A3C] tabular">
                            {canAfford
                              ? `零食已攒够（需 ${def.unlockPrice} 颗），可领养回家`
                              : `还差 ${remaining} 颗零食即可领养${def.defaultName}`}
                          </div>
                          <div className="h-[3.5px] w-full rounded-full bg-[#EFE7DB] overflow-hidden">
                            <div
                              className="h-full rounded-full transition-all duration-300"
                              style={{
                                width: `${progressPct}%`,
                                background: canAfford ? "#D46A43" : "#E5A24B",
                              }}
                            />
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Right Action */}
                    <div className="shrink-0">
                      {isActive ? (
                        <span className="text-[10.5px] px-2 py-1 rounded-full bg-[#FDF4E6] text-[#D46A43] font-medium">
                          陪伴中
                        </span>
                      ) : isUnlocked ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleUnlockOrSwitchPet(petId)}
                          className="text-[11px] px-2.5 py-1 rounded-full bg-[#3A322C] text-[#FAF6F0] hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-50"
                        >
                          {isBusy ? "切换中" : "出场"}
                        </button>
                      ) : canAfford ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleUnlockOrSwitchPet(petId)}
                          className="text-[11px] px-2.5 py-1 rounded-full bg-[#D46A43] text-white font-medium shadow-xs hover:opacity-92 transition-opacity cursor-pointer disabled:opacity-50"
                        >
                          {isBusy ? "领养中" : "领养回家"}
                        </button>
                      ) : (
                        <span className="tabular text-[10.5px] px-2 py-0.5 rounded-full bg-[#F5EFE6] text-[#9A9084]">
                          {def.unlockPrice} 颗
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Wardrobe section */}
          <div className="pt-3 border-t border-[#EFE6DC]">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[11.5px] font-medium text-[#8C5A3C]">
                轻装扮衣柜（为 {activePetName} 搭配）
              </span>
              <span className="text-[10.5px] text-[#9A9084]">
                独立记忆佩戴
              </span>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              {PET_ACCESSORIES.map((acc) => {
                const isUnlocked = petState.unlocked_accessories.includes(
                  acc.id
                );
                const isEquipped = activeAccessory === acc.id;
                const canAfford = petState.snacks_balance >= acc.price;
                const isBusy = busyAction === `acc:${acc.id}`;

                return (
                  <button
                    key={acc.id}
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleAccessoryClick(acc.id)}
                    className={`px-2.5 py-2 rounded-[11px] text-[11.5px] flex items-center justify-between gap-1.5 border transition-all cursor-pointer disabled:opacity-55 ${
                      isEquipped
                        ? "bg-[#3A322C] text-[#FAF6F0] border-[#3A322C] font-medium"
                        : isUnlocked
                        ? "bg-[#FAF6F0] text-[#3A322C] border-[#EFE6DC] hover:bg-[#F3ECE2]"
                        : canAfford
                        ? "bg-[#FDF4E6]/80 text-[#D46A43] border-[#E5A24B]/45 hover:bg-[#FDF4E6]"
                        : "bg-[#FAF6F0]/60 text-[#9A9084] border-[#EFE6DC]/80"
                    }`}
                  >
                    <span className="truncate">{acc.label}</span>
                    {isEquipped ? (
                      <span className="text-[10px] opacity-80 shrink-0">
                        佩戴中
                      </span>
                    ) : isUnlocked ? (
                      <span className="text-[10px] opacity-65 shrink-0">
                        免费
                      </span>
                    ) : (
                      <span className="tabular text-[10px] shrink-0 flex items-center gap-0.5">
                        <Lock size={9.5} />
                        {acc.price}颗
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* ==================== Tab 3: 秘密日记 ==================== */}
      {tab === "diary" && (
        <div className="p-4 space-y-3 max-h-[420px] flex flex-col">
          {/* Top action bar */}
          <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[#EFE6DC] shrink-0">
            <div className="min-w-0">
              <div className="text-[12px] font-semibold text-[#3A322C] flex items-center gap-1">
                <span className="text-[#E5A24B]">✦</span>
                <span>{weekTitle}</span>
              </div>
              <div className="text-[10.5px] text-[#9A9084]">
                每周一篇 · 团子第一人称手账
              </div>
            </div>

            {hasCurrentWeekDiary ? (
              <span className="text-[11px] px-2.5 py-1 rounded-full bg-[#EEF3EF] text-[#6B7C6E] font-medium shrink-0">
                本周手账已归档
              </span>
            ) : (
              <button
                type="button"
                disabled={generatingDiary || diaryLoading}
                onClick={() => void handleGenerateDiary()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#D46A43] text-white text-[11.5px] font-medium hover:opacity-92 transition-opacity cursor-pointer disabled:opacity-60 shrink-0"
              >
                {generatingDiary ? (
                  <>
                    <Loader2 size={12} className="animate-spin" />
                    <span>执笔中…</span>
                  </>
                ) : (
                  <>
                    <span>✦ 翻看本周秘密日记</span>
                  </>
                )}
              </button>
            )}
          </div>

          {/* Diary journal cards */}
          <div className="flex-1 min-h-0 overflow-y-auto space-y-2.5 pr-0.5">
            {diaryLoading ? (
              <div className="py-10 flex flex-col items-center justify-center gap-2 text-[12px] text-[#9A9084]">
                <Loader2 size={16} className="animate-spin text-[#E5A24B]" />
                <span>正在轻轻翻开手账本…</span>
              </div>
            ) : generatingDiary && diaries.length === 0 ? (
              <div className="py-10 text-center space-y-1.5">
                <p className="text-[12.5px] text-[#8C5A3C]">
                  {activePetName} 正在回忆这一周陪你的点滴…
                </p>
                <p className="text-[11px] text-[#9A9084]">
                  即将写成一篇专属的晨星小日记
                </p>
              </div>
            ) : diaries.length === 0 ? (
              <div className="py-10 text-center space-y-1.5">
                <p className="text-[12.5px] text-[#635B52]">
                  手账本里还没有秘密日记呢
                </p>
                <p className="text-[11px] text-[#9A9084]">
                  点击右上角「翻看本周秘密日记」，听听 {activePetName} 眼里的你
                </p>
              </div>
            ) : (
              diaries.map((d) => {
                const authorDef = getPetDefinition(d.pet_id);
                return (
                  <article
                    key={d.id}
                    className="p-3.5 rounded-[15px] bg-[#FAF6F0]/90 border border-[#EFE6DC] space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={authorDef.sprites.idle}
                          alt={d.pet_name}
                          draggable={false}
                          className="w-6 h-6 rounded-full object-contain bg-white border border-[#EFE6DC] shrink-0"
                        />
                        <span className="text-[11.5px] font-medium text-[#3A322C] truncate">
                          {d.pet_name}
                        </span>
                        <span className="text-[10.5px] text-[#9A9084] tabular shrink-0">
                          {d.period_label}
                        </span>
                      </div>
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-white/90 border border-[#EFE6DC] text-[#8C5A3C] shrink-0">
                        {d.mood_tag}
                      </span>
                    </div>

                    <h4 className="font-serif-journal text-[13.5px] font-semibold text-[#1F1C18]">
                      {d.title}
                    </h4>

                    <p className="text-[12px] leading-[1.7] text-[#4E4A45] whitespace-pre-wrap">
                      {d.content}
                    </p>
                  </article>
                );
              })
            )}
          </div>
        </div>
      )}
    </motion.div>
  );
}
