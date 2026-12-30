"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Bell,
  BellOff,
  BookOpen,
  History,
  Keyboard,
  LogOut,
  RefreshCw,
  Settings,
  WifiOff,
} from "lucide-react";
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
import { ReminderSettingsModal } from "@/components/modals/ReminderSettingsModal";
import { SettingsDrawer } from "@/components/settings/SettingsDrawer";
import { SkillDrawer } from "@/components/skills/SkillDrawer";
import { useLocalBridge } from "@/hooks/useLocalBridge";
import type { AuthorizedSkill } from "@/types/skills";
import {
  DEFAULT_SHORTCUT_SETTINGS,
  loadShortcutSettings,
  saveShortcutSettings,
  type ShortcutSettings,
} from "@/lib/shortcuts";
import {
  DEFAULT_REMINDER_SETTINGS,
  computeUpcomingReminders,
  fireBrowserNotification,
  getBrowserNotifyStatus,
  hasBrowserReminderFired,
  isNativeNotifyAvailable,
  loadReminderSettings,
  markBrowserReminderFired,
  openNativeNotifySettings,
  requestBrowserNotifyPermission,
  requestNativeNotifyPermission,
  requestNativeNotifyStatus,
  saveReminderSettings,
  sendNativeTestReminder,
  syncNativeReminders,
  type NativeNotifyEvent,
  type NotifyPermissionStatus,
  type ReminderSettings,
} from "@/lib/reminders";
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

export function RelayWorkbench() {
  const router = useRouter();
  const [data, setData] = useState<WorkspaceSnapshot>(EMPTY_SNAPSHOT);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [activeView, setActiveView] = useState<ActiveView>("overview");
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
  const [remindersOpen, setRemindersOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<"models" | "account">("models");
  const [skillDrawerOpen, setSkillDrawerOpen] = useState(false);
  const [skillDrawerTab, setSkillDrawerTab] = useState<
    "run" | "import" | "diagnostics"
  >("run");
  const [skillDrawerSkillId, setSkillDrawerSkillId] = useState<string | null>(
    null
  );
  const [skillDroppedPaths, setSkillDroppedPaths] = useState<string[]>([]);
  const [authorizedSkills, setAuthorizedSkills] = useState<AuthorizedSkill[]>([]);
  const [shortcutSettings, setShortcutSettings] = useState<ShortcutSettings>(
    DEFAULT_SHORTCUT_SETTINGS
  );

  const localBridge = useLocalBridge(true);
  const showSkillEntry =
    (localBridge.connected && localBridge.authValid) ||
    authorizedSkills.length > 0 ||
    localBridge.isNativeInjected;
  const [reminderSettings, setReminderSettings] = useState<ReminderSettings>(
    DEFAULT_REMINDER_SETTINGS
  );
  const [isNativeNotifyApp, setIsNativeNotifyApp] = useState(false);
  const [notifyPermission, setNotifyPermission] =
    useState<NotifyPermissionStatus>("notDetermined");
  const [nativeSyncedCount, setNativeSyncedCount] = useState(0);
  const [reminderTestFeedback, setReminderTestFeedback] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [reminderNowMs, setReminderNowMs] = useState<number>(() => Date.now());
  const tasksRef = useRef<Task[]>(data.tasks);
  tasksRef.current = data.tasks;

  useEffect(() => {
    setShortcutSettings(loadShortcutSettings());
    setReminderSettings(loadReminderSettings());
  }, []);

  const handleShortcutSettingsChange = useCallback((next: ShortcutSettings) => {
    setShortcutSettings(next);
    saveShortcutSettings(next);
  }, []);

  const handleReminderSettingsChange = useCallback((next: ReminderSettings) => {
    setReminderSettings(next);
    saveReminderSettings(next);
    setReminderTestFeedback(null);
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

    // Load account-authorized skills (RLS-enforced, silent on failure)
    void fetch("/api/skills/authorized", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((json: { skills?: AuthorizedSkill[] } | null) => {
        if (json && Array.isArray(json.skills)) {
          setAuthorizedSkills(json.skills);
        }
      })
      .catch(() => {});

    return () => {
      clearInterval(moodTimer);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, [fetchWorkspace]);

  // Supabase Realtime cross-device sync (strictly tenant-filtered by user_id)
  useEffect(() => {
    const userId = data.userId;
    if (!userId) return;
    const sb = getSupabaseBrowser();
    if (!sb) return;

    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleRefresh = () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        void fetchWorkspace();
      }, 250);
    };

    const userFilter = `user_id=eq.${userId}`;
    const channel = sb
      .channel(`relay-realtime-sync-${userId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "tasks", filter: userFilter },
        scheduleRefresh
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "matters", filter: userFilter },
        scheduleRefresh
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "people", filter: userFilter },
        scheduleRefresh
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "context_logs", filter: userFilter },
        scheduleRefresh
      )
      .subscribe();

    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      sb.removeChannel(channel);
    };
  }, [data.userId, fetchWorkspace]);

  // Keyboard shortcuts: 1/2/3/4 switches views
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

      if (e.key === "1") setActiveView("overview");
      else if (e.key === "2") setActiveView("waiting");
      else if (e.key === "3") setActiveView("matters");
      else if (e.key === "4") setActiveView("people");
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  async function handleLogout() {
    const sb = getSupabaseBrowser();
    if (sb) {
      await sb.removeAllChannels().catch(() => {});
    }
    await fetch("/api/auth/logout", { method: "POST" });
    setSettingsOpen(false);
    router.replace("/login");
    router.refresh();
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

  const handleFocusTaskFromNotification = useCallback(
    (taskId: string) => {
      const target = tasksRef.current.find((t) => t.id === taskId);
      setActiveView("overview");
      if (target?.matter_id) {
        setOpenDrawerMatterId(target.matter_id);
      }
      flashCards(["card-today-focus"]);
    },
    [flashCards]
  );

  // Periodic reminder clock tick (keeps upcoming reminder list fresh)
  useEffect(() => {
    const timer = setInterval(() => {
      setReminderNowMs(Date.now());
    }, 30_000);
    return () => clearInterval(timer);
  }, []);

  const upcomingReminders = useMemo(
    () =>
      computeUpcomingReminders({
        tasks: data.tasks,
        matters: data.matters,
        settings: reminderSettings,
        serverDate: data.serverDate,
        timezone: data.timezone,
        nowMs: reminderNowMs,
      }),
    [
      data.tasks,
      data.matters,
      reminderSettings,
      data.serverDate,
      data.timezone,
      reminderNowMs,
    ]
  );

  // Native macOS notification bridge & permission sync
  useEffect(() => {
    const native = isNativeNotifyAvailable();
    setIsNativeNotifyApp(native);

    if (!native) {
      setNotifyPermission(getBrowserNotifyStatus());
      return;
    }

    const win = window as unknown as {
      __dawnNativeNotify?: (ev: NativeNotifyEvent) => void;
    };
    const prevHandler = win.__dawnNativeNotify;

    win.__dawnNativeNotify = (ev: NativeNotifyEvent) => {
      if (ev.type === "status") {
        setNotifyPermission(ev.status);
      } else if (ev.type === "permission") {
        setNotifyPermission(ev.status);
        if (ev.granted) {
          notify("已开启 macOS 系统通知权限");
        } else if (ev.message) {
          notify(ev.message);
        }
      } else if (ev.type === "synced") {
        setNotifyPermission(ev.status);
        setNativeSyncedCount(ev.count);
      } else if (ev.type === "test_result") {
        setNotifyPermission(ev.status);
        const msg =
          ev.message ||
          (ev.ok ? "已发送测试通知，请留意屏幕右上角" : "测试通知发送失败");
        setReminderTestFeedback({ ok: ev.ok, message: msg });
        notify(msg);
      } else if (ev.type === "clicked" && ev.taskId) {
        handleFocusTaskFromNotification(ev.taskId);
      }
    };

    requestNativeNotifyStatus();

    const onRefreshStatus = () => {
      if (document.visibilityState === "visible") {
        requestNativeNotifyStatus();
      }
    };
    window.addEventListener("focus", requestNativeNotifyStatus);
    document.addEventListener("visibilitychange", onRefreshStatus);

    return () => {
      win.__dawnNativeNotify = prevHandler;
      window.removeEventListener("focus", requestNativeNotifyStatus);
      document.removeEventListener("visibilitychange", onRefreshStatus);
    };
  }, [handleFocusTaskFromNotification, notify]);

  // Refresh permission status when opening ReminderSettingsModal
  useEffect(() => {
    if (!remindersOpen) return;
    setReminderNowMs(Date.now());
    setReminderTestFeedback(null);
    if (isNativeNotifyAvailable()) {
      setIsNativeNotifyApp(true);
      requestNativeNotifyStatus();
    } else {
      setNotifyPermission(getBrowserNotifyStatus());
    }
  }, [remindersOpen]);

  // Sync scheduled reminders to macOS native UNUserNotificationCenter
  useEffect(() => {
    if (loading || !isNativeNotifyApp) return;
    syncNativeReminders(upcomingReminders, reminderSettings);
  }, [loading, isNativeNotifyApp, upcomingReminders, reminderSettings]);

  // Browser fallback reminder ticker (when running in Chrome/Safari instead of Dawn.app)
  useEffect(() => {
    if (loading || isNativeNotifyApp || !reminderSettings.enabled) return;

    const checkDue = () => {
      const now = Date.now();
      for (const item of upcomingReminders) {
        if (item.fireAtMs <= now && item.dueMs > now) {
          if (hasBrowserReminderFired(item.id)) continue;
          markBrowserReminderFired(item.id);
          fireBrowserNotification(
            item.title,
            `${item.subtitle} · ${item.body}`,
            () => handleFocusTaskFromNotification(item.taskId)
          );
          triggerIslandResult(`${item.title}（${item.dueTimeHM} 开始）`);
        }
      }
    };

    checkDue();
    const timer = setInterval(checkDue, 15_000);
    return () => clearInterval(timer);
  }, [
    loading,
    isNativeNotifyApp,
    reminderSettings.enabled,
    upcomingReminders,
    handleFocusTaskFromNotification,
    triggerIslandResult,
  ]);

  const handleRequestNotifyPermission = useCallback(async () => {
    if (isNativeNotifyApp) {
      requestNativeNotifyPermission();
      return;
    }
    const status = await requestBrowserNotifyPermission();
    setNotifyPermission(status);
    if (status === "authorized") {
      notify("已开启浏览器通知权限");
    } else if (status === "denied") {
      notify("浏览器通知权限已被禁止，请在地址栏权限设置中开启");
    }
  }, [isNativeNotifyApp, notify]);

  const handleSendTestReminder = useCallback(async () => {
    setReminderTestFeedback(null);
    if (isNativeNotifyApp) {
      sendNativeTestReminder(reminderSettings);
      return;
    }

    let status = getBrowserNotifyStatus();
    if (status === "notDetermined") {
      status = await requestBrowserNotifyPermission();
      setNotifyPermission(status);
    }
    if (status !== "authorized") {
      const msg =
        status === "unsupported"
          ? "当前浏览器不支持系统通知，建议在 macOS Dawn.app 中使用"
          : "浏览器通知权限未开启，请先允许本站通知";
      setReminderTestFeedback({ ok: false, message: msg });
      notify(msg);
      return;
    }

    const ok = fireBrowserNotification(
      "Dawn 日程提醒测试",
      `提前 ${reminderSettings.leadMinutes} 分钟提醒已就绪`
    );
    const msg = ok
      ? "已发送浏览器测试通知，请留意屏幕右上角"
      : "测试通知发送失败，请检查系统或浏览器通知设置";
    setReminderTestFeedback({ ok, message: msg });
    notify(msg);
  }, [isNativeNotifyApp, reminderSettings, notify]);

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
    if (t.status === "done") {
      return isSameDayInTimezone(t.completed_at, data.serverDate, data.timezone);
    }
    return (
      t.is_today_focus ||
      isSameDayInTimezone(t.due_time, data.serverDate, data.timezone)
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
      userId={data.userId}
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

              {/* 技能手札（本机引擎在线或存在授权技能时展示） */}
              {showSkillEntry && (
                <button
                  type="button"
                  onClick={() => {
                    setSkillDrawerTab("run");
                    setSkillDrawerOpen(true);
                  }}
                  title={
                    localBridge.connected && localBridge.authValid
                      ? "技能手札（本机引擎 L1/L2/L3 在线）"
                      : "技能手札（需 Mac 桌面端本地引擎）"
                  }
                  className="h-[34px] px-3 rounded-full bg-white/85 hover:bg-white border border-[rgba(31,28,24,0.07)] text-[12px] font-medium text-[#4E4A45] hover:text-[#1F1C18] flex items-center gap-1.5 transition-all cursor-pointer"
                >
                  <BookOpen size={13} strokeWidth={1.6} />
                  <span>技能手札</span>
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      localBridge.connected && localBridge.authValid
                        ? "bg-[#6B7C6E]"
                        : "bg-[#7D746B]/55"
                    }`}
                  />
                </button>
              )}

              {/* 日程消息提醒、快捷设置、操作日志、账户与模型设置 & 锁定退出 */}
              <button
                type="button"
                onClick={() => setRemindersOpen(true)}
                title={
                  reminderSettings.enabled
                    ? `日程消息提醒（提前 ${reminderSettings.leadMinutes} 分钟）`
                    : "日程消息提醒（已暂停）"
                }
                aria-label="日程消息提醒设置"
                className="relative w-[34px] h-[34px] rounded-full bg-white/80 hover:bg-white border border-[rgba(31,28,24,0.07)] text-[#635B52] hover:text-[#1F1C18] flex items-center justify-center transition-colors cursor-pointer"
              >
                {reminderSettings.enabled ? (
                  <Bell size={14} strokeWidth={1.6} />
                ) : (
                  <BellOff size={14} strokeWidth={1.6} className="opacity-60" />
                )}
                {reminderSettings.enabled && notifyPermission === "denied" ? (
                  <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-[#E5A24B]" />
                ) : reminderSettings.enabled && upcomingReminders.length > 0 ? (
                  <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-[#6B7C6E]" />
                ) : null}
              </button>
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
                onClick={() => {
                  setSettingsTab("models");
                  setSettingsOpen(true);
                }}
                title="账户与模型设置"
                aria-label="账户与模型设置"
                className="w-[34px] h-[34px] rounded-full bg-white/80 hover:bg-white border border-[rgba(31,28,24,0.07)] text-[#635B52] hover:text-[#1F1C18] opacity-60 hover:opacity-100 flex items-center justify-center transition-all cursor-pointer"
              >
                <Settings size={14} strokeWidth={1.5} />
              </button>
              <button
                type="button"
                onClick={() => void handleLogout()}
                title="退出登录"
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
              displayName={data.displayName}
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
          hasAsrModel={data.hasAsrModel}
          shortcutSettings={shortcutSettings}
          suspendVoiceShortcut={
            shortcutsOpen || settingsOpen || remindersOpen || skillDrawerOpen
          }
          pingRequest={pingRequest}
          externalResult={externalResult}
          onStreamSuccess={handleStreamSuccess}
          onFocusSuggested={handleFocusSuggested}
          onUndoEvent={handleUndoEvent}
          onOpenSettings={(tab) => {
            setSettingsTab(tab ?? "models");
            setSettingsOpen(true);
          }}
          localBridgeReady={localBridge.connected && localBridge.authValid}
          localSkills={localBridge.localSkills}
          pendingDisambiguate={localBridge.pendingDisambiguate}
          lastEmergencyStop={localBridge.lastEmergencyStop}
          onSubmitDisambiguate={(runId, val, label) => {
            void localBridge.submitDisambiguate(runId, val, label);
          }}
          onDismissEmergencyStop={() => localBridge.clearEmergencyStopBanner()}
          onFilesDropped={(paths) => {
            void localBridge.matchDroppedPaths(paths).then((matched) => {
              const bestSkillId = matched?.matches?.[0]?.skill_id ?? null;
              setSkillDroppedPaths(paths);
              setSkillDrawerSkillId(bestSkillId);
              setSkillDrawerTab(bestSkillId ? "run" : "import");
              setSkillDrawerOpen(true);
              if (bestSkillId) {
                notify(
                  `已匹配技能「${matched?.matches?.[0]?.name}」，并载入 ${paths.length} 个文件`
                );
              } else {
                notify(`已捕获 ${paths.length} 个本地文件，可在技能手札选择或导入适配技能`);
              }
            });
          }}
          onOpenSkillDrawer={(skillId) => {
            if (skillId) setSkillDrawerSkillId(skillId);
            setSkillDrawerTab("run");
            setSkillDrawerOpen(true);
          }}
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

        {/* Schedule Reminder Settings Modal */}
        <ReminderSettingsModal
          open={remindersOpen}
          settings={reminderSettings}
          isNativeApp={isNativeNotifyApp}
          permissionStatus={notifyPermission}
          syncedCount={nativeSyncedCount}
          upcomingReminders={upcomingReminders}
          testFeedback={reminderTestFeedback}
          onChange={handleReminderSettingsChange}
          onRequestPermission={() => void handleRequestNotifyPermission()}
          onOpenSystemSettings={() => openNativeNotifySettings()}
          onSendTest={() => void handleSendTestReminder()}
          onSelectTask={handleFocusTaskFromNotification}
          onClose={() => setRemindersOpen(false)}
        />

        {/* Account & Model Settings Slide-over Drawer */}
        <SettingsDrawer
          open={settingsOpen}
          initialTab={settingsTab}
          bridge={localBridge}
          onOpenDiagnostics={() => {
            setSettingsOpen(false);
            setSkillDrawerTab("diagnostics");
            setSkillDrawerOpen(true);
          }}
          onClose={() => setSettingsOpen(false)}
          onSaved={() => void fetchWorkspace()}
          onLogout={handleLogout}
          onNotify={notify}
        />

        {/* Generic Schema-Driven Local Skill Runtime Drawer */}
        <SkillDrawer
          open={skillDrawerOpen}
          initialSkillId={skillDrawerSkillId}
          initialDroppedPaths={skillDroppedPaths}
          initialTab={skillDrawerTab}
          authorizedSkills={authorizedSkills}
          bridge={localBridge}
          onClose={() => setSkillDrawerOpen(false)}
          onOpenSettings={(tab) => {
            setSettingsTab(tab ?? "account");
            setSettingsOpen(true);
          }}
          onLoggedCompletion={fetchWorkspace}
          onNotify={notify}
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
