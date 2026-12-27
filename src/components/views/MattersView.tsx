"use client";

import { useEffect, useRef, useState } from "react";
import { Archive, ArchiveRestore, ChevronDown, ChevronRight } from "lucide-react";
import type { Matter, Task } from "@/types/relay";
import { formatCompactTaskTime, formatShortDateTime } from "@/lib/date";
import { getDewdropColor } from "@/lib/morandi";

interface MattersViewProps {
  matters: Matter[];
  templates: Matter[];
  tasks: Task[];
  serverDate: string;
  timezone: string;
  expandArchivedSignal?: number;
  onOpenMatterDrawer: (matterId: string) => void;
  onToggleFocus: (task: Task) => void;
  onCreateMatter: (title: string, templateId?: string) => Promise<void>;
  onRestoreMatter: (matter: Matter) => Promise<void>;
}

export function MattersView({
  matters,
  templates,
  tasks,
  serverDate,
  timezone,
  expandArchivedSignal = 0,
  onOpenMatterDrawer,
  onToggleFocus,
  onCreateMatter,
  onRestoreMatter,
}: MattersViewProps) {
  const [newTitle, setNewTitle] = useState("");
  const [selectedTemplateId, setSelectedTemplateId] = useState("");
  const [creating, setCreating] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const archivedSectionRef = useRef<HTMLElement>(null);

  const activeMatters = matters.filter((m) => m.status !== "archived");
  const archivedMatters = matters.filter((m) => m.status === "archived");

  useEffect(() => {
    if (expandArchivedSignal > 0) {
      setShowArchived(true);
      requestAnimationFrame(() => {
        archivedSectionRef.current?.scrollIntoView({
          behavior: "smooth",
          block: "start",
        });
      });
    }
  }, [expandArchivedSignal]);

  async function handleRestore(matter: Matter) {
    if (restoringId) return;
    setRestoringId(matter.id);
    try {
      await onRestoreMatter(matter);
    } finally {
      setRestoringId(null);
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    const title = newTitle.trim();
    if (!title || creating) return;
    setCreating(true);
    try {
      await onCreateMatter(title, selectedTemplateId || undefined);
      setNewTitle("");
      setSelectedTemplateId("");
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="space-y-9">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-serif-journal text-[26px] font-semibold text-[#1F1C18]">
            事项脉络
          </h1>
          <p className="text-[14px] text-[#635B52] mt-1">
            点击任意事项卡片，在右侧毛玻璃手账抽屉中管理子任务、脉络时间线与 SOP 模板。
          </p>
        </div>
      </div>

      {/* Create Matter (with optional SOP Template) */}
      <form
        onSubmit={(e) => void handleCreate(e)}
        className="pebble-card p-5 flex flex-wrap items-center gap-3"
      >
        <input
          type="text"
          value={newTitle}
          onChange={(e) => setNewTitle(e.target.value)}
          placeholder="新建一个事项脉络（如：春季公开课筹备）..."
          className="flex-1 min-w-[220px] h-[40px] px-4 rounded-full bg-[#FAF6F0] border border-[rgba(31,28,24,0.08)] text-[13.5px] text-[#1F1C18] placeholder:text-[#9A9084] focus:outline-none focus:border-[#1F1C18]"
        />
        {templates.length > 0 && (
          <select
            value={selectedTemplateId}
            onChange={(e) => setSelectedTemplateId(e.target.value)}
            className="h-[40px] px-4 rounded-full bg-[#FAF6F0] border border-[rgba(31,28,24,0.08)] text-[12.5px] text-[#4E4A45] focus:outline-none"
          >
            <option value="">空白事项</option>
            {templates.map((tpl) => (
              <option key={tpl.id} value={tpl.id}>
                套用 SOP：{tpl.title}（{tpl.template_steps.length} 步）
              </option>
            ))}
          </select>
        )}
        <button
          type="submit"
          disabled={creating || !newTitle.trim()}
          className="h-[40px] px-5 rounded-full bg-[#1F1C18] hover:bg-[#33302B] text-white text-[13px] font-medium disabled:opacity-45 cursor-pointer transition-colors"
        >
          {creating ? "创建中..." : "+ 新建事项"}
        </button>
      </form>

      {/* Active Matters Gallery */}
      <section>
        <div className="flex items-baseline gap-2.5 mb-4">
          <h2 className="font-serif-journal text-[17px] font-semibold text-[#1F1C18]">
            进行中的事项
          </h2>
          <span className="tabular text-[12.5px] text-[#9A9084]">
            {activeMatters.length} 个
          </span>
        </div>

        {activeMatters.length === 0 ? (
          <div className="pebble-card p-10 text-center text-[13.5px] text-[#9A9084]">
            暂无活跃事项
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {activeMatters.map((m, idx) => {
              const dew = getDewdropColor(idx);
              const mTasks = tasks.filter(
                (t) => t.matter_id === m.id && t.status !== "archived"
              );
              const mDone = mTasks.filter((t) => t.status === "done").length;
              const openTasks = mTasks.filter((t) => t.status !== "done");
              const pct = mTasks.length
                ? Math.round((mDone / mTasks.length) * 100)
                : 0;
              const preview = openTasks.slice(0, 3);

              return (
                <div
                  key={m.id}
                  onClick={() => onOpenMatterDrawer(m.id)}
                  className="pebble-card pebble-card-hover p-6 cursor-pointer flex flex-col justify-between min-h-[220px]"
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
                      {openTasks.length > 3
                        ? `+ 还有 ${openTasks.length - 3} 项`
                        : "打开手账抽屉"}
                    </span>
                    <span className="text-[#635B52]">↗</span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* SOP Templates Library */}
      {templates.length > 0 && (
        <section>
          <div className="flex items-baseline gap-2.5 mb-4">
            <h2 className="font-serif-journal text-[17px] font-semibold text-[#1F1C18]">
              可复用 SOP 模板库
            </h2>
            <span className="tabular text-[12.5px] text-[#9A9084]">
              {templates.length} 套模板 · Gemini Neon 抽离
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {templates.map((tpl) => (
              <div
                key={tpl.id}
                className="pebble-card p-5 flex flex-col justify-between gap-4"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <span className="text-[14.5px] font-semibold text-[#1F1C18] truncate">
                      {tpl.title}
                    </span>
                    <span className="tabular text-[11px] px-2 py-0.5 rounded-full bg-[#EEF3EF] text-[#6B7C6E] shrink-0">
                      {tpl.template_steps.length} 步
                    </span>
                  </div>
                  <ol className="space-y-1.5 text-[12.5px] text-[#635B52]">
                    {tpl.template_steps.slice(0, 4).map((step, idx) => (
                      <li key={idx} className="truncate tabular">
                        <span className="text-[#9A9084] mr-1.5">
                          {idx + 1}.
                        </span>
                        {step}
                      </li>
                    ))}
                    {tpl.template_steps.length > 4 && (
                      <li className="text-[11.5px] text-[#9A9084]">
                        … 共 {tpl.template_steps.length} 个标准步骤
                      </li>
                    )}
                  </ol>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedTemplateId(tpl.id);
                    setNewTitle(`${tpl.title}（新）`);
                    window.scrollTo({ top: 0, behavior: "smooth" });
                  }}
                  className="w-full py-2 rounded-full text-[12px] font-medium bg-[#FAF6F0] hover:bg-[#EFECE5] text-[#1F1C18] transition-colors cursor-pointer"
                >
                  套用此模板新建事项
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Archived Matters (Collapsible) */}
      {archivedMatters.length > 0 && (
        <section ref={archivedSectionRef} className="pt-2">
          <button
            type="button"
            onClick={() => setShowArchived((v) => !v)}
            className="flex items-center gap-2 text-left group cursor-pointer mb-4"
          >
            <span className="w-6 h-6 rounded-full bg-[#EFECE5] text-[#635B52] group-hover:text-[#1F1C18] flex items-center justify-center transition-colors">
              {showArchived ? (
                <ChevronDown size={14} strokeWidth={1.8} />
              ) : (
                <ChevronRight size={14} strokeWidth={1.8} />
              )}
            </span>
            <Archive size={15} strokeWidth={1.7} className="text-[#9A9084]" />
            <h2 className="font-serif-journal text-[16px] font-semibold text-[#635B52] group-hover:text-[#1F1C18] transition-colors">
              已归档事项
            </h2>
            <span className="tabular text-[12.5px] text-[#9A9084]">
              {archivedMatters.length} 个
            </span>
            <span className="text-[11.5px] text-[#9A9084] ml-1">
              {showArchived ? "收起" : "点击展开查看或恢复"}
            </span>
          </button>

          {showArchived && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {archivedMatters.map((m) => {
                const mTasks = tasks.filter(
                  (t) => t.matter_id === m.id && t.status !== "archived"
                );
                const mDone = mTasks.filter((t) => t.status === "done").length;

                return (
                  <div
                    key={m.id}
                    onClick={() => onOpenMatterDrawer(m.id)}
                    className="rounded-[22px] bg-[#FAF6F0]/75 hover:bg-white border border-[rgba(31,28,24,0.06)] p-5 cursor-pointer transition-all flex flex-col justify-between gap-4"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="w-2 h-2 rounded-full bg-[#B5ADA3] shrink-0" />
                          <h3 className="text-[14.5px] font-medium text-[#4E4A45] truncate">
                            {m.title}
                          </h3>
                        </div>
                        <span className="tabular text-[11.5px] text-[#9A9084] shrink-0">
                          {mDone}/{mTasks.length}
                        </span>
                      </div>
                      <div className="text-[11.5px] text-[#9A9084] tabular">
                        归档于 {formatShortDateTime(m.updated_at, timezone)}
                      </div>
                    </div>

                    <div className="pt-3 border-t border-[rgba(31,28,24,0.05)] flex items-center justify-between gap-2">
                      <span className="text-[11.5px] text-[#9A9084]">
                        查看详情与脉络
                      </span>
                      <button
                        type="button"
                        disabled={restoringId === m.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleRestore(m);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11.5px] font-medium bg-[#EEF3EF] text-[#6B7C6E] hover:bg-[#E2ECE4] disabled:opacity-45 cursor-pointer transition-colors"
                      >
                        <ArchiveRestore size={12} strokeWidth={1.7} />
                        <span>{restoringId === m.id ? "恢复中..." : "恢复"}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
