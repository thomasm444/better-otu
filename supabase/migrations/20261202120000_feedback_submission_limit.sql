-- Better OTU — Per-user cap of 5 total open feedback submissions
--
-- Adds a one-way `submitter_hash` column (64-char SHA-256 hex) to both
-- `public.bug_reports` and `public.feature_suggestions` so each account is
-- capped at 5 combined open rows while keeping anonymous submissions free of
-- email/PII. Deleting resolved rows from either table immediately frees slots.
-- Apply after 20261202000000_feedback_attachments.sql.
-- Every statement is idempotent so re-running is safe.

alter table public.bug_reports
  add column if not exists submitter_hash text;

alter table public.feature_suggestions
  add column if not exists submitter_hash text;

alter table public.bug_reports
  drop constraint if exists bug_reports_submitter_hash_check;

alter table public.bug_reports
  add constraint bug_reports_submitter_hash_check
  check (submitter_hash is null or char_length(submitter_hash) = 64);

alter table public.feature_suggestions
  drop constraint if exists feature_suggestions_submitter_hash_check;

alter table public.feature_suggestions
  add constraint feature_suggestions_submitter_hash_check
  check (submitter_hash is null or char_length(submitter_hash) = 64);

create index if not exists bug_reports_submitter_hash_idx
  on public.bug_reports (submitter_hash)
  where submitter_hash is not null;

create index if not exists feature_suggestions_submitter_hash_idx
  on public.feature_suggestions (submitter_hash)
  where submitter_hash is not null;

create or replace function public.enforce_max_feedback_submissions()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  existing_count integer;
begin
  if new.submitter_hash is null then
    return new;
  end if;

  -- Serialize concurrent inserts for the same submitter across both tables.
  perform pg_advisory_xact_lock(hashtext(new.submitter_hash));

  select
    (select count(*) from public.bug_reports where submitter_hash = new.submitter_hash)
    + (select count(*) from public.feature_suggestions where submitter_hash = new.submitter_hash)
  into existing_count;

  if existing_count >= 5 then
    raise exception 'You have reached the limit of 5 open feedback submissions.'
      using errcode = 'check_violation';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_enforce_max_bug_reports on public.bug_reports;
create trigger trg_enforce_max_bug_reports
  before insert on public.bug_reports
  for each row
  execute function public.enforce_max_feedback_submissions();

drop trigger if exists trg_enforce_max_feature_suggestions on public.feature_suggestions;
create trigger trg_enforce_max_feature_suggestions
  before insert on public.feature_suggestions
  for each row
  execute function public.enforce_max_feedback_submissions();

notify pgrst, 'reload schema';
