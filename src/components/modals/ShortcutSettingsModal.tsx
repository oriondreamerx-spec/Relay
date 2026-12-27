"use client";

import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Keyboard, Mic, RotateCcw, Send, TextCursorInput } from "lucide-react";
import {
  DEFAULT_SHORTCUT_SETTINGS,
  HOLD_DELAY_OPTIONS,
  VOICE_KEY_OPTIONS,
  getVoiceKeyOption,
  hasConflictingModifier,
  matchesVoiceShortcutKey,
  type ShortcutSettings,
} from "@/lib/shortcuts";

interface ShortcutSettingsModalProps {
  open: boolean;
  settings: ShortcutSettings;
  onChange: (next: ShortcutSettings) => void;
  onClose: () => void;
}

type TestPadPhase = "idle" | "arming" | "active" | "released" | "cancelled";

const WORKSPACE_SHORTCUTS = [
  { keys: "⌘K", label: "唤起 / 收起底部灵动岛输入框" },
  { keys: "F", label: "全局总览与仅看今日视图切换" },
  { keys: "1 - 4", label: "快速切换总览 / 等待雷达 / 事项脉络 / 协作人" },
  { keys: "Esc", label: "取消语音聆听或收起当前浮层" },
];

export function ShortcutSettingsModal({
  open,
  settings,
  onChange,
  onClose,
}: ShortcutSettingsModalProps) {
  const [testPhase, setTestPhase] = useState<TestPadPhase>("idle");
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const phaseRef = useRef<TestPadPhase>("idle");

  const setPhase = (next: TestPadPhase) => {
    phaseRef.current = next;
    setTestPhase(next);
  };

  useEffect(() => {
    if (!open) {
      if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
      if (resetTimerRef.current) clearTimeout(resetTimerRef.current);
      setPhase("idle");
      return;
    }

    const clearTimers = () => {
      if (holdTimerRef.current) {
        clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }
      if (resetTimerRef.current) {
        clearTimeout(resetTimerRef.current);
        resetTimerRef.current = null;
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (phaseRef.current === "active" || phaseRef.current === "arming") {
          clearTimers();
          setPhase("cancelled");
          resetTimerRef.current = setTimeout(() => setPhase("idle"), 1100);
          return;
        }
        onClose();
        return;
      }

      if (!settings.voiceEnabled) return;

      const isTrigger = matchesVoiceShortcutKey(e, settings.voiceKey);

      if (isTrigger) {
        if (e.repeat) return;
        if (hasConflictingModifier(e, settings.voiceKey)) return;
        clearTimers();
        setPhase("arming");
        holdTimerRef.current = setTimeout(() => {
          holdTimerRef.current = null;
          setPhase("active");
        }, settings.holdDelayMs);
        return;
      }

      // Any other key pressed while holding trigger -> combo shortcut (arming) or cancel voice (active)
      if (phaseRef.current === "arming" || phaseRef.current === "active") {
        e.preventDefault();
        clearTimers();
        setPhase("cancelled");
        resetTimerRef.current = setTimeout(() => setPhase("idle"), 1100);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (!matchesVoiceShortcutKey(e, settings.voiceKey)) return;
      if (phaseRef.current === "arming") {
        clearTimers();
        setPhase("idle");
      } else if (phaseRef.current === "active") {
        clearTimers();
        setPhase("released");
        resetTimerRef.current = setTimeout(() => setPhase("idle"), 1500);
      }
    };

    const onBlur = () => {
      clearTimers();
      setPhase("idle");
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);

    return () => {
      clearTimers();
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [open, settings.voiceEnabled, settings.voiceKey, settings.holdDelayMs, onClose]);

  const activeKeyOption = getVoiceKeyOption(settings.voiceKey);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="shortcut-modal-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
          className="fixed inset-0 z-50 bg-[#1F1C18]/20 backdrop-blur-[2px] flex items-center justify-center p-4"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 10 }}
            transition={{ type: "spring", stiffness: 380, damping: 32 }}
            className="w-full max-w-[540px] max-h-[86vh] bg-white rounded-[24px] border border-[rgba(31,28,24,0.07)] shadow-2xl flex flex-col overflow-hidden"
          >
            {/* Header */}
            <div className="px-6 py-5 border-b border-[rgba(31,28,24,0.06)] flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-full bg-[#FAF6F0] border border-[rgba(31,28,24,0.06)] flex items-center justify-center text-[#1F1C18]">
                  <Keyboard size={15} strokeWidth={1.6} />
                </div>
                <div>
                  <h2 className="font-serif-journal text-[17px] font-semibold text-[#1F1C18]">
                    快捷设置
                  </h2>
                  <p className="text-[12px] text-[#9A9084] mt-0.5">
                    自定义语音速记热键，设置自动保存在本机
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="text-[13px] text-[#9A9084] hover:text-[#1F1C18] px-2 py-1 cursor-pointer transition-colors"
              >
                关闭
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
              {/* Section 1: Voice Push-to-Talk Master Switch */}
              <div className="p-4 rounded-[18px] bg-[#FAF6F0] border border-[rgba(31,28,24,0.06)] space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-full bg-[#1F1C18] text-[#FAF6F0] flex items-center justify-center shrink-0">
                      <Mic size={14} strokeWidth={1.7} />
                    </div>
                    <div className="min-w-0">
                      <div className="text-[13.5px] font-semibold text-[#1F1C18]">
                        长按语音速记（Push-to-Talk）
                      </div>
                      <div className="text-[12px] text-[#635B52]">
                        长按 {activeKeyOption.symbol} 开启语音，松手即
                        {settings.releaseAction === "send"
                          ? "自动发送给 AI 调度"
                          : "填入灵动岛输入框"}
                      </div>
                    </div>
                  </div>

                  {/* Toggle Switch */}
                  <button
                    type="button"
                    role="switch"
                    aria-checked={settings.voiceEnabled}
                    onClick={() =>
                      onChange({
                        ...settings,
                        voiceEnabled: !settings.voiceEnabled,
                      })
                    }
                    className={`relative w-11 h-6 rounded-full transition-colors shrink-0 cursor-pointer ${
                      settings.voiceEnabled ? "bg-[#1F1C18]" : "bg-[#DDD7CE]"
                    }`}
                  >
                    <span
                      className={`block w-4.5 h-4.5 rounded-full bg-white shadow-xs transition-transform ${
                        settings.voiceEnabled
                          ? "translate-x-[22px]"
                          : "translate-x-[3px]"
                      }`}
                    />
                  </button>
                </div>

                {/* Trigger Key Picker */}
                <div
                  className={`space-y-3 transition-opacity ${
                    settings.voiceEnabled
                      ? "opacity-100"
                      : "opacity-45 pointer-events-none"
                  }`}
                >
                  <div className="space-y-1.5">
                    <div className="text-[11.5px] font-medium text-[#635B52]">
                      触发按键
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {VOICE_KEY_OPTIONS.map((opt) => {
                        const selected = settings.voiceKey === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() =>
                              onChange({ ...settings, voiceKey: opt.id })
                            }
                            className={`px-3 py-2 rounded-[12px] border text-left transition-all cursor-pointer ${
                              selected
                                ? "bg-[#1F1C18] text-[#FAF6F0] border-[#1F1C18] shadow-xs"
                                : "bg-white text-[#1F1C18] border-[rgba(31,28,24,0.08)] hover:border-[rgba(31,28,24,0.22)]"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-[12.5px] font-medium">
                                {opt.label}
                              </span>
                              <span
                                className={`tabular text-[11px] px-1.5 py-0.5 rounded ${
                                  selected
                                    ? "bg-white/15 text-white"
                                    : "bg-[#FAF6F0] text-[#635B52]"
                                }`}
                              >
                                {opt.symbol}
                              </span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                    <p className="text-[11.5px] text-[#9A9084]">
                      {activeKeyOption.hint} · 组合键（如 ⌘C / ⌘V / ⌘K）自动避让，语音中按任意其他键可立即取消
                    </p>
                  </div>

                  {/* Hold Delay & Release Action */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    {/* Hold Delay */}
                    <div className="space-y-1.5">
                      <div className="text-[11.5px] font-medium text-[#635B52]">
                        长按触发时长
                      </div>
                      <div className="grid grid-cols-3 p-0.5 rounded-full bg-[#EFECE5] text-[11.5px]">
                        {HOLD_DELAY_OPTIONS.map((opt) => {
                          const active = settings.holdDelayMs === opt.ms;
                          return (
                            <button
                              key={opt.ms}
                              type="button"
                              onClick={() =>
                                onChange({ ...settings, holdDelayMs: opt.ms })
                              }
                              className={`py-1 rounded-full transition-all cursor-pointer ${
                                active
                                  ? "bg-white text-[#1F1C18] font-semibold shadow-2xs"
                                  : "text-[#635B52] hover:text-[#1F1C18]"
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Release Action */}
                    <div className="space-y-1.5">
                      <div className="text-[11.5px] font-medium text-[#635B52]">
                        松手后动作
                      </div>
                      <div className="grid grid-cols-2 p-0.5 rounded-full bg-[#EFECE5] text-[11.5px]">
                        <button
                          type="button"
                          onClick={() =>
                            onChange({ ...settings, releaseAction: "send" })
                          }
                          className={`py-1 px-2 rounded-full flex items-center justify-center gap-1 transition-all cursor-pointer ${
                            settings.releaseAction === "send"
                              ? "bg-white text-[#1F1C18] font-semibold shadow-2xs"
                              : "text-[#635B52] hover:text-[#1F1C18]"
                          }`}
                        >
                          <Send size={11} strokeWidth={1.7} />
                          <span>直接发送</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onChange({ ...settings, releaseAction: "fill" })
                          }
                          className={`py-1 px-2 rounded-full flex items-center justify-center gap-1 transition-all cursor-pointer ${
                            settings.releaseAction === "fill"
                              ? "bg-white text-[#1F1C18] font-semibold shadow-2xs"
                              : "text-[#635B52] hover:text-[#1F1C18]"
                          }`}
                        >
                          <TextCursorInput size={11} strokeWidth={1.7} />
                          <span>填入确认</span>
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Interactive Test Pad */}
                  <div className="pt-1">
                    <div
                      className={`rounded-[14px] px-3.5 py-2.5 border transition-colors flex items-center justify-between gap-3 ${
                        testPhase === "active"
                          ? "bg-[#1A1714] border-[#1A1714] text-white"
                          : testPhase === "released"
                            ? "bg-[#EEF3EF] border-[#6B7C6E]/30 text-[#3F5343]"
                            : testPhase === "cancelled"
                              ? "bg-[#FDF4E6] border-[#E5A24B]/30 text-[#9B6A21]"
                              : "bg-white border-[rgba(31,28,24,0.08)] text-[#635B52]"
                      }`}
                    >
                      <div className="flex items-center gap-2 text-[12px] min-w-0">
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            testPhase === "active"
                              ? "bg-[#34D399] animate-pulse"
                              : testPhase === "arming"
                                ? "bg-[#E5A24B]"
                                : testPhase === "released"
                                  ? "bg-[#6B7C6E]"
                                  : "bg-[#C7BFB4]"
                          }`}
                        />
                        <span className="truncate">
                          {testPhase === "idle" &&
                            `手感测试：现在长按 ${activeKeyOption.symbol} 试试触发节奏`}
                          {testPhase === "arming" &&
                            `继续按住 ${activeKeyOption.symbol}…`}
                          {testPhase === "active" &&
                            `语音已开启！松开 ${activeKeyOption.symbol} 即${
                              settings.releaseAction === "send" ? "发送" : "填入"
                            }，按任意其他键取消`}
                          {testPhase === "released" &&
                            `已松手 → ${
                              settings.releaseAction === "send"
                                ? "触发自动发送"
                                : "触发填入输入框"
                            }`}
                          {testPhase === "cancelled" &&
                            "已取消语音 / 自动避让组合键"}
                        </span>
                      </div>
                      <span className="tabular text-[11px] opacity-70 shrink-0">
                        {settings.holdDelayMs}ms
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Section 2: Built-in Workspace Shortcuts */}
              <div className="space-y-2">
                <div className="text-[12px] font-medium text-[#635B52] px-1">
                  工作台常用快捷键
                </div>
                <div className="rounded-[16px] border border-[rgba(31,28,24,0.06)] divide-y divide-[rgba(31,28,24,0.05)] overflow-hidden">
                  {WORKSPACE_SHORTCUTS.map((item) => (
                    <div
                      key={item.keys}
                      className="px-4 py-2.5 flex items-center justify-between gap-3 bg-white text-[12.5px]"
                    >
                      <span className="text-[#4E4A45]">{item.label}</span>
                      <kbd className="tabular text-[11px] px-2 py-0.5 rounded-md bg-[#FAF6F0] border border-[rgba(31,28,24,0.09)] text-[#1F1C18] font-medium shrink-0">
                        {item.keys}
                      </kbd>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Footer */}
            <div className="px-6 py-3.5 border-t border-[rgba(31,28,24,0.06)] bg-[#FAF6F0]/60 flex items-center justify-between shrink-0">
              <button
                type="button"
                onClick={() => onChange(DEFAULT_SHORTCUT_SETTINGS)}
                className="inline-flex items-center gap-1.5 text-[12px] text-[#635B52] hover:text-[#1F1C18] cursor-pointer transition-colors"
              >
                <RotateCcw size={12.5} strokeWidth={1.6} />
                <span>恢复默认</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-1.5 rounded-full bg-[#1F1C18] text-[#FAF6F0] text-[12.5px] font-medium hover:bg-[#332E28] transition-colors cursor-pointer"
              >
                完成
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
