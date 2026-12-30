"use client";

import { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Check,
  Cpu,
  KeyRound,
  Loader2,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  User,
  X,
} from "lucide-react";
import { PROVIDER_PRESETS, getDefaultBaseUrl } from "@/lib/llm/presets";
import type { LocalBridgeState } from "@/hooks/useLocalBridge";
import type {
  ModelTier,
  ProviderId,
  SanitizedUserSettings,
  SlotConfig,
} from "@/lib/llm/types";

interface SettingsDrawerProps {
  open: boolean;
  initialTab?: "models" | "account";
  bridge?: LocalBridgeState;
  onOpenDiagnostics?: () => void;
  onClose: () => void;
  onSaved?: (settings: SanitizedUserSettings) => void;
  onLogout: () => Promise<void> | void;
  onNotify: (msg: string) => void;
}

interface TestResult {
  tier: ModelTier;
  ok: boolean;
  latencyMs: number;
  textOk: boolean;
  jsonOk: boolean;
  provider?: string;
  model?: string;
  errorHint?: string;
}

const PROVIDER_LIST: Array<{ id: ProviderId; label: string }> = [
  { id: "gemini", label: "Gemini" },
  { id: "deepseek", label: "DeepSeek" },
  { id: "qwen", label: "通义千问" },
  { id: "custom_openai", label: "自定义" },
];

const TIMEZONE_OPTIONS = [
  "Asia/Shanghai",
  "Asia/Hong_Kong",
  "Asia/Tokyo",
  "America/Los_Angeles",
  "America/New_York",
  "Europe/London",
];

export function SettingsDrawer({
  open,
  initialTab = "models",
  bridge,
  onOpenDiagnostics,
  onClose,
  onSaved,
  onLogout,
  onNotify,
}: SettingsDrawerProps) {
  const [tab, setTab] = useState<"models" | "account">(initialTab);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [settings, setSettings] = useState<SanitizedUserSettings | null>(null);

  // Editable draft fields
  const [providerPreset, setProviderPreset] = useState<ProviderId>("deepseek");
  const [fastModel, setFastModel] = useState<SlotConfig>(
    PROVIDER_PRESETS.deepseek.fast_model
  );
  const [smartModel, setSmartModel] = useState<SlotConfig>(
    PROVIDER_PRESETS.deepseek.smart_model
  );
  const [visionModel, setVisionModel] = useState<SlotConfig | null>(null);
  const [asrModel, setAsrModel] = useState<SlotConfig | null>(null);

  const [keyDrafts, setKeyDrafts] = useState<Record<ProviderId, string>>({
    gemini: "",
    deepseek: "",
    qwen: "",
    custom_openai: "",
  });
  const [clearedProviders, setClearedProviders] = useState<Set<ProviderId>>(
    new Set()
  );

  const [displayName, setDisplayName] = useState("");
  const [timezone, setTimezone] = useState("Asia/Shanghai");

  const [testingTier, setTestingTier] = useState<ModelTier | null>(null);
  const [testResult, setTestResult] = useState<TestResult | null>(null);

  const loadSettings = useCallback(async () => {
    setLoading(true);
    setTestResult(null);
    try {
      const res = await fetch("/api/settings", { cache: "no-store" });
      if (!res.ok) {
        onNotify("加载账户设置失败");
        return;
      }
      const json = (await res.json()) as { settings?: SanitizedUserSettings };
      if (json.settings) {
        const s = json.settings;
        setSettings(s);
        setProviderPreset(s.provider_preset);
        setFastModel(s.fast_model);
        setSmartModel(s.smart_model);
        setVisionModel(s.vision_model);
        setAsrModel(s.asr_model);
        setDisplayName(s.display_name || "");
        setTimezone(s.timezone || "Asia/Shanghai");
        setKeyDrafts({ gemini: "", deepseek: "", qwen: "", custom_openai: "" });
        setClearedProviders(new Set());
      }
    } catch {
      onNotify("网络异常，无法加载设置");
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      void loadSettings();
    }
  }, [open, initialTab, loadSettings]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  function applyPreset(preset: ProviderId) {
    const def = PROVIDER_PRESETS[preset];
    setProviderPreset(preset);
    setFastModel({ ...def.fast_model });
    setSmartModel({ ...def.smart_model });
    setVisionModel(def.vision_model ? { ...def.vision_model } : null);
    setTestResult(null);
  }

  function updateSlotProvider(
    setter: (v: SlotConfig) => void,
    current: SlotConfig,
    nextProvider: ProviderId
  ) {
    const def = PROVIDER_PRESETS[nextProvider];
    setter({
      provider: nextProvider,
      model: def.fast_model.model,
      base_url: getDefaultBaseUrl(nextProvider),
    });
  }

  async function handleSave() {
    if (saving) return;
    setSaving(true);
    try {
      const apiKeysPayload: Partial<Record<ProviderId, string>> = {};
      for (const p of PROVIDER_LIST) {
        const val = keyDrafts[p.id].trim();
        if (val) apiKeysPayload[p.id] = val;
      }

      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          display_name: displayName.trim(),
          timezone,
          provider_preset: providerPreset,
          fast_model: fastModel,
          smart_model: smartModel,
          vision_model: visionModel,
          asr_model: asrModel,
          api_keys: apiKeysPayload,
          clearProviders: Array.from(clearedProviders),
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        settings?: SanitizedUserSettings;
        error?: string;
      };
      if (!res.ok) {
        onNotify(json.error || "保存设置失败");
        return;
      }
      if (json.settings) {
        setSettings(json.settings);
        setKeyDrafts({ gemini: "", deepseek: "", qwen: "", custom_openai: "" });
        setClearedProviders(new Set());
        onSaved?.(json.settings);
      }
      onNotify("设置已保存并立即生效");
    } catch {
      onNotify("网络异常，保存失败");
    } finally {
      setSaving(false);
    }
  }

  async function handleTestSlot(tier: "fast" | "smart") {
    if (testingTier) return;
    setTestingTier(tier);
    setTestResult(null);
    const slot = tier === "fast" ? fastModel : smartModel;
    const draftKey = keyDrafts[slot.provider]?.trim() || "";

    try {
      const res = await fetch("/api/settings/test-model", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tier,
          slot,
          apiKey: draftKey || undefined,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        latencyMs?: number;
        textOk?: boolean;
        jsonOk?: boolean;
        provider?: string;
        model?: string;
        errorHint?: string;
        error?: string;
      };
      setTestResult({
        tier,
        ok: Boolean(json.ok),
        latencyMs: json.latencyMs ?? 0,
        textOk: Boolean(json.textOk),
        jsonOk: Boolean(json.jsonOk),
        provider: json.provider,
        model: json.model,
        errorHint: json.errorHint || json.error,
      });
    } catch {
      setTestResult({
        tier,
        ok: false,
        latencyMs: 0,
        textOk: false,
        jsonOk: false,
        errorHint: "网络请求失败，请检查网络连接",
      });
    } finally {
      setTestingTier(null);
    }
  }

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

          {/* Slide-over Frosted Drawer */}
          <motion.aside
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={{ type: "spring", stiffness: 320, damping: 32 }}
            className="relative z-10 w-full max-w-[520px] h-full bg-[#FAF6F0]/95 backdrop-blur-xl border-l border-[rgba(31,28,24,0.08)] shadow-2xl flex flex-col"
          >
            {/* Header */}
            <div className="px-6 pt-5 pb-4 border-b border-[rgba(31,28,24,0.06)] flex items-center justify-between gap-3">
              <div>
                <h2 className="font-serif-journal text-[20px] font-semibold text-[#1F1C18]">
                  账户与模型设置
                </h2>
                <p className="text-[12px] text-[#9A9084] mt-0.5">
                  {settings?.email || "加载中..."}
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="w-8 h-8 rounded-full bg-white/80 hover:bg-white border border-[rgba(31,28,24,0.08)] text-[#635B52] hover:text-[#1F1C18] flex items-center justify-center cursor-pointer transition-colors"
              >
                <X size={15} strokeWidth={1.7} />
              </button>
            </div>

            {/* Tabs */}
            <div className="px-6 pt-3.5 pb-2">
              <div className="inline-flex p-1 rounded-full bg-[#EFECE5] text-[12.5px]">
                <button
                  type="button"
                  onClick={() => setTab("models")}
                  className={`px-3.5 py-1.5 rounded-full flex items-center gap-1.5 transition-all cursor-pointer ${
                    tab === "models"
                      ? "bg-white text-[#1F1C18] font-medium shadow-2xs"
                      : "text-[#635B52] hover:text-[#1F1C18]"
                  }`}
                >
                  <Cpu size={13} strokeWidth={1.6} />
                  <span>模型与接口</span>
                </button>
                <button
                  type="button"
                  onClick={() => setTab("account")}
                  className={`px-3.5 py-1.5 rounded-full flex items-center gap-1.5 transition-all cursor-pointer ${
                    tab === "account"
                      ? "bg-white text-[#1F1C18] font-medium shadow-2xs"
                      : "text-[#635B52] hover:text-[#1F1C18]"
                  }`}
                >
                  <User size={13} strokeWidth={1.6} />
                  <span>账户与偏好</span>
                </button>
              </div>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto px-6 py-3 space-y-4">
              {loading && !settings ? (
                <div className="py-16 flex items-center justify-center gap-2 text-[13px] text-[#9A9084]">
                  <Loader2 size={15} className="animate-spin" />
                  <span>正在读取加密配置...</span>
                </div>
              ) : tab === "models" ? (
                <>
                  {/* 1. One-click Preset Selector */}
                  <div className="space-y-2">
                    <label className="text-[12px] font-medium text-[#635B52]">
                      一键预设切换
                    </label>
                    <div className="grid grid-cols-4 gap-1.5">
                      {PROVIDER_LIST.map((p) => {
                        const active = providerPreset === p.id;
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => applyPreset(p.id)}
                            className={`py-2 px-2 rounded-2xl text-[12px] transition-all cursor-pointer border ${
                              active
                                ? "bg-[#1F1C18] text-[#FAF6F0] border-[#1F1C18] font-medium shadow-xs"
                                : "bg-white/90 text-[#635B52] border-[rgba(31,28,24,0.07)] hover:text-[#1F1C18] hover:bg-white"
                            }`}
                          >
                            {p.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Gentle hint */}
                  <div className="rounded-2xl bg-[#FDF7EC] border border-[#E5A24B]/25 px-3.5 py-2.5 text-[12px] leading-relaxed text-[#6E5430]">
                    切换为 DeepSeek 后，日常调度与周报立即直连国内接口；如需图片视觉或校园网语音转写，可单独在下方填入通义千问 Key。
                  </div>

                  {/* 2. Four Slot Cards */}
                  <div className="space-y-3">
                    {/* Fast Slot */}
                    <SlotCard
                      title="极速调度 (fast)"
                      subtitle="灵动岛日常调度、催办话术、萌宠问候"
                      slot={fastModel}
                      optional={false}
                      onChange={(next) => next && setFastModel(next)}
                      onProviderChange={(p) =>
                        updateSlotProvider(setFastModel, fastModel, p)
                      }
                    />

                    {/* Smart Slot */}
                    <SlotCard
                      title="深度总结 (smart)"
                      subtitle="周报沉淀、今日焦点推荐、SOP 提炼、秘密日记"
                      slot={smartModel}
                      optional={false}
                      onChange={(next) => next && setSmartModel(next)}
                      onProviderChange={(p) =>
                        updateSlotProvider(setSmartModel, smartModel, p)
                      }
                    />

                    {/* Vision Slot */}
                    <SlotCard
                      title="视觉兜底 (vision · 选填)"
                      subtitle="图片/截图理解（如阿里云百炼 qwen-vl-max）"
                      slot={visionModel}
                      optional
                      onChange={setVisionModel}
                      onProviderChange={(p) =>
                        setVisionModel({
                          provider: p,
                          model:
                            p === "qwen"
                              ? "qwen-vl-max"
                              : PROVIDER_PRESETS[p].vision_model?.model || "",
                          base_url: getDefaultBaseUrl(p),
                        })
                      }
                    />

                    {/* ASR Slot */}
                    <SlotCard
                      title="语音转写 (asr · 选填)"
                      subtitle="校园网无代理时替代浏览器语音的后端兜底"
                      slot={asrModel}
                      optional
                      onChange={setAsrModel}
                      onProviderChange={(p) =>
                        setAsrModel({
                          provider: p,
                          model: p === "gemini" ? "" : "whisper-1",
                          base_url: getDefaultBaseUrl(p),
                        })
                      }
                    />
                  </div>

                  {/* 3. API Key Management */}
                  <div className="rounded-2xl bg-white border border-[rgba(31,28,24,0.07)] p-4 space-y-3 shadow-2xs">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5 text-[13px] font-semibold text-[#1F1C18]">
                        <KeyRound size={14} strokeWidth={1.6} />
                        <span>API Key 加密托管</span>
                      </div>
                      <span className="text-[11px] text-[#6B7C6E] inline-flex items-center gap-1">
                        <ShieldCheck size={12} />
                        AES-256-GCM
                      </span>
                    </div>

                    {settings?.has_owner_gemini_fallback &&
                      !settings.api_keys.gemini?.hasKey && (
                        <div className="text-[11.5px] px-3 py-1.5 rounded-xl bg-[#EEF3EF] text-[#526556]">
                          当前所有者账号使用服务端默认 Gemini 额度（如需独立 Key 可在下方覆盖）。
                        </div>
                      )}

                    <div className="space-y-2.5">
                      {PROVIDER_LIST.map((p) => {
                        const savedInfo = settings?.api_keys?.[p.id];
                        const isCleared = clearedProviders.has(p.id);
                        const hasStored = Boolean(savedInfo?.hasKey && !isCleared);
                        return (
                          <div key={p.id} className="space-y-1">
                            <div className="flex items-center justify-between text-[11.5px]">
                              <span className="font-medium text-[#4E4A45]">
                                {p.label} API Key
                              </span>
                              {hasStored && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setClearedProviders((prev) => {
                                      const next = new Set(prev);
                                      next.add(p.id);
                                      return next;
                                    });
                                    setKeyDrafts((prev) => ({
                                      ...prev,
                                      [p.id]: "",
                                    }));
                                  }}
                                  className="text-[11px] text-[#D46A43] hover:underline cursor-pointer"
                                >
                                  清除已存 Key
                                </button>
                              )}
                            </div>
                            <input
                              type="password"
                              autoComplete="new-password"
                              value={keyDrafts[p.id]}
                              onChange={(e) => {
                                const val = e.target.value;
                                setKeyDrafts((prev) => ({ ...prev, [p.id]: val }));
                                if (val.trim()) {
                                  setClearedProviders((prev) => {
                                    const next = new Set(prev);
                                    next.delete(p.id);
                                    return next;
                                  });
                                }
                              }}
                              placeholder={
                                hasStored
                                  ? `已配置 ${savedInfo?.maskedKey} · 留空保持不变`
                                  : isCleared
                                    ? "将在保存后清除"
                                    : `输入 ${p.label} API Key`
                              }
                              className="w-full h-[36px] px-3 rounded-xl bg-[#FAF6F0] border border-[rgba(31,28,24,0.08)] text-[12.5px] text-[#1F1C18] placeholder:text-[#9A9084] focus:outline-none focus:border-[#1F1C18]/30"
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* 4. Connectivity & Structured JSON Test */}
                  <div className="rounded-2xl bg-white border border-[rgba(31,28,24,0.07)] p-4 space-y-3 shadow-2xs">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="text-[12.5px] font-semibold text-[#1F1C18]">
                        连通性与 JSON 结构化双检
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={testingTier !== null}
                          onClick={() => void handleTestSlot("fast")}
                          className="px-3 py-1.5 rounded-full bg-[#FAF6F0] hover:bg-[#EFECE5] border border-[rgba(31,28,24,0.08)] text-[11.5px] font-medium text-[#1F1C18] inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                        >
                          {testingTier === "fast" ? (
                            <Loader2 size={12} className="animate-spin" />
                          ) : (
                            <RefreshCw size={12} />
                          )}
                          <span>测试极速模型</span>
                        </button>
                        <button
                          type="button"
                          disabled={testingTier !== null}
                          onClick={() => void handleTestSlot("smart")}
                          className="px-3 py-1.5 rounded-full bg-[#FAF6F0] hover:bg-[#EFECE5] border border-[rgba(31,28,24,0.08)] text-[11.5px] font-medium text-[#1F1C18] inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                        >
                          {testingTier === "smart" ? (
                            <Loader2 size={12} className="animate-spin" />
                          ) : (
                            <Sparkles size={12} />
                          )}
                          <span>测试深度模型</span>
                        </button>
                      </div>
                    </div>

                    {testResult && (
                      <div
                        className={`rounded-xl px-3.5 py-2.5 text-[12px] space-y-1 border ${
                          testResult.ok
                            ? "bg-[#EEF3EF] border-[#6B7C6E]/25 text-[#3F5343]"
                            : "bg-[#FBEFE9] border-[#D46A43]/25 text-[#A54A2A]"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 font-medium">
                          <span>
                            {testResult.tier === "fast" ? "极速槽位" : "深度槽位"} ·{" "}
                            {testResult.model || testResult.provider}
                          </span>
                          {testResult.latencyMs > 0 && (
                            <span className="tabular text-[11px] opacity-80">
                              {testResult.latencyMs} ms
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-3 text-[11.5px]">
                          <span>
                            文本连通 {testResult.textOk ? "✓" : "✕"}
                          </span>
                          <span>
                            JSON 结构化 {testResult.jsonOk ? "✓" : "✕"}
                          </span>
                        </div>
                        {testResult.errorHint && (
                          <p className="text-[11.5px] leading-snug pt-0.5">
                            {testResult.errorHint}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                </>
              ) : (
                /* Tab 2: Account & Preferences */
                <div className="space-y-4">
                  <div className="rounded-2xl bg-white border border-[rgba(31,28,24,0.07)] p-4 space-y-3.5 shadow-2xs">
                    <div>
                      <label className="block text-[12px] text-[#635B52] mb-1">
                        当前登录邮箱
                      </label>
                      <div className="h-[38px] px-3 rounded-xl bg-[#FAF6F0]/80 border border-[rgba(31,28,24,0.06)] flex items-center justify-between text-[13px] text-[#4E4A45]">
                        <span>{settings?.email || "-"}</span>
                        {settings?.is_owner && (
                          <span className="text-[10.5px] px-2 py-0.5 rounded-full bg-[#1F1C18] text-[#FAF6F0]">
                            所有者
                          </span>
                        )}
                      </div>
                    </div>

                    <div>
                      <label className="block text-[12px] text-[#635B52] mb-1">
                        称呼 / 昵称（用于首页晨间问候）
                      </label>
                      <input
                        type="text"
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        placeholder="例如：林老师"
                        maxLength={32}
                        className="w-full h-[38px] px-3 rounded-xl bg-[#FAF6F0] border border-[rgba(31,28,24,0.08)] text-[13px] text-[#1F1C18] placeholder:text-[#9A9084] focus:outline-none focus:border-[#1F1C18]/30"
                      />
                    </div>

                    <div>
                      <label className="block text-[12px] text-[#635B52] mb-1">
                        工作时区
                      </label>
                      <select
                        value={timezone}
                        onChange={(e) => setTimezone(e.target.value)}
                        className="w-full h-[38px] px-3 rounded-xl bg-[#FAF6F0] border border-[rgba(31,28,24,0.08)] text-[13px] text-[#1F1C18] focus:outline-none focus:border-[#1F1C18]/30"
                      >
                        {TIMEZONE_OPTIONS.map((tz) => (
                          <option key={tz} value={tz}>
                            {tz}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Local Skill Runtime Bridge Status & Diagnostics Shortcut */}
                  <div className="rounded-2xl bg-white border border-[rgba(31,28,24,0.08)] p-4 space-y-3 shadow-2xs">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="text-[13px] font-medium text-[#1F1C18] flex items-center gap-2">
                          <span>桌面端本地技能运行时</span>
                          <span
                            className={`text-[10.5px] px-2 py-0.5 rounded-full ${
                              bridge?.connected && bridge?.authValid
                                ? "bg-[#EEF3EF] text-[#3F5343]"
                                : "bg-[#EFECE5] text-[#635B52]"
                            }`}
                          >
                            {bridge?.connected && bridge?.authValid
                              ? `在线 v${bridge.engineVersion || "1.1.0"}`
                              : bridge?.connected
                                ? "待验证令牌"
                                : "未连接"}
                          </span>
                        </div>
                        <p className="text-[11.5px] text-[#8A8075] mt-0.5">
                          托管 L1/L2/L3 原子引擎与 50ms 物理急停（127.0.0.1:8765），网站凭证与 Cookie 仅存本机。
                        </p>
                      </div>
                      {bridge && (
                        <button
                          type="button"
                          disabled={bridge.checking}
                          onClick={() => void bridge.refreshHealth(true)}
                          className="h-[30px] px-3 rounded-full bg-[#FAF6F0] hover:bg-[#EFECE5] border border-[rgba(31,28,24,0.08)] text-[11.5px] text-[#4E4A45] shrink-0 cursor-pointer disabled:opacity-50"
                        >
                          {bridge.checking ? "检测中..." : "重新检测"}
                        </button>
                      )}
                    </div>

                    {bridge?.connected && bridge.authValid && onOpenDiagnostics && (
                      <div className="pt-1 flex items-center justify-between gap-2">
                        <span className="text-[11.5px] text-[#635B52]">
                          已挂载 {bridge.localSkills.length} 个本地技能
                        </span>
                        <button
                          type="button"
                          onClick={onOpenDiagnostics}
                          className="h-[28px] px-3 rounded-full bg-[#1F1C18] text-[#FAF6F0] text-[11.5px] font-medium cursor-pointer"
                        >
                          打开底座能力体检台
                        </button>
                      </div>
                    )}

                    {bridge?.isDevHost && !bridge.isNativeInjected && (
                      <div className="pt-2 border-t border-[rgba(31,28,24,0.06)] space-y-1.5">
                        <label className="block text-[11px] font-medium text-[#635B52]">
                          开发调试令牌（仅 localhost 浏览器联调时使用）
                        </label>
                        <div className="flex items-center gap-2">
                          <input
                            type="password"
                            value={bridge.devToken}
                            onChange={(e) => bridge.setDevToken(e.target.value)}
                            placeholder="粘贴本地引擎打印的 DAWN_BRIDGE_TOKEN"
                            className="flex-1 h-[34px] px-3 rounded-xl bg-[#FAF6F0] border border-[rgba(31,28,24,0.08)] text-[12px] text-[#1F1C18] placeholder:text-[#9A9084] focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              void bridge.refreshHealth(true).then((ok) => {
                                onNotify(
                                  ok
                                    ? "本地技能引擎握手成功"
                                    : "未能连接本地引擎或令牌不匹配"
                                );
                              });
                            }}
                            className="h-[34px] px-3 rounded-xl bg-[#1F1C18] text-[#FAF6F0] text-[11.5px] font-medium shrink-0 cursor-pointer"
                          >
                            验证连接
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Logout */}
                  <button
                    type="button"
                    onClick={() => void onLogout()}
                    className="w-full h-[40px] rounded-full bg-white hover:bg-[#FBEFE9] border border-[rgba(212,106,67,0.28)] text-[#D46A43] text-[13px] font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <LogOut size={14} strokeWidth={1.6} />
                    <span>退出登录</span>
                  </button>
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="px-6 py-4 border-t border-[rgba(31,28,24,0.06)] bg-[#FAF6F0]/90 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="h-[38px] px-4 rounded-full bg-white hover:bg-[#EFECE5] border border-[rgba(31,28,24,0.08)] text-[12.5px] text-[#635B52] cursor-pointer"
              >
                取消
              </button>
              <button
                type="button"
                disabled={saving || loading}
                onClick={() => void handleSave()}
                className="h-[38px] px-5 rounded-full bg-[#1F1C18] hover:bg-[#332E28] text-[#FAF6F0] text-[12.5px] font-medium inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer shadow-xs"
              >
                {saving ? (
                  <Loader2 size={13} className="animate-spin" />
                ) : (
                  <Check size={13} strokeWidth={2} />
                )}
                <span>{saving ? "保存中..." : "保存设置"}</span>
              </button>
            </div>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}

function SlotCard({
  title,
  subtitle,
  slot,
  optional,
  onChange,
  onProviderChange,
}: {
  title: string;
  subtitle: string;
  slot: SlotConfig | null;
  optional: boolean;
  onChange: (next: SlotConfig | null) => void;
  onProviderChange: (provider: ProviderId) => void;
}) {
  const enabled = slot !== null;

  return (
    <div className="rounded-2xl bg-white border border-[rgba(31,28,24,0.07)] p-3.5 space-y-2.5 shadow-2xs">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="text-[12.5px] font-semibold text-[#1F1C18]">
            {title}
          </div>
          <div className="text-[11px] text-[#9A9084] mt-0.5">{subtitle}</div>
        </div>
        {optional && (
          <button
            type="button"
            onClick={() => {
              if (enabled) {
                onChange(null);
              } else {
                onProviderChange("qwen");
              }
            }}
            className={`px-2.5 py-0.5 rounded-full text-[11px] cursor-pointer transition-colors ${
              enabled
                ? "bg-[#EEF3EF] text-[#526556]"
                : "bg-[#EFECE5] text-[#635B52] hover:text-[#1F1C18]"
            }`}
          >
            {enabled ? "已启用" : "未启用"}
          </button>
        )}
      </div>

      {enabled && slot && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <select
            value={slot.provider}
            onChange={(e) => onProviderChange(e.target.value as ProviderId)}
            className="h-[34px] px-2.5 rounded-xl bg-[#FAF6F0] border border-[rgba(31,28,24,0.08)] text-[12px] text-[#1F1C18] focus:outline-none"
          >
            {PROVIDER_LIST.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>

          <input
            type="text"
            value={slot.model}
            onChange={(e) => onChange({ ...slot, model: e.target.value })}
            placeholder={
              slot.provider === "gemini"
                ? "留空使用服务端默认 Gemini"
                : "输入 Model ID"
            }
            className="h-[34px] px-2.5 rounded-xl bg-[#FAF6F0] border border-[rgba(31,28,24,0.08)] text-[12px] text-[#1F1C18] placeholder:text-[#9A9084] focus:outline-none"
          />

          {slot.provider !== "gemini" && (
            <input
              type="url"
              value={slot.base_url || ""}
              onChange={(e) => onChange({ ...slot, base_url: e.target.value })}
              placeholder="https://api.example.com/v1"
              className="sm:col-span-2 h-[34px] px-2.5 rounded-xl bg-[#FAF6F0] border border-[rgba(31,28,24,0.08)] text-[12px] text-[#1F1C18] placeholder:text-[#9A9084] focus:outline-none"
            />
          )}
        </div>
      )}
    </div>
  );
}
