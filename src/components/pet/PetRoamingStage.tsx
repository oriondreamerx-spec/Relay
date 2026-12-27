"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import type { Task } from "@/types/relay";
import { getBeijingHour } from "@/lib/date";
import { getPetDefinition, pickRandomLine } from "./PetRegistry";
import { usePet } from "./PetContext";
import { PetNestPopover } from "./PetNestPopover";
import { PetSpriteRenderer } from "./PetSpriteRenderer";
import type {
  PetBubbleState,
  PetFacing,
  PetState,
  WaitingReminderTarget,
} from "./types";

interface FootstepMark {
  id: string;
  xPercent: number;
  yPx: number;
  facing: PetFacing;
}

interface PetRoamingStageProps {
  /** Exact Y offset (px) of the top border of the white cards below, relative to the stage's positioned parent */
  restingTopPx?: number;
  /** Waiting tasks with > 3 waiting days for gentle radar reminders */
  overdueWaiting?: WaitingReminderTarget[];
  /** Trigger bottom Dynamic Island ping draft directly from reminder bubble */
  onOpenPing?: (task: Task, personName: string) => void;
  /** Force compact mode (used on MobileCopilot < 768px) */
  compact?: boolean;
  /** Optional className override for positioning in compact containers */
  className?: string;
}

const DESKTOP_MIN_X = 38;
const DESKTOP_MAX_X = 94;
const PET_DESKTOP_SIZE = 104;
const PET_COMPACT_SIZE = 64;
/** How many px the pet's visible paws gently sink onto & press over the white card top border (10px ~ 14px) */
const CARD_OVERLAP_PX = 12;

function clamp(v: number, min: number, max: number) {
  return Math.max(min, Math.min(max, v));
}

function truncateTitle(title: string, maxLen = 10): string {
  const chars = Array.from(title.trim());
  if (chars.length <= maxLen) return title.trim();
  return `${chars.slice(0, maxLen).join("")}…`;
}

export function PetRoamingStage({
  restingTopPx = 112,
  overdueWaiting = [],
  onOpenPing,
  compact = false,
  className = "",
}: PetRoamingStageProps) {
  const {
    petState: remotePetState,
    activePetName,
    activeAccessory,
    lightMood,
    islandListening,
    celebrateSignal,
    greetingSignal,
  } = usePet();

  const petDef = useMemo(
    () => getPetDefinition(remotePetState.active_pet_id),
    [remotePetState.active_pet_id]
  );

  // Responsive compact check (< 768px)
  const [narrowViewport, setNarrowViewport] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(max-width: 767px)");
    const sync = () => setNarrowViewport(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  const isCompact = compact || narrowViewport;
  const petSize = isCompact ? PET_COMPACT_SIZE : PET_DESKTOP_SIZE;

  // Core motion state
  const [xPercent, setXPercent] = useState<number>(76);
  const [facing, setFacing] = useState<PetFacing>("left");
  const [petState, setPetState] = useState<PetState>(
    remotePetState.snooze_mode ? "snoozing" : "idle"
  );
  const [walkDurationSec, setWalkDurationSec] = useState<number>(1.8);
  const [celebrationTier, setCelebrationTier] = useState<
    "normal" | "luxury" | "matter"
  >("normal");

  // Dragging offset (px relative to resting position)
  const [isDragging, setIsDragging] = useState(false);
  const [dragOffset, setDragOffset] = useState<{ x: number; y: number }>({
    x: 0,
    y: 0,
  });

  // UI overlays: anchored frosted-glass bubble & 3-Tab Nest Popover
  const [bubble, setBubble] = useState<PetBubbleState | null>(null);
  const [nestOpen, setNestOpen] = useState(false);
  const [footsteps, setFootsteps] = useState<FootstepMark[]>([]);

  const stageRef = useRef<HTMLDivElement>(null);
  const xPercentRef = useRef(xPercent);
  xPercentRef.current = xPercent;

  const petStateRef = useRef(petState);
  petStateRef.current = petState;

  const isDraggingRef = useRef(isDragging);
  isDraggingRef.current = isDragging;

  const nestOpenRef = useRef(nestOpen);
  nestOpenRef.current = nestOpen;

  const dndSnoozeRef = useRef(remotePetState.snooze_mode);
  dndSnoozeRef.current = remotePetState.snooze_mode;

  const islandListeningRef = useRef(islandListening);
  islandListeningRef.current = islandListening;

  const overdueWaitingRef = useRef(overdueWaiting);
  overdueWaitingRef.current = overdueWaiting;

  const onOpenPingRef = useRef(onOpenPing);
  onOpenPingRef.current = onOpenPing;

  // Timers & refs
  const bubbleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bubbleHoveredRef = useRef(false);
  const stateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const walkEndTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const footstepIntervalRef = useRef<ReturnType<typeof setInterval> | null>(
    null
  );
  const clickTimestampsRef = useRef<number[]>([]);
  const lastCelebrateSeqRef = useRef<number>(0);
  const lastGreetingSeqRef = useRef<number>(0);
  const lastReminderTimeRef = useRef<number>(0);
  const reminderIdxRef = useRef<number>(0);
  const lateNightShownRef = useRef<boolean>(false);

  // Drag pointer tracking
  const dragSessionRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    hasMoved: boolean;
  } | null>(null);

  const clearActionTimers = useCallback(() => {
    if (stateTimerRef.current) {
      clearTimeout(stateTimerRef.current);
      stateTimerRef.current = null;
    }
    if (walkEndTimerRef.current) {
      clearTimeout(walkEndTimerRef.current);
      walkEndTimerRef.current = null;
    }
    if (footstepIntervalRef.current) {
      clearInterval(footstepIntervalRef.current);
      footstepIntervalRef.current = null;
    }
  }, []);

  const showBubble = useCallback(
    (
      text: string,
      opts?: {
        durationMs?: number;
        variant?: "default" | "celebrate" | "luxury" | "reminder";
        actionLabel?: string;
        onAction?: () => void;
      }
    ) => {
      if (!text) return;
      const durationMs = opts?.durationMs ?? 3800;
      const id = `b-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setBubble({
        id,
        text,
        durationMs,
        variant: opts?.variant ?? "default",
        actionLabel: opts?.actionLabel,
        onAction: opts?.onAction,
      });

      if (bubbleTimerRef.current) clearTimeout(bubbleTimerRef.current);
      bubbleTimerRef.current = setTimeout(() => {
        if (!bubbleHoveredRef.current) {
          setBubble((curr) => (curr?.id === id ? null : curr));
        }
      }, durationMs);
    },
    []
  );

  // Spawn 2~3 subtle pale-gold mini footsteps + stardust along the card top border while walking
  const spawnFootstepTrail = useCallback(
    (fromX: number, toX: number, dir: PetFacing, durationMs: number) => {
      if (isCompact) return;
      const stepsCount = Math.min(
        3,
        Math.max(2, Math.round(Math.abs(toX - fromX) / 11))
      );
      let emitted = 0;

      if (footstepIntervalRef.current)
        clearInterval(footstepIntervalRef.current);
      const stepDelay = Math.max(240, Math.floor(durationMs / (stepsCount + 1)));

      footstepIntervalRef.current = setInterval(() => {
        emitted += 1;
        if (emitted > stepsCount) {
          if (footstepIntervalRef.current) {
            clearInterval(footstepIntervalRef.current);
            footstepIntervalRef.current = null;
          }
          return;
        }
        const progress = emitted / (stepsCount + 1);
        const markX = fromX + (toX - fromX) * progress;
        const markId = `fp-${Date.now()}-${emitted}`;
        setFootsteps((prev) => [
          ...prev.slice(-4),
          {
            id: markId,
            xPercent: markX,
            yPx: restingTopPx - 2,
            facing: dir,
          },
        ]);
        setTimeout(() => {
          setFootsteps((prev) => prev.filter((f) => f.id !== markId));
        }, 2000);
      }, stepDelay);
    },
    [isCompact, restingTopPx]
  );

  // Move pet smoothly to target horizontal percentage (using personality walkSpeedFactor)
  const walkTo = useCallback(
    (targetX: number, onArrive?: () => void, speedMultiplier = 1) => {
      if (isCompact) {
        onArrive?.();
        return;
      }
      const clamped = clamp(targetX, DESKTOP_MIN_X, DESKTOP_MAX_X);
      const currentX = xPercentRef.current;
      const dist = Math.abs(clamped - currentX);

      if (dist < 2.2) {
        onArrive?.();
        return;
      }

      const nextFacing: PetFacing = clamped < currentX ? "left" : "right";
      const effectiveSpeed = petDef.physics.walkSpeedFactor * speedMultiplier;
      const durationSec = clamp(dist / (15 * effectiveSpeed), 0.75, 3.6);

      clearActionTimers();
      setFacing(nextFacing);
      setWalkDurationSec(durationSec);
      setPetState("walking");
      setXPercent(clamped);
      spawnFootstepTrail(currentX, clamped, nextFacing, durationSec * 1000);

      walkEndTimerRef.current = setTimeout(() => {
        if (footstepIntervalRef.current) {
          clearInterval(footstepIntervalRef.current);
          footstepIntervalRef.current = null;
        }
        if (onArrive) {
          onArrive();
        } else if (!dndSnoozeRef.current && !islandListeningRef.current) {
          setPetState("idle");
        }
      }, durationSec * 1000 + 60);
    },
    [isCompact, petDef.physics.walkSpeedFactor, clearActionTimers, spawnFootstepTrail]
  );

  // 1. Focus DND Snooze reaction (synced with Supabase pet_state.snooze_mode)
  useEffect(() => {
    if (remotePetState.snooze_mode) {
      clearActionTimers();
      setBubble(null);
      if (!isCompact) {
        setFacing("left");
        setWalkDurationSec(0.9);
        setXPercent(90);
      }
      setPetState("snoozing");
    } else {
      setPetState((prev) =>
        prev === "snoozing"
          ? islandListeningRef.current
            ? "listening"
            : "idle"
          : prev
      );
    }
  }, [remotePetState.snooze_mode, isCompact, clearActionTimers]);

  // 2. Remote echo with bottom Obsidian Dynamic Island
  useEffect(() => {
    if (remotePetState.snooze_mode || isDraggingRef.current) return;
    if (islandListening) {
      clearActionTimers();
      setPetState("listening");
    } else {
      setPetState((prev) => (prev === "listening" ? "idle" : prev));
    }
  }, [islandListening, remotePetState.snooze_mode, clearActionTimers]);

  // 3. Helium AI cached greeting bubble (shows gently for 4s then fades out)
  useEffect(() => {
    if (
      !greetingSignal ||
      greetingSignal.seq === lastGreetingSeqRef.current
    ) {
      return;
    }
    lastGreetingSeqRef.current = greetingSignal.seq;
    if (
      remotePetState.snooze_mode ||
      isDraggingRef.current ||
      nestOpenRef.current ||
      isCompact
    ) {
      return;
    }
    showBubble(greetingSignal.text, { durationMs: 4000 });
  }, [greetingSignal, remotePetState.snooze_mode, isCompact, showBubble]);

  // 4. Task / Matter completion → tiered snack reward celebration
  useEffect(() => {
    if (
      !celebrateSignal ||
      celebrateSignal.seq === lastCelebrateSeqRef.current
    ) {
      return;
    }
    lastCelebrateSeqRef.current = celebrateSignal.seq;
    if (remotePetState.snooze_mode || isDraggingRef.current) return;

    const amount = celebrateSignal.payload.snackAmount ?? 1;
    const tier = celebrateSignal.payload.tier ?? "normal";

    const triggerCelebrationPose = () => {
      setCelebrationTier(tier);
      setPetState("celebrating");
      const praise = pickRandomLine(petDef.lines.celebrate);

      let text: string;
      if (tier === "matter") {
        text = `「${truncateTitle(celebrateSignal.payload.taskTitle || "事项", 9)}」圆满完结！收获 +${amount} 颗晨光零食 ✨`;
      } else if (tier === "luxury") {
        text = `清掉久等旧账！收获 +${amount} 颗豪华零食 ✨ ${praise}`;
      } else {
        text = celebrateSignal.payload.taskTitle
          ? `「${truncateTitle(celebrateSignal.payload.taskTitle, 9)}」搞定！+${amount} 颗零食 · ${praise}`
          : `+${amount} 颗零食！${praise}`;
      }

      showBubble(text, {
        durationMs: tier === "normal" ? 3600 : 4400,
        variant: tier === "normal" ? "celebrate" : "luxury",
      });

      if (stateTimerRef.current) clearTimeout(stateTimerRef.current);
      stateTimerRef.current = setTimeout(
        () => {
          if (!dndSnoozeRef.current && !isDraggingRef.current) {
            setCelebrationTier("normal");
            setPetState(islandListeningRef.current ? "listening" : "idle");
          }
        },
        tier === "normal" ? 3200 : 4000
      );
    };

    if (isCompact) {
      triggerCelebrationPose();
      return;
    }

    const side = celebrateSignal.payload.side ?? "left";
    const targetX =
      side === "right" ? 76 + Math.random() * 8 : 45 + Math.random() * 12;
    walkTo(targetX, triggerCelebrationPose, 1.5);
  }, [
    celebrateSignal,
    remotePetState.snooze_mode,
    isCompact,
    petDef.lines.celebrate,
    showBubble,
    walkTo,
  ]);

  // 5. Autonomous personality-driven roaming, sunlight schedule, late-night care & waiting radar reminder
  useEffect(() => {
    if (isCompact) return;

    const initialReminderTimer = setTimeout(() => {
      if (
        dndSnoozeRef.current ||
        islandListeningRef.current ||
        isDraggingRef.current ||
        nestOpenRef.current ||
        petStateRef.current !== "idle"
      ) {
        return;
      }
      const list = overdueWaitingRef.current;
      if (list.length > 0 && Date.now() - lastReminderTimeRef.current > 28_000) {
        const target = list[reminderIdxRef.current % list.length];
        reminderIdxRef.current += 1;
        lastReminderTimeRef.current = Date.now();

        walkTo(78 + Math.random() * 7, () => {
          if (dndSnoozeRef.current || islandListeningRef.current) return;
          setPetState("listening");
          showBubble(
            `「${truncateTitle(target.task.title, 10)}」等 ${target.days} 天啦，要不要我帮你写催办话术？`,
            {
              durationMs: 6200,
              variant: "reminder",
              actionLabel: "去写催办话术",
              onAction: () => {
                setBubble(null);
                onOpenPingRef.current?.(target.task, target.personName);
              },
            }
          );
          stateTimerRef.current = setTimeout(() => {
            if (!dndSnoozeRef.current && !islandListeningRef.current) {
              setPetState("idle");
            }
          }, 5200);
        });
      }
    }, 8500);

    let loopTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleNextAction = () => {
      const baseDelay =
        petDef.physics.roamIntervalMs +
        (lightMood === "afternoon" ? 2500 : lightMood === "evening" ? 1500 : 0);
      const jitter = Math.random() * 4500;
      loopTimer = setTimeout(() => {
        if (
          !dndSnoozeRef.current &&
          !islandListeningRef.current &&
          !isDraggingRef.current &&
          !nestOpenRef.current &&
          petStateRef.current === "idle"
        ) {
          const hour = getBeijingHour();
          const roll = Math.random();
          const snoozeChance =
            lightMood === "afternoon"
              ? Math.min(0.62, petDef.physics.autoSnoozeChance + 0.16)
              : petDef.physics.autoSnoozeChance;

          if (hour >= 21 && (!lateNightShownRef.current || roll < 0.16)) {
            lateNightShownRef.current = true;
            showBubble(pickRandomLine(petDef.lines.lateNight), {
              durationMs: 4000,
            });
          } else if (
            overdueWaitingRef.current.length > 0 &&
            Date.now() - lastReminderTimeRef.current > 36_000 &&
            roll < 0.34
          ) {
            const list = overdueWaitingRef.current;
            const target = list[reminderIdxRef.current % list.length];
            reminderIdxRef.current += 1;
            lastReminderTimeRef.current = Date.now();

            walkTo(76 + Math.random() * 9, () => {
              if (dndSnoozeRef.current || islandListeningRef.current) return;
              setPetState("listening");
              showBubble(
                `「${truncateTitle(target.task.title, 10)}」等 ${target.days} 天啦，要不要我帮你写催办话术？`,
                {
                  durationMs: 6200,
                  variant: "reminder",
                  actionLabel: "去写催办话术",
                  onAction: () => {
                    setBubble(null);
                    onOpenPingRef.current?.(target.task, target.personName);
                  },
                }
              );
              stateTimerRef.current = setTimeout(() => {
                if (!dndSnoozeRef.current && !islandListeningRef.current) {
                  setPetState("idle");
                }
              }, 5200);
            });
          } else if (roll < snoozeChance) {
            // Orange cat naps casually much more often; shiba stays active
            setPetState("snoozing");
            stateTimerRef.current = setTimeout(
              () => {
                if (!dndSnoozeRef.current && !islandListeningRef.current) {
                  setPetState("idle");
                }
              },
              petDef.id === "orange_cat_mochi" ? 10500 : 8000
            );
          } else {
            // Casual roam — orange cat takes shorter whimsical hops; shiba patrols wide
            const span =
              petDef.id === "orange_cat_mochi"
                ? 18
                : petDef.id === "capybara_mochi"
                ? 22
                : DESKTOP_MAX_X - DESKTOP_MIN_X - 4;
            const nextX =
              petDef.id === "shiba_mochi"
                ? DESKTOP_MIN_X + 2 + Math.random() * span
                : clamp(
                    xPercentRef.current + (Math.random() - 0.5) * span * 2,
                    DESKTOP_MIN_X + 2,
                    DESKTOP_MAX_X - 2
                  );
            walkTo(nextX);
          }
        }
        scheduleNextAction();
      }, baseDelay + jitter);
    };

    scheduleNextAction();

    return () => {
      clearTimeout(initialReminderTimer);
      if (loopTimer) clearTimeout(loopTimer);
    };
  }, [isCompact, lightMood, petDef, showBubble, walkTo]);

  useEffect(() => {
    return () => {
      clearActionTimers();
      if (bubbleTimerRef.current) clearTimeout(bubbleTimerRef.current);
    };
  }, [clearActionTimers]);

  // Pointer interactions: separate Click vs Drag, single click vs personality easter egg
  const triggerPetClick = useCallback(() => {
    if (remotePetState.snooze_mode) {
      showBubble(pickRandomLine(petDef.lines.snoozing), { durationMs: 3200 });
      return;
    }

    const now = Date.now();
    const recent = clickTimestampsRef.current.filter((t) => now - t <= 3000);
    recent.push(now);
    clickTimestampsRef.current = recent;

    clearActionTimers();

    if (recent.length >= petDef.physics.easterEggClicks) {
      clickTimestampsRef.current = [];
      setPetState("easter_egg");
      showBubble(pickRandomLine(petDef.lines.easterEgg), {
        durationMs: 4200,
        variant: "celebrate",
      });
      stateTimerRef.current = setTimeout(() => {
        if (!dndSnoozeRef.current && !isDraggingRef.current) {
          setPetState(islandListeningRef.current ? "listening" : "idle");
        }
      }, 1300);
      return;
    }

    setPetState("petted");
    showBubble(pickRandomLine(petDef.lines.petted), { durationMs: 3500 });
    stateTimerRef.current = setTimeout(() => {
      if (!dndSnoozeRef.current && !isDraggingRef.current) {
        setPetState(islandListeningRef.current ? "listening" : "idle");
      }
    }, 1200);
  }, [remotePetState.snooze_mode, petDef, clearActionTimers, showBubble]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if (nestOpen) return;

    e.currentTarget.setPointerCapture(e.pointerId);
    dragSessionRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      hasMoved: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const session = dragSessionRef.current;
    if (!session || session.pointerId !== e.pointerId) return;
    if (isCompact) return;

    const dx = e.clientX - session.startClientX;
    const dy = e.clientY - session.startClientY;

    if (!session.hasMoved && Math.hypot(dx, dy) > 6) {
      session.hasMoved = true;
      clearActionTimers();
      setIsDragging(true);
      setPetState("picked_up");
      showBubble(pickRandomLine(petDef.lines.pickedUp), { durationMs: 2600 });
    }

    if (session.hasMoved) {
      const clampedDy = clamp(dy, -restingTopPx + 14, 36);
      setDragOffset({ x: dx, y: clampedDy });
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const session = dragSessionRef.current;
    if (!session || session.pointerId !== e.pointerId) return;
    dragSessionRef.current = null;

    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }

    if (session.hasMoved) {
      const stageWidth = stageRef.current?.clientWidth || 1000;
      const deltaPercent = (dragOffset.x / stageWidth) * 100;
      const nextX = clamp(
        xPercentRef.current + deltaPercent,
        DESKTOP_MIN_X,
        DESKTOP_MAX_X
      );
      setXPercent(nextX);
      setDragOffset({ x: 0, y: 0 });
      setIsDragging(false);
      setPetState(
        remotePetState.snooze_mode
          ? "snoozing"
          : islandListeningRef.current
          ? "listening"
          : "idle"
      );
      return;
    }

    triggerPetClick();
  };

  const handleMouseEnter = () => {
    if (isDragging || nestOpen || remotePetState.snooze_mode || bubble) return;
    const hour = getBeijingHour();
    const lines =
      hour >= 21
        ? petDef.lines.lateNight
        : lightMood === "morning"
        ? petDef.lines.morning
        : lightMood === "afternoon"
        ? petDef.lines.afternoon
        : petDef.lines.evening;
    showBubble(pickRandomLine(lines), { durationMs: 3600 });
  };

  const handleContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    setBubble(null);
    setNestOpen((prev) => !prev);
  };

  const handleDoubleClick = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setBubble(null);
    setNestOpen((prev) => !prev);
  };

  // Align visible paws (at visibleBottomRatio of 512x512 square) to sink CARD_OVERLAP_PX (12px) over white card top edge
  const visibleBottomPx = Math.round(petSize * petDef.visibleBottomRatio);
  const petTopPx = restingTopPx - visibleBottomPx + CARD_OVERLAP_PX;
  // Shadow sits directly along the card top edge underneath the pet
  const shadowTopInBoxPx = visibleBottomPx - CARD_OVERLAP_PX + 2;

  // Auto-flip bubble to top-left when pet approaches right viewport edge
  const bubbleFlipLeft = xPercent > 68;
  const popoverAlign: "left" | "right" =
    xPercent > 60 || isCompact ? "right" : "left";

  // Compact mode (Mobile < 768px — untouched layout behavior)
  if (isCompact) {
    return (
      <div
        className={`pointer-events-none absolute top-0 right-2 z-30 flex flex-col items-end ${className}`}
      >
        <div className="relative">
          <AnimatePresence>
            {bubble && !nestOpen && (
              <motion.div
                key={bubble.id}
                initial={{ opacity: 0, y: 5, scale: 0.94 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 3, scale: 0.94 }}
                transition={{ duration: 0.22 }}
                onClick={() => bubble.onAction?.()}
                className={`pointer-events-auto absolute right-[76%] bottom-[64%] w-max max-w-[215px] px-3 py-1.5 rounded-2xl bg-[#FFFDF9]/90 backdrop-blur-md border border-[#EFE6DC] shadow-[0_6px_20px_rgba(140,90,60,0.08)] text-[11.5px] leading-snug text-[#3A322C] flex items-start gap-1.5 ${
                  bubble.onAction ? "cursor-pointer hover:bg-[#FFFDF9]" : ""
                }`}
              >
                <span className="text-[#E5A24B] text-[10px] leading-[1.45] shrink-0">
                  ✦
                </span>
                <span>{bubble.text}</span>
                <span className="pointer-events-none absolute right-3 -bottom-[5px] w-2.5 h-2.5 rotate-45 bg-[#FFFDF9] border-r border-b border-[#EFE6DC]" />
              </motion.div>
            )}
          </AnimatePresence>

          <div
            role="button"
            tabIndex={0}
            aria-label={`${activePetName}，点击摸头，双击打开小窝`}
            onClick={triggerPetClick}
            onDoubleClick={handleDoubleClick}
            onContextMenu={handleContextMenu}
            className="pointer-events-auto relative cursor-pointer touch-manipulation"
            style={{ width: petSize, height: petSize }}
          >
            <div
              className="pointer-events-none absolute left-1/2 -translate-x-1/2 w-[40px] h-[7px] rounded-full bg-[#8C5A3C]/15 blur-[3.5px]"
              style={{ top: Math.round(petSize * 0.85) }}
            />
            <PetSpriteRenderer
              pet={petDef}
              state={petState}
              accessory={activeAccessory}
              facing="left"
              lightMood={lightMood}
              size={petSize}
              celebrationTier={celebrationTier}
            />
          </div>

          <AnimatePresence>
            {nestOpen && (
              <PetNestPopover
                align="right"
                onClose={() => setNestOpen(false)}
              />
            )}
          </AnimatePresence>
        </div>
      </div>
    );
  }

  // Desktop Out-of-Frame Transparent Roaming Stage (>= 768px)
  return (
    <div
      ref={stageRef}
      aria-label="晨光团子漫游层"
      className={`pointer-events-none absolute inset-x-0 top-0 z-30 overflow-visible ${className}`}
      style={{ height: restingTopPx + 28 }}
    >
      {/* Fading pale-gold mini footsteps & stardust trail along card top edge */}
      <AnimatePresence>
        {footsteps.map((mark) => (
          <motion.div
            key={mark.id}
            initial={{ opacity: 0.78, scale: 0.85 }}
            animate={{ opacity: 0, scale: 1.05 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 2, ease: "easeOut" }}
            className="pointer-events-none absolute -translate-x-1/2"
            style={{
              left: `${mark.xPercent}%`,
              top: mark.yPx,
            }}
          >
            <svg width="18" height="14" viewBox="0 0 18 14" fill="none">
              <ellipse
                cx="7"
                cy="8.5"
                rx="3.2"
                ry="2.3"
                fill="#E5A24B"
                opacity="0.58"
              />
              <circle cx="4.2" cy="5" r="1.2" fill="#E5A24B" opacity="0.58" />
              <circle cx="7.2" cy="3.8" r="1.2" fill="#E5A24B" opacity="0.58" />
              <circle
                cx="10.2"
                cy="5.2"
                r="1.15"
                fill="#E5A24B"
                opacity="0.58"
              />
              <circle
                cx="14.5"
                cy="3.5"
                r="1.15"
                fill="#F4C784"
                opacity="0.75"
              />
            </svg>
          </motion.div>
        ))}
      </AnimatePresence>

      {/* Pet Horizontal & Vertical Spring Anchor */}
      <motion.div
        className="pointer-events-none absolute"
        style={{
          top: petTopPx,
          marginLeft: -petSize / 2,
          width: petSize,
        }}
        animate={{
          left: `${xPercent}%`,
          x: dragOffset.x,
          y: dragOffset.y,
        }}
        transition={
          isDragging
            ? { type: "tween", duration: 0 }
            : petState === "walking"
            ? {
                left: { duration: walkDurationSec, ease: "easeInOut" },
                x: { type: "spring", stiffness: 260, damping: 20 },
                y: { type: "spring", stiffness: 260, damping: 18 },
              }
            : {
                left: { type: "spring", stiffness: 220, damping: 24 },
                x: { type: "spring", stiffness: 260, damping: 20 },
                y: { type: "spring", stiffness: 260, damping: 18 },
              }
        }
      >
        {/* Cohesive Anchored Frosted-Glass Bubble (~10px above head, auto-flips at right edge) */}
        <AnimatePresence>
          {bubble && !nestOpen && (
            <motion.div
              key={bubble.id}
              initial={{ opacity: 0, y: 6, scale: 0.94 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 4, scale: 0.94 }}
              transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
              onMouseEnter={() => {
                bubbleHoveredRef.current = true;
              }}
              onMouseLeave={() => {
                bubbleHoveredRef.current = false;
                if (bubbleTimerRef.current) clearTimeout(bubbleTimerRef.current);
                bubbleTimerRef.current = setTimeout(() => {
                  setBubble((curr) => (curr?.id === bubble.id ? null : curr));
                }, 1400);
              }}
              onClick={(e) => {
                if (!bubble.onAction) return;
                e.stopPropagation();
                bubble.onAction();
              }}
              style={{
                bottom: "74%",
              }}
              className={`pointer-events-auto absolute z-40 w-max max-w-[272px] px-3.5 py-2 rounded-2xl bg-[#FFFDF9]/90 backdrop-blur-md border shadow-[0_6px_20px_rgba(140,90,60,0.08)] text-[12px] leading-relaxed text-[#3A322C] flex items-start gap-1.5 ${
                bubble.variant === "luxury"
                  ? "border-[#E5A24B]/55"
                  : "border-[#EFE6DC]"
              } ${bubbleFlipLeft ? "right-[52%]" : "left-[52%]"} ${
                bubble.onAction
                  ? "cursor-pointer hover:bg-[#FFFDF9] hover:border-[#E5A24B]/55 transition-colors"
                  : ""
              }`}
            >
              <span className="text-[#E5A24B] text-[11px] leading-[1.55] shrink-0 select-none">
                ✦
              </span>
              <span className="min-w-0">
                <span>{bubble.text}</span>
                {bubble.actionLabel && (
                  <span className="ml-1.5 inline-flex items-center text-[11px] font-medium text-[#D46A43] underline decoration-[#D46A43]/40 underline-offset-2">
                    {bubble.actionLabel} →
                  </span>
                )}
              </span>

              {/* Refined pointer triangle pointing directly at the pet's head */}
              <span
                aria-hidden="true"
                className={`pointer-events-none absolute -bottom-[5.5px] w-2.5 h-2.5 rotate-45 bg-[#FFFDF9] border-r border-b ${
                  bubble.variant === "luxury"
                    ? "border-[#E5A24B]/55"
                    : "border-[#EFE6DC]"
                } ${bubbleFlipLeft ? "right-4" : "left-4"}`}
              />
            </motion.div>
          )}
        </AnimatePresence>

        {/* Interactive Pet Hit Area (ONLY this + bubble + popover receive pointer events) */}
        <div
          role="button"
          tabIndex={0}
          aria-label={`${activePetName}，点击摸头，拖动拎起，双击或右键打开小窝`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onMouseEnter={handleMouseEnter}
          onDoubleClick={handleDoubleClick}
          onContextMenu={handleContextMenu}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              triggerPetClick();
            }
          }}
          className={`pointer-events-auto relative select-none touch-none ${
            isDragging ? "cursor-grabbing" : "cursor-grab"
          }`}
          style={{ width: petSize, height: petSize }}
        >
          {/* Soft elliptical warm-brown contact shadow hugging the card top border */}
          <motion.div
            className="pointer-events-none absolute left-1/2 -translate-x-1/2 rounded-full bg-[#8C5A3C]/15 blur-[4px]"
            style={{
              top: shadowTopInBoxPx,
              width: 64,
              height: 10,
            }}
            animate={
              isDragging
                ? { scale: 0.5, opacity: 0.2 }
                : petState === "celebrating"
                ? { scale: [1, 0.68, 1], opacity: [0.9, 0.35, 0.9] }
                : petState === "snoozing"
                ? { scaleX: 1.16, opacity: 0.95 }
                : { scale: 1, opacity: 0.88 }
            }
            transition={
              petState === "celebrating"
                ? { duration: 0.88, repeat: Infinity, ease: "easeInOut" }
                : { duration: 0.25 }
            }
          />

          <PetSpriteRenderer
            pet={petDef}
            state={petState}
            accessory={activeAccessory}
            facing={facing}
            lightMood={lightMood}
            size={petSize}
            celebrationTier={celebrationTier}
          />
        </div>

        {/* Double-click / Right-click 3-Tab Frosted-Glass Nest Popover */}
        <AnimatePresence>
          {nestOpen && (
            <PetNestPopover
              align={popoverAlign}
              onClose={() => setNestOpen(false)}
            />
          )}
        </AnimatePresence>
      </motion.div>
    </div>
  );
}
