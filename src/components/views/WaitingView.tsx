"use client";

import { useState } from "react";
import type { Matter, Person, Task } from "@/types/relay";
import { calcDaysSince } from "@/lib/date";
import { getInitial, pickMorandi } from "@/lib/morandi";

interface WaitingViewProps {
  tasks: Task[];
  matters: Matter[];
  people: Person[];
  onOpenPing: (task: Task, personName: string) => void;
  onReceiveProgress: (task: Task) => void;
}

type WaitingFilter = "all" | "external" | "approval";

export function WaitingView({
  tasks,
  matters,
  people,
  onOpenPing,
  onReceiveProgress,
}: WaitingViewProps) {
  const [filter, setFilter] = useState<WaitingFilter>("all");

  const matterMap = new Map(matters.map((m) => [m.id, m.title]));
  const personMap = new Map(people.map((p) => [p.id, p]));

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
    { id: "all", label: "全部" },
    { id: "external", label: "外部协作" },
    { id: "approval", label: "内部审批" },
  ];

  return (
    <div>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-7">
        <div>
          <h1 className="font-serif-journal text-[26px] font-semibold text-[#1F1D1A]">
            等待雷达
          </h1>
          <p className="text-[14px] text-[#68625B] mt-1">
            所有卡在外部协作或内部审批的事项，按等待时长降序排列。
          </p>
        </div>
        <div className="flex items-center p-1 rounded-full bg-white border border-[rgba(31,29,26,0.06)] text-[12.5px] self-start">
          {tabs.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilter(f.id)}
              className={`px-3.5 py-1 rounded-full transition-all cursor-pointer ${
                filter === f.id
                  ? "bg-[#1F1D1A] text-white font-medium"
                  : "text-[#68625B] hover:text-[#1F1D1A]"
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      <div className="pebble-card p-3 sm:p-4 divide-y divide-[rgba(31,29,26,0.05)]">
        {list.length === 0 ? (
          <div className="py-12 text-center text-[13.5px] text-[#9E978E]">
            当前筛选无等待项
          </div>
        ) : (
          list.map((t) => {
            const person = t.person_id ? personMap.get(t.person_id) : null;
            const personName = person?.name || "相关方";
            const matterName = t.matter_id
              ? matterMap.get(t.matter_id) || "日常事项"
              : "日常事项";
            const mc = pickMorandi(person?.id || personName);
            const waitingDays = calcDaysSince(
              t.waiting_since || t.first_seen_date
            );
            const dayColor =
              waitingDays >= 4
                ? "#C65D4B"
                : waitingDays >= 2
                ? "#D9824C"
                : "#9E978E";

            return (
              <div
                key={t.id}
                className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-[#FAF8F4]/80 rounded-[16px] transition-colors"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <div
                    className="w-10 h-10 rounded-full flex items-center justify-center text-[13.5px] font-semibold shrink-0"
                    style={{ background: mc.bg, color: mc.color }}
                  >
                    {getInitial(personName)}
                  </div>
                  <div className="min-w-0">
                    <div className="text-[15px] font-medium text-[#1F1D1A]">
                      {t.title}
                    </div>
                    <div className="text-[12.5px] text-[#9E978E] mt-0.5 tabular">
                      {personName} · {matterName} ·{" "}
                      <span
                        className="font-semibold"
                        style={{ color: dayColor }}
                      >
                        已等 {waitingDays} 天
                      </span>
                      {t.follow_up_date && ` · 约定 ${t.follow_up_date}`}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onOpenPing(t, personName)}
                    className="px-3.5 py-1.5 rounded-full text-[12.5px] bg-white border border-[rgba(31,29,26,0.09)] text-[#1F1D1A] hover:border-[#D9824C] hover:text-[#D9824C] transition-colors cursor-pointer"
                  >
                    催办话术
                  </button>
                  <button
                    type="button"
                    onClick={() => onReceiveProgress(t)}
                    className="px-3.5 py-1.5 rounded-full text-[12.5px] bg-[#EEF6F2] text-[#5A8F7B] font-medium hover:opacity-85 transition-opacity cursor-pointer"
                  >
                    收到推进
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
