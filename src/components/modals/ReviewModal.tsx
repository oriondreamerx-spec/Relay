"use client";

import { useState } from "react";
import { Copy, Sparkles, X, Plus } from "lucide-react";
import type { Matter } from "@/types/relay";

interface ReviewModalProps {
  open: boolean;
  templates: Matter[];
  serverDate: string;
  onClose: () => void;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
}

function getWeekRange(baseDateStr: string, offsetWeeks: number) {
  const base = new Date(`${baseDateStr}T12:00:00Z`);
  const day = base.getUTCDay(); // 0=Sun..6=Sat
  const diffToMon = day === 0 ? -6 : 1 - day;
  const mon = new Date(base);
  mon.setUTCDate(base.getUTCDate() + diffToMon + offsetWeeks * 7);
  const sun = new Date(mon);
  sun.setUTCDate(mon.getUTCDate() + 6);
  return {
    start: mon.toISOString().slice(0, 10),
    end: sun.toISOString().slice(0, 10),
  };
}

export function ReviewModal({
  open,
  templates,
  serverDate,
  onClose,
  onRefresh,
  onNotify,
}: ReviewModalProps) {
  const initialRange = getWeekRange(serverDate, 0);
  const [tab, setTab] = useState<"weekly" | "templates">("weekly");
  const [startDate, setStartDate] = useState(initialRange.start);
  const [endDate, setEndDate] = useState(initialRange.end);
  const [markdown, setMarkdown] = useState("");
  const [stats, setStats] = useState<{
    done_count: number;
    logs_count: number;
    waiting_count: number;
  } | null>(null);
  const [generating, setGenerating] = useState(false);
  const [applyingTplId, setApplyingTplId] = useState<string | null>(null);

  if (!open) return null;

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
      if (!res.ok) {
        onNotify(data.error || "周报生成失败");
      } else {
        setMarkdown(data.markdown || "");
        setStats(data.stats || null);
      }
    } catch {
      onNotify("网络异常，周报生成失败");
    } finally {
      setGenerating(false);
    }
  }

  async function handleCopyMarkdown() {
    if (!markdown.trim()) return;
    try {
      await navigator.clipboard.writeText(markdown);
      onNotify("Markdown 周报已复制到剪贴板");
    } catch {
      onNotify("复制失败，请手动复制");
    }
  }

  async function handleUseTemplate(tpl: Matter) {
    const title = window.prompt("请输入基于该 SOP 模板新建的事项名称：", tpl.title.replace(/标准模板|模板/, "").trim() + "（新）");
    if (!title?.trim()) return;
    setApplyingTplId(tpl.id);
    try {
      const res = await fetch("/api/matters", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: title.trim(), template_id: tpl.id }),
      });
      const data = (await res.json()) as { created_tasks_count?: number; error?: string };
      if (!res.ok) {
        onNotify(data.error || "套用模板失败");
      } else {
        await onRefresh();
        onNotify(`已新建「${title.trim()}」并展开 ${data.created_tasks_count || 0} 项子任务`);
        onClose();
      }
    } catch {
      onNotify("网络异常");
    } finally {
      setApplyingTplId(null);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="w-full max-w-2xl max-h-[85vh] rounded-[8px] border flex flex-col overflow-hidden"
        style={{
          backgroundColor: "var(--bg-surface)",
          borderColor: "var(--border-subtle)",
        }}
      >
        {/* Header */}
        <div
          className="h-[44px] px-4 border-b flex items-center justify-between shrink-0"
          style={{ borderColor: "var(--border-subtle)" }}
        >
          <div className="flex items-center gap-4">
            <span className="text-[13px] font-semibold">沉淀与周报</span>
            <div className="flex items-center gap-1">
              {(["weekly", "templates"] as const).map((t) => (
                <button
                  key={t}
                  onClick={() => setTab(t)}
                  className="px-2.5 py-1 rounded-[4px] text-[12px] font-medium cursor-pointer"
                  style={{
                    backgroundColor: tab === t ? "var(--bg-active)" : "transparent",
                    color:
                      tab === t ? "var(--text-primary)" : "var(--text-secondary)",
                  }}
                >
                  {t === "weekly" ? "周报汇总" : `SOP 模板 (${templates.length})`}
                </button>
              ))}
            </div>
          </div>
          <button onClick={onClose} className="btn-ghost p-1 rounded-[4px] cursor-pointer">
            <X size={14} strokeWidth={1.5} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4">
          {tab === "weekly" ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="h-[30px] px-2 rounded-[4px] border mono text-[12px]"
                    style={{
                      backgroundColor: "var(--bg-canvas)",
                      borderColor: "var(--border-subtle)",
                      color: "var(--text-primary)",
                    }}
                  />
                  <span style={{ color: "var(--text-muted)" }}>至</span>
                  <input
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="h-[30px] px-2 rounded-[4px] border mono text-[12px]"
                    style={{
                      backgroundColor: "var(--bg-canvas)",
                      borderColor: "var(--border-subtle)",
                      color: "var(--text-primary)",
                    }}
                  />
                  <button
                    onClick={() => {
                      const r = getWeekRange(serverDate, 0);
                      setStartDate(r.start);
                      setEndDate(r.end);
                    }}
                    className="btn-outline px-2 py-1 rounded-[4px] text-[11.5px] cursor-pointer"
                  >
                    本周
                  </button>
                  <button
                    onClick={() => {
                      const r = getWeekRange(serverDate, -1);
                      setStartDate(r.start);
                      setEndDate(r.end);
                    }}
                    className="btn-outline px-2 py-1 rounded-[4px] text-[11.5px] cursor-pointer"
                  >
                    上周
                  </button>
                </div>

                <button
                  onClick={handleGenerate}
                  disabled={generating}
                  className="px-3 py-1.5 rounded-[4px] text-[12px] font-medium flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  style={{
                    backgroundColor: "var(--accent)",
                    color: "var(--accent-fg)",
                  }}
                >
                  <Sparkles size={12} strokeWidth={1.5} />
                  <span>{generating ? "Neon 生成中..." : "生成周报"}</span>
                </button>
              </div>

              {stats && (
                <div
                  className="mono text-[11.5px] flex items-center gap-4 px-3 py-2 rounded-[5px] border"
                  style={{
                    backgroundColor: "var(--bg-canvas)",
                    borderColor: "var(--border-subtle)",
                    color: "var(--text-secondary)",
                  }}
                >
                  <span>实质已完成：{stats.done_count} 项（已排除取消归档）</span>
                  <span>脉络日志：{stats.logs_count} 条</span>
                  <span>当前等待：{stats.waiting_count} 项</span>
                </div>
              )}

              <textarea
                rows={14}
                value={markdown}
                onChange={(e) => setMarkdown(e.target.value)}
                placeholder="选择日期区间后点击「生成周报」，Gemini 4 Neon 将汇总实质已完成任务、脉络日志和当前阻塞卡点..."
                className="w-full rounded-[6px] border p-3.5 text-[12.5px] leading-relaxed mono focus:outline-none"
                style={{
                  backgroundColor: "var(--bg-canvas)",
                  borderColor: "var(--border-subtle)",
                  color: "var(--text-primary)",
                }}
              />

              <div className="flex justify-end">
                <button
                  onClick={handleCopyMarkdown}
                  disabled={!markdown.trim()}
                  className="btn-outline px-3 py-1.5 rounded-[4px] text-[12px] flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                >
                  <Copy size={12} strokeWidth={1.5} />
                  <span>一键复制 Markdown</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {templates.length === 0 ? (
                <div
                  className="py-10 text-center text-[12.5px]"
                  style={{ color: "var(--text-muted)" }}
                >
                  暂无 SOP 模板。可在「事项脉络」视图点击「存为 SOP 模板」由 Neon 自动抽离。
                </div>
              ) : (
                templates.map((tpl) => (
                  <div
                    key={tpl.id}
                    className="rounded-[6px] border p-3.5 space-y-2.5"
                    style={{
                      backgroundColor: "var(--bg-canvas)",
                      borderColor: "var(--border-subtle)",
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h3 className="text-[13px] font-semibold">{tpl.title}</h3>
                        <span
                          className="mono text-[11px]"
                          style={{ color: "var(--text-muted)" }}
                        >
                          共 {tpl.template_steps?.length || 0} 个标准步骤
                        </span>
                      </div>
                      <button
                        onClick={() => handleUseTemplate(tpl)}
                        disabled={applyingTplId === tpl.id}
                        className="btn-outline px-2.5 py-1 rounded-[4px] text-[11.5px] flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        <Plus size={11} strokeWidth={1.5} />
                        <span>
                          {applyingTplId === tpl.id ? "展开中..." : "套用新建事项"}
                        </span>
                      </button>
                    </div>
                    <ol
                      className="list-decimal list-inside space-y-1 text-[12px]"
                      style={{ color: "var(--text-secondary)" }}
                    >
                      {(tpl.template_steps || []).map((step, i) => (
                        <li key={i}>{step}</li>
                      ))}
                    </ol>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
