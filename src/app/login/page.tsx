"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { LayoutGrid, Lock, ArrowRight } from "lucide-react";

export default function LoginPage() {
  const router = useRouter();
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!pin.trim() || loading) return;

    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/pin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok) {
        setError(data.error || "验证失败");
        setLoading(false);
        return;
      }
      router.replace("/");
      router.refresh();
    } catch {
      setError("网络连接失败，请稍后重试");
      setLoading(false);
    }
  }

  return (
    <div
      className="h-dvh w-full flex items-center justify-center p-4"
      style={{ backgroundColor: "var(--bg-canvas)" }}
    >
      <div
        className="w-full max-w-[340px] rounded-[6px] border p-6"
        style={{
          backgroundColor: "var(--bg-surface)",
          borderColor: "var(--border-subtle)",
        }}
      >
        <div className="flex items-center gap-2.5 mb-5">
          <div
            className="w-7 h-7 rounded-[4px] border flex items-center justify-center"
            style={{
              backgroundColor: "var(--bg-canvas)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <LayoutGrid size={14} strokeWidth={1.5} />
          </div>
          <div>
            <h1 className="text-[14px] font-semibold tracking-tight leading-none">
              Relay 中枢
            </h1>
            <p
              className="text-[11.5px] mt-1"
              style={{ color: "var(--text-muted)" }}
            >
              个人事务工作台 · PIN 访问验证
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div
            className="flex items-center gap-2 rounded-[5px] border px-3 h-[38px]"
            style={{
              backgroundColor: "var(--bg-canvas)",
              borderColor: error ? "var(--status-danger)" : "var(--border-subtle)",
            }}
          >
            <Lock
              size={13}
              strokeWidth={1.5}
              style={{ color: "var(--text-muted)" }}
            />
            <input
              type="password"
              inputMode="numeric"
              autoFocus
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              placeholder="输入访问 PIN 码"
              className="flex-1 bg-transparent text-[13px] mono focus:outline-none"
              style={{ color: "var(--text-primary)" }}
            />
          </div>

          {error && (
            <p
              className="text-[12px]"
              style={{ color: "var(--status-danger)" }}
            >
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={loading || !pin.trim()}
            className="w-full h-[36px] rounded-[5px] text-[12.5px] font-medium flex items-center justify-center gap-1.5 transition-opacity disabled:opacity-45 cursor-pointer"
            style={{
              backgroundColor: "var(--accent)",
              color: "var(--accent-fg)",
            }}
          >
            <span>{loading ? "验证中..." : "进入工作台"}</span>
            {!loading && <ArrowRight size={13} strokeWidth={1.5} />}
          </button>
        </form>
      </div>
    </div>
  );
}
