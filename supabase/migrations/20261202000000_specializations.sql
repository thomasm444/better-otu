-- Better OTU — Attach an optional Specialization program to profiles and saved degree plans.
--
-- Mirrors minor_program_id / has_minor on profiles and minor_program_id on degree_plans.
-- Every statement is idempotent so re-running is safe.

alter table public.degree_plans
  add column if not exists specialization_program_id text;

alter table public.profiles
  add column if not exists has_specialization boolean,
  add column if not exists specialization_program_id text;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'profiles_specialization_program_id_fkey'
      and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_specialization_program_id_fkey
      foreign key (specialization_program_id)
      references public.degree_programs (program_id)
      on delete set null;
  end if;
end;
$$;

create index if not exists profiles_specialization_program_id_idx
  on public.profiles (specialization_program_id);

grant select, insert, update on public.profiles to authenticated;
grant select, insert, update, delete on public.degree_plans to authenticated;

notify pgrst, 'reload schema';
