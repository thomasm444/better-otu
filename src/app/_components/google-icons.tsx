"use client";

import React from "react";
import type { GoogleServiceId } from "@/lib/google-shortcuts";

export function GoogleLogoIcon({
  className = "h-6 w-6",
}: {
  className?: string;
}) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
      />
    </svg>
  );
}

export function GoogleMeetIcon({
  className = "h-6 w-6",
}: {
  className?: string;
}) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path fill="#00832D" d="M14.5 12 18 15.5V8.5L14.5 12Z" />
      <path
        fill="#0066DA"
        d="M3 7.5A2.5 2.5 0 0 1 5.5 5H13v4.5H7.5v5H3V7.5Z"
      />
      <path fill="#E94235" d="M13 5h1.5A2.5 2.5 0 0 1 17 7.5V9l-4 3V5Z" />
      <path fill="#FFBA00" d="M3 14.5h4.5V19H5.5A2.5 2.5 0 0 1 3 16.5v-2Z" />
      <path
        fill="#00AC47"
        d="M7.5 14.5H13V12l4 3v1.5A2.5 2.5 0 0 1 14.5 19h-7v-4.5Z"
      />
      <path
        fill="#00AC47"
        d="M17 9.5 20.3 6.8A1 1 0 0 1 22 7.6v8.8a1 1 0 0 1-1.7.8L17 14.5v-5Z"
      />
    </svg>
  );
}

export function GoogleServiceIcon({
  serviceId,
  className = "h-6 w-6",
}: {
  serviceId: GoogleServiceId;
  className?: string;
}) {
  switch (serviceId) {
    case "gmail":
      return (
        <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
          <path
            fill="#EA4335"
            d="M20 18h-2V9.25L12 13 6 9.25V18H4V6h1.2l6.8 4.25L18.8 6H20v12Z"
          />
          <path fill="#4285F4" d="M4 6h2v12H4z" />
          <path fill="#34A853" d="M18 6h2v12h-2z" />
        </svg>
      );
    case "drive":
      return (
        <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
          <path fill="#0066DA" d="M8.5 3.5 2 14.8l3.2 5.7L11.7 9.2 8.5 3.5Z" />
          <path fill="#00AC47" d="M15.5 3.5h-7l6.5 11.3h7L15.5 3.5Z" />
          <path fill="#EA4335" d="M5.2 20.5h13.6l3.2-5.7H8.4l-3.2 5.7Z" />
        </svg>
      );
    case "gemini":
      return (
        <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
          <defs>
            <linearGradient id="gemini-grad" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#4285F4" />
              <stop offset="50%" stopColor="#9B72CB" />
              <stop offset="100%" stopColor="#D96570" />
            </linearGradient>
          </defs>
          <path
            fill="url(#gemini-grad)"
            d="M12 2c.4 5.2 4.8 9.6 10 10-5.2.4-9.6 4.8-10 10-.4-5.2-4.8-9.6-10-10 5.2-.4 9.6-4.8 10-10Z"
          />
        </svg>
      );
    case "calendar":
      return (
        <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
          <rect x="3" y="4" width="18" height="17" rx="3" fill="#4285F4" />
          <rect x="6" y="8" width="12" height="10" rx="1.5" fill="#FFFFFF" />
          <text
            x="12"
            y="16"
            textAnchor="middle"
            fontSize="8"
            fontWeight="700"
            fill="#1A73E8"
            fontFamily="system-ui, sans-serif"
          >
            31
          </text>
        </svg>
      );
    case "notebooklm":
      return (
        <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
          <rect x="4" y="3" width="16" height="18" rx="3" fill="#0F172A" />
          <path
            fill="none"
            stroke="#38BDF8"
            strokeWidth="2"
            strokeLinecap="round"
            d="M8 15c0-3.3 1.8-6 4-6s4 2.7 4 6M10 15c0-1.9.9-3.5 2-3.5s2 1.6 2 3.5"
          />
        </svg>
      );
    case "docs":
      return (
        <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
          <path
            fill="#4285F4"
            d="M6 2h8l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Z"
          />
          <path fill="#A1C2FA" d="M14 2v5h5l-5-5Z" />
          <path stroke="#FFFFFF" strokeWidth="1.6" strokeLinecap="round" d="M8 12h8M8 15h8M8 18h5" />
        </svg>
      );
    case "slides":
      return (
        <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
          <path
            fill="#FBBC04"
            d="M6 2h8l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Z"
          />
          <path fill="#FDE293" d="M14 2v5h5l-5-5Z" />
          <rect x="7.5" y="11" width="9" height="6" rx="1" fill="#FFFFFF" />
        </svg>
      );
    case "sheets":
      return (
        <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
          <path
            fill="#34A853"
            d="M6 2h8l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Z"
          />
          <path fill="#A8DAB5" d="M14 2v5h5l-5-5Z" />
          <rect x="7.5" y="11" width="9" height="6.5" rx="0.8" fill="#FFFFFF" />
          <path stroke="#34A853" strokeWidth="1.2" d="M7.5 14.2h9M12 11v6.5" />
        </svg>
      );
  }
}
