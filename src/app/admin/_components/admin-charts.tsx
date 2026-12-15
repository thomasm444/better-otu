"use client";

import { useId, useState } from "react";
import type { TimeSeriesPoint } from "@/lib/admin-server";

export function AreaTimeChart({
  title,
  subtitle,
  data,
  valueKey = "value",
  accentColor = "#187f9e",
  valueSuffix = "",
}: {
  title: string;
  subtitle?: string;
  data: TimeSeriesPoint[];
  valueKey?: "value" | "cumulative";
  accentColor?: string;
  valueSuffix?: string;
}) {
  const gradId = useId();
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const w = 520;
  const h = 150;
  const padX = 10;
  const padTop = 14;
  const padBottom = 22;
  const plotH = h - padTop - padBottom;
  const plotW = w - padX * 2;

  const values = data.map((d) =>
    valueKey === "cumulative" ? (d.cumulative ?? d.value) : d.value,
  );
  const maxVal = Math.max(1, ...values);
  const minVal = valueKey === "cumulative" ? Math.min(...values) : 0;
  const span = Math.max(1, maxVal - minVal);

  const points = data.map((d, idx) => {
    const val = valueKey === "cumulative" ? (d.cumulative ?? d.value) : d.value;
    const x =
      data.length <= 1
        ? padX + plotW / 2
        : padX + (idx / (data.length - 1)) * plotW;
    const y = padTop + plotH - ((val - minVal) / span) * plotH;
    return { x, y, val, label: d.label, daily: d.value };
  });

  const linePath = points
    .map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(" ");
  const areaPath =
    points.length > 0
      ? `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} L ${points[0].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} Z`
      : "";

  const activePoint =
    hoverIdx !== null && points[hoverIdx] ? points[hoverIdx] : null;
  const latestVal = values.length > 0 ? values[values.length - 1] : 0;

  return (
    <div className="rounded-2xl border border-line bg-surface p-4 shadow-[var(--shadow-sm)]">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
            {title}
          </h3>
          {subtitle && (
            <p className="mt-0.5 text-[11px] text-ink-muted">{subtitle}</p>
          )}
        </div>
        <div className="text-right">
          <div className="font-mono text-lg font-bold text-ink tabular-nums">
            {(activePoint ? activePoint.val : latestVal).toLocaleString()}
            {valueSuffix}
          </div>
          <div className="text-[10.5px] text-ink-muted">
            {activePoint ? activePoint.label : "Latest"}
          </div>
        </div>
      </div>

      <div className="relative mt-2">
        <svg
          viewBox={`0 0 ${w} ${h}`}
          className="h-36 w-full overflow-visible"
          onMouseLeave={() => setHoverIdx(null)}
        >
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={accentColor} stopOpacity={0.3} />
              <stop offset="100%" stopColor={accentColor} stopOpacity={0.0} />
            </linearGradient>
          </defs>

          {/* Horizontal Gridlines */}
          {[0, 0.5, 1].map((frac) => {
            const y = padTop + plotH * frac;
            return (
              <line
                key={frac}
                x1={padX}
                y1={y}
                x2={w - padX}
                y2={y}
                stroke="currentColor"
                strokeOpacity={0.08}
                strokeDasharray="3 3"
              />
            );
          })}

          {areaPath && <path d={areaPath} fill={`url(#${gradId})`} />}
          {linePath && (
            <path
              d={linePath}
              fill="none"
              stroke={accentColor}
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}

          {/* X-axis edge labels */}
          {points.length > 0 && (
            <>
              <text
                x={padX}
                y={h - 4}
                fontSize={10}
                fill="currentColor"
                opacity={0.5}
              >
                {points[0].label}
              </text>
              {points.length > 2 && (
                <text
                  x={w / 2}
                  y={h - 4}
                  textAnchor="middle"
                  fontSize={10}
                  fill="currentColor"
                  opacity={0.5}
                >
                  {points[Math.floor(points.length / 2)].label}
                </text>
              )}
              <text
                x={w - padX}
                y={h - 4}
                textAnchor="end"
                fontSize={10}
                fill="currentColor"
                opacity={0.5}
              >
                {points[points.length - 1].label}
              </text>
            </>
          )}

          {/* Hover crosshair */}
          {activePoint && (
            <>
              <line
                x1={activePoint.x}
                y1={padTop}
                x2={activePoint.x}
                y2={padTop + plotH}
                stroke={accentColor}
                strokeOpacity={0.45}
                strokeDasharray="2 2"
              />
              <circle
                cx={activePoint.x}
                cy={activePoint.y}
                r={4}
                fill={accentColor}
                stroke="var(--color-surface, #fff)"
                strokeWidth={2}
              />
            </>
          )}

          {/* Invisible hover hit columns */}
          {points.map((p, idx) => {
            const colW = points.length > 1 ? plotW / (points.length - 1) : plotW;
            return (
              <rect
                key={idx}
                x={p.x - colW / 2}
                y={0}
                width={colW}
                height={h}
                fill="transparent"
                onMouseEnter={() => setHoverIdx(idx)}
              />
            );
          })}
        </svg>
      </div>
    </div>
  );
}

export interface DonutSegment {
  label: string;
  value: number;
  color: string;
}

export function DonutRingChart({
  title,
  centerLabel,
  centerValue,
  segments,
}: {
  title: string;
  centerLabel: string;
  centerValue: string;
  segments: DonutSegment[];
}) {
  const [hovered, setHovered] = useState<number | null>(null);
  const total = segments.reduce((sum, s) => sum + s.value, 0);
  const size = 128;
  const strokeW = 14;
  const r = (size - strokeW) / 2;
  const circ = 2 * Math.PI * r;

  const computed = segments.map((seg, idx) => {
    const prior = segments
      .slice(0, idx)
      .reduce((sum, s) => sum + s.value, 0);
    const frac = total > 0 ? seg.value / total : 0;
    const offset = total > 0 ? (prior / total) * circ : 0;
    return {
      ...seg,
      frac,
      dashArray: `${(frac * circ).toFixed(2)} ${circ.toFixed(2)}`,
      dashOffset: -offset,
    };
  });

  return (
    <div className="rounded-2xl border border-line bg-surface p-4 shadow-[var(--shadow-sm)]">
      <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
        {title}
      </h3>
      <div className="mt-3 flex flex-col items-center gap-4 sm:flex-row">
        <div className="relative h-32 w-32 shrink-0">
          <svg
            viewBox={`0 0 ${size} ${size}`}
            className="h-full w-full -rotate-90"
          >
            <circle
              cx={size / 2}
              cy={size / 2}
              r={r}
              fill="none"
              stroke="currentColor"
              strokeOpacity={0.08}
              strokeWidth={strokeW}
            />
            {computed.map((seg, idx) => (
              <circle
                key={seg.label}
                cx={size / 2}
                cy={size / 2}
                r={r}
                fill="none"
                stroke={seg.color}
                strokeWidth={hovered === idx ? strokeW + 3 : strokeW}
                strokeDasharray={seg.dashArray}
                strokeDashoffset={seg.dashOffset}
                className="transition-all duration-150"
                onMouseEnter={() => setHovered(idx)}
                onMouseLeave={() => setHovered(null)}
              />
            ))}
          </svg>
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
            <span className="font-mono text-sm font-bold text-ink tabular-nums">
              {hovered !== null && computed[hovered]
                ? computed[hovered].value.toLocaleString()
                : centerValue}
            </span>
            <span className="max-w-[76px] truncate text-[9.5px] text-ink-muted">
              {hovered !== null && computed[hovered]
                ? computed[hovered].label
                : centerLabel}
            </span>
          </div>
        </div>

        <div className="min-w-0 flex-1 space-y-1.5 text-xs">
          {computed.map((seg, idx) => (
            <div
              key={seg.label}
              onMouseEnter={() => setHovered(idx)}
              onMouseLeave={() => setHovered(null)}
              className="flex items-center justify-between gap-2 rounded-md px-1.5 py-0.5 transition-colors hover:bg-surface-subtle"
            >
              <div className="flex min-w-0 items-center gap-2">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: seg.color }}
                />
                <span className="truncate text-[11.5px] text-ink-secondary">
                  {seg.label}
                </span>
              </div>
              <span className="shrink-0 font-mono text-[11px] font-medium text-ink tabular-nums">
                {seg.value.toLocaleString()} (
                {Math.round(seg.frac * 100)}%)
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
