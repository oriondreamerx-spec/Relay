"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { History, Keyboard, LogOut, RefreshCw, WifiOff } from "lucide-react";
import type {
  Matter,
  StreamApiResponse,
  Task,
  WorkspaceSnapshot,
} from "@/types/relay";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import {
  BEIJING_TIMEZONE,
  calcDaysSince,
  formatTimeHM,
  getBeijingDateStr,
  isSameDayInTimezone,
} from "@/lib/date";
import { DawnLogo } from "@/components/brand/DawnLogo";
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
import { ShortcutSettingsModal } from "@/components/modals/ShortcutSettingsModal";
import {
  DEFAULT_SHORTCUT_SETTINGS,
  loadShortcutSettings,
  saveShortcutSettings,
  type ShortcutSettings,
} from "@/lib/shortcuts";
import {
  DynamicIsland,
  type DynamicIslandContext,
  type ExternalIslandResult,
  type PingIslandRequest,
} from "@/components/island/DynamicIsland";
import { MobileCopilot } from "@/components/mobile/MobileCopilot";
import { PetProvider } from "@/components/pet/PetContext";
import type { PetCelebratePayload } from "@/components/pet/types";

type ActiveView = "overview" | "waiting" | "matters" | "people";

const EMPTY_SNAPSHOT: WorkspaceSnapshot = {
  tasks: [],
  matters: [],
  templates: [],
  people: [],
  contextLogs: [],
  streamEvents: [],
  serverDate: getBeijingDateStr(),
  timezone: BEIJING_TIMEZONE,
};

const LIGHT_MOOD_LABELS: Record<LightMood, string> = {
  morning: "晨曦",
  afternoon: "午后",
  evening: "傍晚",
};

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
  const [expandArchivedSignal, setExpandArchivedSignal] = useState(0);
  const [selectedPersonId, setSelectedPersonId] = useState<string | null>(null);
  const [streamEventCount, setStreamEventCount] = useState<number>(0);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [shortcutSettings, setShortcutSettings] = useState<ShortcutSettings>(
    DEFAULT_SHORTCUT_SETTINGS
  );

  useEffect(() => {
    setShortcutSettings(loadShortcutSettings());
  }, []);

  const handleShortcutSettingsChange = useCallback((next: ShortcutSettings) => {
    setShortcutSettings(next);
    saveShortcutSettings(next);
  }, []);

  // Dynamic Island external triggers
  const [pingRequest, setPingRequest] = useState<PingIslandRequest | null>(null);
  const [externalResult, setExternalResult] =
    useState<ExternalIslandResult | null>(null);
  const islandReqSeq = useRef(0);

  // Pet celebrate trigger (on task completion)
  const [petCelebrate, setPetCelebrate] = useState<{
    seq: number;
    payload: PetCelebratePayload;
  } | null>(null);
  const petCelebrateSeq = useRef(0);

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
    const isError = /失败|超时|异常|错误/.test(msg);
    toastTimerRef.current = setTimeout(
      () => setMiniToast(null),
      isError ? 4500 : 2400
    );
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
    (summary: string, eventId?: string, onUndo?: () => Promise<void>) => {
      islandReqSeq.current += 1;
      setExternalResult({
        summary,
        eventId,
        onUndo,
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
        const remoteCount =
          typeof json.streamEventCount === "number"
            ? json.streamEventCount
            : (json.streamEvents?.length ?? 0);
        setStreamEventCount((prev) => Math.max(prev, remoteCount));
        setLoadError(null);
      }
    } catch {
      setLoadError("网络连接失败，请检查网络或 Supabase 配置");
    } finally {
      setLoading(false);
    }
  }, [router]);

  // Initial load + Auto Beijing-time sunlight sync + Online/Offline listeners
  useEffect(() => {
    const syncLightMood = () => {
      const nextMood = getDefaultLightMood();
      setLightMood(nextMood);
      document.documentElement.setAttribute("data-light", nextMood);
      document.documentElement.setAttribute("data-theme", "light");
    };

    syncLightMood();
    const moodTimer = setInterval(syncLightMood, 60_000);
    const onVisibility = () => {
      if (document.visibilityState === "visible") syncLightMood();
    };
    document.addEventListener("visibilitychange", onVisibility);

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
      clearInterval(moodTimer);
      document.removeEventListener("visibilitychange", onVisibility);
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
      if (nextStatus === "done") {
        // Tiered Morning Snack reward:
        // - Completing all remaining tasks of a Matter: +5 snacks
        // - Completing waiting > 3d or stagnant > 3d task: +3 luxury snacks
        // - Normal task completion: +1 snack
        let snackAmount = 1;
        let tier: "normal" | "luxury" | "matter" = "normal";
        let reason = "完成任务";
        let celebrateTitle = task.title;

        if (task.matter_id) {
          const siblingTasks = data.tasks.filter(
            (t) => t.matter_id === task.matter_id && t.status !== "archived"
          );
          const remainingOpen = siblingTasks.filter(
            (t) => t.id !== task.id && t.status !== "done"
          );
          if (siblingTasks.length > 0 && remainingOpen.length === 0) {
            snackAmount = 5;
            tier = "matter";
            reason = "完结整个事项";
            const matterObj = data.matters.find((m) => m.id === task.matter_id);
            if (matterObj?.title) celebrateTitle = matterObj.title;
          }
        }

        if (tier === "normal") {
          const waitDays =
            task.status === "waiting"
              ? calcDaysSince(task.waiting_since || task.first_seen_date)
              : 0;
          const stagnantDays = calcDaysSince(task.first_seen_date);
          if (waitDays > 3 || stagnantDays > 3) {
            snackAmount = 3;
            tier = "luxury";
            reason = "清掉超期/滞留旧账";
          }
        }

        petCelebrateSeq.current += 1;
        setPetCelebrate({
          seq: petCelebrateSeq.current,
          payload: {
            taskTitle: celebrateTitle,
            side: "left",
            snackAmount,
            tier,
            reason,
          },
        });
      }
      flashCards(["card-today-focus"]);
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

  const handleRestoreMatter = useCallback(
    async (matter: Matter, options?: { silentResult?: boolean }) => {
      try {
        const res = await fetch(`/api/matters/${matter.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: "active" }),
        });
        const json = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) {
          notify(json.error || "恢复事项失败");
          return;
        }
        await fetchWorkspace();
        flashCards([`matter-card-${matter.id}`]);
        if (options?.silentResult) {
          notify(`已恢复事项「${matter.title}」`);
        } else {
          triggerIslandResult(`已恢复事项「${matter.title}」`);
        }
      } catch {
        notify("网络异常，恢复事项失败");
      }
    },
    [fetchWorkspace, flashCards, notify, triggerIslandResult]
  );

  const handleArchiveMatter = useCallback(
    async (matter: Matter) => {
      try {
        const res = await fetch(`/api/matters/${matter.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: "archived" }),
        });
        const json = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) {
          notify(json.error || "归档事项失败");
          return;
        }
        setOpenDrawerMatterId((curr) => (curr === matter.id ? null : curr));
        await fetchWorkspace();
        triggerIslandResult(`已归档事项「${matter.title}」`, undefined, () =>
          handleRestoreMatter(matter, { silentResult: true })
        );
      } catch {
        notify("网络异常，归档事项失败");
      }
    },
    [fetchWorkspace, handleRestoreMatter, notify, triggerIslandResult]
  );

  const handleOpenArchivedMatters = useCallback(() => {
    setActiveView("matters");
    setExpandArchivedSignal((n) => n + 1);
  }, []);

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
      setStreamEventCount((c) => c + 1);
      if (res.archived_matter_ids?.length) {
        const archivedSet = new Set(res.archived_matter_ids);
        setOpenDrawerMatterId((curr) =>
          curr && archivedSet.has(curr) ? null : curr
        );
      }
      await fetchWorkspace();
      const toFlash: string[] = [];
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

  const handleFocusSuggested = useCallback(
    async (count: number) => {
      await fetchWorkspace();
      flashCards(["card-today-focus"]);
      triggerIslandResult(`已为你选定 ${count} 项今日焦点`);
    },
    [fetchWorkspace, flashCards, triggerIslandResult]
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

  const selectedPerson =
    activeView === "people" && selectedPersonId
      ? data.people.find((p) => p.id === selectedPersonId) ?? null
      : null;

  const activeIslandContext: DynamicIslandContext | null = drawerMatter
    ? {
        type: "matter",
        id: drawerMatter.id,
        name: drawerMatter.title,
        status: drawerMatter.status,
      }
    : selectedPerson
      ? { type: "person", id: selectedPerson.id, name: selectedPerson.name }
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
    <PetProvider
      lightMood={lightMood}
      serverDate={data.serverDate}
      todayDone={todayDone}
      todayTotal={todayTotal}
      externalCelebrate={petCelebrate}
    >
      {/* Offline Banner */}
      {isOffline && (
        <div className="fixed top-0 inset-x-0 z-[80] h-[28px] px-4 flex items-center justify-center gap-2 text-[11.5px] bg-[#FBEFE9] border-b border-[#D46A43]/30 text-[#D46A43]">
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
        <header className="sticky top-0 z-30 border-b border-[rgba(31,28,24,0.06)] bg-[#FAF6F0]/80 backdrop-blur-xl">
          <div className="max-w-[1160px] mx-auto px-5 sm:px-8 h-[64px] flex items-center justify-between gap-3">
            {/* Brand + Pill Navigation */}
            <div className="flex items-center gap-5 min-w-0">
              <button
                type="button"
                onClick={() => setActiveView("overview")}
                className="flex items-center shrink-0 group cursor-pointer transition-transform hover:scale-[1.01]"
              >
                <DawnLogo variant="lockup" size={26} subtitle="晨光" />
              </button>

              <nav className="flex items-center p-1 rounded-full bg-white/80 border border-[rgba(31,28,24,0.06)] shadow-2xs">
                {navItems.map((it) => {
                  const active = activeView === it.id;
                  return (
                    <button
                      key={it.id}
                      type="button"
                      onClick={() => setActiveView(it.id)}
                      className={`px-3.5 py-1.5 rounded-full text-[12.5px] transition-all flex items-center gap-1.5 shrink-0 cursor-pointer ${
                        active
                          ? "bg-[#1F1C18] text-[#FAF6F0] font-medium"
                          : "text-[#635B52] hover:text-[#1F1C18] hover:bg-[#FAF6F0]"
                      }`}
                    >
                      <span>{it.label}</span>
                      {it.badge !== undefined && it.badge > 0 && (
                        <span
                          className={`tabular text-[11px] px-1.5 rounded-full ${
                            active
                              ? "bg-white/20 text-white"
                              : "bg-[#FDF4E6] text-[#E5A24B] font-semibold"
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
              {/* Auto Natural Sunlight Indicator (Beijing Time) */}
              <div
                title="随北京时间自动切换天光（05:00-12:00 晨曦 · 12:00-18:00 午后 · 18:00-05:00 傍晚）"
                className="hidden lg:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/75 border border-[rgba(31,28,24,0.06)] text-[12px] text-[#635B52] select-none"
              >
                <span
                  className="w-2 h-2 rounded-full"
                  style={{ backgroundColor: "var(--mood-accent)" }}
                />
                <span>{LIGHT_MOOD_LABELS[lightMood]}</span>
              </div>

              {/* Focus Toggle [ 全局总览 | 仅看今日 F ] */}
              {activeView === "overview" && (
                <div className="flex items-center p-0.5 rounded-full bg-[#EFECE5] text-[12px]">
                  <button
                    type="button"
                    onClick={() => setOverviewMode("all")}
                    className={`px-2.5 sm:px-3 py-1 rounded-full transition-all cursor-pointer ${
                      overviewMode === "all"
                        ? "bg-white text-[#1F1C18] font-semibold shadow-2xs"
                        : "text-[#635B52]"
                    }`}
                  >
                    全局总览
                  </button>
                  <button
                    type="button"
                    onClick={() => setOverviewMode("today")}
                    className={`px-2.5 sm:px-3 py-1 rounded-full transition-all cursor-pointer ${
                      overviewMode === "today"
                        ? "bg-white text-[#1F1C18] font-semibold shadow-2xs"
                        : "text-[#635B52]"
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
                className="h-[34px] px-3 rounded-full bg-white/85 hover:bg-white border border-[rgba(31,28,24,0.07)] text-[12px] font-medium text-[#4E4A45] hover:text-[#1F1C18] flex items-center gap-1.5 transition-all cursor-pointer"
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

              {/* 快捷设置、操作日志 & 锁定退出 */}
              <button
                type="button"
                onClick={() => setShortcutsOpen(true)}
                title="快捷设置（长按语音等）"
                className="w-[34px] h-[34px] rounded-full bg-white/80 hover:bg-white border border-[rgba(31,28,24,0.07)] text-[#635B52] hover:text-[#1F1C18] flex items-center justify-center transition-colors cursor-pointer"
              >
                <Keyboard size={14} strokeWidth={1.6} />
              </button>
              <button
                type="button"
                onClick={() => setHistoryOpen(true)}
                title="调度日志与撤销历史"
                className="w-[34px] h-[34px] rounded-full bg-white/80 hover:bg-white border border-[rgba(31,28,24,0.07)] text-[#635B52] hover:text-[#1F1C18] flex items-center justify-center transition-colors cursor-pointer"
              >
                <History size={14} strokeWidth={1.6} />
              </button>
              <button
                type="button"
                onClick={() => void handleLogout()}
                title="锁定退出"
                className="w-[34px] h-[34px] rounded-full bg-white/80 hover:bg-white border border-[rgba(31,28,24,0.07)] text-[#635B52] hover:text-[#1F1C18] flex items-center justify-center transition-colors cursor-pointer"
              >
                <LogOut size={14} strokeWidth={1.6} />
              </button>
            </div>
          </div>
        </header>

        {/* Main Workspace Container */}
        <main className="relative z-10 max-w-[1160px] mx-auto px-5 sm:px-8 pt-8 sm:pt-10">
          {loading ? (
            <div className="py-28 flex flex-col items-center justify-center gap-3 text-[13.5px] text-[#9A9084]">
              <span className="gemini-orb !w-5 !h-5" />
              <span>正在展开晨光手账…</span>
            </div>
          ) : loadError ? (
            <div className="pebble-card p-10 max-w-md mx-auto mt-16 text-center space-y-4">
              <p className="text-[13.5px] text-[#D46A43]">{loadError}</p>
              <button
                type="button"
                onClick={() => void fetchWorkspace()}
                className="px-4 py-2 rounded-full bg-[#1F1C18] text-white text-[12.5px] inline-flex items-center gap-1.5 cursor-pointer"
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
              onOpenArchivedMatters={handleOpenArchivedMatters}
              onSwitchToWaiting={() => setActiveView("waiting")}
              onFocusSuggested={handleFocusSuggested}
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
              serverDate={data.serverDate}
              timezone={data.timezone}
              expandArchivedSignal={expandArchivedSignal}
              onOpenMatterDrawer={(id) => setOpenDrawerMatterId(id)}
              onToggleFocus={handleToggleFocus}
              onCreateMatter={handleCreateMatter}
              onRestoreMatter={handleRestoreMatter}
            />
          ) : (
            <PeopleView
              people={data.people}
              tasks={data.tasks}
              matters={data.matters}
              contextLogs={data.contextLogs}
              timezone={data.timezone}
              selectedPersonId={selectedPersonId}
              onSelectPerson={setSelectedPersonId}
              onToggleDone={handleToggleDone}
              onOpenPing={handleOpenPing}
              onRefresh={fetchWorkspace}
              onNotify={notify}
            />
          )}
        </main>

        {/* Bottom 7-State Obsidian iPhone Dynamic Island */}
        <DynamicIsland
          tasks={data.tasks}
          serverDate={data.serverDate}
          timezone={data.timezone}
          streamEventCount={streamEventCount}
          activeContext={activeIslandContext}
          todayDone={todayDone}
          todayTotal={todayTotal}
          waitingCount={waitingCount}
          nextScheduledLabel={nextScheduledLabel}
          isOffline={isOffline}
          shortcutSettings={shortcutSettings}
          suspendVoiceShortcut={shortcutsOpen}
          pingRequest={pingRequest}
          externalResult={externalResult}
          onStreamSuccess={handleStreamSuccess}
          onFocusSuggested={handleFocusSuggested}
          onUndoEvent={handleUndoEvent}
          onNotify={notify}
        />

        {/* Frosted Glass Matter Detail Slide-over Drawer */}
        <MatterDrawer
          matter={drawerMatter}
          tasks={data.tasks}
          people={data.people}
          contextLogs={data.contextLogs}
          serverDate={data.serverDate}
          timezone={data.timezone}
          onClose={() => setOpenDrawerMatterId(null)}
          onToggleDone={handleToggleDone}
          onToggleFocus={handleToggleFocus}
          onAddSubtask={handleAddSubtask}
          onArchiveMatter={handleArchiveMatter}
          onRestoreMatter={handleRestoreMatter}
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

        {/* Shortcut Settings Modal */}
        <ShortcutSettingsModal
          open={shortcutsOpen}
          settings={shortcutSettings}
          onChange={handleShortcutSettingsChange}
          onClose={() => setShortcutsOpen(false)}
        />
      </div>

      {/* Floating Mini Pill Toast */}
      {miniToast && (
        <div className="fixed top-20 right-6 z-[70] max-w-[380px] px-4 py-2 rounded-2xl bg-[#1F1C18] text-[#FAF6F0] text-[12px] leading-snug shadow-xl">
          {miniToast}
        </div>
      )}
    </PetProvider>
  );
}
