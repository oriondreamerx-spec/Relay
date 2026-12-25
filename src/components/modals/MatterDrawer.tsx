"use client";

import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import type { ContextLog, Matter, Person, Task } from "@/types/relay";
import { calcDaysSince, formatShortDateTime } from "@/lib/date";
import { burstSparkles, pickMorandi } from "@/lib/morandi";

interface MatterDrawerProps {
  matter: Matter | null;
  tasks: Task[];
  people: Person[];
  contextLogs: ContextLog[];
  timezone: string;
  onClose: () => void;
  onToggleDone: (task: Task) => void;
  onToggleFocus: (task: Task) => void;
  onAddSubtask: (matterId: string, title: string) => Promise<void>;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
}

export function MatterDrawer({
  matter,
  tasks,
  people,
  contextLogs,
  timezone,
  onClose,
  onToggleDone,
  onToggleFocus,
  onAddSubtask,
  onRefresh,
  onNotify,
}: MatterDrawerProps) {
  const [newTaskTitle, setNewTaskTitle] = useState("");
  const [submitting, setSubmitting] = useState(false);

  // SOP template extraction modal inside drawer
  const [extracting, setExtracting] = useState(false);
  const [extractedTemplate, setExtractedTemplate] = useState<Matter | null>(
    null
  );

  useEffect(() => {
    setExtractedTemplate(null);
    setNewTaskTitle("");
  }, [matter?.id]);

  useEffect(() => {
    if (!matter) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [matter, onClose]);

  const personMap = new Map(people.map((p) => [p.id, p.name]));

  const matterTasks = matter
    ? tasks.filter((t) => t.matter_id === matter.id && t.status !== "archived")
    : [];
  const doneCount = matterTasks.filter((t) => t.status === "done").length;
  const matterLogs = matter
    ? contextLogs.filter((l) => l.matter_id === matter.id)
    : [];
  const mc = matter ? pickMorandi(matter.id) : { color: "#5B7FA6", bg: "#EEF4FA" };

  async function handleAddSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!matter) return;
    const title = newTaskTitle.trim();
    if (!title || submitting) return;
    setSubmitting(true);
    try {
      await onAddSubtask(matter.id, title);
      setNewTaskTitle("");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleExtractSop() {
    if (!matter || extracting) return;
    setExtracting(true);
    try {
      const res = await fetch("/api/ai/extract-template", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ matter_id: matter.id }),
      });
      const data = (await res.json()) as {
        template?: Matter;
        error?: string;
      };
      if (!res.ok || !data.template) {
        onNotify(data.error || "抽离 SOP 模板失败");
        return;
      }
      setExtractedTemplate(data.template);
      await onRefresh();
      onNotify(`已保存标准 SOP 模板「${data.template.title}」`);
    } catch {
      onNotify("网络异常，SOP 模板抽离失败");
    } finally {
      setExtracting(false);
    }
  }

  return (
    <AnimatePresence>
      {matter && (
        <motion.div
          key="matter-drawer-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.22 }}
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
          className="fixed inset-0 z-40 bg-[#1F1D1A]/15"
        >
          <motion.aside
            key={matter.id}
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={{ type: "spring", stiffness: 360, damping: 34, mass: 0.9 }}
            className="drawer-panel fixed top-0 right-0 h-full w-full max-w-[470px] flex flex-col"
          >
            {/* Header */}
            <div className="px-6 py-5 border-b border-[rgba(31,29,26,0.06)] flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  className="w-3 h-3 rounded-full shrink-0"
                  style={{ background: mc.color }}
                />
                <h2 className="font-serif-journal text-[18px] font-semibold text-[#1F1D1A] truncate">
                  {matter.title}
                </h2>
                <span className="tabular text-[12.5px] text-[#9E978E] shrink-0">
                  {doneCount}/{matterTasks.length}
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={extracting || matterTasks.length === 0}
                  onClick={() => void handleExtractSop()}
                  className="px-3 py-1 rounded-full text-[12px] bg-[#FAF8F4] border border-[rgba(31,29,26,0.08)] text-[#4E4A45] hover:text-[#1F1D1A] disabled:opacity-45 cursor-pointer transition-colors"
                >
                  {extracting ? "Neon 抽离中..." : "存为 SOP 模板"}
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="text-[13px] text-[#9E978E] hover:text-[#1F1D1A] px-2 py-1 cursor-pointer"
                >
                  关闭
                </button>
              </div>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto px-6 py-6 space-y-7 pb-24">
              {/* Extracted SOP Preview Banner */}
              {extractedTemplate && (
                <div className="rounded-[18px] bg-[#EEF6F2] border border-[#5A8F7B]/20 p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12.5px] font-semibold text-[#5A8F7B]">
                      ✦ Gemini Neon 已沉淀 SOP 模板：{extractedTemplate.title}
                    </span>
                    <button
                      type="button"
                      onClick={() => setExtractedTemplate(null)}
                      className="text-[11px] text-[#5A8F7B]/75 hover:text-[#5A8F7B] cursor-pointer"
                    >
                      收起
                    </button>
                  </div>
                  <div className="space-y-1 text-[12.5px] text-[#1F1D1A]">
                    {extractedTemplate.template_steps.map((step, i) => (
                      <div key={i} className="tabular">
                        <span className="text-[#5A8F7B] mr-1.5">{i + 1}.</span>
                        {step}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Subtasks */}
              <section>
                <h3 className="text-[12.5px] font-semibold text-[#68625B] mb-3">
                  全部子任务
                </h3>
                <div className="space-y-2 mb-3.5">
                  {matterTasks.length === 0 ? (
                    <div className="py-4 text-[13px] text-[#9E978E]">
                      暂无子任务，在下方输入快速添加
                    </div>
                  ) : (
                    matterTasks.map((t) => {
                      const isDone = t.status === "done";
                      const personName = t.person_id
                        ? personMap.get(t.person_id) || "相关方"
                        : "相关方";
                      const waitingDays = calcDaysSince(
                        t.waiting_since || t.first_seen_date
                      );

                      return (
                        <div
                          key={t.id}
                          className="p-3 rounded-[14px] bg-[#FAF8F4]/75 hover:bg-[#FAF8F4] flex items-center justify-between gap-2 transition-colors"
                        >
                          <div className="flex items-center gap-3 min-w-0">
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
                              }}
                              className="tactile-check"
                            />
                            <div className="min-w-0">
                              <div
                                className={`text-[14px] truncate ${
                                  isDone
                                    ? "line-through text-[#9E978E]"
                                    : "text-[#1F1D1A]"
                                }`}
                              >
                                {t.title}
                              </div>
                              {t.status === "waiting" && (
                                <div className="text-[11.5px] text-[#D9824C] mt-0.5 tabular">
                                  等待 {personName} · 已等 {waitingDays} 天
                                </div>
                              )}
                            </div>
                          </div>

                          {t.status === "todo" && (
                            <button
                              type="button"
                              onClick={() => onToggleFocus(t)}
                              className={`shrink-0 px-2.5 py-1 rounded-full text-[11.5px] cursor-pointer transition-colors ${
                                t.is_today_focus
                                  ? "bg-[#EEF6F2] text-[#5A8F7B] font-medium"
                                  : "bg-white border border-[rgba(31,29,26,0.08)] text-[#68625B] hover:text-[#1F1D1A]"
                              }`}
                            >
                              {t.is_today_focus ? "已在今日" : "↑ 置顶今日"}
                            </button>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>

                {/* Inline Add Subtask */}
                <form
                  onSubmit={(e) => void handleAddSubmit(e)}
                  className="flex items-center gap-2"
                >
                  <input
                    type="text"
                    value={newTaskTitle}
                    onChange={(e) => setNewTaskTitle(e.target.value)}
                    placeholder="添加新子任务..."
                    className="flex-1 h-[38px] px-4 rounded-full bg-[#FAF8F4] border border-[rgba(31,29,26,0.08)] text-[13px] text-[#1F1D1A] placeholder:text-[#9E978E] focus:outline-none focus:border-[#1F1D1A]"
                  />
                  <button
                    type="submit"
                    disabled={submitting || !newTaskTitle.trim()}
                    className="h-[38px] px-4 rounded-full bg-[#1F1D1A] text-white text-[12.5px] font-medium disabled:opacity-45 cursor-pointer"
                  >
                    {submitting ? "..." : "添加"}
                  </button>
                </form>
              </section>

              {/* Context Log Timeline */}
              <section>
                <h3 className="text-[12.5px] font-semibold text-[#68625B] mb-3">
                  脉络时间线 · Context Log
                </h3>
                <div className="space-y-3.5 border-l-2 border-[#EFECE6] pl-4 ml-1.5">
                  {matterLogs.length === 0 ? (
                    <div className="text-[13px] text-[#9E978E]">
                      暂无脉络记录
                    </div>
                  ) : (
                    matterLogs.map((log) => (
                      <div key={log.id} className="relative">
                        <span
                          className="absolute -left-[21px] top-1.5 w-2 h-2 rounded-full"
                          style={{ background: mc.color }}
                        />
                        <div className="tabular text-[11.5px] text-[#9E978E]">
                          {formatShortDateTime(log.created_at, timezone)}
                        </div>
                        <div className="text-[13.5px] text-[#3F3B36] mt-0.5 leading-relaxed">
                          {log.content}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </section>
            </div>
          </motion.aside>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
