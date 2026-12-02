"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { useAuth } from "@/components/auth-provider";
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

const PAGE_AREAS = [
  "General",
  "Home",
  "Course Scheduler",
  "Campus Map",
  "Degree Planner",
  "Settings / Account",
  "Other",
] as const;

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

export function FeedbackForm() {
  const { user } = useAuth();
  const [type, setType] = useState<FeedbackType>("feature");
  const [pageArea, setPageArea] = useState<string>("General");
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
  const [submittedState, setSubmittedState] = useState<{
    type: FeedbackType;
    anonymous: boolean;
    attachmentCount: number;
  } | null>(null);

  const submitting = submitPhase !== "idle";
  const effectiveLimit = usage?.limit ?? MAX_OPEN_FEEDBACK_SUBMISSIONS;
  const effectiveUsed = usage?.used ?? 0;
  const limitReached = usage !== null && usage.remaining <= 0;
  const formDisabled = submitting || limitReached;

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
  }, []);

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
  }

  function removeAttachment(id: string) {
    setAttachments((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((item) => item.id !== id);
    });
  }

  function handlePaste(e: React.ClipboardEvent<HTMLFormElement>) {
    if (formDisabled) return;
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

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (limitReached) return;
    setErrorMessage(null);

    const trimmedTitle = title.trim();
    const trimmedDescription = description.trim();
    if (!trimmedTitle) {
      setErrorMessage("Please enter a short summary.");
      return;
    }
    if (!trimmedDescription) {
      setErrorMessage("Please enter some details before submitting.");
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
        anonymous?: boolean;
        attachmentCount?: number;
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
      setSubmittedState({
        type,
        anonymous: payload.anonymous ?? !includeEmail,
        attachmentCount: payload.attachmentCount ?? uploadedAttachments.length,
      });
      setTitle("");
      setDescription("");
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to submit feedback.",
      );
    } finally {
      setSubmitPhase("idle");
    }
  }

  if (submittedState) {
    return (
      <div className="space-y-6">
        <div
          role="status"
          className="rounded-xl border border-positive-line bg-positive-soft p-5"
        >
          <p className="text-sm font-semibold text-positive">
            {submittedState.type === "bug"
              ? "Bug report submitted"
              : "Feature suggestion submitted"}
          </p>
          <p className="mt-1.5 text-xs leading-relaxed text-ink-secondary">
            Thank you for helping improve Better OTU. Your feedback
            {submittedState.attachmentCount > 0
              ? ` and ${submittedState.attachmentCount} ${
                  submittedState.attachmentCount === 1
                    ? "screenshot were"
                    : "screenshots were"
                }`
              : " was"}{" "}
            saved{" "}
            {submittedState.anonymous
              ? "anonymously."
              : "with your contact email in case we need to follow up."}
          </p>
          {usage && (
            <p className="mt-2 text-xs font-medium text-ink-muted tabular-nums">
              {usage.used} of {usage.limit} open submissions used
              {limitReached
                ? " — limit reached until an existing submission is resolved."
                : "."}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3 border-t border-line-subtle pt-5">
          {!limitReached && (
            <button
              type="button"
              onClick={() => {
                setSubmittedState(null);
                setErrorMessage(null);
              }}
              className="inline-flex cursor-pointer items-center rounded-lg bg-brand px-4 py-2 text-xs font-medium text-brand-fg transition-colors hover:bg-brand-hover focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none"
            >
              Submit another
            </button>
          )}
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-4 py-2 text-xs font-medium text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none"
          >
            <span aria-hidden="true">&larr;</span>
            <span>Back to Home</span>
          </Link>
        </div>
      </div>
    );
  }

  const canAttachMore = attachments.length < MAX_FEEDBACK_ATTACHMENTS;

  return (
    <form onSubmit={handleSubmit} onPaste={handlePaste} className="space-y-6">
      {/* Open Feedback Submission Cap Banner */}
      <div
        role={limitReached ? "status" : undefined}
        className={`rounded-xl border px-4 py-3 ${
          limitReached
            ? "border-warning-line bg-warning-soft"
            : "border-line bg-surface-subtle/50"
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span
            className={`text-xs font-semibold ${
              limitReached ? "text-warning" : "text-ink"
            }`}
          >
            {limitReached
              ? `Submission limit reached (${effectiveUsed}/${effectiveLimit})`
              : "Feedback submission limit"}
          </span>
          <span
            className={`font-mono text-xs font-medium tabular-nums ${
              limitReached ? "text-warning" : "text-ink-secondary"
            }`}
          >
            {usageLoading
              ? `— / ${effectiveLimit} open`
              : usage
                ? `${usage.used} / ${usage.limit} open`
                : `Max ${effectiveLimit} open`}
          </span>
        </div>

        <div
          aria-hidden="true"
          className="mt-2 grid grid-cols-5 gap-1.5"
        >
          {Array.from({ length: effectiveLimit }).map((_, idx) => (
            <span
              key={idx}
              className={`h-1.5 rounded-full transition-colors ${
                usage && idx < usage.used
                  ? limitReached
                    ? "bg-warning"
                    : "bg-accent"
                  : "bg-line"
              }`}
            />
          ))}
        </div>

        <p
          className={`mt-2 text-xs leading-relaxed ${
            limitReached ? "text-warning" : "text-ink-muted"
          }`}
        >
          {limitReached
            ? `You have ${effectiveUsed} unresolved feedback submissions across bug reports and feature suggestions. Wait until an existing submission is resolved before submitting another.`
            : `Each user can have up to ${effectiveLimit} open submissions at a time (bugs and feature ideas combined). Slots free up once existing submissions are resolved.`}
        </p>
      </div>

      {/* Feedback Type Selector — Feature Suggestion first & default */}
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
            <span className="text-sm font-semibold text-ink">Bug Report</span>
            <span className="mt-0.5 text-xs text-ink-muted">
              Something is broken, misaligned, or behaving unexpectedly.
            </span>
          </button>
        </div>
      </fieldset>

      {/* Area / Page */}
      <div>
        <label
          htmlFor="feedback-area"
          className="block text-xs font-semibold text-ink"
        >
          Area of the app
        </label>
        <select
          id="feedback-area"
          value={pageArea}
          onChange={(e) => setPageArea(e.target.value)}
          disabled={formDisabled}
          className="mt-1.5 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink transition-colors focus:border-accent focus:ring-2 focus:ring-focus focus:outline-none disabled:opacity-50"
        >
          {PAGE_AREAS.map((area) => (
            <option key={area} value={area}>
              {area}
            </option>
          ))}
        </select>
      </div>

      {/* Summary / Title */}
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
          className="mt-1.5 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-muted/70 transition-colors focus:border-accent focus:ring-2 focus:ring-focus focus:outline-none disabled:opacity-50"
        />
      </div>

      {/* Details */}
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
          rows={5}
          maxLength={4000}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          disabled={formDisabled}
          placeholder={
            type === "bug"
              ? "Include what you were doing, what you expected to happen, and whether you're on phone or computer..."
              : "Explain how this feature would help and how you'd expect it to work..."
          }
          className="mt-1.5 w-full resize-y rounded-lg border border-line bg-surface px-3 py-2 text-sm leading-relaxed text-ink placeholder:text-ink-muted/70 transition-colors focus:border-accent focus:ring-2 focus:ring-focus focus:outline-none disabled:opacity-50"
        />
      </div>

      {/* Screenshot */}
      <div>
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor="feedback-screenshots"
            className="block text-xs font-semibold text-ink"
          >
            Screenshot (optional)
          </label>
          <span className="text-[11px] text-ink-muted tabular-nums">
            {attachments.length}/{MAX_FEEDBACK_ATTACHMENTS} · Up to 5 MB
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
            className={`mt-1.5 rounded-xl border border-dashed transition-colors ${
              isDragging
                ? "border-accent bg-accent-soft"
                : "border-line bg-surface-subtle/40 hover:border-line-strong hover:bg-surface-subtle/70"
            }`}
          >
            <button
              type="button"
              disabled={formDisabled}
              onClick={() => fileInputRef.current?.click()}
              className="flex w-full cursor-pointer flex-col items-center justify-center gap-1 px-4 py-5 text-center focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span className="text-xs font-medium text-ink">
                Click to upload a screenshot, drag &amp; drop, or paste
              </span>
              <span className="text-[11px] text-ink-muted">
                PNG, JPEG, WebP, or GIF · max 1 file, 5 MB
              </span>
            </button>
          </div>
        )}

        {attachments.length > 0 && (
          <ul className="mt-3 max-w-xs space-y-2.5">
            {attachments.map((item) => (
              <li
                key={item.id}
                className="overflow-hidden rounded-xl border border-line bg-surface"
              >
                <div className="relative aspect-video w-full bg-surface-subtle">
                  <Image
                    src={item.previewUrl}
                    alt={item.file.name}
                    fill
                    unoptimized
                    sizes="(max-width: 640px) 90vw, 320px"
                    className="object-cover"
                  />
                  <button
                    type="button"
                    disabled={formDisabled}
                    onClick={() => removeAttachment(item.id)}
                    aria-label={`Remove ${item.file.name}`}
                    className="absolute top-1.5 right-1.5 inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-full bg-[#0b1018]/75 text-xs font-semibold text-white transition-colors hover:bg-[#0b1018] focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none disabled:opacity-50"
                  >
                    &times;
                  </button>
                </div>
                <div className="px-2.5 py-1.5">
                  <p className="truncate text-[11px] font-medium text-ink">
                    {item.file.name}
                  </p>
                  <p className="text-[10px] text-ink-muted tabular-nums">
                    {formatFileSize(item.file.size)}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Optional Email / Anonymous Toggle */}
      <div className="rounded-xl border border-line bg-surface-subtle/50 p-4">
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
            <span className="mt-0.5 block text-xs text-ink-muted">
              {includeEmail
                ? "We'll only use this if we need more context or want to let you know when it's resolved. All submissions count toward your 5-item limit."
                : "Leave unchecked to submit anonymously — your email won't be recorded, though this still counts toward your 5-item limit."}
            </span>
          </span>
        </label>

        {includeEmail && (
          <div className="mt-3">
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
              className="w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-muted/70 transition-colors focus:border-accent focus:ring-2 focus:ring-focus focus:outline-none disabled:opacity-50"
            />
          </div>
        )}
      </div>

      {/* Error Banner */}
      {errorMessage && (
        <div
          role="alert"
          className="rounded-xl border border-danger-line bg-danger-soft px-4 py-3 text-xs text-danger"
        >
          {errorMessage}
        </div>
      )}

      {/* Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line-subtle pt-5">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-4 py-2 text-xs font-medium text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none"
        >
          <span aria-hidden="true">&larr;</span>
          <span>Back to Home</span>
        </Link>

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
    </form>
  );
}
