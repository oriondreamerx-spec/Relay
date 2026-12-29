"use client";

import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Bell,
  BellOff,
  BellRing,
  CheckCircle2,
  Clock,
  ExternalLink,
  RotateCcw,
  Volume2,
  VolumeX,
} from "lucide-react";
import {
  DEFAULT_REMINDER_SETTINGS,
  LEAD_MINUTE_OPTIONS,
  type NotifyPermissionStatus,
  type ReminderSettings,
  type ScheduledReminderItem,
} from "@/lib/reminders";

interface ReminderSettingsModalProps {
  open: boolean;
  settings: ReminderSettings;
  isNativeApp: boolean;
  permissionStatus: NotifyPermissionStatus;
  syncedCount: number;
  upcomingReminders: ScheduledReminderItem[];
  testFeedback: { ok: boolean; message: string } | null;
  onChange: (next: ReminderSettings) => void;
  onRequestPermission: () => void;
  onOpenSystemSettings: () => void;
  onSendTest: () => void;
  onSelectTask?: (taskId: string) => void;
  onClose: () => void;
}

export function ReminderSettingsModal({
  open,
  settings,
  isNativeApp,
  permissionStatus,
  syncedCount,
  upcomingReminders,
  testFeedback,
  onChange,
  onRequestPermission,
  onOpenSystemSettings,
  onSendTest,
  onSelectTask,
  onClose,
}: ReminderSettingsModalProps) {
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    if (!open) {
      setTesting(false);
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (testFeedback) {
      setTesting(false);
    }
  }, [testFeedback]);

  function handleSendTestClick() {
    setTesting(true);
    onSendTest();
    // Safety reset in case native callback does not fire within 2.5s
    setTimeout(() => setTesting(false), 2500);
  }

  const isAuthorized =
    permissionStatus === "authorized" || permissionStatus === "provisional";
  const isDenied = permissionStatus === "denied";
  const previewList = upcomingReminders.slice(0, 5);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="reminder-modal-backdrop"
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
                  <Bell size={15} strokeWidth={1.6} />
                </div>
                <div>
                  <h2 className="font-serif-journal text-[17px] font-semibold text-[#1F1C18]">
                    日程消息提醒
                  </h2>
                  <p className="text-[12px] text-[#9A9084] mt-0.5">
                    有时间设定的事项提前通过{" "}
                    {isNativeApp ? "macOS 系统原生通知" : "浏览器通知"} 提醒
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
              {/* Permission & Engine Status Banner */}
              {isAuthorized ? (
                <div className="rounded-[16px] bg-[#EEF3EF]/85 border border-[#6B7C6E]/20 px-4 py-3 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <CheckCircle2
                      size={16}
                      strokeWidth={1.8}
                      className="text-[#6B7C6E] shrink-0"
                    />
                    <div className="min-w-0">
                      <div className="text-[12.5px] font-medium text-[#1F1C18]">
                        {isNativeApp
                          ? "macOS 系统原生通知已就绪"
                          : "浏览器通知已授权"}
                      </div>
                      <div className="text-[11.5px] text-[#635B52] mt-0.5">
                        {settings.enabled
                          ? isNativeApp
                            ? `Dawn 常驻菜单栏即可准时提醒 · 当前已排程 ${syncedCount} 条`
                            : `页面保持开启时将自动提醒 · 待提醒 ${upcomingReminders.length} 条`
                          : "提醒总开关当前已暂停"}
                      </div>
                    </div>
                  </div>
                </div>
              ) : isDenied ? (
                <div className="rounded-[16px] bg-[#FDF4E6] border border-[#E5A24B]/30 px-4 py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[12.5px] font-semibold text-[#9B6A21]">
                      {isNativeApp
                        ? "macOS 通知权限已关闭"
                        : "浏览器通知权限已被禁止"}
                    </div>
                    <div className="text-[11.5px] text-[#635B52] mt-0.5">
                      {isNativeApp
                        ? "请前往「系统设置 → 通知 → Dawn」打开允许通知"
                        : "请在浏览器地址栏左侧权限设置中允许本站发送通知"}
                    </div>
                  </div>
                  {isNativeApp && (
                    <button
                      type="button"
                      onClick={onOpenSystemSettings}
                      className="shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#1F1C18] text-white text-[12px] font-medium hover:bg-[#332E28] cursor-pointer transition-colors"
                    >
                      <span>去开启</span>
                      <ExternalLink size={11.5} strokeWidth={1.7} />
                    </button>
                  )}
                </div>
              ) : permissionStatus === "unsupported" ? (
                <div className="rounded-[16px] bg-[#F5F2EC] border border-[rgba(31,28,24,0.07)] px-4 py-3 text-[12px] text-[#635B52]">
                  当前浏览器环境不支持系统通知，建议在 macOS 桌面端 Dawn.app 中使用原生提醒。
                </div>
              ) : (
                <div className="rounded-[16px] bg-[#FAF6F0] border border-[rgba(31,28,24,0.08)] px-4 py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[12.5px] font-medium text-[#1F1C18]">
                      尚未授权{isNativeApp ? " macOS 系统" : "浏览器"}通知
                    </div>
                    <div className="text-[11.5px] text-[#635B52] mt-0.5">
                      授权后即可在日程开始前自动弹出横幅提醒
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onRequestPermission}
                    className="shrink-0 px-3 py-1.5 rounded-full bg-[#1F1C18] text-white text-[12px] font-medium hover:bg-[#332E28] cursor-pointer transition-colors"
                  >
                    立即授权
                  </button>
                </div>
              )}

              {/* Settings Card */}
              <div className="p-4 rounded-[18px] bg-[#FAF6F0] border border-[rgba(31,28,24,0.06)] space-y-4">
                {/* Master Switch */}
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-full bg-[#1F1C18] text-[#FAF6F0] flex items-center justify-center shrink-0">
                      {settings.enabled ? (
                        <BellRing size={14} strokeWidth={1.7} />
                      ) : (
                        <BellOff size={14} strokeWidth={1.7} />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="text-[13.5px] font-semibold text-[#1F1C18]">
                        开启日程提前提醒
                      </div>
                      <div className="text-[12px] text-[#635B52]">
                        有具体时间（due_time）的未完成事项将在开始前 {settings.leadMinutes} 分钟提醒
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={settings.enabled}
                    onClick={() =>
                      onChange({ ...settings, enabled: !settings.enabled })
                    }
                    className={`relative w-11 h-6 rounded-full transition-colors shrink-0 cursor-pointer ${
                      settings.enabled ? "bg-[#1F1C18]" : "bg-[#DDD7CE]"
                    }`}
                  >
                    <span
                      className={`block w-4.5 h-4.5 rounded-full bg-white shadow-xs transition-transform ${
                        settings.enabled
                          ? "translate-x-[22px]"
                          : "translate-x-[3px]"
                      }`}
                    />
                  </button>
                </div>

                {/* Lead Time + Sound + One-Click Test */}
                <div
                  className={`space-y-3.5 transition-opacity ${
                    settings.enabled
                      ? "opacity-100"
                      : "opacity-45 pointer-events-none"
                  }`}
                >
                  {/* Lead Minutes */}
                  <div className="space-y-1.5">
                    <div className="text-[11.5px] font-medium text-[#635B52]">
                      提前提醒时间
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {LEAD_MINUTE_OPTIONS.map((opt) => {
                        const selected = settings.leadMinutes === opt.minutes;
                        return (
                          <button
                            key={opt.minutes}
                            type="button"
                            onClick={() =>
                              onChange({ ...settings, leadMinutes: opt.minutes })
                            }
                            className={`px-2.5 py-2 rounded-[12px] border text-[12px] font-medium transition-all cursor-pointer tabular ${
                              selected
                                ? "bg-[#1F1C18] text-[#FAF6F0] border-[#1F1C18] shadow-xs"
                                : "bg-white text-[#1F1C18] border-[rgba(31,28,24,0.08)] hover:border-[rgba(31,28,24,0.22)]"
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Sound & Test Row */}
                  <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={() =>
                        onChange({ ...settings, sound: !settings.sound })
                      }
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[12px] border transition-colors cursor-pointer ${
                        settings.sound
                          ? "bg-white border-[rgba(31,28,24,0.12)] text-[#1F1C18]"
                          : "bg-transparent border-[rgba(31,28,24,0.08)] text-[#9A9084]"
                      }`}
                    >
                      {settings.sound ? (
                        <Volume2 size={13.5} strokeWidth={1.7} />
                      ) : (
                        <VolumeX size={13.5} strokeWidth={1.7} />
                      )}
                      <span>{settings.sound ? "提示音：开启" : "提示音：静音"}</span>
                    </button>

                    <button
                      type="button"
                      disabled={testing}
                      onClick={handleSendTestClick}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-[12px] font-medium bg-white hover:bg-[#EFECE5] border border-[rgba(31,28,24,0.12)] text-[#1F1C18] disabled:opacity-50 transition-colors cursor-pointer"
                    >
                      <BellRing size={13} strokeWidth={1.7} />
                      <span>{testing ? "正在发送..." : "发送一条测试提醒"}</span>
                    </button>
                  </div>

                  {testFeedback && (
                    <div
                      className={`rounded-[12px] px-3 py-2 text-[12px] ${
                        testFeedback.ok
                          ? "bg-[#EEF3EF] text-[#3F5343]"
                          : "bg-[#FDF4E6] text-[#9B6A21]"
                      }`}
                    >
                      {testFeedback.message}
                    </div>
                  )}
                </div>
              </div>

              {/* Upcoming Scheduled Reminders Preview */}
              <div className="space-y-2">
                <div className="flex items-center justify-between px-1">
                  <span className="text-[12px] font-medium text-[#635B52]">
                    即将触发的日程提醒
                  </span>
                  <span className="tabular text-[11.5px] text-[#9A9084]">
                    共 {upcomingReminders.length} 条
                  </span>
                </div>

                {previewList.length === 0 ? (
                  <div className="rounded-[16px] border border-[rgba(31,28,24,0.06)] bg-white px-4 py-5 text-center text-[12.5px] text-[#9A9084]">
                    当前暂无未来带时间的待办，用语音说「明天上午 10 点开会」就会自动排入提醒
                  </div>
                ) : (
                  <div className="rounded-[16px] border border-[rgba(31,28,24,0.06)] divide-y divide-[rgba(31,28,24,0.05)] overflow-hidden bg-white">
                    {previewList.map((item) => (
                      <div
                        key={item.id}
                        onClick={() => {
                          if (onSelectTask) {
                            onSelectTask(item.taskId);
                            onClose();
                          }
                        }}
                        className={`px-4 py-2.5 flex items-center justify-between gap-3 text-[12.5px] ${
                          onSelectTask
                            ? "hover:bg-[#FAF6F0] cursor-pointer transition-colors"
                            : ""
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="font-medium text-[#1F1C18] truncate">
                            {item.taskTitle}
                          </div>
                          <div className="text-[11.5px] text-[#9A9084] mt-0.5 tabular flex items-center gap-1.5">
                            <span>
                              {item.dueDayLabel} {item.dueTimeHM} 开始
                            </span>
                            {item.matterTitle && (
                              <>
                                <span>·</span>
                                <span className="truncate">{item.matterTitle}</span>
                              </>
                            )}
                          </div>
                        </div>
                        <span className="shrink-0 inline-flex items-center gap-1 tabular text-[11.5px] px-2.5 py-0.5 rounded-full bg-[#FAF6F0] border border-[rgba(31,28,24,0.07)] text-[#4E4A45]">
                          <Clock size={11} strokeWidth={1.6} />
                          <span>{item.fireTimeHM} 提醒</span>
                        </span>
                      </div>
                    ))}
                    {upcomingReminders.length > previewList.length && (
                      <div className="px-4 py-2 text-[11.5px] text-[#9A9084] text-center bg-[#FAF6F0]/50">
                        还有 {upcomingReminders.length - previewList.length} 条更晚的日程也已自动排程
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Footer */}
            <div className="px-6 py-3.5 border-t border-[rgba(31,28,24,0.06)] bg-[#FAF6F0]/60 flex items-center justify-between shrink-0">
              <button
                type="button"
                onClick={() => onChange(DEFAULT_REMINDER_SETTINGS)}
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
