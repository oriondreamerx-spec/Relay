"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Clock,
  Radar,
  FolderKanban,
  Users,
  FileText,
  History,
  Moon,
  Sun,
  LogOut,
  LayoutGrid,
  WifiOff,
  RefreshCw,
} from "lucide-react";
import type {
  StreamApiResponse,
  Task,
  WorkspaceSnapshot,
} from "@/types/relay";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import { calcDaysSince, isSameDayInTimezone } from "@/lib/date";
import { TodayView } from "@/components/views/TodayView";
import { WaitingView } from "@/components/views/WaitingView";
import { MattersView } from "@/components/views/MattersView";
import { PeopleView } from "@/components/views/PeopleView";
import { OmniStreamBar } from "@/components/stream/OmniStreamBar";
import { PingModal } from "@/components/modals/PingModal";
import { ReviewModal } from "@/components/modals/ReviewModal";
import { EventHistoryDrawer } from "@/components/modals/EventHistoryDrawer";
import { MobileCopilot } from "@/components/mobile/MobileCopilot";

type ActiveView = "today" | "waiting" | "matters" | "people";

const EMPTY_SNAPSHOT: WorkspaceSnapshot = {
  tasks: [],
  matters: [],
  templates: [],
  people: [],
  contextLogs: [],
  streamEvents: [],
  serverDate: new Date().toISOString().slice(0, 10),
  timezone: "Asia/Shanghai",
};

export function RelayWorkbench() {
  const router = useRouter();
  const [data, setData] = useState<WorkspaceSnapshot>(EMPTY_SNAPSHOT);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeView, setActiveView] = useState<ActiveView>("today");
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const [isOffline, setIsOffline] = useState(false);

  // Modals & Drawers
  const [pingTask, setPingTask] = useState<Task | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);

  // Mini notification toast
  const [miniToast, setMiniToast] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Landing highlight for newly created / updated tasks
  const [highlightedTaskIds, setHighlightedTaskIds] = useState<Set<string>>(
    () => new Set()
  );
  const highlightTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(
    new Map()
  );

  const notify = useCallback((msg: string) => {
    setMiniToast(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setMiniToast(null), 3200);
  }, []);

  const fetchWorkspace = useCallback(async () => {
    try {
      const res = await fetch("/api/workspace", { cache: "no-store" });
      if (res.status === 401) {
        router.replace("/login");
        return;
      }
      const json = (await res.json()) as WorkspaceSnapshot & { error?: string };
      if (!res.ok) {
        setLoadError(json.error || "加载工作台失败");
      } else {
        setData(json);
        setLoadError(null);
      }
    } catch {
      setLoadError("网络连接失败，请检查网络或 Supabase 配置");
    } finally {
      setLoading(false);
    }
  }, [router]);

  // Initial load + theme sync + online/offline listeners
  useEffect(() => {
    const savedTheme =
      typeof window !== "undefined" ? localStorage.getItem("relay-theme") : null;
    if (savedTheme === "light" || savedTheme === "dark") {
      setTheme(savedTheme);
      document.documentElement.setAttribute("data-theme", savedTheme);
    }
    setIsOffline(typeof navigator !== "undefined" ? !navigator.onLine : false);

    const onOnline = () => {
      setIsOffline(false);
      fetchWorkspace();
    };
    const onOffline = () => setIsOffline(true);

    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    fetchWorkspace();

    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, [fetchWorkspace]);

  // Supabase Realtime cross-device sync
  useEffect(() => {
    const sb = getSupabaseBrowser();
    if (!sb) return;

    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleRefresh = () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        fetchWorkspace();
      }, 250);
    };

    const channel = sb
      .channel("relay-realtime-sync")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "tasks" },
        scheduleRefresh
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "matters" },
        scheduleRefresh
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "people" },
        scheduleRefresh
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "context_logs" },
        scheduleRefresh
      )
      .subscribe();

    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      sb.removeChannel(channel);
    };
  }, [fetchWorkspace]);

  // Keyboard shortcuts 1/2/3/4 for desktop views
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditing =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);
      if (isEditing || e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === "1") setActiveView("today");
      else if (e.key === "2") setActiveView("waiting");
      else if (e.key === "3") setActiveView("matters");
      else if (e.key === "4") setActiveView("people");
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  function toggleTheme() {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    document.documentElement.setAttribute("data-theme", next);
    try {
      localStorage.setItem("relay-theme", next);
    } catch {
      // ignore storage errors
    }
  }

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.replace("/login");
  }

  async function handleToggleDone(task: Task) {
    const nextStatus = task.status === "done" ? "todo" : "done";
    try {
      const res = await fetch(`/api/tasks/${task.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });
      if (!res.ok) {
        notify("更新任务状态失败");
        return;
      }
      await fetchWorkspace();
    } catch {
      notify("网络异常");
    }
  }

  async function handleToggleFocus(task: Task) {
    try {
      const res = await fetch(`/api/tasks/${task.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ is_today_focus: !task.is_today_focus }),
      });
      if (!res.ok) {
        notify("更新焦点失败");
        return;
      }
      await fetchWorkspace();
    } catch {
      notify("网络异常");
    }
  }

  async function handleReceiveProgress(task: Task) {
    try {
      const res = await fetch(`/api/tasks/${task.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "receive_progress" }),
      });
      if (!res.ok) {
        notify("操作失败");
        return;
      }
      await fetchWorkspace();
      notify(`「${task.title}」已转入我方待办并记录脉络`);
    } catch {
      notify("网络异常");
    }
  }

  async function handleStreamSuccess(res: StreamApiResponse) {
    await fetchWorkspace();
    if (res.affected_task_ids && res.affected_task_ids.length > 0) {
      const ids = res.affected_task_ids;
      setHighlightedTaskIds((prev) => {
        const next = new Set(prev);
        for (const id of ids) next.add(id);
        return next;
      });
      for (const id of ids) {
        const existing = highlightTimersRef.current.get(id);
        if (existing) clearTimeout(existing);
        const timer = setTimeout(() => {
          highlightTimersRef.current.delete(id);
          setHighlightedTaskIds((prev) => {
            if (!prev.has(id)) return prev;
            const next = new Set(prev);
            next.delete(id);
            return next;
          });
        }, 2200);
        highlightTimersRef.current.set(id, timer);
      }
    }
  }

  async function handleUndoEvent(eventId: string) {
    try {
      const res = await fetch(`/api/stream/${eventId}/undo`, {
        method: "POST",
      });
      const json = (await res.json()) as {
        reverted_summary?: string;
        error?: string;
      };
      if (!res.ok) {
        notify(json.error || "撤销失败");
        return;
      }
      await fetchWorkspace();
      notify(json.reverted_summary || "已撤销上次操作");
    } catch {
      notify("网络异常，撤销失败");
    }
  }

  // Sidebar badge counts
  const todayCount = data.tasks.filter((t) => {
    if (t.status === "done" || t.status === "archived") return false;
    if (isSameDayInTimezone(t.due_time, data.serverDate, data.timezone)) return true;
    if (t.is_today_focus) return true;
    if (t.status === "waiting") {
      const d = calcDaysSince(t.waiting_since || t.first_seen_date);
      if (d >= 2 || (t.follow_up_date && t.follow_up_date <= data.serverDate)) {
        return true;
      }
    }
    return false;
  }).length;
  const waitingCount = data.tasks.filter((t) => t.status === "waiting").length;
  const mattersCount = data.matters.length;
  const peopleCount = data.people.length;

  const navItems: Array<{
    id: ActiveView;
    label: string;
    shortcut: string;
    count: number;
    warn?: boolean;
    icon: typeof Clock;
  }> = [
    { id: "today", label: "今日作战台", shortcut: "1", count: todayCount, icon: Clock },
    {
      id: "waiting",
      label: "等待雷达",
      shortcut: "2",
      count: waitingCount,
      warn: waitingCount > 0,
      icon: Radar,
    },
    { id: "matters", label: "事项脉络", shortcut: "3", count: mattersCount, icon: FolderKanban },
    { id: "people", label: "协作人", shortcut: "4", count: peopleCount, icon: Users },
  ];

  return (
    <>
      {/* Offline Banner */}
      {isOffline && (
        <div
          className="fixed top-0 inset-x-0 z-[80] h-[28px] px-4 flex items-center justify-center gap-2 text-[11.5px] border-b"
          style={{
            backgroundColor: "var(--status-danger-bg)",
            borderColor: "var(--status-danger)",
            color: "var(--status-danger)",
          }}
        >
          <WifiOff size={12} strokeWidth={1.5} />
          <span>当前网络已断开，恢复连接后将自动同步</span>
        </div>
      )}

      {/* Mobile PWA Copilot (< 768px) */}
      <div className="md:hidden h-dvh">
        <MobileCopilot
          tasks={data.tasks}
          matters={data.matters}
          people={data.people}
          streamEvents={data.streamEvents}
          serverDate={data.serverDate}
          timezone={data.timezone}
          onToggleDone={handleToggleDone}
          onOpenPing={(t) => setPingTask(t)}
          onReceiveProgress={handleReceiveProgress}
          onStreamSuccess={handleStreamSuccess}
          onUndoEvent={handleUndoEvent}
          onNotify={notify}
        />
      </div>

      {/* Desktop Four-View Workbench (>= 768px) */}
      <div className="hidden md:flex h-dvh overflow-hidden">
        {/* Left Narrow Sidebar */}
        <aside
          className="w-[220px] shrink-0 border-r flex flex-col justify-between h-full"
          style={{
            backgroundColor: "var(--bg-sidebar)",
            borderColor: "var(--border-subtle)",
          }}
        >
          <div>
            {/* Brand & Date */}
            <div
              className="h-[46px] px-3.5 border-b flex items-center justify-between"
              style={{ borderColor: "var(--border-subtle)" }}
            >
              <div className="flex items-center gap-2">
                <LayoutGrid size={14} strokeWidth={1.5} />
                <span className="font-semibold text-[13.5px] tracking-tight">
                  Relay
                </span>
              </div>
              <span
                className="mono text-[11px]"
                style={{ color: "var(--text-muted)" }}
              >
                {data.serverDate.slice(5)}
              </span>
            </div>

            {/* Primary Nav */}
            <nav className="p-2 space-y-0.5">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = activeView === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => setActiveView(item.id)}
                    className="w-full h-[32px] px-2.5 rounded-[5px] flex items-center justify-between text-[12.5px] transition-colors cursor-pointer"
                    style={{
                      backgroundColor: active ? "var(--bg-active)" : "transparent",
                      color: active
                        ? "var(--text-primary)"
                        : "var(--text-secondary)",
                      fontWeight: active ? 500 : 400,
                    }}
                  >
                    <span className="flex items-center gap-2">
                      <Icon size={14} strokeWidth={1.5} />
                      <span>{item.label}</span>
                    </span>
                    <span
                      className="mono text-[11px] px-1.5 py-0.5 rounded-[3px]"
                      style={
                        item.warn
                          ? {
                              color: "var(--status-warn)",
                              backgroundColor: "var(--status-warn-bg)",
                            }
                          : { color: "var(--text-muted)" }
                      }
                    >
                      {item.count}
                    </span>
                  </button>
                );
              })}
            </nav>

            {/* Secondary Actions */}
            <div
              className="px-2 pt-3 mt-2 border-t space-y-0.5"
              style={{ borderColor: "var(--border-subtle)" }}
            >
              <button
                onClick={() => setReviewOpen(true)}
                className="w-full h-[30px] px-2.5 rounded-[5px] flex items-center justify-between btn-ghost text-[12.5px] cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <FileText size={14} strokeWidth={1.5} />
                  <span>周报与模板</span>
                </span>
                <span className="mono text-[10px]" style={{ color: "var(--text-muted)" }}>
                  Neon
                </span>
              </button>
              <button
                onClick={() => setHistoryOpen(true)}
                className="w-full h-[30px] px-2.5 rounded-[5px] flex items-center justify-between btn-ghost text-[12.5px] cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <History size={14} strokeWidth={1.5} />
                  <span>操作日志</span>
                </span>
                <span className="mono text-[10px]" style={{ color: "var(--text-muted)" }}>
                  {data.streamEvents.length}
                </span>
              </button>
            </div>
          </div>

          {/* Footer controls */}
          <div
            className="p-2.5 border-t space-y-1"
            style={{ borderColor: "var(--border-subtle)" }}
          >
            <button
              onClick={toggleTheme}
              className="w-full h-[28px] px-2.5 rounded-[5px] flex items-center justify-between btn-ghost text-[11.5px] cursor-pointer"
            >
              <span className="flex items-center gap-2">
                {theme === "dark" ? (
                  <Moon size={13} strokeWidth={1.5} />
                ) : (
                  <Sun size={13} strokeWidth={1.5} />
                )}
                <span>{theme === "dark" ? "深色石墨" : "纸张浅色"}</span>
              </span>
              <span className="mono text-[10px]" style={{ color: "var(--text-muted)" }}>
                {theme === "dark" ? "Dark" : "Light"}
              </span>
            </button>

            <button
              onClick={handleLogout}
              className="w-full h-[28px] px-2.5 rounded-[5px] flex items-center gap-2 btn-ghost text-[11.5px] cursor-pointer"
            >
              <LogOut size={13} strokeWidth={1.5} />
              <span>锁定退出</span>
            </button>
          </div>
        </aside>

        {/* Main Workspace + Omni-Stream */}
        <main
          className="flex-1 min-w-0 h-full flex flex-col overflow-hidden"
          style={{ backgroundColor: "var(--bg-canvas)" }}
        >
          <div className="flex-1 min-h-0 overflow-hidden">
            {loading ? (
              <div
                className="h-full flex items-center justify-center text-[12.5px]"
                style={{ color: "var(--text-muted)" }}
              >
                正在加载 Relay 工作台...
              </div>
            ) : loadError ? (
              <div className="h-full flex flex-col items-center justify-center gap-3 p-6 text-center">
                <p
                  className="text-[13px] max-w-md"
                  style={{ color: "var(--status-danger)" }}
                >
                  {loadError}
                </p>
                <button
                  onClick={fetchWorkspace}
                  className="btn-outline px-3 py-1.5 rounded-[4px] text-[12px] flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw size={12} strokeWidth={1.5} />
                  <span>重试连接</span>
                </button>
              </div>
            ) : activeView === "today" ? (
              <TodayView
                tasks={data.tasks}
                matters={data.matters}
                people={data.people}
                serverDate={data.serverDate}
                timezone={data.timezone}
                highlightedTaskIds={highlightedTaskIds}
                onToggleDone={handleToggleDone}
                onToggleFocus={handleToggleFocus}
                onOpenPing={(t) => setPingTask(t)}
                onReceiveProgress={handleReceiveProgress}
                onFocusSuggested={fetchWorkspace}
                onNotify={notify}
              />
            ) : activeView === "waiting" ? (
              <WaitingView
                tasks={data.tasks}
                matters={data.matters}
                people={data.people}
                highlightedTaskIds={highlightedTaskIds}
                onOpenPing={(t) => setPingTask(t)}
                onReceiveProgress={handleReceiveProgress}
              />
            ) : activeView === "matters" ? (
              <MattersView
                matters={data.matters}
                templates={data.templates}
                tasks={data.tasks}
                people={data.people}
                contextLogs={data.contextLogs}
                timezone={data.timezone}
                onToggleDone={handleToggleDone}
                onToggleFocus={handleToggleFocus}
                onRefresh={fetchWorkspace}
                onNotify={notify}
              />
            ) : (
              <PeopleView
                people={data.people}
                tasks={data.tasks}
                matters={data.matters}
                contextLogs={data.contextLogs}
                timezone={data.timezone}
                onToggleDone={handleToggleDone}
                onOpenPing={(t) => setPingTask(t)}
                onReceiveProgress={handleReceiveProgress}
                onRefresh={fetchWorkspace}
                onNotify={notify}
              />
            )}
          </div>

          <OmniStreamBar
            onSuccess={handleStreamSuccess}
            onUndoEvent={handleUndoEvent}
            onNotify={notify}
          />
        </main>
      </div>

      {/* Shared Modals & Drawers */}
      <PingModal
        task={pingTask}
        onClose={() => setPingTask(null)}
        onNotify={notify}
      />

      <ReviewModal
        open={reviewOpen}
        templates={data.templates}
        serverDate={data.serverDate}
        onClose={() => setReviewOpen(false)}
        onRefresh={fetchWorkspace}
        onNotify={notify}
      />

      <EventHistoryDrawer
        open={historyOpen}
        events={data.streamEvents}
        timezone={data.timezone}
        onClose={() => setHistoryOpen(false)}
        onUndoEvent={handleUndoEvent}
      />

      {/* Mini Toast */}
      {miniToast && (
        <div
          className="fixed top-4 right-4 z-[90] px-3 py-1.5 rounded-[5px] border text-[12px]"
          style={{
            backgroundColor: "var(--bg-elevated)",
            borderColor: "var(--border-strong)",
            color: "var(--text-primary)",
          }}
        >
          {miniToast}
        </div>
      )}
    </>
  );
}
