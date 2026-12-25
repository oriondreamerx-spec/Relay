"use client";

import { RotateCcw, X } from "lucide-react";
import type { StreamEvent } from "@/types/relay";
import { formatLogTimestamp } from "@/lib/date";

interface EventHistoryDrawerProps {
  open: boolean;
  events: StreamEvent[];
  timezone: string;
  onClose: () => void;
  onUndoEvent: (eventId: string) => Promise<void>;
}

export function EventHistoryDrawer({
  open,
  events,
  timezone,
  onClose,
  onUndoEvent,
}: EventHistoryDrawerProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 flex justify-end"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="w-full max-w-md h-full border-l flex flex-col"
        style={{
          backgroundColor: "var(--bg-surface)",
          borderColor: "var(--border-subtle)",
        }}
      >
        <div
          className="h-[46px] px-4 border-b flex items-center justify-between shrink-0"
          style={{ borderColor: "var(--border-subtle)" }}
        >
          <span className="text-[13px] font-semibold">操作日志与撤销历史</span>
          <button onClick={onClose} className="btn-ghost p-1 rounded-[4px] cursor-pointer">
            <X size={14} strokeWidth={1.5} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto divide-y" style={{ borderColor: "var(--border-subtle)" }}>
          {events.length === 0 ? (
            <div
              className="p-6 text-center text-[12px]"
              style={{ color: "var(--text-muted)" }}
            >
              暂无 Omni-Stream 操作记录
            </div>
          ) : (
            events.map((ev) => (
              <div
                key={ev.id}
                className="p-3.5 space-y-1.5"
                style={{ borderColor: "var(--border-subtle)" }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="mono text-[11px]"
                    style={{ color: "var(--text-muted)" }}
                  >
                    {formatLogTimestamp(ev.created_at, timezone)}
                  </span>
                  {ev.is_reverted ? (
                    <span
                      className="text-[11px] px-1.5 py-0.5 rounded-[3px]"
                      style={{
                        color: "var(--text-muted)",
                        backgroundColor: "var(--bg-active)",
                      }}
                    >
                      已撤销
                    </span>
                  ) : (
                    <button
                      onClick={() => onUndoEvent(ev.id)}
                      className="btn-outline px-2 py-0.5 rounded-[3px] text-[11px] flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw size={10} strokeWidth={1.5} />
                      <span>撤销此条</span>
                    </button>
                  )}
                </div>
                <p className="text-[12.5px] font-medium">
                  {ev.ai_summary || "已执行变更"}
                </p>
                <p
                  className="text-[11.5px] line-clamp-2"
                  style={{ color: "var(--text-secondary)" }}
                >
                  原文：{ev.raw_input}
                </p>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
