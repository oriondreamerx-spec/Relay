"use client";

import { useEffect, useState } from "react";
import { Copy, RefreshCw, X } from "lucide-react";
import type { Task } from "@/types/relay";

interface PingModalProps {
  task: Task | null;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

export function PingModal({ task, onClose, onNotify }: PingModalProps) {
  const [tone, setTone] = useState<"polite" | "direct">("polite");
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function fetchDraft(targetTask: Task, targetTone: "polite" | "direct") {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/ai/ping-draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ task_id: targetTask.id, tone: targetTone }),
      });
      const data = (await res.json()) as { draft?: string; error?: string };
      if (!res.ok) {
        setError(data.error || "生成话术失败");
      } else {
        setDraft(data.draft || "");
      }
    } catch {
      setError("网络异常，无法生成话术");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (task) {
      setDraft("");
      fetchDraft(task, tone);
    }
  }, [task, tone]);

  if (!task) return null;

  async function handleCopy() {
    if (!draft.trim()) return;
    try {
      await navigator.clipboard.writeText(draft);
      onNotify("催办话术已复制到剪贴板");
      onClose();
    } catch {
      onNotify("复制失败，请手动选中复制");
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="w-full max-w-md rounded-[8px] border overflow-hidden"
        style={{
          backgroundColor: "var(--bg-surface)",
          borderColor: "var(--border-subtle)",
        }}
      >
        <div
          className="h-[42px] px-4 border-b flex items-center justify-between"
          style={{ borderColor: "var(--border-subtle)" }}
        >
          <span className="text-[12.5px] font-semibold truncate pr-2">
            催办话术 · {task.title}
          </span>
          <button onClick={onClose} className="btn-ghost p-1 rounded-[4px] cursor-pointer">
            <X size={13} strokeWidth={1.5} />
          </button>
        </div>

        <div className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div
              className="flex items-center gap-1 p-0.5 rounded-[5px] border"
              style={{
                backgroundColor: "var(--bg-canvas)",
                borderColor: "var(--border-subtle)",
              }}
            >
              {(["polite", "direct"] as const).map((t) => (
                <button
                  key={t}
                  onClick={() => setTone(t)}
                  className="px-2.5 py-0.5 rounded-[4px] text-[11.5px] cursor-pointer"
                  style={{
                    backgroundColor: tone === t ? "var(--bg-active)" : "transparent",
                    color:
                      tone === t
                        ? "var(--text-primary)"
                        : "var(--text-secondary)",
                  }}
                >
                  {t === "polite" ? "温和礼貌" : "简洁直接"}
                </button>
              ))}
            </div>
            <button
              onClick={() => fetchDraft(task, tone)}
              disabled={loading}
              className="btn-ghost px-2 py-1 rounded-[4px] text-[11.5px] flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw size={11} strokeWidth={1.5} />
              <span>重新生成</span>
            </button>
          </div>

          {error ? (
            <div
              className="p-3 rounded-[5px] border text-[12px]"
              style={{
                borderColor: "var(--status-danger)",
                color: "var(--status-danger)",
              }}
            >
              {error}
            </div>
          ) : (
            <textarea
              rows={4}
              value={loading ? "Gemini Helium 正在结合上下文草拟话术..." : draft}
              readOnly={loading}
              onChange={(e) => setDraft(e.target.value)}
              className="w-full rounded-[5px] border p-3 text-[13px] leading-relaxed focus:outline-none resize-none"
              style={{
                backgroundColor: "var(--bg-canvas)",
                borderColor: "var(--border-subtle)",
                color: "var(--text-primary)",
              }}
            />
          )}

          <div className="flex items-center justify-between">
            <span className="text-[11px]" style={{ color: "var(--text-muted)" }}>
              可直接粘贴至微信发送
            </span>
            <button
              onClick={handleCopy}
              disabled={loading || !draft.trim()}
              className="px-3 py-1.5 rounded-[5px] text-[12px] font-medium flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
              style={{
                backgroundColor: "var(--accent)",
                color: "var(--accent-fg)",
              }}
            >
              <Copy size={12} strokeWidth={1.5} />
              <span>复制话术</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
