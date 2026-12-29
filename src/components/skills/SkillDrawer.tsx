"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FolderOpen,
  Loader2,
  Lock,
  Monitor,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Square,
  X,
  XCircle,
} from "lucide-react";
import type { LocalBridgeState } from "@/hooks/useLocalBridge";
import type {
  AuthorizedSkill,
  CaptchaPromptState,
  LocalSkillConfigResponse,
  SkillAssertion,
  SkillFileItem,
  SkillRunSnapshot,
  SkillStepState,
  SkillWsEvent,
} from "@/types/skills";

interface SkillDrawerProps {
  open: boolean;
  authorizedSkills: AuthorizedSkill[];
  bridge: LocalBridgeState;
  onClose: () => void;
  onOpenSettings: (tab?: "models" | "account") => void;
  onLoggedCompletion: () => Promise<void> | void;
  onNotify: (msg: string) => void;
}

const DEFAULT_SKILL_ID = "batch_download_grades";

const PROFILE_PRESETS = [
  { id: "mock_demo", label: "mock_demo · 内置模拟教务靶场（联调验收）" },
  { id: "custom", label: "custom · 本机真实高校教务系统配置" },
  { id: "zhengfang_hint", label: "zhengfang_hint · 正方教务常见选择器" },
  { id: "qingguo_hint", label: "qingguo_hint · 青果教务常见选择器" },
] as const;

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function SkillDrawer({
  open,
  authorizedSkills,
  bridge,
  onClose,
  onOpenSettings,
  onLoggedCompletion,
  onNotify,
}: SkillDrawerProps) {
  const activeSkillId =
    authorizedSkills[0]?.skill_id || DEFAULT_SKILL_ID;

  // Config state (strictly local-only, communicated exclusively with 127.0.0.1:8765)
  const [configLoading, setConfigLoading] = useState(false);
  const [configSaving, setConfigSaving] = useState(false);
  const [configExpanded, setConfigExpanded] = useState(true);
  const [configDirty, setConfigDirty] = useState(false);
  const [hasStoredPassword, setHasStoredPassword] = useState(false);
  const [clearPassword, setClearPassword] = useState(false);
  const [siteProfilePath, setSiteProfilePath] = useState("");
  const [isConfigured, setIsConfigured] = useState(false);

  const [jwxtUrl, setJwxtUrl] = useState("");
  const [username, setUsername] = useState("");
  const [passwordDraft, setPasswordDraft] = useState("");
  const [outputDir, setOutputDir] = useState("~/Downloads/Dawn_成绩单");
  const [profilePreset, setProfilePreset] = useState("custom");

  // Run params
  const [semester, setSemester] = useState("2026-2027-1");
  const [filterKeyword, setFilterKeyword] = useState("");
  const [skipExisting, setSkipExisting] = useState(true);
  const [headedMode, setHeadedMode] = useState(false);

  // Live execution state
  const [phase, setPhase] = useState<"idle" | "running" | "completed">("idle");
  const [startingRun, setStartingRun] = useState(false);
  const [runId, setRunId] = useState<string | null>(null);
  const [runStatus, setRunStatus] = useState<SkillRunSnapshot["status"]>("running");
  const [steps, setSteps] = useState<SkillStepState[]>([]);
  const [items, setItems] = useState<SkillFileItem[]>([]);
  const [assertions, setAssertions] = useState<SkillAssertion[]>([]);
  const [summary, setSummary] = useState("");
  const [resolvedOutputDir, setResolvedOutputDir] = useState("");
  const [runError, setRunError] = useState<string | null>(null);

  // Captcha & Manual takeover
  const [pendingCaptcha, setPendingCaptcha] = useState<CaptchaPromptState | null>(null);
  const [captchaCode, setCaptchaCode] = useState("");
  const [submittingCaptcha, setSubmittingCaptcha] = useState(false);
  const [manualTakeoverMsg, setManualTakeoverMsg] = useState<string | null>(null);

  // Post-run actions
  const [aborting, setAborting] = useState(false);
  const [loggingCompletion, setLoggingCompletion] = useState(false);
  const [loggedDone, setLoggedDone] = useState(false);

  const captchaInputRef = useRef<HTMLInputElement>(null);
  const wsCleanupRef = useRef<(() => void) | null>(null);
  const wsOpenRef = useRef(false);
  const runIdRef = useRef<string | null>(null);

  useEffect(() => {
    runIdRef.current = runId;
  }, [runId]);

  const applySnapshot = useCallback((snap: SkillRunSnapshot) => {
    setRunId(snap.run_id);
    setRunStatus(snap.status);
    setSteps(snap.steps || []);
    setItems(snap.items || []);
    setAssertions(snap.assertions || []);
    setSummary(snap.summary || "");
    setResolvedOutputDir(snap.output_dir || "");
    setRunError(snap.error || null);
    setPendingCaptcha(snap.pending_captcha || null);
    setManualTakeoverMsg(
      snap.manual_takeover_active ? snap.manual_takeover_message || "请在桌面浏览器完成登录" : null
    );
    if (snap.status === "running") {
      setPhase("running");
    } else {
      setPhase("completed");
      setAborting(false);
    }
  }, []);

  const handleWsEvent = useCallback(
    (evt: SkillWsEvent) => {
      if (evt.type === "run_snapshot") {
        applySnapshot(evt.snapshot);
        return;
      }

      const currentRunId = runIdRef.current;
      if (currentRunId && evt.run_id !== currentRunId) return;

      if (evt.type === "run_started") {
        setPhase("running");
        setRunStatus("running");
        return;
      }

      if (evt.type === "step_update") {
        setSteps((prev) => {
          const nextStep: SkillStepState = {
            step_id: evt.step_id,
            label: evt.label,
            status: evt.status,
            progress: evt.progress,
            detail: evt.detail,
          };
          const idx = prev.findIndex((s) => s.step_id === evt.step_id);
          if (idx >= 0) {
            const copy = [...prev];
            copy[idx] = nextStep;
            return copy;
          }
          return [...prev, nextStep];
        });
        return;
      }

      if (evt.type === "captcha_required") {
        setManualTakeoverMsg(null);
        setPendingCaptcha({
          image_base64: evt.image_base64,
          attempt: evt.attempt,
          hint: evt.hint,
        });
        setCaptchaCode("");
        setSubmittingCaptcha(false);
        setTimeout(() => captchaInputRef.current?.focus(), 60);
        return;
      }

      if (evt.type === "manual_takeover_active") {
        setPendingCaptcha(null);
        setSubmittingCaptcha(false);
        setManualTakeoverMsg(evt.message);
        return;
      }

      if (evt.type === "file_verified") {
        const nextItem: SkillFileItem = {
          item_index: evt.item_index,
          item_key: evt.item_key,
          title: evt.title,
          filename: evt.filename,
          saved_path: evt.saved_path,
          status: evt.status,
          size_bytes: evt.size_bytes,
          row_count: evt.row_count,
          error_reason: evt.error_reason,
        };
        setItems((prev) => {
          const exists = prev.some(
            (i) => i.item_index === nextItem.item_index && i.filename === nextItem.filename
          );
          if (exists) return prev;
          return [...prev, nextItem];
        });
        return;
      }

      if (evt.type === "run_completed") {
        setPendingCaptcha(null);
        setManualTakeoverMsg(null);
        setRunStatus(evt.status);
        setResolvedOutputDir(evt.output_dir || "");
        setSummary(evt.summary || "");
        setAssertions(evt.assertions || []);
        if (Array.isArray(evt.items) && evt.items.length > 0) {
          setItems(evt.items);
        }
        setRunError(evt.error || null);
        setPhase("completed");
        setAborting(false);
      }
    },
    [applySnapshot]
  );

  const loadLocalConfig = useCallback(async () => {
    if (!bridge.connected || !bridge.authValid) return;
    setConfigLoading(true);
    try {
      const res = await bridge.fetchLocal<LocalSkillConfigResponse>(
        `/api/skills/${encodeURIComponent(activeSkillId)}/config`
      );
      if (res.ok && res.data) {
        const d = res.data;
        setJwxtUrl(d.config.jwxt_login_url || "");
        setUsername(d.config.username || "");
        setOutputDir(d.config.output_dir || "~/Downloads/Dawn_成绩单");
        setProfilePreset(d.config.profile_preset || "custom");
        setHasStoredPassword(Boolean(d.hasPassword));
        setSiteProfilePath(d.siteProfilePath || "");
        setIsConfigured(Boolean(d.isConfigured));
        setPasswordDraft("");
        setClearPassword(false);
        setConfigDirty(false);
        setConfigExpanded(!d.isConfigured);
      }
    } finally {
      setConfigLoading(false);
    }
  }, [activeSkillId, bridge]);

  // Refresh health & local config whenever drawer opens
  useEffect(() => {
    if (!open) return;
    void bridge.refreshHealth().then((ok) => {
      if (ok) void loadLocalConfig();
    });
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (open && bridge.connected && bridge.authValid) {
      void loadLocalConfig();
    }
  }, [open, bridge.connected, bridge.authValid, loadLocalConfig]);

  // Escape to close (except when captcha input is actively focused during a run)
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  // Maintain WebSocket while drawer is open and bridge is connected, plus polling fallback while running
  useEffect(() => {
    if (!open || !bridge.connected || !bridge.authValid) {
      wsCleanupRef.current?.();
      wsCleanupRef.current = null;
      wsOpenRef.current = false;
      return;
    }

    const cleanup = bridge.connectWs(handleWsEvent, (state) => {
      wsOpenRef.current = state === "open";
    });
    wsCleanupRef.current = cleanup;

    return () => {
      cleanup?.();
      wsCleanupRef.current = null;
      wsOpenRef.current = false;
    };
  }, [open, bridge.connected, bridge.authValid, bridge.connectWs, handleWsEvent]);

  // Resilience fallback: poll /api/runs/{run_id} while running so state never stalls if WS drops
  useEffect(() => {
    if (!open || phase !== "running" || !runId || !bridge.connected) return;
    const timer = setInterval(() => {
      if (wsOpenRef.current) return;
      void bridge
        .fetchLocal<SkillRunSnapshot>(`/api/runs/${encodeURIComponent(runId)}`)
        .then((res) => {
          if (res.ok && res.data) {
            applySnapshot(res.data);
          }
        });
    }, 1200);
    return () => clearInterval(timer);
  }, [open, phase, runId, bridge, applySnapshot]);

  async function handleSaveConfig(silent = false): Promise<boolean> {
    if (configSaving) return false;
    setConfigSaving(true);
    try {
      const res = await bridge.fetchLocal<LocalSkillConfigResponse>(
        `/api/skills/${encodeURIComponent(activeSkillId)}/config`,
        {
          method: "PUT",
          body: JSON.stringify({
            jwxt_login_url: jwxtUrl.trim(),
            username: username.trim(),
            password: passwordDraft.trim() ? passwordDraft : null,
            clear_password: clearPassword,
            output_dir: outputDir.trim() || "~/Downloads/Dawn_成绩单",
            profile_preset: profilePreset,
          }),
        }
      );
      if (!res.ok || !res.data) {
        onNotify(res.error || "保存本机配置失败");
        return false;
      }
      setJwxtUrl(res.data.config.jwxt_login_url || "");
      setUsername(res.data.config.username || "");
      setOutputDir(res.data.config.output_dir || "~/Downloads/Dawn_成绩单");
      setProfilePreset(res.data.config.profile_preset || "custom");
      setHasStoredPassword(Boolean(res.data.hasPassword));
      setIsConfigured(Boolean(res.data.isConfigured));
      setPasswordDraft("");
      setClearPassword(false);
      setConfigDirty(false);
      if (res.data.isConfigured) setConfigExpanded(false);
      if (!silent) onNotify("教务系统配置已加密存于本机 ~/.dawn/");
      return true;
    } finally {
      setConfigSaving(false);
    }
  }

  async function startExecution(onlyItemKeys?: string[]) {
    if (startingRun) return;
    if (!semester.trim()) {
      onNotify("请填写目标学年学期（例如 2026-2027-1）");
      return;
    }

    if (configDirty || !isConfigured) {
      const saved = await handleSaveConfig(true);
      if (!saved) return;
    }

    setStartingRun(true);
    setLoggedDone(false);
    setSteps([]);
    setItems([]);
    setAssertions([]);
    setSummary("");
    setRunError(null);
    setPendingCaptcha(null);
    setManualTakeoverMsg(null);
    setAborting(false);

    try {
      const res = await bridge.fetchLocal<{
        run_id: string;
        skill_id: string;
        status: "running";
      }>(`/api/skills/${encodeURIComponent(activeSkillId)}/run`, {
        method: "POST",
        body: JSON.stringify({
          params: {
            semester: semester.trim(),
            filter_keyword: filterKeyword.trim(),
            skip_existing: onlyItemKeys ? false : skipExisting,
            headed_mode: headedMode,
            profile_preset: profilePreset,
            ...(onlyItemKeys && onlyItemKeys.length > 0
              ? { only_item_keys: onlyItemKeys }
              : {}),
          },
        }),
      });

      if (!res.ok || !res.data?.run_id) {
        onNotify(res.error || "启动本地下载任务失败");
        return;
      }

      runIdRef.current = res.data.run_id;
      setRunId(res.data.run_id);
      setRunStatus("running");
      setPhase("running");
    } finally {
      setStartingRun(false);
    }
  }

  async function handleCaptchaAction(
    action: "submit" | "refresh" | "manual_takeover" | "manual_done"
  ) {
    if (!runId || submittingCaptcha) return;
    if (action === "submit" && !captchaCode.trim()) {
      onNotify("请输入图中的验证码字符");
      return;
    }
    setSubmittingCaptcha(true);
    try {
      const res = await bridge.fetchLocal(`/api/runs/${encodeURIComponent(runId)}/captcha`, {
        method: "POST",
        body: JSON.stringify({
          action,
          code: action === "submit" ? captchaCode.trim() : undefined,
        }),
      });
      if (!res.ok) {
        onNotify(res.error || "提交验证码操作失败");
        return;
      }
      if (action === "submit") {
        setPendingCaptcha(null);
        setCaptchaCode("");
      } else if (action === "manual_done") {
        setManualTakeoverMsg(null);
      }
    } finally {
      setSubmittingCaptcha(false);
    }
  }

  async function handleAbort() {
    if (!runId || aborting) return;
    setAborting(true);
    const res = await bridge.fetchLocal(`/api/runs/${encodeURIComponent(runId)}/abort`, {
      method: "POST",
    });
    if (!res.ok) {
      setAborting(false);
      onNotify(res.error || "中止任务失败");
    } else {
      onNotify("正在中止本地下载任务...");
    }
  }

  async function handleOpenFolder() {
    const folder = resolvedOutputDir || outputDir || "~/Downloads/Dawn_成绩单";
    const res = await bridge.fetchLocal<{ ok: boolean; opened?: string }>(
      "/api/system/open-folder",
      {
        method: "POST",
        body: JSON.stringify({ folder_path: folder }),
      }
    );
    if (!res.ok) {
      onNotify(res.error || "无法打开本地目录");
    }
  }

  async function handleLogCompletionToBoard() {
    if (loggingCompletion || loggedDone) return;
    setLoggingCompletion(true);
    try {
      const verifiedCount = items.filter((i) => i.status === "verified").length;
      const skippedCount = items.filter((i) => i.status === "skipped_existing").length;
      const failedCount = items.filter((i) => i.status === "failed").length;

      const res = await fetch("/api/skills/log-completion", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          skill_id: activeSkillId,
          semester: semester.trim(),
          verified_count: verifiedCount,
          skipped_count: skippedCount,
          failed_count: failedCount,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        onNotify(json.error || "写入今日看板失败");
        return;
      }
      setLoggedDone(true);
      await onLoggedCompletion();
      onNotify("已将脱敏完成记录同步到今日看板");
    } catch {
      onNotify("网络异常，写入看板失败");
    } finally {
      setLoggingCompletion(false);
    }
  }

  const failedItems = useMemo(
    () => items.filter((i) => i.status === "failed"),
    [items]
  );

  const engineReady = bridge.connected && bridge.authValid;

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex justify-end">
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 bg-[#1F1C18]/20 backdrop-blur-[2px]"
          />

          {/* Right Frosted Glass Drawer */}
          <motion.aside
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={{ type: "spring", stiffness: 320, damping: 32 }}
            className="relative z-10 w-full max-w-[540px] h-full bg-[#FAF6F0]/95 backdrop-blur-xl border-l border-[rgba(31,28,24,0.08)] shadow-2xl flex flex-col"
          >
            {/* Header */}
            <div className="px-6 pt-5 pb-4 border-b border-[rgba(31,28,24,0.06)] flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <BookOpen size={17} strokeWidth={1.6} className="text-[#D46A43] shrink-0" />
                  <h2 className="font-serif-journal text-[20px] font-semibold text-[#1F1C18] truncate">
                    教务系统批量下载成绩单
                  </h2>
                </div>
                <div className="mt-1.5 flex items-center gap-2 flex-wrap">
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#EEF3EF] border border-[#6B7C6E]/25 text-[11px] font-medium text-[#4A5E4E]">
                    <Lock size={11} strokeWidth={1.8} />
                    <span>纯本地执行 · 密码与成绩单不出本机</span>
                  </span>
                  <span
                    className={`inline-flex items-center gap-1.5 text-[11px] ${
                      engineReady ? "text-[#526556]" : "text-[#8A8075]"
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        engineReady ? "bg-[#6B7C6E]" : "bg-[#9A9084]"
                      }`}
                    />
                    {engineReady
                      ? `本机引擎在线 v${bridge.engineVersion || "0.2.0"}`
                      : bridge.connected
                        ? "引擎待验证令牌"
                        : "本机引擎未连接"}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="关闭技能抽屉"
                className="w-8 h-8 rounded-full bg-white/80 hover:bg-white border border-[rgba(31,28,24,0.08)] text-[#635B52] hover:text-[#1F1C18] flex items-center justify-center cursor-pointer transition-colors shrink-0"
              >
                <X size={15} strokeWidth={1.7} />
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto px-6 py-4 space-y-4">
              {!engineReady ? (
                /* Graceful offline guidance card */
                <div className="rounded-[18px] bg-white border border-[rgba(31,28,24,0.07)] p-5 space-y-3.5 shadow-2xs">
                  <div className="flex items-start gap-3">
                    <div className="w-9 h-9 rounded-2xl bg-[#FAF6F0] border border-[rgba(31,28,24,0.07)] flex items-center justify-center text-[#635B52] shrink-0">
                      <Monitor size={18} strokeWidth={1.6} />
                    </div>
                    <div className="space-y-1">
                      <h3 className="text-[14px] font-semibold text-[#1F1C18]">
                        {bridge.connected && !bridge.authValid
                          ? "已检测到本地技能引擎，尚未通过令牌握手"
                          : "当前在浏览器模式，请打开 Mac 版 Dawn 桌面端"}
                      </h3>
                      <p className="text-[12.5px] leading-relaxed text-[#635B52]">
                        {bridge.connected && !bridge.authValid
                          ? "本地引擎正在 127.0.0.1:8765 运行，但缺少匹配的桥接令牌。请在 Mac 桌面端打开，或在本地开发设置中填入 DAWN_BRIDGE_TOKEN。"
                          : "为保障教务账号密码与学生成绩单 100% 留在本机不入云，该技能仅通过 Mac 桌面端托管的本地高精度引擎运行。"}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 pt-1 flex-wrap">
                    <button
                      type="button"
                      disabled={bridge.checking}
                      onClick={() => void bridge.refreshHealth(true)}
                      className="h-[34px] px-3.5 rounded-full bg-[#1F1C18] hover:bg-[#332E28] text-[#FAF6F0] text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      {bridge.checking ? (
                        <Loader2 size={12} className="animate-spin" />
                      ) : (
                        <RefreshCw size={12} />
                      )}
                      <span>重新检测本地引擎</span>
                    </button>
                    {bridge.isDevHost && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenSettings("account");
                        }}
                        className="h-[34px] px-3.5 rounded-full bg-[#FAF6F0] hover:bg-[#EFECE5] border border-[rgba(31,28,24,0.08)] text-[12px] text-[#4E4A45] cursor-pointer"
                      >
                        开发联调：填入本地令牌
                      </button>
                    )}
                  </div>
                </div>
              ) : phase === "idle" ? (
                /* View 1: Config & Launch */
                <>
                  {/* Collapsible Local JWXT Config Card */}
                  <div className="rounded-[18px] bg-white border border-[rgba(31,28,24,0.07)] shadow-2xs overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setConfigExpanded((v) => !v)}
                      className="w-full px-4 py-3.5 flex items-center justify-between gap-2 text-left hover:bg-[#FAF6F0]/50 transition-colors cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-[13.5px] font-semibold text-[#1F1C18]">
                            本机教务系统配置
                          </span>
                          <span
                            className={`text-[11px] px-2 py-0.5 rounded-full ${
                              isConfigured
                                ? "bg-[#EEF3EF] text-[#4A5E4E]"
                                : "bg-[#FDF4E6] text-[#B57622]"
                            }`}
                          >
                            {isConfigured ? "已加密就绪" : "待首次配置"}
                          </span>
                        </div>
                        {!configExpanded && (
                          <p className="text-[11.5px] text-[#8A8075] truncate mt-0.5">
                            {profilePreset === "mock_demo"
                              ? "模拟靶场"
                              : profilePreset}{" "}
                            · {username || "未填工号"} · {outputDir}
                          </p>
                        )}
                      </div>
                      {configExpanded ? (
                        <ChevronUp size={15} className="text-[#8A8075] shrink-0" />
                      ) : (
                        <ChevronDown size={15} className="text-[#8A8075] shrink-0" />
                      )}
                    </button>

                    {configExpanded && (
                      <div className="px-4 pb-4 pt-1 border-t border-[rgba(31,28,24,0.05)] space-y-3">
                        {configLoading ? (
                          <div className="py-4 flex items-center gap-2 text-[12px] text-[#8A8075]">
                            <Loader2 size={13} className="animate-spin" />
                            <span>读取本机配置中...</span>
                          </div>
                        ) : (
                          <>
                            <div className="space-y-1">
                              <label className="text-[11.5px] font-medium text-[#635B52]">
                                教务系统适配配置
                              </label>
                              <select
                                value={profilePreset}
                                onChange={(e) => {
                                  const next = e.target.value;
                                  setProfilePreset(next);
                                  setConfigDirty(true);
                                  if (next === "mock_demo" && !jwxtUrl.trim()) {
                                    setJwxtUrl("http://127.0.0.1:18999/login");
                                  }
                                }}
                                className="w-full h-[36px] px-3 rounded-xl bg-[#FAF6F0] border border-[rgba(31,28,24,0.08)] text-[12.5px] text-[#1F1C18] focus:outline-none"
                              >
                                {PROFILE_PRESETS.map((p) => (
                                  <option key={p.id} value={p.id}>
                                    {p.label}
                                  </option>
                                ))}
                              </select>
                            </div>

                            <div className="space-y-1">
                              <label className="text-[11.5px] font-medium text-[#635B52]">
                                教务系统登录网址
                              </label>
                              <input
                                type="url"
                                value={jwxtUrl}
                                onChange={(e) => {
                                  setJwxtUrl(e.target.value);
                                  setConfigDirty(true);
                                }}
                                placeholder={
                                  profilePreset === "mock_demo"
                                    ? "http://127.0.0.1:18999/login"
                                    : "https://jwxt.xxx.edu.cn/login"
                                }
                                className="w-full h-[36px] px-3 rounded-xl bg-[#FAF6F0] border border-[rgba(31,28,24,0.08)] text-[12.5px] text-[#1F1C18] placeholder:text-[#9A9084] focus:outline-none focus:border-[#1F1C18]/30"
                              />
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                              <div className="space-y-1">
                                <label className="text-[11.5px] font-medium text-[#635B52]">
                                  教务工号 / 账号
                                </label>
                                <input
                                  type="text"
                                  value={username}
                                  onChange={(e) => {
                                    setUsername(e.target.value);
                                    setConfigDirty(true);
                                  }}
                                  placeholder={
                                    profilePreset === "mock_demo"
                                      ? "teacher01"
                                      : "输入教师工号"
                                  }
                                  className="w-full h-[36px] px-3 rounded-xl bg-[#FAF6F0] border border-[rgba(31,28,24,0.08)] text-[12.5px] text-[#1F1C18] placeholder:text-[#9A9084] focus:outline-none focus:border-[#1F1C18]/30"
                                />
                              </div>

                              <div className="space-y-1">
                                <div className="flex items-center justify-between">
                                  <label className="text-[11.5px] font-medium text-[#635B52]">
                                    登录密码（本机加密）
                                  </label>
                                  {hasStoredPassword && !clearPassword && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setClearPassword(true);
                                        setPasswordDraft("");
                                        setConfigDirty(true);
                                      }}
                                      className="text-[11px] text-[#D46A43] hover:underline cursor-pointer"
                                    >
                                      清除密码
                                    </button>
                                  )}
                                </div>
                                <input
                                  type="password"
                                  autoComplete="new-password"
                                  value={passwordDraft}
                                  onChange={(e) => {
                                    setPasswordDraft(e.target.value);
                                    if (e.target.value) setClearPassword(false);
                                    setConfigDirty(true);
                                  }}
                                  placeholder={
                                    hasStoredPassword && !clearPassword
                                      ? "已加密保存 · 留空不变"
                                      : clearPassword
                                        ? "保存后清除"
                                        : profilePreset === "mock_demo"
                                          ? "dawn2026"
                                          : "输入教务系统密码"
                                  }
                                  className="w-full h-[36px] px-3 rounded-xl bg-[#FAF6F0] border border-[rgba(31,28,24,0.08)] text-[12.5px] text-[#1F1C18] placeholder:text-[#9A9084] focus:outline-none focus:border-[#1F1C18]/30"
                                />
                              </div>
                            </div>

                            <div className="space-y-1">
                              <label className="text-[11.5px] font-medium text-[#635B52]">
                                成绩单保存目录
                              </label>
                              <input
                                type="text"
                                value={outputDir}
                                onChange={(e) => {
                                  setOutputDir(e.target.value);
                                  setConfigDirty(true);
                                }}
                                placeholder="~/Downloads/Dawn_成绩单"
                                className="w-full h-[36px] px-3 rounded-xl bg-[#FAF6F0] border border-[rgba(31,28,24,0.08)] text-[12.5px] text-[#1F1C18] placeholder:text-[#9A9084] focus:outline-none focus:border-[#1F1C18]/30"
                              />
                            </div>

                            <div className="flex items-center justify-between gap-2 pt-1">
                              <span className="text-[11px] text-[#8A8075] truncate">
                                {siteProfilePath
                                  ? `选择器文件：~/.dawn/skills/.../site_profile.yaml`
                                  : "密码仅经 Fernet 加密存于 ~/.dawn/secrets.enc"}
                              </span>
                              <button
                                type="button"
                                disabled={configSaving}
                                onClick={() => void handleSaveConfig(false)}
                                className="h-[32px] px-3.5 rounded-full bg-[#FAF6F0] hover:bg-[#EFECE5] border border-[rgba(31,28,24,0.1)] text-[12px] font-medium text-[#1F1C18] inline-flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-50"
                              >
                                {configSaving ? (
                                  <Loader2 size={12} className="animate-spin" />
                                ) : (
                                  <Check size={12} />
                                )}
                                <span>保存本机配置</span>
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Run Parameters Card */}
                  <div className="rounded-[18px] bg-white border border-[rgba(31,28,24,0.07)] p-4 space-y-3.5 shadow-2xs">
                    <div className="text-[13.5px] font-semibold text-[#1F1C18]">
                      本次下载参数
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div className="space-y-1">
                        <label className="text-[11.5px] font-medium text-[#635B52]">
                          目标学年学期
                        </label>
                        <input
                          type="text"
                          value={semester}
                          onChange={(e) => setSemester(e.target.value)}
                          placeholder="例如：2026-2027-1"
                          className="w-full h-[36px] px-3 rounded-xl bg-[#FAF6F0] border border-[rgba(31,28,24,0.08)] text-[12.5px] text-[#1F1C18] placeholder:text-[#9A9084] focus:outline-none focus:border-[#1F1C18]/30"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[11.5px] font-medium text-[#635B52]">
                          课程或班级筛选（选填）
                        </label>
                        <input
                          type="text"
                          value={filterKeyword}
                          onChange={(e) => setFilterKeyword(e.target.value)}
                          placeholder="留空则下载全部"
                          className="w-full h-[36px] px-3 rounded-xl bg-[#FAF6F0] border border-[rgba(31,28,24,0.08)] text-[12.5px] text-[#1F1C18] placeholder:text-[#9A9084] focus:outline-none focus:border-[#1F1C18]/30"
                        />
                      </div>
                    </div>

                    <div className="space-y-2 pt-0.5">
                      <label className="flex items-center gap-2.5 text-[12.5px] text-[#4E4A45] cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={skipExisting}
                          onChange={(e) => setSkipExisting(e.target.checked)}
                          className="w-4 h-4 accent-[#1F1C18] rounded cursor-pointer"
                        />
                        <span>跳过已校验存在的本地文件（断点续传）</span>
                      </label>
                      <label className="flex items-center gap-2.5 text-[12.5px] text-[#4E4A45] cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={headedMode}
                          onChange={(e) => setHeadedMode(e.target.checked)}
                          className="w-4 h-4 accent-[#1F1C18] rounded cursor-pointer"
                        />
                        <span>显示浏览器窗口（首次适配或滑块验证时开启）</span>
                      </label>
                    </div>
                  </div>
                </>
              ) : (
                /* View 2 & 3: Running / Completed */
                <>
                  {/* Completion Verification Pass (自动校验通关单) */}
                  {phase === "completed" && (
                    <div className="rounded-[18px] bg-white border border-[rgba(31,28,24,0.08)] p-4 space-y-3 shadow-2xs">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <ShieldCheck
                            size={16}
                            className={
                              runStatus === "success"
                                ? "text-[#6B7C6E]"
                                : runStatus === "partial_success"
                                  ? "text-[#E5A24B]"
                                  : "text-[#D46A43]"
                            }
                          />
                          <h3 className="text-[14px] font-semibold text-[#1F1C18]">
                            自动校验通关单
                          </h3>
                        </div>
                        <span
                          className={`text-[11px] font-medium px-2.5 py-0.5 rounded-full ${
                            runStatus === "success"
                              ? "bg-[#EEF3EF] text-[#3F5343]"
                              : runStatus === "partial_success"
                                ? "bg-[#FDF4E6] text-[#9E6418]"
                                : "bg-[#FBEFE9] text-[#A54A2A]"
                          }`}
                        >
                          {runStatus === "success"
                            ? "全部通关"
                            : runStatus === "partial_success"
                              ? "部分通过"
                              : runStatus === "aborted"
                                ? "已紧急中止"
                                : "执行失败"}
                        </span>
                      </div>

                      {summary && (
                        <p className="text-[12.5px] leading-relaxed text-[#4E4A45]">
                          {summary}
                        </p>
                      )}

                      {runError && (
                        <div className="rounded-xl bg-[#FBEFE9] border border-[#D46A43]/25 px-3 py-2 text-[12px] text-[#A54A2A]">
                          {runError}
                        </div>
                      )}

                      <div className="space-y-1.5">
                        {assertions.map((a) => (
                          <div
                            key={a.id}
                            className={`rounded-xl px-3 py-2 border text-[12px] flex items-start gap-2 ${
                              a.passed
                                ? "bg-[#EEF3EF]/80 border-[#6B7C6E]/25 text-[#3F5343]"
                                : "bg-[#FBEFE9] border-[#D46A43]/30 text-[#A54A2A]"
                            }`}
                          >
                            {a.passed ? (
                              <CheckCircle2 size={14} className="shrink-0 mt-0.5" />
                            ) : (
                              <XCircle size={14} className="shrink-0 mt-0.5" />
                            )}
                            <div className="min-w-0">
                              <div className="font-medium">{a.label}</div>
                              {a.detail && (
                                <div className="text-[11px] opacity-85 mt-0.5">
                                  {a.detail}
                                </div>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Step Progress Card */}
                  <div className="rounded-[18px] bg-white border border-[rgba(31,28,24,0.07)] p-4 space-y-2.5 shadow-2xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-semibold text-[#1F1C18]">
                        执行进度
                      </span>
                      {phase === "running" && (
                        <button
                          type="button"
                          disabled={aborting}
                          onClick={() => void handleAbort()}
                          className="h-[28px] px-3 rounded-full bg-[#FBEFE9] hover:bg-[#f7dfd3] border border-[#D46A43]/30 text-[#C2542D] text-[11.5px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          <Square size={10} fill="currentColor" />
                          <span>{aborting ? "中止中..." : "紧急中止"}</span>
                        </button>
                      )}
                    </div>

                    <div className="space-y-2">
                      {steps.length === 0 && phase === "running" && (
                        <div className="flex items-center gap-2 text-[12px] text-[#8A8075]">
                          <Loader2 size={13} className="animate-spin" />
                          <span>正在连接本地引擎并初始化浏览器...</span>
                        </div>
                      )}
                      {steps.map((s) => (
                        <div
                          key={s.step_id}
                          className="flex items-start justify-between gap-2 text-[12.5px]"
                        >
                          <div className="flex items-start gap-2 min-w-0">
                            {s.status === "running" ? (
                              <Loader2
                                size={14}
                                className="animate-spin text-[#E5A24B] shrink-0 mt-0.5"
                              />
                            ) : s.status === "done" ? (
                              <CheckCircle2
                                size={14}
                                className="text-[#6B7C6E] shrink-0 mt-0.5"
                              />
                            ) : s.status === "warning" ? (
                              <AlertTriangle
                                size={14}
                                className="text-[#E5A24B] shrink-0 mt-0.5"
                              />
                            ) : (
                              <XCircle
                                size={14}
                                className="text-[#D46A43] shrink-0 mt-0.5"
                              />
                            )}
                            <div className="min-w-0">
                              <div className="text-[#1F1C18] font-medium">
                                {s.label}
                              </div>
                              {s.detail && (
                                <div className="text-[11.5px] text-[#7D746B] break-all">
                                  {s.detail}
                                </div>
                              )}
                            </div>
                          </div>
                          {s.progress && s.progress.total > 0 && (
                            <span className="tabular text-[11.5px] text-[#635B52] shrink-0">
                              {s.progress.current}/{s.progress.total}
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Interactive Captcha Card */}
                  {pendingCaptcha && phase === "running" && (
                    <div className="rounded-[18px] bg-[#FDF7EC] border border-[#E5A24B]/40 p-4 space-y-3 shadow-sm">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[13px] font-semibold text-[#1F1C18]">
                          需要输入图形验证码
                          {pendingCaptcha.attempt > 1
                            ? `（第 ${pendingCaptcha.attempt} 次）`
                            : ""}
                        </span>
                        <button
                          type="button"
                          disabled={submittingCaptcha}
                          onClick={() => void handleCaptchaAction("refresh")}
                          className="text-[11.5px] text-[#635B52] hover:text-[#1F1C18] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          <RefreshCw size={12} />
                          <span>换一张</span>
                        </button>
                      </div>

                      <p
                        className={`text-[12px] ${
                          pendingCaptcha.attempt > 1
                            ? "text-[#C2542D] font-medium"
                            : "text-[#6E5430]"
                        }`}
                      >
                        {pendingCaptcha.hint}
                      </p>

                      <div className="flex items-center justify-center py-2 px-3 rounded-2xl bg-white border border-[rgba(31,28,24,0.08)]">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={pendingCaptcha.image_base64}
                          alt="教务系统图形验证码"
                          className="max-h-[72px] object-contain rounded"
                        />
                      </div>

                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          void handleCaptchaAction("submit");
                        }}
                        className="flex items-center gap-2"
                      >
                        <input
                          ref={captchaInputRef}
                          type="text"
                          autoFocus
                          autoComplete="off"
                          maxLength={8}
                          value={captchaCode}
                          onChange={(e) => setCaptchaCode(e.target.value)}
                          placeholder="输入图中字符"
                          className="flex-1 h-[38px] px-3.5 rounded-xl bg-white border border-[rgba(31,28,24,0.14)] text-[15px] font-mono tracking-widest text-[#1F1C18] focus:outline-none focus:border-[#1F1C18]"
                        />
                        <button
                          type="submit"
                          disabled={submittingCaptcha || !captchaCode.trim()}
                          className="h-[38px] px-4 rounded-xl bg-[#1F1C18] hover:bg-[#332E28] text-[#FAF6F0] text-[12.5px] font-medium disabled:opacity-50 cursor-pointer shrink-0"
                        >
                          {submittingCaptcha ? "提交中..." : "继续登录"}
                        </button>
                      </form>

                      <div className="pt-1 border-t border-[#E5A24B]/20 flex justify-end">
                        <button
                          type="button"
                          disabled={submittingCaptcha}
                          onClick={() => void handleCaptchaAction("manual_takeover")}
                          className="text-[11.5px] text-[#6E5430] hover:text-[#1F1C18] inline-flex items-center gap-1 underline-offset-2 hover:underline cursor-pointer"
                        >
                          <ExternalLink size={11} />
                          <span>验证码太复杂？切到浏览器手动登录</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Manual Takeover Card */}
                  {manualTakeoverMsg && phase === "running" && (
                    <div className="rounded-[18px] bg-[#EEF3EF] border border-[#6B7C6E]/35 p-4 space-y-3">
                      <div className="text-[13.5px] font-semibold text-[#1F1C18]">
                        已切换为可见浏览器手动接管
                      </div>
                      <p className="text-[12.5px] leading-relaxed text-[#3F5343]">
                        {manualTakeoverMsg}
                      </p>
                      <button
                        type="button"
                        disabled={submittingCaptcha}
                        onClick={() => void handleCaptchaAction("manual_done")}
                        className="h-[36px] px-4 rounded-full bg-[#1F1C18] hover:bg-[#332E28] text-[#FAF6F0] text-[12.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <Check size={13} />
                        <span>我已完成登录，继续自动下载</span>
                      </button>
                    </div>
                  )}

                  {/* Downloaded & Verified Files Feed */}
                  {items.length > 0 && (
                    <div className="rounded-[18px] bg-white border border-[rgba(31,28,24,0.07)] p-4 space-y-2.5 shadow-2xs">
                      <div className="flex items-center justify-between">
                        <span className="text-[13px] font-semibold text-[#1F1C18]">
                          本地文件校验明细（{items.length}）
                        </span>
                      </div>
                      <div className="divide-y divide-[rgba(31,28,24,0.05)] max-h-[280px] overflow-y-auto">
                        {items.map((item) => (
                          <div
                            key={`${item.item_index}-${item.filename}`}
                            className="py-2.5 first:pt-0.5 last:pb-0.5 flex items-start justify-between gap-2.5"
                          >
                            <div className="min-w-0">
                              <div className="text-[12.5px] font-medium text-[#1F1C18] truncate">
                                {item.filename}
                              </div>
                              <div className="text-[11px] text-[#8A8075] mt-0.5 flex items-center gap-2 flex-wrap">
                                <span>{item.title}</span>
                                {item.size_bytes > 0 && (
                                  <span className="tabular">
                                    {formatBytes(item.size_bytes)}
                                  </span>
                                )}
                                {typeof item.row_count === "number" && (
                                  <span className="tabular px-1.5 py-0.2 rounded bg-[#FAF6F0] text-[#4E4A45]">
                                    {item.row_count} 行数据
                                  </span>
                                )}
                              </div>
                              {item.error_reason && (
                                <p className="text-[11.5px] text-[#C2542D] mt-1">
                                  {item.error_reason}
                                </p>
                              )}
                            </div>

                            <span
                              className={`shrink-0 text-[11px] font-medium px-2 py-0.5 rounded-full ${
                                item.status === "verified"
                                  ? "bg-[#EEF3EF] text-[#3F5343]"
                                  : item.status === "skipped_existing"
                                    ? "bg-[#FDF4E6] text-[#9E6418]"
                                    : "bg-[#FBEFE9] text-[#C2542D]"
                              }`}
                            >
                              {item.status === "verified"
                                ? "✓ 已验算"
                                : item.status === "skipped_existing"
                                  ? "已跳过"
                                  : "✕ 已拦截"}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Footer Actions */}
            {engineReady && (
              <div className="px-6 py-4 border-t border-[rgba(31,28,24,0.06)] bg-[#FAF6F0]/90 flex items-center justify-between gap-2 flex-wrap">
                {phase === "idle" ? (
                  <>
                    <button
                      type="button"
                      onClick={onClose}
                      className="h-[38px] px-4 rounded-full bg-white hover:bg-[#EFECE5] border border-[rgba(31,28,24,0.08)] text-[12.5px] text-[#635B52] cursor-pointer"
                    >
                      稍后再说
                    </button>
                    <button
                      type="button"
                      disabled={startingRun || configSaving}
                      onClick={() => void startExecution()}
                      className="h-[38px] px-5 rounded-full bg-[#1F1C18] hover:bg-[#332E28] text-[#FAF6F0] text-[12.5px] font-medium inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer shadow-xs"
                    >
                      {startingRun ? (
                        <Loader2 size={13} className="animate-spin" />
                      ) : (
                        <Play size={12} fill="currentColor" />
                      )}
                      <span>{startingRun ? "启动中..." : "开始批量下载"}</span>
                    </button>
                  </>
                ) : phase === "running" ? (
                  <div className="w-full flex items-center justify-between text-[12px] text-[#7D746B]">
                    <span>本地引擎执行中，关闭抽屉不会中断任务</span>
                    <button
                      type="button"
                      onClick={onClose}
                      className="text-[#4E4A45] hover:text-[#1F1C18] cursor-pointer"
                    >
                      后台继续
                    </button>
                  </div>
                ) : (
                  <div className="w-full space-y-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <button
                        type="button"
                        onClick={() => void handleOpenFolder()}
                        className="flex-1 min-w-[180px] h-[38px] px-4 rounded-full bg-[#1F1C18] hover:bg-[#332E28] text-[#FAF6F0] text-[12.5px] font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer shadow-xs"
                      >
                        <FolderOpen size={14} />
                        <span>在 Finder 中打开成绩单目录</span>
                      </button>
                      {failedItems.length > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            void startExecution(
                              failedItems.map((f) => f.item_key).filter(Boolean)
                            )
                          }
                          className="h-[38px] px-4 rounded-full bg-[#FBEFE9] hover:bg-[#f7dfd3] border border-[#D46A43]/30 text-[#C2542D] text-[12.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <RotateCcw size={13} />
                          <span>仅重试失败项 ({failedItems.length})</span>
                        </button>
                      )}
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <button
                        type="button"
                        onClick={() => setPhase("idle")}
                        className="text-[12px] text-[#635B52] hover:text-[#1F1C18] cursor-pointer"
                      >
                        ← 返回参数设置
                      </button>
                      {items.some((i) => i.status !== "failed") && (
                        <button
                          type="button"
                          disabled={loggingCompletion || loggedDone}
                          onClick={() => void handleLogCompletionToBoard()}
                          className="text-[12px] font-medium text-[#526556] hover:text-[#2F4033] disabled:opacity-60 inline-flex items-center gap-1 cursor-pointer"
                        >
                          {loggingCompletion ? (
                            <Loader2 size={12} className="animate-spin" />
                          ) : (
                            <Check size={12} />
                          )}
                          <span>
                            {loggedDone
                              ? "已记入今日看板（脱敏摘要）"
                              : "记一条完成记录到今日看板"}
                          </span>
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}
