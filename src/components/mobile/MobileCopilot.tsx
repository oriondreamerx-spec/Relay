"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type {
  ClarificationOption,
  Matter,
  Person,
  StreamApiResponse,
  StreamEvent,
  Task,
} from "@/types/relay";
import { calcDaysSince, formatTimeHM, isSameDayInTimezone } from "@/lib/date";
import { burstSparkles } from "@/lib/morandi";
import { DawnLogo } from "@/components/brand/DawnLogo";
import { usePetOptional } from "@/components/pet/PetContext";
import { PetRoamingStage } from "@/components/pet/PetRoamingStage";
import type { WaitingReminderTarget } from "@/components/pet/types";

interface MobileCopilotProps {
  tasks: Task[];
  matters: Matter[];
  people: Person[];
  streamEvents: StreamEvent[];
  serverDate: string;
  timezone: string;
  isOffline: boolean;
  onToggleDone: (task: Task) => void;
  onOpenPing: (task: Task, personName: string) => void;
  onReceiveProgress: (task: Task) => void;
  onStreamSuccess: (res: StreamApiResponse) => Promise<void>;
  onUndoEvent: (eventId: string) => Promise<void>;
  onNotify: (msg: string) => void;
}

type MobileTab = "stream" | "board";
type BoardFilter = "today" | "all" | "waiting";
type TopIslandState = "idle" | "voice" | "thinking" | "sync" | "error";

interface SpeechRecLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: { results: { length: number; [k: number]: { 0: { transcript: string } } } }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  abort: () => void;
}

export function MobileCopilot({
  tasks,
  matters,
  people,
  streamEvents,
  serverDate,
  timezone,
  isOffline,
  onToggleDone,
  onOpenPing,
  onReceiveProgress,
  onStreamSuccess,
  onUndoEvent,
  onNotify,
}: MobileCopilotProps) {
  const [tab, setTab] = useState<MobileTab>("stream");
  const [boardFilter, setBoardFilter] = useState<BoardFilter>("today");
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);

  // Compact top Dynamic Island state
  const [islandState, setIslandState] = useState<TopIslandState>("idle");
  const [islandLabel, setIslandLabel] = useState("");
  const islandTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Clarification & Undo
  const [clarification, setClarification] = useState<{
    rawInput: string;
    question: string;
    options: ClarificationOption[];
  } | null>(null);
  const [lastUndoId, setLastUndoId] = useState<string | null>(null);

  // Mobile Ping sheet
  const [mobilePing, setMobilePing] = useState<{
    task: Task;
    personName: string;
    tone: "polite" | "direct";
    draft: string;
    loading: boolean;
  } | null>(null);

  const msgEndRef = useRef<HTMLDivElement>(null);
  const recRef = useRef<SpeechRecLike | null>(null);
  const spokenRef = useRef("");

  const matterMap = new Map(matters.map((m) => [m.id, m.title]));
  const personMap = new Map(people.map((p) => [p.id, p.name]));
  const pet = usePetOptional();

  // Sync mobile Dynamic Island activity to compact Shiba Mochi pet
  useEffect(() => {
    if (!pet) return;
    const active =
      islandState === "voice" ||
      islandState === "thinking" ||
      Boolean(mobilePing);
    pet.setIslandListening(active);
  }, [pet, islandState, mobilePing]);

  const overdueWaiting = useMemo<WaitingReminderTarget[]>(() => {
    return tasks
      .filter((t) => t.status === "waiting")
      .map((t) => ({
        task: t,
        personName: t.person_id ? personMap.get(t.person_id) || "相关方" : "相关方",
        days: calcDaysSince(t.waiting_since || t.first_seen_date),
      }))
      .filter((item) => item.days > 3);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks, people]);

  const flashIsland = (
    next: TopIslandState,
    label: string,
    durationMs = 2400
  ) => {
    setIslandState(next);
    setIslandLabel(label);
    if (islandTimerRef.current) clearTimeout(islandTimerRef.current);
    if (next !== "idle" && durationMs > 0) {
      islandTimerRef.current = setTimeout(() => {
        setIslandState("idle");
        setIslandLabel("");
      }, durationMs);
    }
  };

  useEffect(() => {
    if (tab === "stream") {
      msgEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [streamEvents.length, tab]);

  async function submitText(rawText: string, selectedTaskId?: string) {
    const text = rawText.trim();
    if (!text || sending) return;
    if (isOffline) {
      flashIsland("error", "网络已断开", 2600);
      return;
    }

    setSending(true);
    setInput("");
    flashIsland("thinking", "Helium 调度中…", 0);

    try {
      const res = await fetch("/api/stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          raw_input: text,
          clarification_override: selectedTaskId
            ? { selected_task_id: selectedTaskId }
            : undefined,
        }),
      });
      const data = (await res.json()) as StreamApiResponse;
      if (!res.ok) {
        flashIsland("error", data.error || "解析失败", 2600);
        return;
      }

      if (data.needs_clarification && data.clarification_options?.length) {
        setClarification({
          rawInput: text,
          question: data.clarification_question || "请确认具体任务：",
          options: data.clarification_options,
        });
        flashIsland("idle", "", 0);
        return;
      }

      setClarification(null);
      await onStreamSuccess(data);
      if (data.event_id) setLastUndoId(data.event_id);
      flashIsland("sync", "已实时同步至桌面", 2400);
    } catch {
      flashIsland("error", "网络异常，请重试", 2600);
    } finally {
      setSending(false);
    }
  }

  function startMobileVoice() {
    if (typeof window === "undefined") return;
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecLike;
      webkitSpeechRecognition?: new () => SpeechRecLike;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechRec) {
      onNotify("当前手机浏览器暂不支持语音转文字");
      return;
    }

    try {
      recRef.current?.abort();
    } catch {
      // ignore
    }

    spokenRef.current = "";
    flashIsland("voice", "语音聆听中…", 0);

    try {
      const rec = new SpeechRec();
      rec.lang = "zh-CN";
      rec.continuous = false;
      rec.interimResults = true;
      rec.onresult = (e) => {
        let str = "";
        for (let i = 0; i < e.results.length; i++) {
          str += e.results[i][0].transcript;
        }
        spokenRef.current = str.trim();
        setInput(spokenRef.current);
      };
      rec.onerror = () => {
        flashIsland("idle", "", 0);
      };
      rec.onend = () => {
        const finalText = spokenRef.current.trim();
        if (finalText) {
          void submitText(finalText);
        } else {
          flashIsland("idle", "", 0);
        }
      };
      recRef.current = rec;
      rec.start();
    } catch {
      flashIsland("idle", "", 0);
    }
  }

  async function openMobilePing(
    task: Task,
    personName: string,
    tone: "polite" | "direct" = "polite"
  ) {
    onOpenPing(task, personName);
    setMobilePing({ task, personName, tone, draft: "", loading: true });
    try {
      const res = await fetch("/api/ai/ping-draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ task_id: task.id, tone }),
      });
      const data = (await res.json()) as { draft?: string; error?: string };
      if (!res.ok || !data.draft) {
        setMobilePing(null);
        onNotify(data.error || "生成话术失败");
        return;
      }
      setMobilePing({
        task,
        personName,
        tone,
        draft: data.draft,
        loading: false,
      });
    } catch {
      setMobilePing(null);
      onNotify("网络异常");
    }
  }

  // Board lists
  const todayItems = tasks.filter((t) => {
    if (t.status === "archived" || t.status === "waiting") return false;
    if (t.status === "done") {
      return isSameDayInTimezone(t.completed_at, serverDate, timezone);
    }
    return (
      t.is_today_focus ||
      isSameDayInTimezone(t.due_time, serverDate, timezone)
    );
  });
  const allTodoItems = tasks.filter((t) => t.status === "todo");
  const waitingItems = tasks
    .filter((t) => t.status === "waiting")
    .sort(
      (a, b) =>
        calcDaysSince(b.waiting_since || b.first_seen_date) -
        calcDaysSince(a.waiting_since || a.first_seen_date)
    );

  const visibleBoardItems =
    boardFilter === "today"
      ? todayItems
      : boardFilter === "all"
      ? allTodoItems
      : waitingItems;

  const chronologicalEvents = [...streamEvents].reverse().slice(-20);

  return (
    <div className="h-dvh flex flex-col bg-[#FAF6F0] relative overflow-hidden">
      <div className="ambient-sunlight" />
      <div className="paper-grain" />

      {/* Top Bar + Compact Mobile Dynamic Island */}
      <header className="relative z-20 pt-3 pb-2.5 px-4 bg-[#FAF6F0]/90 backdrop-blur-md border-b border-[rgba(31,28,24,0.06)] flex items-center justify-between min-h-[52px]">
        <DawnLogo variant="lockup" size={20} />

        {/* Top Dynamic Island Pill */}
        <div
          className="phone-di h-[32px] px-3 flex items-center justify-center gap-2 overflow-hidden"
          style={{
            minWidth: islandState === "idle" ? 116 : 196,
          }}
        >
          {islandState === "idle" ? (
            <div className="flex items-center gap-1.5 text-[11px] text-white/85 tabular">
              <span className="gemini-orb !w-2.5 !h-2.5" />
              <span>
                {isOffline ? "离线" : `今日 ${todayItems.filter((t) => t.status === "done").length}/${todayItems.length}`}
              </span>
            </div>
          ) : islandState === "voice" ? (
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-white/90">{islandLabel}</span>
              <div className="flex items-center gap-[2px] h-[14px]">
                <span className="wave-bar" style={{ "--h": "12px", background: "#60A5FA" } as React.CSSProperties} />
                <span className="wave-bar" style={{ "--h": "16px", background: "#C084FC", animationDelay: "0.1s" } as React.CSSProperties} />
                <span className="wave-bar" style={{ "--h": "10px", background: "#34D399", animationDelay: "0.2s" } as React.CSSProperties} />
              </div>
            </div>
          ) : islandState === "thinking" ? (
            <div className="flex items-center gap-2 text-[11px] text-white/90">
              <span className="gemini-orb !w-3 !h-3" />
              <span>{islandLabel}</span>
            </div>
          ) : islandState === "sync" ? (
            <div className="flex items-center gap-1.5 text-[11px] text-white font-medium">
              <span className="w-3.5 h-3.5 rounded-full bg-[#6B7C6E] flex items-center justify-center text-[9px]">
                ✓
              </span>
              <span>{islandLabel}</span>
            </div>
          ) : (
            <div className="flex items-center gap-1.5 text-[11px] text-[#FBEFE9]">
              <span className="w-2 h-2 rounded-full bg-[#D46A43]" />
              <span className="truncate max-w-[160px]">{islandLabel}</span>
            </div>
          )}
        </div>

        <span className="tabular text-[11px] text-[#9A9084]">
          {serverDate.slice(5)}
        </span>
      </header>

      {/* Main Content */}
      <div className="relative z-10 flex-1 min-h-0 flex flex-col overflow-hidden">
        {/* Compact Mobile Pet: quietly perched on top-right edge without blocking touch targets */}
        <PetRoamingStage
          compact
          overdueWaiting={overdueWaiting}
          onOpenPing={(t, name) => void openMobilePing(t, name, "polite")}
          className={tab === "board" ? "!top-[52px]" : "!top-1.5"}
        />
        {tab === "stream" ? (
          <>
            <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3">
              {chronologicalEvents.length === 0 ? (
                <div className="py-16 text-center space-y-2">
                  <p className="font-serif-journal text-[16px] text-[#1F1C18]">
                    随时倾倒一句，电脑 1 秒同步
                  </p>
                  <p className="text-[12.5px] text-[#9A9084]">
                    例如：明天上午10点跟王主任碰方案 / 郭老师说接待不用跟进了
                  </p>
                </div>
              ) : (
                chronologicalEvents.map((ev) => (
                  <div key={ev.id} className="space-y-2">
                    <div className="flex flex-col items-end">
                      <div className="max-w-[85%] px-3.5 py-2 rounded-[18px] rounded-br-[4px] bg-[#1F1C18] text-white text-[13px] leading-relaxed">
                        {ev.raw_input}
                      </div>
                      <span className="tabular text-[10px] text-[#9A9084] mt-1">
                        {formatTimeHM(ev.created_at, timezone)}
                      </span>
                    </div>
                    <div className="flex flex-col items-start">
                      <div className="max-w-[90%] px-3.5 py-2 rounded-[18px] rounded-bl-[4px] bg-white border border-[rgba(31,28,24,0.06)] text-[#4E4A45] text-[12.5px] shadow-2xs flex items-center gap-2">
                        <span>
                          {ev.is_reverted
                            ? `已撤销：${ev.ai_summary || "上次变更"}`
                            : ev.ai_summary || "已更新工作台"}
                        </span>
                        {!ev.is_reverted && ev.id === lastUndoId && (
                          <button
                            type="button"
                            onClick={() => {
                              setLastUndoId(null);
                              void onUndoEvent(ev.id);
                            }}
                            className="shrink-0 text-[11px] px-2 py-0.5 rounded-full bg-[#FAF6F0] text-[#E5A24B] font-medium"
                          >
                            撤销
                          </button>
                        )}
                      </div>
                      <span className="tabular text-[10px] text-[#9A9084] mt-1">
                        Nova · {formatTimeHM(ev.created_at, timezone)}
                      </span>
                    </div>
                  </div>
                ))
              )}
              <div ref={msgEndRef} />
            </div>

            {/* Clarification Popover */}
            {clarification && (
              <div className="mx-3 mb-2 p-3.5 rounded-[18px] bg-[#1A1714] text-white space-y-2.5 shadow-xl">
                <div className="flex items-center justify-between gap-2 text-[12.5px]">
                  <span>{clarification.question}</span>
                  <button
                    type="button"
                    onClick={() => setClarification(null)}
                    className="text-white/50 text-[11px]"
                  >
                    取消
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {clarification.options.map((opt) => (
                    <button
                      key={opt.task_id}
                      type="button"
                      onClick={() =>
                        void submitText(clarification.rawInput, opt.task_id)
                      }
                      className="px-3 py-1.5 rounded-full bg-white/15 text-[12px] text-white"
                    >
                      {opt.title}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Mobile Input Bar */}
            <div className="p-3 bg-white/95 border-t border-[rgba(31,28,24,0.06)] space-y-2 shrink-0">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void submitText(input);
                }}
                className="flex items-center gap-2"
              >
                <button
                  type="button"
                  onClick={startMobileVoice}
                  aria-label="语音速记"
                  className="w-[38px] h-[38px] rounded-full bg-[#1A1714] text-white flex items-center justify-center shrink-0"
                >
                  <svg
                    width="15"
                    height="15"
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
                <input
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder="发一句进展或新待办..."
                  className="flex-1 h-[38px] px-3.5 rounded-full bg-[#FAF6F0] border border-[rgba(31,28,24,0.07)] text-[13px] text-[#1F1C18] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={sending || !input.trim()}
                  className="h-[38px] px-4 rounded-full bg-[#1F1C18] text-white text-[12.5px] font-medium disabled:opacity-40 shrink-0"
                >
                  发送
                </button>
              </form>
            </div>
          </>
        ) : (
          <>
            {/* Board 3-segment switcher */}
            <div className="p-3 bg-white/90 border-b border-[rgba(31,28,24,0.05)] shrink-0">
              <div className="grid grid-cols-3 p-0.5 rounded-full bg-[#FAF6F0] text-[12px]">
                {(
                  [
                    { id: "today", label: "今日" },
                    { id: "all", label: "全部待办" },
                    { id: "waiting", label: "等待中" },
                  ] as const
                ).map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setBoardFilter(s.id)}
                    className={`py-1.5 rounded-full transition-all ${
                      boardFilter === s.id
                        ? "bg-white text-[#1F1C18] font-semibold shadow-2xs"
                        : "text-[#635B52]"
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5">
              {visibleBoardItems.length === 0 ? (
                <div className="py-12 text-center text-[13px] text-[#9A9084]">
                  暂无事项
                </div>
              ) : (
                visibleBoardItems.map((t) => {
                  const isDone = t.status === "done";
                  const matterName = t.matter_id
                    ? matterMap.get(t.matter_id) || "日常事项"
                    : "日常事项";
                  const personName = t.person_id
                    ? personMap.get(t.person_id) || "相关方"
                    : "相关方";
                  const waitDays = calcDaysSince(
                    t.waiting_since || t.first_seen_date
                  );
                  const timeLabel =
                    t.due_time_label ||
                    (t.due_time ? formatTimeHM(t.due_time, timezone) : null);

                  return (
                    <div
                      key={t.id}
                      className="p-3.5 rounded-[16px] bg-white border border-[rgba(31,28,24,0.05)] flex items-center justify-between gap-2.5 shadow-2xs"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        {t.status !== "waiting" && (
                          <input
                            type="checkbox"
                            checked={isDone}
                            onChange={(e) => {
                              if (!isDone) {
                                const rect =
                                  e.currentTarget.getBoundingClientRect();
                                burstSparkles(
                                  rect.left + rect.width / 2,
                                  rect.top + rect.height / 2
                                );
                              }
                              onToggleDone(t);
                              flashIsland("sync", "已同步至桌面", 1800);
                            }}
                            className="tactile-check"
                          />
                        )}
                        <div className="min-w-0">
                          <div
                            className={`text-[13.5px] font-medium truncate ${
                              isDone
                                ? "line-through text-[#9A9084]"
                                : "text-[#1F1C18]"
                            }`}
                          >
                            {t.title}
                          </div>
                          <div className="text-[11.5px] text-[#9A9084] mt-0.5 tabular">
                            {t.status === "waiting"
                              ? `${personName} · 已等 ${waitDays} 天`
                              : matterName}
                          </div>
                        </div>
                      </div>

                      {t.status === "waiting" ? (
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              void openMobilePing(t, personName, "polite")
                            }
                            className="px-2.5 py-1 rounded-full text-[11px] bg-[#FDF4E6] text-[#E5A24B] font-medium"
                          >
                            话术
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              onReceiveProgress(t);
                              flashIsland("sync", "已转入今日焦点", 1800);
                            }}
                            className="px-2.5 py-1 rounded-full text-[11px] bg-[#EEF3EF] text-[#6B7C6E] font-medium"
                          >
                            推进
                          </button>
                        </div>
                      ) : (
                        timeLabel && (
                          <span className="tabular text-[11.5px] font-semibold px-2 py-0.5 rounded-full bg-[#EEF4FA] text-[#5B7FA6] shrink-0">
                            {timeLabel}
                          </span>
                        )
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </>
        )}
      </div>

      {/* Mobile Ping Sheet */}
      {mobilePing && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setMobilePing(null);
          }}
          className="fixed inset-0 z-50 bg-[#1F1C18]/35 flex items-end p-3"
        >
          <div className="w-full rounded-[24px] bg-[#1A1714] text-white p-4 space-y-3 shadow-2xl">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-medium">
                微信催办话术 · {mobilePing.personName}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    void openMobilePing(
                      mobilePing.task,
                      mobilePing.personName,
                      "polite"
                    )
                  }
                  className={`px-2 py-0.5 rounded-full text-[11px] ${
                    mobilePing.tone === "polite"
                      ? "bg-white text-[#1A1714] font-medium"
                      : "bg-white/10 text-white/70"
                  }`}
                >
                  礼貌温和
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void openMobilePing(
                      mobilePing.task,
                      mobilePing.personName,
                      "direct"
                    )
                  }
                  className={`px-2 py-0.5 rounded-full text-[11px] ${
                    mobilePing.tone === "direct"
                      ? "bg-white text-[#1A1714] font-medium"
                      : "bg-white/10 text-white/70"
                  }`}
                >
                  简洁直接
                </button>
              </div>
            </div>
            <div className="p-3 rounded-[14px] bg-white/[0.08] text-[13px] leading-relaxed min-h-[60px]">
              {mobilePing.loading ? "Helium 起草中…" : mobilePing.draft}
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setMobilePing(null)}
                className="px-3 py-1.5 rounded-full text-[12px] text-white/60"
              >
                关闭
              </button>
              <button
                type="button"
                disabled={mobilePing.loading || !mobilePing.draft}
                onClick={() => {
                  navigator.clipboard?.writeText(mobilePing.draft);
                  onNotify("微信催办话术已复制");
                  setMobilePing(null);
                }}
                className="px-4 py-1.5 rounded-full text-[12px] font-medium bg-white text-[#1A1714]"
              >
                一键复制
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bottom Dual Tab */}
      <nav className="relative z-20 h-[60px] bg-white/95 border-t border-[rgba(31,28,24,0.06)] grid grid-cols-2 items-center shrink-0">
        <button
          type="button"
          onClick={() => setTab("stream")}
          className="flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors"
          style={{ color: tab === "stream" ? "#1F1C18" : "#9A9084" }}
        >
          <svg
            width="17"
            height="17"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M2.5 3.5h11v7.5h-6l-3 2.5V11h-2z" />
          </svg>
          <span>速记流</span>
        </button>
        <button
          type="button"
          onClick={() => setTab("board")}
          className="flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors"
          style={{ color: tab === "board" ? "#1F1C18" : "#9A9084" }}
        >
          <svg
            width="17"
            height="17"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <rect x="2.5" y="2.5" width="11" height="11" rx="2" />
            <line x1="2.5" y1="6.5" x2="13.5" y2="6.5" />
          </svg>
          <span>看板</span>
        </button>
      </nav>
    </div>
  );
}
