"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Activity,
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Eye,
  EyeOff,
  FileUp,
  FolderOpen,
  Layers,
  Loader2,
  Monitor,
  Pause,
  Play,
  RefreshCw,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  Upload,
  X,
  XCircle,
} from "lucide-react";
import type { LocalBridgeState } from "@/hooks/useLocalBridge";
import { SkillLayerBadge } from "@/components/skills/SkillLayerBadge";
import type {
  AuthorizedSkill,
  CaptchaPromptState,
  DiffItem,
  ImportPreviewResponse,
  LocalSkillConfigResponse,
  LocalSkillSummary,
  PendingReview,
  PreviewBlock,
  SkillAssertion,
  SkillFileItem,
  SkillRunSnapshot,
  SkillStepState,
  SkillWsEvent,
} from "@/types/skills";
import { FoundationDiagnosticsPanel } from "./FoundationDiagnosticsPanel";
import { SchemaFormRenderer } from "./SchemaFormRenderer";
import {
  PostRunReflectionCard,
  SkillEvolutionInlinePanel,
} from "./SkillEvolutionPanel";

interface SkillDrawerProps {
  open: boolean;
  initialSkillId?: string | null;
  initialDroppedPaths?: string[];
  initialTab?: "run" | "import" | "diagnostics";
  authorizedSkills: AuthorizedSkill[];
  bridge: LocalBridgeState;
  onClose: () => void;
  onOpenSettings: (tab?: "models" | "account") => void;
  onLoggedCompletion: () => Promise<void> | void;
  onNotify: (msg: string) => void;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function modeBadge(mode: LocalSkillSummary["execution_mode"]): string {
  if (mode === "python") return "Python 高精度";
  if (mode === "pipeline") return "免代码流水线";
  return "SKILL.md 智能驱动";
}

export function SkillDrawer({
  open,
  initialSkillId,
  initialDroppedPaths,
  initialTab = "run",
  authorizedSkills,
  bridge,
  onClose,
  onOpenSettings,
  onLoggedCompletion,
  onNotify,
}: SkillDrawerProps) {
  const [activeTab, setActiveTab] = useState<"run" | "import" | "diagnostics">(
    initialTab
  );
  const [selectedSkillId, setSelectedSkillId] = useState<string>("");
  const [expandedSkillId, setExpandedSkillId] = useState<string | null>(null);
  const [cardPanel, setCardPanel] = useState<"params" | "config" | "evolution">("params");

  // Generic schema-driven config state
  const [configLoading, setConfigLoading] = useState(false);
  const [configSaving, setConfigSaving] = useState(false);
  const [configDirty, setConfigDirty] = useState(false);
  const [configValues, setConfigValues] = useState<Record<string, unknown>>({});
  const [secretKeysSet, setSecretKeysSet] = useState<string[]>([]);
  const [secretDrafts, setSecretDrafts] = useState<Record<string, string>>({});
  const [clearedSecrets, setClearedSecrets] = useState<Set<string>>(new Set());
  const [isConfigured, setIsConfigured] = useState(true);

  // Generic schema-driven run params
  const [runParams, setRunParams] = useState<Record<string, unknown>>({});

  // Live execution state
  const [phase, setPhase] = useState<"idle" | "running" | "review" | "completed">(
    "idle"
  );
  const [startingRun, setStartingRun] = useState(false);
  const [runId, setRunId] = useState<string | null>(null);
  const [runStatus, setRunStatus] =
    useState<SkillRunSnapshot["status"]>("running");
  const [steps, setSteps] = useState<SkillStepState[]>([]);
  const [items, setItems] = useState<SkillFileItem[]>([]);
  const [assertions, setAssertions] = useState<SkillAssertion[]>([]);
  const [previewBlocks, setPreviewBlocks] = useState<PreviewBlock[]>([]);
  const [diffs, setDiffs] = useState<DiffItem[]>([]);
  const [summary, setSummary] = useState("");
  const [resolvedOutputDir, setResolvedOutputDir] = useState("");
  const [runError, setRunError] = useState<string | null>(null);

  // Captcha, manual takeover & human review
  const [pendingCaptcha, setPendingCaptcha] =
    useState<CaptchaPromptState | null>(null);
  const [captchaCode, setCaptchaCode] = useState("");
  const [submittingCaptcha, setSubmittingCaptcha] = useState(false);
  const [manualTakeoverMsg, setManualTakeoverMsg] = useState<string | null>(
    null
  );
  const [pendingReview, setPendingReview] = useState<PendingReview | null>(
    null
  );
  const [softFieldEdits, setSoftFieldEdits] = useState<Record<string, string>>(
    {}
  );
  const [submittingReview, setSubmittingReview] = useState(false);

  // Post-run & supervision controls
  const [aborting, setAborting] = useState(false);
  const [paused, setPaused] = useState(false);
  const [togglingPause, setTogglingPause] = useState(false);
  const [exportingSkillId, setExportingSkillId] = useState<string | null>(null);
  const [lastRunNeedsReflection, setLastRunNeedsReflection] = useState(false);
  const [liveWatch, setLiveWatch] = useState(true);
  const [forceHeaded, setForceHeaded] = useState(true);
  const [livePreview, setLivePreview] = useState<{
    image_base64: string;
    url: string;
    title: string;
    updated_at: string;
  } | null>(null);
  const [livePreviewExpanded, setLivePreviewExpanded] = useState(true);
  const [loggingCompletion, setLoggingCompletion] = useState(false);
  const [loggedDone, setLoggedDone] = useState(false);

  // Import / Zero-Code Auto-Adapter state
  const [importFilename, setImportFilename] = useState("");
  const [importRawMd, setImportRawMd] = useState("");
  const [importPreviewing, setImportPreviewing] = useState(false);
  const [importPreview, setImportPreview] =
    useState<ImportPreviewResponse | null>(null);
  const [importYamlDraft, setImportYamlDraft] = useState("");
  const [importCommitting, setImportCommitting] = useState(false);

  const captchaInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const wsCleanupRef = useRef<(() => void) | null>(null);
  const wsOpenRef = useRef(false);
  const runIdRef = useRef<string | null>(null);

  useEffect(() => {
    runIdRef.current = runId;
  }, [runId]);

  // Visible skills: all enabled local skills (plus cloud-authorized ordering if present)
  const visibleSkills = useMemo(() => {
    const orderMap = new Map<string, number>();
    authorizedSkills.forEach((s) => orderMap.set(s.skill_id, s.display_order));
    return [...bridge.localSkills].sort((a, b) => {
      const oa = orderMap.get(a.id) ?? 100;
      const ob = orderMap.get(b.id) ?? 100;
      if (oa !== ob) return oa - ob;
      return a.name.localeCompare(b.name, "zh-CN");
    });
  }, [authorizedSkills, bridge.localSkills]);

  const activeSkill: LocalSkillSummary | null = useMemo(() => {
    if (!visibleSkills.length) return null;
    return (
      visibleSkills.find((s) => s.id === selectedSkillId) || visibleSkills[0]
    );
  }, [selectedSkillId, visibleSkills]);

  useEffect(() => {
    if (open) {
      setActiveTab(initialTab);
      if (initialSkillId) {
        setSelectedSkillId(initialSkillId);
        if (initialDroppedPaths && initialDroppedPaths.length > 0) {
          setExpandedSkillId(initialSkillId);
          setCardPanel("params");
        }
      }
    }
  }, [open, initialSkillId, initialTab, initialDroppedPaths]);

  // Populate path_list run param when files were dropped onto Dynamic Island / window
  useEffect(() => {
    if (!open || !activeSkill) return;
    const defaults: Record<string, unknown> = {};
    for (const field of activeSkill.run_params_schema) {
      if (field.default !== undefined && field.default !== null) {
        defaults[field.key] = field.default;
      }
      if (
        field.type === "path_list" &&
        initialDroppedPaths &&
        initialDroppedPaths.length > 0
      ) {
        defaults[field.key] = initialDroppedPaths;
      }
    }
    setRunParams(defaults);
  }, [open, activeSkill, initialDroppedPaths]);

  const applySnapshot = useCallback((snap: SkillRunSnapshot) => {
    setRunId(snap.run_id);
    setRunStatus(snap.status);
    setSteps(snap.steps || []);
    setItems(snap.items || []);
    setAssertions(snap.assertions || []);
    setPreviewBlocks(snap.preview_blocks || []);
    setDiffs(snap.diffs || []);
    setSummary(snap.summary || "");
    setResolvedOutputDir(snap.output_dir || "");
    setRunError(snap.error || null);
    setPendingCaptcha(snap.pending_captcha || null);
    setPendingReview(snap.pending_review || null);
    setManualTakeoverMsg(
      snap.manual_takeover_active
        ? snap.manual_takeover_message || "请在桌面浏览器完成登录"
        : null
    );
    setPaused(Boolean(snap.paused));
    if (typeof snap.live_watch_enabled === "boolean") {
      setLiveWatch(snap.live_watch_enabled);
    }
    if (snap.live_preview_base64) {
      setLivePreview({
        image_base64: snap.live_preview_base64,
        url: snap.live_preview_url || "",
        title: snap.live_preview_title || "",
        updated_at: snap.live_preview_updated_at || "",
      });
    } else if (snap.live_watch_enabled === false) {
      setLivePreview(null);
    }
    if (snap.status === "awaiting_review" && snap.pending_review) {
      const initialSoft: Record<string, string> = {};
      snap.pending_review.editable_soft_fields.forEach((f) => {
        initialSoft[f.key] = f.value;
      });
      setSoftFieldEdits(initialSoft);
      setPhase("review");
    } else if (snap.status === "running") {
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
      if (evt.type === "emergency_stopped") {
        setPendingCaptcha(null);
        setPendingReview(null);
        setManualTakeoverMsg(null);
        setLivePreview(null);
        setPaused(false);
        setRunStatus("emergency_stopped");
        setSummary(evt.reason || "已触发 50ms 物理急停，所有写操作已锁定");
        setPhase("completed");
        setAborting(false);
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

      if (evt.type === "run_paused") {
        setPaused(evt.paused);
        return;
      }

      if (evt.type === "live_watch_changed") {
        setLiveWatch(evt.enabled);
        if (!evt.enabled) setLivePreview(null);
        return;
      }

      if (evt.type === "live_preview") {
        setLivePreview({
          image_base64: evt.image_base64,
          url: evt.url,
          title: evt.title,
          updated_at: evt.updated_at,
        });
        return;
      }

      if (evt.type === "review_ready") {
        setPendingCaptcha(null);
        setManualTakeoverMsg(null);
        setPendingReview(evt.review);
        setAssertions(evt.review.assertions || []);
        setPreviewBlocks(evt.review.preview_blocks || []);
        setDiffs(evt.review.diffs || []);
        const initSoft: Record<string, string> = {};
        (evt.review.editable_soft_fields || []).forEach((f) => {
          initSoft[f.key] = f.value;
        });
        setSoftFieldEdits(initSoft);
        setRunStatus("awaiting_review");
        setPhase("review");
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
          if (prev.some((i) => i.saved_path === nextItem.saved_path)) return prev;
          return [...prev, nextItem];
        });
        return;
      }

      if (evt.type === "run_completed") {
        setPendingCaptcha(null);
        setPendingReview(null);
        setManualTakeoverMsg(null);
        setLivePreview(null);
        setPaused(false);
        setRunStatus(evt.status);
        setResolvedOutputDir(evt.output_dir || "");
        setSummary(evt.summary || "");
        setAssertions(evt.assertions || []);
        if (evt.preview_blocks) setPreviewBlocks(evt.preview_blocks);
        if (evt.diffs) setDiffs(evt.diffs);
        if (Array.isArray(evt.items) && evt.items.length > 0) {
          setItems(evt.items);
        }
        setRunError(evt.error || null);
        setLastRunNeedsReflection(Boolean(evt.needs_reflection));
        setSteps((prev) =>
          prev.map((st) =>
            st.status === "running"
              ? {
                  ...st,
                  status: evt.status === "success" ? "done" : "warning",
                }
              : st
          )
        );
        setPhase("completed");
        setAborting(false);
      }
    },
    [applySnapshot]
  );

  const loadSkillConfig = useCallback(
    async (skillId: string) => {
      if (!bridge.connected || !bridge.authValid || !skillId) return;
      setConfigLoading(true);
      try {
        const res = await bridge.fetchLocal<LocalSkillConfigResponse>(
          `/api/skills/${encodeURIComponent(skillId)}/config`
        );
        if (res.ok && res.data) {
          setConfigValues(res.data.values || {});
          setSecretKeysSet(res.data.secret_keys_set || []);
          setIsConfigured(Boolean(res.data.isConfigured));
          setSecretDrafts({});
          setClearedSecrets(new Set());
          setConfigDirty(false);
          if (
            !res.data.isConfigured &&
            (res.data.local_config_schema || []).length > 0
          ) {
            setCardPanel("config");
          }
        }
      } finally {
        setConfigLoading(false);
      }
    },
    [bridge]
  );

  useEffect(() => {
    if (!open) return;
    void bridge.refreshHealth().then((ok) => {
      if (ok && activeSkill) void loadSkillConfig(activeSkill.id);
    });
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (open && bridge.connected && bridge.authValid && activeSkill) {
      void loadSkillConfig(activeSkill.id);
    }
  }, [open, bridge.connected, bridge.authValid, activeSkill?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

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

  // Polling fallback if WS drops while running
  useEffect(() => {
    if (
      !open ||
      (phase !== "running" && phase !== "review") ||
      !runId ||
      !bridge.connected
    ) {
      return;
    }
    const timer = setInterval(() => {
      if (wsOpenRef.current) return;
      void bridge
        .fetchLocal<SkillRunSnapshot>(`/api/runs/${encodeURIComponent(runId)}`)
        .then((res) => {
          if (res.ok && res.data) applySnapshot(res.data);
        });
    }, 1200);
    return () => clearInterval(timer);
  }, [open, phase, runId, bridge, applySnapshot]);

  async function handleSaveConfig(silent = false): Promise<boolean> {
    if (!activeSkill || configSaving) return false;
    setConfigSaving(true);
    try {
      const res = await bridge.fetchLocal<LocalSkillConfigResponse>(
        `/api/skills/${encodeURIComponent(activeSkill.id)}/config`,
        {
          method: "PUT",
          body: JSON.stringify({
            values: configValues,
            secrets: secretDrafts,
            clear_secrets: Array.from(clearedSecrets),
          }),
        }
      );
      if (!res.ok || !res.data) {
        onNotify(res.error || "保存本机配置失败");
        return false;
      }
      setConfigValues(res.data.values || {});
      setSecretKeysSet(res.data.secret_keys_set || []);
      setIsConfigured(Boolean(res.data.isConfigured));
      setSecretDrafts({});
      setClearedSecrets(new Set());
      setConfigDirty(false);
      if (res.data.isConfigured) {
        setCardPanel("params");
        void bridge.refreshSkills();
      }
      if (!silent) onNotify("技能本机配置已加密保存");
      return true;
    } finally {
      setConfigSaving(false);
    }
  }

  async function startExecution(targetSkill?: LocalSkillSummary) {
    const skillToRun = targetSkill || activeSkill;
    if (!skillToRun || startingRun) return;
    const isSameSelected = activeSkill?.id === skillToRun.id;

    // Select the target skill so execution view tracks it
    if (!isSameSelected) {
      setSelectedSkillId(skillToRun.id);
    }

    // Check local config readiness
    const configuredNow = isSameSelected ? isConfigured : skillToRun.isConfigured;
    if (skillToRun.local_config_schema.length > 0) {
      if (!isSameSelected && !configuredNow) {
        setExpandedSkillId(skillToRun.id);
        setCardPanel("config");
        onNotify(`请先完成「${skillToRun.name}」的本机配置`);
        return;
      }
      if (isSameSelected && (configDirty || !configuredNow)) {
        const ok = await handleSaveConfig(true);
        if (!ok) {
          setExpandedSkillId(skillToRun.id);
          setCardPanel("config");
          return;
        }
      }
    }

    // Resolve run params for the target skill
    const effectiveParams: Record<string, unknown> = isSameSelected
      ? { ...runParams }
      : Object.fromEntries(
          skillToRun.run_params_schema
            .filter((f) => f.default !== undefined && f.default !== null)
            .map((f) => [f.key, f.default])
        );

    // Validate required run_params_schema fields
    for (const field of skillToRun.run_params_schema) {
      if (!field.required) continue;
      const v = effectiveParams[field.key];
      const empty =
        v === undefined ||
        v === null ||
        (typeof v === "string" && !v.trim()) ||
        (Array.isArray(v) && v.length === 0);
      if (empty) {
        setExpandedSkillId(skillToRun.id);
        setCardPanel("params");
        onNotify(`请填写必填参数「${field.label}」`);
        return;
      }
    }

    setStartingRun(true);
    setLoggedDone(false);
    setSteps([]);
    setItems([]);
    setAssertions([]);
    setPreviewBlocks([]);
    setDiffs([]);
    setSummary("");
    setRunError(null);
    setPendingCaptcha(null);
    setPendingReview(null);
    setManualTakeoverMsg(null);
    setAborting(false);
    setPaused(false);
    setLivePreview(null);

    try {
      const res = await bridge.fetchLocal<{
        run_id: string;
        skill_id: string;
        status: "running";
      }>(`/api/skills/${encodeURIComponent(skillToRun.id)}/run`, {
        method: "POST",
        body: JSON.stringify({
          params: {
            ...effectiveParams,
            _live_watch: liveWatch,
            _force_headed: forceHeaded,
          },
        }),
      });

      if (!res.ok || !res.data?.run_id) {
        onNotify(res.error || "启动技能失败");
        return;
      }
      runIdRef.current = res.data.run_id;
      setRunId(res.data.run_id);
      setLastRunNeedsReflection(false);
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
      const res = await bridge.fetchLocal(
        `/api/runs/${encodeURIComponent(runId)}/captcha`,
        {
          method: "POST",
          body: JSON.stringify({
            action,
            code: action === "submit" ? captchaCode.trim() : undefined,
          }),
        }
      );
      if (!res.ok) {
        onNotify(res.error || "提交验证码失败");
        return;
      }
      if (action === "submit") {
        setPendingCaptcha(null);
        setCaptchaCode("");
      } else if (action === "manual_done") {
        setPendingCaptcha(null);
        setManualTakeoverMsg(null);
      }
    } finally {
      setSubmittingCaptcha(false);
    }
  }

  async function handleTogglePause() {
    if (!runId || togglingPause) return;
    const nextPaused = !paused;
    setTogglingPause(true);
    try {
      const res = await bridge.fetchLocal(
        `/api/runs/${encodeURIComponent(runId)}/${nextPaused ? "pause" : "resume"}`,
        { method: "POST" }
      );
      if (!res.ok) {
        onNotify(res.error || (nextPaused ? "暂停失败" : "继续执行失败"));
        return;
      }
      setPaused(nextPaused);
      onNotify(nextPaused ? "已暂停智能体，将在当前步骤停下" : "已恢复自动执行");
    } finally {
      setTogglingPause(false);
    }
  }

  async function handleToggleLiveWatch(nextEnabled: boolean) {
    setLiveWatch(nextEnabled);
    if (!nextEnabled) setLivePreview(null);
    if (!runId || (phase !== "running" && phase !== "review")) return;
    await bridge.fetchLocal(
      `/api/runs/${encodeURIComponent(runId)}/watch`,
      {
        method: "POST",
        body: JSON.stringify({ enabled: nextEnabled }),
      }
    );
  }

  async function handleReviewDecision(approved: boolean) {
    if (!runId || submittingReview) return;
    setSubmittingReview(true);
    try {
      const res = await bridge.fetchLocal(
        `/api/runs/${encodeURIComponent(runId)}/commit`,
        {
          method: "POST",
          body: JSON.stringify({
            approved,
            edited_soft_fields: softFieldEdits,
          }),
        }
      );
      if (!res.ok) {
        onNotify(res.error || "红线校验未通过，禁止放行");
        return;
      }
      setPendingReview(null);
      setPhase((prev) => (prev === "review" ? "running" : prev));
    } finally {
      setSubmittingReview(false);
    }
  }

  async function handleExportSkill(skill: LocalSkillSummary) {
    if (exportingSkillId) return;
    setExportingSkillId(skill.id);
    try {
      const res = await bridge.fetchLocal<{
        ok: boolean;
        filename: string;
        saved_path: string;
        size_bytes: number;
      }>(`/api/skills/${encodeURIComponent(skill.id)}/export`, {
        method: "POST",
      });
      if (!res.ok || !res.data) {
        onNotify(res.error || "导出技能压缩包失败");
        return;
      }
      onNotify(`已导出最新技能包：${res.data.filename}（已保存至下载目录并在访达显示）`);
    } finally {
      setExportingSkillId(null);
    }
  }

  async function handleAbort() {
    if (!runId || aborting) return;
    setAborting(true);
    const res = await bridge.fetchLocal(
      `/api/runs/${encodeURIComponent(runId)}/abort`,
      { method: "POST" }
    );
    if (!res.ok) {
      setAborting(false);
      onNotify(res.error || "中止任务失败");
    } else {
      onNotify("正在中止本地任务...");
    }
  }

  async function handleOpenFolder(folderPath?: string) {
    const folder = folderPath || resolvedOutputDir || "~/.dawn";
    const res = await bridge.fetchLocal("/api/system/open-folder", {
      method: "POST",
      body: JSON.stringify({ folder_path: folder }),
    });
    if (!res.ok) onNotify(res.error || "无法打开本地目录");
  }

  async function handleLogCompletionToBoard() {
    if (!activeSkill || loggingCompletion || loggedDone) return;
    setLoggingCompletion(true);
    try {
      const res = await fetch("/api/skills/log-completion", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          skill_id: activeSkill.id,
          skill_name: activeSkill.name,
          summary_title: `已完成本地技能：${activeSkill.name}`,
          summary_note: summary || `输出 ${items.length} 个本地文件`,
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

  async function handleUninstallSkill(skill: LocalSkillSummary) {
    const res = await bridge.fetchLocal(
      `/api/skills/${encodeURIComponent(skill.id)}`,
      { method: "DELETE" }
    );
    if (res.ok) {
      onNotify(`已卸载技能「${skill.name}」`);
      const next = await bridge.refreshSkills();
      setSelectedSkillId(next[0]?.id || "");
      setPhase("idle");
    } else {
      onNotify(res.error || "卸载失败");
    }
  }

  // --- Zero-Code Skill Package Upload & Auto-Adapt ---

  async function handleUploadFile(file: File) {
    setImportPreviewing(true);
    setImportFilename(file.name);
    setImportPreview(null);
    try {
      const arrayBuf = await file.arrayBuffer();
      const bytes = new Uint8Array(arrayBuf);
      let binary = "";
      const chunk = 0x8000;
      for (let i = 0; i < bytes.length; i += chunk) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
      }
      const b64 = btoa(binary);
      const res = await bridge.fetchLocal<ImportPreviewResponse>(
        "/api/skills/import/preview",
        {
          method: "POST",
          body: JSON.stringify({
            filename: file.name,
            content_base64: b64,
          }),
        }
      );
      if (!res.ok || !res.data) {
        onNotify(res.error || "读取与适配技能包失败");
        return;
      }
      setImportPreview(res.data);
      setImportYamlDraft(res.data.manifest_yaml);
      onNotify("已自动阅读并完成技能清单适配，请确认后安装");
    } finally {
      setImportPreviewing(false);
    }
  }

  async function handlePreviewPastedMarkdown() {
    if (!importRawMd.trim()) {
      onNotify("请粘贴 SKILL.md 说明书内容或上传技能包");
      return;
    }
    setImportPreviewing(true);
    setImportPreview(null);
    try {
      const res = await bridge.fetchLocal<ImportPreviewResponse>(
        "/api/skills/import/preview",
        {
          method: "POST",
          body: JSON.stringify({
            filename: importFilename.trim() || "SKILL.md",
            raw_text: importRawMd,
          }),
        }
      );
      if (!res.ok || !res.data) {
        onNotify(res.error || "自动解析 SKILL.md 失败");
        return;
      }
      setImportPreview(res.data);
      setImportYamlDraft(res.data.manifest_yaml);
      onNotify("已自动阅读并生成标准 skill.yaml");
    } finally {
      setImportPreviewing(false);
    }
  }

  async function handleCommitImport() {
    if (!importPreview || importCommitting) return;
    setImportCommitting(true);
    try {
      const res = await bridge.fetchLocal<{
        ok: boolean;
        skill: LocalSkillSummary;
      }>("/api/skills/import/commit", {
        method: "POST",
        body: JSON.stringify({
          staging_id: importPreview.staging_id,
          manifest_yaml: importYamlDraft,
          overwrite: true,
        }),
      });
      if (!res.ok || !res.data?.skill) {
        onNotify(res.error || "安装技能失败");
        return;
      }
      const installed = res.data.skill;
      await bridge.refreshSkills();
      setSelectedSkillId(installed.id);
      setImportPreview(null);
      setImportRawMd("");
      setImportFilename("");
      setPhase("idle");
      setActiveTab("run");
      onNotify(`技能「${installed.name}」已热加载上线，可直接使用`);
    } finally {
      setImportCommitting(false);
    }
  }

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
            className="relative z-10 w-full max-w-[560px] h-full bg-[#FAF6F0]/95 backdrop-blur-xl border-l border-[rgba(31,28,24,0.08)] shadow-2xl flex flex-col"
          >
            {/* Header */}
            <div className="px-6 pt-5 pb-3.5 border-b border-[rgba(31,28,24,0.06)] space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <BookOpen
                      size={17}
                      strokeWidth={1.6}
                      className="text-[#D46A43] shrink-0"
                    />
                    <h2 className="font-serif-journal text-[20px] font-semibold text-[#1F1C18] truncate">
                      技能手札 · 本地运行时
                    </h2>
                  </div>
                  <div className="mt-1 flex items-center gap-2 flex-wrap text-[11px]">
                    <span
                      className={`inline-flex items-center gap-1.5 ${
                        engineReady ? "text-[#3F5343]" : "text-[#8A8075]"
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          engineReady ? "bg-[#6B7C6E]" : "bg-[#9A9084]"
                        }`}
                      />
                      {engineReady
                        ? `L1 / L2 / L3 底座在线 v${bridge.engineVersion || "1.1.0"}`
                        : bridge.connected
                          ? "引擎待验证令牌"
                          : "本机引擎未连接"}
                    </span>
                    {engineReady && (
                      <span className="px-2 py-0.5 rounded-full bg-[#EEF3EF] text-[#3F5343] font-medium">
                        {visibleSkills.length} 个已挂载技能
                      </span>
                    )}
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

              {/* 3 Clean Tabs */}
              <div className="inline-flex items-center p-1 rounded-full bg-[#EFECE5]/90 border border-[rgba(31,28,24,0.06)]">
                {(
                  [
                    { id: "run", label: "技能执行", icon: Layers },
                    { id: "import", label: "上传适配 Skill", icon: Upload },
                    { id: "diagnostics", label: "引擎与体检", icon: Activity },
                  ] as const
                ).map((t) => {
                  const Icon = t.icon;
                  const active = activeTab === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setActiveTab(t.id)}
                      className={`h-[30px] px-3 rounded-full text-[12px] font-medium inline-flex items-center gap-1.5 transition-all cursor-pointer ${
                        active
                          ? "bg-white text-[#1F1C18] shadow-2xs"
                          : "text-[#635B52] hover:text-[#1F1C18]"
                      }`}
                    >
                      <Icon size={12.5} strokeWidth={1.7} />
                      <span>{t.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto px-6 py-4 space-y-4">
              {!engineReady ? (
                /* Graceful offline guidance */
                <div className="rounded-[18px] bg-white border border-[rgba(31,28,24,0.07)] p-5 space-y-3.5 shadow-2xs">
                  <div className="flex items-start gap-3">
                    <div className="w-9 h-9 rounded-2xl bg-[#FAF6F0] border border-[rgba(31,28,24,0.07)] flex items-center justify-center text-[#635B52] shrink-0">
                      <Monitor size={18} strokeWidth={1.6} />
                    </div>
                    <div className="space-y-1">
                      <h3 className="text-[14px] font-semibold text-[#1F1C18]">
                        {bridge.connected && !bridge.authValid
                          ? "已检测到本地技能引擎，尚未通过令牌握手"
                          : bridge.isNativeInjected
                            ? "Mac 桌面端已就绪，正在等待本地引擎响应"
                            : "当前在纯网页模式，请打开 Mac 版 Nova 桌面端"}
                      </h3>
                      <p className="text-[12.5px] leading-relaxed text-[#635B52]">
                        {bridge.connected && !bridge.authValid
                          ? "本地引擎正在 127.0.0.1:8765 运行，但缺少匹配的桥接令牌。请在 Mac 桌面端打开，或在本地开发设置中填入 DAWN_BRIDGE_TOKEN。"
                          : bridge.isNativeInjected
                            ? "本地引擎（127.0.0.1:8765）可能仍在启动或暂未响应。请点击下方「重新检测」，或在菜单栏 Nova 图标中点击「重启本地技能引擎 / 查看引擎日志」。"
                            : "Nova 本地技能运行时由 Mac 桌面端托管，提供 L1 本地文件、L2 持久化浏览器与 L3 原生桌面操控能力；凭证与 Cookie 仅存本机。"}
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
              ) : activeTab === "diagnostics" ? (
                <FoundationDiagnosticsPanel
                  bridge={bridge}
                  onNotify={onNotify}
                />
              ) : activeTab === "import" ? (
                /* Zero-Code Skill Package Upload & Auto-Adapter */
                <div className="space-y-4">
                  <div className="rounded-[18px] bg-white border border-[rgba(31,28,24,0.07)] p-4 space-y-3 shadow-2xs">
                    <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[#1F1C18]">
                      <Sparkles size={15} className="text-[#D46A43]" />
                      <span>上传封装好的 Skill 包，基座自动阅读并适配</span>
                    </div>
                    <p className="text-[12px] leading-relaxed text-[#635B52]">
                      支持上传 <code className="px-1 py-0.5 rounded bg-[#FAF6F0]">.zip</code> 技能包、标准{" "}
                      <code className="px-1 py-0.5 rounded bg-[#FAF6F0]">SKILL.md</code> 说明书或{" "}
                      <code className="px-1 py-0.5 rounded bg-[#FAF6F0]">skill.yaml</code>
                      。无需手写前端或 Swift 代码：含 <code className="px-1 py-0.5 rounded bg-[#FAF6F0]">executor.py</code> 自动热加载，纯{" "}
                      <code className="px-1 py-0.5 rounded bg-[#FAF6F0]">SKILL.md</code> 自动生成表单并由 L1/L2/L3 工具引擎直接驱动。
                    </p>

                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".zip,.dawn-skill,.md,.yaml,.yml,.txt"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void handleUploadFile(f);
                        e.target.value = "";
                      }}
                    />

                    <button
                      type="button"
                      disabled={importPreviewing}
                      onClick={() => fileInputRef.current?.click()}
                      className="w-full py-6 px-4 rounded-2xl border-2 border-dashed border-[rgba(212,106,67,0.32)] bg-[#FAF6F0]/70 hover:bg-[#FDF6EE] transition-colors flex flex-col items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                    >
                      {importPreviewing ? (
                        <Loader2
                          size={22}
                          className="text-[#D46A43] animate-spin"
                        />
                      ) : (
                        <FileUp
                          size={22}
                          strokeWidth={1.6}
                          className="text-[#D46A43]"
                        />
                      )}
                      <span className="text-[13px] font-medium text-[#1F1C18]">
                        {importPreviewing
                          ? "正在自动阅读并适配技能清单..."
                          : "点击选择 .zip 技能包或 SKILL.md 文件"}
                      </span>
                      <span className="text-[11px] text-[#8A8075]">
                        安装至本机 ~/.dawn/installed_skills/，热加载即刻可用
                      </span>
                    </button>

                    <div className="space-y-1.5 pt-1">
                      <label className="text-[11.5px] font-medium text-[#635B52]">
                        或直接粘贴 SKILL.md 说明书文本：
                      </label>
                      <textarea
                        rows={4}
                        value={importRawMd}
                        onChange={(e) => setImportRawMd(e.target.value)}
                        placeholder={"# 我的业务技能\n说明这个技能的目标、输入文件、处理规则和输出要求..."}
                        className="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[rgba(31,28,24,0.08)] text-[12px] text-[#1F1C18] placeholder:text-[#9A9084] focus:outline-none"
                      />
                      <div className="flex justify-end">
                        <button
                          type="button"
                          disabled={importPreviewing || !importRawMd.trim()}
                          onClick={() => void handlePreviewPastedMarkdown()}
                          className="h-[32px] px-3.5 rounded-full bg-[#1F1C18] text-[#FAF6F0] text-[11.5px] font-medium cursor-pointer disabled:opacity-45"
                        >
                          自动阅读并生成适配清单
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Adaptation Preview & 1-Click Install */}
                  {importPreview && (
                    <div className="rounded-[18px] bg-white border border-[#6B7C6E]/30 p-4 space-y-3 shadow-2xs">
                      <div className="flex items-center justify-between gap-2">
                        <div className="text-[13px] font-semibold text-[#1F1C18]">
                          自动适配报告 · {importFilename || "SKILL.md"}
                        </div>
                        <span className="px-2 py-0.5 rounded-full bg-[#EEF3EF] text-[#3F5343] text-[11px] font-medium">
                          {modeBadge(importPreview.detected_mode)}
                        </span>
                      </div>

                      <div className="space-y-1.5">
                        {importPreview.adapt_checks.map((c) => (
                          <div
                            key={c.id}
                            className="flex items-start gap-2 text-[11.5px]"
                          >
                            {c.ok ? (
                              <CheckCircle2
                                size={13}
                                className="text-[#526556] mt-0.5 shrink-0"
                              />
                            ) : (
                              <AlertTriangle
                                size={13}
                                className="text-[#E5A24B] mt-0.5 shrink-0"
                              />
                            )}
                            <div>
                              <span className="font-medium text-[#1F1C18]">
                                {c.label}
                              </span>
                              {c.detail && (
                                <span className="text-[#635B52] ml-1.5">
                                  — {c.detail}
                                </span>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>

                      {importPreview.warnings.length > 0 && (
                        <div className="rounded-xl bg-[#FDF4E6] border border-[#E5A24B]/30 px-3 py-2 text-[11.5px] text-[#8A5A2B] space-y-0.5">
                          {importPreview.warnings.map((w, i) => (
                            <p key={i}>• {w}</p>
                          ))}
                        </div>
                      )}

                      <div className="space-y-1">
                        <label className="text-[11px] font-medium text-[#635B52]">
                          自动生成的 skill.yaml（可按需微调后安装）：
                        </label>
                        <textarea
                          rows={8}
                          value={importYamlDraft}
                          onChange={(e) => setImportYamlDraft(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[rgba(31,28,24,0.08)] font-mono text-[11px] text-[#1F1C18] focus:outline-none"
                        />
                      </div>

                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setImportPreview(null)}
                          className="h-[34px] px-3.5 rounded-full bg-[#FAF6F0] text-[#635B52] text-[12px] cursor-pointer"
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          disabled={importCommitting}
                          onClick={() => void handleCommitImport()}
                          className="h-[34px] px-4 rounded-full bg-[#1F1C18] hover:bg-[#332E28] text-[#FAF6F0] text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          {importCommitting ? (
                            <Loader2 size={12} className="animate-spin" />
                          ) : (
                            <Check size={12} />
                          )}
                          <span>确认安装并立即启用</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ) : !activeSkill ? (
                /* Clean Empty State (Zero Pre-baked Business Skills) */
                <div className="rounded-[18px] bg-white border border-[rgba(31,28,24,0.07)] p-6 text-center space-y-4 shadow-2xs">
                  <div className="flex items-center justify-center gap-3">
                    <SkillLayerBadge layer="L1" variant="icon" size="md" />
                    <SkillLayerBadge layer="L2" variant="icon" size="md" />
                    <SkillLayerBadge layer="L3" variant="icon" size="md" />
                  </div>
                  <div className="space-y-1">
                    <h3 className="font-serif-journal text-[17px] font-semibold text-[#1F1C18]">
                      底座引擎已就绪（L1 / L2 / L3 在线）
                    </h3>
                    <p className="text-[12.5px] text-[#635B52] leading-relaxed max-w-[360px] mx-auto">
                      当前尚未挂载具体业务技能。你可以直接上传封装好的{" "}
                      <code className="px-1 rounded bg-[#FAF6F0]">.zip</code> 或{" "}
                      <code className="px-1 rounded bg-[#FAF6F0]">SKILL.md</code>{" "}
                      技能包自动适配，或先运行一键底座体检。
                    </p>
                  </div>
                  <div className="flex items-center justify-center gap-2 pt-1 flex-wrap">
                    <button
                      type="button"
                      onClick={() => setActiveTab("import")}
                      className="h-[36px] px-4 rounded-full bg-[#1F1C18] hover:bg-[#332E28] text-[#FAF6F0] text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Upload size={13} />
                      <span>上传并适配首个 Skill</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab("diagnostics")}
                      className="h-[36px] px-4 rounded-full bg-[#FAF6F0] hover:bg-[#EFECE5] border border-[rgba(31,28,24,0.08)] text-[12px] text-[#3F3A34] inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Activity size={13} />
                      <span>打开底座能力体检台</span>
                    </button>
                  </div>
                </div>
              ) : phase === "idle" ? (
                /* Unified Multi-Skill Compact Card List (Each Skill = 1 Self-Contained Card) */
                <div className="space-y-3">
                  {visibleSkills.map((sk) => {
                    const isSelected = activeSkill?.id === sk.id;
                    const isExpanded = expandedSkillId === sk.id;
                    const configured = isSelected
                      ? isConfigured
                      : sk.isConfigured;
                    const hasLocalConfig = sk.local_config_schema.length > 0;
                    const paramCount = sk.run_params_schema.length;

                    const openCardPanel = (panel: "params" | "config" | "evolution") => {
                      if (isExpanded && cardPanel === panel) {
                        setExpandedSkillId(null);
                        return;
                      }
                      setSelectedSkillId(sk.id);
                      setCardPanel(panel);
                      setExpandedSkillId(sk.id);
                    };

                    return (
                      <div
                        key={sk.id}
                        className={`rounded-[18px] bg-white border transition-all shadow-2xs overflow-hidden ${
                          isExpanded
                            ? "border-[#1F1C18]/20 shadow-xs"
                            : "border-[rgba(31,28,24,0.08)] hover:border-[rgba(31,28,24,0.16)]"
                        }`}
                      >
                        {/* Compact Card Header & Quick Action Bar */}
                        <div className="p-3.5 space-y-2.5">
                          <div className="flex items-start gap-2.5">
                            <SkillLayerBadge
                              layer={sk.required_layers[0] || "L1"}
                              variant="icon"
                              size="md"
                              className="mt-0.5 shrink-0"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <h3 className="text-[14px] font-semibold text-[#1F1C18] leading-snug">
                                  {sk.name}
                                </h3>
                                {hasLocalConfig && (
                                  <span
                                    className={`text-[10px] px-1.5 py-0.5 rounded-full font-medium ${
                                      configured
                                        ? "bg-[#EEF3EF] text-[#3F5343]"
                                        : "bg-[#FDF4E6] text-[#B57622]"
                                    }`}
                                  >
                                    {configured ? "已就绪" : "待配置"}
                                  </span>
                                )}
                                <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-[#FAF6F0] border border-[rgba(31,28,24,0.06)] text-[#635B52]">
                                  {modeBadge(sk.execution_mode)}
                                </span>
                                {sk.required_layers.map((layer) => (
                                  <SkillLayerBadge
                                    key={layer}
                                    layer={layer}
                                    variant="pill"
                                    size="sm"
                                  />
                                ))}
                              </div>
                              {sk.short_desc && (
                                <p
                                  className={`text-[11.5px] text-[#635B52] mt-1 leading-relaxed ${
                                    isExpanded ? "" : "line-clamp-1"
                                  }`}
                                >
                                  {sk.short_desc}
                                </p>
                              )}
                            </div>
                          </div>

                          {/* Unified Inline Controls Row */}
                          <div className="flex items-center justify-between gap-2 pt-2 border-t border-[rgba(31,28,24,0.05)]">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              {hasLocalConfig && (
                                <button
                                  type="button"
                                  onClick={() => openCardPanel("config")}
                                  className={`h-[28px] px-2.5 rounded-full text-[11.5px] font-medium inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
                                    isExpanded && cardPanel === "config"
                                      ? "bg-[#1F1C18] text-[#FAF6F0] border-[#1F1C18]"
                                      : !configured
                                        ? "bg-[#FDF4E6] text-[#9A6017] border-[#E5A24B]/35 hover:bg-[#F9EAD2]"
                                        : "bg-[#FAF6F0] text-[#4E4A45] border-[rgba(31,28,24,0.08)] hover:bg-[#F2ECE2]"
                                  }`}
                                >
                                  <Settings2 size={11.5} />
                                  <span>配置</span>
                                  {!configured && (
                                    <span className="w-1.5 h-1.5 rounded-full bg-[#D46A43]" />
                                  )}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => openCardPanel("params")}
                                className={`h-[28px] px-2.5 rounded-full text-[11.5px] font-medium inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
                                  isExpanded && cardPanel === "params"
                                    ? "bg-[#1F1C18] text-[#FAF6F0] border-[#1F1C18]"
                                    : "bg-[#FAF6F0] text-[#4E4A45] border-[rgba(31,28,24,0.08)] hover:bg-[#F2ECE2]"
                                }`}
                              >
                                <SlidersHorizontal size={11.5} />
                                <span>
                                  {paramCount > 0 ? `参数 (${paramCount})` : "参数与监看"}
                                </span>
                                {isExpanded ? (
                                  <ChevronUp size={11.5} />
                                ) : (
                                  <ChevronDown size={11.5} />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => openCardPanel("evolution")}
                                title="查看该技能的持久记忆、AI 复盘提案与 SKILL.md 历史版本回滚"
                                className={`h-[28px] px-2.5 rounded-full text-[11.5px] font-medium inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
                                  isExpanded && cardPanel === "evolution"
                                    ? "bg-[#1F1C18] text-[#FAF6F0] border-[#1F1C18]"
                                    : "bg-[#FAF6F0] text-[#4E4A45] border-[rgba(31,28,24,0.08)] hover:bg-[#F2ECE2]"
                                }`}
                              >
                                <Sparkles size={11.5} />
                                <span>记忆与进化</span>
                              </button>
                              <button
                                type="button"
                                disabled={exportingSkillId === sk.id}
                                onClick={() => void handleExportSkill(sk)}
                                title="导出当前最新版本的技能 .zip 压缩包（含脱敏记忆，不含本机账号密码）"
                                className="h-[28px] px-2.5 rounded-full text-[11.5px] font-medium inline-flex items-center gap-1.5 border bg-[#FAF6F0] text-[#4E4A45] border-[rgba(31,28,24,0.08)] hover:bg-[#F2ECE2] transition-colors cursor-pointer disabled:opacity-50"
                              >
                                {exportingSkillId === sk.id ? (
                                  <Loader2 size={11.5} className="animate-spin" />
                                ) : (
                                  <Download size={11.5} />
                                )}
                                <span>下载包</span>
                              </button>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              {sk.source === "installed" && (
                                <button
                                  type="button"
                                  onClick={() => void handleUninstallSkill(sk)}
                                  title="卸载该技能"
                                  className="h-[28px] w-[28px] rounded-full text-[#9A9084] hover:text-[#D46A43] hover:bg-[#FBEFE9] inline-flex items-center justify-center transition-colors cursor-pointer"
                                >
                                  <Trash2 size={13} />
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={startingRun}
                                onClick={() => void startExecution(sk)}
                                className="h-[28px] px-3.5 rounded-full bg-[#1F1C18] hover:bg-[#332E28] text-[#FAF6F0] text-[11.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shadow-2xs"
                              >
                                {startingRun && isSelected ? (
                                  <Loader2 size={11.5} className="animate-spin" />
                                ) : (
                                  <Play size={11} />
                                )}
                                <span>执行</span>
                              </button>
                            </div>
                          </div>
                        </div>

                        {/* Collapsible Inline Config / Params Body Inside the Same Card */}
                        {isExpanded && isSelected && (
                          <div className="px-3.5 pb-3.5 pt-3 border-t border-[rgba(31,28,24,0.06)] bg-[#FAF6F0]/45 space-y-3">
                            {cardPanel === "config" && hasLocalConfig ? (
                              configLoading ? (
                                <div className="py-3 flex items-center gap-2 text-[12px] text-[#8A8075]">
                                  <Loader2 size={13} className="animate-spin" />
                                  <span>读取配置中...</span>
                                </div>
                              ) : (
                                <>
                                  <SchemaFormRenderer
                                    fields={sk.local_config_schema}
                                    values={configValues}
                                    onChange={(k, v) => {
                                      setConfigValues((prev) => ({
                                        ...prev,
                                        [k]: v,
                                      }));
                                      setConfigDirty(true);
                                    }}
                                    secretKeysSet={secretKeysSet}
                                    secretDrafts={secretDrafts}
                                    clearedSecrets={clearedSecrets}
                                    onSecretDraftChange={(k, v) => {
                                      setSecretDrafts((prev) => ({
                                        ...prev,
                                        [k]: v,
                                      }));
                                      setConfigDirty(true);
                                    }}
                                    onToggleClearSecret={(k, clr) => {
                                      setClearedSecrets((prev) => {
                                        const next = new Set(prev);
                                        if (clr) next.add(k);
                                        else next.delete(k);
                                        return next;
                                      });
                                      setConfigDirty(true);
                                    }}
                                  />
                                  <div className="flex items-center justify-between pt-1">
                                    <button
                                      type="button"
                                      onClick={() => setExpandedSkillId(null)}
                                      className="text-[11.5px] text-[#8A8075] hover:text-[#1F1C18] cursor-pointer"
                                    >
                                      收起
                                    </button>
                                    <button
                                      type="button"
                                      disabled={configSaving}
                                      onClick={() => void handleSaveConfig(false)}
                                      className="h-[32px] px-4 rounded-full bg-[#1F1C18] text-[#FAF6F0] text-[11.5px] font-medium cursor-pointer disabled:opacity-50"
                                    >
                                      {configSaving ? "保存中..." : "保存本机配置"}
                                    </button>
                                  </div>
                                </>
                              )
                            ) : cardPanel === "evolution" ? (
                              <SkillEvolutionInlinePanel
                                skillId={sk.id}
                                bridge={bridge}
                                onNotify={onNotify}
                              />
                            ) : (
                              <>
                                {sk.run_params_schema.length > 0 ? (
                                  <SchemaFormRenderer
                                    fields={sk.run_params_schema}
                                    values={runParams}
                                    onChange={(k, v) =>
                                      setRunParams((prev) => ({ ...prev, [k]: v }))
                                    }
                                  />
                                ) : (
                                  <p className="text-[12px] text-[#8A8075]">
                                    该技能无需额外输入参数，可直接启动执行。
                                  </p>
                                )}

                                {/* Compact Live Supervision & Visibility Strip */}
                                <div className="rounded-xl bg-white border border-[rgba(31,28,24,0.06)] px-3 py-2.5 flex flex-wrap items-center justify-between gap-2">
                                  <span className="text-[11.5px] font-medium text-[#1F1C18] inline-flex items-center gap-1.5">
                                    <Eye size={12.5} className="text-[#6B7C6E]" />
                                    <span>实时监看</span>
                                  </span>
                                  <div className="flex flex-wrap items-center gap-3">
                                    <label className="inline-flex items-center gap-1.5 text-[11.5px] text-[#4E4A45] cursor-pointer select-none">
                                      <input
                                        type="checkbox"
                                        checked={liveWatch}
                                        onChange={(e) => setLiveWatch(e.target.checked)}
                                        className="rounded border-[rgba(31,28,24,0.25)] accent-[#1F1C18]"
                                      />
                                      <span>抽屉画面</span>
                                    </label>
                                    <label className="inline-flex items-center gap-1.5 text-[11.5px] text-[#4E4A45] cursor-pointer select-none">
                                      <input
                                        type="checkbox"
                                        checked={forceHeaded}
                                        onChange={(e) => setForceHeaded(e.target.checked)}
                                        className="rounded border-[rgba(31,28,24,0.25)] accent-[#1F1C18]"
                                      />
                                      <span>弹出浏览器</span>
                                    </label>
                                  </div>
                                </div>

                                <div className="flex items-center justify-between gap-2 pt-1">
                                  <button
                                    type="button"
                                    onClick={() => setExpandedSkillId(null)}
                                    className="text-[11.5px] text-[#8A8075] hover:text-[#1F1C18] cursor-pointer"
                                  >
                                    收起
                                  </button>
                                  <button
                                    type="button"
                                    disabled={startingRun}
                                    onClick={() => void startExecution(sk)}
                                    className="h-[34px] px-5 rounded-full bg-[#1F1C18] hover:bg-[#332E28] text-[#FAF6F0] text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shadow-2xs"
                                  >
                                    {startingRun ? (
                                      <Loader2 size={12.5} className="animate-spin" />
                                    ) : (
                                      <Play size={12} />
                                    )}
                                    <span>开始执行</span>
                                  </button>
                                </div>
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                /* Running / Review / Completed View */
                <>
                  {/* Compact Active Skill Header */}
                  <div className="rounded-[18px] bg-white border border-[rgba(31,28,24,0.07)] px-4 py-3 shadow-2xs">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <SkillLayerBadge
                        layer={activeSkill.required_layers[0] || "L1"}
                        variant="icon"
                        size="sm"
                        className="shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <h3 className="text-[13.5px] font-semibold text-[#1F1C18] truncate">
                            {activeSkill.name}
                          </h3>
                          <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-[#FAF6F0] border border-[rgba(31,28,24,0.07)] text-[#635B52]">
                            {modeBadge(activeSkill.execution_mode)}
                          </span>
                          {activeSkill.required_layers.map((layer) => (
                            <SkillLayerBadge
                              key={layer}
                              layer={layer}
                              variant="pill"
                              size="sm"
                            />
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Running / Review / Completed Body */}
                  <div className="space-y-4">
                      {/* Status & Emergency Stop / Abort Bar */}
                      <div className="rounded-[18px] bg-white border border-[rgba(31,28,24,0.07)] p-4 space-y-3 shadow-2xs">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 text-[13px] font-semibold text-[#1F1C18]">
                            {phase === "running" ? (
                              <Loader2
                                size={15}
                                className="animate-spin text-[#D46A43]"
                              />
                            ) : phase === "review" ? (
                              <ShieldAlert
                                size={15}
                                className="text-[#E5A24B]"
                              />
                            ) : runStatus === "success" ? (
                              <CheckCircle2
                                size={15}
                                className="text-[#6B7C6E]"
                              />
                            ) : (
                              <XCircle size={15} className="text-[#D46A43]" />
                            )}
                            <span>
                              {phase === "running"
                                ? paused
                                  ? "已暂停（等待你点击继续）"
                                  : "本地引擎执行中"
                                : phase === "review"
                                  ? "等待人工红线过目放行"
                                  : runStatus === "success"
                                    ? "执行完成"
                                    : runStatus === "emergency_stopped"
                                      ? "已触发 50ms 物理急停"
                                      : runStatus === "aborted"
                                        ? "已中止"
                                        : "执行结束（含提醒）"}
                            </span>
                          </div>

                          {(phase === "running" || phase === "review") && (
                            <div className="flex items-center gap-1.5 flex-wrap justify-end">
                              <button
                                type="button"
                                onClick={() => void handleToggleLiveWatch(!liveWatch)}
                                title={liveWatch ? "关闭实时画面监看" : "开启实时画面监看"}
                                className={`h-[28px] px-2.5 rounded-full text-[11.5px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors ${
                                  liveWatch
                                    ? "bg-[#EEF3EF] text-[#3F5343] hover:bg-[#E2ECE4]"
                                    : "bg-[#FAF6F0] text-[#8A8075] hover:text-[#1F1C18]"
                                }`}
                              >
                                {liveWatch ? <Eye size={11} /> : <EyeOff size={11} />}
                                <span>{liveWatch ? "监看中" : "监看关"}</span>
                              </button>
                              {phase === "running" && (
                                <button
                                  type="button"
                                  disabled={togglingPause}
                                  onClick={() => void handleTogglePause()}
                                  className={`h-[28px] px-3 rounded-full text-[11.5px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors ${
                                    paused
                                      ? "bg-[#1F1C18] text-[#FAF6F0] hover:bg-[#332E28]"
                                      : "bg-[#FDF4E6] text-[#9A6017] hover:bg-[#F8E7CD]"
                                  }`}
                                >
                                  {paused ? <Play size={10} /> : <Pause size={10} />}
                                  <span>{paused ? "继续" : "暂停"}</span>
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={aborting}
                                onClick={() => void handleAbort()}
                                className="h-[28px] px-3 rounded-full bg-[#FBEFE9] hover:bg-[#F7DFD2] text-[#A54A2A] text-[11.5px] font-medium inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Square size={10} />
                                <span>中止</span>
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void bridge.triggerEmergencyStop(
                                    "用户在抽屉点击紧急急停"
                                  )
                                }
                                className="h-[28px] px-3 rounded-full bg-[#D46A43] hover:bg-[#BC5631] text-white text-[11.5px] font-medium cursor-pointer"
                              >
                                物理急停
                              </button>
                            </div>
                          )}
                        </div>

                        {summary && (
                          <p className="text-[12.5px] text-[#4E4A45] leading-relaxed">
                            {summary}
                          </p>
                        )}
                        {runError && (
                          <p className="text-[12px] text-[#A54A2A] bg-[#FBEFE9] px-3 py-2 rounded-xl">
                            {runError}
                          </p>
                        )}

                        {/* Steps timeline */}
                        {steps.length > 0 && (
                          <div className="space-y-1.5 pt-1">
                            {steps.map((st) => (
                              <div
                                key={st.step_id}
                                className="flex items-start justify-between gap-2 text-[12px]"
                              >
                                <div className="flex items-start gap-2 min-w-0">
                                  {st.status === "done" ? (
                                    <CheckCircle2
                                      size={13}
                                      className="text-[#6B7C6E] mt-0.5 shrink-0"
                                    />
                                  ) : st.status === "running" &&
                                    phase !== "completed" ? (
                                    <Loader2
                                      size={13}
                                      className="text-[#D46A43] animate-spin mt-0.5 shrink-0"
                                    />
                                  ) : st.status === "error" ? (
                                    <XCircle
                                      size={13}
                                      className="text-[#D46A43] mt-0.5 shrink-0"
                                    />
                                  ) : (
                                    <AlertTriangle
                                      size={13}
                                      className="text-[#E5A24B] mt-0.5 shrink-0"
                                    />
                                  )}
                                  <div className="min-w-0">
                                    <div className="text-[#1F1C18]">
                                      {st.label}
                                    </div>
                                    {st.detail && (
                                      <div className="text-[11px] text-[#8A8075] truncate">
                                        {st.detail}
                                      </div>
                                    )}
                                  </div>
                                </div>
                                {st.progress && (
                                  <span className="text-[11px] text-[#8A8075] tabular shrink-0">
                                    {st.progress.current}/{st.progress.total}
                                  </span>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Live Browser Operation Monitor */}
                      {(phase === "running" || phase === "review") && liveWatch && (
                        <div className="rounded-[18px] bg-white border border-[rgba(31,28,24,0.08)] overflow-hidden shadow-2xs">
                          <button
                            type="button"
                            onClick={() => setLivePreviewExpanded((v) => !v)}
                            className="w-full px-4 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-[#FAF6F0]/50 cursor-pointer"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="w-2 h-2 rounded-full bg-[#6B7C6E] animate-pulse shrink-0" />
                              <span className="text-[12.5px] font-semibold text-[#1F1C18] shrink-0">
                                智能体实时操作画面
                              </span>
                              {livePreview?.title && (
                                <span className="text-[11px] text-[#8A8075] truncate">
                                  · {livePreview.title}
                                </span>
                              )}
                            </div>
                            {livePreviewExpanded ? (
                              <ChevronUp size={14} className="text-[#8A8075] shrink-0" />
                            ) : (
                              <ChevronDown size={14} className="text-[#8A8075] shrink-0" />
                            )}
                          </button>
                          {livePreviewExpanded && (
                            <div className="px-3 pb-3 pt-1 border-t border-[rgba(31,28,24,0.05)] space-y-2">
                              {livePreview?.image_base64 ? (
                                <>
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img
                                    src={`data:image/jpeg;base64,${livePreview.image_base64}`}
                                    alt="智能体实时操作画面"
                                    className="w-full rounded-xl border border-[rgba(31,28,24,0.1)] bg-[#1F1C18]/5 object-contain max-h-[240px]"
                                  />
                                  {livePreview.url && (
                                    <div className="text-[11px] text-[#8A8075] truncate px-1">
                                      当前页面：{livePreview.url}
                                    </div>
                                  )}
                                </>
                              ) : (
                                <div className="py-6 text-center text-[12px] text-[#8A8075]">
                                  等待浏览器页面画面回传（约每 2 秒刷新一次）...
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Generic Graphical Captcha Loop Card */}
                      {pendingCaptcha && (
                        <div className="rounded-[18px] bg-white border border-[#E5A24B]/40 p-4 space-y-3 shadow-sm">
                          <div className="flex items-center justify-between">
                            <span className="text-[13px] font-semibold text-[#1F1C18]">
                              需要输入图形验证码（第 {pendingCaptcha.attempt} 次）
                            </span>
                            <button
                              type="button"
                              disabled={submittingCaptcha}
                              onClick={() => void handleCaptchaAction("refresh")}
                              className="text-[11.5px] text-[#D46A43] hover:underline cursor-pointer"
                            >
                              换一张
                            </button>
                          </div>
                          <p className="text-[12px] text-[#635B52]">
                            {pendingCaptcha.hint}
                          </p>
                          <div className="flex items-center gap-3 flex-wrap">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={`data:image/png;base64,${pendingCaptcha.image_base64}`}
                              alt="图形验证码"
                              className="h-[44px] rounded-lg border border-[rgba(31,28,24,0.12)] bg-white"
                            />
                            <input
                              ref={captchaInputRef}
                              type="text"
                              value={captchaCode}
                              onChange={(e) => setCaptchaCode(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                  e.preventDefault();
                                  void handleCaptchaAction("submit");
                                }
                              }}
                              placeholder="输入验证码"
                              className="flex-1 min-w-[120px] h-[38px] px-3 rounded-xl bg-[#FAF6F0] border border-[rgba(31,28,24,0.12)] text-[13px]"
                            />
                            <button
                              type="button"
                              disabled={submittingCaptcha}
                              onClick={() => void handleCaptchaAction("submit")}
                              className="h-[38px] px-4 rounded-full bg-[#1F1C18] text-[#FAF6F0] text-[12px] font-medium cursor-pointer"
                            >
                              继续
                            </button>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-[rgba(31,28,24,0.06)]">
                            <button
                              type="button"
                              disabled={submittingCaptcha}
                              onClick={() =>
                                void handleCaptchaAction("manual_done")
                              }
                              className="h-[34px] px-4 rounded-full bg-[#3F5343] hover:bg-[#324436] text-[#FAF6F0] text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                            >
                              <CheckCircle2 size={13} />
                              <span>我已完成登录，继续自动执行</span>
                            </button>
                            <button
                              type="button"
                              disabled={submittingCaptcha}
                              onClick={() =>
                                void handleCaptchaAction("manual_takeover")
                              }
                              className="h-[34px] px-3.5 rounded-full bg-[#FAF6F0] hover:bg-[#F2ECE2] border border-[rgba(31,28,24,0.1)] text-[#4E4A45] text-[12px] font-medium cursor-pointer disabled:opacity-50"
                            >
                              切到可见浏览器手动登录
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Manual Browser Takeover Card */}
                      {manualTakeoverMsg && (
                        <div className="rounded-[18px] bg-[#FDF4E6] border border-[#E5A24B]/35 p-4 space-y-3">
                          <p className="text-[12.5px] text-[#6A4519]">
                            {manualTakeoverMsg}
                          </p>
                          <button
                            type="button"
                            disabled={submittingCaptcha}
                            onClick={() =>
                              void handleCaptchaAction("manual_done")
                            }
                            className="h-[34px] px-4 rounded-full bg-[#1F1C18] text-[#FAF6F0] text-[12px] font-medium cursor-pointer"
                          >
                            我已完成登录，继续自动执行
                          </button>
                        </div>
                      )}

                      {/* Generic Red-Line Human Review View */}
                      {(pendingReview ||
                        assertions.length > 0 ||
                        previewBlocks.length > 0 ||
                        diffs.length > 0) && (
                        <div className="rounded-[18px] bg-white border border-[rgba(31,28,24,0.08)] p-4 space-y-3.5 shadow-2xs">
                          {assertions.length > 0 && (
                            <div className="space-y-1.5">
                              <div className="text-[12px] font-semibold text-[#1F1C18]">
                                自动校验通关单
                              </div>
                              {assertions.map((a) => (
                                <div
                                  key={a.id}
                                  className={`px-3 py-2 rounded-xl border text-[12px] flex items-start gap-2 ${
                                    a.passed
                                      ? "bg-[#EEF3EF]/75 border-[#6B7C6E]/25 text-[#2F4433]"
                                      : "bg-[#FBEFE9] border-[#D46A43]/30 text-[#A54A2A]"
                                  }`}
                                >
                                  {a.passed ? (
                                    <CheckCircle2
                                      size={14}
                                      className="mt-0.5 shrink-0"
                                    />
                                  ) : (
                                    <XCircle
                                      size={14}
                                      className="mt-0.5 shrink-0"
                                    />
                                  )}
                                  <div>
                                    <div className="font-medium">
                                      {a.label}
                                      {a.hard_block && !a.passed && (
                                        <span className="ml-1.5 text-[10.5px] px-1.5 py-0.5 rounded bg-[#D46A43] text-white">
                                          红线拦截
                                        </span>
                                      )}
                                    </div>
                                    {a.detail && (
                                      <div className="text-[11px] opacity-85 mt-0.5">
                                        {a.detail}
                                      </div>
                                    )}
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}

                          {/* Serif Provenance-Highlighted Preview Blocks */}
                          {previewBlocks.length > 0 && (
                            <div className="space-y-2">
                              <div className="text-[12px] font-semibold text-[#1F1C18]">
                                核对摘要与溯源预览
                              </div>
                              <div className="space-y-2">
                                {previewBlocks.map((b, idx) => (
                                  <div
                                    key={idx}
                                    className={`rounded-xl p-3 border ${
                                      b.highlight
                                        ? "bg-[#FDF6EC] border-[#E5A24B]/35"
                                        : "bg-[#FAF6F0]/80 border-[rgba(31,28,24,0.06)]"
                                    }`}
                                  >
                                    <div className="flex items-center justify-between gap-2 text-[11px] text-[#8A8075]">
                                      <span>{b.label}</span>
                                      {b.source?.file && (
                                        <span className="font-mono text-[10.5px]">
                                          {b.source.file}
                                          {b.source.row_number
                                            ? ` · 第 ${b.source.row_number} 行`
                                            : ""}
                                        </span>
                                      )}
                                    </div>
                                    <div className="font-serif-journal text-[13.5px] text-[#1F1C18] whitespace-pre-wrap mt-1 leading-relaxed">
                                      {b.value}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}

                          {/* Structured Diff Card */}
                          {diffs.length > 0 && (
                            <div className="space-y-1.5">
                              <div className="text-[12px] font-semibold text-[#1F1C18]">
                                与上次快照变更对比（Diff）
                              </div>
                              <div className="space-y-1">
                                {diffs.map((d) => (
                                  <div
                                    key={d.field}
                                    className="px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[rgba(31,28,24,0.06)] text-[11.5px] flex items-center justify-between gap-2"
                                  >
                                    <span className="font-medium text-[#1F1C18]">
                                      {d.label}
                                    </span>
                                    <span className="text-[#635B52] truncate">
                                      <span className="line-through opacity-60 mr-1.5">
                                        {d.old_value === null ||
                                        d.old_value === undefined
                                          ? "无"
                                          : String(d.old_value)}
                                      </span>
                                      →{" "}
                                      <span className="text-[#D46A43] font-medium">
                                        {d.new_value === null ||
                                        d.new_value === undefined
                                          ? "已移除"
                                          : String(d.new_value)}
                                      </span>
                                    </span>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}

                          {/* Editable Soft Fields & Red-Line Commit Gate */}
                          {pendingReview && (
                            <div className="space-y-3 pt-1 border-t border-[rgba(31,28,24,0.06)]">
                              {pendingReview.editable_soft_fields.map((sf) => (
                                <div key={sf.key} className="space-y-1">
                                  <label className="text-[11.5px] font-medium text-[#635B52]">
                                    {sf.label}（可人工微调）
                                  </label>
                                  <textarea
                                    rows={3}
                                    value={softFieldEdits[sf.key] ?? sf.value}
                                    onChange={(e) =>
                                      setSoftFieldEdits((prev) => ({
                                        ...prev,
                                        [sf.key]: e.target.value,
                                      }))
                                    }
                                    className="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[rgba(31,28,24,0.08)] text-[12.5px] text-[#1F1C18]"
                                  />
                                </div>
                              ))}

                              <div className="flex items-center justify-end gap-2">
                                <button
                                  type="button"
                                  disabled={submittingReview}
                                  onClick={() => void handleReviewDecision(false)}
                                  className="h-[34px] px-3.5 rounded-full bg-[#FAF6F0] text-[#635B52] text-[12px] cursor-pointer"
                                >
                                  取消交付
                                </button>
                                <button
                                  type="button"
                                  disabled={
                                    submittingReview || !pendingReview.can_commit
                                  }
                                  onClick={() => void handleReviewDecision(true)}
                                  className="h-[34px] px-4 rounded-full bg-[#1F1C18] hover:bg-[#332E28] text-[#FAF6F0] text-[12px] font-medium cursor-pointer disabled:opacity-40"
                                >
                                  {pendingReview.can_commit
                                    ? "确认无误并放行提交"
                                    : "硬断言未通过（已锁死）"}
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Output Files List */}
                      {items.length > 0 && (
                        <div className="rounded-[18px] bg-white border border-[rgba(31,28,24,0.07)] p-4 space-y-2 shadow-2xs">
                          <div className="text-[12px] font-semibold text-[#1F1C18]">
                            本机交付文件（{items.length}）
                          </div>
                          {items.map((item, idx) => (
                            <div
                              key={`${item.saved_path}-${idx}`}
                              className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#FAF6F0] text-[12px]"
                            >
                              <div className="min-w-0">
                                <div className="font-medium text-[#1F1C18] truncate">
                                  {item.filename}
                                </div>
                                <div className="text-[11px] text-[#8A8075]">
                                  {formatBytes(item.size_bytes)}
                                  {typeof item.row_count === "number"
                                    ? ` · ${item.row_count} 行`
                                    : ""}
                                  {item.error_reason
                                    ? ` · ${item.error_reason}`
                                    : ""}
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  void handleOpenFolder(item.saved_path)
                                }
                                className="px-2.5 py-1 rounded-full bg-white border border-[rgba(31,28,24,0.08)] text-[11px] text-[#4E4A45] hover:text-[#1F1C18] inline-flex items-center gap-1 shrink-0 cursor-pointer"
                              >
                                <FolderOpen size={11} />
                                <span>访达</span>
                              </button>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Post-run Reflection & Skill Evolution */}
                      {phase === "completed" && activeSkill && (
                        <PostRunReflectionCard
                          skillId={activeSkill.id}
                          runId={runId}
                          needsReflection={lastRunNeedsReflection}
                          bridge={bridge}
                          onNotify={onNotify}
                        />
                      )}

                      {/* Post-run Actions */}
                      {phase === "completed" && (
                        <div className="flex items-center gap-2 flex-wrap">
                          {resolvedOutputDir && (
                            <button
                              type="button"
                              onClick={() => void handleOpenFolder()}
                              className="h-[36px] px-4 rounded-full bg-[#1F1C18] text-[#FAF6F0] text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <FolderOpen size={13} />
                              <span>在访达打开结果目录</span>
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={loggingCompletion || loggedDone}
                            onClick={() => void handleLogCompletionToBoard()}
                            className="h-[36px] px-4 rounded-full bg-white hover:bg-[#FAF6F0] border border-[rgba(31,28,24,0.1)] text-[12px] text-[#1F1C18] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-55"
                          >
                            <Check size={13} />
                            <span>
                              {loggedDone
                                ? "已记入今日看板"
                                : "记一条完成记录到今日看板"}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setPhase("idle")}
                            className="h-[36px] px-3.5 rounded-full bg-[#EFECE5] text-[#4E4A45] text-[12px] cursor-pointer"
                          >
                            返回技能列表
                          </button>
                        </div>
                      )}
                    </div>
                </>
              )}
            </div>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}
