-- Better OTU — User Feedback tables (bug reports & feature suggestions)
--
-- Creates public.bug_reports and public.feature_suggestions.
-- Writes go through the server-side API route (/api/feedback) using service_role.
-- Anonymous submissions store contact_email = null and is_anonymous = true.
-- Every statement is idempotent so re-running is safe.

create table if not exists public.bug_reports (
  id            bigint generated always as identity primary key,
  title         text not null check (char_length(trim(title)) between 1 and 200),
  description   text not null check (char_length(trim(description)) between 1 and 4000),
  page_area     text check (page_area is null or char_length(page_area) <= 100),
  contact_email text check (contact_email is null or char_length(contact_email) <= 320),
  is_anonymous  boolean not null default true,
  status        text not null default 'open' check (status in ('open', 'in_progress', 'resolved', 'closed')),
  created_at    timestamptz not null default now()
);

create index if not exists bug_reports_created_at_idx
  on public.bug_reports (created_at desc);

create index if not exists bug_reports_status_created_at_idx
  on public.bug_reports (status, created_at desc);

create table if not exists public.feature_suggestions (
  id            bigint generated always as identity primary key,
  title         text not null check (char_length(trim(title)) between 1 and 200),
  description   text not null check (char_length(trim(description)) between 1 and 4000),
  page_area     text check (page_area is null or char_length(page_area) <= 100),
  contact_email text check (contact_email is null or char_length(contact_email) <= 320),
  is_anonymous  boolean not null default true,
  status        text not null default 'open' check (status in ('open', 'planned', 'completed', 'declined')),
  created_at    timestamptz not null default now()
);

create index if not exists feature_suggestions_created_at_idx
  on public.feature_suggestions (created_at desc);

create index if not exists feature_suggestions_status_created_at_idx
  on public.feature_suggestions (status, created_at desc);

-- ─────────────────────────────────────────────────────────────────────────────
-- Privileges & Row Level Security
-- ─────────────────────────────────────────────────────────────────────────────
-- Neither table is publicly readable; all writes occur server-side via service_role.
grant usage on schema public to service_role;

revoke all on public.bug_reports from anon, authenticated;
revoke all on public.feature_suggestions from anon, authenticated;

grant select, insert, update, delete on public.bug_reports to service_role;
grant select, insert, update, delete on public.feature_suggestions to service_role;

grant usage, select on all sequences in schema public to service_role;

alter table public.bug_reports enable row level security;
alter table public.feature_suggestions enable row level security;

notify pgrst, 'reload schema';
