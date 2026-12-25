"use client";

import { useEffect, useRef, useState } from "react";
import { Terminal, CornerDownLeft, RotateCcw, X, HelpCircle } from "lucide-react";
import type { ClarificationOption, StreamApiResponse } from "@/types/relay";

interface OmniStreamBarProps {
  onSuccess: (res: StreamApiResponse) => Promise<void>;
  onUndoEvent: (eventId: string) => Promise<void>;
  onNotify: (msg: string) => void;
}

export function OmniStreamBar({
  onSuccess,
  onUndoEvent,
  onNotify,
}: OmniStreamBarProps) {
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);

  // Clarification state
  const [clarification, setClarification] = useState<{
    rawInput: string;
    question: string;
    options: ClarificationOption[];
  } | null>(null);

  // 10-second Undo toast state
  const [undoToast, setUndoToast] = useState<{
    eventId: string;
    summary: string;
    secondsLeft: number;
  } | null>(null);

  // Global Cmd/Ctrl + K focus shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // 10-second countdown for undo toast
  useEffect(() => {
    if (!undoToast) return;
    if (undoToast.secondsLeft <= 0) {
      setUndoToast(null);
      return;
    }
    const timer = setTimeout(() => {
      setUndoToast((prev) =>
        prev ? { ...prev, secondsLeft: prev.secondsLeft - 1 } : null
      );
    }, 1000);
    return () => clearTimeout(timer);
  }, [undoToast]);

  async function submitStream(
    rawText: string,
    selectedTaskId?: string
  ) {
    const text = rawText.trim();
    if (!text || sending) return;

    setSending(true);
    try {
      const res = await fetch("/api/stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          raw_input: text,
          clarification_override: selectedTaskId
            ? { selected_task_id: selectedTaskId }
            : undefined,
        }),
      });

      const data = (await res.json()) as StreamApiResponse;
      if (!res.ok) {
        onNotify(data.error || "解析失败，请稍后重试");
        return;
      }

      if (data.needs_clarification && data.clarification_options?.length) {
        setClarification({
          rawInput: text,
          question: data.clarification_question || "请确认具体指向哪项任务：",
          options: data.clarification_options,
        });
        return;
      }

      setClarification(null);
      setInput("");
      await onSuccess(data);

      if (data.event_id) {
        setUndoToast({
          eventId: data.event_id,
          summary: data.summary || "已更新工作台",
          secondsLeft: 10,
        });
      }
    } catch {
      onNotify("网络连接异常，请检查网络后重试");
    } finally {
      setSending(false);
    }
  }

  async function handleUndoClick() {
    if (!undoToast) return;
    const id = undoToast.eventId;
    setUndoToast(null);
    await onUndoEvent(id);
  }

  return (
    <div
      className="shrink-0 border-t px-4 py-2.5 relative z-20"
      style={{
        borderColor: "var(--border-subtle)",
        backgroundColor: "var(--bg-sidebar)",
      }}
    >
      {/* Clarification Popover */}
      {clarification && (
        <div
          className="absolute bottom-full left-4 right-4 mb-2 rounded-[6px] border p-3 space-y-2"
          style={{
            backgroundColor: "var(--bg-elevated)",
            borderColor: "var(--border-strong)",
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-[12px] font-medium">
              <HelpCircle
                size={13}
                strokeWidth={1.5}
                style={{ color: "var(--status-warn)" }}
              />
              <span>{clarification.question}</span>
            </div>
            <button
              onClick={() => setClarification(null)}
              className="p-0.5 rounded-[3px] btn-ghost cursor-pointer"
            >
              <X size={12} strokeWidth={1.5} />
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {clarification.options.map((opt) => (
              <button
                key={opt.task_id}
                disabled={sending}
                onClick={() => submitStream(clarification.rawInput, opt.task_id)}
                className="btn-outline px-2.5 py-1 rounded-[4px] text-[12px] cursor-pointer disabled:opacity-50"
              >
                <span>{opt.title}</span>
                {opt.matter_name && (
                  <span
                    className="ml-1.5 text-[11px]"
                    style={{ color: "var(--text-muted)" }}
                  >
                    ({opt.matter_name})
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 10-second Undo Toast */}
      {undoToast && !clarification && (
        <div
          className="absolute bottom-full left-4 right-4 mb-2 h-[34px] px-3 rounded-[5px] border flex items-center justify-between text-[12px]"
          style={{
            backgroundColor: "var(--bg-surface)",
            borderColor: "var(--border-strong)",
          }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <span
              className="w-1.5 h-1.5 rounded-full shrink-0"
              style={{ backgroundColor: "var(--status-done)" }}
            />
            <span className="truncate">{undoToast.summary}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span className="mono text-[11px]" style={{ color: "var(--text-muted)" }}>
              {undoToast.secondsLeft}s
            </span>
            <button
              onClick={handleUndoClick}
              className="btn-outline px-2 py-0.5 rounded-[3px] text-[11.5px] font-medium flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw size={11} strokeWidth={1.5} />
              <span>撤销</span>
            </button>
            <button
              onClick={() => setUndoToast(null)}
              className="btn-ghost p-0.5 rounded-[3px] cursor-pointer"
            >
              <X size={12} strokeWidth={1.5} />
            </button>
          </div>
        </div>
      )}

      {/* Input box */}
      <div
        className="flex items-end gap-2 rounded-[6px] border px-3 py-1.5"
        style={{
          backgroundColor: "var(--bg-canvas)",
          borderColor: "var(--border-subtle)",
        }}
      >
        <Terminal
          size={14}
          strokeWidth={1.5}
          className="shrink-0 mb-1.5"
          style={{ color: "var(--text-muted)" }}
        />
        <textarea
          ref={inputRef}
          rows={1}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
              e.preventDefault();
              submitStream(input);
            } else if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submitStream(input);
            }
          }}
          placeholder="像发微信一样倾倒新任务、粘贴对话或更新状态（例如：郭老师说接待不用跟进了，另外PPT加一页简历）..."
          className="flex-1 bg-transparent text-[13px] leading-snug py-1 max-h-[100px] resize-none focus:outline-none"
          style={{ color: "var(--text-primary)" }}
        />
        <span
          className="mono text-[10.5px] hidden sm:inline shrink-0 mb-1.5"
          style={{ color: "var(--text-muted)" }}
        >
          ⌘K
        </span>
        <button
          type="button"
          disabled={sending || !input.trim()}
          onClick={() => submitStream(input)}
          className="px-2.5 py-1 rounded-[4px] text-[12px] font-medium flex items-center gap-1 shrink-0 transition-opacity disabled:opacity-40 cursor-pointer mb-0.5"
          style={{
            backgroundColor: "var(--accent)",
            color: "var(--accent-fg)",
          }}
        >
          <span>{sending ? "解析中..." : "发送"}</span>
          {!sending && <CornerDownLeft size={11} strokeWidth={1.5} />}
        </button>
      </div>
    </div>
  );
}
