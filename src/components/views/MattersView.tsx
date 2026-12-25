"use client";

import { useState } from "react";
import { Plus, Layers, Star, Clock } from "lucide-react";
import type { ContextLog, Matter, Person, Task } from "@/types/relay";
import { formatLogTimestamp } from "@/lib/date";

interface MattersViewProps {
  matters: Matter[];
  templates: Matter[];
  tasks: Task[];
  people: Person[];
  contextLogs: ContextLog[];
  timezone: string;
  onToggleDone: (task: Task) => void;
  onToggleFocus: (task: Task) => void;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
}

export function MattersView({
  matters,
  templates,
  tasks,
  people,
  contextLogs,
  timezone,
  onToggleDone,
  onToggleFocus,
  onRefresh,
  onNotify,
}: MattersViewProps) {
  const [selectedId, setSelectedId] = useState<string>(matters[0]?.id || "");
  const [creating, setCreating] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [selectedTemplateId, setSelectedTemplateId] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [extracting, setExtracting] = useState(false);

  const personMap = new Map(people.map((p) => [p.id, p.name]));
  const activeMatter =
    matters.find((m) => m.id === selectedId) || matters[0] || null;

  const matterTasks = activeMatter
    ? tasks.filter((t) => t.matter_id === activeMatter.id)
    : [];
  const activeTasks = matterTasks.filter(
    (t) => t.status === "todo" || t.status === "waiting"
  );
  const completedTasks = matterTasks.filter((t) => t.status === "done");
  const archivedTasks = matterTasks.filter((t) => t.status === "archived");

  const matterLogs = activeMatter
    ? contextLogs.filter((l) => l.matter_id === activeMatter.id)
    : [];

  async function handleCreateMatter() {
    if (!newTitle.trim() || submitting) return;
    setSubmitting(true);
    try {
      const res = await fetch("/api/matters", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: newTitle.trim(),
          template_id: selectedTemplateId || undefined,
        }),
      });
      const data = (await res.json()) as {
        matter?: Matter;
        created_tasks_count?: number;
        error?: string;
      };
      if (!res.ok) {
        onNotify(data.error || "创建事项失败");
      } else {
        setNewTitle("");
        setSelectedTemplateId("");
        setCreating(false);
        await onRefresh();
        if (data.matter) setSelectedId(data.matter.id);
        onNotify(
          data.created_tasks_count
            ? `已创建事项并展开 ${data.created_tasks_count} 项模板任务`
            : "已新建事项"
        );
      }
    } catch {
      onNotify("网络异常，创建失败");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleExtractTemplate() {
    if (!activeMatter || extracting) return;
    setExtracting(true);
    try {
      const res = await fetch("/api/ai/extract-template", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ matter_id: activeMatter.id }),
      });
      const data = (await res.json()) as {
        template?: Matter;
        error?: string;
      };
      if (!res.ok) {
        onNotify(data.error || "抽离模板失败");
      } else {
        await onRefresh();
        onNotify(
          `已存为 SOP 模板「${data.template?.title || "标准清单"}」`
        );
      }
    } catch {
      onNotify("网络异常，抽离模板失败");
    } finally {
      setExtracting(false);
    }
  }

  return (
    <div className="h-full flex min-h-0">
      {/* Left: Matters list */}
      <div
        className="w-[240px] shrink-0 border-r flex flex-col"
        style={{
          borderColor: "var(--border-subtle)",
          backgroundColor: "var(--bg-sidebar)",
        }}
      >
        <div
          className="h-[46px] px-3.5 border-b flex items-center justify-between shrink-0"
          style={{ borderColor: "var(--border-subtle)" }}
        >
          <span className="text-[12.5px] font-semibold">事项脉络</span>
          <button
            onClick={() => setCreating((v) => !v)}
            className="btn-outline px-2 py-0.5 rounded-[4px] text-[11px] flex items-center gap-1 cursor-pointer"
          >
            <Plus size={11} strokeWidth={1.5} />
            <span>新建</span>
          </button>
        </div>

        {creating && (
          <div
            className="p-2.5 border-b space-y-2"
            style={{
              borderColor: "var(--border-subtle)",
              backgroundColor: "var(--bg-surface)",
            }}
          >
            <input
              type="text"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="输入新事项名称..."
              className="w-full h-[30px] px-2 rounded-[4px] border text-[12px] bg-transparent focus:outline-none"
              style={{ borderColor: "var(--border-subtle)" }}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleCreateMatter();
              }}
            />
            {templates.length > 0 && (
              <select
                value={selectedTemplateId}
                onChange={(e) => setSelectedTemplateId(e.target.value)}
                className="w-full h-[28px] px-1.5 rounded-[4px] border text-[11.5px] focus:outline-none"
                style={{
                  backgroundColor: "var(--bg-canvas)",
                  borderColor: "var(--border-subtle)",
                  color: "var(--text-secondary)",
                }}
              >
                <option value="">空白事项（不套用模板）</option>
                {templates.map((tpl) => (
                  <option key={tpl.id} value={tpl.id}>
                    套用 SOP：{tpl.title}（{tpl.template_steps?.length || 0} 步）
                  </option>
                ))}
              </select>
            )}
            <div className="flex justify-end gap-1.5">
              <button
                onClick={() => setCreating(false)}
                className="btn-ghost px-2 py-0.5 rounded-[4px] text-[11px] cursor-pointer"
              >
                取消
              </button>
              <button
                onClick={handleCreateMatter}
                disabled={submitting || !newTitle.trim()}
                className="px-2.5 py-0.5 rounded-[4px] text-[11px] font-medium cursor-pointer disabled:opacity-50"
                style={{
                  backgroundColor: "var(--accent)",
                  color: "var(--accent-fg)",
                }}
              >
                {submitting ? "创建中..." : "确定"}
              </button>
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
          {matters.length === 0 ? (
            <div
              className="p-3 text-[12px]"
              style={{ color: "var(--text-muted)" }}
            >
              暂无事项，可在底部输入框直接倾倒任务自动归类
            </div>
          ) : (
            matters.map((m) => {
              const mTasks = tasks.filter(
                (t) => t.matter_id === m.id && t.status !== "archived"
              );
              const doneCnt = mTasks.filter((t) => t.status === "done").length;
              const isSelected = activeMatter?.id === m.id;
              return (
                <button
                  key={m.id}
                  onClick={() => setSelectedId(m.id)}
                  className="w-full px-2.5 py-2 rounded-[5px] flex items-center justify-between text-left text-[12.5px] transition-colors cursor-pointer"
                  style={{
                    backgroundColor: isSelected
                      ? "var(--bg-active)"
                      : "transparent",
                    color: isSelected
                      ? "var(--text-primary)"
                      : "var(--text-secondary)",
                    fontWeight: isSelected ? 500 : 400,
                  }}
                >
                  <span className="truncate pr-2">{m.title}</span>
                  <span
                    className="mono text-[11px] shrink-0"
                    style={{ color: "var(--text-muted)" }}
                  >
                    {doneCnt}/{mTasks.length}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Right: Matter detail */}
      <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
        {!activeMatter ? (
          <div
            className="flex-1 flex items-center justify-center text-[12.5px]"
            style={{ color: "var(--text-muted)" }}
          >
            请从左侧选择一个事项查看详情与脉络
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
            {/* Matter Header */}
            <div
              className="flex flex-wrap items-center justify-between gap-3 border-b pb-3"
              style={{ borderColor: "var(--border-subtle)" }}
            >
              <div>
                <h1 className="text-[16px] font-semibold">{activeMatter.title}</h1>
                <p
                  className="mono text-[11.5px] mt-0.5"
                  style={{ color: "var(--text-muted)" }}
                >
                  进行中 {activeTasks.length} · 已完成 {completedTasks.length}
                  {archivedTasks.length > 0
                    ? ` · 已取消 ${archivedTasks.length}`
                    : ""}
                </p>
              </div>
              <button
                onClick={handleExtractTemplate}
                disabled={extracting}
                className="btn-outline px-2.5 py-1.5 rounded-[4px] text-[12px] flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Layers size={13} strokeWidth={1.5} />
                <span>{extracting ? "Neon 提炼中..." : "存为 SOP 模板"}</span>
              </button>
            </div>

            {/* Subtasks */}
            <section>
              <h2
                className="text-[11px] font-semibold tracking-[0.06em] uppercase mb-2"
                style={{ color: "var(--text-secondary)" }}
              >
                子任务清单 · Tasks
              </h2>
              <div
                className="border rounded-[6px] divide-y"
                style={{
                  borderColor: "var(--border-subtle)",
                  backgroundColor: "var(--bg-surface)",
                }}
              >
                {matterTasks.length === 0 ? (
                  <div
                    className="px-4 py-3 text-[12px]"
                    style={{ color: "var(--text-muted)" }}
                  >
                    该事项下暂无子任务
                  </div>
                ) : (
                  [...activeTasks, ...completedTasks, ...archivedTasks].map(
                    (t) => {
                      const pName = t.person_id
                        ? personMap.get(t.person_id)
                        : null;
                      const isDone = t.status === "done";
                      const isArchived = t.status === "archived";
                      return (
                        <div
                          key={t.id}
                          className="px-3.5 py-2 flex items-center justify-between gap-3 row-hover group"
                          style={{ borderColor: "var(--border-subtle)" }}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <input
                              type="checkbox"
                              checked={isDone}
                              disabled={isArchived}
                              onChange={() => onToggleDone(t)}
                              className="r-check"
                            />
                            <span
                              className={`text-[13px] truncate ${
                                isDone || isArchived ? "line-through" : ""
                              }`}
                              style={{
                                color:
                                  isDone || isArchived
                                    ? "var(--text-muted)"
                                    : "var(--text-primary)",
                              }}
                            >
                              {t.title}
                            </span>
                            {t.status === "waiting" && (
                              <span
                                className="mono text-[10.5px] px-1.5 py-0.5 rounded-[3px] shrink-0"
                                style={{
                                  color: "var(--status-warn)",
                                  backgroundColor: "var(--status-warn-bg)",
                                }}
                              >
                                等待{pName ? ` · ${pName}` : ""}
                              </span>
                            )}
                            {isArchived && (
                              <span
                                className="text-[11px] px-1.5 py-0.5 rounded-[3px] shrink-0"
                                style={{
                                  color: "var(--text-muted)",
                                  backgroundColor: "var(--bg-active)",
                                }}
                              >
                                已取消{t.cancel_reason ? `：${t.cancel_reason}` : ""}
                              </span>
                            )}
                          </div>
                          {!isDone && !isArchived && (
                            <button
                              onClick={() => onToggleFocus(t)}
                              title={t.is_today_focus ? "移出今日焦点" : "设为今日焦点"}
                              className="p-1 rounded-[4px] transition-opacity cursor-pointer"
                              style={{
                                color: t.is_today_focus
                                  ? "var(--status-focus)"
                                  : "var(--text-muted)",
                                opacity: t.is_today_focus ? 1 : 0.45,
                              }}
                            >
                              <Star
                                size={13}
                                strokeWidth={1.5}
                                fill={t.is_today_focus ? "currentColor" : "none"}
                              />
                            </button>
                          )}
                        </div>
                      );
                    }
                  )
                )}
              </div>
            </section>

            {/* Context Log Timeline */}
            <section>
              <div className="flex items-center justify-between mb-2">
                <h2
                  className="text-[11px] font-semibold tracking-[0.06em] uppercase"
                  style={{ color: "var(--text-secondary)" }}
                >
                  脉络时间线 · Context Log
                </h2>
                <span className="mono text-[11px]" style={{ color: "var(--text-muted)" }}>
                  {matterLogs.length} 条
                </span>
              </div>
              <div
                className="border rounded-[6px] divide-y"
                style={{
                  borderColor: "var(--border-subtle)",
                  backgroundColor: "var(--bg-surface)",
                }}
              >
                {matterLogs.length === 0 ? (
                  <div
                    className="px-4 py-3 text-[12px]"
                    style={{ color: "var(--text-muted)" }}
                  >
                    暂无脉络日志，Omni-Stream 录入进展时会自动沉淀到此
                  </div>
                ) : (
                  matterLogs.map((log) => (
                    <div
                      key={log.id}
                      className="px-3.5 py-2.5 flex items-start gap-3"
                      style={{ borderColor: "var(--border-subtle)" }}
                    >
                      <span
                        className="mono text-[11px] shrink-0 pt-0.5 flex items-center gap-1"
                        style={{ color: "var(--text-muted)" }}
                      >
                        <Clock size={11} strokeWidth={1.5} />
                        {formatLogTimestamp(log.created_at, timezone)}
                      </span>
                      <p className="text-[12.5px] leading-relaxed">{log.content}</p>
                    </div>
                  ))
                )}
              </div>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
