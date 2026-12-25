"use client";

import { useState } from "react";
import type { ContextLog, Matter, Person, Task } from "@/types/relay";
import { calcDaysSince, formatShortDateTime } from "@/lib/date";
import { burstSparkles, getInitial, pickMorandi } from "@/lib/morandi";

interface PeopleViewProps {
  people: Person[];
  tasks: Task[];
  matters: Matter[];
  contextLogs: ContextLog[];
  timezone: string;
  selectedPersonId?: string | null;
  onSelectPerson?: (personId: string | null) => void;
  onToggleDone: (task: Task) => void;
  onOpenPing: (task: Task, personName: string) => void;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
}

export function PeopleView({
  people,
  tasks,
  contextLogs,
  timezone,
  selectedPersonId,
  onSelectPerson,
  onToggleDone,
  onOpenPing,
  onRefresh,
  onNotify,
}: PeopleViewProps) {
  const [addOpen, setAddOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newRole, setNewRole] = useState("");
  const [newAliases, setNewAliases] = useState("");
  const [saving, setSaving] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editAliases, setEditAliases] = useState("");
  const [editRole, setEditRole] = useState("");

  async function handleAddPerson(e: React.FormEvent) {
    e.preventDefault();
    const name = newName.trim();
    if (!name || saving) return;
    setSaving(true);
    try {
      const aliases = newAliases
        .split(/[,，、\s]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await fetch("/api/people", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          role_note: newRole.trim() || null,
          aliases,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        onNotify(data.error || "添加协作人失败");
        return;
      }
      setNewName("");
      setNewRole("");
      setNewAliases("");
      setAddOpen(false);
      await onRefresh();
      onNotify(`已添加协作人「${name}」`);
    } catch {
      onNotify("网络异常");
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveEdit(personId: string) {
    setSaving(true);
    try {
      const aliases = editAliases
        .split(/[,，、\s]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await fetch("/api/people", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: personId,
          aliases,
          role_note: editRole.trim() || null,
        }),
      });
      if (!res.ok) {
        onNotify("更新协作人失败");
        return;
      }
      setEditingId(null);
      await onRefresh();
      onNotify("协作人信息已更新");
    } catch {
      onNotify("网络异常");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-7">
        <div>
          <h1 className="font-serif-journal text-[26px] font-semibold text-[#1F1C18]">
            协作人
          </h1>
          <p className="text-[14px] text-[#635B52] mt-1">
            找人沟通前扫一眼，把“他欠我的”和“我欠他的”一次性说清。
          </p>
        </div>
        <button
          type="button"
          onClick={() => setAddOpen((v) => !v)}
          className="px-4 py-1.5 rounded-full text-[12.5px] font-medium bg-white border border-[rgba(31,28,24,0.08)] text-[#1F1C18] hover:border-[#1F1C18]/30 self-start cursor-pointer transition-colors"
        >
          + 添加协作人
        </button>
      </div>

      {addOpen && (
        <form
          onSubmit={(e) => void handleAddPerson(e)}
          className="pebble-card p-5 mb-6 grid grid-cols-1 sm:grid-cols-3 gap-3"
        >
          <input
            type="text"
            autoFocus
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="姓名（如：郭老师）"
            className="h-[38px] px-4 rounded-full bg-[#FAF6F0] border border-[rgba(31,28,24,0.08)] text-[13px] focus:outline-none focus:border-[#1F1C18]"
          />
          <input
            type="text"
            value={newRole}
            onChange={(e) => setNewRole(e.target.value)}
            placeholder="角色备注（如：公开课嘉宾对接）"
            className="h-[38px] px-4 rounded-full bg-[#FAF6F0] border border-[rgba(31,28,24,0.08)] text-[13px] focus:outline-none focus:border-[#1F1C18]"
          />
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={newAliases}
              onChange={(e) => setNewAliases(e.target.value)}
              placeholder="别名（逗号分隔，如：老郭,郭主任）"
              className="flex-1 h-[38px] px-4 rounded-full bg-[#FAF6F0] border border-[rgba(31,28,24,0.08)] text-[13px] focus:outline-none focus:border-[#1F1C18]"
            />
            <button
              type="submit"
              disabled={saving || !newName.trim()}
              className="h-[38px] px-4 rounded-full bg-[#1F1C18] text-white text-[12.5px] font-medium shrink-0 disabled:opacity-45 cursor-pointer"
            >
              保存
            </button>
          </div>
        </form>
      )}

      {people.length === 0 ? (
        <div className="pebble-card p-12 text-center text-[13.5px] text-[#9A9084]">
          暂无协作人档案，按 ⌘K 提及对接人姓名时会自动建立
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {people.map((p) => {
            const mc = pickMorandi(p.id);
            const waiting = tasks.filter(
              (t) => t.person_id === p.id && t.status === "waiting"
            );
            const todos = tasks.filter(
              (t) => t.person_id === p.id && t.status === "todo"
            );
            const logs = contextLogs.filter((l) => l.person_id === p.id);
            const isEditing = editingId === p.id;
            const isSelected = selectedPersonId === p.id;

            return (
              <div
                key={p.id}
                onClick={() =>
                  onSelectPerson?.(isSelected ? null : p.id)
                }
                className={`pebble-card p-6 flex flex-col justify-between gap-4 cursor-pointer transition-all ${
                  isSelected
                    ? "ring-2 ring-[#D46A43]/35 border-[#D46A43]/40"
                    : ""
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2 pb-4 border-b border-[rgba(31,28,24,0.06)]">
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className="w-10 h-10 rounded-full flex items-center justify-center text-[14px] font-semibold shrink-0"
                        style={{ background: mc.bg, color: mc.color }}
                      >
                        {getInitial(p.name)}
                      </div>
                      <div className="min-w-0">
                        <div className="text-[15px] font-semibold text-[#1F1C18] truncate">
                          {p.name}
                        </div>
                        <div className="text-[12px] text-[#9A9084] truncate">
                          {p.role_note || "外部协作"}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (isEditing) {
                          setEditingId(null);
                        } else {
                          setEditingId(p.id);
                          setEditRole(p.role_note || "");
                          setEditAliases((p.aliases ?? []).join("，"));
                        }
                      }}
                      className="text-[11.5px] text-[#9A9084] hover:text-[#1F1C18] px-2 py-0.5 rounded-full hover:bg-[#FAF6F0] cursor-pointer"
                    >
                      {isEditing ? "取消" : "编辑"}
                    </button>
                  </div>

                  {isEditing ? (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="mt-3 space-y-2"
                    >
                      <input
                        type="text"
                        value={editRole}
                        onChange={(e) => setEditRole(e.target.value)}
                        placeholder="角色备注"
                        className="w-full h-[34px] px-3 rounded-full bg-[#FAF6F0] border border-[rgba(31,28,24,0.08)] text-[12px] focus:outline-none"
                      />
                      <input
                        type="text"
                        value={editAliases}
                        onChange={(e) => setEditAliases(e.target.value)}
                        placeholder="别名（逗号分隔）"
                        className="w-full h-[34px] px-3 rounded-full bg-[#FAF6F0] border border-[rgba(31,28,24,0.08)] text-[12px] focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleSaveEdit(p.id)}
                        className="px-3.5 py-1 rounded-full bg-[#1F1C18] text-white text-[12px] font-medium cursor-pointer"
                      >
                        保存修改
                      </button>
                    </div>
                  ) : (
                    p.aliases &&
                    p.aliases.length > 0 && (
                      <div className="flex items-center gap-1.5 flex-wrap mt-3">
                        {p.aliases.map((a) => (
                          <span
                            key={a}
                            className="text-[11px] px-2 py-0.5 rounded-full bg-[#FAF6F0] text-[#635B52] border border-[rgba(31,28,24,0.05)]"
                          >
                            别名: {a}
                          </span>
                        ))}
                      </div>
                    )
                  )}

                  <div className="mt-4 space-y-3">
                    <div>
                      <div className="text-[12px] font-semibold text-[#E5A24B] mb-1.5">
                        他欠我的 ({waiting.length})
                      </div>
                      {waiting.length === 0 ? (
                        <div className="text-[12.5px] text-[#9A9084]">暂无</div>
                      ) : (
                        waiting.map((t) => {
                          const days = calcDaysSince(
                            t.waiting_since || t.first_seen_date
                          );
                          return (
                            <div
                              key={t.id}
                              className="flex items-center justify-between gap-2 py-1 text-[13px]"
                            >
                              <span className="text-[#1F1C18] truncate">
                                {t.title}
                              </span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onOpenPing(t, p.name);
                                }}
                                className="shrink-0 tabular text-[11px] px-2 py-0.5 rounded-full bg-[#FDF4E6] text-[#E5A24B] font-medium cursor-pointer hover:opacity-85"
                              >
                                催({days}d)
                              </button>
                            </div>
                          );
                        })
                      )}
                    </div>

                    <div>
                      <div className="text-[12px] font-semibold text-[#5B7FA6] mb-1.5">
                        我欠他的 ({todos.length})
                      </div>
                      {todos.length === 0 ? (
                        <div className="text-[12.5px] text-[#9A9084]">暂无</div>
                      ) : (
                        todos.map((t) => (
                          <div
                            key={t.id}
                            className="flex items-center gap-2 py-1 text-[13px]"
                          >
                            <input
                              type="checkbox"
                              checked={false}
                              onClick={(e) => e.stopPropagation()}
                              onChange={(e) => {
                                const rect =
                                  e.currentTarget.getBoundingClientRect();
                                burstSparkles(
                                  rect.left + rect.width / 2,
                                  rect.top + rect.height / 2
                                );
                                onToggleDone(t);
                              }}
                              className="tactile-check"
                            />
                            <span className="text-[#1F1C18] truncate">
                              {t.title}
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>

                {logs.length > 0 && (
                  <div className="pt-3 border-t border-[rgba(31,28,24,0.05)] text-[12px] text-[#635B52] line-clamp-2">
                    <span className="tabular text-[#9A9084] mr-1.5">
                      {formatShortDateTime(logs[0].created_at, timezone)}
                    </span>
                    {logs[0].content}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
