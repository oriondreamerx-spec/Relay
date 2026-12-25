"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, Reorder, motion, useDragControls } from "framer-motion";
import { Clock, FileText, GripVertical, Trash2, X } from "lucide-react";
import type { ContextLog, Matter, Person, Task } from "@/types/relay";
import {
  calcDaysSince,
  formatCompactTaskTime,
  formatShortDateTime,
} from "@/lib/date";
import { burstSparkles, pickMorandi } from "@/lib/morandi";

const URL_REGEX = /(https?:\/\/[^\s<>"'）)】》]+)/g;

function formatDisplayUrl(rawUrl: string): string {
  if (rawUrl.length <= 46) return rawUrl;
  try {
    const u = new URL(rawUrl);
    const hostAndPath = `${u.host}${u.pathname}${u.search}`;
    return hostAndPath.length > 44
      ? `${hostAndPath.slice(0, 41)}...`
      : hostAndPath;
  } catch {
    return `${rawUrl.slice(0, 43)}...`;
  }
}

function renderNoteWithLinks(text: string) {
  const parts = text.split(URL_REGEX);
  return parts.map((part, idx) => {
    if (/^https?:\/\//.test(part)) {
      return (
        <a
          key={idx}
          href={part}
          target="_blank"
          rel="noopener noreferrer"
          title={part}
          onClick={(e) => e.stopPropagation()}
          className="text-[#5B7FA6] hover:text-[#3B628A] underline decoration-[#5B7FA6]/40 underline-offset-2 break-all transition-colors"
        >
          {formatDisplayUrl(part)}
        </a>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

interface DraggableSubtaskRowProps {
  task: Task;
  dragDisabled: boolean;
  onDragStart: () => void;
  onDragEnd: () => void;
  children: (handle: React.ReactNode) => React.ReactNode;
}

function DraggableSubtaskRow({
  task,
  dragDisabled,
  onDragStart,
  onDragEnd,
  children,
}: DraggableSubtaskRowProps) {
  const dragControls = useDragControls();

  const handle = (
    <button
      type="button"
      tabIndex={-1}
      disabled={dragDisabled}
      onPointerDown={(e) => {
        if (dragDisabled) return;
        e.preventDefault();
        dragControls.start(e);
      }}
      title="按住拖拽调整顺序"
      aria-label="拖拽调整顺序"
      className="touch-none shrink-0 -ml-1 w-5 h-6 flex items-center justify-center text-[#9A9084] opacity-25 group-hover:opacity-80 hover:text-[#1F1C18] disabled:opacity-15 cursor-grab active:cursor-grabbing transition-opacity select-none"
    >
      <GripVertical size={13} strokeWidth={1.7} />
    </button>
  );

  return (
    <Reorder.Item
      value={task}
      dragListener={false}
      dragControls={dragControls}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      whileDrag={{
        scale: 1.01,
        boxShadow: "0 10px 26px -8px rgba(31, 28, 24, 0.14)",
        zIndex: 20,
      }}
      transition={{ type: "spring", stiffness: 520, damping: 38 }}
      className="group relative p-3 rounded-[14px] bg-[#FAF6F0]/80 hover:bg-[#FAF6F0] transition-colors list-none"
    >
      {children(handle)}
    </Reorder.Item>
  );
}

interface MatterDrawerProps {
  matter: Matter | null;
  tasks: Task[];
  people: Person[];
  contextLogs: ContextLog[];
  serverDate: string;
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
  serverDate,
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

  // Inline click-to-edit states
  const [editingMatterTitle, setEditingMatterTitle] = useState(false);
  const [matterTitleDraft, setMatterTitleDraft] = useState("");
  const matterTitleCancelRef = useRef(false);
  const matterTitleSavingRef = useRef(false);

  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [taskTitleDraft, setTaskTitleDraft] = useState("");
  const taskTitleCancelRef = useRef(false);
  const taskTitleSavingRef = useRef(false);

  const [editingWaitingTaskId, setEditingWaitingTaskId] = useState<
    string | null
  >(null);
  const [waitingPersonDraft, setWaitingPersonDraft] = useState("");
  const waitingCancelRef = useRef(false);
  const waitingSavingRef = useRef(false);

  const [editingNoteTaskId, setEditingNoteTaskId] = useState<string | null>(
    null
  );
  const [noteDraft, setNoteDraft] = useState("");
  const noteCancelRef = useRef(false);
  const noteSavingRef = useRef(false);

  const [deletingTaskId, setDeletingTaskId] = useState<string | null>(null);

  // SOP template extraction modal inside drawer
  const [extracting, setExtracting] = useState(false);
  const [extractedTemplate, setExtractedTemplate] = useState<Matter | null>(
    null
  );

  const isAnyInlineEditing =
    editingMatterTitle ||
    editingTaskId !== null ||
    editingWaitingTaskId !== null ||
    editingNoteTaskId !== null;

  useEffect(() => {
    setExtractedTemplate(null);
    setNewTaskTitle("");
    setEditingMatterTitle(false);
    setEditingTaskId(null);
    setEditingWaitingTaskId(null);
    setEditingNoteTaskId(null);
  }, [matter?.id]);

  useEffect(() => {
    if (!matter) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (isAnyInlineEditing) return;
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [matter, onClose, isAnyInlineEditing]);

  const personMap = new Map(people.map((p) => [p.id, p.name]));

  const matterTasks = useMemo(
    () =>
      matter
        ? tasks.filter(
            (t) => t.matter_id === matter.id && t.status !== "archived"
          )
        : [],
    [matter, tasks]
  );

  // Optimistic local ordering for smooth drag-and-drop
  const [orderedTasks, setOrderedTasks] = useState<Task[]>(matterTasks);
  const isDraggingRef = useRef(false);
  const dragStartIdsRef = useRef<string>("");
  const latestOrderedRef = useRef<Task[]>(matterTasks);

  useEffect(() => {
    if (!isDraggingRef.current) {
      setOrderedTasks(matterTasks);
      latestOrderedRef.current = matterTasks;
    }
  }, [matterTasks]);

  function handleSubtaskDragStart() {
    isDraggingRef.current = true;
    dragStartIdsRef.current = latestOrderedRef.current.map((t) => t.id).join(",");
  }

  function handleSubtaskReorder(nextOrder: Task[]) {
    setOrderedTasks(nextOrder);
    latestOrderedRef.current = nextOrder;
  }

  async function handleSubtaskDragEnd() {
    isDraggingRef.current = false;
    const nextIds = latestOrderedRef.current.map((t) => t.id);
    if (nextIds.join(",") === dragStartIdsRef.current) return;

    try {
      const res = await fetch("/api/tasks/reorder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderedIds: nextIds }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setOrderedTasks(matterTasks);
        onNotify(json.error || "保存排序失败");
        return;
      }
      await onRefresh();
    } catch {
      setOrderedTasks(matterTasks);
      onNotify("网络异常，保存排序失败");
    }
  }

  const doneCount = orderedTasks.filter((t) => t.status === "done").length;
  const matterLogs = matter
    ? contextLogs.filter((l) => l.matter_id === matter.id)
    : [];
  const mc = matter
    ? pickMorandi(matter.id)
    : { color: "#5B7FA6", bg: "#EEF4FA" };

  // --- Matter title inline edit ---
  function startEditMatterTitle() {
    if (!matter) return;
    matterTitleCancelRef.current = false;
    matterTitleSavingRef.current = false;
    setMatterTitleDraft(matter.title);
    setEditingMatterTitle(true);
  }

  function cancelEditMatterTitle() {
    matterTitleCancelRef.current = true;
    setEditingMatterTitle(false);
  }

  async function saveMatterTitle() {
    if (!matter || matterTitleCancelRef.current || matterTitleSavingRef.current) {
      setEditingMatterTitle(false);
      return;
    }
    const nextTitle = matterTitleDraft.trim();
    setEditingMatterTitle(false);
    if (!nextTitle || nextTitle === matter.title) return;

    matterTitleSavingRef.current = true;
    try {
      const res = await fetch(`/api/matters/${matter.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: nextTitle }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        onNotify(json.error || "更新项目标题失败");
        return;
      }
      await onRefresh();
    } catch {
      onNotify("网络异常，更新项目标题失败");
    } finally {
      matterTitleSavingRef.current = false;
    }
  }

  // --- Subtask title inline edit ---
  function startEditTaskTitle(task: Task) {
    taskTitleCancelRef.current = false;
    taskTitleSavingRef.current = false;
    setEditingTaskId(task.id);
    setTaskTitleDraft(task.title);
  }

  function cancelEditTaskTitle() {
    taskTitleCancelRef.current = true;
    setEditingTaskId(null);
  }

  async function saveTaskTitle(task: Task) {
    if (taskTitleCancelRef.current || taskTitleSavingRef.current) {
      setEditingTaskId(null);
      return;
    }
    const nextTitle = taskTitleDraft.trim();
    setEditingTaskId(null);
    if (!nextTitle || nextTitle === task.title) return;

    taskTitleSavingRef.current = true;
    try {
      const res = await fetch(`/api/tasks/${task.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: nextTitle }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        onNotify(json.error || "更新子任务失败");
        return;
      }
      await onRefresh();
    } catch {
      onNotify("网络异常，更新子任务失败");
    } finally {
      taskTitleSavingRef.current = false;
    }
  }

  // --- Subtask delete ---
  async function handleDeleteTask(task: Task) {
    if (deletingTaskId) return;
    setDeletingTaskId(task.id);
    try {
      const res = await fetch(`/api/tasks/${task.id}`, {
        method: "DELETE",
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        onNotify(json.error || "删除子任务失败");
        return;
      }
      await onRefresh();
      onNotify(`已删除「${task.title}」`);
    } catch {
      onNotify("网络异常，删除子任务失败");
    } finally {
      setDeletingTaskId(null);
    }
  }

  // --- Waiting person inline edit / clear ---
  function startEditWaitingPerson(task: Task) {
    waitingCancelRef.current = false;
    waitingSavingRef.current = false;
    const currentName = task.person_id ? personMap.get(task.person_id) || "" : "";
    setEditingWaitingTaskId(task.id);
    setWaitingPersonDraft(currentName);
  }

  function cancelEditWaitingPerson() {
    waitingCancelRef.current = true;
    setEditingWaitingTaskId(null);
  }

  async function clearWaitingPerson(task: Task) {
    if (waitingSavingRef.current) return;
    waitingCancelRef.current = true;
    waitingSavingRef.current = true;
    setEditingWaitingTaskId(null);
    try {
      const res = await fetch(`/api/tasks/${task.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ person_id: null, status: "todo" }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        onNotify(json.error || "清除等待人失败");
        return;
      }
      await onRefresh();
      onNotify("已清除等待人并恢复为待办");
    } catch {
      onNotify("网络异常，清除等待人失败");
    } finally {
      waitingSavingRef.current = false;
    }
  }

  async function saveWaitingPerson(task: Task) {
    if (waitingCancelRef.current || waitingSavingRef.current) {
      setEditingWaitingTaskId(null);
      return;
    }
    const trimmed = waitingPersonDraft.trim();
    const currentName = task.person_id ? personMap.get(task.person_id) || "" : "";
    setEditingWaitingTaskId(null);

    if (!trimmed) {
      await clearWaitingPerson(task);
      return;
    }
    if (trimmed === currentName && task.person_id) return;

    waitingSavingRef.current = true;
    try {
      const lower = trimmed.toLowerCase();
      let matched = people.find(
        (p) =>
          p.name.trim().toLowerCase() === lower ||
          (p.aliases || []).some((a) => a.trim().toLowerCase() === lower)
      );

      let targetPersonId = matched?.id ?? null;

      if (!targetPersonId) {
        const createRes = await fetch("/api/people", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: trimmed }),
        });
        const createJson = (await createRes.json().catch(() => ({}))) as {
          person?: Person;
          error?: string;
        };
        if (!createRes.ok || !createJson.person) {
          onNotify(createJson.error || "创建协作人失败");
          return;
        }
        targetPersonId = createJson.person.id;
      }

      const res = await fetch(`/api/tasks/${task.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ person_id: targetPersonId }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        onNotify(json.error || "更新等待人失败");
        return;
      }
      await onRefresh();
    } catch {
      onNotify("网络异常，更新等待人失败");
    } finally {
      waitingSavingRef.current = false;
    }
  }

  // --- Subtask note inline edit ---
  function startEditNote(task: Task) {
    noteCancelRef.current = false;
    noteSavingRef.current = false;
    setEditingNoteTaskId(task.id);
    setNoteDraft(task.note || "");
  }

  function cancelEditNote() {
    noteCancelRef.current = true;
    setEditingNoteTaskId(null);
  }

  async function saveTaskNote(task: Task, overrideValue?: string) {
    if (noteCancelRef.current || noteSavingRef.current) {
      setEditingNoteTaskId(null);
      return;
    }
    const raw = overrideValue !== undefined ? overrideValue : noteDraft;
    const nextNote = raw.trim() || null;
    const prevNote = task.note?.trim() || null;
    setEditingNoteTaskId(null);
    if (nextNote === prevNote) return;

    noteSavingRef.current = true;
    try {
      const res = await fetch(`/api/tasks/${task.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note: nextNote }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        onNotify(json.error || "保存备注失败");
        return;
      }
      await onRefresh();
    } catch {
      onNotify("网络异常，保存备注失败");
    } finally {
      noteSavingRef.current = false;
    }
  }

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
          className="fixed inset-0 z-40 bg-[#1F1C18]/15"
        >
          <motion.aside
            key={matter.id}
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={{
              type: "spring",
              stiffness: 360,
              damping: 34,
              mass: 0.9,
            }}
            className="drawer-panel fixed top-0 right-0 h-full w-full max-w-[470px] flex flex-col"
          >
            {/* Header */}
            <div className="px-6 py-5 border-b border-[rgba(31,28,24,0.06)] flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <span
                  className="w-3 h-3 rounded-full shrink-0"
                  style={{ background: mc.color }}
                />
                {editingMatterTitle ? (
                  <input
                    type="text"
                    autoFocus
                    value={matterTitleDraft}
                    onChange={(e) => setMatterTitleDraft(e.target.value)}
                    onBlur={() => void saveMatterTitle()}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void saveMatterTitle();
                      } else if (e.key === "Escape") {
                        e.preventDefault();
                        e.stopPropagation();
                        cancelEditMatterTitle();
                      }
                    }}
                    className="font-serif-journal text-[18px] font-semibold text-[#1F1C18] bg-[#FAF6F0] border border-[rgba(31,28,24,0.18)] rounded-[8px] px-2 py-0.5 min-w-0 flex-1 focus:outline-none focus:border-[#1F1C18]"
                  />
                ) : (
                  <h2
                    onClick={startEditMatterTitle}
                    title="点击编辑项目标题"
                    className="font-serif-journal text-[18px] font-semibold text-[#1F1C18] truncate cursor-text rounded-[6px] px-1.5 -mx-1.5 py-0.5 hover:bg-[#FAF6F0] transition-colors"
                  >
                    {matter.title}
                  </h2>
                )}
                <span className="tabular text-[12.5px] text-[#9A9084] shrink-0">
                  {doneCount}/{matterTasks.length}
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={extracting || matterTasks.length === 0}
                  onClick={() => void handleExtractSop()}
                  className="px-3 py-1 rounded-full text-[12px] bg-[#FAF6F0] border border-[rgba(31,28,24,0.08)] text-[#4E4A45] hover:text-[#1F1C18] disabled:opacity-45 cursor-pointer transition-colors"
                >
                  {extracting ? "抽离中..." : "存为 SOP 模板"}
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="text-[13px] text-[#9A9084] hover:text-[#1F1C18] px-2 py-1 cursor-pointer"
                >
                  关闭
                </button>
              </div>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto px-6 py-6 space-y-7 pb-24">
              {/* Extracted SOP Preview Banner */}
              {extractedTemplate && (
                <div className="rounded-[18px] bg-[#EEF3EF] border border-[#6B7C6E]/20 p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12.5px] font-semibold text-[#6B7C6E]">
                      ✦ 已沉淀 SOP 模板：{extractedTemplate.title}
                    </span>
                    <button
                      type="button"
                      onClick={() => setExtractedTemplate(null)}
                      className="text-[11px] text-[#6B7C6E]/75 hover:text-[#6B7C6E] cursor-pointer"
                    >
                      收起
                    </button>
                  </div>
                  <div className="space-y-1 text-[12.5px] text-[#1F1C18]">
                    {extractedTemplate.template_steps.map((step, i) => (
                      <div key={i} className="tabular">
                        <span className="text-[#6B7C6E] mr-1.5">{i + 1}.</span>
                        {step}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Subtasks */}
              <section>
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-[12.5px] font-semibold text-[#635B52]">
                    全部子任务
                  </h3>
                  {orderedTasks.length > 1 && (
                    <span className="text-[11px] text-[#9A9084]">
                      拖拽左侧把手可调整顺序
                    </span>
                  )}
                </div>
                <datalist id="matter-drawer-people-list">
                  {people.map((p) => (
                    <option key={p.id} value={p.name} />
                  ))}
                </datalist>
                {orderedTasks.length === 0 ? (
                  <div className="py-4 mb-3.5 text-[13px] text-[#9A9084]">
                    暂无子任务，在下方输入快速添加
                  </div>
                ) : (
                  <Reorder.Group
                    axis="y"
                    values={orderedTasks}
                    onReorder={handleSubtaskReorder}
                    className="space-y-2 mb-3.5"
                  >
                    {orderedTasks.map((t) => {
                      const isDone = t.status === "done";
                      const isEditingTitle = editingTaskId === t.id;
                      const isEditingWaiting = editingWaitingTaskId === t.id;
                      const isEditingNote = editingNoteTaskId === t.id;
                      const hasNote = Boolean(t.note && t.note.trim());
                      const personName = t.person_id
                        ? personMap.get(t.person_id) || "相关方"
                        : "相关方";
                      const waitingDays = calcDaysSince(
                        t.waiting_since || t.first_seen_date
                      );
                      const timeHint = formatCompactTaskTime(
                        t.due_time,
                        t.due_time_label,
                        serverDate,
                        timezone
                      );

                      return (
                        <DraggableSubtaskRow
                          key={t.id}
                          task={t}
                          dragDisabled={isAnyInlineEditing || orderedTasks.length <= 1}
                          onDragStart={handleSubtaskDragStart}
                          onDragEnd={() => void handleSubtaskDragEnd()}
                        >
                          {(dragHandle) => (
                            <>
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                                  {orderedTasks.length > 1 && dragHandle}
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
                                    className="tactile-check shrink-0"
                                  />
                                  <div className="min-w-0 flex-1">
                                    {isEditingTitle ? (
                                      <input
                                        type="text"
                                        autoFocus
                                        value={taskTitleDraft}
                                        onChange={(e) =>
                                          setTaskTitleDraft(e.target.value)
                                        }
                                        onBlur={() => void saveTaskTitle(t)}
                                        onKeyDown={(e) => {
                                          if (e.key === "Enter") {
                                            e.preventDefault();
                                            void saveTaskTitle(t);
                                          } else if (e.key === "Escape") {
                                            e.preventDefault();
                                            e.stopPropagation();
                                            cancelEditTaskTitle();
                                          }
                                        }}
                                        className="w-full text-[14px] text-[#1F1C18] bg-white border border-[rgba(31,28,24,0.18)] rounded-[8px] px-2 py-0.5 focus:outline-none focus:border-[#1F1C18]"
                                      />
                                    ) : (
                                      <div
                                        onClick={() => startEditTaskTitle(t)}
                                        title="点击编辑子任务标题"
                                        className={`text-[14px] truncate cursor-text rounded-[6px] px-1 -mx-1 py-0.5 hover:bg-white/70 transition-colors ${
                                          isDone
                                            ? "line-through text-[#9A9084]"
                                            : "text-[#1F1C18]"
                                        }`}
                                      >
                                        {t.title}
                                      </div>
                                    )}
                                    {timeHint && (
                                      <div
                                        title={t.due_time_label || timeHint}
                                        className="inline-flex items-center gap-1 text-[11.5px] text-[#9A9084] mt-0.5 tabular"
                                      >
                                        <Clock size={11} strokeWidth={1.6} className="shrink-0 opacity-75" />
                                        <span>{timeHint}</span>
                                      </div>
                                    )}
                                    {t.status === "waiting" &&
                                      (isEditingWaiting ? (
                                        <div className="flex items-center gap-1.5 mt-1">
                                          <span className="text-[11.5px] text-[#E5A24B] shrink-0">
                                            等待
                                          </span>
                                          <input
                                            type="text"
                                            autoFocus
                                            list="matter-drawer-people-list"
                                            value={waitingPersonDraft}
                                            onChange={(e) =>
                                              setWaitingPersonDraft(e.target.value)
                                            }
                                            onBlur={() => void saveWaitingPerson(t)}
                                            onKeyDown={(e) => {
                                              if (e.key === "Enter") {
                                                e.preventDefault();
                                                void saveWaitingPerson(t);
                                              } else if (e.key === "Escape") {
                                                e.preventDefault();
                                                e.stopPropagation();
                                                cancelEditWaitingPerson();
                                              }
                                            }}
                                            placeholder="输入等待人姓名，留空清除"
                                            className="w-[140px] h-[24px] px-2 rounded-[6px] bg-white border border-[#E5A24B]/50 text-[11.5px] text-[#1F1C18] placeholder:text-[#9A9084] focus:outline-none focus:border-[#E5A24B]"
                                          />
                                          <button
                                            type="button"
                                            onMouseDown={(e) => e.preventDefault()}
                                            onClick={() => void clearWaitingPerson(t)}
                                            title="清除等待人并恢复为待办"
                                            className="inline-flex items-center gap-0.5 px-1.5 h-[24px] rounded-[6px] text-[11px] text-[#9A9084] hover:text-[#D46A43] hover:bg-[#FBEFE9] transition-colors cursor-pointer"
                                          >
                                            <X size={11} strokeWidth={1.8} />
                                            <span>清除</span>
                                          </button>
                                        </div>
                                      ) : (
                                        <button
                                          type="button"
                                          onClick={() => startEditWaitingPerson(t)}
                                          title="点击修改或清除等待人"
                                          className="inline-flex items-center text-[11.5px] text-[#E5A24B] hover:bg-[#FDF4E6] rounded-[6px] px-1.5 -mx-1.5 py-0.5 mt-0.5 tabular transition-colors cursor-pointer"
                                        >
                                          等待 {personName} · 已等 {waitingDays} 天
                                        </button>
                                      ))}
                                  </div>
                                </div>

                                <div className="flex items-center gap-1 shrink-0">
                                  {t.status === "todo" && (
                                    <button
                                      type="button"
                                      onClick={() => onToggleFocus(t)}
                                      className={`shrink-0 px-2.5 py-1 rounded-full text-[11.5px] cursor-pointer transition-colors ${
                                        t.is_today_focus
                                          ? "bg-[#EEF3EF] text-[#6B7C6E] font-medium"
                                          : "bg-white border border-[rgba(31,28,24,0.08)] text-[#635B52] hover:text-[#1F1C18]"
                                      }`}
                                    >
                                      {t.is_today_focus ? "已在今日" : "↑ 置顶今日"}
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => startEditNote(t)}
                                    title={hasNote ? "编辑备注" : "添加备注（网址、补充说明等）"}
                                    aria-label={hasNote ? "编辑备注" : "添加备注"}
                                    className={`${
                                      hasNote || isEditingNote
                                        ? "opacity-70 group-hover:opacity-100 text-[#635B52]"
                                        : "opacity-0 group-hover:opacity-100 focus:opacity-100 text-[#9A9084]"
                                    } w-7 h-7 rounded-full flex items-center justify-center hover:text-[#1F1C18] hover:bg-white/80 transition-all cursor-pointer`}
                                  >
                                    <FileText size={13.5} strokeWidth={1.6} />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={deletingTaskId === t.id}
                                    onClick={() => void handleDeleteTask(t)}
                                    title="删除子任务"
                                    aria-label="删除子任务"
                                    className="opacity-0 group-hover:opacity-100 focus:opacity-100 w-7 h-7 rounded-full flex items-center justify-center text-[#9A9084] hover:text-[#D46A43] hover:bg-[#FBEFE9] disabled:opacity-40 transition-all cursor-pointer"
                                  >
                                    <Trash2 size={13.5} strokeWidth={1.6} />
                                  </button>
                                </div>
                              </div>

                              {/* Subtask Note (only in detail drawer) */}
                              {isEditingNote ? (
                                <div className="mt-2 ml-[30px] space-y-1.5">
                                  <textarea
                                    autoFocus
                                    rows={2}
                                    value={noteDraft}
                                    onChange={(e) => setNoteDraft(e.target.value)}
                                    onBlur={() => void saveTaskNote(t)}
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                                        e.preventDefault();
                                        void saveTaskNote(t);
                                      } else if (e.key === "Escape") {
                                        e.preventDefault();
                                        e.stopPropagation();
                                        cancelEditNote();
                                      }
                                    }}
                                    placeholder="输入备注、网址链接（自动识别可点）或参考说明..."
                                    className="w-full rounded-[10px] bg-white border border-[rgba(31,28,24,0.16)] px-2.5 py-2 text-[12px] leading-relaxed text-[#1F1C18] placeholder:text-[#9A9084] focus:outline-none focus:border-[#1F1C18] resize-y"
                                  />
                                  <div className="flex items-center justify-between text-[11px] text-[#9A9084] px-0.5">
                                    <span>⌘↵ 或失焦保存 · Enter 换行 · Esc 取消</span>
                                    {(noteDraft.trim() || hasNote) && (
                                      <button
                                        type="button"
                                        onMouseDown={(e) => e.preventDefault()}
                                        onClick={() => void saveTaskNote(t, "")}
                                        className="text-[#9A9084] hover:text-[#D46A43] transition-colors cursor-pointer"
                                      >
                                        清空备注
                                      </button>
                                    )}
                                  </div>
                                </div>
                              ) : hasNote ? (
                                <div
                                  onClick={() => startEditNote(t)}
                                  title="点击编辑备注"
                                  className="mt-2 ml-[30px] pl-2.5 pr-2 py-1.5 rounded-r-[8px] bg-white/75 hover:bg-white border-l-2 border-[#E3D8C8] text-[12px] leading-relaxed text-[#635B52] whitespace-pre-wrap break-words cursor-text transition-colors"
                                >
                                  {renderNoteWithLinks(t.note!)}
                                </div>
                              ) : null}
                            </>
                          )}
                        </DraggableSubtaskRow>
                      );
                    })}
                  </Reorder.Group>
                )}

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
                    className="flex-1 h-[38px] px-4 rounded-full bg-[#FAF6F0] border border-[rgba(31,28,24,0.08)] text-[13px] text-[#1F1C18] placeholder:text-[#9A9084] focus:outline-none focus:border-[#1F1C18]"
                  />
                  <button
                    type="submit"
                    disabled={submitting || !newTaskTitle.trim()}
                    className="h-[38px] px-4 rounded-full bg-[#1F1C18] text-white text-[12.5px] font-medium disabled:opacity-45 cursor-pointer"
                  >
                    {submitting ? "..." : "添加"}
                  </button>
                </form>
              </section>

              {/* Context Log Timeline */}
              <section>
                <h3 className="text-[12.5px] font-semibold text-[#635B52] mb-3">
                  脉络时间线 · Context Log
                </h3>
                <div className="space-y-3.5 border-l-2 border-[#EFECE6] pl-4 ml-1.5">
                  {matterLogs.length === 0 ? (
                    <div className="text-[13px] text-[#9A9084]">
                      暂无脉络记录
                    </div>
                  ) : (
                    matterLogs.map((log) => (
                      <div key={log.id} className="relative">
                        <span
                          className="absolute -left-[21px] top-1.5 w-2 h-2 rounded-full"
                          style={{ background: mc.color }}
                        />
                        <div className="tabular text-[11.5px] text-[#9A9084]">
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
