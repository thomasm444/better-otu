"use client";

import { useEffect, useRef, useState } from "react";

export interface DropdownOption {
  value: string;
  label: string;
  title?: string;
  searchText?: string;
  disabled?: boolean;
}

interface FilterDropdownProps {
  ariaLabel?: string;
  id?: string;
  allLabel?: string;
  options: readonly DropdownOption[];
  selectedValues: Set<string>;
  onToggle: (value: string) => void;
  onSelectAll?: () => void;
  multiple?: boolean;
  sortSelectedToTop?: boolean;
  searchable?: boolean;
  searchPlaceholder?: string;
  align?: "left" | "right";
  menuMinWidthClass?: string;
  className?: string;
  buttonClassName?: string;
  disabled?: boolean;
  highlightActive?: boolean;
  formatSummary: (selected: Set<string>) => string;
}

/**
 * Custom dropdown button that opens a scrollable checkbox (multi-select) or
 * radio-circle (single-select) menu with optional search filtering.
 */
export function FilterDropdown({
  ariaLabel,
  id,
  allLabel,
  options,
  selectedValues,
  onToggle,
  onSelectAll,
  multiple = true,
  sortSelectedToTop = false,
  searchable = false,
  searchPlaceholder = "Search...",
  align = "left",
  menuMinWidthClass,
  className = "",
  buttonClassName = "",
  disabled = false,
  highlightActive = true,
  formatSummary,
}: FilterDropdownProps) {
  const [open, setOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
        setSearchQuery("");
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        setSearchQuery("");
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  useEffect(() => {
    if (open && searchable) {
      searchInputRef.current?.focus();
    }
  }, [open, searchable]);

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredOptions = normalizedQuery
    ? options.filter(
        (opt) =>
          opt.label.toLowerCase().includes(normalizedQuery) ||
          opt.value.toLowerCase().includes(normalizedQuery) ||
          (opt.searchText &&
            opt.searchText.toLowerCase().includes(normalizedQuery)),
      )
    : options;

  const orderedOptions = sortSelectedToTop
    ? [
        ...filteredOptions.filter((opt) => selectedValues.has(opt.value)),
        ...filteredOptions.filter((opt) => !selectedValues.has(opt.value)),
      ]
    : filteredOptions;

  const items: Array<DropdownOption & { checked: boolean; isAll?: boolean }> = [
    ...(allLabel && onSelectAll && !normalizedQuery
      ? [
          {
            value: "__all__",
            label: allLabel,
            checked: selectedValues.size === 0,
            isAll: true,
          },
        ]
      : []),
    ...orderedOptions.map((opt) => ({
      ...opt,
      checked: selectedValues.has(opt.value),
    })),
  ];

  const summary = formatSummary(selectedValues);
  const minWidthClass =
    menuMinWidthClass ?? (searchable ? "min-w-[220px]" : "min-w-full");
  const isHighlighted = highlightActive && selectedValues.size > 0;

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <button
        id={id}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => {
          if (disabled) return;
          setOpen((prev) => {
            if (prev) setSearchQuery("");
            return !prev;
          });
        }}
        className={`flex w-full items-center justify-between gap-1.5 rounded-lg border px-2.5 py-1.5 text-left text-xs transition-colors focus:border-accent focus:ring-2 focus:ring-focus focus:outline-none disabled:cursor-not-allowed disabled:opacity-55 ${
          isHighlighted
            ? "border-accent-line bg-accent-soft/40 text-ink"
            : "border-line bg-surface text-ink"
        } ${buttonClassName}`}
      >
        <span className="truncate">{summary}</span>
        <svg
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
          className={`h-3.5 w-3.5 shrink-0 text-ink-muted transition-transform ${
            open ? "rotate-180" : ""
          }`}
          stroke="currentColor"
          strokeWidth={1.6}
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="m4 6 4 4 4-4" />
        </svg>
      </button>

      {open && !disabled && (
        <div
          role="listbox"
          aria-multiselectable={multiple || undefined}
          aria-label={ariaLabel}
          className={`absolute top-full z-40 mt-1 rounded-xl border border-line bg-surface p-1.5 shadow-xl ring-1 ring-black/5 dark:ring-white/10 ${minWidthClass} ${
            align === "right" ? "right-0" : "left-0"
          }`}
        >
          {searchable && (
            <div className="relative mb-1.5 flex items-center border-b border-line-subtle pb-1.5">
              <svg
                viewBox="0 0 16 16"
                fill="none"
                aria-hidden="true"
                className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-ink-muted"
                stroke="currentColor"
                strokeWidth={1.6}
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <circle cx="7" cy="7" r="4.5" />
                <path d="m10.5 10.5 3 3" />
              </svg>
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={searchPlaceholder}
                aria-label={
                  ariaLabel
                    ? `Search ${ariaLabel.toLowerCase()}`
                    : "Search options"
                }
                className="w-full rounded-md border border-line bg-surface-subtle py-1 pr-6 pl-6 text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:bg-surface focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  aria-label="Clear search"
                  className="absolute right-1.5 text-xs leading-none text-ink-muted hover:text-ink"
                >
                  ×
                </button>
              )}
            </div>
          )}

          <div className="max-h-56 space-y-0.5 overflow-y-auto pr-0.5">
            {items.length === 0 ? (
              <div className="px-2 py-2 text-center text-xs text-ink-muted">
                No matches
              </div>
            ) : (
              items.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  disabled={opt.disabled}
                  aria-selected={opt.checked}
                  title={opt.title}
                  onClick={() => {
                    if (opt.disabled) return;
                    if (opt.isAll && onSelectAll) {
                      onSelectAll();
                    } else {
                      onToggle(opt.value);
                    }
                    if (!multiple) {
                      setOpen(false);
                      setSearchQuery("");
                    }
                  }}
                  className={`flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                    opt.checked
                      ? "bg-accent-soft font-medium text-accent-ink"
                      : "text-ink-secondary hover:bg-surface-subtle hover:text-ink"
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center border transition-colors ${
                      multiple ? "rounded-[3px]" : "rounded-full"
                    } ${
                      opt.checked
                        ? "border-accent bg-accent text-accent-fg"
                        : "border-line-strong bg-surface"
                    }`}
                  >
                    {opt.checked &&
                      (multiple ? (
                        <svg
                          viewBox="0 0 12 12"
                          fill="none"
                          className="h-2.5 w-2.5"
                          stroke="currentColor"
                          strokeWidth={2.2}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <path d="M2.5 6.2 5 8.7 9.5 3.5" />
                        </svg>
                      ) : (
                        <span className="h-1.5 w-1.5 rounded-full bg-accent-fg" />
                      ))}
                  </span>
                  <span className={opt.title ? "shrink-0" : "truncate"}>
                    {opt.label}
                  </span>
                  {opt.title && opt.title !== opt.label && (
                    <span className="ml-auto truncate text-[10px] font-normal text-ink-muted">
                      {opt.title}
                    </span>
                  )}
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

interface SelectDropdownProps {
  value: string;
  onChange: (value: string) => void;
  options: readonly DropdownOption[];
  ariaLabel?: string;
  id?: string;
  disabled?: boolean;
  searchable?: boolean;
  searchPlaceholder?: string;
  align?: "left" | "right";
  menuMinWidthClass?: string;
  className?: string;
  buttonClassName?: string;
  highlightActive?: boolean;
  placeholder?: string;
}

/**
 * Single-select dropdown using the shared circle-radio menu style.
 */
export function SelectDropdown({
  value,
  onChange,
  options,
  ariaLabel,
  id,
  disabled = false,
  searchable = false,
  searchPlaceholder = "Search...",
  align = "left",
  menuMinWidthClass = "min-w-full",
  className = "",
  buttonClassName = "",
  highlightActive = false,
  placeholder = "Select...",
}: SelectDropdownProps) {
  const selectedValues = new Set(value !== undefined ? [value] : []);
  const selectedOption = options.find((opt) => opt.value === value);

  return (
    <FilterDropdown
      id={id}
      ariaLabel={ariaLabel}
      options={options}
      selectedValues={selectedValues}
      onToggle={onChange}
      multiple={false}
      searchable={searchable}
      searchPlaceholder={searchPlaceholder}
      align={align}
      menuMinWidthClass={menuMinWidthClass}
      className={className}
      buttonClassName={buttonClassName}
      disabled={disabled}
      highlightActive={highlightActive}
      formatSummary={() => selectedOption?.label ?? placeholder}
    />
  );
}
