"use client";

import { useState } from "react";
import { Calendar, Sparkles, MessageSquare, CheckCircle2, Loader2 } from "lucide-react";
import type { Matter, Person, Task } from "@/types/relay";
import { calcDaysSince, formatTimeHM, isSameDayInTimezone } from "@/lib/date";

interface TodayViewProps {
  tasks: Task[];
  matters: Matter[];
  people: Person[];
  serverDate: string;
  timezone: string;
  highlightedTaskIds?: Set<string>;
  onToggleDone: (task: Task) => void;
  onToggleFocus: (task: Task) => void;
  onOpenPing: (task: Task) => void;
  onReceiveProgress: (task: Task) => void;
  onFocusSuggested: () => Promise<void>;
  onNotify: (msg: string) => void;
}

export function TodayView({
  tasks,
  matters,
  people,
  serverDate,
  timezone,
  highlightedTaskIds,
  onToggleDone,
  onToggleFocus,
  onOpenPing,
  onReceiveProgress,
  onFocusSuggested,
  onNotify,
}: TodayViewProps) {
  const [suggesting, setSuggesting] = useState(false);

  const matterMap = new Map(matters.map((m) => [m.id, m.title]));
  const personMap = new Map(people.map((p) => [p.id, p.name]));

  // 1. Time anchors: active tasks with due_time falling on today
  const scheduled = tasks
    .filter(
      (t) =>
        t.status !== "done" &&
        t.status !== "archived" &&
        isSameDayInTimezone(t.due_time, serverDate, timezone)
    )
    .sort((a, b) =>
      (a.due_time || "").localeCompare(b.due_time || "")
    );

  const scheduledIds = new Set(scheduled.map((t) => t.id));

  // 2. Today's focus: is_today_focus && active && not already shown in scheduled
  const focusList = tasks.filter(
    (t) =>
      t.is_today_focus &&
      t.status !== "done" &&
      t.status !== "archived" &&
      !scheduledIds.has(t.id)
  );

  // 3. Ping today: waiting tasks >= 2 days OR follow_up_date <= today
  const pingList = tasks
    .filter((t) => {
      if (t.status !== "waiting") return false;
      const days = calcDaysSince(t.waiting_since || t.first_seen_date);
      const isDue = Boolean(t.follow_up_date && t.follow_up_date <= serverDate);
      return days >= 2 || isDue;
    })
    .sort(
      (a, b) =>
        calcDaysSince(b.waiting_since || b.first_seen_date) -
        calcDaysSince(a.waiting_since || a.first_seen_date)
    );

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
        onNotify(data.message || "暂无可推荐的待办任务");
      } else {
        await onFocusSuggested();
        onNotify(`已为你选定 ${data.recommendations.length} 项今日焦点`);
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

  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-4xl mx-auto px-5 sm:px-6 py-5 space-y-6">
        {/* Header */}
        <div
          className="flex items-baseline justify-between border-b pb-3"
          style={{ borderColor: "var(--border-subtle)" }}
        >
          <div className="flex items-baseline gap-2.5">
            <h1 className="text-[16px] font-semibold tracking-tight">
              今日作战台
            </h1>
            <span className="mono text-[12px]" style={{ color: "var(--text-muted)" }}>
              {serverDate}
            </span>
          </div>
          <span className="mono text-[11.5px]" style={{ color: "var(--text-secondary)" }}>
            日程 {scheduled.length} · 焦点 {focusList.length} · 待催 {pingList.length}
          </span>
        </div>

        {/* 1. Time Anchors */}
        <section>
          <div className="flex items-center justify-between mb-2">
            <h2
              className="text-[11px] font-semibold tracking-[0.06em] uppercase"
              style={{ color: "var(--text-secondary)" }}
            >
              时间锚点 · Time Anchors
            </h2>
            <span className="mono text-[11px]" style={{ color: "var(--text-muted)" }}>
              {scheduled.length}
            </span>
          </div>
          <div
            className="border rounded-[6px] divide-y"
            style={{
              borderColor: "var(--border-subtle)",
              backgroundColor: "var(--bg-surface)",
              ["--tw-divide-opacity" as string]: 1,
            }}
          >
            {scheduled.length === 0 ? (
              <div
                className="px-4 py-3 text-[12px]"
                style={{ color: "var(--text-muted)" }}
              >
                今日暂无定死时间的日程
              </div>
            ) : (
              scheduled.map((t) => {
                const timeText =
                  t.due_time_label || formatTimeHM(t.due_time, timezone);
                const matterName = t.matter_id ? matterMap.get(t.matter_id) : null;
                return (
                  <div
                    key={t.id}
                    className={`px-3.5 py-2.5 flex items-center justify-between gap-3 row-hover ${
                      highlightedTaskIds?.has(t.id) ? "relay-task-land" : ""
                    }`}
                    style={{ borderColor: "var(--border-subtle)" }}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <input
                        type="checkbox"
                        checked={t.status === "done"}
                        onChange={() => onToggleDone(t)}
                        className="r-check"
                      />
                      <span
                        className="mono text-[11.5px] px-1.5 py-0.5 rounded-[3px] shrink-0"
                        style={{
                          color: "var(--status-warn)",
                          backgroundColor: "var(--status-warn-bg)",
                        }}
                      >
                        {timeText}
                      </span>
                      <span className="text-[13px] font-medium truncate">
                        {t.title}
                      </span>
                      {matterName && (
                        <span
                          className="text-[11.5px] truncate hidden sm:inline"
                          style={{ color: "var(--text-muted)" }}
                        >
                          {matterName}
                        </span>
                      )}
                    </div>
                    <a
                      href={`/api/tasks/${t.id}/ics`}
                      download
                      className="btn-outline px-2 py-0.5 rounded-[4px] mono text-[11px] shrink-0 flex items-center gap-1"
                    >
                      <Calendar size={11} strokeWidth={1.5} />
                      <span>.ics</span>
                    </a>
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* 2. Today's Focus */}
        <section>
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-2">
              <h2
                className="text-[11px] font-semibold tracking-[0.06em] uppercase"
                style={{ color: "var(--text-secondary)" }}
              >
                今日焦点 · Today&apos;s Focus
              </h2>
              {focusList.length > 5 && (
                <span
                  className="text-[11px] px-1.5 py-0.5 rounded-[3px]"
                  style={{
                    color: "var(--status-warn)",
                    backgroundColor: "var(--status-warn-bg)",
                  }}
                >
                  建议控制在 5 项以内以保持专注
                </span>
              )}
            </div>
            <span className="mono text-[11px]" style={{ color: "var(--text-muted)" }}>
              {focusList.length}/5
            </span>
          </div>
          <div
            className="border rounded-[6px] divide-y"
            style={{
              borderColor: "var(--border-subtle)",
              backgroundColor: "var(--bg-surface)",
            }}
          >
            {focusList.length === 0 ? (
              <div className="px-4 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <span
                  className="text-[12px]"
                  style={{ color: "var(--text-muted)" }}
                >
                  今日焦点为空，可从事项脉络中勾选，或点击右侧为你挑选 3 项高优任务
                </span>
                <button
                  onClick={handleSuggestFocus}
                  disabled={suggesting}
                  title="根据截止时间与等待时长，从全部待办中为你挑选今日最需推进的事项"
                  className="btn-outline px-2.5 py-1.5 rounded-[4px] text-[12px] flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-50"
                >
                  {suggesting ? (
                    <Loader2 size={13} strokeWidth={1.6} className="animate-spin" />
                  ) : (
                    <Sparkles size={13} strokeWidth={1.5} />
                  )}
                  <span>{suggesting ? "正在推荐..." : "✦ 推荐今日焦点"}</span>
                </button>
              </div>
            ) : (
              focusList.map((t) => {
                const matterName = t.matter_id ? matterMap.get(t.matter_id) : null;
                const stagnantDays = calcDaysSince(t.first_seen_date);
                return (
                  <div
                    key={t.id}
                    className={`px-3.5 py-2.5 flex items-center justify-between gap-3 row-hover group ${
                      highlightedTaskIds?.has(t.id) ? "relay-task-land" : ""
                    }`}
                    style={{ borderColor: "var(--border-subtle)" }}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <input
                        type="checkbox"
                        checked={t.status === "done"}
                        onChange={() => onToggleDone(t)}
                        className="r-check"
                      />
                      <span className="text-[13px] truncate">{t.title}</span>
                      {matterName && (
                        <span
                          className="text-[11.5px] truncate hidden sm:inline"
                          style={{ color: "var(--text-muted)" }}
                        >
                          {matterName}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {stagnantDays >= 4 && (
                        <span
                          className="mono text-[11px] px-1.5 py-0.5 rounded-[3px]"
                          style={{
                            color: "var(--status-danger)",
                            backgroundColor: "var(--status-danger-bg)",
                          }}
                        >
                          滞留 {stagnantDays}d
                        </span>
                      )}
                      <button
                        onClick={() => onToggleFocus(t)}
                        className="opacity-0 group-hover:opacity-100 text-[11.5px] transition-opacity cursor-pointer"
                        style={{ color: "var(--text-muted)" }}
                      >
                        移出焦点
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* 3. Ping Today */}
        <section>
          <div className="flex items-center justify-between mb-2">
            <h2
              className="text-[11px] font-semibold tracking-[0.06em] uppercase"
              style={{ color: "var(--status-warn)" }}
            >
              今日该催 · Ping Today
            </h2>
            <span className="mono text-[11px]" style={{ color: "var(--text-muted)" }}>
              {pingList.length}
            </span>
          </div>
          <div
            className="border rounded-[6px] divide-y"
            style={{
              borderColor: "var(--border-subtle)",
              backgroundColor: "var(--bg-surface)",
            }}
          >
            {pingList.length === 0 ? (
              <div
                className="px-4 py-3 text-[12px]"
                style={{ color: "var(--text-muted)" }}
              >
                暂无超期或到期的等待项，外部协作与审批均正常流转中
              </div>
            ) : (
              pingList.map((t) => {
                const days = calcDaysSince(t.waiting_since || t.first_seen_date);
                const isCrit = days >= 4;
                const personName = t.person_id ? personMap.get(t.person_id) : null;
                return (
                  <div
                    key={t.id}
                    className={`px-3.5 py-2.5 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5 row-hover ${
                      highlightedTaskIds?.has(t.id) ? "relay-task-land" : ""
                    }`}
                    style={{ borderColor: "var(--border-subtle)" }}
                  >
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      <span
                        className="mono text-[11px] px-1.5 py-0.5 rounded-[3px] shrink-0"
                        style={{
                          color: isCrit
                            ? "var(--status-danger)"
                            : "var(--status-warn)",
                          backgroundColor: isCrit
                            ? "var(--status-danger-bg)"
                            : "var(--status-warn-bg)",
                        }}
                      >
                        已等 {days} 天
                      </span>
                      <span className="text-[13px] truncate">{t.title}</span>
                      {personName && (
                        <span
                          className="text-[11.5px] shrink-0"
                          style={{ color: "var(--text-secondary)" }}
                        >
                          @{personName}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        onClick={() => onOpenPing(t)}
                        className="btn-outline px-2 py-1 rounded-[4px] text-[11.5px] flex items-center gap-1 cursor-pointer"
                      >
                        <MessageSquare size={11} strokeWidth={1.5} />
                        <span>催办话术</span>
                      </button>
                      <button
                        onClick={() => onReceiveProgress(t)}
                        className="btn-outline px-2 py-1 rounded-[4px] text-[11.5px] flex items-center gap-1 cursor-pointer"
                      >
                        <CheckCircle2 size={11} strokeWidth={1.5} />
                        <span>收到推进</span>
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
