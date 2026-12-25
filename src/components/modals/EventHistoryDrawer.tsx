"use client";

import { useEffect } from "react";
import { AnimatePresence, motion } from "framer-motion";
import type { StreamEvent } from "@/types/relay";
import { formatShortDateTime } from "@/lib/date";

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
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="history-drawer-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
          className="fixed inset-0 z-40 bg-[#1F1D1A]/15"
        >
          <motion.aside
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={{ type: "spring", stiffness: 360, damping: 34 }}
            className="drawer-panel fixed top-0 right-0 h-full w-full max-w-[440px] flex flex-col"
          >
            <div className="px-6 py-5 border-b border-[rgba(31,29,26,0.06)] flex items-center justify-between shrink-0">
              <div>
                <h2 className="font-serif-journal text-[17px] font-semibold text-[#1F1D1A]">
                  调度日志与撤销历史
                </h2>
                <p className="text-[12px] text-[#9E978E] mt-0.5 tabular">
                  最近 {events.length} 次 Omni-Stream 变更，支持随时事务回滚
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="text-[13px] text-[#9E978E] hover:text-[#1F1D1A] px-2 py-1 cursor-pointer"
              >
                关闭
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-3 pb-24">
              {events.length === 0 ? (
                <div className="py-12 text-center text-[13px] text-[#9E978E]">
                  暂无调度历史记录
                </div>
              ) : (
                events.map((ev) => (
                  <div
                    key={ev.id}
                    className={`p-4 rounded-[16px] bg-[#FAF8F4]/85 border border-[rgba(31,29,26,0.05)] space-y-2 ${
                      ev.is_reverted ? "opacity-55" : ""
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="tabular text-[11.5px] text-[#9E978E]">
                        {formatShortDateTime(ev.created_at, timezone)}
                      </span>
                      {ev.is_reverted ? (
                        <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#EFECE5] text-[#68625B]">
                          已撤销
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void onUndoEvent(ev.id)}
                          className="text-[11.5px] px-2.5 py-0.5 rounded-full bg-white border border-[rgba(31,29,26,0.08)] text-[#1F1D1A] hover:border-[#D9824C] hover:text-[#D9824C] transition-colors cursor-pointer"
                        >
                          撤销此次变更
                        </button>
                      )}
                    </div>
                    <div className="text-[13.5px] font-medium text-[#1F1D1A]">
                      {ev.ai_summary || "工作台状态更新"}
                    </div>
                    <div className="text-[12px] text-[#68625B] line-clamp-2">
                      原句：{ev.raw_input}
                    </div>
                  </div>
                ))
              )}
            </div>
          </motion.aside>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
