"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { useAuth } from "@/components/auth-provider";
import { SelectDropdown } from "@/components/select-dropdown";
import {
  ALLOWED_ATTACHMENT_MIME_TYPES,
  FEEDBACK_ATTACHMENTS_BUCKET,
  formatFileSize,
  isAllowedAttachmentMimeType,
  MAX_FEEDBACK_ATTACHMENT_BYTES,
  MAX_FEEDBACK_ATTACHMENTS,
  MAX_OPEN_FEEDBACK_SUBMISSIONS,
  type FeedbackAttachment,
  type FeedbackType,
} from "@/lib/feedback";
import { createClient } from "@/lib/supabase/client";

const emptySubscribe = () => () => {};
const getClientSnapshot = () => true;
const getServerSnapshot = () => false;

const PAGE_AREAS = [
  "General",
  "Home",
  "Course Scheduler",
  "Campus Map",
  "Degree Planner",
  "Settings / Account",
  "Other",
] as const;

function inferPageAreaFromPath(pathname: string | null): string {
  if (!pathname) return "General";
  if (pathname === "/") return "Home";
  if (pathname.startsWith("/course-schedules")) return "Course Scheduler";
  if (pathname.startsWith("/campus-map")) return "Campus Map";
  if (pathname.startsWith("/degree-planner")) return "Degree Planner";
  if (pathname.startsWith("/profile") || pathname.startsWith("/onboarding")) {
    return "Settings / Account";
  }
  return "General";
}

interface AttachmentDraft {
  id: string;
  file: File;
  previewUrl: string;
}

interface SignedUploadSlot {
  path: string;
  token: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
}

interface FeedbackUsageState {
  used: number;
  limit: number;
  remaining: number;
}

export interface FeedbackFormProps {
  mode?: "page" | "modal";
  onClose?: () => void;
  onRequestCapture?: (onCaptured: (file: File) => void) => void;
  onEditAttachment?: (file: File, onEdited: (nextFile: File) => void) => void;
  captureError?: string | null;
  onClearCaptureError?: () => void;
  onStepChange?: (step: 1 | 2 | 3) => void;
}

export function FeedbackForm({
  mode = "page",
  onClose,
  onRequestCapture,
  onEditAttachment,
  captureError = null,
  onClearCaptureError,
  onStepChange,
}: FeedbackFormProps = {}) {
  const router = useRouter();
  const pathname = usePathname();
  const isHydrated = useSyncExternalStore(
    emptySubscribe,
    getClientSnapshot,
    getServerSnapshot,
  );
  const { user, authReady } = useAuth();
  const authLoading = !isHydrated || !authReady;
  const isSignedIn = isHydrated && authReady && Boolean(user);

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [submitted, setSubmitted] = useState(false);
  const [type, setType] = useState<FeedbackType>("feature");
  const [pageArea, setPageArea] = useState<string>(() =>
    inferPageAreaFromPath(pathname),
  );
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [attachments, setAttachments] = useState<AttachmentDraft[]>([]);
  const attachmentsRef = useRef<AttachmentDraft[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [includeEmail, setIncludeEmail] = useState(false);
  const [contactEmail, setContactEmail] = useState("");
  const [usage, setUsage] = useState<FeedbackUsageState | null>(null);
  const [usageLoading, setUsageLoading] = useState(true);
  const [submitPhase, setSubmitPhase] = useState<
    "idle" | "uploading" | "submitting"
  >("idle");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const submitting = submitPhase !== "idle";
  const effectiveLimit = usage?.limit ?? MAX_OPEN_FEEDBACK_SUBMISSIONS;
  const effectiveUsed = usage?.used ?? 0;
  const limitReached = usage !== null && usage.remaining <= 0;
  const formDisabled = submitting || limitReached;

  useEffect(() => {
    onStepChange?.(step);
  }, [step, onStepChange]);

  useEffect(() => {
    attachmentsRef.current = attachments;
  }, [attachments]);

  useEffect(() => {
    return () => {
      for (const item of attachmentsRef.current) {
        URL.revokeObjectURL(item.previewUrl);
      }
    };
  }, []);

  useEffect(() => {
    if (!isSignedIn) return;
    let active = true;

    fetch("/api/feedback", { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) return null;
        return (await res.json()) as FeedbackUsageState;
      })
      .then((data) => {
        if (!active) return;
        if (
          data &&
          typeof data.used === "number" &&
          typeof data.limit === "number" &&
          typeof data.remaining === "number"
        ) {
          setUsage(data);
        }
        setUsageLoading(false);
      })
      .catch(() => {
        if (active) setUsageLoading(false);
      });

    return () => {
      active = false;
    };
  }, [isSignedIn]);

  function handleToggleIncludeEmail(checked: boolean) {
    setIncludeEmail(checked);
    if (checked && !contactEmail.trim() && user?.email) {
      setContactEmail(user.email);
    }
  }

  function addFiles(incoming: FileList | File[]) {
    if (limitReached) return;
    const fileArray = Array.from(incoming);
    if (fileArray.length === 0) return;

    const current = attachmentsRef.current;
    const remainingSlots = MAX_FEEDBACK_ATTACHMENTS - current.length;
    if (remainingSlots <= 0) {
      setErrorMessage("Maximum of 1 screenshot allowed.");
      return;
    }

    const accepted: AttachmentDraft[] = [];
    let rejectionMessage: string | null = null;

    for (const file of fileArray) {
      if (!isAllowedAttachmentMimeType(file.type)) {
        rejectionMessage =
          "Only PNG, JPEG, WebP, or GIF screenshots are supported.";
        continue;
      }
      if (file.size <= 0 || file.size > MAX_FEEDBACK_ATTACHMENT_BYTES) {
        rejectionMessage = "Each screenshot must be 5 MB or smaller.";
        continue;
      }
      if (accepted.length >= remainingSlots) {
        rejectionMessage =
          "Maximum of 1 screenshot allowed; extra files were skipped.";
        break;
      }
      accepted.push({
        id:
          typeof crypto !== "undefined" && "randomUUID" in crypto
            ? crypto.randomUUID()
            : `${Date.now()}-${Math.random().toString(16).slice(2)}`,
        file,
        previewUrl: URL.createObjectURL(file),
      });
    }

    if (accepted.length > 0) {
      setAttachments((prev) => [...prev, ...accepted]);
    }
    setErrorMessage(rejectionMessage);
    onClearCaptureError?.();
  }

  function removeAttachment(id: string) {
    setAttachments((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((item) => item.id !== id);
    });
  }

  function handlePaste(e: React.ClipboardEvent<HTMLFormElement>) {
    if (formDisabled || step !== 2) return;
    const pastedImages = Array.from(e.clipboardData.files).filter((file) =>
      file.type.startsWith("image/"),
    );
    if (pastedImages.length > 0) {
      e.preventDefault();
      addFiles(pastedImages);
    }
  }

  async function uploadAttachments(
    drafts: AttachmentDraft[],
  ): Promise<FeedbackAttachment[]> {
    const urlRes = await fetch("/api/feedback/upload-urls", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type,
        files: drafts.map((draft) => ({
          name: draft.file.name,
          type: draft.file.type,
          size: draft.file.size,
        })),
      }),
    });

    const urlPayload = (await urlRes.json().catch(() => ({}))) as {
      uploads?: SignedUploadSlot[];
      error?: string;
      used?: number;
      limit?: number;
      remaining?: number;
    };
    if (
      typeof urlPayload.used === "number" &&
      typeof urlPayload.limit === "number" &&
      typeof urlPayload.remaining === "number"
    ) {
      setUsage({
        used: urlPayload.used,
        limit: urlPayload.limit,
        remaining: urlPayload.remaining,
      });
    }
    if (
      !urlRes.ok ||
      !urlPayload.uploads ||
      urlPayload.uploads.length !== drafts.length
    ) {
      throw new Error(
        urlPayload.error ?? "Failed to prepare screenshot upload.",
      );
    }

    const supabase = createClient();
    const uploadedPaths: string[] = [];

    const results = await Promise.all(
      drafts.map(async (draft, index) => {
        const slot = urlPayload.uploads![index];
        const { error: uploadError } = await supabase.storage
          .from(FEEDBACK_ATTACHMENTS_BUCKET)
          .uploadToSignedUrl(slot.path, slot.token, draft.file, {
            contentType: slot.mimeType,
            upsert: false,
          });
        if (uploadError) {
          throw new Error(`Failed to upload ${draft.file.name}.`);
        }
        uploadedPaths.push(slot.path);
        return {
          path: slot.path,
          name: slot.name,
          mimeType: slot.mimeType,
          sizeBytes: slot.sizeBytes,
        } satisfies FeedbackAttachment;
      }),
    ).catch(async (err) => {
      if (uploadedPaths.length > 0) {
        await supabase.storage
          .from(FEEDBACK_ATTACHMENTS_BUCKET)
          .remove(uploadedPaths)
          .catch(() => {});
      }
      throw err;
    });

    return results;
  }

  function handleNextFromStep2() {
    setErrorMessage(null);
    if (!title.trim()) {
      setErrorMessage(
        type === "bug"
          ? "Please enter a short summary of the bug."
          : "Please enter a feature title.",
      );
      return;
    }
    if (!description.trim()) {
      setErrorMessage("Please describe your feedback before continuing.");
      return;
    }
    setStep(3);
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!isSignedIn || limitReached) return;
    setErrorMessage(null);

    const trimmedTitle = title.trim();
    const trimmedDescription = description.trim();
    if (!trimmedTitle || !trimmedDescription) {
      setStep(2);
      setErrorMessage("Please fill in the title and description.");
      return;
    }

    const trimmedEmail = contactEmail.trim();
    if (includeEmail && !trimmedEmail) {
      setErrorMessage(
        "Please enter an email address or uncheck the option to submit anonymously.",
      );
      return;
    }

    try {
      let uploadedAttachments: FeedbackAttachment[] = [];
      if (attachments.length > 0) {
        setSubmitPhase("uploading");
        uploadedAttachments = await uploadAttachments(attachments);
      }

      setSubmitPhase("submitting");
      const res = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type,
          pageArea,
          title: trimmedTitle,
          description: trimmedDescription,
          includeEmail,
          contactEmail: includeEmail ? trimmedEmail : null,
          attachments: uploadedAttachments,
        }),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        used?: number;
        limit?: number;
        remaining?: number;
      };
      if (
        typeof payload.used === "number" &&
        typeof payload.limit === "number" &&
        typeof payload.remaining === "number"
      ) {
        setUsage({
          used: payload.used,
          limit: payload.limit,
          remaining: payload.remaining,
        });
      }
      if (!res.ok) {
        throw new Error(payload.error ?? "Failed to submit feedback.");
      }

      for (const item of attachments) {
        URL.revokeObjectURL(item.previewUrl);
      }
      setAttachments([]);
      setTitle("");
      setDescription("");

      if (mode === "modal") {
        setSubmitted(true);
      } else {
        router.push("/feedback/thank-you");
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to submit feedback.",
      );
    } finally {
      setSubmitPhase("idle");
    }
  }

  const canAttachMore = attachments.length < MAX_FEEDBACK_ATTACHMENTS;
  const activeError = errorMessage || captureError;

  if (authLoading) {
    return (
      <div
        aria-busy="true"
        aria-label="Checking sign-in status"
        className="space-y-4 py-2"
      >
        <div className="h-20 rounded-xl border border-line bg-surface-subtle/50" />
        <div className="h-10 w-40 rounded-lg bg-surface-subtle/60" />
      </div>
    );
  }

  if (!isSignedIn) {
    return (
      <div className="rounded-xl border border-line bg-surface-subtle/50 p-5 text-center sm:p-6">
        <p className="text-sm font-semibold text-ink">
          Sign in with your @ontariotechu.net account
        </p>
        <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-ink-muted">
          Feedback submissions require an Ontario Tech student or staff sign-in
          to prevent spam. You can still submit anonymously once signed in.
        </p>
        <Link
          href={`/login?next=${encodeURIComponent(pathname || "/feedback")}`}
          onClick={onClose}
          className="mt-4 inline-flex items-center justify-center rounded-lg bg-brand px-4 py-2 text-xs font-medium text-brand-fg transition-colors hover:bg-brand-hover"
        >
          Sign in to send feedback
        </Link>
      </div>
    );
  }

  if (submitted) {
    return (
      <div className="space-y-4 py-3 text-center">
        <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-emerald-500/15 text-lg font-bold text-emerald-600 dark:text-emerald-400">
          ✓
        </div>
        <div>
          <h3 className="text-sm font-semibold text-ink">
            Thanks for your feedback!
          </h3>
          <p className="mt-1 text-xs text-ink-muted">
            Your {type === "bug" ? "bug report" : "feature suggestion"} has been
            received.
          </p>
        </div>
        <div className="flex items-center justify-center gap-2 pt-1">
          <button
            type="button"
            onClick={() => {
              setSubmitted(false);
              setStep(1);
            }}
            className="rounded-lg border border-line bg-surface px-3.5 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-surface-subtle"
          >
            Send Another
          </button>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg bg-brand px-4 py-1.5 text-xs font-medium text-brand-fg transition-colors hover:bg-brand-hover"
            >
              Done
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} onPaste={handlePaste} className="space-y-4">
      {/* Step Progress Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          {[1, 2, 3].map((s) => (
            <div key={s} className="flex items-center gap-1.5">
              <span
                className={`flex h-5 w-5 items-center justify-center rounded-full font-mono text-[10.5px] font-semibold transition-colors ${
                  step === s
                    ? "bg-accent text-accent-fg"
                    : step > s
                      ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400"
                      : "bg-surface-subtle text-ink-muted"
                }`}
              >
                {step > s ? "✓" : s}
              </span>
              <span
                className={`text-[11px] font-medium ${
                  step === s ? "text-ink" : "text-ink-muted"
                }`}
              >
                {s === 1 ? "Type" : s === 2 ? "Details" : "Submit"}
              </span>
              {s < 3 && <span className="text-line-strong">·</span>}
            </div>
          ))}
        </div>
        <span className="font-mono text-[11px] text-ink-muted tabular-nums">
          {usageLoading
            ? `—/${effectiveLimit} open`
            : `${effectiveUsed}/${effectiveLimit} open`}
        </span>
      </div>

      {/* Limit reached banner */}
      {limitReached && (
        <div className="rounded-xl border border-warning-line bg-warning-soft p-3 text-xs text-warning">
          Submission limit reached ({effectiveUsed}/{effectiveLimit} unresolved).
          Wait until an existing submission is resolved before sending another.
        </div>
      )}

      {/* STEP 1: Feature Suggestion vs Bug Report */}
      {step === 1 && (
        <div className="space-y-4">
          <fieldset disabled={formDisabled}>
            <legend className="text-xs font-semibold text-ink">
              What kind of feedback is this?
            </legend>
            <div className="mt-2 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => setType("feature")}
                aria-pressed={type === "feature"}
                disabled={formDisabled}
                className={`flex cursor-pointer flex-col items-start rounded-xl border p-3.5 text-left transition-colors focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60 ${
                  type === "feature"
                    ? "border-accent-line bg-accent-soft text-ink ring-1 ring-inset ring-accent-line"
                    : "border-line bg-surface text-ink-secondary hover:bg-surface-subtle hover:text-ink"
                }`}
              >
                <span className="text-sm font-semibold text-ink">
                  Feature Suggestion
                </span>
                <span className="mt-0.5 text-xs text-ink-muted">
                  An idea for a new tool, improvement, or quality-of-life change.
                </span>
              </button>

              <button
                type="button"
                onClick={() => setType("bug")}
                aria-pressed={type === "bug"}
                disabled={formDisabled}
                className={`flex cursor-pointer flex-col items-start rounded-xl border p-3.5 text-left transition-colors focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60 ${
                  type === "bug"
                    ? "border-accent-line bg-accent-soft text-ink ring-1 ring-inset ring-accent-line"
                    : "border-line bg-surface text-ink-secondary hover:bg-surface-subtle hover:text-ink"
                }`}
              >
                <span className="text-sm font-semibold text-ink">
                  Bug Report
                </span>
                <span className="mt-0.5 text-xs text-ink-muted">
                  Something is broken, misaligned, or behaving unexpectedly.
                </span>
              </button>
            </div>
          </fieldset>

          <div className="flex justify-end pt-1">
            <button
              type="button"
              disabled={formDisabled}
              onClick={() => {
                setErrorMessage(null);
                setStep(2);
              }}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-brand px-4 py-2 text-xs font-medium text-brand-fg transition-colors hover:bg-brand-hover disabled:cursor-not-allowed disabled:opacity-60"
            >
              Next →
            </button>
          </div>
        </div>
      )}

      {/* STEP 2: Area, Title, Description, Screenshot (upload or built-in capture) */}
      {step === 2 && (
        <div className="space-y-3.5">
          <div>
            <label
              htmlFor="feedback-area"
              className="block text-xs font-semibold text-ink"
            >
              Area of the app
            </label>
            <SelectDropdown
              id="feedback-area"
              ariaLabel="Area of the app"
              value={pageArea}
              onChange={setPageArea}
              disabled={formDisabled}
              className="mt-1.5 w-full"
              buttonClassName="px-3 py-2 text-xs"
              options={PAGE_AREAS.map((area) => ({
                value: area,
                label: area,
              }))}
            />
          </div>

          <div>
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="feedback-title"
                className="block text-xs font-semibold text-ink"
              >
                {type === "bug" ? "Short summary of the bug" : "Feature title"}
              </label>
              <span className="text-[11px] text-ink-muted tabular-nums">
                {title.length}/200
              </span>
            </div>
            <input
              id="feedback-title"
              type="text"
              required
              maxLength={200}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              disabled={formDisabled}
              placeholder={
                type === "bug"
                  ? "e.g. Course details modal closes immediately on phone"
                  : "e.g. Export degree plan as PDF"
              }
              className="mt-1.5 w-full rounded-lg border border-line bg-surface px-3 py-2 text-xs text-ink placeholder:text-ink-muted/70 transition-colors focus:border-accent focus:ring-2 focus:ring-focus focus:outline-none disabled:opacity-50"
            />
          </div>

          <div>
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="feedback-description"
                className="block text-xs font-semibold text-ink"
              >
                {type === "bug" ? "What happened?" : "Describe your idea"}
              </label>
              <span className="text-[11px] text-ink-muted tabular-nums">
                {description.length}/4000
              </span>
            </div>
            <textarea
              id="feedback-description"
              required
              rows={4}
              maxLength={4000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              disabled={formDisabled}
              placeholder={
                type === "bug"
                  ? "Include what you were doing and what you expected to happen..."
                  : "Explain how this feature would help and how you'd expect it to work..."
              }
              className="mt-1.5 w-full resize-y rounded-lg border border-line bg-surface px-3 py-2 text-xs leading-relaxed text-ink placeholder:text-ink-muted/70 transition-colors focus:border-accent focus:ring-2 focus:ring-focus focus:outline-none disabled:opacity-50"
            />
          </div>

          {/* Screenshot: Upload or Built-in Screen Capture */}
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-ink">
                Screenshot (optional)
              </span>
              <span className="text-[11px] text-ink-muted tabular-nums">
                {attachments.length}/{MAX_FEEDBACK_ATTACHMENTS} · Max 5 MB
              </span>
            </div>

            <input
              ref={fileInputRef}
              id="feedback-screenshots"
              type="file"
              accept={ALLOWED_ATTACHMENT_MIME_TYPES.join(",")}
              disabled={formDisabled || !canAttachMore}
              onChange={(e) => {
                if (e.target.files) {
                  addFiles(e.target.files);
                }
                e.target.value = "";
              }}
              className="sr-only"
            />

            {canAttachMore && (
              <div className="mt-1.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (!formDisabled) setIsDragging(true);
                  }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDragging(false);
                    if (!formDisabled && e.dataTransfer.files.length > 0) {
                      addFiles(e.dataTransfer.files);
                    }
                  }}
                  className={`rounded-xl border border-dashed transition-colors ${
                    isDragging
                      ? "border-accent bg-accent-soft"
                      : "border-line bg-surface-subtle/40 hover:border-line-strong hover:bg-surface-subtle/70"
                  }`}
                >
                  <button
                    type="button"
                    disabled={formDisabled}
                    onClick={() => fileInputRef.current?.click()}
                    className="flex h-full w-full cursor-pointer flex-col items-center justify-center gap-0.5 px-3 py-3 text-center disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <span className="text-xs font-medium text-ink">
                      Upload or Paste Image
                    </span>
                    <span className="text-[10.5px] text-ink-muted">
                      PNG, JPEG, WebP, GIF
                    </span>
                  </button>
                </div>

                {onRequestCapture && (
                  <button
                    type="button"
                    disabled={formDisabled}
                    onClick={() => {
                      setErrorMessage(null);
                      onClearCaptureError?.();
                      onRequestCapture((file) => addFiles([file]));
                    }}
                    className="flex cursor-pointer flex-col items-center justify-center gap-0.5 rounded-xl border border-line bg-surface-subtle/40 px-3 py-3 text-center transition-colors hover:border-accent-line hover:bg-accent-soft/40 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <span className="text-xs font-medium text-accent-ink">
                      Take Screenshot
                    </span>
                    <span className="text-[10.5px] text-ink-muted">
                      Minimizes popup to capture page
                    </span>
                  </button>
                )}
              </div>
            )}

            {attachments.length > 0 && (
              <ul className="mt-2.5 space-y-2">
                {attachments.map((item) => (
                  <li
                    key={item.id}
                    className="flex items-center gap-3 overflow-hidden rounded-xl border border-line bg-surface p-2"
                  >
                    <div className="relative h-14 w-24 shrink-0 overflow-hidden rounded-lg bg-surface-subtle">
                      <Image
                        src={item.previewUrl}
                        alt={item.file.name}
                        fill
                        unoptimized
                        sizes="96px"
                        className="object-cover"
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-medium text-ink">
                        {item.file.name}
                      </p>
                      <p className="text-[10.5px] text-ink-muted tabular-nums">
                        {formatFileSize(item.file.size)}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {onEditAttachment && (
                        <button
                          type="button"
                          disabled={formDisabled}
                          onClick={() =>
                            onEditAttachment(item.file, (editedFile) => {
                              removeAttachment(item.id);
                              addFiles([editedFile]);
                            })
                          }
                          className="rounded-lg border border-line px-2 py-1 text-[11px] font-medium text-accent-ink hover:bg-accent-soft/40"
                        >
                          Draw / Crop
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={formDisabled}
                        onClick={() => removeAttachment(item.id)}
                        aria-label={`Remove ${item.file.name}`}
                        className="rounded-lg border border-line px-2 py-1 text-[11px] font-medium text-ink-muted hover:bg-surface-subtle hover:text-ink"
                      >
                        Remove
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {activeError && (
            <div
              role="alert"
              className="rounded-xl border border-danger-line bg-danger-soft px-3.5 py-2.5 text-xs text-danger"
            >
              {activeError}
            </div>
          )}

          <div className="flex items-center justify-between pt-1">
            <button
              type="button"
              onClick={() => {
                setErrorMessage(null);
                setStep(1);
              }}
              className="rounded-lg border border-line bg-surface px-3.5 py-2 text-xs font-medium text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink"
            >
              ← Back
            </button>
            <button
              type="button"
              disabled={formDisabled}
              onClick={handleNextFromStep2}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-brand px-4 py-2 text-xs font-medium text-brand-fg transition-colors hover:bg-brand-hover disabled:cursor-not-allowed disabled:opacity-60"
            >
              Next →
            </button>
          </div>
        </div>
      )}

      {/* STEP 3: Optional Email & Submit */}
      {step === 3 && (
        <div className="space-y-4">
          <div className="rounded-xl border border-line bg-surface-subtle/50 p-3.5">
            <label className="flex cursor-pointer items-start gap-2.5">
              <input
                type="checkbox"
                checked={includeEmail}
                onChange={(e) => handleToggleIncludeEmail(e.target.checked)}
                disabled={formDisabled}
                className="mt-0.5 h-4 w-4 rounded border-line text-accent focus:ring-2 focus:ring-focus"
              />
              <span className="min-w-0">
                <span className="block text-xs font-semibold text-ink">
                  Include an email address (optional)
                </span>
                <span className="mt-0.5 block text-[11px] text-ink-muted">
                  {includeEmail
                    ? "We'll only use this if we need more context or want to let you know when it's resolved."
                    : "Leave unchecked to submit anonymously — your email won't be recorded."}
                </span>
              </span>
            </label>

            {includeEmail && (
              <div className="mt-2.5">
                <label htmlFor="feedback-email" className="sr-only">
                  Contact email
                </label>
                <input
                  id="feedback-email"
                  type="email"
                  required={includeEmail}
                  maxLength={320}
                  value={contactEmail}
                  onChange={(e) => setContactEmail(e.target.value)}
                  disabled={formDisabled}
                  placeholder="name@ontariotechu.net"
                  className="w-full rounded-lg border border-line bg-surface px-3 py-2 text-xs text-ink placeholder:text-ink-muted/70 transition-colors focus:border-accent focus:ring-2 focus:ring-focus focus:outline-none disabled:opacity-50"
                />
              </div>
            )}
          </div>

          {/* Summary Review */}
          <div className="space-y-1 rounded-xl border border-line-subtle bg-surface-subtle/30 p-3 text-xs">
            <div className="flex justify-between gap-2">
              <span className="text-ink-muted">Type</span>
              <span className="font-medium text-ink">
                {type === "bug" ? "Bug Report" : "Feature Suggestion"}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-ink-muted">Area</span>
              <span className="font-medium text-ink">{pageArea}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-ink-muted">Title</span>
              <span className="max-w-[260px] truncate font-medium text-ink">
                {title.trim()}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-ink-muted">Screenshot</span>
              <span className="font-medium text-ink">
                {attachments.length > 0 ? attachments[0].file.name : "None"}
              </span>
            </div>
          </div>

          {activeError && (
            <div
              role="alert"
              className="rounded-xl border border-danger-line bg-danger-soft px-3.5 py-2.5 text-xs text-danger"
            >
              {activeError}
            </div>
          )}

          <div className="flex items-center justify-between pt-1">
            <button
              type="button"
              disabled={submitting}
              onClick={() => {
                setErrorMessage(null);
                setStep(2);
              }}
              className="rounded-lg border border-line bg-surface px-3.5 py-2 text-xs font-medium text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink disabled:opacity-50"
            >
              ← Back
            </button>
            <button
              type="submit"
              disabled={formDisabled}
              className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-brand px-5 py-2 text-xs font-medium text-brand-fg transition-colors hover:bg-brand-hover focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60"
            >
              {limitReached
                ? `Limit reached (${effectiveUsed}/${effectiveLimit})`
                : submitPhase === "uploading"
                  ? "Uploading screenshot..."
                  : submitPhase === "submitting"
                    ? "Submitting..."
                    : type === "bug"
                      ? "Submit Bug Report"
                      : "Submit Feature Suggestion"}
            </button>
          </div>
        </div>
      )}
    </form>
  );
}
