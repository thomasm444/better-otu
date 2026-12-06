-- Better OTU — Store per-user customizable keyboard shortcuts on public.profiles.

alter table public.profiles
  add column if not exists shortcuts jsonb not null default '{}'::jsonb;

comment on column public.profiles.shortcuts is
  'Custom keyboard shortcut overrides keyed by action id (e.g. {"schedule.toggleEdit": "e"})';

notify pgrst, 'reload schema';
