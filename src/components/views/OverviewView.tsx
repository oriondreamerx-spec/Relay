"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { CheckCircle2, ChevronRight, Loader2 } from "lucide-react";
import type { Matter, Person, Task } from "@/types/relay";
import { PetRoamingStage } from "@/components/pet/PetRoamingStage";
import type { WaitingReminderTarget } from "@/components/pet/types";
import {
  calcDaysSince,
  formatCompactTaskTime,
  formatScheduleOverviewPhrase,
  formatTimeHM,
  isSameDayInTimezone,
} from "@/lib/date";
import {
  burstSparkles,
  getCountdownText,
  getDewdropColor,
  getGreetingText,
  getInitial,
  pickMorandi,
  type LightMood,
} from "@/lib/morandi";

interface OverviewViewProps {
  lightMood: LightMood;
  displayName?: string | null;
  tasks: Task[];
  matters: Matter[];
  templates: Matter[];
  people: Person[];
  serverDate: string;
  timezone: string;
  flashingCards: Set<string>;
  onToggleDone: (task: Task) => void;
  onToggleFocus: (task: Task) => void;
  onOpenPing: (task: Task, personName: string) => void;
  onReceiveProgress: (task: Task) => void;
  onOpenMatterDrawer: (matterId: string) => void;
  onOpenArchivedMatters?: () => void;
  onSwitchToWaiting: () => void;
  onFocusSuggested: (count: number) => Promise<void>;
  onCreateMatter: (title: string, templateId?: string) => Promise<void>;
  onNotify: (msg: string) => void;
}

export function OverviewView({
  lightMood,
  displayName,
  tasks,
  matters,
  templates,
  people,
  serverDate,
  timezone,
  flashingCards,
  onToggleDone,
  onToggleFocus,
  onOpenPing,
  onReceiveProgress,
  onOpenMatterDrawer,
  onOpenArchivedMatters,
  onSwitchToWaiting,
  onFocusSuggested,
  onCreateMatter,
  onNotify,
}: OverviewViewProps) {
  const [matterFilter, setMatterFilter] = useState<"all" | "overdue">("all");
  const [suggesting, setSuggesting] = useState(false);
  const [newMatterOpen, setNewMatterOpen] = useState(false);
  const [newMatterTitle, setNewMatterTitle] = useState("");
  const [selectedTemplateId, setSelectedTemplateId] = useState("");
  const [creatingMatter, setCreatingMatter] = useState(false);
  const [doneSectionExpanded, setDoneSectionExpanded] = useState(false);
  const [recentlyDoneIds, setRecentlyDoneIds] = useState<Set<string>>(
    () => new Set()
  );
  const recentlyDoneTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(
    new Map()
  );
  const prevDoneIdsRef = useRef<Set<string> | null>(null);

  const scheduleLingerDone = useCallback((taskId: string) => {
    setRecentlyDoneIds((prev) => {
      if (prev.has(taskId)) return prev;
      const next = new Set(prev);
      next.add(taskId);
      return next;
    });
    const existingTimer = recentlyDoneTimersRef.current.get(taskId);
    if (existingTimer) clearTimeout(existingTimer);
    const timer = setTimeout(() => {
      recentlyDoneTimersRef.current.delete(taskId);
      setRecentlyDoneIds((prev) => {
        if (!prev.has(taskId)) return prev;
        const next = new Set(prev);
        next.delete(taskId);
        return next;
      });
    }, 3500);
    recentlyDoneTimersRef.current.set(taskId, timer);
  }, []);

  const clearLingerDone = useCallback((taskId: string) => {
    const existingTimer = recentlyDoneTimersRef.current.get(taskId);
    if (existingTimer) {
      clearTimeout(existingTimer);
      recentlyDoneTimersRef.current.delete(taskId);
    }
    setRecentlyDoneIds((prev) => {
      if (!prev.has(taskId)) return prev;
      const next = new Set(prev);
      next.delete(taskId);
      return next;
    });
  }, []);

  useEffect(() => {
    const timers = recentlyDoneTimersRef.current;
    return () => {
      for (const t of timers.values()) clearTimeout(t);
      timers.clear();
    };
  }, []);

  useEffect(() => {
    const currentDoneIds = new Set(
      tasks
        .filter(
          (t) =>
            t.status === "done" &&
            isSameDayInTimezone(t.completed_at, serverDate, timezone)
        )
        .map((t) => t.id)
    );

    if (prevDoneIdsRef.current === null) {
      prevDoneIdsRef.current = currentDoneIds;
      return;
    }

    for (const id of currentDoneIds) {
      if (!prevDoneIdsRef.current.has(id)) {
        scheduleLingerDone(id);
      }
    }
    for (const id of prevDoneIdsRef.current) {
      if (!currentDoneIds.has(id)) {
        clearLingerDone(id);
      }
    }
    prevDoneIdsRef.current = currentDoneIds;
  }, [tasks, serverDate, timezone, scheduleLingerDone, clearLingerDone]);

  const heroStageRef = useRef<HTMLDivElement>(null);
  const cardsSectionRef = useRef<HTMLElement>(null);
  const [cardsTopPx, setCardsTopPx] = useState<number>(112);

  useEffect(() => {
    const updateCardsTop = () => {
      const container = heroStageRef.current;
      const cards = cardsSectionRef.current;
      if (!container || !cards) return;
      const top = cards.offsetTop;
      if (top > 0) setCardsTopPx(top);
    };
    updateCardsTop();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(updateCardsTop);
    if (heroStageRef.current) ro.observe(heroStageRef.current);
    if (cardsSectionRef.current) ro.observe(cardsSectionRef.current);
    window.addEventListener("resize", updateCardsTop);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", updateCardsTop);
    };
  }, []);

  const matterMap = new Map(matters.map((m) => [m.id, m.title]));
  const personMap = new Map(people.map((p) => [p.id, p]));

  // Today tasks:
  // - Incomplete: is_today_focus OR due today (non-archived, non-waiting)
  // - Done: strictly completed today (prevents previous days' completed focus tasks from piling up)
  const todayTasks = tasks
    .filter((t) => {
      if (t.status === "archived" || t.status === "waiting") return false;
      if (t.status === "done") {
        return isSameDayInTimezone(t.completed_at, serverDate, timezone);
      }
      const isDueToday = isSameDayInTimezone(t.due_time, serverDate, timezone);
      return t.is_today_focus || isDueToday;
    })
    .sort((a, b) => {
      // Incomplete first, then timed tasks earliest first
      if (a.status === "done" && b.status !== "done") return 1;
      if (a.status !== "done" && b.status === "done") return -1;
      if (a.due_time && !b.due_time) return -1;
      if (!a.due_time && b.due_time) return 1;
      if (a.due_time && b.due_time) return a.due_time.localeCompare(b.due_time);
      return 0;
    });

  // Visible in main focus list: all incomplete + just-completed tasks lingering for 3.5s
  const activeTodayTasks = todayTasks.filter(
    (t) => t.status !== "done" || recentlyDoneIds.has(t.id)
  );
  // Folded into collapsible "今日已完成" section once linger window finishes
  const collapsedDoneTasks = todayTasks
    .filter((t) => t.status === "done" && !recentlyDoneIds.has(t.id))
    .sort((a, b) => (b.completed_at || "").localeCompare(a.completed_at || ""));

  // Scheduled today (not done)
  const scheduled = todayTasks.filter(
    (t) =>
      t.status !== "done" &&
      (Boolean(t.due_time) || Boolean(t.due_time_label))
  );

  // All waiting tasks sorted by waiting days desc
  const allWaiting = tasks
    .filter((t) => t.status === "waiting")
    .sort(
      (a, b) =>
        calcDaysSince(b.waiting_since || b.first_seen_date) -
        calcDaysSince(a.waiting_since || a.first_seen_date)
    );
  const urgentWaitingCount = allWaiting.filter(
    (t) => calcDaysSince(t.waiting_since || t.first_seen_date) >= 4
  ).length;

  const overdueWaiting = useMemo<WaitingReminderTarget[]>(() => {
    return allWaiting
      .map((t) => {
        const days = calcDaysSince(t.waiting_since || t.first_seen_date);
        const person = t.person_id ? personMap.get(t.person_id) : null;
        return {
          task: t,
          personName: person?.name || "相关方",
          days,
        };
      })
      .filter((item) => item.days > 3);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks, people]);

  // Visible active matters
  const activeMatters = matters.filter((m) => m.status !== "archived");
  const archivedMattersCount = matters.length - activeMatters.length;
  const visibleMatters = activeMatters
    .filter((m) => {
      if (matterFilter === "all") return true;
      return tasks.some((t) => {
        if (t.matter_id !== m.id || t.status === "done" || t.status === "archived") {
          return false;
        }
        const stagnant = calcDaysSince(t.first_seen_date);
        const waitDays =
          t.status === "waiting"
            ? calcDaysSince(t.waiting_since || t.first_seen_date)
            : 0;
        return stagnant >= 3 || waitDays >= 3;
      });
    })
    .sort((a, b) => {
      if (matterFilter !== "overdue") return 0;
      const maxDays = (mId: string) =>
        Math.max(
          0,
          ...tasks
            .filter(
              (t) =>
                t.matter_id === mId &&
                t.status !== "done" &&
                t.status !== "archived"
            )
            .map((t) => calcDaysSince(t.waiting_since || t.first_seen_date))
        );
      return maxDays(b.id) - maxDays(a.id);
    });

  const { greeting, dateLabel } = getGreetingText(lightMood, serverDate);

  const firstScheduledPhrase = scheduled[0]
    ? formatScheduleOverviewPhrase(
        scheduled[0].due_time,
        scheduled[0].due_time_label,
        serverDate,
        timezone
      )
    : null;

  async function handleSuggestFocus() {
    if (suggesting) return;
    setSuggesting(true);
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
        recommendations?: Array<{ task_id: string; title: string; reason: string }>;
        error?: string;
        message?: string;
      };
      if (!res.ok) {
        const reason = data.error || `请求失败（HTTP ${res.status}）`;
        onNotify(`推荐今日焦点失败：${reason}`);
      } else if (!data.recommendations || data.recommendations.length === 0) {
        onNotify(data.message || "当前暂无可推荐的待办任务");
      } else {
        await onFocusSuggested(data.recommendations.length);
      }
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        onNotify("推荐今日焦点失败：请求超时（>30s），请稍后重试");
      } else {
        const reason = err instanceof Error ? err.message : "网络连接异常";
        onNotify(`推荐今日焦点失败：${reason}`);
      }
    } finally {
      clearTimeout(timer);
      setSuggesting(false);
    }
  }

  async function handleCreateMatterSubmit(e: React.FormEvent) {
    e.preventDefault();
    const title = newMatterTitle.trim();
    if (!title || creatingMatter) return;
    setCreatingMatter(true);
    try {
      await onCreateMatter(title, selectedTemplateId || undefined);
      setNewMatterTitle("");
      setSelectedTemplateId("");
      setNewMatterOpen(false);
    } finally {
      setCreatingMatter(false);
    }
  }

  return (
    <div>
      {/* 1. 晨间抬头 + 无边界破框萌宠漫游层 + 首屏双卡区 */}
      <div ref={heroStageRef} className="relative">
        <PetRoamingStage
          restingTopPx={cardsTopPx}
          overdueWaiting={overdueWaiting}
          onOpenPing={onOpenPing}
        />

        <section className="flex flex-col sm:flex-row sm:items-center justify-between gap-6 mb-9 min-h-[82px]">
          <div className="space-y-2 max-w-[650px]">
            <div className="flex items-baseline gap-3.5 flex-wrap">
              <h1 className="font-serif-journal text-[30px] sm:text-[34px] font-semibold tracking-tight text-[#1F1C18]">
                {displayName?.trim() ? `${greeting}，${displayName.trim()}` : greeting}
              </h1>
              <span className="font-serif-journal tabular text-[16px] text-[#9A9084]">
                {dateLabel}
              </span>
            </div>
            <p className="text-[14.5px] leading-relaxed text-[#635B52]">
              {scheduled.length > 0 && firstScheduledPhrase ? (
                <>
                  {firstScheduledPhrase} 有「{scheduled[0].title}」，
                </>
              ) : (
                <>今日暂无固定时间日程，</>
              )}
              {urgentWaitingCount > 0 ? (
                <>
                  另有{" "}
                  <span className="text-[#1F1C18] font-semibold tabular">
                    {urgentWaitingCount}
                  </span>{" "}
                  件等待超期事项建议顺手戳一下。
                </>
              ) : allWaiting.length > 0 ? (
                <>
                  当前有{" "}
                  <span className="text-[#1F1C18] font-semibold tabular">
                    {allWaiting.length}
                  </span>{" "}
                  件外部协作与审批正在流转中。
                </>
              ) : (
                <>外部协作顺畅，按自己的节奏推进今日焦点吧。</>
              )}
            </p>
          </div>
        </section>

        {/* 2. 首屏双卡区 */}
        <section
          ref={cardsSectionRef}
          className="grid grid-cols-1 lg:grid-cols-12 gap-6 mb-10"
        >
        {/* 左卡：今日焦点与日程 */}
        <div
          id="card-today-focus"
          className={`lg:col-span-7 pebble-card p-6 sm:p-7 flex flex-col max-h-[380px] ${
            flashingCards.has("card-today-focus") ? "flash-warm" : ""
          }`}
        >
          <div className="flex items-center justify-between gap-2 mb-5 shrink-0">
            <div className="flex items-center gap-2.5">
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0"
                style={{
                  background: "#FF7A59",
                  boxShadow: "0 0 0 3px rgba(255, 122, 89, 0.20)",
                }}
              />
              <h2 className="font-serif-journal text-[16.5px] font-semibold text-[#1F1C18]">
                今日焦点与日程
              </h2>
            </div>
            <div className="relative group/suggest">
              <button
                type="button"
                disabled={suggesting}
                onClick={() => void handleSuggestFocus()}
                title="根据截止时间与等待时长，从全部待办中为你挑选今日最需推进的事项"
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[12px] font-medium transition-opacity disabled:opacity-65 cursor-pointer"
                style={{
                  background: "var(--mood-accent-soft)",
                  color: "var(--mood-accent)",
                }}
              >
                {suggesting && (
                  <Loader2 size={12} strokeWidth={2} className="animate-spin shrink-0" />
                )}
                <span>{suggesting ? "正在推荐今日焦点..." : "✦ 推荐今日焦点"}</span>
              </button>
              <div
                role="tooltip"
                className="pointer-events-none opacity-0 group-hover/suggest:opacity-100 transition-opacity duration-150 absolute right-0 top-full mt-2 z-30 w-[260px] px-3 py-2 rounded-[12px] bg-[#1F1C18] text-[#FAF6F0] text-[11.5px] leading-relaxed shadow-lg"
              >
                根据截止时间与等待时长，从全部待办中为你挑选今日最需推进的事项
              </div>
            </div>
          </div>

          <div className="space-y-2 flex-1 min-h-0 overflow-y-auto pr-1">
            {activeTodayTasks.length === 0 ? (
              collapsedDoneTasks.length > 0 ? (
                <div className="py-8 text-center space-y-1.5">
                  <div className="inline-flex items-center gap-1.5 text-[13.5px] font-medium text-[#6B7C6E]">
                    <CheckCircle2 size={15} strokeWidth={1.8} />
                    <span>今日焦点已全部完成</span>
                  </div>
                  <p className="text-[12.5px] text-[#9A9084]">
                    享受片刻松弛，或点击「✦ 推荐今日焦点」再挑几项推进
                  </p>
                </div>
              ) : (
                <div className="py-10 text-center space-y-2">
                  <p className="text-[13.5px] text-[#9A9084]">
                    今日焦点还是空的，按 ⌘K 轻声说一句，或点击「✦ 推荐今日焦点」为你挑选 3 项
                  </p>
                </div>
              )
            ) : (
              <AnimatePresence initial={false}>
                {activeTodayTasks.map((t) => {
                  const isDone = t.status === "done";
                  const matterName = t.matter_id ? matterMap.get(t.matter_id) : null;
                  const canOpenDrawer = Boolean(t.matter_id && matterName);
                  const timeLabel =
                    t.due_time_label ||
                    (t.due_time ? formatTimeHM(t.due_time, timezone) : null);
                  const countdown = !isDone ? getCountdownText(t.due_time) : null;
                  const stagnantDays = calcDaysSince(t.first_seen_date);

                  return (
                    <motion.div
                      key={t.id}
                      layout="position"
                      initial={{ opacity: 0, y: -4 }}
                      animate={{ opacity: isDone ? 0.55 : 1, y: 0 }}
                      exit={{
                        opacity: 0,
                        height: 0,
                        marginTop: 0,
                        marginBottom: 0,
                        overflow: "hidden",
                      }}
                      transition={{ duration: 0.24, ease: "easeInOut" }}
                      onClick={() => {
                        if (canOpenDrawer && t.matter_id) {
                          onOpenMatterDrawer(t.matter_id);
                        }
                      }}
                      title={
                        canOpenDrawer
                          ? `查看事项「${matterName}」详情`
                          : undefined
                      }
                      className={`group flex items-center justify-between gap-3 px-3.5 py-3 rounded-[15px] hover:bg-[#FAF6F0] transition-colors ${
                        canOpenDrawer ? "cursor-pointer" : ""
                      }`}
                    >
                      <div className="flex items-center gap-3.5 min-w-0">
                        <input
                          type="checkbox"
                          checked={isDone}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => {
                            if (!isDone) {
                              const rect =
                                e.currentTarget.getBoundingClientRect();
                              burstSparkles(
                                rect.left + rect.width / 2,
                                rect.top + rect.height / 2
                              );
                              scheduleLingerDone(t.id);
                            } else {
                              clearLingerDone(t.id);
                            }
                            onToggleDone(t);
                          }}
                          className="tactile-check"
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            {timeLabel && (
                              <span className="tabular text-[12px] font-semibold px-2.5 py-0.5 rounded-full bg-[#FDF4E6] text-[#E5A24B]">
                                {timeLabel}
                              </span>
                            )}
                            <span
                              className={`text-[14.5px] truncate ${
                                isDone
                                  ? "line-through text-[#9A9084]"
                                  : "font-medium text-[#1F1C18]"
                              }`}
                            >
                              {t.title}
                            </span>
                            {countdown && (
                              <span className="tabular text-[11.5px] text-[#9A9084]">
                                {countdown}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 mt-1 flex-wrap">
                            {matterName && (
                              <span className="text-[11.5px] px-2 py-0.5 rounded-full bg-[#F5F2EC] text-[#635B52]">
                                {matterName}
                              </span>
                            )}
                            {stagnantDays >= 4 && !isDone && (
                              <span className="tabular text-[11.5px] px-2 py-0.5 rounded-full bg-[#FBEFE9] text-[#D46A43] font-medium">
                                滞留 {stagnantDays} 天
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {t.due_time && !isDone && (
                          <a
                            href={`/api/tasks/${t.id}/ics`}
                            download
                            onClick={(e) => e.stopPropagation()}
                            className="px-3 py-1 rounded-full text-[12px] font-medium bg-[#EEF4FA] text-[#5B7FA6] hover:bg-[#E2ECF6] transition-colors"
                          >
                            日历 .ics
                          </a>
                        )}
                        {!t.due_time && !isDone && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleFocus(t);
                            }}
                            className="opacity-0 group-hover:opacity-100 text-[11.5px] text-[#9A9084] hover:text-[#1F1C18] px-2 py-1 transition-opacity cursor-pointer"
                          >
                            取消置顶
                          </button>
                        )}
                      </div>
                    </motion.div>
                  );
                })}
              </AnimatePresence>
            )}

            {collapsedDoneTasks.length > 0 && (
              <div className="pt-2 mt-2 border-t border-[rgba(31,28,24,0.055)]">
                <button
                  type="button"
                  onClick={() => setDoneSectionExpanded((v) => !v)}
                  className="w-full flex items-center justify-between gap-2 px-3 py-1.5 rounded-[11px] text-[12px] text-[#9A9084] hover:text-[#635B52] hover:bg-[#FAF6F0]/80 transition-colors cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1.5 tabular">
                    <ChevronRight
                      size={13}
                      strokeWidth={1.8}
                      className={`transition-transform duration-200 ${
                        doneSectionExpanded ? "rotate-90" : ""
                      }`}
                    />
                    <span>今日已完成 · {collapsedDoneTasks.length} 项</span>
                  </span>
                  <span className="text-[11px] opacity-75">
                    {doneSectionExpanded ? "收起" : "展开查看"}
                  </span>
                </button>

                {doneSectionExpanded && (
                  <div className="mt-1 space-y-1">
                    {collapsedDoneTasks.map((t) => {
                      const matterName = t.matter_id
                        ? matterMap.get(t.matter_id)
                        : null;
                      const canOpenDrawer = Boolean(t.matter_id && matterName);
                      const timeLabel =
                        t.due_time_label ||
                        (t.due_time ? formatTimeHM(t.due_time, timezone) : null);

                      return (
                        <div
                          key={t.id}
                          onClick={() => {
                            if (canOpenDrawer && t.matter_id) {
                              onOpenMatterDrawer(t.matter_id);
                            }
                          }}
                          title={
                            canOpenDrawer
                              ? `查看事项「${matterName}」详情`
                              : undefined
                          }
                          className={`group flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-[13px] hover:bg-[#FAF6F0] transition-colors opacity-60 hover:opacity-85 ${
                            canOpenDrawer ? "cursor-pointer" : ""
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <input
                              type="checkbox"
                              checked
                              onClick={(e) => e.stopPropagation()}
                              onChange={() => {
                                clearLingerDone(t.id);
                                onToggleDone(t);
                              }}
                              className="tactile-check"
                            />
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                {timeLabel && (
                                  <span className="tabular text-[11.5px] font-medium px-2 py-0.5 rounded-full bg-[#FDF4E6] text-[#E5A24B]">
                                    {timeLabel}
                                  </span>
                                )}
                                <span className="text-[13.5px] line-through text-[#9A9084] truncate">
                                  {t.title}
                                </span>
                              </div>
                              {matterName && (
                                <div className="mt-0.5">
                                  <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#F5F2EC] text-[#635B52]">
                                    {matterName}
                                  </span>
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* 右卡：等待与轻催办 */}
        <div
          id="card-waiting-preview"
          className={`lg:col-span-5 pebble-card p-6 sm:p-7 flex flex-col max-h-[380px] ${
            flashingCards.has("card-waiting-preview") ? "flash-warm" : ""
          }`}
        >
          <div className="flex items-center justify-between mb-5 shrink-0">
            <div className="flex items-center gap-2.5">
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0"
                style={{
                  background: "#8B7CF6",
                  boxShadow: "0 0 0 3px rgba(139, 124, 246, 0.20)",
                }}
              />
              <h2 className="font-serif-journal text-[16.5px] font-semibold text-[#1F1C18]">
                等待与轻催办
              </h2>
            </div>
            <button
              type="button"
              onClick={onSwitchToWaiting}
              className="text-[12.5px] text-[#635B52] hover:text-[#1F1C18] cursor-pointer"
            >
              全部 {allWaiting.length} 项 →
            </button>
          </div>

          <div className="space-y-2.5 flex-1 min-h-0 overflow-y-auto pr-1">
            {allWaiting.length === 0 ? (
              <div className="py-10 text-center text-[13px] text-[#9A9084]">
                目前没有挂起等待的事项
              </div>
            ) : (
              allWaiting.map((t) => {
                const person = t.person_id ? personMap.get(t.person_id) : null;
                const personName = person?.name || "相关方";
                const mc = pickMorandi(person?.id || personName);
                const waitingDays = calcDaysSince(
                  t.waiting_since || t.first_seen_date
                );
                const dayColor =
                  waitingDays >= 4
                    ? "#D46A43"
                    : waitingDays >= 2
                    ? "#E5A24B"
                    : "#9A9084";

                return (
                  <div
                    key={t.id}
                    className="p-3.5 rounded-[16px] bg-[#FAF6F0]/80 hover:bg-[#FAF6F0] border border-[rgba(31,28,24,0.03)] transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2.5">
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className="w-9 h-9 rounded-full flex items-center justify-center text-[13px] font-semibold shrink-0"
                          style={{ background: mc.bg, color: mc.color }}
                        >
                          {getInitial(personName)}
                        </div>
                        <div className="min-w-0">
                          <div className="text-[14px] font-medium text-[#1F1C18] truncate">
                            {t.title}
                          </div>
                          <div className="text-[12px] text-[#9A9084] mt-0.5 tabular">
                            {personName} ·{" "}
                            <span
                              className="font-medium"
                              style={{ color: dayColor }}
                            >
                              已等 {waitingDays} 天
                            </span>
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => onOpenPing(t, personName)}
                          className="px-2.5 py-1 rounded-full text-[11.5px] bg-white border border-[rgba(31,28,24,0.08)] text-[#1F1C18] hover:border-[#E5A24B] hover:text-[#E5A24B] transition-colors cursor-pointer"
                        >
                          催办话术
                        </button>
                        <button
                          type="button"
                          onClick={() => onReceiveProgress(t)}
                          className="px-2.5 py-1 rounded-full text-[11.5px] text-[#6B7C6E] bg-[#EEF3EF] hover:opacity-85 transition-opacity cursor-pointer"
                        >
                          收到推进
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </section>
      </div>

      {/* 3. 下方：全局事项画廊 */}
      <section>
          <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
            <div className="flex items-baseline gap-2.5 flex-wrap">
              <h2 className="font-serif-journal text-[17.5px] font-semibold text-[#1F1C18]">
                全局事项画廊
              </h2>
              <span className="tabular text-[13px] text-[#9A9084]">
                {activeMatters.length} 个进行中
              </span>
              {archivedMattersCount > 0 && onOpenArchivedMatters && (
                <button
                  type="button"
                  onClick={onOpenArchivedMatters}
                  className="tabular text-[12.5px] text-[#9A9084] hover:text-[#1F1C18] transition-colors cursor-pointer"
                >
                  · {archivedMattersCount} 个已归档 ↗
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <div className="flex items-center p-0.5 rounded-full bg-white/80 border border-[rgba(31,28,24,0.06)] text-[12px]">
                <button
                  type="button"
                  onClick={() => setMatterFilter("all")}
                  className={`px-3 py-1 rounded-full transition-all cursor-pointer ${
                    matterFilter === "all"
                      ? "bg-[#1F1C18] text-white font-medium"
                      : "text-[#635B52]"
                  }`}
                >
                  全部进行中
                </button>
                <button
                  type="button"
                  onClick={() => setMatterFilter("overdue")}
                  className={`px-3 py-1 rounded-full transition-all cursor-pointer ${
                    matterFilter === "overdue"
                      ? "bg-[#1F1C18] text-white font-medium"
                      : "text-[#635B52]"
                  }`}
                >
                  按滞留优先
                </button>
              </div>
              <button
                type="button"
                onClick={() => setNewMatterOpen((v) => !v)}
                className="px-3 py-1.5 rounded-full text-[12px] font-medium bg-white/85 hover:bg-white border border-[rgba(31,28,24,0.08)] text-[#1F1C18] transition-colors cursor-pointer"
              >
                + 新建事项
              </button>
            </div>
          </div>

          {newMatterOpen && (
            <form
              onSubmit={(e) => void handleCreateMatterSubmit(e)}
              className="pebble-card p-4 mb-5 flex flex-wrap items-center gap-2.5"
            >
              <input
                type="text"
                autoFocus
                value={newMatterTitle}
                onChange={(e) => setNewMatterTitle(e.target.value)}
                placeholder="输入新事项名称（例如：年度总结大会）"
                className="flex-1 min-w-[200px] h-[38px] px-4 rounded-full bg-[#FAF6F0] border border-[rgba(31,28,24,0.08)] text-[13px] text-[#1F1C18] focus:outline-none focus:border-[#1F1C18]"
              />
              {templates.length > 0 && (
                <select
                  value={selectedTemplateId}
                  onChange={(e) => setSelectedTemplateId(e.target.value)}
                  className="h-[38px] px-3.5 rounded-full bg-[#FAF6F0] border border-[rgba(31,28,24,0.08)] text-[12.5px] text-[#4E4A45] focus:outline-none"
                >
                  <option value="">不套用模板</option>
                  {templates.map((tpl) => (
                    <option key={tpl.id} value={tpl.id}>
                      套用 SOP：{tpl.title}（{tpl.template_steps.length} 步）
                    </option>
                  ))}
                </select>
              )}
              <button
                type="submit"
                disabled={creatingMatter || !newMatterTitle.trim()}
                className="h-[38px] px-4 rounded-full bg-[#1F1C18] text-white text-[12.5px] font-medium disabled:opacity-45 cursor-pointer"
              >
                {creatingMatter ? "创建中..." : "确认创建"}
              </button>
              <button
                type="button"
                onClick={() => setNewMatterOpen(false)}
                className="h-[38px] px-3 rounded-full text-[12px] text-[#9A9084] hover:text-[#1F1C18] cursor-pointer"
              >
                取消
              </button>
            </form>
          )}

          {visibleMatters.length === 0 ? (
            <div className="pebble-card p-10 text-center text-[13.5px] text-[#9A9084]">
              {matterFilter === "overdue"
                ? "太棒了，当前没有超过 3 天滞留的事项"
                : "暂无进行中的事项，按 ⌘K 倾倒任务会自动帮你归类建项"}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
              {visibleMatters.map((m, idx) => {
                const dew = getDewdropColor(idx);
                const mTasks = tasks.filter(
                  (t) => t.matter_id === m.id && t.status !== "archived"
                );
                const mDone = mTasks.filter((t) => t.status === "done").length;
                const openTasks = mTasks.filter((t) => t.status !== "done");
                const pct = mTasks.length
                  ? Math.round((mDone / mTasks.length) * 100)
                  : 0;
                const preview = openTasks.slice(0, 2);
                const remain = Math.max(0, openTasks.length - 2);

                return (
                  <div
                    key={m.id}
                    id={`matter-card-${m.id}`}
                    onClick={() => onOpenMatterDrawer(m.id)}
                    className={`pebble-card pebble-card-hover p-6 cursor-pointer flex flex-col justify-between min-h-[212px] ${
                      flashingCards.has(`matter-card-${m.id}`) ? "flash-warm" : ""
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-3.5">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{
                              background: dew.dot,
                              boxShadow: `0 0 0 3px ${dew.halo}`,
                            }}
                          />
                          <h3 className="text-[15.5px] font-semibold text-[#1F1C18] truncate">
                            {m.title}
                          </h3>
                        </div>
                        <span className="tabular text-[12px] text-[#9A9084] shrink-0">
                          {mDone}/{mTasks.length}
                        </span>
                      </div>

                      <div className="w-full h-[4px] rounded-full bg-[#F3EFE8] overflow-hidden mb-5">
                        <div
                          className="h-full rounded-full transition-all duration-500"
                          style={{ width: `${pct}%`, background: dew.dot }}
                        />
                      </div>

                      <ul className="space-y-2.5">
                        {preview.length === 0 ? (
                          <li className="text-[13px] text-[#9A9084]">
                            {mTasks.length > 0 ? "全部步骤已完成" : "暂无子任务"}
                          </li>
                        ) : (
                          preview.map((t) => {
                            const timeHint = formatCompactTaskTime(
                              t.due_time,
                              t.due_time_label,
                              serverDate,
                              timezone
                            );
                            const canPin = t.status === "todo" && !t.is_today_focus;
                            return (
                              <li
                                key={t.id}
                                className="group/item flex items-center justify-between gap-2 text-[13.5px] text-[#4E4A45]"
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <span
                                    className="w-1.5 h-1.5 rounded-full shrink-0"
                                    style={{
                                      background:
                                        t.status === "waiting"
                                          ? "#F5A623"
                                          : dew.sub,
                                    }}
                                  />
                                  <span className="truncate">{t.title}</span>
                                </div>
                                <div className="flex items-center shrink-0">
                                  {timeHint && (
                                    <span
                                      title={t.due_time_label || timeHint}
                                      className={`tabular text-[11.5px] text-[#9A9084] ${
                                        canPin ? "group-hover/item:hidden" : ""
                                      }`}
                                    >
                                      {timeHint}
                                    </span>
                                  )}
                                  {canPin && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        onToggleFocus(t);
                                      }}
                                      className={`${
                                        timeHint ? "hidden group-hover/item:inline-flex" : "opacity-0 group-hover/item:opacity-100"
                                      } shrink-0 text-[11px] px-2 py-0.5 rounded-full bg-[#FAF6F0] border border-[rgba(31,28,24,0.08)] text-[#635B52] hover:text-[#1F1C18] transition-opacity cursor-pointer`}
                                    >
                                      ↑ 置顶今日
                                    </button>
                                  )}
                                </div>
                              </li>
                            );
                          })
                        )}
                      </ul>
                    </div>

                    <div className="pt-4 mt-4 border-t border-[rgba(31,28,24,0.045)] flex items-center justify-between text-[12px]">
                      <span className="text-[#9A9084]">
                        {remain > 0 ? `+ 还有 ${remain} 项` : "展开全部与脉络"}
                      </span>
                      <span className="text-[#635B52]">↗</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
      </section>
    </div>
  );
}
