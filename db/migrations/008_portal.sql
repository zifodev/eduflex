-- Step 10: the portal home page. Announcements from the admin (like the banner notices on a university
-- e-learning home page) and tutors' online consultation times that students can join.
-- Everyone signed in can read what is meant for them; only the admin can add, change or remove.

create table if not exists public.announcements (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(title) between 1 and 160),
  body text not null check (length(body) between 1 and 4000),
  audience text not null default 'everyone' check (audience in ('everyone', 'students', 'tutors')),
  is_sample boolean not null default false,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists announcements_new on public.announcements (created_at desc);

create table if not exists public.consultations (
  id uuid primary key default gen_random_uuid(),
  tutor_id uuid not null references public.profiles (id) on delete cascade,
  day_name text not null check (day_name in ('Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday')),
  starts_at text not null check (starts_at ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  ends_at text not null check (ends_at ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and ends_at > starts_at),
  link_url text not null check (link_url ~ '^https://' and length(link_url) <= 500),
  is_sample boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists consultations_tutor on public.consultations (tutor_id);

alter table public.announcements enable row level security;
alter table public.consultations enable row level security;

create policy "signed-in people read announcements meant for them" on public.announcements for select to eduflex_app
  using (private.is_admin() or (private.uid() is not null and (audience = 'everyone'
         or (audience = 'students' and private.my_role() = 'student')
         or (audience = 'tutors' and private.my_role() = 'instructor'))));
create policy "admin adds announcements" on public.announcements for insert to eduflex_app with check (private.is_admin());
create policy "admin changes announcements" on public.announcements for update to eduflex_app using (private.is_admin()) with check (private.is_admin());
create policy "admin removes announcements" on public.announcements for delete to eduflex_app using (private.is_admin());

-- Students see their own tutors' times, tutors see their own, the admin sees all.
create policy "see consultation times of my tutors" on public.consultations for select to eduflex_app
  using (private.is_admin() or tutor_id = private.uid() or private.is_my_tutor(tutor_id));
create policy "admin adds consultation times" on public.consultations for insert to eduflex_app with check (private.is_admin());
create policy "admin changes consultation times" on public.consultations for update to eduflex_app using (private.is_admin()) with check (private.is_admin());
create policy "admin removes consultation times" on public.consultations for delete to eduflex_app using (private.is_admin());

grant select, insert, update, delete on public.announcements, public.consultations to eduflex_app;

create trigger audit after insert or update or delete on public.announcements for each row execute function private.audit();
create trigger audit after insert or update or delete on public.consultations for each row execute function private.audit();
