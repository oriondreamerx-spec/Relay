"use client";

import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import type { SchemaField } from "@/types/skills";

interface SchemaFormRendererProps {
  fields: SchemaField[];
  values: Record<string, unknown>;
  onChange: (key: string, value: unknown) => void;
  secretKeysSet?: string[];
  secretDrafts?: Record<string, string>;
  clearedSecrets?: Set<string>;
  onSecretDraftChange?: (key: string, value: string) => void;
  onToggleClearSecret?: (key: string, clear: boolean) => void;
  disabled?: boolean;
}

export function SchemaFormRenderer({
  fields,
  values,
  onChange,
  secretKeysSet = [],
  secretDrafts = {},
  clearedSecrets,
  onSecretDraftChange,
  onToggleClearSecret,
  disabled = false,
}: SchemaFormRendererProps) {
  const [pathInputDrafts, setPathInputDrafts] = useState<Record<string, string>>(
    {}
  );

  if (!fields.length) {
    return null;
  }

  return (
    <div className="space-y-3">
      {fields.map((field) => {
        const isSecret = field.secret || field.type === "password";
        const val = values[field.key];

        if (isSecret) {
          const hasStored = secretKeysSet.includes(field.key);
          const isCleared = Boolean(clearedSecrets?.has(field.key));
          const draft = secretDrafts[field.key] ?? "";
          return (
            <div key={field.key} className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[11.5px] font-medium text-[#635B52]">
                  {field.label}
                  {field.required && <span className="text-[#D46A43] ml-0.5">*</span>}
                </label>
                {hasStored && !isCleared && onToggleClearSecret && (
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => onToggleClearSecret(field.key, true)}
                    className="text-[11px] text-[#D46A43] hover:underline cursor-pointer"
                  >
                    清除已存
                  </button>
                )}
              </div>
              <input
                type="password"
                autoComplete="new-password"
                disabled={disabled}
                value={draft}
                onChange={(e) => {
                  onSecretDraftChange?.(field.key, e.target.value);
                  if (e.target.value && isCleared) {
                    onToggleClearSecret?.(field.key, false);
                  }
                }}
                placeholder={
                  hasStored && !isCleared
                    ? "已加密存于本机 ~/.dawn/secrets.enc · 留空保持不变"
                    : isCleared
                      ? "保存后清除"
                      : field.placeholder || `输入${field.label}`
                }
                className="w-full h-[36px] px-3 rounded-xl bg-[#FAF6F0] border border-[rgba(31,28,24,0.08)] text-[12.5px] text-[#1F1C18] placeholder:text-[#9A9084] focus:outline-none focus:border-[#1F1C18]/30 disabled:opacity-60"
              />
              {field.help && (
                <p className="text-[11px] text-[#9A9084]">{field.help}</p>
              )}
            </div>
          );
        }

        if (field.type === "boolean") {
          const checked = Boolean(val ?? field.default ?? false);
          return (
            <label
              key={field.key}
              className="flex items-start gap-2.5 py-1 cursor-pointer select-none"
            >
              <input
                type="checkbox"
                disabled={disabled}
                checked={checked}
                onChange={(e) => onChange(field.key, e.target.checked)}
                className="mt-0.5 rounded border-[rgba(31,28,24,0.25)] accent-[#1F1C18]"
              />
              <span className="text-[12.5px] text-[#3F3A34]">
                <span className="font-medium">{field.label}</span>
                {field.help && (
                  <span className="block text-[11px] text-[#8A8075] mt-0.5">
                    {field.help}
                  </span>
                )}
              </span>
            </label>
          );
        }

        if (field.type === "select") {
          const normalizedOptions = (field.options || []).map((opt) =>
            typeof opt === "string" ? { label: opt, value: opt } : opt
          );
          const currentVal = String(
            val ?? field.default ?? normalizedOptions[0]?.value ?? ""
          );
          return (
            <div key={field.key} className="space-y-1">
              <label className="text-[11.5px] font-medium text-[#635B52]">
                {field.label}
                {field.required && <span className="text-[#D46A43] ml-0.5">*</span>}
              </label>
              <select
                disabled={disabled}
                value={currentVal}
                onChange={(e) => onChange(field.key, e.target.value)}
                className="w-full h-[36px] px-3 rounded-xl bg-[#FAF6F0] border border-[rgba(31,28,24,0.08)] text-[12.5px] text-[#1F1C18] focus:outline-none disabled:opacity-60"
              >
                {normalizedOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              {field.help && (
                <p className="text-[11px] text-[#9A9084]">{field.help}</p>
              )}
            </div>
          );
        }

        if (field.type === "textarea") {
          return (
            <div key={field.key} className="space-y-1">
              <label className="text-[11.5px] font-medium text-[#635B52]">
                {field.label}
                {field.required && <span className="text-[#D46A43] ml-0.5">*</span>}
              </label>
              <textarea
                rows={3}
                disabled={disabled}
                value={String(val ?? field.default ?? "")}
                onChange={(e) => onChange(field.key, e.target.value)}
                placeholder={field.placeholder || `输入${field.label}`}
                className="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[rgba(31,28,24,0.08)] text-[12.5px] text-[#1F1C18] placeholder:text-[#9A9084] focus:outline-none focus:border-[#1F1C18]/30 resize-y disabled:opacity-60"
              />
              {field.help && (
                <p className="text-[11px] text-[#9A9084]">{field.help}</p>
              )}
            </div>
          );
        }

        if (field.type === "path_list") {
          const list = Array.isArray(val)
            ? val.map(String).filter(Boolean)
            : typeof val === "string" && val.trim()
              ? [val.trim()]
              : [];
          const draft = pathInputDrafts[field.key] ?? "";
          const addPath = () => {
            const clean = draft.trim();
            if (!clean) return;
            if (!list.includes(clean)) {
              onChange(field.key, [...list, clean]);
            }
            setPathInputDrafts((prev) => ({ ...prev, [field.key]: "" }));
          };
          return (
            <div key={field.key} className="space-y-1.5">
              <label className="text-[11.5px] font-medium text-[#635B52]">
                {field.label}
                {field.required && <span className="text-[#D46A43] ml-0.5">*</span>}
              </label>
              {list.length > 0 && (
                <div className="space-y-1">
                  {list.map((p) => (
                    <div
                      key={p}
                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#FAF6F0] border border-[rgba(31,28,24,0.07)] text-[11.5px] text-[#3F3A34]"
                    >
                      <span className="truncate font-mono" title={p}>
                        {p}
                      </span>
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={() =>
                          onChange(
                            field.key,
                            list.filter((item) => item !== p)
                          )
                        }
                        className="text-[#9A9084] hover:text-[#D46A43] shrink-0 cursor-pointer"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  disabled={disabled}
                  value={draft}
                  onChange={(e) =>
                    setPathInputDrafts((prev) => ({
                      ...prev,
                      [field.key]: e.target.value,
                    }))
                  }
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addPath();
                    }
                  }}
                  placeholder={
                    field.placeholder ||
                    "从 Finder 拖入文件到窗口，或粘贴绝对路径后回车"
                  }
                  className="flex-1 h-[34px] px-3 rounded-xl bg-[#FAF6F0] border border-[rgba(31,28,24,0.08)] text-[12px] text-[#1F1C18] placeholder:text-[#9A9084] focus:outline-none"
                />
                <button
                  type="button"
                  disabled={disabled || !draft.trim()}
                  onClick={addPath}
                  className="h-[34px] px-2.5 rounded-xl bg-[#EFECE5] hover:bg-[#E5E0D7] text-[#1F1C18] text-[11.5px] inline-flex items-center gap-1 disabled:opacity-40 cursor-pointer"
                >
                  <Plus size={12} />
                  <span>添加</span>
                </button>
              </div>
              {field.help && (
                <p className="text-[11px] text-[#9A9084]">{field.help}</p>
              )}
            </div>
          );
        }

        const inputType =
          field.type === "number"
            ? "number"
            : field.type === "date"
              ? "date"
              : field.type === "url"
                ? "url"
                : "text";

        return (
          <div key={field.key} className="space-y-1">
            <label className="text-[11.5px] font-medium text-[#635B52]">
              {field.label}
              {field.required && <span className="text-[#D46A43] ml-0.5">*</span>}
            </label>
            <input
              type={inputType}
              disabled={disabled}
              value={String(val ?? field.default ?? "")}
              onChange={(e) =>
                onChange(
                  field.key,
                  field.type === "number"
                    ? e.target.value === ""
                      ? ""
                      : Number(e.target.value)
                    : e.target.value
                )
              }
              placeholder={field.placeholder || `输入${field.label}`}
              className="w-full h-[36px] px-3 rounded-xl bg-[#FAF6F0] border border-[rgba(31,28,24,0.08)] text-[12.5px] text-[#1F1C18] placeholder:text-[#9A9084] focus:outline-none focus:border-[#1F1C18]/30 disabled:opacity-60"
            />
            {field.help && (
              <p className="text-[11px] text-[#9A9084]">{field.help}</p>
            )}
          </div>
        );
      })}
    </div>
  );
}
