"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowRight,
  ClipboardPaste,
  Clock,
  Loader2,
  PenLine,
  Plus,
  Sparkles,
} from "lucide-react";
import type { ClarificationOption, StreamApiResponse, Task } from "@/types/relay";
import { isSameDayInTimezone } from "@/lib/date";

export type IslandMode =
  | "compact"
  | "composer"
  | "voice"
  | "thinking"
  | "result"
  | "clarify"
  | "ping"
  | "error";

export interface PingIslandRequest {
  task: Task;
  personName: string;
  requestId: number;
}

export interface ExternalIslandResult {
  summary: string;
  eventId?: string;
  requestId: number;
}

export interface DynamicIslandContext {
  type: "matter" | "person";
  name: string;
}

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
  pingRequest: PingIslandRequest | null;
  externalResult: ExternalIslandResult | null;
  onStreamSuccess: (res: StreamApiResponse) => Promise<void>;
  onFocusSuggested: (count: number) => Promise<void>;
  onUndoEvent: (eventId: string) => Promise<void>;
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

function getIslandGeometry(mode: IslandMode): {
  width: number;
  borderRadius: number;
} {
  switch (mode) {
    case "compact":
      return { width: 376, borderRadius: 999 };
    case "composer":
      return { width: 620, borderRadius: 28 };
    case "voice":
      return { width: 460, borderRadius: 999 };
    case "thinking":
      return { width: 344, borderRadius: 999 };
    case "result":
      return { width: 496, borderRadius: 999 };
    case "clarify":
      return { width: 520, borderRadius: 26 };
    case "ping":
      return { width: 540, borderRadius: 26 };
    case "error":
      return { width: 460, borderRadius: 999 };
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
  pingRequest,
  externalResult,
  onStreamSuccess,
  onFocusSuggested,
  onUndoEvent,
  onNotify,
}: DynamicIslandProps) {
  const [mode, setMode] = useState<IslandMode>("compact");
  const [tickerIdx, setTickerIdx] = useState(0);
  const [input, setInput] = useState("");
  const [inlineHint, setInlineHint] = useState<string | null>(null);
  const inlineHintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [suggestingFocus, setSuggestingFocus] = useState(false);

  // Voice state
  const [voiceText, setVoiceText] = useState("");
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const voiceTranscriptRef = useRef("");

  // Thinking phase ticker
  const [thinkingIdx, setThinkingIdx] = useState(0);
  const lastFailedInputRef = useRef<string>("");

  // Result + 10s Undo state
  const [resultSummary, setResultSummary] = useState("");
  const [resultEventId, setResultEventId] = useState<string | undefined>(
    undefined
  );
  const [undoSeconds, setUndoSeconds] = useState(10);

  // Clarification state
  const [clarifyRawInput, setClarifyRawInput] = useState("");
  const [clarifyQuestion, setClarifyQuestion] = useState("");
  const [clarifyOptions, setClarifyOptions] = useState<ClarificationOption[]>(
    []
  );

  // Ping draft state (State 7)
  const [pingTask, setPingTask] = useState<Task | null>(null);
  const [pingPerson, setPingPerson] = useState("对方");
  const [pingTone, setPingTone] = useState<"polite" | "direct">("polite");
  const [pingLoading, setPingLoading] = useState(false);
  const [pingFullText, setPingFullText] = useState("");
  const [pingVisibleText, setPingVisibleText] = useState("");
  const pingCacheRef = useRef<Map<string, string>>(new Map());

  // Error message state
  const [errorMsg, setErrorMsg] = useState("");

  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const stopSpeechRecognition = useCallback(() => {
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onresult = null;
        recognitionRef.current.onerror = null;
        recognitionRef.current.onend = null;
        recognitionRef.current.abort();
      } catch {
        // ignore abort errors
      }
      recognitionRef.current = null;
    }
  }, []);

  const collapseToCompact = useCallback(() => {
    stopSpeechRecognition();
    setInlineHint(null);
    setMode("compact");
  }, [stopSpeechRecognition]);

  // Compact ticker rotation every 4.5s
  useEffect(() => {
    if (mode !== "compact") return;
    const timer = setInterval(() => {
      setTickerIdx((i) => i + 1);
    }, 4500);
    return () => clearInterval(timer);
  }, [mode]);

  // Thinking phase rotation
  useEffect(() => {
    if (mode !== "thinking") return;
    setThinkingIdx(0);
    const timer = setInterval(() => {
      setThinkingIdx((i) => (i + 1) % THINKING_PHASES.length);
    }, 1500);
    return () => clearInterval(timer);
  }, [mode]);

  // 10-second Undo countdown in result mode
  useEffect(() => {
    if (mode !== "result") return;
    if (undoSeconds <= 0) {
      setMode("compact");
      return;
    }
    const timer = setTimeout(() => {
      setUndoSeconds((s) => s - 1);
    }, 1000);
    return () => clearTimeout(timer);
  }, [mode, undoSeconds]);

  // Smooth typewriter reveal for ping draft
  useEffect(() => {
    if (mode !== "ping" || !pingFullText) return;
    if (pingVisibleText.length >= pingFullText.length) return;
    const timer = setTimeout(() => {
      setPingVisibleText(pingFullText.slice(0, pingVisibleText.length + 4));
    }, 24);
    return () => clearTimeout(timer);
  }, [mode, pingFullText, pingVisibleText]);

  // Focus textarea when opening composer
  useEffect(() => {
    if (mode === "composer") {
      const t = setTimeout(() => textareaRef.current?.focus(), 140);
      return () => clearTimeout(t);
    }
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
        setMode((prev) => {
          if (prev === "composer") return "compact";
          stopSpeechRecognition();
          return "composer";
        });
        return;
      }
      if (e.key === "Escape" && mode !== "compact") {
        collapseToCompact();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mode, collapseToCompact, stopSpeechRecognition]);

  // Cleanup speech recognition & inline hint timer on unmount
  useEffect(() => {
    return () => {
      stopSpeechRecognition();
      if (inlineHintTimerRef.current) clearTimeout(inlineHintTimerRef.current);
    };
  }, [stopSpeechRecognition]);

  const showInlineHint = useCallback((msg: string) => {
    setInlineHint(msg);
    if (inlineHintTimerRef.current) clearTimeout(inlineHintTimerRef.current);
    inlineHintTimerRef.current = setTimeout(() => setInlineHint(null), 2800);
  }, []);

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

  const handleSuggestFocus = useCallback(async () => {
    if (suggestingFocus) return;
    if (isOffline) {
      showInlineHint("网络已断开，无法获取 AI 推荐");
      return;
    }
    setSuggestingFocus(true);
    try {
      const res = await fetch("/api/ai/focus-suggest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apply: true }),
      });
      const data = (await res.json()) as {
        recommendations?: Array<{
          task_id: string;
          title: string;
          reason: string;
        }>;
        error?: string;
        message?: string;
      };
      if (!res.ok) {
        showInlineHint(data.error || "Neon 焦点推荐失败");
      } else if (!data.recommendations || data.recommendations.length === 0) {
        showInlineHint(data.message || "当前暂无可推荐的待办任务");
      } else {
        await onFocusSuggested(data.recommendations.length);
      }
    } catch {
      showInlineHint("网络异常，无法获取 AI 推荐");
    } finally {
      setSuggestingFocus(false);
    }
  }, [isOffline, onFocusSuggested, showInlineHint, suggestingFocus]);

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

  // External result trigger (e.g. checkbox done / receive progress / focus suggest)
  useEffect(() => {
    if (!externalResult) return;
    setResultSummary(externalResult.summary);
    setResultEventId(externalResult.eventId);
    setUndoSeconds(10);
    setMode("result");
  }, [externalResult]);

  // Fetch AI ping draft inside island (State 7)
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
          setErrorMsg(data.error || "生成催办话术失败，请重试");
          setMode("error");
          return;
        }
        if (data.person_name) setPingPerson(data.person_name);
        pingCacheRef.current.set(cacheKey, data.draft);
        setPingLoading(false);
        setPingFullText(data.draft);
        setPingVisibleText("");
      } catch {
        setPingLoading(false);
        setErrorMsg(
          isOffline
            ? "当前处于离线状态，恢复网络后即可生成话术"
            : "生成话术超时或网络异常，请稍后重试"
        );
        setMode("error");
      }
    },
    [isOffline]
  );

  // Triggered when user clicks "催办话术" anywhere in the app
  useEffect(() => {
    if (!pingRequest) return;
    stopSpeechRecognition();
    void fetchPingDraft(pingRequest.task, pingRequest.personName, "polite");
  }, [pingRequest, fetchPingDraft, stopSpeechRecognition]);

  // Core Omni-Stream dispatch
  const dispatchCommand = useCallback(
    async (rawText: string, selectedTaskId?: string) => {
      const text = rawText.trim();
      if (!text) return;

      if (isOffline) {
        lastFailedInputRef.current = text;
        setErrorMsg("网络已断开，无法连接 Gemini Helium 调度");
        setMode("error");
        return;
      }

      stopSpeechRecognition();
      lastFailedInputRef.current = text;
      setInput("");
      setMode("thinking");

      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 45000);

        const res = await fetch("/api/stream", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            raw_input: text,
            clarification_override: selectedTaskId
              ? { selected_task_id: selectedTaskId }
              : undefined,
          }),
          signal: controller.signal,
        });
        clearTimeout(timeout);

        const data = (await res.json()) as StreamApiResponse;
        if (!res.ok) {
          setErrorMsg(data.error || "Helium 调度解析失败");
          setMode("error");
          return;
        }

        if (data.needs_clarification && data.clarification_options?.length) {
          setClarifyRawInput(text);
          setClarifyQuestion(
            data.clarification_question || "发现多个相似任务，您指的是哪一项？"
          );
          setClarifyOptions(data.clarification_options);
          setMode("clarify");
          return;
        }

        await onStreamSuccess(data);
        setResultSummary(data.summary || "已同步更新至手账工作台");
        setResultEventId(data.event_id);
        setUndoSeconds(10);
        setMode("result");
      } catch (err) {
        const aborted = err instanceof DOMException && err.name === "AbortError";
        setErrorMsg(
          aborted
            ? "AI 响应超时，请点击重试"
            : "网络连接异常，请检查网络后重试"
        );
        setMode("error");
      }
    },
    [isOffline, onStreamSuccess, stopSpeechRecognition]
  );

  // State 3: Real Web Speech API voice capture (zh-CN)
  const startVoiceCapture = useCallback(() => {
    if (typeof window === "undefined") return;
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;

    if (!SpeechRec) {
      setMode("composer");
      onNotify("当前浏览器暂不支持语音识别，已为你打开文字倾倒");
      return;
    }

    stopSpeechRecognition();
    voiceTranscriptRef.current = "";
    setVoiceText("");
    setMode("voice");

    try {
      const rec = new SpeechRec();
      rec.lang = "zh-CN";
      rec.continuous = false;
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
        stopSpeechRecognition();
        if (e.error === "not-allowed") {
          setErrorMsg("未获得麦克风权限，请在浏览器设置中允许麦克风");
          setMode("error");
        } else if (e.error === "no-speech") {
          setMode("compact");
          onNotify("未检测到语音输入");
        } else {
          setMode("composer");
          onNotify("语音识别已切换至文字输入");
        }
      };

      rec.onend = () => {
        recognitionRef.current = null;
        const spoken = voiceTranscriptRef.current.trim();
        if (spoken) {
          void dispatchCommand(spoken);
        } else {
          setMode((curr) => (curr === "voice" ? "compact" : curr));
        }
      };

      recognitionRef.current = rec;
      rec.start();
    } catch {
      setMode("composer");
      onNotify("无法启动语音聆听，请直接输入文字");
    }
  }, [dispatchCommand, onNotify, stopSpeechRecognition]);

  async function handleUndoClick() {
    if (!resultEventId) {
      setMode("compact");
      return;
    }
    const id = resultEventId;
    setMode("compact");
    await onUndoEvent(id);
  }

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
    setMode("compact");
  }

  // Geometry & progress calculations
  const geom = getIslandGeometry(mode);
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

  return (
    <div className="di-wrapper" role="region" aria-label="Dawn 灵动岛">
      {/* 主岛 */}
      <motion.div
        layout
        transition={ISLAND_SPRING}
        animate={{
          width: geom.width,
          borderRadius: geom.borderRadius,
        }}
        style={{
          maxWidth:
            mode === "compact" ? "calc(100vw - 84px)" : "calc(100vw - 24px)",
        }}
        whileHover={mode === "compact" ? { scale: 1.018 } : undefined}
        className="di-main"
      >
        <AnimatePresence mode="wait" initial={false}>
          {/* 1. 静默态 */}
          {mode === "compact" && (
            <motion.div
              key="compact"
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              transition={{ duration: 0.16 }}
              onClick={() => setMode("composer")}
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

          {/* 2. 展开倾倒态 */}
          {mode === "composer" && (
            <motion.div
              key="composer"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 4 }}
              transition={{ duration: 0.18 }}
              className="p-4 space-y-3"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="gemini-orb" />
                  <span className="text-[12.5px] font-medium text-white/90">
                    Omni-Stream · Gemini Helium 调度
                  </span>
                </div>
                <button
                  type="button"
                  onClick={collapseToCompact}
                  className="text-[11.5px] text-white/50 hover:text-white px-2 py-0.5 rounded-full hover:bg-white/10 cursor-pointer transition-colors"
                >
                  收起 Esc
                </button>
              </div>

              <div className="flex items-end gap-2 bg-white/[0.07] border border-white/[0.1] focus-within:border-white/25 rounded-[16px] px-3.5 py-2">
                <textarea
                  ref={textareaRef}
                  rows={1}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                      e.preventDefault();
                      void dispatchCommand(input);
                    } else if (
                      e.key === "Enter" &&
                      !e.shiftKey &&
                      !e.nativeEvent.isComposing
                    ) {
                      e.preventDefault();
                      void dispatchCommand(input);
                    }
                  }}
                  placeholder="随便说一句进展、粘贴微信或记个新日程（⌘↵ 或回车发送）..."
                  className="flex-1 bg-transparent text-[13.5px] leading-snug text-white placeholder:text-white/40 focus:outline-none resize-none max-h-[104px] py-0.5"
                />
                <button
                  type="button"
                  onClick={startVoiceCapture}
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
                  onClick={() => void dispatchCommand(input)}
                  className="px-3 py-1 rounded-full text-[12px] font-medium bg-white text-[#1A1714] hover:bg-white/90 disabled:opacity-40 shrink-0 cursor-pointer transition-opacity"
                >
                  Helium 调度 ↵
                </button>
              </div>

              <div className="flex flex-nowrap items-center gap-2 overflow-x-auto no-scrollbar">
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
                          fillInputAndFocus(`「${slot3ScheduleTask.title}」纪要：`)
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
                          {suggestingFocus ? "Neon 推荐中…" : "AI 推荐今日焦点"}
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

          {/* 3. 语音聆听态 */}
          {mode === "voice" && (
            <motion.div
              key="voice"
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
                {voiceText || "正在聆听中文语音…"}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {voiceText.trim() && (
                  <button
                    type="button"
                    onClick={() => void dispatchCommand(voiceText)}
                    className="px-2.5 py-1 rounded-full text-[11px] font-medium bg-white text-[#1A1714] cursor-pointer"
                  >
                    发送
                  </button>
                )}
                <button
                  type="button"
                  onClick={collapseToCompact}
                  className="text-[11px] text-white/50 hover:text-white cursor-pointer"
                >
                  取消
                </button>
              </div>
            </motion.div>
          )}

          {/* 4. Helium 思考流光态 */}
          {mode === "thinking" && (
            <motion.div
              key="thinking"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.15 }}
              className="di-thinking-ring h-[48px]"
            >
              <div className="di-thinking-inner px-4 flex items-center justify-center gap-2.5">
                <span className="gemini-orb" />
                <span className="text-[12.5px] text-white/95 font-medium truncate">
                  {THINKING_PHASES[thinkingIdx]}
                </span>
              </div>
            </motion.div>
          )}

          {/* 5. 结果反馈 + 10 秒圆环撤销态 */}
          {mode === "result" && (
            <motion.div
              key="result"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              className="h-[50px] px-4 flex items-center justify-between gap-3"
            >
              <div className="flex items-center gap-2.5 min-w-0">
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
                  {resultSummary}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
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
                {resultEventId && (
                  <button
                    type="button"
                    onClick={() => void handleUndoClick()}
                    className="px-2.5 py-1 rounded-full text-[11.5px] font-medium bg-white/15 hover:bg-white/25 text-white transition-colors cursor-pointer"
                  >
                    撤销
                  </button>
                )}
                <button
                  type="button"
                  onClick={collapseToCompact}
                  className="text-white/45 hover:text-white text-[12px] px-1 cursor-pointer"
                >
                  ✕
                </button>
              </div>
            </motion.div>
          )}

          {/* 6. 歧义轻确认态 */}
          {mode === "clarify" && (
            <motion.div
              key="clarify"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              className="p-4 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#F59E0B] shadow-[0_0_8px_rgba(245,158,11,0.8)] shrink-0" />
                  <span className="text-[13px] font-medium text-white truncate">
                    {clarifyQuestion}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={collapseToCompact}
                  className="text-[11.5px] text-white/50 hover:text-white shrink-0 cursor-pointer"
                >
                  取消
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {clarifyOptions.map((opt) => (
                  <button
                    key={opt.task_id}
                    type="button"
                    onClick={() =>
                      void dispatchCommand(clarifyRawInput, opt.task_id)
                    }
                    className="px-3.5 py-2 rounded-full bg-white/10 hover:bg-white/20 border border-white/15 text-[12.5px] text-white transition-all flex items-center gap-2 cursor-pointer"
                  >
                    <span className="font-medium">{opt.title}</span>
                    {opt.matter_name && (
                      <span className="text-[11px] text-white/55">
                        · {opt.matter_name}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </motion.div>
          )}

          {/* 7. 岛内微信催办话术态 */}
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
                    onClick={collapseToCompact}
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

          {/* 优雅断网/错误态 */}
          {mode === "error" && (
            <motion.div
              key="error"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              className="h-[50px] px-4 flex items-center justify-between gap-3"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-2.5 h-2.5 rounded-full bg-[#D46A43] shrink-0" />
                <span className="text-[12.5px] text-white/90 truncate">
                  {errorMsg || "操作未完成，请重试"}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {lastFailedInputRef.current && (
                  <button
                    type="button"
                    onClick={() =>
                      void dispatchCommand(lastFailedInputRef.current)
                    }
                    className="px-2.5 py-1 rounded-full text-[11.5px] font-medium bg-white/15 hover:bg-white/25 text-white cursor-pointer"
                  >
                    重试
                  </button>
                )}
                <button
                  type="button"
                  onClick={collapseToCompact}
                  className="text-white/45 hover:text-white text-[12px] px-1 cursor-pointer"
                >
                  ✕
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>

      {/* 分离态右侧独立圆形麦克风副岛（进入其他状态时磁吸融合进主岛） */}
      <AnimatePresence initial={false}>
        {mode === "compact" && (
          <motion.button
            key="detached-mic"
            type="button"
            initial={{ opacity: 0, scale: 0.45, x: -24, width: 0, marginLeft: -10 }}
            animate={{ opacity: 1, scale: 1, x: 0, width: 48, marginLeft: 0 }}
            exit={{ opacity: 0, scale: 0.45, x: -24, width: 0, marginLeft: -10 }}
            whileHover={{ scale: 1.09, x: -2 }}
            whileTap={{ scale: 0.94 }}
            transition={ISLAND_SPRING}
            onClick={startVoiceCapture}
            title="语音速记"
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
  );
}
