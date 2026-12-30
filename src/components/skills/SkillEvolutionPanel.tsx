"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Check,
  History,
  Loader2,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import type { LocalBridgeState } from "@/hooks/useLocalBridge";
import type {
  SkillMemoryEntry,
  SkillMemoryResponse,
  SkillReflectionReport,
  SkillRevisionItem,
} from "@/types/skills";

const CATEGORY_META: Record<
  SkillMemoryEntry["category"],
  { label: string; badgeClass: string }
> = {
  playbook_win: {
    label: "有效打法",
    badgeClass: "bg-[#EEF6F0] text-[#2F6B43]",
  },
  known_pitfall: {
    label: "已知陷阱",
    badgeClass: "bg-[#FBEFE9] text-[#B8502C]",
  },
  site_quirk: {
    label: "页面特征",
    badgeClass: "bg-[#EDF4FA] text-[#2E5E8A]",
  },
  selector_hint: {
    label: "定位提示",
    badgeClass: "bg-[#F4F0FA] text-[#5B3D8F]",
  },
};

function formatShortTime(iso: string): string {
  if (!iso) return "";
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso.slice(0, 16);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  } catch {
    return iso.slice(0, 16);
  }
}

function UnifiedDiffViewer({ diff }: { diff: string }) {
  if (!diff.trim()) return null;
  const lines = diff.split("\n");
  return (
    <div className="rounded-[12px] border border-[rgba(31,28,24,0.1)] bg-[#1F1C18] text-[#EFECE5] overflow-hidden">
      <div className="px-3 py-1.5 text-[10.5px] text-[#A8A095] border-b border-white/10 flex items-center justify-between">
        <span>SKILL.md 变更预览（仅安全追加，不删改既有红线）</span>
        <span>Diff</span>
      </div>
      <pre className="p-2.5 text-[11px] leading-[1.5] overflow-x-auto max-h-[220px] font-mono">
        {lines.map((line, i) => {
          let cls = "text-[#D7D1C8]";
          if (line.startsWith("+") && !line.startsWith("+++")) {
            cls = "text-[#9AE6B4] bg-[#22543D]/35";
          } else if (line.startsWith("-") && !line.startsWith("---")) {
            cls = "text-[#FEB2B2] bg-[#742A2A]/35";
          } else if (line.startsWith("@@")) {
            cls = "text-[#90CDF4]";
          }
          return (
            <div key={i} className={`px-1.5 whitespace-pre-wrap break-all ${cls}`}>
              {line || " "}
            </div>
          );
        })}
      </pre>
    </div>
  );
}

interface ProposalBlockProps {
  skillId: string;
  report: SkillReflectionReport;
  bridge: LocalBridgeState;
  onNotify: (msg: string) => void;
  onUpdated: (next: SkillReflectionReport) => void;
}

function ReflectionProposalBlock({
  skillId,
  report,
  bridge,
  onNotify,
  onUpdated,
}: ProposalBlockProps) {
  const [applying, setApplying] = useState(false);
  const [dismissing, setDismissing] = useState(false);

  async function handleApply() {
    setApplying(true);
    try {
      const res = await bridge.fetchLocal<{
        ok: boolean;
        backup_revision_id?: string;
        report?: SkillReflectionReport;
      }>(
        `/api/skills/${encodeURIComponent(skillId)}/reflections/${encodeURIComponent(report.run_id)}/apply`,
        { method: "POST" }
      );
      if (res.ok && res.data?.report) {
        onUpdated(res.data.report);
        onNotify(
          `已采纳更新 SKILL.md（旧版已自动备份：${res.data.backup_revision_id || "revisions"}）`
        );
      } else {
        onNotify(res.error || "采纳更新失败");
      }
    } finally {
      setApplying(false);
    }
  }

  async function handleDismiss() {
    setDismissing(true);
    try {
      const res = await bridge.fetchLocal<{ ok: boolean }>(
        `/api/skills/${encodeURIComponent(skillId)}/reflections/${encodeURIComponent(report.run_id)}/dismiss`,
        { method: "POST" }
      );
      if (res.ok) {
        onUpdated({ ...report, proposal_status: "dismissed" });
        onNotify("已忽略本次 SKILL.md 提案");
      } else {
        onNotify(res.error || "操作失败");
      }
    } finally {
      setDismissing(false);
    }
  }

  return (
    <div className="space-y-2.5">
      <div className="text-[12px] text-[#1F1C18] leading-relaxed">
        {report.summary}
      </div>

      {report.skipped && report.skip_reason && (
        <div className="text-[11.5px] text-[#7A7166] bg-[#FAF6F0] rounded-[10px] px-2.5 py-2 border border-[rgba(31,28,24,0.06)]">
          {report.skip_reason}
        </div>
      )}

      {report.lessons_recorded.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-[11px] font-medium text-[#5A5248]">
            已自动沉淀 {report.lessons_recorded.length} 条实战经验到持久记忆：
          </div>
          {report.lessons_recorded.map((item) => {
            const meta = CATEGORY_META[item.category] || CATEGORY_META.playbook_win;
            return (
              <div
                key={item.id}
                className="rounded-[10px] bg-white px-2.5 py-2 border border-[rgba(31,28,24,0.07)] text-[11.5px] space-y-0.5"
              >
                <div className="flex items-center gap-1.5">
                  <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${meta.badgeClass}`}>
                    {meta.label}
                  </span>
                  <span className="text-[#8A8075] text-[10.5px]">
                    置信度 {Math.round(item.confidence * 100)}%
                  </span>
                </div>
                <div className="text-[#1F1C18]">{item.action_hint}</div>
              </div>
            );
          })}
        </div>
      )}

      {report.proposal_status === "blocked_by_guard" && (
        <div className="rounded-[10px] bg-[#FBEFE9] border border-[#D46A43]/25 px-3 py-2 text-[11.5px] text-[#A24322] flex items-start gap-2">
          <ShieldAlert size={14} className="shrink-0 mt-0.5" />
          <span>{report.guard_warning || "提案触及安全红线，已被守卫拦截。"}</span>
        </div>
      )}

      {report.proposal_diff && report.proposal_status !== "none" && (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="text-[11.5px] font-medium text-[#1F1C18]">
              SKILL.md 进化提案：{report.proposal_title || "补充异常对照与经验"}
            </div>
            {report.proposal_status === "applied" && (
              <span className="px-2 py-0.5 rounded-full text-[10.5px] bg-[#EEF6F0] text-[#2F6B43] font-medium">
                已采纳生效
              </span>
            )}
            {report.proposal_status === "dismissed" && (
              <span className="px-2 py-0.5 rounded-full text-[10.5px] bg-[#EFECE5] text-[#7A7166]">
                已忽略
              </span>
            )}
          </div>
          {report.proposal_rationale && (
            <div className="text-[11px] text-[#6B6359]">
              理由：{report.proposal_rationale}
            </div>
          )}
          <UnifiedDiffViewer diff={report.proposal_diff} />
          {report.proposal_status === "pending" && (
            <div className="flex items-center gap-2 pt-0.5">
              <button
                type="button"
                disabled={applying || dismissing}
                onClick={() => void handleApply()}
                className="h-[30px] px-3 rounded-full bg-[#1F1C18] hover:bg-[#332E28] text-[#FAF6F0] text-[11.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {applying ? (
                  <Loader2 size={12} className="animate-spin" />
                ) : (
                  <Check size={12} />
                )}
                <span>采纳并更新 SKILL.md（自动备份旧版）</span>
              </button>
              <button
                type="button"
                disabled={applying || dismissing}
                onClick={() => void handleDismiss()}
                className="h-[30px] px-3 rounded-full bg-[#EFECE5] hover:bg-[#E5E0D7] text-[#5A5248] text-[11.5px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                <X size={12} />
                <span>暂不采纳</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

interface PostRunReflectionCardProps {
  skillId: string;
  runId: string | null;
  needsReflection: boolean;
  bridge: LocalBridgeState;
  onNotify: (msg: string) => void;
}

export function PostRunReflectionCard({
  skillId,
  runId,
  needsReflection,
  bridge,
  onNotify,
}: PostRunReflectionCardProps) {
  const [loading, setLoading] = useState(false);
  const [report, setReport] = useState<SkillReflectionReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setReport(null);
    setError(null);
  }, [runId, skillId]);

  async function runReflect(force: boolean) {
    if (!skillId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await bridge.fetchLocal<{
        ok: boolean;
        report?: SkillReflectionReport;
      }>(`/api/skills/${encodeURIComponent(skillId)}/reflect`, {
        method: "POST",
        body: JSON.stringify({ run_id: runId || undefined, force }),
      });
      if (res.ok && res.data?.report) {
        setReport(res.data.report);
        if (res.data.report.lessons_recorded.length > 0) {
          onNotify(
            `复盘完成，已沉淀 ${res.data.report.lessons_recorded.length} 条经验到持久记忆`
          );
        }
      } else {
        setError(res.error || "复盘调用失败，请确认已在「引擎与体检」配置 AI Key");
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      className={`rounded-[16px] p-3.5 border space-y-2.5 ${
        needsReflection
          ? "bg-[#FFFBF4] border-[#E5A24B]/35"
          : "bg-white border-[rgba(31,28,24,0.08)]"
      }`}
    >
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5">
          <Sparkles
            size={14}
            className={needsReflection ? "text-[#C7781E]" : "text-[#7A7166]"}
          />
          <span className="text-[12.5px] font-medium text-[#1F1C18]">
            赛后复盘与技能进化
          </span>
          {needsReflection && (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-[#FDF4E6] text-[#9A6017]">
              建议复盘
            </span>
          )}
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={() => void runReflect(!needsReflection || Boolean(report?.skipped))}
          className="h-[28px] px-3 rounded-full bg-[#1F1C18] hover:bg-[#332E28] text-[#FAF6F0] text-[11.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          {loading ? (
            <Loader2 size={11.5} className="animate-spin" />
          ) : (
            <Sparkles size={11.5} />
          )}
          <span>{report ? "重新复盘" : "AI 复盘本次运行"}</span>
        </button>
      </div>

      {!report && !error && (
        <div className="text-[11.5px] text-[#7A7166]">
          {needsReflection
            ? "本次执行发生过重试、策略切换、AI 诊断或人工接管，点击上方按钮让强模型提炼经验并生成 SKILL.md 进化提案。"
            : "本次执行全程顺畅无异常；如仍想总结经验，也可手动触发 AI 复盘。"}
        </div>
      )}

      {error && (
        <div className="rounded-[10px] bg-[#FBEFE9] px-3 py-2 text-[11.5px] text-[#A24322] flex items-start gap-2">
          <AlertTriangle size={13} className="shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {report && (
        <ReflectionProposalBlock
          skillId={skillId}
          report={report}
          bridge={bridge}
          onNotify={onNotify}
          onUpdated={setReport}
        />
      )}
    </div>
  );
}

interface SkillEvolutionInlinePanelProps {
  skillId: string;
  bridge: LocalBridgeState;
  onNotify: (msg: string) => void;
}

export function SkillEvolutionInlinePanel({
  skillId,
  bridge,
  onNotify,
}: SkillEvolutionInlinePanelProps) {
  const [subTab, setSubTab] = useState<"memory" | "reflections" | "revisions">("memory");
  const [loading, setLoading] = useState(false);
  const [reflecting, setReflecting] = useState(false);
  const [memories, setMemories] = useState<SkillMemoryEntry[]>([]);
  const [reflections, setReflections] = useState<SkillReflectionReport[]>([]);
  const [revisions, setRevisions] = useState<SkillRevisionItem[]>([]);
  const [rollingBackId, setRollingBackId] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    if (!bridge.connected || !bridge.authValid || !skillId) return;
    setLoading(true);
    try {
      const [memRes, refRes, revRes] = await Promise.all([
        bridge.fetchLocal<SkillMemoryResponse>(
          `/api/skills/${encodeURIComponent(skillId)}/memory`
        ),
        bridge.fetchLocal<{ ok: boolean; reflections: SkillReflectionReport[] }>(
          `/api/skills/${encodeURIComponent(skillId)}/reflections`
        ),
        bridge.fetchLocal<{ ok: boolean; revisions: SkillRevisionItem[] }>(
          `/api/skills/${encodeURIComponent(skillId)}/revisions`
        ),
      ]);
      if (memRes.ok && memRes.data) setMemories(memRes.data.entries || []);
      if (refRes.ok && refRes.data) setReflections(refRes.data.reflections || []);
      if (revRes.ok && revRes.data) setRevisions(revRes.data.revisions || []);
    } finally {
      setLoading(false);
    }
  }, [bridge, skillId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function handleDeleteMemory(entryId: string) {
    const res = await bridge.fetchLocal<{ ok: boolean }>(
      `/api/skills/${encodeURIComponent(skillId)}/memory/${encodeURIComponent(entryId)}`,
      { method: "DELETE" }
    );
    if (res.ok) {
      setMemories((prev) => prev.filter((e) => e.id !== entryId));
      onNotify("已删除该条记忆");
    } else {
      onNotify(res.error || "删除失败");
    }
  }

  async function handleClearMemory() {
    if (!window.confirm("确定清空该技能的所有持久记忆吗？")) return;
    const res = await bridge.fetchLocal<{ ok: boolean }>(
      `/api/skills/${encodeURIComponent(skillId)}/memory`,
      { method: "DELETE" }
    );
    if (res.ok) {
      setMemories([]);
      onNotify("已清空该技能持久记忆");
    } else {
      onNotify(res.error || "清空失败");
    }
  }

  async function handleTriggerLastReflect() {
    setReflecting(true);
    try {
      const res = await bridge.fetchLocal<{
        ok: boolean;
        report?: SkillReflectionReport;
      }>(`/api/skills/${encodeURIComponent(skillId)}/reflect`, {
        method: "POST",
        body: JSON.stringify({ force: true }),
      });
      if (res.ok && res.data?.report) {
        onNotify("已完成上次运行复盘");
        setSubTab("reflections");
        await loadAll();
      } else {
        onNotify(res.error || "复盘失败（请先至少运行一次并配置 AI Key）");
      }
    } finally {
      setReflecting(false);
    }
  }

  async function handleRollback(revisionId: string) {
    if (!window.confirm("确定将 SKILL.md 回滚到该历史快照吗？（回滚前会自动备份当前版本）")) {
      return;
    }
    setRollingBackId(revisionId);
    try {
      const res = await bridge.fetchLocal<{ ok: boolean }>(
        `/api/skills/${encodeURIComponent(skillId)}/revisions/${encodeURIComponent(revisionId)}/rollback`,
        { method: "POST" }
      );
      if (res.ok) {
        onNotify("已将 SKILL.md 回滚至所选快照");
        await loadAll();
      } else {
        onNotify(res.error || "回滚失败");
      }
    } finally {
      setRollingBackId(null);
    }
  }

  const activeMemCount = memories.filter((m) => m.status === "active").length;
  const pendingProposalCount = reflections.filter((r) => r.proposal_status === "pending").length;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="inline-flex items-center rounded-full bg-[#EFECE5] p-0.5 text-[11px]">
          <button
            type="button"
            onClick={() => setSubTab("memory")}
            className={`px-2.5 py-1 rounded-full transition-colors cursor-pointer ${
              subTab === "memory"
                ? "bg-white text-[#1F1C18] font-medium shadow-2xs"
                : "text-[#6B6359]"
            }`}
          >
            持久记忆 ({activeMemCount})
          </button>
          <button
            type="button"
            onClick={() => setSubTab("reflections")}
            className={`px-2.5 py-1 rounded-full transition-colors cursor-pointer ${
              subTab === "reflections"
                ? "bg-white text-[#1F1C18] font-medium shadow-2xs"
                : "text-[#6B6359]"
            }`}
          >
            复盘提案 ({reflections.length})
            {pendingProposalCount > 0 && (
              <span className="ml-1 inline-block w-1.5 h-1.5 rounded-full bg-[#D46A43] align-middle" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setSubTab("revisions")}
            className={`px-2.5 py-1 rounded-full transition-colors cursor-pointer ${
              subTab === "revisions"
                ? "bg-white text-[#1F1C18] font-medium shadow-2xs"
                : "text-[#6B6359]"
            }`}
          >
            版本回滚 ({revisions.length})
          </button>
        </div>

        <button
          type="button"
          disabled={reflecting}
          onClick={() => void handleTriggerLastReflect()}
          className="h-[26px] px-2.5 rounded-full bg-[#1F1C18] hover:bg-[#332E28] text-[#FAF6F0] text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
        >
          {reflecting ? (
            <Loader2 size={11} className="animate-spin" />
          ) : (
            <Sparkles size={11} />
          )}
          <span>复盘上次运行</span>
        </button>
      </div>

      {loading ? (
        <div className="py-3 flex items-center gap-2 text-[12px] text-[#8A8075]">
          <Loader2 size={13} className="animate-spin" />
          <span>读取技能记忆与演化记录...</span>
        </div>
      ) : subTab === "memory" ? (
        memories.length === 0 ? (
          <div className="rounded-[12px] bg-white/80 border border-dashed border-[rgba(31,28,24,0.12)] px-3 py-4 text-center text-[11.5px] text-[#8A8075]">
            暂无持久记忆。技能在后续执行中遇到策略切换、AI 诊断或完成赛后复盘后，会自动沉淀经验并随「下载包」一起迁移。
          </div>
        ) : (
          <div className="space-y-2">
            {memories.map((item) => {
              const meta = CATEGORY_META[item.category] || CATEGORY_META.playbook_win;
              return (
                <div
                  key={item.id}
                  className={`rounded-[12px] bg-white px-3 py-2.5 border border-[rgba(31,28,24,0.07)] space-y-1 ${
                    item.status === "stale" ? "opacity-55" : ""
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${meta.badgeClass}`}
                      >
                        {meta.label}
                      </span>
                      <span className="text-[10.5px] text-[#8A8075]">
                        置信度 {Math.round(item.confidence * 100)}% · 命中 {item.hit_count} 次
                      </span>
                      {item.status === "stale" && (
                        <span className="px-1.5 py-0.5 rounded text-[10px] bg-[#EFECE5] text-[#8A8075]">
                          已过期降权
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDeleteMemory(item.id)}
                      title="删除此条记忆"
                      className="text-[#9A9084] hover:text-[#D46A43] p-0.5 cursor-pointer"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                  {item.symptom && (
                    <div className="text-[11px] text-[#7A7166]">现象：{item.symptom}</div>
                  )}
                  <div className="text-[11.5px] text-[#1F1C18] font-medium">
                    建议：{item.action_hint}
                  </div>
                </div>
              );
            })}
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => void handleClearMemory()}
                className="text-[11px] text-[#9A9084] hover:text-[#D46A43] cursor-pointer"
              >
                清空全部记忆
              </button>
            </div>
          </div>
        )
      ) : subTab === "reflections" ? (
        reflections.length === 0 ? (
          <div className="rounded-[12px] bg-white/80 border border-dashed border-[rgba(31,28,24,0.12)] px-3 py-4 text-center text-[11.5px] text-[#8A8075]">
            暂无赛后复盘记录。可点击右上角「复盘上次运行」立即生成经验与 SKILL.md 进化提案。
          </div>
        ) : (
          <div className="space-y-2.5">
            {reflections.map((rep) => (
              <div
                key={rep.run_id}
                className="rounded-[12px] bg-white p-3 border border-[rgba(31,28,24,0.08)] space-y-2"
              >
                <div className="flex items-center justify-between text-[10.5px] text-[#8A8075]">
                  <span className="font-mono">{rep.run_id}</span>
                  <span>{formatShortTime(rep.created_at)}</span>
                </div>
                <ReflectionProposalBlock
                  skillId={skillId}
                  report={rep}
                  bridge={bridge}
                  onNotify={onNotify}
                  onUpdated={(next) => {
                    setReflections((prev) =>
                      prev.map((r) => (r.run_id === next.run_id ? next : r))
                    );
                    void loadAll();
                  }}
                />
              </div>
            ))}
          </div>
        )
      ) : revisions.length === 0 ? (
        <div className="rounded-[12px] bg-white/80 border border-dashed border-[rgba(31,28,24,0.12)] px-3 py-4 text-center text-[11.5px] text-[#8A8075]">
          暂无历史快照。每次采纳 SKILL.md 更新前，系统都会自动备份旧版到这里，随时支持一键回滚。
        </div>
      ) : (
        <div className="space-y-2">
          {revisions.map((rev) => (
            <div
              key={rev.revision_id}
              className="rounded-[12px] bg-white px-3 py-2.5 border border-[rgba(31,28,24,0.07)] flex items-center justify-between gap-2"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-[#1F1C18]">
                  <History size={12} className="text-[#7A7166] shrink-0" />
                  <span className="truncate">{rev.reason || rev.revision_id}</span>
                </div>
                <div className="text-[10.5px] text-[#8A8075] mt-0.5">
                  {formatShortTime(rev.created_at)} · {rev.line_count} 行
                </div>
              </div>
              <button
                type="button"
                disabled={rollingBackId === rev.revision_id}
                onClick={() => void handleRollback(rev.revision_id)}
                className="h-[26px] px-2.5 rounded-full bg-[#FAF6F0] hover:bg-[#EFECE5] border border-[rgba(31,28,24,0.08)] text-[#4E4A45] text-[11px] inline-flex items-center gap-1 shrink-0 cursor-pointer disabled:opacity-50"
              >
                {rollingBackId === rev.revision_id ? (
                  <Loader2 size={11} className="animate-spin" />
                ) : (
                  <RotateCcw size={11} />
                )}
                <span>回滚</span>
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
