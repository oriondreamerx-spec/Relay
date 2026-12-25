"use client";

import { useState } from "react";
import { Plus, X, MessageSquare, CheckCircle2, Clock } from "lucide-react";
import type { ContextLog, Matter, Person, Task } from "@/types/relay";
import { calcDaysSince, formatLogTimestamp } from "@/lib/date";

interface PeopleViewProps {
  people: Person[];
  tasks: Task[];
  matters: Matter[];
  contextLogs: ContextLog[];
  timezone: string;
  onToggleDone: (task: Task) => void;
  onOpenPing: (task: Task) => void;
  onReceiveProgress: (task: Task) => void;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
}

export function PeopleView({
  people,
  tasks,
  matters,
  contextLogs,
  timezone,
  onToggleDone,
  onOpenPing,
  onReceiveProgress,
  onRefresh,
  onNotify,
}: PeopleViewProps) {
  const [selectedId, setSelectedId] = useState<string>(people[0]?.id || "");
  const [newAlias, setNewAlias] = useState("");
  const [creatingPerson, setCreatingPerson] = useState(false);
  const [newPersonName, setNewPersonName] = useState("");
  const [saving, setSaving] = useState(false);

  const matterMap = new Map(matters.map((m) => [m.id, m.title]));
  const activePerson =
    people.find((p) => p.id === selectedId) || people[0] || null;

  const personTasks = activePerson
    ? tasks.filter((t) => t.person_id === activePerson.id)
    : [];
  const waitingOnThem = personTasks
    .filter((t) => t.status === "waiting")
    .sort(
      (a, b) =>
        calcDaysSince(b.waiting_since || b.first_seen_date) -
        calcDaysSince(a.waiting_since || a.first_seen_date)
    );
  const myTodos = personTasks.filter((t) => t.status === "todo");
  const historyLogs = activePerson
    ? contextLogs.filter((l) => l.person_id === activePerson.id)
    : [];

  async function handleCreatePerson() {
    if (!newPersonName.trim() || saving) return;
    setSaving(true);
    try {
      const res = await fetch("/api/people", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: newPersonName.trim() }),
      });
      const data = (await res.json()) as { person?: Person; error?: string };
      if (!res.ok) {
        onNotify(data.error || "新增协作人失败");
      } else {
        setNewPersonName("");
        setCreatingPerson(false);
        await onRefresh();
        if (data.person) setSelectedId(data.person.id);
        onNotify(`已添加协作人「${data.person?.name}」`);
      }
    } catch {
      onNotify("网络异常");
    } finally {
      setSaving(false);
    }
  }

  async function updateAliases(nextAliases: string[]) {
    if (!activePerson || saving) return;
    setSaving(true);
    try {
      const res = await fetch("/api/people", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: activePerson.id, aliases: nextAliases }),
      });
      if (!res.ok) {
        onNotify("更新别名失败");
      } else {
        await onRefresh();
      }
    } catch {
      onNotify("网络异常");
    } finally {
      setSaving(false);
    }
  }

  async function handleAddAlias() {
    if (!activePerson || !newAlias.trim()) return;
    const clean = newAlias.trim();
    const current = activePerson.aliases || [];
    if (current.includes(clean)) {
      setNewAlias("");
      return;
    }
    setNewAlias("");
    await updateAliases([...current, clean]);
  }

  return (
    <div className="h-full flex min-h-0">
      {/* Left: People list */}
      <div
        className="w-[220px] shrink-0 border-r flex flex-col"
        style={{
          borderColor: "var(--border-subtle)",
          backgroundColor: "var(--bg-sidebar)",
        }}
      >
        <div
          className="h-[46px] px-3.5 border-b flex items-center justify-between shrink-0"
          style={{ borderColor: "var(--border-subtle)" }}
        >
          <span className="text-[12.5px] font-semibold">协作人</span>
          <button
            onClick={() => setCreatingPerson((v) => !v)}
            className="btn-outline px-2 py-0.5 rounded-[4px] text-[11px] flex items-center gap-1 cursor-pointer"
          >
            <Plus size={11} strokeWidth={1.5} />
            <span>新增</span>
          </button>
        </div>

        {creatingPerson && (
          <div
            className="p-2.5 border-b space-y-2"
            style={{
              borderColor: "var(--border-subtle)",
              backgroundColor: "var(--bg-surface)",
            }}
          >
            <input
              type="text"
              value={newPersonName}
              onChange={(e) => setNewPersonName(e.target.value)}
              placeholder="输入姓名/部门..."
              className="w-full h-[30px] px-2 rounded-[4px] border text-[12px] bg-transparent focus:outline-none"
              style={{ borderColor: "var(--border-subtle)" }}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleCreatePerson();
              }}
            />
            <div className="flex justify-end gap-1.5">
              <button
                onClick={() => setCreatingPerson(false)}
                className="btn-ghost px-2 py-0.5 rounded-[4px] text-[11px] cursor-pointer"
              >
                取消
              </button>
              <button
                onClick={handleCreatePerson}
                disabled={saving || !newPersonName.trim()}
                className="px-2.5 py-0.5 rounded-[4px] text-[11px] font-medium cursor-pointer disabled:opacity-50"
                style={{
                  backgroundColor: "var(--accent)",
                  color: "var(--accent-fg)",
                }}
              >
                添加
              </button>
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
          {people.length === 0 ? (
            <div
              className="p-3 text-[12px]"
              style={{ color: "var(--text-muted)" }}
            >
              暂无协作人，系统会在识别对话人名时自动建档
            </div>
          ) : (
            people.map((p) => {
              const waitCnt = tasks.filter(
                (t) => t.person_id === p.id && t.status === "waiting"
              ).length;
              const isSelected = activePerson?.id === p.id;
              return (
                <button
                  key={p.id}
                  onClick={() => setSelectedId(p.id)}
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
                  <span className="truncate">{p.name}</span>
                  {waitCnt > 0 && (
                    <span
                      className="mono text-[10.5px] px-1.5 py-0.5 rounded-[3px] shrink-0"
                      style={{
                        color: "var(--status-warn)",
                        backgroundColor: "var(--status-warn-bg)",
                      }}
                    >
                      {waitCnt}
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Right: Person details */}
      <div className="flex-1 min-w-0 overflow-y-auto px-6 py-5 space-y-6">
        {!activePerson ? (
          <div
            className="h-full flex items-center justify-center text-[12.5px]"
            style={{ color: "var(--text-muted)" }}
          >
            选择协作人查看往来事项与别名配置
          </div>
        ) : (
          <>
            {/* Person Header & Aliases */}
            <div
              className="border-b pb-4 space-y-2.5"
              style={{ borderColor: "var(--border-subtle)" }}
            >
              <div className="flex items-baseline justify-between">
                <h1 className="text-[16px] font-semibold">{activePerson.name}</h1>
                <span className="mono text-[11.5px]" style={{ color: "var(--text-muted)" }}>
                  他欠我 {waitingOnThem.length} · 我欠他 {myTodos.length}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11.5px]" style={{ color: "var(--text-muted)" }}>
                  别名（防重复建档）：
                </span>
                {(activePerson.aliases || []).map((alias) => (
                  <span
                    key={alias}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] border text-[11.5px]"
                    style={{
                      borderColor: "var(--border-subtle)",
                      backgroundColor: "var(--bg-surface)",
                    }}
                  >
                    <span>{alias}</span>
                    <button
                      onClick={() =>
                        updateAliases(
                          (activePerson.aliases || []).filter((a) => a !== alias)
                        )
                      }
                      className="hover:opacity-100 opacity-60 cursor-pointer"
                    >
                      <X size={10} strokeWidth={1.5} />
                    </button>
                  </span>
                ))}
                <div className="inline-flex items-center gap-1">
                  <input
                    type="text"
                    value={newAlias}
                    onChange={(e) => setNewAlias(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") handleAddAlias();
                    }}
                    placeholder="+ 添加别名"
                    className="w-[96px] h-[24px] px-2 rounded-[4px] border text-[11.5px] bg-transparent focus:outline-none"
                    style={{ borderColor: "var(--border-subtle)" }}
                  />
                </div>
              </div>
            </div>

            {/* 1. Waiting on them */}
            <section>
              <h2
                className="text-[11px] font-semibold tracking-[0.06em] uppercase mb-2"
                style={{ color: "var(--status-warn)" }}
              >
                他欠我的 · Waiting on Them ({waitingOnThem.length})
              </h2>
              <div
                className="border rounded-[6px] divide-y"
                style={{
                  borderColor: "var(--border-subtle)",
                  backgroundColor: "var(--bg-surface)",
                }}
              >
                {waitingOnThem.length === 0 ? (
                  <div
                    className="px-4 py-3 text-[12px]"
                    style={{ color: "var(--text-muted)" }}
                  >
                    当前没有卡在对方手里的事项
                  </div>
                ) : (
                  waitingOnThem.map((t) => {
                    const days = calcDaysSince(t.waiting_since || t.first_seen_date);
                    const matterName = t.matter_id ? matterMap.get(t.matter_id) : null;
                    return (
                      <div
                        key={t.id}
                        className="px-3.5 py-2.5 flex items-center justify-between gap-3 row-hover"
                        style={{ borderColor: "var(--border-subtle)" }}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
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
                            已等 {days} 天
                          </span>
                          <span className="text-[13px] truncate">{t.title}</span>
                          {matterName && (
                            <span
                              className="text-[11.5px] truncate hidden sm:inline"
                              style={{ color: "var(--text-muted)" }}
                            >
                              {matterName}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            onClick={() => onOpenPing(t)}
                            className="btn-outline px-2 py-1 rounded-[4px] text-[11.5px] flex items-center gap-1 cursor-pointer"
                          >
                            <MessageSquare size={11} strokeWidth={1.5} />
                            <span>催办话术</span>
                          </button>
                          <button
                            onClick={() => onReceiveProgress(t)}
                            className="btn-outline px-2 py-1 rounded-[4px] text-[11.5px] flex items-center gap-1 cursor-pointer"
                          >
                            <CheckCircle2 size={11} strokeWidth={1.5} />
                            <span>收到推进</span>
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </section>

            {/* 2. My todos for them */}
            <section>
              <h2
                className="text-[11px] font-semibold tracking-[0.06em] uppercase mb-2"
                style={{ color: "var(--text-secondary)" }}
              >
                我欠他的 · My Todos ({myTodos.length})
              </h2>
              <div
                className="border rounded-[6px] divide-y"
                style={{
                  borderColor: "var(--border-subtle)",
                  backgroundColor: "var(--bg-surface)",
                }}
              >
                {myTodos.length === 0 ? (
                  <div
                    className="px-4 py-3 text-[12px]"
                    style={{ color: "var(--text-muted)" }}
                  >
                    暂无待我交付给对方的事项
                  </div>
                ) : (
                  myTodos.map((t) => (
                    <div
                      key={t.id}
                      className="px-3.5 py-2.5 flex items-center gap-3 row-hover"
                      style={{ borderColor: "var(--border-subtle)" }}
                    >
                      <input
                        type="checkbox"
                        checked={t.status === "done"}
                        onChange={() => onToggleDone(t)}
                        className="r-check"
                      />
                      <span className="text-[13px] truncate">{t.title}</span>
                    </div>
                  ))
                )}
              </div>
            </section>

            {/* 3. History logs */}
            <section>
              <h2
                className="text-[11px] font-semibold tracking-[0.06em] uppercase mb-2"
                style={{ color: "var(--text-secondary)" }}
              >
                历史对接记录 · History ({historyLogs.length})
              </h2>
              <div
                className="border rounded-[6px] divide-y"
                style={{
                  borderColor: "var(--border-subtle)",
                  backgroundColor: "var(--bg-surface)",
                }}
              >
                {historyLogs.length === 0 ? (
                  <div
                    className="px-4 py-3 text-[12px]"
                    style={{ color: "var(--text-muted)" }}
                  >
                    暂无历史对接记录
                  </div>
                ) : (
                  historyLogs.map((l) => (
                    <div
                      key={l.id}
                      className="px-3.5 py-2.5 flex items-start gap-3"
                      style={{ borderColor: "var(--border-subtle)" }}
                    >
                      <span
                        className="mono text-[11px] shrink-0 pt-0.5 flex items-center gap-1"
                        style={{ color: "var(--text-muted)" }}
                      >
                        <Clock size={11} strokeWidth={1.5} />
                        {formatLogTimestamp(l.created_at, timezone)}
                      </span>
                      <p className="text-[12.5px]">{l.content}</p>
                    </div>
                  ))
                )}
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  );
}
