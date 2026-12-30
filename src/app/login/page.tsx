"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Lock, Mail } from "lucide-react";
import { DawnLogo } from "@/components/brand/DawnLogo";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!email.trim() || !password || loading) return;

    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: email.trim(),
          password,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error || "邮箱或密码不正确");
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

      <div className="relative z-10 w-full max-w-[400px] pebble-card p-8">
        <div className="flex items-center gap-3.5 mb-7">
          <DawnLogo variant="mark" size={44} />
          <div>
            <h1 className="font-serif-journal text-[24px] font-semibold tracking-[-0.02em] text-[#1F1C18] leading-none">
              Nova · 晨星
            </h1>
            <p className="text-[11.5px] tracking-[0.06em] uppercase text-[#9A9084] mt-1.5">
              Personal AI Workspace
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div
            className="flex items-center gap-2.5 rounded-full bg-[#FAF6F0] border px-4 h-[44px] transition-colors focus-within:border-[#1F1C18]/30"
            style={{
              borderColor: error
                ? "var(--dawn-terracotta)"
                : "rgba(31, 28, 24, 0.09)",
            }}
          >
            <Mail size={14} strokeWidth={1.6} className="text-[#9A9084] shrink-0" />
            <input
              type="email"
              autoComplete="email"
              autoFocus
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="登录邮箱"
              className="flex-1 bg-transparent text-[14px] text-[#1F1C18] placeholder:text-[#9A9084] focus:outline-none"
            />
          </div>

          <div
            className="flex items-center gap-2.5 rounded-full bg-[#FAF6F0] border px-4 h-[44px] transition-colors focus-within:border-[#1F1C18]/30"
            style={{
              borderColor: error
                ? "var(--dawn-terracotta)"
                : "rgba(31, 28, 24, 0.09)",
            }}
          >
            <Lock size={14} strokeWidth={1.6} className="text-[#9A9084] shrink-0" />
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="登录密码"
              className="flex-1 bg-transparent text-[14px] text-[#1F1C18] placeholder:text-[#9A9084] focus:outline-none"
            />
          </div>

          {error && (
            <p className="text-[12.5px] text-[#D46A43] px-1">{error}</p>
          )}

          <button
            type="submit"
            disabled={loading || !email.trim() || !password}
            className="w-full h-[44px] mt-1 rounded-full bg-[#1F1C18] hover:bg-[#332E28] text-[#FAF6F0] text-[13.5px] font-medium flex items-center justify-center gap-1.5 transition-all disabled:opacity-45 cursor-pointer shadow-sm"
          >
            <span>{loading ? "正在进入晨星工作台..." : "登录 Nova 工作台"}</span>
            {!loading && <ArrowRight size={14} strokeWidth={1.6} />}
          </button>
        </form>

        <p className="mt-6 text-center text-[11.5px] text-[#9A9084]">
          内部邀请制工作台 · 多账户加密隔离
        </p>
      </div>
    </div>
  );
}
