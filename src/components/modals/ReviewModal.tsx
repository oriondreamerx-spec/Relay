"use client";

import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import type { Matter } from "@/types/relay";

interface ReviewModalProps {
  open: boolean;
  templates: Matter[];
  serverDate: string;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

function getDateDaysAgo(dateStr: string, daysAgo: number): string {
  const m = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return dateStr;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) - daysAgo));
  return d.toISOString().slice(0, 10);
}

export function ReviewModal({
  open,
  templates,
  serverDate,
  onClose,
  onNotify,
}: ReviewModalProps) {
  const [startDate, setStartDate] = useState(() => getDateDaysAgo(serverDate, 7));
  const [endDate, setEndDate] = useState(serverDate);
  const [markdown, setMarkdown] = useState("");
  const [stats, setStats] = useState<{
    done_count: number;
    logs_count: number;
    waiting_count: number;
  } | null>(null);
  const [generating, setGenerating] = useState(false);

  useEffect(() => {
    setStartDate(getDateDaysAgo(serverDate, 7));
    setEndDate(serverDate);
  }, [serverDate]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  async function handleGenerate() {
    if (generating) return;
    setGenerating(true);
    try {
      const res = await fetch("/api/ai/weekly-review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ start_date: startDate, end_date: endDate }),
      });
      const data = (await res.json()) as {
        markdown?: string;
        stats?: { done_count: number; logs_count: number; waiting_count: number };
        error?: string;
      };
      if (!res.ok || !data.markdown) {
        onNotify(data.error || "生成周报失败");
        return;
      }
      setMarkdown(data.markdown);
      setStats(data.stats ?? null);
    } catch {
      onNotify("网络异常，生成周报失败");
    } finally {
      setGenerating(false);
    }
  }

  async function handleCopy() {
    if (!markdown.trim()) return;
    try {
      await navigator.clipboard.writeText(markdown);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = markdown;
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
    onNotify("周报 Markdown 已复制");
  }

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="weekly-modal-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
          className="fixed inset-0 z-50 bg-[#1F1C18]/20 backdrop-blur-[2px] flex items-center justify-center p-4"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 10 }}
            transition={{ type: "spring", stiffness: 380, damping: 32 }}
            className="w-full max-w-[660px] max-h-[86vh] bg-white rounded-[24px] border border-[rgba(31,28,24,0.07)] shadow-2xl flex flex-col overflow-hidden"
          >
            {/* Header */}
            <div className="px-6 py-4 border-b border-[rgba(31,28,24,0.06)] flex items-center justify-between shrink-0">
              <div>
                <h3 className="font-serif-journal text-[17px] font-semibold text-[#1F1C18]">
                  Dawn 周报沉淀 · Weekly Review
                </h3>
                <p className="text-[12px] text-[#9A9084] mt-0.5 tabular">
                  Gemini Neon · {startDate} 至 {endDate} · 严格剔除已取消项
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="text-[#9A9084] hover:text-[#1F1C18] text-[13px] px-2.5 py-1 rounded-full hover:bg-[#FAF6F0] cursor-pointer"
              >
                关闭
              </button>
            </div>

            {/* Body */}
            <div className="p-6 overflow-y-auto space-y-4">
              {/* Date range controls */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-[12.5px]">
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="h-[36px] px-3 rounded-full bg-[#FAF6F0] border border-[rgba(31,28,24,0.08)] tabular text-[#1F1C18] focus:outline-none"
                  />
                  <span className="text-[#9A9084]">至</span>
                  <input
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="h-[36px] px-3 rounded-full bg-[#FAF6F0] border border-[rgba(31,28,24,0.08)] tabular text-[#1F1C18] focus:outline-none"
                  />
                </div>
                <button
                  type="button"
                  disabled={generating}
                  onClick={() => void handleGenerate()}
                  className="h-[36px] px-4 rounded-full bg-[#1F1C18] hover:bg-[#33302B] text-white text-[12.5px] font-medium disabled:opacity-45 cursor-pointer transition-colors"
                >
                  {generating ? "✦ Neon 汇总中..." : "✦ 生成周报"}
                </button>
              </div>

              {stats && (
                <div className="flex flex-wrap items-center gap-2 text-[12px] tabular">
                  <span className="px-2.5 py-1 rounded-full bg-[#EEF3EF] text-[#6B7C6E] font-medium">
                    实质完成 {stats.done_count} 项
                  </span>
                  <span className="px-2.5 py-1 rounded-full bg-[#EEF4FA] text-[#5B7FA6] font-medium">
                    脉络日志 {stats.logs_count} 条
                  </span>
                  <span className="px-2.5 py-1 rounded-full bg-[#FDF4E6] text-[#E5A24B] font-medium">
                    待推进卡点 {stats.waiting_count} 项
                  </span>
                </div>
              )}

              <textarea
                rows={12}
                value={markdown}
                onChange={(e) => setMarkdown(e.target.value)}
                placeholder="点击右上角「生成周报」，Gemini Neon 将自动拉取该时间区间内实质完成的任务与脉络日志，剔除取消归档项并生成结构化 Markdown 周报。"
                className="w-full rounded-[16px] bg-[#FAF6F0] border border-[rgba(31,28,24,0.07)] p-4 text-[13px] leading-relaxed text-[#1F1C18] placeholder:text-[#9A9084] font-mono focus:outline-none resize-none"
              />

              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[12px] text-[#9A9084]">
                  已自动排除已取消（archived）事项 · 模板库现有 {templates.length} 套 SOP
                </span>
                <button
                  type="button"
                  disabled={!markdown.trim()}
                  onClick={() => void handleCopy()}
                  className="px-4 py-2 rounded-full text-[13px] font-medium bg-[#1F1C18] hover:bg-[#33302B] text-white disabled:opacity-40 cursor-pointer transition-colors"
                >
                  一键复制周报
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
