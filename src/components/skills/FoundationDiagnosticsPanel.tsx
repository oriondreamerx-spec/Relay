"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  CheckCircle2,
  Cpu,
  Database,
  ExternalLink,
  FolderOpen,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  XCircle,
} from "lucide-react";
import type { LocalBridgeState } from "@/hooks/useLocalBridge";
import { SkillLayerBadge } from "@/components/skills/SkillLayerBadge";
import type {
  DiagnosticsResponse,
  LocalAIConfigResponse,
  LocalAISlotConfig,
  NativePermissionsStatus,
  TruthCatalogSummary,
} from "@/types/skills";

interface FoundationDiagnosticsPanelProps {
  bridge: LocalBridgeState;
  onNotify: (msg: string) => void;
}

type ProviderChoice = LocalAISlotConfig["provider"];

const PROVIDER_DEFAULTS: Record<
  ProviderChoice,
  { label: string; textFast: string; textSmart: string; vision: string; baseUrl: string }
> = {
  deepseek: {
    label: "DeepSeek",
    textFast: "deepseek-chat",
    textSmart: "deepseek-reasoner",
    vision: "deepseek-chat",
    baseUrl: "https://api.deepseek.com/v1",
  },
  qwen: {
    label: "阿里云百炼（通义千问）",
    textFast: "qwen-plus",
    textSmart: "qwen-max",
    vision: "qwen-vl-max",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
  },
  gemini: {
    label: "Google Gemini",
    textFast: "gemini-2.5-flash",
    textSmart: "gemini-2.5-pro",
    vision: "gemini-2.5-flash",
    baseUrl: "",
  },
  custom: {
    label: "自定义 OpenAI 兼容接口",
    textFast: "",
    textSmart: "",
    vision: "",
    baseUrl: "",
  },
};

export function FoundationDiagnosticsPanel({
  bridge,
  onNotify,
}: FoundationDiagnosticsPanelProps) {
  const [perms, setPerms] = useState<NativePermissionsStatus | null>(null);
  const [aiCfg, setAiCfg] = useState<LocalAIConfigResponse | null>(null);
  const [aiKeyDrafts, setAiKeyDrafts] = useState<{
    text_fast: string;
    text_smart: string;
    vision: string;
  }>({ text_fast: "", text_smart: "", vision: "" });
  const [savingAi, setSavingAi] = useState(false);
  const [testingAi, setTestingAi] = useState(false);

  const [catalog, setCatalog] = useState<TruthCatalogSummary | null>(null);
  const [reloadingCatalog, setReloadingCatalog] = useState(false);

  const [runningScope, setRunningScope] = useState<string | null>(null);
  const [diagResult, setDiagResult] = useState<DiagnosticsResponse | null>(null);

  const engineReady = bridge.connected && bridge.authValid;

  const loadStatus = useCallback(async () => {
    if (!engineReady) return;
    const [pRes, aiRes, catRes] = await Promise.all([
      bridge.fetchLocal<NativePermissionsStatus>("/api/native/permissions"),
      bridge.fetchLocal<LocalAIConfigResponse>("/api/ai/config"),
      bridge.fetchLocal<TruthCatalogSummary>("/api/truth-catalog/summary"),
    ]);
    if (pRes.ok && pRes.data) setPerms(pRes.data);
    if (aiRes.ok && aiRes.data) setAiCfg(aiRes.data);
    if (catRes.ok && catRes.data) setCatalog(catRes.data);
  }, [bridge, engineReady]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  async function openPrivacy(target: "accessibility" | "screen_recording") {
    const res = await bridge.fetchLocal("/api/native/open-privacy-settings", {
      method: "POST",
      body: JSON.stringify({ target }),
    });
    if (res.ok) {
      onNotify(
        target === "screen_recording"
          ? "已打开系统「屏幕录制」设置，勾选 Nova 后请重启一次 Nova.app 生效"
          : "已打开系统「辅助功能」设置，勾选 Nova 后点「刷新状态」即可生效"
      );
    } else {
      onNotify(res.error || "无法打开系统隐私设置");
    }
  }

  async function saveAiConfig() {
    if (!aiCfg || savingAi) return;
    setSavingAi(true);
    try {
      const payload = {
        text_fast: {
          provider: aiCfg.text_fast.provider,
          model: aiCfg.text_fast.model,
          base_url: aiCfg.text_fast.base_url,
          api_key: aiKeyDrafts.text_fast.trim() || null,
        },
        text_smart: {
          provider: aiCfg.text_smart.provider,
          model: aiCfg.text_smart.model,
          base_url: aiCfg.text_smart.base_url,
          api_key: aiKeyDrafts.text_smart.trim() || null,
        },
        vision: {
          provider: aiCfg.vision.provider,
          model: aiCfg.vision.model,
          base_url: aiCfg.vision.base_url,
          api_key: aiKeyDrafts.vision.trim() || null,
        },
      };
      const res = await bridge.fetchLocal<LocalAIConfigResponse>("/api/ai/config", {
        method: "PUT",
        body: JSON.stringify(payload),
      });
      if (res.ok && res.data) {
        setAiCfg(res.data);
        setAiKeyDrafts({ text_fast: "", text_smart: "", vision: "" });
        onNotify("本机 AI 通道配置已加密保存至 ~/.dawn/secrets.enc");
      } else {
        onNotify(res.error || "保存本机 AI 配置失败");
      }
    } finally {
      setSavingAi(false);
    }
  }

  async function testAiChannels() {
    if (testingAi) return;
    setTestingAi(true);
    try {
      const res = await bridge.fetchLocal<{
        ok: boolean;
        results: Array<{ slot: string; ok: boolean; error?: string; preview?: string }>;
      }>("/api/ai/test", {
        method: "POST",
        body: JSON.stringify({ slot: "all" }),
      });
      if (!res.ok || !res.data) {
        onNotify(res.error || "测试 AI 通道失败");
        return;
      }
      const passed = res.data.results.filter((r) => r.ok).length;
      onNotify(`本机 AI 通道测试完成：${passed}/${res.data.results.length} 个槽位连通`);
    } finally {
      setTestingAi(false);
    }
  }

  async function runDiag(
    scope: "all" | "l1" | "l2" | "l3_readonly" | "l3_interactive" | "ai"
  ) {
    if (runningScope) return;
    setRunningScope(scope);
    try {
      const res = await bridge.fetchLocal<DiagnosticsResponse>("/api/diagnostics/run", {
        method: "POST",
        body: JSON.stringify({ scope }),
      });
      if (res.ok && res.data) {
        setDiagResult(res.data);
        onNotify(
          res.data.all_passed
            ? `底座体检 (${scope}) 全部通过 · ${res.data.total_duration_ms}ms`
            : `底座体检 (${scope}) 发现需要处理的项目`
        );
      } else {
        onNotify(res.error || "运行体检失败");
      }
    } finally {
      setRunningScope(null);
    }
  }

  if (!engineReady) {
    return (
      <div className="rounded-[18px] bg-white border border-[rgba(31,28,24,0.07)] p-5 text-[12.5px] text-[#635B52] space-y-2">
        <p className="font-semibold text-[#1F1C18]">请先连接本地技能引擎</p>
        <p>在 Mac 版 Nova 桌面端启动后，可在此检查 L1/L2/L3 权限、配置本机 AI 模型与运行分层体检。</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* 1. macOS Permissions & 50ms E-Stop Card */}
      <div className="rounded-[18px] bg-white border border-[rgba(31,28,24,0.07)] p-4 space-y-3 shadow-2xs">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck size={15} className="text-[#6B7C6E]" />
            <span className="text-[13px] font-semibold text-[#1F1C18]">
              macOS 权限与 50ms 物理急停
            </span>
          </div>
          <button
            type="button"
            onClick={() => void loadStatus()}
            className="text-[11px] text-[#635B52] hover:text-[#1F1C18] inline-flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw size={11} />
            <span>刷新状态</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[12px]">
          <div className="rounded-xl bg-[#FAF6F0] border border-[rgba(31,28,24,0.06)] p-3 flex items-center justify-between gap-2">
            <div>
              <div className="font-medium text-[#1F1C18]">辅助功能（AX / 急停）</div>
              <div className="text-[11px] text-[#8A8075]">
                {perms?.accessibility ? "已授权 · 50ms 急停与 L3 就绪" : "未授权（不影响 L1/L2）"}
              </div>
            </div>
            {perms?.accessibility ? (
              <span className="px-2 py-0.5 rounded-full bg-[#EEF3EF] text-[#3F5343] text-[10.5px] font-medium shrink-0">
                已就绪
              </span>
            ) : (
              <button
                type="button"
                onClick={() => void openPrivacy("accessibility")}
                className="px-2.5 py-1 rounded-full bg-[#1F1C18] text-[#FAF6F0] text-[10.5px] inline-flex items-center gap-1 shrink-0 cursor-pointer"
              >
                <span>去授权</span>
                <ExternalLink size={10} />
              </button>
            )}
          </div>

          <div className="rounded-xl bg-[#FAF6F0] border border-[rgba(31,28,24,0.06)] p-3 flex items-center justify-between gap-2">
            <div>
              <div className="font-medium text-[#1F1C18]">屏幕录制（单窗口截图）</div>
              <div className="text-[11px] text-[#8A8075]">
                {perms?.screen_recording ? "已授权 · L3 视觉定位就绪" : "未授权（仅 L3 视觉需要）"}
              </div>
            </div>
            {perms?.screen_recording ? (
              <span className="px-2 py-0.5 rounded-full bg-[#EEF3EF] text-[#3F5343] text-[10.5px] font-medium shrink-0">
                已就绪
              </span>
            ) : (
              <button
                type="button"
                onClick={() => void openPrivacy("screen_recording")}
                className="px-2.5 py-1 rounded-full bg-[#1F1C18] text-[#FAF6F0] text-[10.5px] inline-flex items-center gap-1 shrink-0 cursor-pointer"
              >
                <span>去授权</span>
                <ExternalLink size={10} />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* 2. Local Engine Cloud AI Channel Config */}
      {aiCfg && (
        <div className="rounded-[18px] bg-white border border-[rgba(31,28,24,0.07)] p-4 space-y-3 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles size={15} className="text-[#D46A43]" />
              <span className="text-[13px] font-semibold text-[#1F1C18]">
                本机技能云端 AI 通道（文本 + 视觉定位）
              </span>
            </div>
            <button
              type="button"
              disabled={testingAi}
              onClick={() => void testAiChannels()}
              className="h-[28px] px-2.5 rounded-full bg-[#FAF6F0] hover:bg-[#EFECE5] border border-[rgba(31,28,24,0.08)] text-[11px] text-[#4E4A45] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              {testingAi ? <Loader2 size={11} className="animate-spin" /> : <Cpu size={11} />}
              <span>测试连通</span>
            </button>
          </div>
          <p className="text-[11.5px] text-[#8A8075]">
            用于驱动上传的 SKILL.md 自动适配、智能编排与 L3 视觉定位；API Key 仅加密存于本机 ~/.dawn/secrets.enc。
          </p>

          {(
            [
              { key: "text_fast", label: "极速文本槽位（ctx.llm fast / 导入解析）" },
              { key: "text_smart", label: "深度推理槽位（ctx.llm smart / SKILL.md 编排）" },
              { key: "vision", label: "视觉定位槽位（ctx.l3.vision_locate）" },
            ] as const
          ).map(({ key, label }) => {
            const slot = aiCfg[key];
            return (
              <div
                key={key}
                className="rounded-xl bg-[#FAF6F0] border border-[rgba(31,28,24,0.06)] p-3 space-y-2"
              >
                <div className="flex items-center justify-between gap-2 text-[11.5px]">
                  <span className="font-medium text-[#1F1C18]">{label}</span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10.5px] ${
                      slot.has_api_key
                        ? "bg-[#EEF3EF] text-[#3F5343]"
                        : "bg-[#FDF4E6] text-[#B57622]"
                    }`}
                  >
                    {slot.has_api_key ? "已配 Key" : "待填 Key"}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={slot.provider}
                    onChange={(e) => {
                      const nextP = e.target.value as ProviderChoice;
                      const def = PROVIDER_DEFAULTS[nextP];
                      const defaultModel =
                        key === "vision"
                          ? def.vision
                          : key === "text_smart"
                            ? def.textSmart
                            : def.textFast;
                      setAiCfg({
                        ...aiCfg,
                        [key]: {
                          ...slot,
                          provider: nextP,
                          model: defaultModel,
                          base_url: def.baseUrl,
                        },
                      });
                    }}
                    className="h-[32px] px-2.5 rounded-lg bg-white border border-[rgba(31,28,24,0.08)] text-[11.5px] text-[#1F1C18]"
                  >
                    {(Object.keys(PROVIDER_DEFAULTS) as ProviderChoice[]).map((p) => (
                      <option key={p} value={p}>
                        {PROVIDER_DEFAULTS[p].label}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={slot.model}
                    onChange={(e) =>
                      setAiCfg({
                        ...aiCfg,
                        [key]: { ...slot, model: e.target.value },
                      })
                    }
                    placeholder="Model ID"
                    className="h-[32px] px-2.5 rounded-lg bg-white border border-[rgba(31,28,24,0.08)] text-[11.5px] text-[#1F1C18]"
                  />
                </div>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={aiKeyDrafts[key]}
                  onChange={(e) =>
                    setAiKeyDrafts((prev) => ({ ...prev, [key]: e.target.value }))
                  }
                  placeholder={
                    slot.has_api_key
                      ? "已加密保存 · 留空保持不变"
                      : `输入 ${PROVIDER_DEFAULTS[slot.provider].label} API Key`
                  }
                  className="w-full h-[32px] px-2.5 rounded-lg bg-white border border-[rgba(31,28,24,0.08)] text-[11.5px] text-[#1F1C18] placeholder:text-[#9A9084]"
                />
              </div>
            );
          })}

          <div className="flex justify-end">
            <button
              type="button"
              disabled={savingAi}
              onClick={() => void saveAiConfig()}
              className="h-[32px] px-4 rounded-full bg-[#1F1C18] hover:bg-[#332E28] text-[#FAF6F0] text-[11.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {savingAi && <Loader2 size={11} className="animate-spin" />}
              <span>保存 AI 通道配置</span>
            </button>
          </div>
        </div>
      )}

      {/* 3. Local Truth Catalog Card */}
      <div className="rounded-[18px] bg-white border border-[rgba(31,28,24,0.07)] p-4 flex items-center justify-between gap-3 shadow-2xs">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-[13px] font-semibold text-[#1F1C18]">
            <Database size={14} className="text-[#6B7C6E]" />
            <span>本地主数据字典（truth_catalog）</span>
            <span className="text-[11px] font-normal px-2 py-0.5 rounded-full bg-[#FAF6F0] text-[#635B52]">
              {catalog?.file_count ?? 0} 个文件
            </span>
          </div>
          <p className="text-[11px] text-[#8A8075] truncate mt-0.5">
            {catalog?.catalog_dir || "~/.dawn/truth_catalog"}
          </p>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={reloadingCatalog}
            onClick={async () => {
              setReloadingCatalog(true);
              const res = await bridge.fetchLocal<TruthCatalogSummary>(
                "/api/truth-catalog/reload",
                { method: "POST" }
              );
              if (res.ok && res.data) {
                setCatalog(res.data);
                onNotify(`主数据字典已热重载（共 ${res.data.file_count} 个文件）`);
              }
              setReloadingCatalog(false);
            }}
            className="h-[30px] px-2.5 rounded-full bg-[#FAF6F0] hover:bg-[#EFECE5] border border-[rgba(31,28,24,0.08)] text-[11px] text-[#4E4A45] cursor-pointer"
          >
            热重载
          </button>
          <button
            type="button"
            onClick={() =>
              void bridge.fetchLocal("/api/truth-catalog/open-folder", {
                method: "POST",
              })
            }
            className="h-[30px] px-2.5 rounded-full bg-[#FAF6F0] hover:bg-[#EFECE5] border border-[rgba(31,28,24,0.08)] text-[11px] text-[#4E4A45] inline-flex items-center gap-1 cursor-pointer"
          >
            <FolderOpen size={11} />
            <span>打开目录</span>
          </button>
        </div>
      </div>

      {/* 4. One-Click Layered Diagnostics */}
      <div className="rounded-[18px] bg-white border border-[rgba(31,28,24,0.07)] p-4 space-y-3 shadow-2xs">
        <div className="flex items-center gap-2 text-[13px] font-semibold text-[#1F1C18]">
          <Activity size={15} className="text-[#D46A43]" />
          <span>一键分层原子能力体检</span>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {(
            [
              { scope: "l1", layer: "L1" as const, label: "体检 L1（文件/Word/主数据/Diff）" },
              { scope: "l2", layer: "L2" as const, label: "体检 L2（Playwright/Cookie/反假HTML）" },
              { scope: "l3_readonly", layer: "L3" as const, label: "体检 L3 只读（AX/截图/急停锁）" },
              { scope: "l3_interactive", layer: "L3" as const, label: "体检 L3 交互（中文粘贴恢复）" },
              { scope: "ai", layer: null, label: "体检 AI 通道（文本+视觉守卫）" },
              { scope: "all", layer: null, label: "一键全量体检" },
            ] as const
          ).map((btn) => (
            <button
              key={btn.scope}
              type="button"
              disabled={runningScope !== null}
              onClick={() => void runDiag(btn.scope)}
              className={`h-[30px] ${btn.layer ? "pl-1.5 pr-3" : "px-3"} rounded-full text-[11.5px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 ${
                btn.scope === "all"
                  ? "bg-[#1F1C18] text-[#FAF6F0] hover:bg-[#332E28]"
                  : "bg-[#FAF6F0] hover:bg-[#EFECE5] border border-[rgba(31,28,24,0.08)] text-[#3F3A34]"
              }`}
            >
              {runningScope === btn.scope ? (
                <Loader2 size={11} className="animate-spin" />
              ) : btn.layer ? (
                <SkillLayerBadge
                  layer={btn.layer}
                  variant="icon"
                  size="sm"
                  className="!w-5 !h-5"
                />
              ) : null}
              <span>{btn.label}</span>
            </button>
          ))}
        </div>

        {diagResult && (
          <div className="space-y-2 pt-1">
            <div className="flex items-center justify-between text-[11.5px] text-[#635B52]">
              <span>
                范围：{diagResult.scope} · 总耗时 {diagResult.total_duration_ms}ms
              </span>
              <span
                className={
                  diagResult.all_passed
                    ? "text-[#3F5343] font-medium"
                    : "text-[#D46A43] font-medium"
                }
              >
                {diagResult.all_passed ? "全部通过" : "存在异常项"}
              </span>
            </div>
            <div className="space-y-1.5">
              {diagResult.checks.map((c) => (
                <div
                  key={c.id}
                  className={`rounded-xl px-3 py-2 border text-[11.5px] ${
                    c.skipped
                      ? "bg-[#FAF6F0] border-[rgba(31,28,24,0.06)] text-[#635B52]"
                      : c.passed
                        ? "bg-[#EEF3EF]/80 border-[#6B7C6E]/25 text-[#2F4433]"
                        : "bg-[#FBEFE9] border-[#D46A43]/25 text-[#A54A2A]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 font-medium">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {/^L[123]/i.test(c.layer) && (
                        <SkillLayerBadge
                          layer={c.layer}
                          variant="icon"
                          size="sm"
                          className="!w-5 !h-5"
                        />
                      )}
                      {c.skipped ? (
                        <span className="text-[10px] px-1.5 py-0.2 rounded bg-black/5">
                          跳过
                        </span>
                      ) : c.passed ? (
                        <CheckCircle2 size={13} className="text-[#526556] shrink-0" />
                      ) : (
                        <XCircle size={13} className="text-[#D46A43] shrink-0" />
                      )}
                      <span className="truncate">
                        [{c.layer}] {c.name}
                      </span>
                    </div>
                    <span className="text-[10.5px] opacity-75 tabular shrink-0">
                      {c.duration_ms}ms
                    </span>
                  </div>
                  {c.detail && (
                    <p className="text-[11px] opacity-90 mt-1 leading-snug">
                      {c.detail}
                    </p>
                  )}
                  {c.suggestion && (
                    <p className="text-[10.5px] text-[#8A5A2B] mt-0.5">
                      建议：{c.suggestion}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
