"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

import { FeedbackForm } from "@/app/feedback/_components/feedback-form";
import { ScreenshotEditor } from "@/components/screenshot-editor";
import { useBackdropClose, useEscapeClose } from "@/hooks/use-backdrop-close";

interface FeedbackContextValue {
  isOpen: boolean;
  openFeedback: () => void;
  closeFeedback: () => void;
}

interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const FeedbackContext = createContext<FeedbackContextValue>({
  isOpen: false,
  openFeedback: () => {},
  closeFeedback: () => {},
});

export function useFeedback() {
  return useContext(FeedbackContext);
}

export function FeedbackFooterTrigger() {
  const { openFeedback } = useFeedback();
  return (
    <button
      type="button"
      onClick={openFeedback}
      className="cursor-pointer transition-colors hover:text-ink"
    >
      Feedback
    </button>
  );
}

export function FeedbackProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [isCapturing, setIsCapturing] = useState(false);
  const [isCaptureBusy, setIsCaptureBusy] = useState(false);
  const [editingCapture, setEditingCapture] = useState<{
    file: File;
    initialTool: "red" | "white" | "crop";
  } | null>(null);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const captureCallbackRef = useRef<((file: File) => void) | null>(null);

  // Drag-selection state for cropping a specific region
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);
  const [selectionRect, setSelectionRect] = useState<CropRect | null>(null);

  const openFeedback = useCallback(() => {
    setCaptureError(null);
    setIsCapturing(false);
    setSelectionRect(null);
    dragStartRef.current = null;
    setIsOpen(true);
  }, []);

  const closeFeedback = useCallback(() => {
    setIsCapturing(false);
    setIsCaptureBusy(false);
    setEditingCapture(null);
    setSelectionRect(null);
    dragStartRef.current = null;
    setCaptureError(null);
    setIsOpen(false);
  }, []);

  const cancelCapture = useCallback(() => {
    setIsCapturing(false);
    setSelectionRect(null);
    dragStartRef.current = null;
  }, []);

  const backdropProps = useBackdropClose(() => {
    if (!isCapturing) closeFeedback();
  });

  useEscapeClose(closeFeedback, isOpen && !isCapturing && !editingCapture);
  useEscapeClose(cancelCapture, isOpen && isCapturing && !isCaptureBusy);

  const handleRequestCapture = useCallback((onCaptured: (file: File) => void) => {
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getDisplayMedia
    ) {
      setCaptureError(
        "Screen capture isn't supported in this browser. Please upload or paste a screenshot instead.",
      );
      return;
    }
    captureCallbackRef.current = onCaptured;
    setCaptureError(null);
    setSelectionRect(null);
    dragStartRef.current = null;
    setIsCapturing(true);
  }, []);

  const handleCaptureScreen = useCallback(async (cropRect: CropRect | null) => {
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getDisplayMedia
    ) {
      setCaptureError(
        "Screen capture isn't supported in this browser. Please upload or paste a screenshot instead.",
      );
      setIsCapturing(false);
      return;
    }

    setIsCaptureBusy(true);
    let stream: MediaStream | null = null;
    try {
      // Wait a frame so the selection overlay & bar hide before capturing
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => resolve()),
      );

      stream = await navigator.mediaDevices.getDisplayMedia({
        video: { displaySurface: "browser" } as MediaTrackConstraints,
        audio: false,
        preferCurrentTab: true,
      } as DisplayMediaStreamOptions);

      const track = stream.getVideoTracks()[0];
      if (!track) throw new Error("No video track available.");

      const video = document.createElement("video");
      video.srcObject = stream;
      video.muted = true;
      await video.play();

      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      );

      const vw = video.videoWidth || window.innerWidth;
      const vh = video.videoHeight || window.innerHeight;
      const settings = track.getSettings?.();
      const aspectDiff = Math.abs(
        vw / vh - window.innerWidth / Math.max(1, window.innerHeight),
      );
      const isBrowserTab =
        settings?.displaySurface === "browser" || aspectDiff < 0.08;

      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas context unavailable.");

      if (cropRect && isBrowserTab && cropRect.width >= 12 && cropRect.height >= 12) {
        const scaleX = vw / Math.max(1, window.innerWidth);
        const scaleY = vh / Math.max(1, window.innerHeight);
        const sx = Math.max(0, Math.round(cropRect.x * scaleX));
        const sy = Math.max(0, Math.round(cropRect.y * scaleY));
        const sw = Math.min(vw - sx, Math.max(1, Math.round(cropRect.width * scaleX)));
        const sh = Math.min(vh - sy, Math.max(1, Math.round(cropRect.height * scaleY)));
        canvas.width = sw;
        canvas.height = sh;
        ctx.drawImage(video, sx, sy, sw, sh, 0, 0, sw, sh);
      } else {
        canvas.width = vw;
        canvas.height = vh;
        ctx.drawImage(video, 0, 0, vw, vh);
      }

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/png"),
      );
      if (!blob) throw new Error("Failed to encode screenshot.");

      const file = new File([blob], `screenshot-${Date.now()}.png`, {
        type: "image/png",
      });
      // If user dragged a region on the page but shared a window/entire monitor,
      // open the editor in crop mode so they can select the exact frame.
      const needsManualCrop = Boolean(cropRect && !isBrowserTab);
      setEditingCapture({
        file,
        initialTool: needsManualCrop ? "crop" : "red",
      });
      setCaptureError(null);
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "NotAllowedError")) {
        setCaptureError(
          "Could not capture screen. You can upload or paste a screenshot instead.",
        );
      }
    } finally {
      if (stream) {
        for (const t of stream.getTracks()) t.stop();
      }
      setIsCaptureBusy(false);
      setIsCapturing(false);
      setSelectionRect(null);
      dragStartRef.current = null;
    }
  }, []);

  const value = useMemo(
    () => ({ isOpen, openFeedback, closeFeedback }),
    [isOpen, openFeedback, closeFeedback],
  );

  return (
    <FeedbackContext.Provider value={value}>
      {children}

      {isOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <>
            {/* Floating Feedback Modal (kept mounted while capturing so form state persists) */}
            <div
              {...backdropProps}
              role="dialog"
              aria-modal="true"
              aria-labelledby="floating-feedback-title"
              className={
                isCapturing || editingCapture
                  ? "hidden"
                  : "fixed inset-0 z-[1350] flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
              }
            >
              <div
                onClick={(e) => e.stopPropagation()}
                className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-line bg-surface text-ink shadow-2xl"
              >
                <div className="flex items-start justify-between gap-3 border-b border-line-subtle bg-surface-subtle/50 px-5 py-4">
                  <div>
                    <h2
                      id="floating-feedback-title"
                      className="text-base font-semibold text-ink"
                    >
                      Send Feedback
                    </h2>
                    <p className="mt-0.5 text-[11px] text-ink-muted">
                      Report a bug or suggest a feature
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={closeFeedback}
                    aria-label="Close feedback popup"
                    className="rounded-lg p-1 text-sm text-ink-muted transition-colors hover:bg-surface-subtle hover:text-ink"
                  >
                    &times;
                  </button>
                </div>

                <div className="p-5">
                  <FeedbackForm
                    mode="modal"
                    onClose={closeFeedback}
                    onRequestCapture={handleRequestCapture}
                    onEditAttachment={(file, onEdited) => {
                      captureCallbackRef.current = onEdited;
                      setEditingCapture({ file, initialTool: "red" });
                    }}
                    captureError={captureError}
                    onClearCaptureError={() => setCaptureError(null)}
                  />
                </div>
              </div>
            </div>

            {editingCapture && (
              <ScreenshotEditor
                file={editingCapture.file}
                initialTool={editingCapture.initialTool}
                onCancel={() => {
                  setEditingCapture(null);
                  captureCallbackRef.current = null;
                }}
                onSave={(annotatedFile) => {
                  captureCallbackRef.current?.(annotatedFile);
                  captureCallbackRef.current = null;
                  setEditingCapture(null);
                }}
              />
            )}

            {/* Drag-to-Select Region Overlay + Capture Controls */}
            {isCapturing && !isCaptureBusy && (
              <>
                <div
                  onPointerDown={(e) => {
                    if (e.button !== 0) return;
                    e.currentTarget.setPointerCapture(e.pointerId);
                    dragStartRef.current = { x: e.clientX, y: e.clientY };
                    setSelectionRect({
                      x: e.clientX,
                      y: e.clientY,
                      width: 0,
                      height: 0,
                    });
                  }}
                  onPointerMove={(e) => {
                    const start = dragStartRef.current;
                    if (!start) return;
                    const x = Math.min(start.x, e.clientX);
                    const y = Math.min(start.y, e.clientY);
                    const width = Math.abs(e.clientX - start.x);
                    const height = Math.abs(e.clientY - start.y);
                    setSelectionRect({ x, y, width, height });
                  }}
                  onPointerUp={() => {
                    const rect = selectionRect;
                    dragStartRef.current = null;
                    if (rect && rect.width >= 16 && rect.height >= 16) {
                      void handleCaptureScreen(rect);
                    } else {
                      setSelectionRect(null);
                    }
                  }}
                  className={`fixed inset-0 z-[1390] cursor-crosshair select-none touch-none ${
                    selectionRect ? "bg-transparent" : "bg-black/25"
                  }`}
                >
                  {selectionRect && (
                    <div
                      style={{
                        left: selectionRect.x,
                        top: selectionRect.y,
                        width: selectionRect.width,
                        height: selectionRect.height,
                        boxShadow: "0 0 0 9999px rgba(0, 0, 0, 0.45)",
                      }}
                      className="pointer-events-none fixed rounded-sm border-2 border-accent"
                    >
                      {selectionRect.width >= 40 &&
                        selectionRect.height >= 24 && (
                          <span className="absolute -bottom-6 left-0 rounded bg-[#0b1018]/85 px-1.5 py-0.5 font-mono text-[10px] font-medium text-white tabular-nums">
                            {Math.round(selectionRect.width)} &times;{" "}
                            {Math.round(selectionRect.height)}
                          </span>
                        )}
                    </div>
                  )}
                </div>

                <div className="fixed bottom-14 left-1/2 z-[1400] flex -translate-x-1/2 items-center gap-2.5 rounded-2xl border border-line bg-surface/95 px-3.5 py-2 shadow-2xl ring-1 ring-black/10 backdrop-blur-md dark:ring-white/10">
                  <span className="text-xs font-medium text-ink">
                    Drag a frame to capture
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCaptureScreen(null)}
                    className="cursor-pointer rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-accent-fg transition-colors hover:bg-accent-hover"
                  >
                    Full Page
                  </button>
                  <button
                    type="button"
                    onClick={cancelCapture}
                    className="cursor-pointer rounded-lg border border-line bg-surface-subtle px-2.5 py-1.5 text-xs font-medium text-ink-secondary transition-colors hover:text-ink"
                  >
                    Cancel
                  </button>
                </div>
              </>
            )}
          </>,
          document.body,
        )}
    </FeedbackContext.Provider>
  );
}
