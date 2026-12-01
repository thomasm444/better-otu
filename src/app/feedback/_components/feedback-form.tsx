"use client";

import Link from "next/link";
import { useState } from "react";

import { useAuth } from "@/components/auth-provider";

type FeedbackType = "bug" | "feature";

const PAGE_AREAS = [
  "General",
  "Home",
  "Course Scheduler",
  "Campus Map",
  "Degree Planner",
  "Settings / Account",
  "Other",
] as const;

export function FeedbackForm() {
  const { user } = useAuth();
  const [type, setType] = useState<FeedbackType>("bug");
  const [pageArea, setPageArea] = useState<string>("General");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [includeEmail, setIncludeEmail] = useState(false);
  const [contactEmail, setContactEmail] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [submittedState, setSubmittedState] = useState<{
    type: FeedbackType;
    anonymous: boolean;
  } | null>(null);

  function handleToggleIncludeEmail(checked: boolean) {
    setIncludeEmail(checked);
    if (checked && !contactEmail.trim() && user?.email) {
      setContactEmail(user.email);
    }
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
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

    setSubmitting(true);
    try {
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
        }),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        anonymous?: boolean;
      };
      if (!res.ok) {
        throw new Error(payload.error ?? "Failed to submit feedback.");
      }

      setSubmittedState({
        type,
        anonymous: payload.anonymous ?? !includeEmail,
      });
      setTitle("");
      setDescription("");
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to submit feedback.",
      );
    } finally {
      setSubmitting(false);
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
            Thank you for helping improve Better OTU. Your feedback was saved{" "}
            {submittedState.anonymous
              ? "anonymously."
              : "with your contact email in case we need to follow up."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 border-t border-line-subtle pt-5">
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

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      {/* Feedback Type Selector */}
      <fieldset>
        <legend className="text-xs font-semibold text-ink">
          What kind of feedback is this?
        </legend>
        <div className="mt-2 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => setType("bug")}
            aria-pressed={type === "bug"}
            className={`flex cursor-pointer flex-col items-start rounded-xl border p-3.5 text-left transition-colors focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none ${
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

          <button
            type="button"
            onClick={() => setType("feature")}
            aria-pressed={type === "feature"}
            className={`flex cursor-pointer flex-col items-start rounded-xl border p-3.5 text-left transition-colors focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none ${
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
          disabled={submitting}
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
          disabled={submitting}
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
          disabled={submitting}
          placeholder={
            type === "bug"
              ? "Include what you were doing, what you expected to happen, and whether you're on phone or computer..."
              : "Explain how this feature would help and how you'd expect it to work..."
          }
          className="mt-1.5 w-full resize-y rounded-lg border border-line bg-surface px-3 py-2 text-sm leading-relaxed text-ink placeholder:text-ink-muted/70 transition-colors focus:border-accent focus:ring-2 focus:ring-focus focus:outline-none disabled:opacity-50"
        />
      </div>

      {/* Optional Email / Anonymous Toggle */}
      <div className="rounded-xl border border-line bg-surface-subtle/50 p-4">
        <label className="flex cursor-pointer items-start gap-2.5">
          <input
            type="checkbox"
            checked={includeEmail}
            onChange={(e) => handleToggleIncludeEmail(e.target.checked)}
            disabled={submitting}
            className="mt-0.5 h-4 w-4 rounded border-line text-accent focus:ring-2 focus:ring-focus"
          />
          <span className="min-w-0">
            <span className="block text-xs font-semibold text-ink">
              Include an email address (optional)
            </span>
            <span className="mt-0.5 block text-xs text-ink-muted">
              {includeEmail
                ? "We'll only use this if we need more context or want to let you know when it's fixed."
                : "Leave unchecked to submit anonymously — your email and account will not be recorded."}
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
              disabled={submitting}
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
          disabled={submitting}
          className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-brand px-5 py-2 text-xs font-medium text-brand-fg transition-colors hover:bg-brand-hover focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60"
        >
          {submitting
            ? "Submitting..."
            : type === "bug"
              ? "Submit Bug Report"
              : "Submit Feature Suggestion"}
        </button>
      </div>
    </form>
  );
}
