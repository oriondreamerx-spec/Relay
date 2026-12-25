"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { History, LogOut, RefreshCw, WifiOff } from "lucide-react";
import type {
  StreamApiResponse,
  Task,
  WorkspaceSnapshot,
} from "@/types/relay";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import { formatTimeHM, isSameDayInTimezone } from "@/lib/date";
import {
  getCountdownText,
  getDefaultLightMood,
  type LightMood,
} from "@/lib/morandi";
import { OverviewView } from "@/components/views/OverviewView";
import { WaitingView } from "@/components/views/WaitingView";
import { MattersView } from "@/components/views/MattersView";
import { PeopleView } from "@/components/views/PeopleView";
import { MatterDrawer } from "@/components/modals/MatterDrawer";
import { ReviewModal } from "@/components/modals/ReviewModal";
import { EventHistoryDrawer } from "@/components/modals/EventHistoryDrawer";
import {
  DynamicIsland,
  type ExternalIslandResult,
  type PingIslandRequest,
} from "@/components/island/DynamicIsland";
import { MobileCopilot } from "@/components/mobile/MobileCopilot";

type ActiveView = "overview" | "waiting" | "matters" | "people";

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

const LIGHT_MOODS: Array<{ id: LightMood; label: string }> = [
  { id: "morning", label: "晨曦" },
  { id: "afternoon", label: "午后" },
  { id: "evening", label: "傍晚" },
];

export function RelayWorkbench() {
  const router = useRouter();
  const [data, setData] = useState<WorkspaceSnapshot>(EMPTY_SNAPSHOT);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [activeView, setActiveView] = useState<ActiveView>("overview");
  const [overviewMode, setOverviewMode] = useState<"all" | "today">("all");
  const [lightMood, setLightMood] = useState<LightMood>("morning");
  const [isOffline, setIsOffline] = useState(false);

  // Drawers & Modals
  const [openDrawerMatterId, setOpenDrawerMatterId] = useState<string | null>(
    null
  );
  const [reviewOpen, setReviewOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);

  // Dynamic Island external triggers
  const [pingRequest, setPingRequest] = useState<PingIslandRequest | null>(null);
  const [externalResult, setExternalResult] =
    useState<ExternalIslandResult | null>(null);
  const islandReqSeq = useRef(0);

  // Warm card highlight pulse
  const [flashingCards, setFlashingCards] = useState<Set<string>>(
    () => new Set()
  );
  const flashTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(
    new Map()
  );

  // Mini pill toast
  const [miniToast, setMiniToast] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const notify = useCallback((msg: string) => {
    setMiniToast(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setMiniToast(null), 2400);
  }, []);

  const flashCards = useCallback((domIds: string[]) => {
    if (domIds.length === 0) return;
    setFlashingCards((prev) => {
      const next = new Set(prev);
      for (const id of domIds) next.add(id);
      return next;
    });
    for (const id of domIds) {
      const prevTimer = flashTimersRef.current.get(id);
      if (prevTimer) clearTimeout(prevTimer);
      const t = setTimeout(() => {
        flashTimersRef.current.delete(id);
        setFlashingCards((prev) => {
          if (!prev.has(id)) return prev;
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
      }, 1350);
      flashTimersRef.current.set(id, t);
    }
  }, []);

  const triggerIslandResult = useCallback(
    (summary: string, eventId?: string) => {
      islandReqSeq.current += 1;
      setExternalResult({
        summary,
        eventId,
        requestId: islandReqSeq.current,
      });
    },
    []
  );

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

  // Initial load + Light mood persistence + Online/Offline listeners
  useEffect(() => {
    let initialMood: LightMood = getDefaultLightMood();
    try {
      const saved = localStorage.getItem("relay-light-mood");
      if (saved === "morning" || saved === "afternoon" || saved === "evening") {
        initialMood = saved;
      }
    } catch {
      // ignore storage errors
    }
    setLightMood(initialMood);
    document.documentElement.setAttribute("data-light", initialMood);
    document.documentElement.setAttribute("data-theme", "light");

    setIsOffline(typeof navigator !== "undefined" ? !navigator.onLine : false);

    const onOnline = () => {
      setIsOffline(false);
      void fetchWorkspace();
    };
    const onOffline = () => setIsOffline(true);

    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    void fetchWorkspace();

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
        void fetchWorkspace();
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

  // Keyboard shortcuts: F toggles 全局总览 / 仅看今日, 1/2/3/4 switches views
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

      if (e.key.toLowerCase() === "f" && activeView === "overview") {
        setOverviewMode((m) => (m === "all" ? "today" : "all"));
      } else if (e.key === "1") setActiveView("overview");
      else if (e.key === "2") setActiveView("waiting");
      else if (e.key === "3") setActiveView("matters");
      else if (e.key === "4") setActiveView("people");
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeView]);

  function handleSelectMood(mood: LightMood) {
    setLightMood(mood);
    document.documentElement.setAttribute("data-light", mood);
    try {
      localStorage.setItem("relay-light-mood", mood);
    } catch {
      // ignore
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
      flashCards(["card-today-ring"]);
      triggerIslandResult(
        nextStatus === "done"
          ? `已完成「${task.title}」`
          : `已恢复「${task.title}」`
      );
    } catch {
      notify("网络异常");
    }
  }

  async function handleToggleFocus(task: Task) {
    const nextFocus = !task.is_today_focus;
    try {
      const res = await fetch(`/api/tasks/${task.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ is_today_focus: nextFocus }),
      });
      if (!res.ok) {
        notify("更新焦点失败");
        return;
      }
      await fetchWorkspace();
      flashCards(["card-today-focus"]);
      notify(nextFocus ? "已置顶至今日焦点" : "已移出今日焦点");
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
      flashCards(["card-today-focus", "card-waiting-preview"]);
      triggerIslandResult(`「${task.title}」已转入今日焦点`);
    } catch {
      notify("网络异常");
    }
  }

  async function handleAddSubtask(matterId: string, title: string) {
    try {
      const res = await fetch("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ matter_id: matterId, title }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        notify(json.error || "添加子任务失败");
        return;
      }
      await fetchWorkspace();
      flashCards([`matter-card-${matterId}`]);
      triggerIslandResult(`已新增子任务「${title}」`);
    } catch {
      notify("网络异常");
    }
  }

  async function handleCreateMatter(title: string, templateId?: string) {
    try {
      const res = await fetch("/api/matters", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, template_id: templateId }),
      });
      const json = (await res.json()) as {
        created_tasks_count?: number;
        error?: string;
      };
      if (!res.ok) {
        notify(json.error || "创建事项失败");
        return;
      }
      await fetchWorkspace();
      const extra =
        json.created_tasks_count && json.created_tasks_count > 0
          ? `（已展开 ${json.created_tasks_count} 项 SOP 步骤）`
          : "";
      triggerIslandResult(`已创建事项「${title}」${extra}`);
    } catch {
      notify("网络异常");
    }
  }

  const handleOpenPing = useCallback((task: Task, personName: string) => {
    islandReqSeq.current += 1;
    setPingRequest({
      task,
      personName,
      requestId: islandReqSeq.current,
    });
  }, []);

  const handleStreamSuccess = useCallback(
    async (res: StreamApiResponse) => {
      await fetchWorkspace();
      const toFlash: string[] = ["card-today-ring"];
      const views = res.affected_views ?? [];
      if (views.includes("today") || views.length === 0) {
        toFlash.push("card-today-focus");
      }
      if (views.includes("waiting")) {
        toFlash.push("card-waiting-preview");
      }
      flashCards(toFlash);
    },
    [fetchWorkspace, flashCards]
  );

  const handleUndoEvent = useCallback(
    async (eventId: string) => {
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
        notify(json.reverted_summary || "已完整回滚上次变更");
      } catch {
        notify("网络异常，撤销失败");
      }
    },
    [fetchWorkspace, notify]
  );

  // Derived metrics for header & Dynamic Island
  const todayTasks = data.tasks.filter((t) => {
    if (t.status === "archived" || t.status === "waiting") return false;
    return (
      t.is_today_focus ||
      isSameDayInTimezone(t.due_time, data.serverDate, data.timezone) ||
      (t.status === "done" &&
        isSameDayInTimezone(t.completed_at, data.serverDate, data.timezone))
    );
  });
  const todayDone = todayTasks.filter((t) => t.status === "done").length;
  const todayTotal = todayTasks.length;

  const waitingCount = data.tasks.filter((t) => t.status === "waiting").length;

  const nextScheduled = todayTasks
    .filter((t) => t.status !== "done" && (t.due_time || t.due_time_label))
    .sort((a, b) => (a.due_time || "").localeCompare(b.due_time || ""))[0];

  const nextScheduledLabel = nextScheduled
    ? (() => {
        const timeStr =
          nextScheduled.due_time_label ||
          formatTimeHM(nextScheduled.due_time, data.timezone);
        const cd = getCountdownText(nextScheduled.due_time);
        return `${timeStr} ${nextScheduled.title}${cd ? ` · ${cd}` : ""}`;
      })()
    : null;

  const drawerMatter = openDrawerMatterId
    ? data.matters.find((m) => m.id === openDrawerMatterId) ?? null
    : null;

  const navItems: Array<{
    id: ActiveView;
    label: string;
    badge?: number;
  }> = [
    { id: "overview", label: "全局总览" },
    { id: "waiting", label: "等待雷达", badge: waitingCount },
    { id: "matters", label: "事项脉络" },
    { id: "people", label: "协作人" },
  ];

  return (
    <>
      {/* Offline Banner */}
      {isOffline && (
        <div className="fixed top-0 inset-x-0 z-[80] h-[28px] px-4 flex items-center justify-center gap-2 text-[11.5px] bg-[#FCEEEB] border-b border-[#C65D4B]/30 text-[#C65D4B]">
          <WifiOff size={12} strokeWidth={1.6} />
          <span>当前网络已断开，恢复连接后将自动同步</span>
        </div>
      )}

      {/* Mobile PWA Copilot (< 768px) */}
      <div className="md:hidden">
        <MobileCopilot
          tasks={data.tasks}
          matters={data.matters}
          people={data.people}
          streamEvents={data.streamEvents}
          serverDate={data.serverDate}
          timezone={data.timezone}
          isOffline={isOffline}
          onToggleDone={handleToggleDone}
          onOpenPing={handleOpenPing}
          onReceiveProgress={handleReceiveProgress}
          onStreamSuccess={handleStreamSuccess}
          onUndoEvent={handleUndoEvent}
          onNotify={notify}
        />
      </div>

      {/* Desktop Morning Journal Pro (>= 768px) */}
      <div className="hidden md:block relative min-h-screen pb-36">
        {/* Background Ambient Sunlight + Paper Grain */}
        <div className="ambient-sunlight" />
        <div className="paper-grain" />

        {/* Sticky Top Header */}
        <header className="sticky top-0 z-30 border-b border-[rgba(31,29,26,0.05)] bg-[#FAF8F4]/78 backdrop-blur-xl">
          <div className="max-w-[1160px] mx-auto px-5 sm:px-8 h-[64px] flex items-center justify-between gap-3">
            {/* Brand + Pill Navigation */}
            <div className="flex items-center gap-5 min-w-0">
              <button
                type="button"
                onClick={() => setActiveView("overview")}
                className="flex items-center gap-2.5 shrink-0 group cursor-pointer"
              >
                <div className="w-8 h-8 rounded-[10px] bg-[#1F1D1A] text-[#FAF8F4] flex items-center justify-center shadow-sm group-hover:scale-105 transition-transform">
                  <svg
                    width="15"
                    height="15"
                    viewBox="0 0 16 16"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                  >
                    <circle cx="8" cy="8" r="4.2" />
                    <path d="M8 1.8v1.8M8 12.4v1.8M1.8 8h1.8M12.4 8h1.8" />
                  </svg>
                </div>
                <div className="flex items-baseline gap-1.5">
                  <span className="font-serif-journal font-semibold text-[16px] tracking-tight text-[#1F1D1A]">
                    Relay
                  </span>
                  <span className="text-[11.5px] text-[#9E978E] hidden xl:inline">
                    晨光手账 Pro
                  </span>
                </div>
              </button>

              <nav className="flex items-center p-1 rounded-full bg-white/80 border border-[rgba(31,29,26,0.06)] shadow-2xs">
                {navItems.map((it) => {
                  const active = activeView === it.id;
                  return (
                    <button
                      key={it.id}
                      type="button"
                      onClick={() => setActiveView(it.id)}
                      className={`px-3.5 py-1.5 rounded-full text-[12.5px] transition-all flex items-center gap-1.5 shrink-0 cursor-pointer ${
                        active
                          ? "bg-[#1F1D1A] text-[#FAF8F4] font-medium"
                          : "text-[#68625B] hover:text-[#1F1D1A] hover:bg-[#FAF8F4]"
                      }`}
                    >
                      <span>{it.label}</span>
                      {it.badge !== undefined && it.badge > 0 && (
                        <span
                          className={`tabular text-[11px] px-1.5 rounded-full ${
                            active
                              ? "bg-white/20 text-white"
                              : "bg-[#FDF2EA] text-[#D9824C] font-semibold"
                          }`}
                        >
                          {it.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </nav>
            </div>

            {/* Right Controls */}
            <div className="flex items-center gap-2 shrink-0">
              {/* 3-Mood Natural Sunlight Switcher */}
              <div className="hidden lg:flex items-center p-0.5 rounded-full bg-white/80 border border-[rgba(31,29,26,0.06)] text-[12px]">
                {LIGHT_MOODS.map((m) => {
                  const active = lightMood === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => handleSelectMood(m.id)}
                      className={`px-2.5 py-1 rounded-full transition-all cursor-pointer ${
                        active
                          ? "bg-[#FAF8F4] text-[#1F1D1A] font-semibold shadow-2xs"
                          : "text-[#9E978E] hover:text-[#1F1D1A]"
                      }`}
                    >
                      {m.label}
                    </button>
                  );
                })}
              </div>

              {/* Focus Toggle [ 全局总览 | 仅看今日 F ] */}
              {activeView === "overview" && (
                <div className="flex items-center p-0.5 rounded-full bg-[#EFECE5] text-[12px]">
                  <button
                    type="button"
                    onClick={() => setOverviewMode("all")}
                    className={`px-2.5 sm:px-3 py-1 rounded-full transition-all cursor-pointer ${
                      overviewMode === "all"
                        ? "bg-white text-[#1F1D1A] font-semibold shadow-2xs"
                        : "text-[#68625B]"
                    }`}
                  >
                    全局总览
                  </button>
                  <button
                    type="button"
                    onClick={() => setOverviewMode("today")}
                    className={`px-2.5 sm:px-3 py-1 rounded-full transition-all cursor-pointer ${
                      overviewMode === "today"
                        ? "bg-white text-[#1F1D1A] font-semibold shadow-2xs"
                        : "text-[#68625B]"
                    }`}
                  >
                    仅看今日{" "}
                    <span className="tabular text-[10px] opacity-55 hidden sm:inline">
                      F
                    </span>
                  </button>
                </div>
              )}

              {/* 周报沉淀 */}
              <button
                type="button"
                onClick={() => setReviewOpen(true)}
                className="h-[34px] px-3 rounded-full bg-white/85 hover:bg-white border border-[rgba(31,29,26,0.07)] text-[12px] font-medium text-[#4E4A45] hover:text-[#1F1D1A] flex items-center gap-1.5 transition-all cursor-pointer"
              >
                <svg
                  width="13"
                  height="13"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M3.5 2h6.5l2.5 2.5V14H3.5V2z" />
                  <line x1="5.5" y1="8" x2="10.5" y2="8" />
                  <line x1="5.5" y1="11" x2="8.5" y2="11" />
                </svg>
                <span>周报沉淀</span>
              </button>

              {/* 操作日志 & 锁定退出 */}
              <button
                type="button"
                onClick={() => setHistoryOpen(true)}
                title="调度日志与撤销历史"
                className="w-[34px] h-[34px] rounded-full bg-white/80 hover:bg-white border border-[rgba(31,29,26,0.07)] text-[#68625B] hover:text-[#1F1D1A] flex items-center justify-center transition-colors cursor-pointer"
              >
                <History size={14} strokeWidth={1.6} />
              </button>
              <button
                type="button"
                onClick={() => void handleLogout()}
                title="锁定退出"
                className="w-[34px] h-[34px] rounded-full bg-white/80 hover:bg-white border border-[rgba(31,29,26,0.07)] text-[#68625B] hover:text-[#1F1D1A] flex items-center justify-center transition-colors cursor-pointer"
              >
                <LogOut size={14} strokeWidth={1.6} />
              </button>
            </div>
          </div>
        </header>

        {/* Main Workspace Container */}
        <main className="relative z-10 max-w-[1160px] mx-auto px-5 sm:px-8 pt-8 sm:pt-10">
          {loading ? (
            <div className="py-28 flex flex-col items-center justify-center gap-3 text-[13.5px] text-[#9E978E]">
              <span className="gemini-orb !w-5 !h-5" />
              <span>正在展开晨光手账…</span>
            </div>
          ) : loadError ? (
            <div className="pebble-card p-10 max-w-md mx-auto mt-16 text-center space-y-4">
              <p className="text-[13.5px] text-[#C65D4B]">{loadError}</p>
              <button
                type="button"
                onClick={() => void fetchWorkspace()}
                className="px-4 py-2 rounded-full bg-[#1F1D1A] text-white text-[12.5px] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw size={13} strokeWidth={1.6} />
                <span>重试连接</span>
              </button>
            </div>
          ) : activeView === "overview" ? (
            <OverviewView
              lightMood={lightMood}
              overviewMode={overviewMode}
              tasks={data.tasks}
              matters={data.matters}
              templates={data.templates}
              people={data.people}
              serverDate={data.serverDate}
              timezone={data.timezone}
              flashingCards={flashingCards}
              onToggleDone={handleToggleDone}
              onToggleFocus={handleToggleFocus}
              onOpenPing={handleOpenPing}
              onReceiveProgress={handleReceiveProgress}
              onOpenMatterDrawer={(id) => setOpenDrawerMatterId(id)}
              onSwitchToWaiting={() => setActiveView("waiting")}
              onFocusSuggested={async (count) => {
                await fetchWorkspace();
                flashCards(["card-today-focus", "card-today-ring"]);
                triggerIslandResult(`Neon 已为你选定 ${count} 项今日焦点`);
              }}
              onCreateMatter={handleCreateMatter}
              onNotify={notify}
            />
          ) : activeView === "waiting" ? (
            <WaitingView
              tasks={data.tasks}
              matters={data.matters}
              people={data.people}
              onOpenPing={handleOpenPing}
              onReceiveProgress={handleReceiveProgress}
            />
          ) : activeView === "matters" ? (
            <MattersView
              matters={data.matters}
              templates={data.templates}
              tasks={data.tasks}
              onOpenMatterDrawer={(id) => setOpenDrawerMatterId(id)}
              onToggleFocus={handleToggleFocus}
              onCreateMatter={handleCreateMatter}
            />
          ) : (
            <PeopleView
              people={data.people}
              tasks={data.tasks}
              matters={data.matters}
              contextLogs={data.contextLogs}
              timezone={data.timezone}
              onToggleDone={handleToggleDone}
              onOpenPing={handleOpenPing}
              onRefresh={fetchWorkspace}
              onNotify={notify}
            />
          )}
        </main>

        {/* Bottom 7-State Obsidian iPhone Dynamic Island */}
        <DynamicIsland
          todayDone={todayDone}
          todayTotal={todayTotal}
          waitingCount={waitingCount}
          nextScheduledLabel={nextScheduledLabel}
          isOffline={isOffline}
          pingRequest={pingRequest}
          externalResult={externalResult}
          onStreamSuccess={handleStreamSuccess}
          onUndoEvent={handleUndoEvent}
          onNotify={notify}
        />

        {/* Frosted Glass Matter Detail Slide-over Drawer */}
        <MatterDrawer
          matter={drawerMatter}
          tasks={data.tasks}
          people={data.people}
          contextLogs={data.contextLogs}
          timezone={data.timezone}
          onClose={() => setOpenDrawerMatterId(null)}
          onToggleDone={handleToggleDone}
          onToggleFocus={handleToggleFocus}
          onAddSubtask={handleAddSubtask}
          onRefresh={fetchWorkspace}
          onNotify={notify}
        />

        {/* Weekly Review Modal (Gemini Neon) */}
        <ReviewModal
          open={reviewOpen}
          templates={data.templates}
          serverDate={data.serverDate}
          onClose={() => setReviewOpen(false)}
          onNotify={notify}
        />

        {/* Event History & Undo Drawer */}
        <EventHistoryDrawer
          open={historyOpen}
          events={data.streamEvents}
          timezone={data.timezone}
          onClose={() => setHistoryOpen(false)}
          onUndoEvent={handleUndoEvent}
        />
      </div>

      {/* Floating Mini Pill Toast */}
      {miniToast && (
        <div className="fixed top-20 right-6 z-[70] px-4 py-2 rounded-full bg-[#1F1D1A] text-[#FAF8F4] text-[12px] shadow-xl">
          {miniToast}
        </div>
      )}
    </>
  );
}
