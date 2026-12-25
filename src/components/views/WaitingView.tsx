"use client";

import { useState } from "react";
import { MessageSquare, CheckCircle2 } from "lucide-react";
import type { Matter, Person, Task } from "@/types/relay";
import { calcDaysSince } from "@/lib/date";

interface WaitingViewProps {
  tasks: Task[];
  matters: Matter[];
  people: Person[];
  highlightedTaskIds?: Set<string>;
  onOpenPing: (task: Task) => void;
  onReceiveProgress: (task: Task) => void;
}

type WaitingFilter = "all" | "external" | "approval";

export function WaitingView({
  tasks,
  matters,
  people,
  highlightedTaskIds,
  onOpenPing,
  onReceiveProgress,
}: WaitingViewProps) {
  const [filter, setFilter] = useState<WaitingFilter>("all");

  const matterMap = new Map(matters.map((m) => [m.id, m.title]));
  const personMap = new Map(people.map((p) => [p.id, p.name]));

  const list = tasks
    .filter((t) => {
      if (t.status !== "waiting") return false;
      if (filter === "external") return t.waiting_type !== "approval";
      if (filter === "approval") return t.waiting_type === "approval";
      return true;
    })
    .sort(
      (a, b) =>
        calcDaysSince(b.waiting_since || b.first_seen_date) -
        calcDaysSince(a.waiting_since || a.first_seen_date)
    );

  const tabs: Array<{ id: WaitingFilter; label: string }> = [
    { id: "all", label: "全部等待" },
    { id: "external", label: "外部协作" },
    { id: "approval", label: "内部审批" },
  ];

  return (
    <div className="h-full flex flex-col">
      <div
        className="px-6 py-4 border-b flex flex-wrap items-center justify-between gap-3 shrink-0"
        style={{ borderColor: "var(--border-subtle)" }}
      >
        <div className="flex items-center gap-3">
          <h1 className="text-[15px] font-semibold">等待与审批雷达</h1>
          <span className="mono text-[11.5px]" style={{ color: "var(--text-muted)" }}>
            {list.length} 项挂起中
          </span>
        </div>
        <div
          className="flex items-center gap-1 p-0.5 rounded-[5px] border"
          style={{
            backgroundColor: "var(--bg-sidebar)",
            borderColor: "var(--border-subtle)",
          }}
        >
          {tabs.map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setFilter(tab.id)}
                className="px-2.5 py-1 rounded-[4px] text-[12px] transition-colors cursor-pointer"
                style={{
                  backgroundColor: active ? "var(--bg-active)" : "transparent",
                  color: active ? "var(--text-primary)" : "var(--text-secondary)",
                  fontWeight: active ? 500 : 400,
                }}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-6 py-4">
        <div
          className="border rounded-[6px] overflow-x-auto"
          style={{
            borderColor: "var(--border-subtle)",
            backgroundColor: "var(--bg-surface)",
          }}
        >
          <table className="w-full text-left border-collapse">
            <thead>
              <tr
                className="border-b text-[11px] uppercase tracking-wider"
                style={{
                  borderColor: "var(--border-subtle)",
                  color: "var(--text-muted)",
                }}
              >
                <th className="py-2.5 px-3.5 font-medium">事项名称</th>
                <th className="py-2.5 px-3 font-medium">归属脉络</th>
                <th className="py-2.5 px-3 font-medium">类型 / 卡在谁</th>
                <th className="py-2.5 px-3 font-medium">已等待</th>
                <th className="py-2.5 px-3.5 font-medium text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y" style={{ borderColor: "var(--border-subtle)" }}>
              {list.length === 0 ? (
                <tr>
                  <td
                    colSpan={5}
                    className="py-10 text-center text-[12px]"
                    style={{ color: "var(--text-muted)" }}
                  >
                    当前筛选下无等待事项
                  </td>
                </tr>
              ) : (
                list.map((t) => {
                  const days = calcDaysSince(t.waiting_since || t.first_seen_date);
                  const isCrit = days >= 4;
                  const isWarn = days >= 2 && days < 4;
                  const badgeColor = isCrit
                    ? "var(--status-danger)"
                    : isWarn
                    ? "var(--status-warn)"
                    : "var(--text-secondary)";
                  const badgeBg = isCrit
                    ? "var(--status-danger-bg)"
                    : isWarn
                    ? "var(--status-warn-bg)"
                    : "var(--bg-active)";
                  const matterName = t.matter_id
                    ? matterMap.get(t.matter_id) || "未归类"
                    : "未归类";
                  const personName = t.person_id
                    ? personMap.get(t.person_id) || "相关方"
                    : "相关方";

                  return (
                    <tr
                      key={t.id}
                      className={`row-hover ${
                        highlightedTaskIds?.has(t.id) ? "relay-task-land" : ""
                      }`}
                      style={{ borderColor: "var(--border-subtle)" }}
                    >
                      <td className="py-2.5 px-3.5">
                        <div className="text-[13px] font-medium">{t.title}</div>
                        {t.follow_up_date && (
                          <div
                            className="mono text-[11px] mt-0.5"
                            style={{ color: "var(--text-muted)" }}
                          >
                            约定跟进：{t.follow_up_date}
                          </div>
                        )}
                      </td>
                      <td
                        className="py-2.5 px-3 text-[12px]"
                        style={{ color: "var(--text-secondary)" }}
                      >
                        {matterName}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex items-center gap-1.5">
                          <span
                            className="text-[11px] px-1.5 py-0.5 rounded-[3px] border"
                            style={{
                              borderColor: "var(--border-subtle)",
                              color: "var(--text-secondary)",
                            }}
                          >
                            {t.waiting_type === "approval" ? "审批" : "外部"}
                          </span>
                          <span className="text-[12.5px]">{personName}</span>
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <span
                          className="mono text-[11.5px] px-1.5 py-0.5 rounded-[3px]"
                          style={{ color: badgeColor, backgroundColor: badgeBg }}
                        >
                          {days} 天
                        </span>
                      </td>
                      <td className="py-2.5 px-3.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            onClick={() => onOpenPing(t)}
                            className="btn-outline px-2 py-1 rounded-[4px] text-[11.5px] inline-flex items-center gap-1 cursor-pointer"
                          >
                            <MessageSquare size={11} strokeWidth={1.5} />
                            <span>催办话术</span>
                          </button>
                          <button
                            onClick={() => onReceiveProgress(t)}
                            className="btn-outline px-2 py-1 rounded-[4px] text-[11.5px] inline-flex items-center gap-1 cursor-pointer"
                          >
                            <CheckCircle2 size={11} strokeWidth={1.5} />
                            <span>收到推进</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
