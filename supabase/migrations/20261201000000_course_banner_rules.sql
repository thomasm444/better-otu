-- Better OTU — Banner (MyCampus) course prerequisites, corequisites,
-- mutual exclusions, and enrollment restrictions (terms 202509–202701).
--
-- Creates public.course_banner_rules keyed by compact subject_course
-- (e.g. 'CSCI1060U', 'PHY2060U', 'BUSI3705U').
-- Every statement is idempotent so re-running is safe.

create table if not exists public.course_banner_rules (
  subject_course         text primary key,
  code                   text not null,
  source_term            text not null,
  prerequisite_ast       jsonb,
  prerequisite_codes     text[] not null default '{}',
  prerequisite_text      text,
  corequisite_codes      text[] not null default '{}',
  corequisite_text       text,
  mutual_exclusion_codes text[] not null default '{}',
  mutual_exclusion_text  text,
  restrictions           jsonb,
  restrictions_text      text,
  updated_at             timestamptz not null default now()
);

create index if not exists course_banner_rules_code_idx
  on public.course_banner_rules (code);

-- ─────────────────────────────────────────────────────────────────────────────
-- Privileges & Row Level Security
-- ─────────────────────────────────────────────────────────────────────────────
grant usage on schema public to anon, authenticated, service_role;

grant select on public.course_banner_rules
  to anon, authenticated;

grant select, insert, update, delete on public.course_banner_rules
  to service_role;

grant usage, select on all sequences in schema public to service_role;

alter table public.course_banner_rules enable row level security;

drop policy if exists "course_banner_rules are publicly readable" on public.course_banner_rules;
create policy "course_banner_rules are publicly readable"
  on public.course_banner_rules
  for select
  to anon, authenticated
  using (true);

notify pgrst, 'reload schema';
