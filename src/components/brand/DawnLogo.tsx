import type { CSSProperties } from "react";

interface DawnLogoProps {
  /** "mark" = 仅流光图形；"lockup" = 流光图形 + 衬线体 Dawn 字标 */
  variant?: "mark" | "lockup";
  /** 图形尺寸（px），默认 28 */
  size?: number;
  /** 可选副标题（仅 lockup 模式有效） */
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
      src="/icons/dawn-logo-luminous.png"
      alt={variant === "mark" ? "Dawn 晨光标志" : ""}
      aria-hidden={variant === "lockup"}
      width={size}
      height={size}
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
          style={{ fontSize: Math.max(16, Math.round(size * 0.66)) }}
        >
          Dawn
        </span>
        {subtitle && (
          <span className="text-[11.5px] font-normal text-[#9A9084] hidden xl:inline">
            {subtitle}
          </span>
        )}
      </span>
    </span>
  );
}
