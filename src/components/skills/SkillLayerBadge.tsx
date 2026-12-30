'use client';

import React from 'react';

export type SkillLayer = 'L1' | 'L2' | 'L3';

export interface SkillLayerBadgeProps {
  /** 支持直接传 'L1' | 'L2' | 'L3'，或自动解析 skill.yaml 的 executor_layer 字符串 */
  layer: SkillLayer | string;
  /** icon: 独立星图晶面徽章 | pill: 星图徽章 + 极简标签胶囊 */
  variant?: 'icon' | 'pill';
  /** sm: 24px | md: 34px | lg: 48px */
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const LAYER_META: Record<
  SkillLayer,
  {
    shortLabel: string;
    fullTitle: string;
    svgSrc: string;
    pillClass: string;
    dotColor: string;
  }
> = {
  L1: {
    shortLabel: 'L1 本地文档',
    fullTitle: 'L1 本地确定性文档与表格引擎',
    svgSrc: '/icons/skills/l1-star-badge.svg',
    pillClass:
      'bg-[#FFF8F0] text-[#B85A38] border-[#F2D5B8] shadow-[0_1px_6px_rgba(229,162,75,0.14)]',
    dotColor: '#E5A24B',
  },
  L2: {
    shortLabel: 'L2 网页流转',
    fullTitle: 'L2 浏览器持久化自动化引擎',
    svgSrc: '/icons/skills/l2-star-badge.svg',
    pillClass:
      'bg-[#F2FAFF] text-[#2473BE] border-[#C6E6FB] shadow-[0_1px_6px_rgba(94,200,242,0.16)]',
    dotColor: '#5EC8F2',
  },
  L3: {
    shortLabel: 'L3 桌面操控',
    fullTitle: 'L3 原生桌面 GUI 智能操控引擎',
    svgSrc: '/icons/skills/l3-star-badge.svg',
    pillClass:
      'bg-[#F6F4FF] text-[#6450D6] border-[#DAD3FC] shadow-[0_1px_6px_rgba(139,124,246,0.16)]',
    dotColor: '#8B7CF6',
  },
};

export function normalizeSkillLayer(raw: string): SkillLayer {
  const upper = (raw || '').toUpperCase();
  if (upper.startsWith('L3') || upper.includes('GUI') || upper.includes('DESKTOP')) return 'L3';
  if (upper.startsWith('L2') || upper.includes('BROWSER') || upper.includes('PLAYWRIGHT')) return 'L2';
  return 'L1';
}

const SIZE_PX: Record<'sm' | 'md' | 'lg', number> = {
  sm: 24,
  md: 36,
  lg: 48,
};

export function SkillLayerBadge({
  layer,
  variant = 'icon',
  size = 'md',
  className = '',
}: SkillLayerBadgeProps) {
  const resolved = normalizeSkillLayer(layer);
  const meta = LAYER_META[resolved];
  const px = SIZE_PX[size];

  if (variant === 'pill') {
    return (
      <span
        title={meta.fullTitle}
        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium tracking-tight transition-transform duration-200 hover:scale-[1.02] ${meta.pillClass} ${className}`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={meta.svgSrc}
          alt={meta.fullTitle}
          width={size === 'sm' ? 18 : 22}
          height={size === 'sm' ? 18 : 22}
          draggable={false}
          className="shrink-0 select-none"
        />
        <span className="tabular-nums">{meta.shortLabel}</span>
      </span>
    );
  }

  return (
    <span
      title={meta.fullTitle}
      style={{ width: px, height: px }}
      className={`inline-flex shrink-0 items-center justify-center transition-transform duration-200 hover:scale-105 ${className}`}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={meta.svgSrc}
        alt={meta.fullTitle}
        width={px}
        height={px}
        draggable={false}
        className="h-full w-full object-contain select-none"
      />
    </span>
  );
}

export default SkillLayerBadge;
