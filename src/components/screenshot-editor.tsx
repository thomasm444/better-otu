"use client";

import React, { useEffect, useRef, useState } from "react";

import { useEscapeClose } from "@/hooks/use-backdrop-close";

type EditorTool = "red" | "white" | "crop";

interface Stroke {
  color: string;
  points: Array<{ x: number; y: number }>;
}

interface CropBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function ScreenshotEditor({
  file,
  initialTool = "red",
  onSave,
  onCancel,
}: {
  file: File;
  initialTool?: EditorTool;
  onSave: (annotatedFile: File) => void;
  onCancel: () => void;
}) {
  const [tool, setTool] = useState<EditorTool>(initialTool);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [activeStroke, setActiveStroke] = useState<Stroke | null>(null);
  const [cropBox, setCropBox] = useState<CropBox | null>(null);
  const [appliedCrop, setAppliedCrop] = useState<CropBox | null>(null);
  const cropStartRef = useRef<{ x: number; y: number } | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [imgSize, setImgSize] = useState<{ w: number; h: number } | null>(null);

  useEscapeClose(onCancel, true);

  // Load image into memory
  useEffect(() => {
    const url = URL.createObjectURL(file);
    const img = new window.Image();
    img.onload = () => {
      imgRef.current = img;
      setImgSize({ w: img.naturalWidth, h: img.naturalHeight });
    };
    img.src = url;
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [file]);

  // Redraw canvas whenever image, crop, or strokes change
  useEffect(() => {
    const canvas = canvasRef.current;
    const img = imgRef.current;
    if (!canvas || !img || !imgSize) return;

    const sx = appliedCrop ? Math.round(appliedCrop.x) : 0;
    const sy = appliedCrop ? Math.round(appliedCrop.y) : 0;
    const sw = appliedCrop ? Math.round(appliedCrop.width) : imgSize.w;
    const sh = appliedCrop ? Math.round(appliedCrop.height) : imgSize.h;

    canvas.width = sw;
    canvas.height = sh;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.clearRect(0, 0, sw, sh);
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);

    const lineWidth = Math.max(3, Math.round(Math.min(sw, sh) * 0.006));
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    const allStrokes = activeStroke ? [...strokes, activeStroke] : strokes;
    for (const s of allStrokes) {
      if (s.points.length === 0) continue;
      ctx.strokeStyle = s.color;
      ctx.lineWidth = lineWidth;
      ctx.beginPath();
      ctx.moveTo(s.points[0].x - sx, s.points[0].y - sy);
      for (let i = 1; i < s.points.length; i++) {
        ctx.lineTo(s.points[i].x - sx, s.points[i].y - sy);
      }
      if (s.points.length === 1) {
        ctx.lineTo(s.points[0].x - sx + 0.1, s.points[0].y - sy + 0.1);
      }
      ctx.stroke();
    }

    if (cropBox && cropBox.width > 2 && cropBox.height > 2) {
      ctx.save();
      ctx.fillStyle = "rgba(0, 0, 0, 0.48)";
      ctx.fillRect(0, 0, sw, sh);
      const rx = cropBox.x - sx;
      const ry = cropBox.y - sy;
      ctx.clearRect(rx, ry, cropBox.width, cropBox.height);
      ctx.drawImage(
        img,
        cropBox.x,
        cropBox.y,
        cropBox.width,
        cropBox.height,
        rx,
        ry,
        cropBox.width,
        cropBox.height,
      );
      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = Math.max(2, Math.round(lineWidth * 0.7));
      ctx.strokeRect(rx, ry, cropBox.width, cropBox.height);
      ctx.restore();
    }
  }, [imgSize, strokes, activeStroke, appliedCrop, cropBox]);

  function toImageCoords(e: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const ox = appliedCrop ? appliedCrop.x : 0;
    const oy = appliedCrop ? appliedCrop.y : 0;
    const x = ((e.clientX - rect.left) / Math.max(1, rect.width)) * canvas.width + ox;
    const y = ((e.clientY - rect.top) / Math.max(1, rect.height)) * canvas.height + oy;
    return { x, y };
  }

  function handlePointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = toImageCoords(e);
    if (tool === "crop") {
      cropStartRef.current = pt;
      setCropBox({ x: pt.x, y: pt.y, width: 0, height: 0 });
    } else {
      setActiveStroke({
        color: tool === "red" ? "#ef4444" : "#ffffff",
        points: [pt],
      });
    }
  }

  function handlePointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    const pt = toImageCoords(e);
    if (tool === "crop") {
      const start = cropStartRef.current;
      if (!start) return;
      setCropBox({
        x: Math.min(start.x, pt.x),
        y: Math.min(start.y, pt.y),
        width: Math.abs(pt.x - start.x),
        height: Math.abs(pt.y - start.y),
      });
    } else if (activeStroke) {
      setActiveStroke((prev) =>
        prev ? { ...prev, points: [...prev.points, pt] } : null,
      );
    }
  }

  function handlePointerUp() {
    if (tool === "crop") {
      cropStartRef.current = null;
      if (cropBox && cropBox.width >= 20 && cropBox.height >= 20) {
        setAppliedCrop(cropBox);
        setCropBox(null);
        setTool("red");
      } else {
        setCropBox(null);
      }
    } else if (activeStroke) {
      setStrokes((prev) => [...prev, activeStroke]);
      setActiveStroke(null);
    }
  }

  async function handleConfirm() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/png"),
    );
    if (!blob) return;
    const outFile = new File([blob], `screenshot-${Date.now()}.png`, {
      type: "image/png",
    });
    onSave(outFile);
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Edit screenshot"
      className="fixed inset-0 z-[1420] flex items-center justify-center bg-black/75 p-3 backdrop-blur-xs sm:p-6"
    >
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-line bg-surface text-ink shadow-2xl">
        {/* Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line-subtle bg-surface-subtle/60 px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-xs font-semibold text-ink">
              Markup &amp; Crop
            </span>

            <button
              type="button"
              onClick={() => setTool("red")}
              aria-pressed={tool === "red"}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                tool === "red"
                  ? "border-rose-400 bg-rose-500/15 text-rose-600 dark:text-rose-300"
                  : "border-line bg-surface text-ink-secondary hover:text-ink"
              }`}
            >
              <span className="h-2.5 w-2.5 rounded-full bg-rose-500" />
              Red Marker
            </button>

            <button
              type="button"
              onClick={() => setTool("white")}
              aria-pressed={tool === "white"}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                tool === "white"
                  ? "border-accent-line bg-accent-soft text-accent-ink"
                  : "border-line bg-surface text-ink-secondary hover:text-ink"
              }`}
            >
              <span className="h-2.5 w-2.5 rounded-full border border-slate-400 bg-white" />
              White Marker
            </button>

            <button
              type="button"
              onClick={() => setTool("crop")}
              aria-pressed={tool === "crop"}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                tool === "crop"
                  ? "border-accent-line bg-accent-soft text-accent-ink"
                  : "border-line bg-surface text-ink-secondary hover:text-ink"
              }`}
            >
              Crop Frame
            </button>

            {appliedCrop && (
              <button
                type="button"
                onClick={() => setAppliedCrop(null)}
                className="cursor-pointer rounded-lg border border-line bg-surface px-2 py-1 text-[11px] font-medium text-ink-muted hover:text-ink"
              >
                Reset Crop
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={strokes.length === 0}
              onClick={() => setStrokes((prev) => prev.slice(0, -1))}
              className="cursor-pointer rounded-lg border border-line bg-surface px-2.5 py-1 text-xs font-medium text-ink-secondary hover:text-ink disabled:cursor-not-allowed disabled:opacity-45"
            >
              Undo
            </button>
            <button
              type="button"
              disabled={strokes.length === 0}
              onClick={() => setStrokes([])}
              className="cursor-pointer rounded-lg border border-line bg-surface px-2.5 py-1 text-xs font-medium text-ink-secondary hover:text-ink disabled:cursor-not-allowed disabled:opacity-45"
            >
              Clear
            </button>
          </div>
        </div>

        {/* Canvas Area */}
        <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-[#0b1018]/90 p-3">
          {!imgSize ? (
            <div className="py-12 text-xs text-ink-muted">
              Loading screenshot...
            </div>
          ) : (
            <canvas
              ref={canvasRef}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              className="max-h-[70vh] max-w-full cursor-crosshair rounded-lg shadow-lg touch-none"
            />
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-2 border-t border-line-subtle bg-surface px-4 py-3">
          <span className="text-[11px] text-ink-muted">
            {tool === "crop"
              ? "Drag a box on the image to crop"
              : "Draw on the image to circle or point at things"}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onCancel}
              className="cursor-pointer rounded-lg border border-line bg-surface px-3.5 py-1.5 text-xs font-medium text-ink-secondary hover:bg-surface-subtle hover:text-ink"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void handleConfirm()}
              className="cursor-pointer rounded-lg bg-brand px-4 py-1.5 text-xs font-medium text-brand-fg transition-colors hover:bg-brand-hover"
            >
              Use Screenshot
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
