"use client";

import React, { useState } from "react";
import { useBackdropClose } from "@/hooks/use-backdrop-close";
import {
  createDefaultSchoolAccount,
  DEFAULT_ENABLED_GOOGLE_SERVICES,
  GOOGLE_SERVICES,
  normalizeMeetUrl,
  type GoogleAccountConfig,
  type GoogleMeetLink,
  type GoogleServiceId,
  type GoogleShortcutsState,
} from "@/lib/google-shortcuts";

import {
  GoogleLogoIcon,
  GoogleMeetIcon,
  GoogleServiceIcon,
} from "@/app/_components/google-icons";

interface GoogleShortcutsModalProps {
  initialState: GoogleShortcutsState;
  onSave: (next: GoogleShortcutsState) => void;
  onClose: () => void;
}

export function GoogleShortcutsModal({
  initialState,
  onSave,
  onClose,
}: GoogleShortcutsModalProps) {
  const backdropCloseProps = useBackdropClose(onClose);
  const [accounts, setAccounts] = useState<GoogleAccountConfig[]>(() =>
    initialState.accounts.length > 0
      ? initialState.accounts
      : [createDefaultSchoolAccount()],
  );
  const [meetLinks, setMeetLinks] = useState<GoogleMeetLink[]>(
    () => initialState.meetLinks,
  );
  const [showTutorial, setShowTutorial] = useState<boolean>(
    () => initialState.accounts.length === 0,
  );

  const [meetLabel, setMeetLabel] = useState("");
  const [meetUrlInput, setMeetUrlInput] = useState("");
  const [meetAccountId, setMeetAccountId] = useState<string>(
    () => initialState.accounts[0]?.id ?? "",
  );

  const effectiveMeetAccountId =
    accounts.some((a) => a.id === meetAccountId)
      ? meetAccountId
      : (accounts[0]?.id ?? "");

  const updateAccount = (
    id: string,
    updater: (prev: GoogleAccountConfig) => GoogleAccountConfig,
  ) => {
    setAccounts((prev) => prev.map((a) => (a.id === id ? updater(a) : a)));
  };

  const toggleService = (accountId: string, serviceId: GoogleServiceId) => {
    updateAccount(accountId, (acct) => {
      const has = acct.enabledServices.includes(serviceId);
      return {
        ...acct,
        enabledServices: has
          ? acct.enabledServices.filter((s) => s !== serviceId)
          : [...acct.enabledServices, serviceId],
      };
    });
  };

  const handleAddAccount = (presetLabel: string) => {
    const usedNumbers = new Set(accounts.map((a) => a.authIndex));
    let nextIndex = 0;
    while (usedNumbers.has(nextIndex)) nextIndex += 1;

    const newAccount: GoogleAccountConfig = {
      id: `gacct-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      label: presetLabel,
      authIndex: nextIndex,
      enabledServices:
        presetLabel === "Personal"
          ? ["gmail", "drive"]
          : [...DEFAULT_ENABLED_GOOGLE_SERVICES],
    };
    setAccounts((prev) => [...prev, newAccount]);
    if (!meetAccountId) setMeetAccountId(newAccount.id);
  };

  const handleRemoveAccount = (id: string) => {
    setAccounts((prev) => prev.filter((a) => a.id !== id));
    setMeetLinks((prev) => prev.filter((m) => m.accountId !== id));
  };

  const handleAddMeetLink = () => {
    const rawUrl = meetUrlInput.trim();
    if (!rawUrl || !effectiveMeetAccountId) return;
    const label = meetLabel.trim() || "Google Meet";
    const acct = accounts.find((a) => a.id === effectiveMeetAccountId);
    const formattedUrl = normalizeMeetUrl(rawUrl, acct?.authIndex ?? 0);
    if (!formattedUrl) return;

    setMeetLinks((prev) => [
      ...prev,
      {
        id: `meet-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        label,
        url: formattedUrl,
        accountId: effectiveMeetAccountId,
      },
    ]);
    setMeetLabel("");
    setMeetUrlInput("");
  };

  const handleRemoveMeetLink = (id: string) => {
    setMeetLinks((prev) => prev.filter((m) => m.id !== id));
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedAccounts = accounts.map((a) => ({
      ...a,
      label: a.label.trim() || "Google",
      authIndex: Number.isFinite(a.authIndex) ? Math.max(0, Math.floor(a.authIndex)) : 0,
    }));
    const acctIndexById = new Map(
      cleanedAccounts.map((a) => [a.id, a.authIndex]),
    );
    const cleanedMeetLinks = meetLinks
      .filter((m) => acctIndexById.has(m.accountId))
      .map((m) => ({
        ...m,
        url: normalizeMeetUrl(m.url, acctIndexById.get(m.accountId) ?? 0),
      }));

    onSave({
      accounts: cleanedAccounts,
      meetLinks: cleanedMeetLinks,
    });
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Configure Google Shortcuts"
      {...backdropCloseProps}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0b1018]/55 p-4 backdrop-blur-sm"
    >
      <form
        onSubmit={handleSave}
        className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-[var(--shadow-lg)]"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-line-subtle px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-full border border-line bg-surface-subtle">
              <GoogleLogoIcon className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-base font-semibold text-ink">
                Google Workspace shortcuts
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1.5 text-ink-muted transition-colors hover:bg-surface-subtle hover:text-ink"
          >
            &times;
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4 text-xs">
          {/* Account Number Tutorial */}
          <div className="rounded-xl border border-warning-line bg-warning-soft p-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="rounded-md bg-surface px-2 py-0.5 text-[11px] font-medium text-warning">
                  Guide
                </span>
                <span className="font-medium text-ink">
                  How to find your Google account number
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowTutorial((prev) => !prev)}
                className="text-xs font-medium text-accent-ink hover:underline"
              >
                {showTutorial ? "Hide" : "Show"}
              </button>
            </div>

            <p className="mt-1.5 text-xs leading-relaxed text-ink-secondary">
              <strong className="font-medium text-ink">
                Only needed if you have multiple Google accounts
              </strong>{" "}
              (otherwise leave as <code className="rounded bg-surface px-1 py-0.5 font-mono text-[11px]">0</code>). Open Gmail in your school account and copy the number after <code className="rounded bg-surface px-1 py-0.5 font-mono text-[11px]">/u/</code> in the URL:
            </p>

            {showTutorial && (
              <div className="mt-2.5">
                {/* Annotated Screenshot with Red Arrow pointing to 6 */}
                <div className="relative overflow-hidden rounded-xl border border-line bg-[#1f2022]">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src="/images/google-authuser-example.png"
                    alt="Browser address bar showing https://mail.google.com/mail/u/6/#inbox with a red arrow pointing to 6"
                    className="block h-auto w-full select-none"
                  />
                  <svg
                    viewBox="0 0 642 164"
                    className="pointer-events-none absolute inset-0 h-full w-full"
                    aria-hidden="true"
                  >
                    {/* Red highlight ring around the "6" in /u/6/ */}
                    <circle
                      cx="449"
                      cy="46"
                      r="16"
                      fill="rgba(239, 68, 68, 0.16)"
                      stroke="#EF4444"
                      strokeWidth="3.5"
                    />
                    {/* Red arrow pointing straight up to the 6 */}
                    <line
                      x1="449"
                      y1="126"
                      x2="449"
                      y2="71"
                      stroke="#EF4444"
                      strokeWidth="5"
                      strokeLinecap="round"
                    />
                    <path
                      d="M437 83 L449 66 L461 83"
                      fill="none"
                      stroke="#EF4444"
                      strokeWidth="5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    <rect
                      x="370"
                      y="128"
                      width="158"
                      height="26"
                      rx="13"
                      fill="#EF4444"
                    />
                    <text
                      x="449"
                      y="145"
                      textAnchor="middle"
                      fill="#FFFFFF"
                      fontSize="13"
                      fontWeight="700"
                      fontFamily="system-ui, sans-serif"
                    >
                      Your number (6)
                    </text>
                  </svg>
                </div>
              </div>
            )}
          </div>

          {/* Configured Google Accounts (School, Personal, or multiple numbers) */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-medium text-ink-secondary">
                Google accounts ({accounts.length})
              </h3>
              <button
                type="button"
                onClick={() => handleAddAccount(`Account ${accounts.length + 1}`)}
                className="rounded-lg border border-accent-line bg-accent-soft px-2.5 py-1 text-xs font-medium text-accent-ink transition-colors hover:bg-accent hover:text-accent-fg"
              >
                + Add another number
              </button>
            </div>

            {accounts.length === 0 ? (
              <p className="rounded-xl border border-dashed border-line p-4 text-center text-ink-muted">
                No Google accounts added. Click &ldquo;+ Add another number&rdquo; above.
              </p>
            ) : (
              accounts.map((acct) => (
                <div
                  key={acct.id}
                  className="rounded-xl border border-line bg-surface-subtle/60 p-3.5"
                >
                  <div className="flex flex-wrap items-center gap-2.5">
                    <div className="min-w-[130px] flex-1">
                      <label className="block text-[11px] font-medium text-ink-muted">
                        Account label
                      </label>
                      <input
                        type="text"
                        value={acct.label}
                        onChange={(e) =>
                          updateAccount(acct.id, (prev) => ({
                            ...prev,
                            label: e.target.value,
                          }))
                        }
                        placeholder="School or Personal"
                        className="mt-1 w-full rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs font-medium text-ink focus:border-accent focus:ring-2 focus:ring-focus focus:outline-none"
                      />
                    </div>

                    <div className="w-28">
                      <label className="block text-[11px] font-medium text-ink-muted">
                        Account # (/u/x)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={30}
                        value={acct.authIndex}
                        onChange={(e) => {
                          const parsed = parseInt(e.target.value, 10);
                          updateAccount(acct.id, (prev) => ({
                            ...prev,
                            authIndex: Number.isNaN(parsed) ? 0 : Math.max(0, parsed),
                          }));
                        }}
                        className="mt-1 w-full rounded-lg border border-line bg-surface px-2.5 py-1.5 font-mono text-xs font-medium text-ink focus:border-accent focus:ring-2 focus:ring-focus focus:outline-none"
                      />
                    </div>

                    <button
                      type="button"
                      onClick={() => handleRemoveAccount(acct.id)}
                      title="Remove this Google account"
                      className="mt-4 rounded-lg border border-danger-line px-2.5 py-1.5 text-xs font-medium text-danger transition-colors hover:bg-danger-soft"
                    >
                      Remove
                    </button>
                  </div>

                  {/* Show / Hide Google Services */}
                  <div className="mt-3">
                    <span className="mb-1.5 block text-[11px] font-medium text-ink-muted">
                      Show / hide links
                    </span>

                    <div className="flex flex-wrap gap-1.5">
                      {GOOGLE_SERVICES.map((svc) => {
                        const enabled = acct.enabledServices.includes(svc.id);
                        return (
                          <button
                            key={svc.id}
                            type="button"
                            aria-pressed={enabled}
                            onClick={() => toggleService(acct.id, svc.id)}
                            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                              enabled
                                ? "border-accent-line bg-surface text-ink"
                                : "border-line-subtle bg-surface-subtle text-ink-muted line-through"
                            }`}
                          >
                            <GoogleServiceIcon
                              serviceId={svc.id}
                              className={`h-3.5 w-3.5 ${enabled ? "" : "opacity-40 grayscale"}`}
                            />
                            <span>{svc.shortLabel}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Multiple Google Meet Links (?authuser=x) */}
          {accounts.length > 0 && (
            <div className="space-y-2.5 rounded-xl border border-line p-3.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <GoogleMeetIcon className="h-4 w-4" />
                  <h3 className="text-xs font-medium text-ink">
                    Google Meet links
                  </h3>
                </div>
                <span className="font-mono text-[11px] text-ink-muted">
                  Auto-adds ?authuser=x
                </span>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                <input
                  type="text"
                  placeholder="Label (CSCI 1030U)"
                  value={meetLabel}
                  onChange={(e) => setMeetLabel(e.target.value)}
                  className="rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:ring-2 focus:ring-focus focus:outline-none sm:col-span-4"
                />
                <input
                  type="text"
                  placeholder="meet.google.com/abc-defg-hij"
                  value={meetUrlInput}
                  onChange={(e) => setMeetUrlInput(e.target.value)}
                  className="rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:ring-2 focus:ring-focus focus:outline-none sm:col-span-5"
                />
                {accounts.length > 1 && (
                  <select
                    value={effectiveMeetAccountId}
                    onChange={(e) => setMeetAccountId(e.target.value)}
                    aria-label="Account for Meet link"
                    className="rounded-lg border border-line bg-surface px-2 py-1.5 text-xs font-medium text-ink focus:border-accent focus:ring-2 focus:ring-focus focus:outline-none sm:col-span-3"
                  >
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.label} (#{a.authIndex})
                      </option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  onClick={handleAddMeetLink}
                  disabled={!meetUrlInput.trim()}
                  className={`rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-accent-fg transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-45 ${
                    accounts.length > 1 ? "sm:col-span-12" : "sm:col-span-3"
                  }`}
                >
                  + Add Meet link
                </button>
              </div>

              {meetLinks.length > 0 && (
                <ul className="space-y-1.5 pt-1">
                  {meetLinks.map((m) => {
                    const acct = accounts.find((a) => a.id === m.accountId);
                    const previewUrl = normalizeMeetUrl(
                      m.url,
                      acct?.authIndex ?? 0,
                    );
                    return (
                      <li
                        key={m.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-line-subtle bg-surface-subtle px-2.5 py-1.5"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate font-medium text-ink">
                              {m.label}
                            </span>
                            {acct && (
                              <span className="rounded bg-surface-hover px-1.5 py-0.5 font-mono text-[10px] font-medium text-ink-secondary">
                                {acct.label} #{acct.authIndex}
                              </span>
                            )}
                          </div>
                          <p className="truncate font-mono text-[11px] text-ink-muted">
                            {previewUrl}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemoveMeetLink(m.id)}
                          aria-label={`Remove ${m.label}`}
                          className="rounded px-1.5 py-0.5 text-xs text-ink-muted transition-colors hover:bg-danger-soft hover:text-danger"
                        >
                          &times;
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-line-subtle px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-3 py-1.5 text-xs font-medium text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="rounded-lg bg-brand px-4 py-1.5 text-xs font-medium text-brand-fg transition-colors hover:bg-brand-hover"
          >
            Save Google links
          </button>
        </div>
      </form>
    </div>
  );
}
