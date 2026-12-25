"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Lock, ArrowRight } from "lucide-react";
import { DawnLogo } from "@/components/brand/DawnLogo";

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

      <div className="relative z-10 w-full max-w-[388px] pebble-card p-8">
        <div className="flex items-center gap-3.5 mb-7">
          <DawnLogo variant="mark" size={30} framed />
          <div>
            <h1 className="font-serif-journal text-[24px] font-semibold tracking-[-0.02em] text-[#1F1C18] leading-none">
              Dawn
            </h1>
            <p className="text-[11.5px] tracking-[0.06em] uppercase text-[#9A9084] mt-1.5">
              Personal AI Workspace
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div
            className="flex items-center gap-2.5 rounded-full bg-[#FAF6F0] border px-4 h-[44px] transition-colors"
            style={{
              borderColor: error
                ? "var(--dawn-terracotta)"
                : "rgba(31, 28, 24, 0.09)",
            }}
          >
            <Lock size={14} strokeWidth={1.6} className="text-[#9A9084] shrink-0" />
            <input
              type="password"
              inputMode="numeric"
              autoFocus
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              placeholder="输入访问 PIN 码"
              className="flex-1 bg-transparent text-[14px] tabular text-[#1F1C18] placeholder:text-[#9A9084] focus:outline-none"
            />
          </div>

          {error && (
            <p className="text-[12.5px] text-[#D46A43] px-1">{error}</p>
          )}

          <button
            type="submit"
            disabled={loading || !pin.trim()}
            className="w-full h-[44px] rounded-full bg-[#1F1C18] hover:bg-[#332E28] text-[#FAF6F0] text-[13.5px] font-medium flex items-center justify-center gap-1.5 transition-all disabled:opacity-45 cursor-pointer shadow-sm"
          >
            <span>{loading ? "正在解锁晨光工作台..." : "进入 Dawn 工作台"}</span>
            {!loading && <ArrowRight size={14} strokeWidth={1.6} />}
          </button>
        </form>
      </div>
    </div>
  );
}
