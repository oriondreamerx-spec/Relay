import type { CSSProperties } from "react";

interface DawnLogoProps {
  /** "mark" = 仅流光图形；"lockup" = 流光图形 + 衬线体 Nova · 晨星 字标 */
  variant?: "mark" | "lockup";
  /** 图形尺寸（px），默认 28 */
  size?: number;
  /** 可选副标题（仅 lockup 模式有效，如 "晨星"） */
  subtitle?: string;
  className?: string;
  style?: CSSProperties;
}

export function DawnLogo({
  variant = "lockup",
  size = 28,
  subtitle,
  className = "",
  style,
}: DawnLogoProps) {
  const markImg = (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/icons/nova-logo.png"
      alt={variant === "mark" ? "Nova · 晨星标志" : ""}
      aria-hidden={variant === "lockup"}
      width={size}
      height={size}
      draggable={false}
      className="shrink-0 object-contain select-none"
      style={{ width: size, height: size }}
    />
  );

  if (variant === "mark") {
    return (
      <span className={`inline-flex items-center ${className}`} style={style}>
        {markImg}
      </span>
    );
  }

  return (
    <span
      className={`inline-flex items-center gap-2 select-none ${className}`}
      style={style}
    >
      {markImg}
      <span className="flex items-baseline gap-1.5 leading-none">
        <span
          className="font-serif-journal font-semibold tracking-[-0.02em] text-[#1F1C18]"
          style={{ fontSize: Math.max(16, Math.round(size * 0.68)) }}
        >
          Nova
        </span>
        {subtitle && (
          <span className="font-serif-journal text-[13px] font-medium text-[#635B52] hidden xl:inline">
            · {subtitle}
          </span>
        )}
      </span>
    </span>
  );
}

export const NovaLogo = DawnLogo;
