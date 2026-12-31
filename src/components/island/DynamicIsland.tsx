"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowRight,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  Clock,
  Loader2,
  PenLine,
  Plus,
  RotateCcw,
  Sparkles,
  Zap,
} from "lucide-react";
import type {
  ActiveStreamContext,
  ClarificationOption,
  StreamApiResponse,
  Task,
} from "@/types/relay";
import { isSameDayInTimezone } from "@/lib/date";
import {
  getVoiceKeyOption,
  hasConflictingModifier,
  matchesVoiceShortcutKey,
  type ShortcutSettings,
} from "@/lib/shortcuts";
import { usePetOptional } from "@/components/pet/PetContext";
import type { LocalSkillSummary, PendingDisambiguate } from "@/types/skills";

export type IslandMode = "idle" | "expanded" | "listening" | "ping" | "undo";

export type QueueItemStatus =
  | "queued"
  | "processing"
  | "done"
  | "clarification"
  | "error";

export interface StreamQueueItem {
  localId: string;
  rawInput: string;
  activeContext?: ActiveStreamContext | null;
  status: QueueItemStatus;
  summary?: string;
  eventId?: string;
  clarificationData?: {
    question: string;
    options: ClarificationOption[];
  };
  errorMessage?: string;
  errorCode?: string;
  selectedTaskId?: string;
  reverted?: boolean;
}

export interface PingIslandRequest {
  task: Task;
  personName: string;
  requestId: number;
}

export interface ExternalIslandResult {
  summary: string;
  eventId?: string;
  onUndo?: () => Promise<void>;
  requestId: number;
}

export type DynamicIslandContext = ActiveStreamContext;

interface DynamicIslandProps {
  tasks: Task[];
  serverDate: string;
  timezone: string;
  streamEventCount: number;
  activeContext: DynamicIslandContext | null;
  todayDone: number;
  todayTotal: number;
  waitingCount: number;
  nextScheduledLabel: string | null;
  isOffline: boolean;
  hasAsrModel?: boolean;
  shortcutSettings: ShortcutSettings;
  suspendVoiceShortcut?: boolean;
  pingRequest: PingIslandRequest | null;
  externalResult: ExternalIslandResult | null;
  onStreamSuccess: (res: StreamApiResponse) => Promise<void>;
  onFocusSuggested: (count: number) => Promise<void>;
  onUndoEvent: (eventId: string) => Promise<void>;
  onOpenSettings?: (tab?: "models" | "account") => void;
  localBridgeReady?: boolean;
  localSkills?: LocalSkillSummary[];
  pendingDisambiguate?: PendingDisambiguate | null;
  lastEmergencyStop?: { reason: string; at: number } | null;
  onSubmitDisambiguate?: (
    runId: string,
    selectedValue: string,
    selectedLabel?: string
  ) => void;
  onDismissEmergencyStop?: () => void;
  onFilesDropped?: (paths: string[]) => void;
  onOpenSkillDrawer?: (skillId?: string) => void;
  onNotify: (msg: string) => void;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

interface NativeSpeechEvent {
  type: "partial" | "final" | "error" | "end";
  text?: string;
  message?: string;
}

interface NativeWebkitBridge {
  messageHandlers?: {
    dawnSpeech?: {
      postMessage: (msg: string) => void;
    };
  };
}

const ISLAND_SPRING = {
  type: "spring" as const,
  stiffness: 390,
  damping: 30,
  mass: 0.85,
};

const COLD_START_EXAMPLES = [
  "明天10点开会",
  "开发票等财务回复",
  "某项任务已完成",
] as const;

const WAVE_BARS = [
  { h: 14, c: "#60A5FA", d: "0.0s" },
  { h: 24, c: "#818CF8", d: "0.1s" },
  { h: 18, c: "#C084FC", d: "0.2s" },
  { h: 26, c: "#F472B6", d: "0.05s" },
  { h: 20, c: "#FBBF24", d: "0.15s" },
  { h: 26, c: "#34D399", d: "0.25s" },
  { h: 16, c: "#38BDF8", d: "0.12s" },
  { h: 22, c: "#A78BFA", d: "0.08s" },
  { h: 12, c: "#60A5FA", d: "0.18s" },
];

const THINKING_PHASES = [
  "Gemini Helium 正在解析实体与脉络…",
  "正在匹配关联事项与协作人…",
  "正在写入晨光工作台…",
];

function truncateShortName(
  raw: string | null | undefined,
  maxChars = 6
): string {
  const clean = (raw ?? "").trim();
  if (!clean) return "";
  const chars = Array.from(clean);
  if (chars.length <= maxChars) return clean;
  return `${chars.slice(0, maxChars).join("")}…`;
}

function toSortableTimestamp(value: string | null | undefined): number {
  if (!value) return Number.MAX_SAFE_INTEGER;
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? `${value}T00:00:00+08:00`
    : value;
  const ms = Date.parse(normalized);
  return Number.isNaN(ms) ? Number.MAX_SAFE_INTEGER : ms;
}

function getIslandGeometry(
  mode: IslandMode,
  opts: { isBusy: boolean; undoExpanded: boolean }
): { width: number; borderRadius: number } {
  switch (mode) {
    case "idle":
      return opts.isBusy
        ? { width: 392, borderRadius: 24 }
        : { width: 376, borderRadius: 24 };
    case "expanded":
      return { width: 620, borderRadius: 26 };
    case "listening":
      return { width: 460, borderRadius: 27 };
    case "ping":
      return { width: 540, borderRadius: 26 };
    case "undo":
      return opts.undoExpanded
        ? { width: 520, borderRadius: 24 }
        : { width: 496, borderRadius: 25 };
  }
}

export function DynamicIsland({
  tasks,
  serverDate,
  timezone,
  streamEventCount,
  activeContext,
  todayDone,
  todayTotal,
  waitingCount,
  nextScheduledLabel,
  isOffline,
  hasAsrModel = false,
  shortcutSettings,
  suspendVoiceShortcut = false,
  pingRequest,
  externalResult,
  onStreamSuccess,
  onFocusSuggested,
  onUndoEvent,
  onOpenSettings,
  localBridgeReady = false,
  localSkills = [],
  pendingDisambiguate = null,
  lastEmergencyStop = null,
  onSubmitDisambiguate,
  onDismissEmergencyStop,
  onFilesDropped,
  onOpenSkillDrawer,
  onNotify,
}: DynamicIslandProps) {
  // Dimension 1: Island visual form
  const [mode, setMode] = useState<IslandMode>("idle");
  // True when user clicks/opens the island while a task is already processing (enters continuous rapid-fire mode)
  const [continuousMode, setContinuousMode] = useState(false);
  const [tickerIdx, setTickerIdx] = useState(0);
  const [input, setInput] = useState("");
  const [inlineHint, setInlineHint] = useState<string | null>(null);
  const inlineHintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [suggestingFocus, setSuggestingFocus] = useState(false);

  // Dimension 2: Strict FIFO serial background queue
  const [streamQueue, setStreamQueue] = useState<StreamQueueItem[]>([]);
  const processingRef = useRef(false);
  const wasBusyRef = useRef(false);
  const localSeqRef = useRef(0);

  // Brief completion banner shown inside expanded header
  const [lastDoneBanner, setLastDoneBanner] = useState<{
    localId: string;
    summary: string;
    eventId?: string;
  } | null>(null);
  const doneBannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Undo state (10s ring countdown, single or batch)
  const [undoItems, setUndoItems] = useState<
    Array<{
      localId: string;
      summary: string;
      eventId?: string;
      customUndo?: () => Promise<void>;
      reverted?: boolean;
    }>
  >([]);
  const [undoSeconds, setUndoSeconds] = useState(10);
  const [undoExpanded, setUndoExpanded] = useState(false);

  const activeContextRef = useRef<DynamicIslandContext | null>(activeContext);
  useEffect(() => {
    activeContextRef.current = activeContext;
  }, [activeContext]);

  // Voice state (Web Speech API + macOS native SFSpeechRecognizer bridge + Push-to-Talk)
  const [voiceText, setVoiceText] = useState("");
  const [isPushToTalk, setIsPushToTalk] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const nativeSpeechActiveRef = useRef(false);
  const voiceTranscriptRef = useRef("");
  const isPushToTalkRef = useRef(false);
  const pttStateRef = useRef<"idle" | "arming" | "recording" | "cancelled">("idle");
  const pttHoldTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pttStopFallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const releaseActionRef = useRef(shortcutSettings.releaseAction);

  useEffect(() => {
    releaseActionRef.current = shortcutSettings.releaseAction;
  }, [shortcutSettings.releaseAction]);

  // Thinking phase ticker
  const [thinkingIdx, setThinkingIdx] = useState(0);

  // Ping draft state
  const [pingTask, setPingTask] = useState<Task | null>(null);
  const [pingPerson, setPingPerson] = useState("对方");
  const [pingTone, setPingTone] = useState<"polite" | "direct">("polite");
  const [pingLoading, setPingLoading] = useState(false);
  const [pingFullText, setPingFullText] = useState("");
  const [pingVisibleText, setPingVisibleText] = useState("");
  const pingCacheRef = useRef<Map<string, string>>(new Map());

  const wrapperRef = useRef<HTMLDivElement>(null);
  const contentMeasureRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [contentHeight, setContentHeight] = useState<number | null>(null);

  // Derived queue metrics
  const processingItem = useMemo(
    () => streamQueue.find((q) => q.status === "processing") ?? null,
    [streamQueue]
  );
  const queuedItems = useMemo(
    () => streamQueue.filter((q) => q.status === "queued"),
    [streamQueue]
  );
  const doneItems = useMemo(
    () => streamQueue.filter((q) => q.status === "done" && !q.reverted),
    [streamQueue]
  );
  const clarificationItem = useMemo(
    () => streamQueue.find((q) => q.status === "clarification") ?? null,
    [streamQueue]
  );
  const errorItems = useMemo(
    () => streamQueue.filter((q) => q.status === "error"),
    [streamQueue]
  );

  const isQueueBusy = Boolean(processingItem) || queuedItems.length > 0;
  const pet = usePetOptional();

  // Remote echo with top Shiba Mochi pet: expanded / voice listening / ping / AI thinking
  useEffect(() => {
    if (!pet) return;
    const active =
      mode === "expanded" ||
      mode === "listening" ||
      mode === "ping" ||
      isQueueBusy ||
      suggestingFocus;
    pet.setIslandListening(active);
  }, [pet, mode, isQueueBusy, suggestingFocus]);

  useEffect(() => {
    return () => {
      pet?.setIslandListening(false);
    };
  }, [pet]);
  const activeBatchTotal =
    doneItems.length + (processingItem ? 1 : 0) + queuedItems.length;
  const currentStepIndex = Math.min(
    doneItems.length + 1,
    Math.max(activeBatchTotal, 1)
  );

  const getNativeSpeechHandler = () => {
    if (typeof window === "undefined") return null;
    const wk = (window as unknown as { webkit?: NativeWebkitBridge }).webkit;
    return wk?.messageHandlers?.dawnSpeech ?? null;
  };

  const getNativeSpeechVersion = () => {
    if (typeof window === "undefined") return 1;
    return (
      (window as unknown as { __dawnNativeSpeechVersion?: number })
        .__dawnNativeSpeechVersion ?? 1
    );
  };

  const clearPttTimers = useCallback(() => {
    if (pttHoldTimerRef.current) {
      clearTimeout(pttHoldTimerRef.current);
      pttHoldTimerRef.current = null;
    }
    if (pttStopFallbackTimerRef.current) {
      clearTimeout(pttStopFallbackTimerRef.current);
      pttStopFallbackTimerRef.current = null;
    }
  }, []);

  const stopSpeechRecognition = useCallback(() => {
    clearPttTimers();
    isPushToTalkRef.current = false;
    setIsPushToTalk(false);
    if (pttStateRef.current === "recording" || pttStateRef.current === "arming") {
      pttStateRef.current = "idle";
    }
    if (nativeSpeechActiveRef.current) {
      nativeSpeechActiveRef.current = false;
      try {
        getNativeSpeechHandler()?.postMessage("stop");
      } catch {
        // ignore
      }
    }
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onresult = null;
        recognitionRef.current.onerror = null;
        recognitionRef.current.onend = null;
        recognitionRef.current.abort();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    }
  }, [clearPttTimers]);

  const showInlineHint = useCallback((msg: string) => {
    setInlineHint(msg);
    if (inlineHintTimerRef.current) clearTimeout(inlineHintTimerRef.current);
    inlineHintTimerRef.current = setTimeout(() => setInlineHint(null), 3000);
  }, []);

  const flashDoneBanner = useCallback(
    (localId: string, summary: string, eventId?: string) => {
      setLastDoneBanner({ localId, summary, eventId });
      if (doneBannerTimerRef.current) clearTimeout(doneBannerTimerRef.current);
      doneBannerTimerRef.current = setTimeout(() => {
        setLastDoneBanner((curr) => (curr?.localId === localId ? null : curr));
      }, 4500);
    },
    []
  );

  const collapseToIdle = useCallback(() => {
    stopSpeechRecognition();
    setInlineHint(null);
    setUndoExpanded(false);
    setContinuousMode(false);
    setMode("idle");
  }, [stopSpeechRecognition]);

  const openExpanded = useCallback(
    (continuous = false) => {
      stopSpeechRecognition();
      setContinuousMode(continuous);
      setMode("expanded");
    },
    [stopSpeechRecognition]
  );

  const fillInputAndFocus = useCallback((nextValue: string) => {
    setInput(nextValue);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      const len = nextValue.length;
      el.setSelectionRange(len, len);
    });
  }, []);

  // Enqueue command immediately without blocking input
  const enqueueCommand = useCallback(
    (rawText: string, options?: { fromComposer?: boolean; keepExpanded?: boolean }) => {
      const text = rawText.trim();
      if (!text) return;

      localSeqRef.current += 1;
      const localId = `q-${Date.now()}-${localSeqRef.current}`;

      const capturedContext = activeContextRef.current
        ? { ...activeContextRef.current }
        : null;

      setStreamQueue((prev) => {
        // If previous batch already finished cleanly with no pending/error/clarify items, start fresh batch
        const hasActiveOrPending = prev.some(
          (i) =>
            i.status === "queued" ||
            i.status === "processing" ||
            i.status === "clarification" ||
            i.status === "error"
        );
        const base = hasActiveOrPending ? prev : [];
        return [
          ...base,
          {
            localId,
            rawInput: text,
            activeContext: capturedContext,
            status: "queued",
          },
        ];
      });

      if (options?.fromComposer) {
        setInput("");
        if (options.keepExpanded) {
          requestAnimationFrame(() => {
            textareaRef.current?.focus();
          });
        } else {
          // Single-item default: immediately collapse into the animated rainbow-border thinking pill
          setInlineHint(null);
          setMode("idle");
        }
      }
    },
    []
  );

  // Strict FIFO Serial Worker (only 1 POST /api/stream in flight at a time)
  useEffect(() => {
    if (processingRef.current) return;

    const nextItem = streamQueue.find((item) => item.status === "queued");
    if (!nextItem) {
      // Check if a busy batch just finished while collapsed in idle mode
      if (wasBusyRef.current) {
        wasBusyRef.current = false;
        const hasPendingAttention = streamQueue.some(
          (i) => i.status === "clarification" || i.status === "error"
        );
        const completedBatch = streamQueue.filter(
          (i) => i.status === "done" && !i.reverted
        );
        if (!hasPendingAttention && completedBatch.length > 0 && mode === "idle") {
          setUndoItems(
            completedBatch.map((i) => ({
              localId: i.localId,
              summary: i.summary || "已同步更新至手账工作台",
              eventId: i.eventId,
              reverted: false,
            }))
          );
          setUndoExpanded(false);
          setUndoSeconds(10);
          setMode("undo");
        }
      }
      return;
    }

    wasBusyRef.current = true;
    processingRef.current = true;

    const runItem = async () => {
      setStreamQueue((prev) =>
        prev.map((q) =>
          q.localId === nextItem.localId
            ? { ...q, status: "processing", errorMessage: undefined }
            : q
        )
      );

      if (isOffline) {
        setStreamQueue((prev) =>
          prev.map((q) =>
            q.localId === nextItem.localId
              ? {
                  ...q,
                  status: "error",
                  errorMessage: "网络已断开，无法连接 Gemini Helium 调度",
                }
              : q
          )
        );
        processingRef.current = false;
        return;
      }

      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 45000);

        const res = await fetch("/api/stream", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            raw_input: nextItem.rawInput,
            clarification_override: nextItem.selectedTaskId
              ? { selected_task_id: nextItem.selectedTaskId }
              : undefined,
            active_context: nextItem.activeContext ?? undefined,
          }),
          signal: controller.signal,
        });
        clearTimeout(timeout);

        const data = (await res.json()) as StreamApiResponse;

        if (!res.ok) {
          setStreamQueue((prev) =>
            prev.map((q) =>
              q.localId === nextItem.localId
                ? {
                    ...q,
                    status: "error",
                    errorMessage: data.error || "调度解析失败",
                    errorCode: data.code,
                  }
                : q
            )
          );
          return;
        }

        if (data.needs_clarification && data.clarification_options?.length) {
          setStreamQueue((prev) =>
            prev.map((q) =>
              q.localId === nextItem.localId
                ? {
                    ...q,
                    status: "clarification",
                    clarificationData: {
                      question:
                        data.clarification_question ||
                        "发现多个相似任务，您指的是哪一项？",
                      options: data.clarification_options!,
                    },
                  }
                : q
            )
          );
          return;
        }

        const summary = data.summary || "已同步更新至手账工作台";
        await onStreamSuccess(data);

        setStreamQueue((prev) =>
          prev.map((q) =>
            q.localId === nextItem.localId
              ? {
                  ...q,
                  status: "done",
                  summary,
                  eventId: data.event_id,
                  clarificationData: undefined,
                  errorMessage: undefined,
                }
              : q
          )
        );
        flashDoneBanner(nextItem.localId, summary, data.event_id);
      } catch (err) {
        const aborted = err instanceof DOMException && err.name === "AbortError";
        setStreamQueue((prev) =>
          prev.map((q) =>
            q.localId === nextItem.localId
              ? {
                  ...q,
                  status: "error",
                  errorMessage: aborted
                    ? "AI 响应超时，请重试"
                    : "网络连接异常，请重试",
                }
              : q
          )
        );
      } finally {
        processingRef.current = false;
      }
    };

    void runItem();
  }, [streamQueue, isOffline, mode, onStreamSuccess, flashDoneBanner]);

  // Idle ticker rotation every 4.5s
  useEffect(() => {
    if (mode !== "idle" || isQueueBusy) return;
    const timer = setInterval(() => {
      setTickerIdx((i) => i + 1);
    }, 4500);
    return () => clearInterval(timer);
  }, [mode, isQueueBusy]);

  // Thinking phase rotation while queue is busy
  useEffect(() => {
    if (!isQueueBusy) return;
    setThinkingIdx(0);
    const timer = setInterval(() => {
      setThinkingIdx((i) => (i + 1) % THINKING_PHASES.length);
    }, 1500);
    return () => clearInterval(timer);
  }, [isQueueBusy]);

  // 10-second Undo countdown in undo mode (pause countdown when user expands multi-item undo list)
  useEffect(() => {
    if (mode !== "undo" || undoExpanded) return;
    if (undoSeconds <= 0) {
      setMode("idle");
      return;
    }
    const timer = setTimeout(() => {
      setUndoSeconds((s) => s - 1);
    }, 1000);
    return () => clearTimeout(timer);
  }, [mode, undoSeconds, undoExpanded]);

  // Smooth typewriter reveal for ping draft
  useEffect(() => {
    if (mode !== "ping" || !pingFullText) return;
    if (pingVisibleText.length >= pingFullText.length) return;
    const timer = setTimeout(() => {
      setPingVisibleText(pingFullText.slice(0, pingVisibleText.length + 4));
    }, 24);
    return () => clearTimeout(timer);
  }, [mode, pingFullText, pingVisibleText]);

  // Measure inner content height smoothly (avoids Framer Motion `layout` scaleX/scaleY corner distortion)
  useEffect(() => {
    const el = contentMeasureRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const updateHeight = () => {
      const next = Math.ceil(el.getBoundingClientRect().height);
      if (next > 0) {
        setContentHeight((prev) => (prev === next ? prev : next));
      }
    };
    updateHeight();
    const ro = new ResizeObserver(updateHeight);
    ro.observe(el);
    return () => ro.disconnect();
  }, [mode, isQueueBusy, undoExpanded]);

  // Focus textarea immediately when opening expanded composer (place cursor at end of draft)
  useEffect(() => {
    if (mode !== "expanded") return;
    const focusTextarea = () => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus({ preventScroll: true });
      const len = el.value.length;
      el.setSelectionRange(len, len);
    };
    focusTextarea();
    const raf = requestAnimationFrame(focusTextarea);
    const t = setTimeout(focusTextarea, 60);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(t);
    };
  }, [mode]);

  // Auto-resize composer textarea
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 104)}px`;
  }, [input, mode]);

  // Global keyboard shortcuts: Cmd/Ctrl+K & Escape
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (mode === "expanded") {
          collapseToIdle();
        } else {
          openExpanded(isQueueBusy);
        }
        return;
      }
      if (e.key === "Escape" && mode !== "idle") {
        collapseToIdle();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mode, isQueueBusy, collapseToIdle, openExpanded]);

  // Click blank area outside island to collapse expanded mode (draft text is preserved)
  useEffect(() => {
    if (mode !== "expanded") return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target || !wrapperRef.current) return;
      if (!wrapperRef.current.contains(target)) {
        collapseToIdle();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [mode, collapseToIdle]);

  const handleSpokenResult = useCallback(
    (rawSpoken: string) => {
      const spoken = rawSpoken.trim();
      const wasPtt = isPushToTalkRef.current;
      isPushToTalkRef.current = false;
      setIsPushToTalk(false);
      pttStateRef.current = "idle";
      clearPttTimers();

      if (!spoken) {
        setMode((curr) => (curr === "listening" ? "idle" : curr));
        return;
      }

      if (wasPtt && releaseActionRef.current === "fill") {
        setMode("expanded");
        fillInputAndFocus(spoken);
      } else {
        enqueueCommand(spoken);
        setMode((curr) => (curr === "listening" ? "idle" : curr));
      }
    },
    [clearPttTimers, enqueueCommand, fillInputAndFocus]
  );

  // Register macOS native speech bridge callback (window.__dawnNativeSpeech)
  useEffect(() => {
    if (typeof window === "undefined") return;
    const win = window as unknown as {
      __dawnNativeSpeech?: (ev: NativeSpeechEvent) => void;
    };
    win.__dawnNativeSpeech = (ev: NativeSpeechEvent) => {
      if (ev.type === "partial") {
        const txt = (ev.text ?? "").trim();
        voiceTranscriptRef.current = txt;
        setVoiceText(txt);
      } else if (ev.type === "final") {
        nativeSpeechActiveRef.current = false;
        const txt = (ev.text ?? voiceTranscriptRef.current).trim();
        voiceTranscriptRef.current = "";
        setVoiceText("");
        handleSpokenResult(txt);
      } else if (ev.type === "error") {
        nativeSpeechActiveRef.current = false;
        voiceTranscriptRef.current = "";
        setVoiceText("");
        isPushToTalkRef.current = false;
        setIsPushToTalk(false);
        pttStateRef.current = "idle";
        clearPttTimers();
        setMode("expanded");
        showInlineHint(ev.message || "语音识别不可用，请检查系统麦克风与语音识别权限");
      } else if (ev.type === "end") {
        nativeSpeechActiveRef.current = false;
        const spoken = voiceTranscriptRef.current.trim();
        voiceTranscriptRef.current = "";
        setVoiceText("");
        handleSpokenResult(spoken);
      }
    };
    return () => {
      delete win.__dawnNativeSpeech;
    };
  }, [clearPttTimers, handleSpokenResult, showInlineHint]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      stopSpeechRecognition();
      if (inlineHintTimerRef.current) clearTimeout(inlineHintTimerRef.current);
      if (doneBannerTimerRef.current) clearTimeout(doneBannerTimerRef.current);
    };
  }, [stopSpeechRecognition]);

  // External result trigger (checkbox done / receive progress / focus suggest)
  useEffect(() => {
    if (!externalResult) return;
    const localId = `ext-${externalResult.requestId}`;
    if (mode === "expanded" || mode === "listening") {
      // Never interrupt active typing or voice capture
      flashDoneBanner(localId, externalResult.summary, externalResult.eventId);
      return;
    }
    setUndoItems([
      {
        localId,
        summary: externalResult.summary,
        eventId: externalResult.eventId,
        customUndo: externalResult.onUndo,
        reverted: false,
      },
    ]);
    setUndoExpanded(false);
    setUndoSeconds(10);
    setMode("undo");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalResult]);

  // Clipboard paste handler (Slot 1 default)
  const handleClipboardPaste = useCallback(async () => {
    const focusWithHint = () => {
      showInlineHint("请按 ⌘V / Ctrl+V 直接粘贴");
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (!el) return;
        el.focus();
        const len = el.value.length;
        el.setSelectionRange(len, len);
      });
    };

    if (typeof navigator === "undefined" || !navigator.clipboard?.readText) {
      focusWithHint();
      return;
    }

    try {
      const clipText = (await navigator.clipboard.readText()).trim();
      if (!clipText) {
        focusWithHint();
        return;
      }
      setInlineHint(null);
      const nextValue = input.trim()
        ? `${input.trimEnd()}\n${clipText}`
        : clipText;
      fillInputAndFocus(nextValue);
    } catch {
      focusWithHint();
    }
  }, [fillInputAndFocus, input, showInlineHint]);

  // AI focus-suggest action (Slot 3 fallback)
  const handleSuggestFocus = useCallback(async () => {
    if (suggestingFocus) return;
    if (isOffline) {
      showInlineHint("网络已断开，无法获取推荐");
      return;
    }
    setSuggestingFocus(true);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 32000);
    try {
      const res = await fetch("/api/ai/focus-suggest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apply: true }),
        signal: controller.signal,
      });
      const data = (await res.json().catch(() => ({}))) as {
        recommendations?: Array<{
          task_id: string;
          title: string;
          reason: string;
        }>;
        error?: string;
        message?: string;
      };
      if (!res.ok) {
        const reason = data.error || `请求失败（HTTP ${res.status}）`;
        showInlineHint(`推荐今日焦点失败：${reason}`);
        onNotify(`推荐今日焦点失败：${reason}`);
      } else if (!data.recommendations || data.recommendations.length === 0) {
        showInlineHint(data.message || "当前暂无可推荐的待办任务");
      } else {
        await onFocusSuggested(data.recommendations.length);
      }
    } catch (err) {
      const reason =
        err instanceof Error && err.name === "AbortError"
          ? "请求超时（>30s），请稍后重试"
          : err instanceof Error
            ? err.message
            : "网络连接异常";
      showInlineHint(`推荐今日焦点失败：${reason}`);
      onNotify(`推荐今日焦点失败：${reason}`);
    } finally {
      clearTimeout(timer);
      setSuggestingFocus(false);
    }
  }, [isOffline, onFocusSuggested, onNotify, showInlineHint, suggestingFocus]);

  // Fetch AI ping draft inside island
  const fetchPingDraft = useCallback(
    async (task: Task, personName: string, tone: "polite" | "direct") => {
      setPingTask(task);
      setPingPerson(personName || "对方");
      setPingTone(tone);
      setMode("ping");

      const cacheKey = `${task.id}:${tone}`;
      const cached = pingCacheRef.current.get(cacheKey);
      if (cached) {
        setPingLoading(false);
        setPingFullText(cached);
        setPingVisibleText("");
        return;
      }

      setPingLoading(true);
      setPingFullText("");
      setPingVisibleText("");

      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 30000);
        const res = await fetch("/api/ai/ping-draft", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ task_id: task.id, tone }),
          signal: controller.signal,
        });
        clearTimeout(timeout);

        const data = (await res.json()) as {
          draft?: string;
          person_name?: string;
          error?: string;
        };
        if (!res.ok || !data.draft) {
          setPingLoading(false);
          onNotify(data.error || "生成催办话术失败，请重试");
          setMode("idle");
          return;
        }
        if (data.person_name) setPingPerson(data.person_name);
        pingCacheRef.current.set(cacheKey, data.draft);
        setPingLoading(false);
        setPingFullText(data.draft);
        setPingVisibleText("");
      } catch {
        setPingLoading(false);
        onNotify(
          isOffline
            ? "当前处于离线状态，恢复网络后即可生成话术"
            : "生成话术超时或网络异常，请稍后重试"
        );
        setMode("idle");
      }
    },
    [isOffline, onNotify]
  );

  useEffect(() => {
    if (!pingRequest) return;
    stopSpeechRecognition();
    void fetchPingDraft(pingRequest.task, pingRequest.personName, "polite");
  }, [pingRequest, fetchPingDraft, stopSpeechRecognition]);

  // Voice capture: prefers macOS native SFSpeechRecognizer in Dawn.app, falls back to Web Speech API
  const startVoiceCapture = useCallback(
    (opts?: { pushToTalk?: boolean }) => {
      if (typeof window === "undefined") return;

      const ptt = Boolean(opts?.pushToTalk);
      stopSpeechRecognition();
      voiceTranscriptRef.current = "";
      setVoiceText("");
      isPushToTalkRef.current = ptt;
      setIsPushToTalk(ptt);
      if (ptt) {
        pttStateRef.current = "recording";
      }

      // Path A: Native macOS Dawn.app SFSpeechRecognizer bridge
      const nativeHandler = getNativeSpeechHandler();
      if (nativeHandler) {
        nativeSpeechActiveRef.current = true;
        setMode("listening");
        try {
          const action =
            ptt && getNativeSpeechVersion() >= 2 ? "start_ptt" : "start";
          nativeHandler.postMessage(action);
        } catch {
          nativeSpeechActiveRef.current = false;
          isPushToTalkRef.current = false;
          setIsPushToTalk(false);
          pttStateRef.current = "idle";
          setMode("expanded");
          showInlineHint("无法启动原生语音识别，已切换至文字输入");
        }
        return;
      }

      // Path B: Browser Web Speech API
      const win = window as unknown as {
        SpeechRecognition?: new () => SpeechRecognitionLike;
        webkitSpeechRecognition?: new () => SpeechRecognitionLike;
      };
      const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;

      if (!SpeechRec) {
        isPushToTalkRef.current = false;
        setIsPushToTalk(false);
        pttStateRef.current = "idle";
        setMode("expanded");
        showInlineHint(
          hasAsrModel
            ? "当前浏览器不支持实时语音，请直接打字或使用系统听写"
            : "当前网络暂不支持浏览器实时语音，可直接打字或使用系统输入法听写"
        );
        return;
      }

      setMode("listening");

      try {
        const rec = new SpeechRec();
        rec.lang = "zh-CN";
        rec.continuous = ptt;
        rec.interimResults = true;

        rec.onresult = (event) => {
          let finalStr = "";
          let interimStr = "";
          for (let i = 0; i < event.results.length; i++) {
            const item = event.results[i];
            if (item.isFinal) finalStr += item[0].transcript;
            else interimStr += item[0].transcript;
          }
          const combined = (finalStr + interimStr).trim();
          voiceTranscriptRef.current = combined;
          setVoiceText(combined);
        };

        rec.onerror = (e) => {
          const wasPtt = isPushToTalkRef.current;
          stopSpeechRecognition();
          const code = e.error || "";
          if (code === "not-allowed" || code === "service-not-allowed") {
            setMode("expanded");
            showInlineHint("未获得麦克风或语音识别权限，请在系统设置中允许");
          } else if (code === "no-speech") {
            setMode("idle");
            if (!wasPtt) {
              onNotify("未检测到语音输入");
            }
          } else if (code === "network") {
            setMode("expanded");
            showInlineHint(
              "当前网络暂不支持浏览器实时语音，可直接打字或使用系统输入法听写"
            );
          } else if (code !== "aborted") {
            setMode("expanded");
            showInlineHint("当前环境暂不支持网页语音，请使用文字或系统听写");
          }
        };

        rec.onend = () => {
          recognitionRef.current = null;
          const spoken = voiceTranscriptRef.current.trim();
          voiceTranscriptRef.current = "";
          setVoiceText("");
          handleSpokenResult(spoken);
        };

        recognitionRef.current = rec;
        rec.start();
      } catch {
        isPushToTalkRef.current = false;
        setIsPushToTalk(false);
        pttStateRef.current = "idle";
        setMode("expanded");
        showInlineHint("无法启动语音聆听，请直接输入文字");
      }
    },
    [handleSpokenResult, onNotify, showInlineHint, stopSpeechRecognition]
  );

  const finishPushToTalk = useCallback(() => {
    if (pttStateRef.current !== "recording") return;
    pttStateRef.current = "idle";
    if (pttHoldTimerRef.current) {
      clearTimeout(pttHoldTimerRef.current);
      pttHoldTimerRef.current = null;
    }

    // Path A: Native macOS bridge
    if (nativeSpeechActiveRef.current) {
      if (getNativeSpeechVersion() >= 2) {
        try {
          getNativeSpeechHandler()?.postMessage("finish");
        } catch {
          const spoken = voiceTranscriptRef.current.trim();
          voiceTranscriptRef.current = "";
          stopSpeechRecognition();
          setVoiceText("");
          handleSpokenResult(spoken);
          return;
        }
        // Safety fallback if native final event doesn't arrive within 900ms
        pttStopFallbackTimerRef.current = setTimeout(() => {
          if (!nativeSpeechActiveRef.current) return;
          const spoken = voiceTranscriptRef.current.trim();
          voiceTranscriptRef.current = "";
          stopSpeechRecognition();
          setVoiceText("");
          handleSpokenResult(spoken);
        }, 900);
      } else {
        const spoken = voiceTranscriptRef.current.trim();
        voiceTranscriptRef.current = "";
        stopSpeechRecognition();
        setVoiceText("");
        handleSpokenResult(spoken);
      }
      return;
    }

    // Path B: Browser Web Speech API
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        const spoken = voiceTranscriptRef.current.trim();
        voiceTranscriptRef.current = "";
        stopSpeechRecognition();
        setVoiceText("");
        handleSpokenResult(spoken);
        return;
      }
      // Safety fallback if browser onend doesn't fire within 900ms
      pttStopFallbackTimerRef.current = setTimeout(() => {
        if (!recognitionRef.current) return;
        const spoken = voiceTranscriptRef.current.trim();
        voiceTranscriptRef.current = "";
        stopSpeechRecognition();
        setVoiceText("");
        handleSpokenResult(spoken);
      }, 900);
      return;
    }

    const spoken = voiceTranscriptRef.current.trim();
    voiceTranscriptRef.current = "";
    setVoiceText("");
    handleSpokenResult(spoken);
  }, [handleSpokenResult, stopSpeechRecognition]);

  // Global Push-to-Talk hold listener (e.g. Hold Command -> record, Release -> send)
  useEffect(() => {
    if (typeof window === "undefined") return;

    const cancelArming = () => {
      if (pttHoldTimerRef.current) {
        clearTimeout(pttHoldTimerRef.current);
        pttHoldTimerRef.current = null;
      }
      if (pttStateRef.current === "arming") {
        pttStateRef.current = "cancelled";
      }
    };

    const cancelVoiceRecording = () => {
      if (pttHoldTimerRef.current) {
        clearTimeout(pttHoldTimerRef.current);
        pttHoldTimerRef.current = null;
      }
      const wasRecording =
        pttStateRef.current === "recording" || mode === "listening";
      voiceTranscriptRef.current = "";
      stopSpeechRecognition();
      setVoiceText("");
      pttStateRef.current = "cancelled";
      setMode("idle");
      if (wasRecording) {
        onNotify("已取消语音输入");
      }
    };

    const win = window as unknown as {
      __dawnCancelHold?: () => void;
      __dawnCancelVoice?: () => void;
    };
    win.__dawnCancelHold = cancelArming;
    win.__dawnCancelVoice = cancelVoiceRecording;

    if (!shortcutSettings.voiceEnabled || suspendVoiceShortcut) {
      if (pttStateRef.current === "arming") {
        cancelArming();
        pttStateRef.current = "idle";
      }
      return () => {
        delete win.__dawnCancelHold;
        delete win.__dawnCancelVoice;
      };
    }

    const onKeyDown = (e: KeyboardEvent) => {
      const isTrigger = matchesVoiceShortcutKey(e, shortcutSettings.voiceKey);

      if (isTrigger) {
        if (e.repeat) return;
        if (hasConflictingModifier(e, shortcutSettings.voiceKey)) return;
        if (pttStateRef.current === "recording" || mode === "listening") return;

        if (pttHoldTimerRef.current) clearTimeout(pttHoldTimerRef.current);
        pttStateRef.current = "arming";
        pttHoldTimerRef.current = setTimeout(() => {
          pttHoldTimerRef.current = null;
          if (pttStateRef.current !== "arming") return;
          startVoiceCapture({ pushToTalk: true });
        }, shortcutSettings.holdDelayMs);
        return;
      }

      // While Push-to-Talk is actively recording: pressing ANY other key cancels voice cleanly
      if (pttStateRef.current === "recording") {
        e.preventDefault();
        e.stopPropagation();
        cancelVoiceRecording();
        return;
      }

      // While arming: any other key means user is pressing a combo (e.g. Cmd+C, Cmd+K), cancel hold
      if (pttStateRef.current === "arming") {
        cancelArming();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (!matchesVoiceShortcutKey(e, shortcutSettings.voiceKey)) return;
      if (pttStateRef.current === "arming") {
        if (pttHoldTimerRef.current) {
          clearTimeout(pttHoldTimerRef.current);
          pttHoldTimerRef.current = null;
        }
        pttStateRef.current = "idle";
      } else if (pttStateRef.current === "cancelled") {
        pttStateRef.current = "idle";
      } else if (pttStateRef.current === "recording") {
        finishPushToTalk();
      }
    };

    const onBlur = () => {
      if (pttStateRef.current === "arming") {
        if (pttHoldTimerRef.current) {
          clearTimeout(pttHoldTimerRef.current);
          pttHoldTimerRef.current = null;
        }
        pttStateRef.current = "idle";
      } else if (pttStateRef.current === "recording") {
        finishPushToTalk();
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("blur", onBlur);

    return () => {
      delete win.__dawnCancelHold;
      delete win.__dawnCancelVoice;
      if (pttHoldTimerRef.current) {
        clearTimeout(pttHoldTimerRef.current);
        pttHoldTimerRef.current = null;
      }
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("blur", onBlur);
    };
  }, [
    shortcutSettings.voiceEnabled,
    shortcutSettings.voiceKey,
    shortcutSettings.holdDelayMs,
    suspendVoiceShortcut,
    mode,
    onNotify,
    startVoiceCapture,
    finishPushToTalk,
    stopSpeechRecognition,
  ]);

  const handleConfirmVoiceSend = useCallback(() => {
    const spoken = (voiceText || voiceTranscriptRef.current).trim();
    voiceTranscriptRef.current = "";
    stopSpeechRecognition();
    setVoiceText("");
    if (spoken) {
      enqueueCommand(spoken);
    }
    setMode("idle");
  }, [enqueueCommand, stopSpeechRecognition, voiceText]);

  // Queue item actions: clarification, retry, restore to input, undo
  const handleSelectClarification = useCallback(
    (localId: string, taskId: string) => {
      setStreamQueue((prev) =>
        prev.map((q) =>
          q.localId === localId
            ? {
                ...q,
                status: "queued",
                selectedTaskId: taskId,
                clarificationData: undefined,
              }
            : q
        )
      );
    },
    []
  );

  const handleDismissQueueItem = useCallback((localId: string) => {
    setStreamQueue((prev) => prev.filter((q) => q.localId !== localId));
  }, []);

  const handleRetryErrorItem = useCallback((localId: string) => {
    setStreamQueue((prev) =>
      prev.map((q) =>
        q.localId === localId
          ? { ...q, status: "queued", errorMessage: undefined }
          : q
      )
    );
  }, []);

  const handleRestoreErrorToInput = useCallback(
    (item: StreamQueueItem) => {
      setStreamQueue((prev) => prev.filter((q) => q.localId !== item.localId));
      setMode("expanded");
      const nextVal = input.trim()
        ? `${input.trimEnd()}\n${item.rawInput}`
        : item.rawInput;
      fillInputAndFocus(nextVal);
    },
    [fillInputAndFocus, input]
  );

  const handleUndoByEventId = useCallback(
    async (
      eventId: string | undefined,
      localId?: string,
      customUndo?: () => Promise<void>
    ) => {
      if (!eventId && !customUndo) {
        setMode("idle");
        return;
      }
      if (localId) {
        setStreamQueue((prev) =>
          prev.map((q) =>
            q.localId === localId ? { ...q, reverted: true } : q
          )
        );
        setUndoItems((prev) =>
          prev.map((u) =>
            u.localId === localId ? { ...u, reverted: true } : u
          )
        );
        if (lastDoneBanner?.localId === localId) {
          setLastDoneBanner(null);
        }
      }
      if (customUndo) {
        await customUndo();
      } else if (eventId) {
        await onUndoEvent(eventId);
      }
    },
    [lastDoneBanner?.localId, onUndoEvent]
  );

  async function handleCopyPing() {
    const text = pingFullText || pingVisibleText;
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand("copy");
      } catch {
        // ignore
      }
      document.body.removeChild(ta);
    }
    onNotify("微信催办话术已复制");
    setMode("idle");
  }

  // Dynamic 3-slot computation (zero LLM calls, derived from local state)
  const isColdStart = streamEventCount < 3;

  const slot2Data = useMemo(() => {
    const waitingTasks = tasks
      .filter((t) => t.status === "waiting" && Boolean(t.title?.trim()))
      .sort(
        (a, b) =>
          toSortableTimestamp(
            a.waiting_since || a.first_seen_date || a.created_at
          ) -
          toSortableTimestamp(
            b.waiting_since || b.first_seen_date || b.created_at
          )
      );
    if (waitingTasks.length > 0) {
      const target = waitingTasks[0];
      return {
        kind: "waiting" as const,
        label: `更新「${truncateShortName(target.title)}」进展`,
        fillText: `关于「${target.title}」的新进展：`,
      };
    }

    const todoTasks = tasks
      .filter((t) => t.status === "todo" && Boolean(t.title?.trim()))
      .sort(
        (a, b) =>
          toSortableTimestamp(a.created_at) - toSortableTimestamp(b.created_at)
      );
    if (todoTasks.length > 0) {
      const target = todoTasks[0];
      return {
        kind: "todo" as const,
        label: `推进「${truncateShortName(target.title)}」`,
        fillText: `关于「${target.title}」：`,
      };
    }

    return {
      kind: "empty" as const,
      label: "记一条新待办",
      fillText: "待办：",
    };
  }, [tasks]);

  const slot3ScheduleTask = useMemo(() => {
    const nowMs = Date.now();
    const todayScheduled = tasks
      .filter((t) => {
        if (t.status === "archived" || !t.due_time || !t.title?.trim()) {
          return false;
        }
        return isSameDayInTimezone(t.due_time, serverDate, timezone);
      })
      .map((t) => ({
        task: t,
        diff: Math.abs(Date.parse(t.due_time!) - nowMs),
      }))
      .filter((item) => !Number.isNaN(item.diff))
      .sort((a, b) => a.diff - b.diff);

    return todayScheduled[0]?.task ?? null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks, serverDate, timezone, mode]);

  // Generic Finder drag-and-drop warm-amber drop state (DawnDragWebView custom events)
  const [fileDragInfo, setFileDragInfo] = useState<{
    count: number;
    extensions: string[];
  } | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onDragEnter = (e: Event) => {
      const detail = (
        e as CustomEvent<{ count?: number; extensions?: string[] }>
      ).detail;
      setFileDragInfo({
        count: detail?.count ?? 1,
        extensions: detail?.extensions ?? [],
      });
    };
    const onDragLeave = () => setFileDragInfo(null);
    const onFileDrop = (e: Event) => {
      setFileDragInfo(null);
      const detail = (e as CustomEvent<{ paths?: string[] }>).detail;
      if (detail?.paths?.length && onFilesDropped) {
        onFilesDropped(detail.paths);
      }
    };
    window.addEventListener("dawn:file-drag-enter", onDragEnter);
    window.addEventListener("dawn:file-drag-leave", onDragLeave);
    window.addEventListener("dawn:file-drop", onFileDrop);
    return () => {
      window.removeEventListener("dawn:file-drag-enter", onDragEnter);
      window.removeEventListener("dawn:file-drag-leave", onDragLeave);
      window.removeEventListener("dawn:file-drop", onFileDrop);
    };
  }, [onFilesDropped]);

  // Dynamic local skill intent match driven strictly by installed skill.yaml triggers.intents
  const matchedLocalSkill = useMemo(() => {
    if (!localBridgeReady || !onOpenSkillDrawer || !localSkills.length) {
      return null;
    }
    const q = input.trim().toLowerCase();
    if (!q) return null;
    for (const sk of localSkills) {
      if (!sk.enabled) continue;
      const intents = sk.triggers?.intents || [];
      if (
        intents.some(
          (kw) => kw.trim() && q.includes(kw.trim().toLowerCase())
        )
      ) {
        return sk;
      }
    }
    return null;
  }, [localBridgeReady, localSkills, onOpenSkillDrawer, input]);

  // Geometry & progress calculations
  const geom = getIslandGeometry(mode, {
    isBusy: isQueueBusy,
    undoExpanded,
  });
  const miniCirc = 2 * Math.PI * 8.5;
  const miniRatio = todayTotal > 0 ? todayDone / todayTotal : 1;
  const miniOffset = miniCirc * (1 - miniRatio);

  const undoCirc = 2 * Math.PI * 8;
  const undoOffset = undoCirc * (1 - undoSeconds / 10);

  const compactTickers = [
    nextScheduledLabel ||
      (todayTotal > 0
        ? `今日闭环 ${todayDone}/${todayTotal} · 轻按记录进展`
        : "晨光就绪 · ⌘K 随时倾倒任务"),
    waitingCount > 0
      ? `${waitingCount} 项等待中 · ⌘K 随时记录`
      : "所有协作顺畅推进中 · ⌘K 速记",
  ];
  const currentTicker = compactTickers[tickerIdx % compactTickers.length];

  const activeUndoItems = undoItems.filter((u) => !u.reverted);
  const latestUndoItem = activeUndoItems[activeUndoItems.length - 1] ?? null;

  // Floating attention bar (for collapsed/idle mode when clarification or error needs user action)
  const showFloatingAttention =
    mode !== "expanded" &&
    mode !== "ping" &&
    (Boolean(clarificationItem) || errorItems.length > 0);

  return (
    <div
      ref={wrapperRef}
      className="di-wrapper flex-col !items-center gap-2"
      role="region"
      aria-label="Dawn 灵动岛"
    >
      {/* 底座级通用浮出条：Finder 暖琥珀拖放态 / 一秒消歧（最多3项） / 50ms 物理急停轻提示 */}
      <AnimatePresence>
        {fileDragInfo && (
          <motion.div
            key="dawn-file-drop-amber"
            initial={{ opacity: 0, y: 8, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.96 }}
            transition={{ duration: 0.16 }}
            className="pointer-events-auto max-w-[min(520px,calc(100vw-24px))] rounded-full bg-[#3A2815]/95 text-[#FDF4E6] border border-[#E5A24B]/60 px-4 py-2 shadow-2xl flex items-center gap-2 text-[12px] backdrop-blur-md"
          >
            <span className="w-2 h-2 rounded-full bg-[#E5A24B] shadow-[0_0_8px_rgba(229,162,75,0.9)] shrink-0" />
            <span>
              松手投放 {fileDragInfo.count} 个本地文件
              {fileDragInfo.extensions.length > 0
                ? `（${fileDragInfo.extensions.join(" / ")}）`
                : ""}
              至技能运行时自动匹配
            </span>
          </motion.div>
        )}

        {pendingDisambiguate &&
          pendingDisambiguate.run_id &&
          onSubmitDisambiguate && (
            <motion.div
              key="dawn-disambiguate"
              initial={{ opacity: 0, y: 8, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 6, scale: 0.96 }}
              transition={{ duration: 0.16 }}
              className="pointer-events-auto max-w-[min(560px,calc(100vw-24px))] rounded-[20px] bg-[#1A1714]/95 text-[#FAF6F0] border border-[#E5A24B]/35 px-3.5 py-2.5 shadow-2xl space-y-2 backdrop-blur-md"
            >
              <div className="flex items-center gap-2 text-[12px]">
                <span className="w-2 h-2 rounded-full bg-[#E5A24B] shrink-0" />
                <span className="text-white/95">
                  {pendingDisambiguate.question}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 max-h-[160px] overflow-y-auto no-scrollbar">
                {pendingDisambiguate.options.slice(0, 24).map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() =>
                      onSubmitDisambiguate(
                        pendingDisambiguate.run_id!,
                        opt.value,
                        opt.label
                      )
                    }
                    className="shrink-0 whitespace-nowrap px-3 py-1 rounded-full bg-white/12 hover:bg-white/22 border border-white/15 text-[11.5px] text-white cursor-pointer"
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </motion.div>
          )}

        {lastEmergencyStop && (
          <motion.div
            key="dawn-estop-banner"
            initial={{ opacity: 0, y: 8, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.96 }}
            transition={{ duration: 0.16 }}
            className="pointer-events-auto max-w-[min(540px,calc(100vw-24px))] rounded-full bg-[#3A1E17]/95 text-[#FBEFE9] border border-[#D46A43]/55 px-4 py-1.5 shadow-2xl flex items-center gap-2.5 text-[12px] backdrop-blur-md"
          >
            <span className="w-2 h-2 rounded-full bg-[#D46A43] shrink-0" />
            <span className="truncate">{lastEmergencyStop.reason}</span>
            {onDismissEmergencyStop && (
              <button
                type="button"
                onClick={onDismissEmergencyStop}
                className="text-[11px] text-white/65 hover:text-white shrink-0 cursor-pointer"
              >
                知道了
              </button>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* 收起态下的非阻塞浮出确认/异常条（绝不丢失内容，不打断队列） */}
      <AnimatePresence>
        {showFloatingAttention && (
          <motion.div
            key="floating-attention"
            initial={{ opacity: 0, y: 8, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.96 }}
            transition={{ duration: 0.18 }}
            className="pointer-events-auto max-w-[min(560px,calc(100vw-24px))] rounded-[20px] bg-[#1A1714]/95 text-[#FAF6F0] border border-white/12 px-3.5 py-2.5 shadow-2xl space-y-2 backdrop-blur-md"
          >
            {clarificationItem?.clarificationData && (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-2 h-2 rounded-full bg-[#E5A24B] shadow-[0_0_8px_rgba(229,162,75,0.8)] shrink-0" />
                    <span className="text-[12px] text-white/95 truncate">
                      {clarificationItem.clarificationData.question}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      handleDismissQueueItem(clarificationItem.localId)
                    }
                    className="text-[11px] text-white/45 hover:text-white shrink-0 cursor-pointer"
                  >
                    忽略
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {clarificationItem.clarificationData.options.map((opt) => (
                    <button
                      key={opt.task_id}
                      type="button"
                      onClick={() =>
                        handleSelectClarification(
                          clarificationItem.localId,
                          opt.task_id
                        )
                      }
                      className="px-2.5 py-1 rounded-full bg-white/10 hover:bg-white/20 border border-white/15 text-[11.5px] text-white transition-all active:scale-[0.98] flex items-center gap-1.5 cursor-pointer"
                    >
                      <span className="font-medium">{opt.title}</span>
                      {opt.matter_name && (
                        <span className="text-[10.5px] text-white/55">
                          · {opt.matter_name}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {errorItems.length > 0 && (
              <div className="flex items-center justify-between gap-2.5 text-[12px]">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-2 h-2 rounded-full bg-[#D46A43] shrink-0" />
                  <span className="text-white/90 truncate">
                    {errorItems.length} 条发送失败
                    {errorItems[0].errorMessage
                      ? `（${errorItems[0].errorMessage}）`
                      : ""}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {errorItems[0].errorCode === "LLM_KEY_MISSING" &&
                    onOpenSettings && (
                      <button
                        type="button"
                        onClick={() => onOpenSettings("models")}
                        className="px-2.5 py-0.5 rounded-full bg-[#E5A24B] hover:bg-[#d8933b] text-[11px] font-medium text-[#1F1C18] cursor-pointer"
                      >
                        去设置
                      </button>
                    )}
                  <button
                    type="button"
                    onClick={() => handleRetryErrorItem(errorItems[0].localId)}
                    className="px-2 py-0.5 rounded-full bg-white/15 hover:bg-white/25 text-[11px] text-white cursor-pointer"
                  >
                    重试
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRestoreErrorToInput(errorItems[0])}
                    className="px-2 py-0.5 rounded-full bg-white/10 hover:bg-white/20 text-[11px] text-white/85 cursor-pointer"
                  >
                    放回输入框
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDismissQueueItem(errorItems[0].localId)}
                    className="text-white/40 hover:text-white text-[11px] px-1 cursor-pointer"
                  >
                    ✕
                  </button>
                </div>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* 主岛 + 右侧分离麦克风副岛 */}
      <div className="flex items-end justify-center gap-2.5">
        {/* 主岛：直接驱动 width/height/borderRadius，避免 layout FLIP 缩放导致圆角拉伸变形 */}
        <motion.div
          transition={ISLAND_SPRING}
          initial={false}
          animate={{
            width: geom.width,
            height: contentHeight ?? "auto",
            borderRadius: geom.borderRadius,
          }}
          style={{
            maxWidth:
              mode === "idle" ? "calc(100vw - 84px)" : "calc(100vw - 24px)",
          }}
          whileHover={mode === "idle" ? { scale: 1.018 } : undefined}
          className="di-main"
        >
          <div ref={contentMeasureRef}>
            {/* 1. 静默态（队列忙碌时平滑呈现可点击的流光思考胶囊，绝不锁死） */}
            {mode === "idle" && !isQueueBusy && (
              <motion.div
                key="idle-quiet"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.14 }}
                onClick={() => openExpanded(false)}
                className="h-[48px] px-4 flex items-center justify-between gap-3 cursor-pointer select-none"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="gemini-orb" />
                  <span className="text-[12.5px] text-[#F5F5F7] truncate tabular">
                    {isOffline ? "网络已断开 · 等待恢复同步" : currentTicker}
                  </span>
                </div>
                <div className="flex items-center gap-2.5 shrink-0">
                  <div className="flex items-center gap-1.5" title="今日闭环">
                    <svg
                      width="22"
                      height="22"
                      viewBox="0 0 22 22"
                      className="-rotate-90"
                    >
                      <circle
                        cx="11"
                        cy="11"
                        r="8.5"
                        fill="none"
                        stroke="rgba(255,255,255,0.16)"
                        strokeWidth="2.4"
                      />
                      <circle
                        cx="11"
                        cy="11"
                        r="8.5"
                        fill="none"
                        stroke="#6B7C6E"
                        strokeWidth="2.4"
                        strokeLinecap="round"
                        strokeDasharray={miniCirc}
                        strokeDashoffset={miniOffset}
                        className="ring-spring"
                      />
                    </svg>
                    <span className="tabular text-[11px] text-white/75">
                      {todayDone}/{todayTotal}
                    </span>
                  </div>
                  <span className="tabular text-[10.5px] px-1.5 py-0.5 rounded bg-white/10 text-white/70 hidden sm:inline">
                    ⌘K
                  </span>
                </div>
              </motion.div>
            )}

            {/* 1b. 收起态但后台有队列在跑：非阻塞流光思考胶囊（点击立即展开追加输入） */}
            {mode === "idle" && isQueueBusy && (
              <motion.div
                key="idle-busy"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.15 }}
                onClick={() => openExpanded(true)}
                title="点击展开连续输入，后台串行调度不中断"
                className="di-thinking-ring h-[48px] cursor-pointer select-none"
              >
                <div className="di-thinking-inner px-4 flex items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="gemini-orb" />
                    <span className="text-[12.5px] text-white/95 font-medium truncate">
                      {THINKING_PHASES[thinkingIdx]}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {queuedItems.length > 0 && (
                      <span className="tabular text-[10.5px] px-2 py-0.5 rounded-full bg-white/12 text-white/85">
                        余 {queuedItems.length} 条
                      </span>
                    )}
                    <span className="tabular text-[10px] px-1.5 py-0.5 rounded bg-white/10 text-white/60 hidden sm:inline">
                      ⌘K
                    </span>
                  </div>
                </div>
              </motion.div>
            )}

            {/* 2. 展开倾倒态（无阻塞连续输入） */}
            {mode === "expanded" && (
              <motion.div
                key="expanded"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 4 }}
                transition={{ duration: 0.18 }}
                className="p-4 space-y-2.5"
              >
                {/* 顶栏：标题 + 实时队列胶囊 + 收起 Esc */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="gemini-orb" />
                    <span className="text-[12.5px] font-medium text-white/90 truncate">
                      Omni-Stream · Gemini Helium 调度
                    </span>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {/* 极简实时队列胶囊 */}
                    {isQueueBusy ? (
                      <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white/[0.08] border border-white/10 text-[11px] text-white/85 tabular">
                        <span className="gemini-orb !w-2 !h-2" />
                        <span>
                          {activeBatchTotal > 1
                            ? `处理中 (${currentStepIndex}/${activeBatchTotal})`
                            : "处理中…"}
                        </span>
                      </div>
                    ) : lastDoneBanner ? (
                      <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#6B7C6E]/25 border border-[#6B7C6E]/45 text-[11px] text-[#DCE8DE] max-w-[230px]">
                        <span className="truncate">
                          ✓ {truncateShortName(lastDoneBanner.summary, 11)}
                        </span>
                        {lastDoneBanner.eventId && (
                          <button
                            type="button"
                            onClick={() =>
                              void handleUndoByEventId(
                                lastDoneBanner.eventId,
                                lastDoneBanner.localId
                              )
                            }
                            className="shrink-0 text-[10.5px] px-1.5 py-0.2 rounded-full bg-white/15 hover:bg-white/25 text-white cursor-pointer"
                          >
                            撤销
                          </button>
                        )}
                      </div>
                    ) : null}

                    <button
                      type="button"
                      onClick={collapseToIdle}
                      className="text-[11.5px] text-white/50 hover:text-white px-2 py-0.5 rounded-full hover:bg-white/10 cursor-pointer transition-colors"
                    >
                      收起 Esc
                    </button>
                  </div>
                </div>

                {/* 展开态内的非阻塞歧义轻确认条（不清空输入框） */}
                {clarificationItem?.clarificationData && (
                  <div className="px-3 py-2 rounded-[14px] bg-[#E5A24B]/[0.12] border border-[#E5A24B]/30 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="w-2 h-2 rounded-full bg-[#E5A24B] shrink-0" />
                        <span className="text-[11.5px] text-white/95 truncate">
                          {clarificationItem.clarificationData.question}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          handleDismissQueueItem(clarificationItem.localId)
                        }
                        className="text-[11px] text-white/50 hover:text-white shrink-0 cursor-pointer"
                      >
                        忽略
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {clarificationItem.clarificationData.options.map(
                        (opt) => (
                          <button
                            key={opt.task_id}
                            type="button"
                            onClick={() =>
                              handleSelectClarification(
                                clarificationItem.localId,
                                opt.task_id
                              )
                            }
                            className="px-2.5 py-1 rounded-full bg-white/12 hover:bg-white/22 border border-white/15 text-[11.5px] text-white transition-all active:scale-[0.98] flex items-center gap-1 cursor-pointer"
                          >
                            <span className="font-medium">{opt.title}</span>
                            {opt.matter_name && (
                              <span className="text-[10.5px] text-white/60">
                                · {opt.matter_name}
                              </span>
                            )}
                          </button>
                        )
                      )}
                    </div>
                  </div>
                )}

                {/* 展开态内的非阻塞失败兜底条（不阻塞后续队列，绝不丢字） */}
                {errorItems.length > 0 && (
                  <div className="px-3 py-1.5 rounded-[12px] bg-[#D46A43]/[0.16] border border-[#D46A43]/35 flex items-center justify-between gap-2 text-[11.5px]">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#D46A43] shrink-0" />
                      <span className="text-white/90 truncate">
                        {errorItems.length} 条发送失败
                        {errorItems[0].errorMessage
                          ? ` · ${errorItems[0].errorMessage}`
                          : ""}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {errorItems[0].errorCode === "LLM_KEY_MISSING" &&
                        onOpenSettings && (
                          <button
                            type="button"
                            onClick={() => onOpenSettings("models")}
                            className="px-2.5 py-0.5 rounded-full bg-[#E5A24B] hover:bg-[#d8933b] text-[11px] font-medium text-[#1F1C18] cursor-pointer"
                          >
                            去设置
                          </button>
                        )}
                      <button
                        type="button"
                        onClick={() =>
                          handleRetryErrorItem(errorItems[0].localId)
                        }
                        className="px-2 py-0.5 rounded-full bg-white/15 hover:bg-white/25 text-[11px] text-white cursor-pointer"
                      >
                        重试
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleRestoreErrorToInput(errorItems[0])
                        }
                        className="px-2 py-0.5 rounded-full bg-white/10 hover:bg-white/20 text-[11px] text-white/85 cursor-pointer"
                      >
                        放回输入框
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleDismissQueueItem(errorItems[0].localId)
                        }
                        className="text-white/45 hover:text-white px-1 cursor-pointer"
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                )}

                {/* 连续无阻塞输入框（发送立即清空并保持 focus） */}
                <div className="flex items-end gap-2 bg-white/[0.07] border border-white/[0.1] focus-within:border-white/25 rounded-[16px] px-3.5 py-2">
                  <textarea
                    ref={textareaRef}
                    autoFocus
                    rows={1}
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={(e) => {
                      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                        e.preventDefault();
                        enqueueCommand(input, {
                          fromComposer: true,
                          keepExpanded: continuousMode,
                        });
                      } else if (
                        e.key === "Enter" &&
                        !e.shiftKey &&
                        !e.nativeEvent.isComposing
                      ) {
                        e.preventDefault();
                        enqueueCommand(input, {
                          fromComposer: true,
                          keepExpanded: continuousMode,
                        });
                      }
                    }}
                    placeholder={
                      continuousMode
                        ? "后台处理中，可继续连发多条（⌘↵ 或回车入队，Esc 收起）..."
                        : "随便说一句进展、粘贴微信或记个新日程（⌘↵ 或回车调度）..."
                    }
                    className="flex-1 bg-transparent text-[13.5px] leading-snug text-white placeholder:text-white/40 focus:outline-none resize-none max-h-[104px] py-0.5"
                  />
                  <button
                    type="button"
                    onClick={() => startVoiceCapture()}
                    title="切换语音聆听"
                    className="w-7 h-7 rounded-full hover:bg-white/10 flex items-center justify-center text-white/70 hover:text-white shrink-0 cursor-pointer transition-colors"
                  >
                    <svg
                      width="14"
                      height="14"
                      viewBox="0 0 16 16"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.6"
                      strokeLinecap="round"
                    >
                      <rect x="5.8" y="1.8" width="4.4" height="7.4" rx="2.2" />
                      <path d="M3.5 7.5a4.5 4.5 0 0 0 9 0" />
                      <line x1="8" y1="12" x2="8" y2="14.5" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    disabled={!input.trim()}
                    onClick={() =>
                      enqueueCommand(input, {
                        fromComposer: true,
                        keepExpanded: continuousMode,
                      })
                    }
                    className="px-3 py-1 rounded-full text-[12px] font-medium bg-white text-[#1A1714] hover:bg-white/90 disabled:opacity-40 shrink-0 cursor-pointer transition-opacity"
                  >
                    Helium 调度 ↵
                  </button>
                </div>

                {/* 单行动态快捷胶囊（冷启动自动退场 + 3 个真实动态坑位 + 动态匹配本地技能胶囊） */}
                <div className="flex flex-nowrap items-center gap-2 overflow-x-auto no-scrollbar">
                  {matchedLocalSkill && onOpenSkillDrawer && (
                    <button
                      type="button"
                      onClick={() => {
                        setInput("");
                        collapseToIdle();
                        onOpenSkillDrawer(matchedLocalSkill.id);
                      }}
                      className="shrink-0 whitespace-nowrap inline-flex items-center gap-1.5 text-[11.5px] font-medium text-[#FAF6F0] bg-[#D46A43]/85 hover:bg-[#D46A43] border border-[#F5B097]/40 px-2.5 py-1 rounded-full transition-all active:scale-[0.98] cursor-pointer"
                    >
                      <Zap size={12} strokeWidth={1.8} className="shrink-0" />
                      <span>{matchedLocalSkill.name}</span>
                    </button>
                  )}
                  {isColdStart ? (
                    COLD_START_EXAMPLES.map((example) => (
                      <button
                        key={example}
                        type="button"
                        onClick={() => fillInputAndFocus(example)}
                        className="shrink-0 whitespace-nowrap inline-flex items-center gap-1.5 text-[11.5px] text-white/75 hover:text-white bg-white/[0.06] hover:bg-white/[0.13] border border-white/[0.08] px-2.5 py-1 rounded-full transition-all active:scale-[0.98] cursor-pointer"
                      >
                        <Sparkles
                          size={12}
                          strokeWidth={1.6}
                          className="text-white/55 shrink-0"
                        />
                        <span>{example}</span>
                      </button>
                    ))
                  ) : (
                    <>
                      {/* 坑位 1 · 场景感知 / 剪贴板直达 */}
                      {activeContext && activeContext.name.trim() ? (
                        <button
                          type="button"
                          onClick={() =>
                            fillInputAndFocus(`关于「${activeContext.name}」：`)
                          }
                          className="shrink-0 whitespace-nowrap inline-flex items-center gap-1.5 text-[11.5px] text-white/80 hover:text-white bg-white/[0.07] hover:bg-white/[0.14] border border-white/[0.08] px-2.5 py-1 rounded-full transition-all active:scale-[0.98] cursor-pointer"
                        >
                          <Sparkles
                            size={12.5}
                            strokeWidth={1.6}
                            className="text-[#E5A24B] shrink-0"
                          />
                          <span>
                            记「{truncateShortName(activeContext.name)}」进展
                          </span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleClipboardPaste()}
                          className="shrink-0 whitespace-nowrap inline-flex items-center gap-1.5 text-[11.5px] text-white/80 hover:text-white bg-white/[0.07] hover:bg-white/[0.14] border border-white/[0.08] px-2.5 py-1 rounded-full transition-all active:scale-[0.98] cursor-pointer"
                        >
                          <ClipboardPaste
                            size={12.5}
                            strokeWidth={1.6}
                            className="text-white/60 shrink-0"
                          />
                          <span>粘贴微信解析</span>
                        </button>
                      )}

                      {/* 坑位 2 · 滞留等待钩子 */}
                      <button
                        type="button"
                        onClick={() => fillInputAndFocus(slot2Data.fillText)}
                        className="shrink-0 whitespace-nowrap inline-flex items-center gap-1.5 text-[11.5px] text-white/80 hover:text-white bg-white/[0.07] hover:bg-white/[0.14] border border-white/[0.08] px-2.5 py-1 rounded-full transition-all active:scale-[0.98] cursor-pointer"
                      >
                        {slot2Data.kind === "waiting" ? (
                          <Clock
                            size={12.5}
                            strokeWidth={1.6}
                            className="text-[#E5A24B] shrink-0"
                          />
                        ) : slot2Data.kind === "todo" ? (
                          <ArrowRight
                            size={12.5}
                            strokeWidth={1.6}
                            className="text-white/60 shrink-0"
                          />
                        ) : (
                          <Plus
                            size={12.5}
                            strokeWidth={1.6}
                            className="text-white/60 shrink-0"
                          />
                        )}
                        <span>{slot2Data.label}</span>
                      </button>

                      {/* 坑位 3 · 今日日程收尾 / 智能焦点 */}
                      {slot3ScheduleTask ? (
                        <button
                          type="button"
                          onClick={() =>
                            fillInputAndFocus(
                              `「${slot3ScheduleTask.title}」纪要：`
                            )
                          }
                          className="shrink-0 whitespace-nowrap inline-flex items-center gap-1.5 text-[11.5px] text-white/80 hover:text-white bg-white/[0.07] hover:bg-white/[0.14] border border-white/[0.08] px-2.5 py-1 rounded-full transition-all active:scale-[0.98] cursor-pointer"
                        >
                          <PenLine
                            size={12.5}
                            strokeWidth={1.6}
                            className="text-white/60 shrink-0"
                          />
                          <span>
                            记「{truncateShortName(slot3ScheduleTask.title)}」纪要
                          </span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={suggestingFocus}
                          onClick={() => void handleSuggestFocus()}
                          className="shrink-0 whitespace-nowrap inline-flex items-center gap-1.5 text-[11.5px] text-[#D8CCFF] hover:text-white bg-[#9B7CF8]/[0.14] hover:bg-[#9B7CF8]/[0.24] border border-[#9B7CF8]/30 px-2.5 py-1 rounded-full transition-all active:scale-[0.98] disabled:opacity-60 cursor-pointer"
                        >
                          {suggestingFocus ? (
                            <Loader2
                              size={12.5}
                              strokeWidth={1.6}
                              className="animate-spin text-[#C4B5FD] shrink-0"
                            />
                          ) : (
                            <Sparkles
                              size={12.5}
                              strokeWidth={1.6}
                              className="text-[#C4B5FD] shrink-0"
                            />
                          )}
                          <span>
                            {suggestingFocus ? "正在推荐…" : "推荐今日焦点"}
                          </span>
                        </button>
                      )}
                    </>
                  )}
                </div>

                {inlineHint && (
                  <div className="text-[11px] text-white/60 pl-1">
                    {inlineHint}
                  </div>
                )}
              </motion.div>
            )}

            {/* 3. 语音聆听态（支持 macOS 原生 SFSpeechRecognizer 与 Web Speech API） */}
            {mode === "listening" && (
              <motion.div
                key="listening"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.16 }}
                className="h-[54px] px-4 flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-[3px] h-[28px] shrink-0">
                  {WAVE_BARS.map((b, idx) => (
                    <span
                      key={idx}
                      className="wave-bar"
                      style={
                        {
                          "--h": `${b.h}px`,
                          backgroundColor: b.c,
                          animationDelay: b.d,
                        } as React.CSSProperties
                      }
                    />
                  ))}
                </div>
                <div className="flex-1 text-[13px] text-white/95 truncate">
                  {voiceText ||
                    (isPushToTalk
                      ? `正在聆听，松开 ${getVoiceKeyOption(shortcutSettings.voiceKey).symbol} 即${
                          shortcutSettings.releaseAction === "send"
                            ? "发送"
                            : "填入"
                        }…`
                      : "正在聆听中文语音…")}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {isPushToTalk ? (
                    <span className="tabular px-2 py-0.5 rounded-full text-[11px] bg-white/12 text-white/85">
                      松开 {getVoiceKeyOption(shortcutSettings.voiceKey).symbol}{" "}
                      {shortcutSettings.releaseAction === "send"
                        ? "发送"
                        : "填入"}
                    </span>
                  ) : (
                    voiceText.trim() && (
                      <button
                        type="button"
                        onClick={handleConfirmVoiceSend}
                        className="px-2.5 py-1 rounded-full text-[11px] font-medium bg-white text-[#1A1714] cursor-pointer"
                      >
                        发送
                      </button>
                    )
                  )}
                  <button
                    type="button"
                    onClick={collapseToIdle}
                    className="text-[11px] text-white/50 hover:text-white cursor-pointer"
                  >
                    {isPushToTalk ? "任意键取消" : "取消"}
                  </button>
                </div>
              </motion.div>
            )}

            {/* 4. 整批完成后的 10 秒圆环撤销态（支持单条与批量逐条撤销） */}
            {mode === "undo" && (
              <motion.div
                key="undo"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.16 }}
                className="px-4 py-2.5 space-y-2"
              >
                <div className="min-h-[30px] flex items-center justify-between gap-3">
                  <div
                    onClick={() => setMode("expanded")}
                    title="点击继续输入"
                    className="flex items-center gap-2.5 min-w-0 cursor-pointer"
                  >
                    <span className="w-5 h-5 rounded-full bg-[#6B7C6E] flex items-center justify-center shrink-0">
                      <svg
                        width="11"
                        height="11"
                        viewBox="0 0 12 12"
                        fill="none"
                        stroke="#fff"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <polyline points="2.5 6.5 5 9 9.5 3.5" />
                      </svg>
                    </span>
                    <span className="text-[12.5px] text-white truncate">
                      {activeUndoItems.length > 1
                        ? `已连续调度 ${activeUndoItems.length} 条`
                        : latestUndoItem?.summary || "已同步更新至手账工作台"}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {!undoExpanded && (
                      <div className="relative w-5 h-5 flex items-center justify-center">
                        <svg
                          width="20"
                          height="20"
                          viewBox="0 0 20 20"
                          className="-rotate-90"
                        >
                          <circle
                            cx="10"
                            cy="10"
                            r="8"
                            fill="none"
                            stroke="rgba(255,255,255,0.15)"
                            strokeWidth="2"
                          />
                          <circle
                            cx="10"
                            cy="10"
                            r="8"
                            fill="none"
                            stroke="#FBBF24"
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeDasharray={undoCirc}
                            strokeDashoffset={undoOffset}
                            style={{ transition: "stroke-dashoffset 1s linear" }}
                          />
                        </svg>
                        <span className="absolute tabular text-[9px] text-white/80">
                          {undoSeconds}
                        </span>
                      </div>
                    )}

                    {activeUndoItems.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setUndoExpanded((v) => !v)}
                        className="inline-flex items-center gap-0.5 px-2 py-1 rounded-full text-[11px] bg-white/10 hover:bg-white/20 text-white/85 cursor-pointer"
                      >
                        <span>{undoExpanded ? "收起" : "明细"}</span>
                        {undoExpanded ? (
                          <ChevronUp size={12} strokeWidth={1.6} />
                        ) : (
                          <ChevronDown size={12} strokeWidth={1.6} />
                        )}
                      </button>
                    )}

                    {(latestUndoItem?.eventId || latestUndoItem?.customUndo) && (
                      <button
                        type="button"
                        onClick={() => {
                          const target = latestUndoItem;
                          if (activeUndoItems.length <= 1) {
                            setMode("idle");
                          }
                          void handleUndoByEventId(
                            target.eventId,
                            target.localId,
                            target.customUndo
                          );
                        }}
                        className="px-2.5 py-1 rounded-full text-[11.5px] font-medium bg-white/15 hover:bg-white/25 text-white transition-colors cursor-pointer"
                      >
                        {activeUndoItems.length > 1 ? "撤销最近" : "撤销"}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={collapseToIdle}
                      className="text-white/45 hover:text-white text-[12px] px-1 cursor-pointer"
                    >
                      ✕
                    </button>
                  </div>
                </div>

                {/* 多条批处理展开逐条撤销列表 */}
                {undoExpanded && undoItems.length > 1 && (
                  <div className="pt-1.5 border-t border-white/10 space-y-1.5 max-h-[140px] overflow-y-auto no-scrollbar">
                    {undoItems.map((u) => (
                      <div
                        key={u.localId}
                        className="flex items-center justify-between gap-2 text-[11.5px] py-0.5"
                      >
                        <span
                          className={`truncate ${
                            u.reverted
                              ? "line-through text-white/35"
                              : "text-white/85"
                          }`}
                        >
                          {u.summary}
                        </span>
                        {(u.eventId || u.customUndo) && !u.reverted ? (
                          <button
                            type="button"
                            onClick={() =>
                              void handleUndoByEventId(
                                u.eventId,
                                u.localId,
                                u.customUndo
                              )
                            }
                            className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/12 hover:bg-white/22 text-[10.5px] text-white cursor-pointer"
                          >
                            <RotateCcw size={10.5} strokeWidth={1.6} />
                            <span>撤销</span>
                          </button>
                        ) : (
                          <span className="shrink-0 text-[10.5px] text-white/35">
                            已撤销
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </motion.div>
            )}

            {/* 5. 岛内微信催办话术态 */}
            {mode === "ping" && (
              <motion.div
                key="ping"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.18 }}
                className="p-4 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="gemini-orb" />
                    <span className="text-[12.5px] font-medium text-white truncate">
                      微信催办话术 · {pingPerson}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <div className="flex items-center p-0.5 rounded-full bg-white/10 text-[11px]">
                      <button
                        type="button"
                        disabled={pingLoading}
                        onClick={() =>
                          pingTask &&
                          void fetchPingDraft(pingTask, pingPerson, "polite")
                        }
                        className={`px-2 py-0.5 rounded-full cursor-pointer transition-colors ${
                          pingTone === "polite"
                            ? "bg-white text-[#1A1714] font-medium"
                            : "text-white/70 hover:text-white"
                        }`}
                      >
                        礼貌温和
                      </button>
                      <button
                        type="button"
                        disabled={pingLoading}
                        onClick={() =>
                          pingTask &&
                          void fetchPingDraft(pingTask, pingPerson, "direct")
                        }
                        className={`px-2 py-0.5 rounded-full cursor-pointer transition-colors ${
                          pingTone === "direct"
                            ? "bg-white text-[#1A1714] font-medium"
                            : "text-white/70 hover:text-white"
                        }`}
                      >
                        简洁直接
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={collapseToIdle}
                      className="text-white/45 hover:text-white text-[12px] px-1 cursor-pointer"
                    >
                      ✕
                    </button>
                  </div>
                </div>

                <div className="p-3 rounded-[14px] bg-white/[0.07] border border-white/[0.08] text-[13px] leading-relaxed text-white/95 min-h-[58px] whitespace-pre-wrap">
                  {pingLoading ? (
                    <span className="text-white/55">
                      Gemini Helium 正在结合历史脉络起草话术…
                    </span>
                  ) : (
                    pingVisibleText || pingFullText
                  )}
                </div>

                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-white/45">
                    Gemini Helium 结合脉络实时草拟
                  </span>
                  <button
                    type="button"
                    disabled={pingLoading || !pingFullText}
                    onClick={() => void handleCopyPing()}
                    className="px-3.5 py-1.5 rounded-full text-[12px] font-medium bg-white text-[#1A1714] hover:bg-white/90 disabled:opacity-40 transition-colors cursor-pointer"
                  >
                    一键复制
                  </button>
                </div>
              </motion.div>
            )}
          </div>
        </motion.div>

        {/* 分离态右侧独立圆形麦克风副岛（静默态与后台思考态均保持可点击，随时语音追加） */}
        <AnimatePresence initial={false}>
          {mode === "idle" && (
            <motion.button
              key="detached-mic"
              type="button"
              initial={{
                opacity: 0,
                scale: 0.45,
                x: -24,
                width: 0,
                marginLeft: -10,
              }}
              animate={{ opacity: 1, scale: 1, x: 0, width: 48, marginLeft: 0 }}
              exit={{
                opacity: 0,
                scale: 0.45,
                x: -24,
                width: 0,
                marginLeft: -10,
              }}
              whileHover={{ scale: 1.09, x: -2 }}
              whileTap={{ scale: 0.94 }}
              transition={ISLAND_SPRING}
              onClick={() => startVoiceCapture()}
              title={
                shortcutSettings.voiceEnabled
                  ? `语音速记（长按 ${getVoiceKeyOption(shortcutSettings.voiceKey).symbol} 说话，松手${
                      shortcutSettings.releaseAction === "send" ? "发送" : "填入"
                    }）`
                  : "语音速记"
              }
              aria-label="语音速记"
              className="di-detached"
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <rect x="5.8" y="1.8" width="4.4" height="7.4" rx="2.2" />
                <path d="M3.5 7.5a4.5 4.5 0 0 0 9 0" />
                <line x1="8" y1="12" x2="8" y2="14.5" />
              </svg>
            </motion.button>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
