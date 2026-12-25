import type { CSSProperties } from "react";

interface DawnLogoProps {
  /** "mark" = 仅矢量图形；"lockup" = 图形 + 衬线体 Dawn 字标 */
  variant?: "mark" | "lockup";
  /** 图形尺寸（px），默认 28 */
  size?: number;
  /** 是否显示副标题（仅 lockup 模式有效） */
  subtitle?: string;
  /** 是否在图形外包裹暖象牙白圆角瓷砖底 */
  framed?: boolean;
  className?: string;
  style?: CSSProperties;
}

export function DawnLogo({
  variant = "lockup",
  size = 28,
  subtitle,
  framed = false,
  className = "",
  style,
}: DawnLogoProps) {
  const markSvg = (
    <svg
      width={size}
      height={size}
      viewBox="0 0 120 120"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden={variant === "lockup"}
      aria-label={variant === "mark" ? "Dawn 晨光标志" : undefined}
      className="shrink-0"
    >
      {/* Warm Terracotta (#D46A43): Top & right arc of D wrapping the open folio right page */}
      <path
        d="M18 14 H55 C86 14 104 30 104 54 C104 72 91 84 68 85 H59 C68 82 78 78 86 73 V33 C76 36 66 41 58 47 C50 37 33 36 22 45 C20 47 18 49 18 52 V14 Z"
        fill="#D46A43"
      />
      {/* Dawn Amber (#E5A24B): Rising sun dome / left folio page */}
      <path
        d="M18 59 C18 47 28 40 40 40.5 C50 41 57.5 47.5 57.5 57 V83.5 C43 82.5 29 86.5 18 96 V59 Z"
        fill="#E5A24B"
      />
      {/* Sage Linen (#6B7C6E): Grounded organic wave completing the base of D */}
      <path
        d="M21 106 C24 94.5 36 89 51 89.5 C66 90 80 90 92 82.5 C98.5 78.5 103 72 105.5 64 C105.5 90 85 106 54 106 H21 Z"
        fill="#6B7C6E"
      />
    </svg>
  );

  const markNode = framed ? (
    <span
      className="inline-flex items-center justify-center rounded-[12px] bg-[#FAF6F0] border border-[rgba(31,28,24,0.08)] shadow-xs shrink-0"
      style={{
        width: Math.round(size * 1.38),
        height: Math.round(size * 1.38),
      }}
    >
      {markSvg}
    </span>
  ) : (
    markSvg
  );

  if (variant === "mark") {
    return (
      <span className={`inline-flex items-center ${className}`} style={style}>
        {markNode}
      </span>
    );
  }

  return (
    <span
      className={`inline-flex items-center gap-2.5 select-none ${className}`}
      style={style}
    >
      {markNode}
      <span className="flex flex-col leading-none">
        <span className="flex items-baseline gap-1.5">
          <span
            className="font-serif-journal font-semibold tracking-[-0.02em] text-[#1F1C18]"
            style={{ fontSize: Math.max(16, Math.round(size * 0.68)) }}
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
    </span>
  );
}
