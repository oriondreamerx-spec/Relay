"use client";

import { useState } from "react";
import {
  MessageSquare,
  Clock,
  Send,
  RotateCcw,
  Calendar,
  CheckCircle2,
} from "lucide-react";
import type {
  ClarificationOption,
  Matter,
  Person,
  StreamApiResponse,
  StreamEvent,
  Task,
} from "@/types/relay";
import {
  calcDaysSince,
  formatLogTimestamp,
  formatTimeHM,
  isSameDayInTimezone,
} from "@/lib/date";

interface MobileCopilotProps {
  tasks: Task[];
  matters: Matter[];
  people: Person[];
  streamEvents: StreamEvent[];
  serverDate: string;
  timezone: string;
  onToggleDone: (task: Task) => void;
  onOpenPing: (task: Task) => void;
  onReceiveProgress: (task: Task) => void;
  onStreamSuccess: (res: StreamApiResponse) => Promise<void>;
  onUndoEvent: (eventId: string) => Promise<void>;
  onNotify: (msg: string) => void;
}

export function MobileCopilot({
  tasks,
  matters,
  people,
  streamEvents,
  serverDate,
  timezone,
  onToggleDone,
  onOpenPing,
  onReceiveProgress,
  onStreamSuccess,
  onUndoEvent,
  onNotify,
}: MobileCopilotProps) {
  const [tab, setTab] = useState<"stream" | "today">("stream");
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [clarification, setClarification] = useState<{
    rawInput: string;
    question: string;
    options: ClarificationOption[];
  } | null>(null);

  const matterMap = new Map(matters.map((m) => [m.id, m.title]));
  const personMap = new Map(people.map((p) => [p.id, p.name]));

  const scheduled = tasks
    .filter(
      (t) =>
        t.status !== "done" &&
        t.status !== "archived" &&
        isSameDayInTimezone(t.due_time, serverDate, timezone)
    )
    .sort((a, b) => (a.due_time || "").localeCompare(b.due_time || ""));
  const scheduledIds = new Set(scheduled.map((t) => t.id));

  const focusList = tasks.filter(
    (t) =>
      t.is_today_focus &&
      t.status !== "done" &&
      t.status !== "archived" &&
      !scheduledIds.has(t.id)
  );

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

  async function handleSend(rawText: string, selectedTaskId?: string) {
    const text = rawText.trim();
    if (!text || sending) return;
    setSending(true);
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
        onNotify(data.error || "发送失败");
        return;
      }
      if (data.needs_clarification && data.clarification_options?.length) {
        setClarification({
          rawInput: text,
          question: data.clarification_question || "请确认具体任务：",
          options: data.clarification_options,
        });
        return;
      }
      setClarification(null);
      setInput("");
      await onStreamSuccess(data);
    } catch {
      onNotify("网络异常，请重试");
    } finally {
      setSending(false);
    }
  }

  const chronologicalEvents = [...streamEvents].slice(0, 20).reverse();

  return (
    <div
      className="h-dvh flex flex-col"
      style={{ backgroundColor: "var(--bg-canvas)" }}
    >
      {/* Mobile Header */}
      <header
        className="h-[46px] px-4 border-b flex items-center justify-between shrink-0"
        style={{
          backgroundColor: "var(--bg-sidebar)",
          borderColor: "var(--border-subtle)",
        }}
      >
        <div className="flex items-center gap-2">
          <span className="font-semibold text-[13.5px]">Relay 副驾</span>
          <span className="mono text-[11px]" style={{ color: "var(--text-muted)" }}>
            {serverDate.slice(5)}
          </span>
        </div>
        <span className="mono text-[11px]" style={{ color: "var(--text-secondary)" }}>
          焦点 {focusList.length} · 待催 {pingList.length}
        </span>
      </header>

      {/* Main Content */}
      {tab === "stream" ? (
        <div className="flex-1 min-h-0 flex flex-col">
          <div className="flex-1 overflow-y-auto px-3.5 py-3 space-y-3">
            {chronologicalEvents.length === 0 ? (
              <div
                className="py-12 text-center text-[12.5px]"
                style={{ color: "var(--text-muted)" }}
              >
                像给自己发微信一样语音或打字录入，桌面端会秒级同步更新
              </div>
            ) : (
              chronologicalEvents.map((ev) => (
                <div key={ev.id} className="space-y-1.5">
                  <div className="flex justify-end">
                    <div
                      className="max-w-[85%] rounded-[8px] px-3 py-2 text-[13px] border"
                      style={{
                        backgroundColor: "var(--bg-active)",
                        borderColor: "var(--border-subtle)",
                      }}
                    >
                      <p className="whitespace-pre-wrap">{ev.raw_input}</p>
                      <div
                        className="mono text-[10px] mt-1 text-right"
                        style={{ color: "var(--text-muted)" }}
                      >
                        {formatLogTimestamp(ev.created_at, timezone)}
                      </div>
                    </div>
                  </div>
                  <div className="flex justify-start">
                    <div
                      className="max-w-[88%] rounded-[8px] px-3 py-2 text-[12.5px] border space-y-1.5"
                      style={{
                        backgroundColor: "var(--bg-surface)",
                        borderColor: "var(--border-subtle)",
                      }}
                    >
                      <p>{ev.ai_summary || "已同步更新"}</p>
                      {!ev.is_reverted ? (
                        <button
                          onClick={() => onUndoEvent(ev.id)}
                          className="text-[11px] flex items-center gap-1 cursor-pointer"
                          style={{ color: "var(--text-muted)" }}
                        >
                          <RotateCcw size={10} strokeWidth={1.5} />
                          <span>撤销</span>
                        </button>
                      ) : (
                        <span
                          className="text-[11px]"
                          style={{ color: "var(--text-muted)" }}
                        >
                          已撤销
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>

          {clarification && (
            <div
              className="mx-3 mb-2 p-2.5 rounded-[6px] border space-y-2"
              style={{
                backgroundColor: "var(--bg-elevated)",
                borderColor: "var(--border-strong)",
              }}
            >
              <div className="text-[12px] font-medium">{clarification.question}</div>
              <div className="flex flex-wrap gap-1.5">
                {clarification.options.map((opt) => (
                  <button
                    key={opt.task_id}
                    onClick={() => handleSend(clarification.rawInput, opt.task_id)}
                    className="btn-outline px-2 py-1 rounded-[4px] text-[12px]"
                  >
                    {opt.title}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Chat Input */}
          <div
            className="p-2.5 border-t flex items-end gap-2 shrink-0"
            style={{
              backgroundColor: "var(--bg-sidebar)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <textarea
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="语音转文字或输入事实变更..."
              className="flex-1 rounded-[6px] border px-3 py-2 text-[13px] max-h-[96px] resize-none focus:outline-none"
              style={{
                backgroundColor: "var(--bg-canvas)",
                borderColor: "var(--border-subtle)",
                color: "var(--text-primary)",
              }}
            />
            <button
              disabled={sending || !input.trim()}
              onClick={() => handleSend(input)}
              className="h-[36px] px-3 rounded-[6px] flex items-center justify-center shrink-0 disabled:opacity-45"
              style={{
                backgroundColor: "var(--accent)",
                color: "var(--accent-fg)",
              }}
            >
              <Send size={14} strokeWidth={1.5} />
            </button>
          </div>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto px-3.5 py-4 space-y-5">
          {/* Scheduled */}
          <section>
            <h2
              className="text-[11px] font-semibold uppercase tracking-wider mb-2"
              style={{ color: "var(--text-secondary)" }}
            >
              今日时间锚点 ({scheduled.length})
            </h2>
            <div
              className="border rounded-[6px] divide-y"
              style={{
                backgroundColor: "var(--bg-surface)",
                borderColor: "var(--border-subtle)",
              }}
            >
              {scheduled.length === 0 ? (
                <div className="p-3 text-[12px]" style={{ color: "var(--text-muted)" }}>
                  今日暂无定时日程
                </div>
              ) : (
                scheduled.map((t) => (
                  <div
                    key={t.id}
                    className="p-3 flex items-center justify-between gap-2"
                    style={{ borderColor: "var(--border-subtle)" }}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <input
                        type="checkbox"
                        checked={t.status === "done"}
                        onChange={() => onToggleDone(t)}
                        className="r-check"
                      />
                      <span
                        className="mono text-[11px] px-1.5 py-0.5 rounded-[3px] shrink-0"
                        style={{
                          color: "var(--status-warn)",
                          backgroundColor: "var(--status-warn-bg)",
                        }}
                      >
                        {t.due_time_label || formatTimeHM(t.due_time, timezone)}
                      </span>
                      <span className="text-[13px] truncate">{t.title}</span>
                    </div>
                    <a
                      href={`/api/tasks/${t.id}/ics`}
                      download
                      className="btn-outline p-1.5 rounded-[4px] shrink-0"
                    >
                      <Calendar size={12} strokeWidth={1.5} />
                    </a>
                  </div>
                ))
              )}
            </div>
          </section>

          {/* Focus */}
          <section>
            <h2
              className="text-[11px] font-semibold uppercase tracking-wider mb-2"
              style={{ color: "var(--text-secondary)" }}
            >
              今日焦点 ({focusList.length})
            </h2>
            <div
              className="border rounded-[6px] divide-y"
              style={{
                backgroundColor: "var(--bg-surface)",
                borderColor: "var(--border-subtle)",
              }}
            >
              {focusList.length === 0 ? (
                <div className="p-3 text-[12px]" style={{ color: "var(--text-muted)" }}>
                  暂无今日焦点
                </div>
              ) : (
                focusList.map((t) => (
                  <div
                    key={t.id}
                    className="p-3 flex items-center gap-2.5"
                    style={{ borderColor: "var(--border-subtle)" }}
                  >
                    <input
                      type="checkbox"
                      checked={t.status === "done"}
                      onChange={() => onToggleDone(t)}
                      className="r-check"
                    />
                    <div className="min-w-0">
                      <div className="text-[13px] truncate">{t.title}</div>
                      {t.matter_id && matterMap.get(t.matter_id) && (
                        <div
                          className="text-[11px]"
                          style={{ color: "var(--text-muted)" }}
                        >
                          {matterMap.get(t.matter_id)}
                        </div>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>

          {/* Ping */}
          <section>
            <h2
              className="text-[11px] font-semibold uppercase tracking-wider mb-2"
              style={{ color: "var(--status-warn)" }}
            >
              今日该催 ({pingList.length})
            </h2>
            <div
              className="border rounded-[6px] divide-y"
              style={{
                backgroundColor: "var(--bg-surface)",
                borderColor: "var(--border-subtle)",
              }}
            >
              {pingList.length === 0 ? (
                <div className="p-3 text-[12px]" style={{ color: "var(--text-muted)" }}>
                  暂无超期等待项
                </div>
              ) : (
                pingList.map((t) => {
                  const days = calcDaysSince(t.waiting_since || t.first_seen_date);
                  const personName = t.person_id ? personMap.get(t.person_id) : null;
                  return (
                    <div
                      key={t.id}
                      className="p-3 space-y-2"
                      style={{ borderColor: "var(--border-subtle)" }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[13px] font-medium truncate">
                          {t.title}
                        </span>
                        <span
                          className="mono text-[11px] px-1.5 py-0.5 rounded-[3px] shrink-0"
                          style={{
                            color:
                              days >= 4
                                ? "var(--status-danger)"
                                : "var(--status-warn)",
                            backgroundColor:
                              days >= 4
                                ? "var(--status-danger-bg)"
                                : "var(--status-warn-bg)",
                          }}
                        >
                          {days}天
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className="text-[11.5px]"
                          style={{ color: "var(--text-secondary)" }}
                        >
                          {personName ? `@${personName}` : "外部协作"}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            onClick={() => onOpenPing(t)}
                            className="btn-outline px-2 py-1 rounded-[4px] text-[11.5px]"
                          >
                            催办话术
                          </button>
                          <button
                            onClick={() => onReceiveProgress(t)}
                            className="btn-outline px-2 py-1 rounded-[4px] text-[11.5px] inline-flex items-center gap-1"
                          >
                            <CheckCircle2 size={11} strokeWidth={1.5} />
                            <span>收到推进</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </section>
        </div>
      )}

      {/* Mobile Bottom 2-Tab Navigation */}
      <nav
        className="h-[50px] shrink-0 border-t grid grid-cols-2"
        style={{
          backgroundColor: "var(--bg-sidebar)",
          borderColor: "var(--border-subtle)",
        }}
      >
        <button
          onClick={() => setTab("stream")}
          className="flex items-center justify-center gap-1.5 text-[12.5px] font-medium border-r"
          style={{
            borderColor: "var(--border-subtle)",
            color:
              tab === "stream" ? "var(--text-primary)" : "var(--text-secondary)",
            backgroundColor: tab === "stream" ? "var(--bg-active)" : "transparent",
          }}
        >
          <MessageSquare size={14} strokeWidth={1.5} />
          <span>速记流</span>
        </button>
        <button
          onClick={() => setTab("today")}
          className="flex items-center justify-center gap-1.5 text-[12.5px] font-medium"
          style={{
            color:
              tab === "today" ? "var(--text-primary)" : "var(--text-secondary)",
            backgroundColor: tab === "today" ? "var(--bg-active)" : "transparent",
          }}
        >
          <Clock size={14} strokeWidth={1.5} />
          <span>今日与催办</span>
        </button>
      </nav>
    </div>
  );
}
