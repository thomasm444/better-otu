-- Better OTU — Screenshot attachments for bug_reports & feature_suggestions
--
-- Creates the private Supabase Storage bucket `feedback-attachments` (5 MB max,
-- PNG/JPEG/WebP/GIF only) and adds a validated `attachments` jsonb array column
-- (max 1 item) to `public.bug_reports` and `public.feature_suggestions`.
-- Apply after 20261201000000_feedback_tables.sql.
-- Every statement is idempotent so re-running is safe.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'feedback-attachments',
  'feedback-attachments',
  false,
  5242880,
  array['image/png', 'image/jpeg', 'image/webp', 'image/gif']
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

alter table public.bug_reports
  add column if not exists attachments jsonb not null default '[]'::jsonb;

alter table public.feature_suggestions
  add column if not exists attachments jsonb not null default '[]'::jsonb;

alter table public.bug_reports
  drop constraint if exists bug_reports_attachments_check;

alter table public.bug_reports
  add constraint bug_reports_attachments_check
  check (
    jsonb_typeof(attachments) = 'array'
    and jsonb_array_length(attachments) <= 1
  );

alter table public.feature_suggestions
  drop constraint if exists feature_suggestions_attachments_check;

alter table public.feature_suggestions
  add constraint feature_suggestions_attachments_check
  check (
    jsonb_typeof(attachments) = 'array'
    and jsonb_array_length(attachments) <= 1
  );

notify pgrst, 'reload schema';
