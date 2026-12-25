"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Lock, ArrowRight } from "lucide-react";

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
        setError(data.error || "PIN 码验证失败");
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
    <div className="relative min-h-dvh w-full flex items-center justify-center p-5 overflow-hidden">
      <div className="ambient-sunlight" />
      <div className="paper-grain" />

      <div className="relative z-10 w-full max-w-[380px] pebble-card p-8">
        <div className="flex items-center gap-3 mb-6">
          <div className="w-10 h-10 rounded-[13px] bg-[#1F1D1A] text-[#FAF8F4] flex items-center justify-center shadow-sm">
            <svg
              width="17"
              height="17"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
            >
              <circle cx="8" cy="8" r="4.2" />
              <path d="M8 1.8v1.8M8 12.4v1.8M1.8 8h1.8M12.4 8h1.8" />
            </svg>
          </div>
          <div>
            <h1 className="font-serif-journal text-[20px] font-semibold tracking-tight text-[#1F1D1A] leading-tight">
              Relay · 晨光手账 Pro
            </h1>
            <p className="text-[12px] text-[#9E978E] mt-0.5">
              个人事务中枢 · PIN 访问验证
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div
            className="flex items-center gap-2.5 rounded-full bg-[#FAF8F4] border px-4 h-[44px] transition-colors"
            style={{
              borderColor: error
                ? "var(--morandi-terra)"
                : "rgba(31, 29, 26, 0.09)",
            }}
          >
            <Lock size={14} strokeWidth={1.6} className="text-[#9E978E] shrink-0" />
            <input
              type="password"
              inputMode="numeric"
              autoFocus
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              placeholder="输入访问 PIN 码"
              className="flex-1 bg-transparent text-[14px] tabular text-[#1F1D1A] placeholder:text-[#9E978E] focus:outline-none"
            />
          </div>

          {error && (
            <p className="text-[12.5px] text-[#C65D4B] px-1">{error}</p>
          )}

          <button
            type="submit"
            disabled={loading || !pin.trim()}
            className="w-full h-[44px] rounded-full bg-[#1F1D1A] hover:bg-[#33302B] text-[#FAF8F4] text-[13.5px] font-medium flex items-center justify-center gap-1.5 transition-all disabled:opacity-45 cursor-pointer shadow-sm"
          >
            <span>{loading ? "正在解锁手账..." : "进入工作台"}</span>
            {!loading && <ArrowRight size={14} strokeWidth={1.6} />}
          </button>
        </form>
      </div>
    </div>
  );
}
