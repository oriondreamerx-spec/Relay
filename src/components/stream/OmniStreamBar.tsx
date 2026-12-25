"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Terminal,
  CornerDownLeft,
  RotateCcw,
  X,
  HelpCircle,
  RefreshCw,
} from "lucide-react";
import type {
  ClarificationOption,
  StreamApiResponse,
  StreamExecutionStats,
} from "@/types/relay";

interface OmniStreamBarProps {
  onSuccess: (res: StreamApiResponse) => Promise<void>;
  onUndoEvent: (eventId: string) => Promise<void>;
  onNotify: (msg: string) => void;
}

type QueueStatus = "queued" | "processing" | "clarification" | "done" | "error";

interface DispatchCapsule {
  id: string;
  rawInput: string;
  selectedTaskId?: string;
  status: QueueStatus;
  hints: string[];
  createdAt: number;
  startedAt?: number;
  durationMs?: number;
  // Clarification
  clarificationQuestion?: string;
  clarificationOptions?: ClarificationOption[];
  // Done
  eventId?: string;
  summary?: string;
  stats?: StreamExecutionStats;
  operationsCount?: number;
  undoSecondsLeft?: number;
  // Error
  errorMessage?: string;
}

const BRAILLE_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

const DISPATCH_STAGES = [
  "读取上下文脉络",
  "拆解语义与协作人",
  "匹配事项与时间锚点",
  "写入作战台",
];

function extractLocalHints(text: string): string[] {
  const hints: string[] = [];
  const patterns: RegExp[] = [
    /(今天|今日|明天|后天|本周|下周|月底|周[一二三四五六日天]|\d{1,2}[:点]\d{0,2})/g,
    /(\d+\s*[人项页个条份])/g,
    /(待联系|待沟通|已加微信|打电话|审批|跟进|放弃|取消|不用跟进|会议|PPT|周报)/g,
  ];

  for (const regex of patterns) {
    const matches = text.match(regex);
    if (!matches) continue;
    for (const m of matches) {
      const clean = m.replace(/\s+/g, "");
      if (clean && !hints.includes(clean)) {
        hints.push(clean);
      }
      if (hints.length >= 3) return hints;
    }
  }
  return hints;
}

function buildStatBadges(
  stats?: StreamExecutionStats,
  operationsCount?: number
): string[] {
  const badges: string[] = [];
  if (stats) {
    if (stats.created_tasks > 0) badges.push(`+${stats.created_tasks} 任务`);
    if (stats.updated_tasks > 0) badges.push(`${stats.updated_tasks} 更新`);
    if (stats.created_logs > 0) badges.push(`${stats.created_logs} 脉络`);
    if (stats.created_matters > 0) badges.push(`+${stats.created_matters} 事项`);
    if (stats.created_people > 0) badges.push(`+${stats.created_people} 协作人`);
  }
  if (badges.length === 0 && operationsCount && operationsCount > 0) {
    badges.push(`${operationsCount} 项变更`);
  }
  return badges.slice(0, 3);
}

export function OmniStreamBar({
  onSuccess,
  onUndoEvent,
  onNotify,
}: OmniStreamBarProps) {
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [input, setInput] = useState("");
  const [capsules, setCapsules] = useState<DispatchCapsule[]>([]);
  const [launchPulse, setLaunchPulse] = useState(false);
  const [tickNow, setTickNow] = useState(() => Date.now());

  const processingIdRef = useRef<string | null>(null);
  const pulseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seqRef = useRef(0);

  // Global Cmd/Ctrl + K focus shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Auto-resize textarea smoothly (1 to 4 lines)
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 100)}px`;
  }, [input]);

  // 100ms ticker while any capsule is actively processing (spinner + elapsed timer)
  const hasProcessing = capsules.some((c) => c.status === "processing");
  useEffect(() => {
    if (!hasProcessing) return;
    const timer = setInterval(() => {
      setTickNow(Date.now());
    }, 100);
    return () => clearInterval(timer);
  }, [hasProcessing]);

  // 1s ticker for completed capsules' 10-second undo countdown
  const hasDone = capsules.some((c) => c.status === "done");
  useEffect(() => {
    if (!hasDone) return;
    const timer = setInterval(() => {
      setCapsules((prev) =>
        prev
          .map((c) => {
            if (c.status !== "done") return c;
            const nextLeft = (c.undoSecondsLeft ?? 10) - 1;
            return { ...c, undoSecondsLeft: nextLeft };
          })
          .filter((c) => c.status !== "done" || (c.undoSecondsLeft ?? 0) > 0)
      );
    }, 1000);
    return () => clearInterval(timer);
  }, [hasDone]);

  const executeCapsule = useCallback(
    async (item: DispatchCapsule) => {
      const startedAt = Date.now();
      setTickNow(startedAt);
      setCapsules((prev) =>
        prev.map((c) =>
          c.id === item.id
            ? { ...c, status: "processing", startedAt, errorMessage: undefined }
            : c
        )
      );

      try {
        const res = await fetch("/api/stream", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            raw_input: item.rawInput,
            clarification_override: item.selectedTaskId
              ? { selected_task_id: item.selectedTaskId }
              : undefined,
          }),
        });

        const data = (await res.json()) as StreamApiResponse;
        const durationMs = Date.now() - startedAt;

        if (!res.ok) {
          setCapsules((prev) =>
            prev.map((c) =>
              c.id === item.id
                ? {
                    ...c,
                    status: "error",
                    durationMs,
                    errorMessage: data.error || "解析失败，请稍后重试",
                  }
                : c
            )
          );
          return;
        }

        if (data.needs_clarification && data.clarification_options?.length) {
          setCapsules((prev) =>
            prev.map((c) =>
              c.id === item.id
                ? {
                    ...c,
                    status: "clarification",
                    durationMs,
                    clarificationQuestion:
                      data.clarification_question || "请确认具体指向哪项任务：",
                    clarificationOptions: data.clarification_options,
                  }
                : c
            )
          );
          return;
        }

        await onSuccess(data);

        setCapsules((prev) =>
          prev.map((c) =>
            c.id === item.id
              ? {
                  ...c,
                  status: "done",
                  durationMs,
                  eventId: data.event_id,
                  summary: data.summary || "已更新工作台",
                  stats: data.stats,
                  operationsCount: data.operations_count,
                  undoSecondsLeft: 10,
                }
              : c
          )
        );
      } catch {
        setCapsules((prev) =>
          prev.map((c) =>
            c.id === item.id
              ? {
                  ...c,
                  status: "error",
                  durationMs: Date.now() - startedAt,
                  errorMessage: "网络连接异常，请检查网络后重试",
                }
              : c
          )
        );
      } finally {
        processingIdRef.current = null;
      }
    },
    [onSuccess]
  );

  // Sequential FIFO dispatcher: picks next queued capsule whenever idle
  useEffect(() => {
    if (processingIdRef.current) return;
    const next = capsules.find((c) => c.status === "queued");
    if (!next) return;
    processingIdRef.current = next.id;
    void executeCapsule(next);
  }, [capsules, executeCapsule]);

  function enqueueInput(rawText: string) {
    const text = rawText.trim();
    if (!text) return;

    seqRef.current += 1;
    const newCapsule: DispatchCapsule = {
      id: `cap-${Date.now()}-${seqRef.current}`,
      rawInput: text,
      status: "queued",
      hints: extractLocalHints(text),
      createdAt: Date.now(),
    };

    // Instant launch: clear input immediately and keep focus for rapid-fire entry
    setInput("");
    if (pulseTimerRef.current) clearTimeout(pulseTimerRef.current);
    setLaunchPulse(false);
    requestAnimationFrame(() => {
      setLaunchPulse(true);
      pulseTimerRef.current = setTimeout(() => setLaunchPulse(false), 340);
    });
    setCapsules((prev) => [...prev, newCapsule]);
    inputRef.current?.focus();
  }

  function handleDismiss(id: string) {
    setCapsules((prev) => prev.filter((c) => c.id !== id));
  }

  function handleRetry(id: string) {
    setCapsules((prev) =>
      prev.map((c) =>
        c.id === id
          ? { ...c, status: "queued", errorMessage: undefined }
          : c
      )
    );
  }

  function handleClarifyPick(id: string, taskId: string) {
    setCapsules((prev) =>
      prev.map((c) =>
        c.id === id
          ? {
              ...c,
              status: "queued",
              selectedTaskId: taskId,
              clarificationQuestion: undefined,
              clarificationOptions: undefined,
            }
          : c
      )
    );
  }

  async function handleUndo(capsule: DispatchCapsule) {
    if (!capsule.eventId) return;
    const eventId = capsule.eventId;
    handleDismiss(capsule.id);
    try {
      await onUndoEvent(eventId);
    } catch {
      onNotify("撤销失败，请稍后重试");
    }
  }

  const inFlightCount = capsules.filter(
    (c) => c.status === "queued" || c.status === "processing"
  ).length;

  let queuedIndex = 0;

  return (
    <div
      className="shrink-0 border-t px-4 py-2.5 relative z-20"
      style={{
        borderColor: "var(--border-subtle)",
        backgroundColor: "var(--bg-sidebar)",
      }}
    >
      {/* Floating Dispatch Capsule Stack */}
      {capsules.length > 0 && (
        <div className="absolute bottom-full left-4 right-4 mb-2 flex flex-col gap-1.5 max-h-[240px] overflow-y-auto pointer-events-auto">
          {capsules.map((cap) => {
            if (cap.status === "processing") {
              const elapsedMs = Math.max(0, tickNow - (cap.startedAt ?? tickNow));
              const frame =
                BRAILLE_FRAMES[Math.floor(elapsedMs / 90) % BRAILLE_FRAMES.length];
              const stageIndex = Math.min(
                DISPATCH_STAGES.length - 1,
                Math.floor(elapsedMs / 1100)
              );
              const stageText = DISPATCH_STAGES[stageIndex];
              const elapsedSec = (elapsedMs / 1000).toFixed(1);

              return (
                <div
                  key={cap.id}
                  className="relay-capsule-in relay-scan-bar rounded-[6px] border px-3 py-2 text-[12px]"
                  style={{
                    backgroundColor: "var(--bg-elevated)",
                    borderColor: "var(--border-strong)",
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="mono text-[12px] shrink-0"
                        style={{ color: "var(--text-primary)" }}
                      >
                        {frame}
                      </span>
                      <span
                        className="font-medium shrink-0"
                        style={{ color: "var(--text-primary)" }}
                      >
                        {stageText}
                      </span>
                      <span
                        className="truncate text-[11.5px]"
                        style={{ color: "var(--text-muted)" }}
                      >
                        「{cap.rawInput}」
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {cap.hints.map((hint) => (
                        <span
                          key={hint}
                          className="hidden sm:inline-block mono text-[10.5px] px-1.5 py-0.5 rounded-[3px] border"
                          style={{
                            borderColor: "var(--border-subtle)",
                            backgroundColor: "var(--bg-surface)",
                            color: "var(--text-secondary)",
                          }}
                        >
                          {hint}
                        </span>
                      ))}
                      <span
                        className="mono text-[11px] pl-1"
                        style={{ color: "var(--text-muted)" }}
                      >
                        {elapsedSec}s
                      </span>
                    </div>
                  </div>
                </div>
              );
            }

            if (cap.status === "queued") {
              queuedIndex += 1;
              return (
                <div
                  key={cap.id}
                  className="relay-capsule-in rounded-[5px] border px-3 py-1.5 flex items-center justify-between gap-2 text-[12px]"
                  style={{
                    backgroundColor: "var(--bg-surface)",
                    borderColor: "var(--border-subtle)",
                  }}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="mono text-[10.5px] px-1.5 py-0.5 rounded-[3px] shrink-0"
                      style={{
                        backgroundColor: "var(--bg-active)",
                        color: "var(--text-secondary)",
                      }}
                    >
                      队列 #{queuedIndex}
                    </span>
                    <span
                      className="truncate"
                      style={{ color: "var(--text-secondary)" }}
                    >
                      {cap.rawInput}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span
                      className="text-[11px]"
                      style={{ color: "var(--text-muted)" }}
                    >
                      待派发
                    </span>
                    <button
                      type="button"
                      onClick={() => handleDismiss(cap.id)}
                      title="取消此条派发"
                      className="btn-ghost p-0.5 rounded-[3px] cursor-pointer"
                    >
                      <X size={12} strokeWidth={1.5} />
                    </button>
                  </div>
                </div>
              );
            }

            if (cap.status === "clarification") {
              return (
                <div
                  key={cap.id}
                  className="relay-capsule-in rounded-[6px] border p-3 space-y-2"
                  style={{
                    backgroundColor: "var(--bg-elevated)",
                    borderColor: "var(--border-strong)",
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-[12px] font-medium min-w-0">
                      <HelpCircle
                        size={13}
                        strokeWidth={1.5}
                        className="shrink-0"
                        style={{ color: "var(--status-warn)" }}
                      />
                      <span className="truncate">{cap.clarificationQuestion}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDismiss(cap.id)}
                      className="p-0.5 rounded-[3px] btn-ghost cursor-pointer shrink-0"
                    >
                      <X size={12} strokeWidth={1.5} />
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {(cap.clarificationOptions ?? []).map((opt) => (
                      <button
                        key={opt.task_id}
                        type="button"
                        onClick={() => handleClarifyPick(cap.id, opt.task_id)}
                        className="btn-outline px-2.5 py-1 rounded-[4px] text-[12px] cursor-pointer"
                      >
                        <span>{opt.title}</span>
                        {opt.matter_name && (
                          <span
                            className="ml-1.5 text-[11px]"
                            style={{ color: "var(--text-muted)" }}
                          >
                            ({opt.matter_name})
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              );
            }

            if (cap.status === "error") {
              return (
                <div
                  key={cap.id}
                  className="relay-capsule-in rounded-[5px] border px-3 py-1.5 flex items-center justify-between gap-2 text-[12px]"
                  style={{
                    backgroundColor: "var(--bg-elevated)",
                    borderColor: "var(--status-danger)",
                  }}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-1.5 h-1.5 rounded-full shrink-0"
                      style={{ backgroundColor: "var(--status-danger)" }}
                    />
                    <span
                      className="truncate"
                      style={{ color: "var(--status-danger)" }}
                    >
                      {cap.errorMessage || "解析失败"}
                    </span>
                    <span
                      className="truncate hidden sm:inline text-[11.5px]"
                      style={{ color: "var(--text-muted)" }}
                    >
                      · {cap.rawInput}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleRetry(cap.id)}
                      className="btn-outline px-2 py-0.5 rounded-[3px] text-[11.5px] font-medium flex items-center gap-1 cursor-pointer"
                    >
                      <RefreshCw size={11} strokeWidth={1.5} />
                      <span>重试</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDismiss(cap.id)}
                      className="btn-ghost p-0.5 rounded-[3px] cursor-pointer"
                    >
                      <X size={12} strokeWidth={1.5} />
                    </button>
                  </div>
                </div>
              );
            }

            // Done: Structured Result Capsule + 10s Undo
            const badges = buildStatBadges(cap.stats, cap.operationsCount);
            const secStr = cap.durationMs
              ? `${(cap.durationMs / 1000).toFixed(1)}s`
              : null;

            return (
              <div
                key={cap.id}
                className="relay-capsule-in rounded-[5px] border px-3 py-1.5 flex items-center justify-between gap-2 text-[12px]"
                style={{
                  backgroundColor: "var(--bg-surface)",
                  borderColor: "var(--border-strong)",
                }}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="w-1.5 h-1.5 rounded-full shrink-0"
                    style={{ backgroundColor: "var(--status-done)" }}
                  />
                  {badges.length > 0 && (
                    <div className="hidden sm:flex items-center gap-1 shrink-0">
                      {badges.map((b) => (
                        <span
                          key={b}
                          className="mono text-[10.5px] px-1.5 py-0.5 rounded-[3px]"
                          style={{
                            color: "var(--status-done)",
                            backgroundColor: "var(--status-done-bg)",
                          }}
                        >
                          {b}
                        </span>
                      ))}
                    </div>
                  )}
                  <span className="truncate">{cap.summary}</span>
                  {secStr && (
                    <span
                      className="mono text-[10.5px] shrink-0 hidden md:inline"
                      style={{ color: "var(--text-muted)" }}
                    >
                      · {secStr}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span
                    className="mono text-[11px]"
                    style={{ color: "var(--text-muted)" }}
                  >
                    {cap.undoSecondsLeft ?? 10}s
                  </span>
                  {cap.eventId && (
                    <button
                      type="button"
                      onClick={() => handleUndo(cap)}
                      className="btn-outline px-2 py-0.5 rounded-[3px] text-[11.5px] font-medium flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw size={11} strokeWidth={1.5} />
                      <span>撤销</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleDismiss(cap.id)}
                    className="btn-ghost p-0.5 rounded-[3px] cursor-pointer"
                  >
                    <X size={12} strokeWidth={1.5} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Always-Ready Input Box */}
      <div
        className={`flex items-end gap-2 rounded-[6px] border px-3 py-1.5 ${
          launchPulse ? "relay-launch-pulse" : ""
        }`}
        style={{
          backgroundColor: "var(--bg-canvas)",
          borderColor: "var(--border-subtle)",
        }}
      >
        <Terminal
          size={14}
          strokeWidth={1.5}
          className="shrink-0 mb-1.5"
          style={{ color: "var(--text-muted)" }}
        />
        <textarea
          ref={inputRef}
          rows={1}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
              e.preventDefault();
              enqueueInput(input);
            } else if (
              e.key === "Enter" &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing
            ) {
              e.preventDefault();
              enqueueInput(input);
            }
          }}
          placeholder={
            inFlightCount > 0
              ? "继续输入下一条，无需等待上一条解析完成..."
              : "像发微信一样倾倒新任务、粘贴对话或更新状态（回车即派发，支持连续发送）..."
          }
          className="flex-1 bg-transparent text-[13px] leading-snug py-1 max-h-[100px] resize-none focus:outline-none"
          style={{ color: "var(--text-primary)" }}
        />
        {inFlightCount > 0 && (
          <span
            className="mono text-[10.5px] px-1.5 py-0.5 rounded-[3px] shrink-0 mb-1"
            style={{
              backgroundColor: "var(--bg-active)",
              color: "var(--text-secondary)",
            }}
          >
            派发中 {inFlightCount}
          </span>
        )}
        <span
          className="mono text-[10.5px] hidden sm:inline shrink-0 mb-1.5"
          style={{ color: "var(--text-muted)" }}
        >
          ⌘K
        </span>
        <button
          type="button"
          disabled={!input.trim()}
          onClick={() => enqueueInput(input)}
          className="px-2.5 py-1 rounded-[4px] text-[12px] font-medium flex items-center gap-1 shrink-0 transition-opacity disabled:opacity-40 cursor-pointer mb-0.5"
          style={{
            backgroundColor: "var(--accent)",
            color: "var(--accent-fg)",
          }}
        >
          <span>{inFlightCount > 0 ? "继续发" : "发送"}</span>
          <CornerDownLeft size={11} strokeWidth={1.5} />
        </button>
      </div>
    </div>
  );
}
