-- Step 4: enrolment checks and course files.

-- Course files are kept in private file storage. The database keeps where the file is,
-- its size and its type, so the site can check permission before anyone opens it.
alter table public.materials
  add column if not exists storage_path text unique,
  add column if not exists file_size bigint check (file_size is null or file_size >= 0),
  add column if not exists content_type text;

-- Only active students can be put in a class, and not into an archived course.
create or replace function private.check_enrolment()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  p record;
  archived boolean;
begin
  select role, is_active into p from public.profiles where id = new.student_id;
  if not found then
    raise exception 'That student account doesn''t exist.' using errcode = 'P0001';
  end if;
  if p.role <> 'student' then
    raise exception 'Only students can be enrolled in a course.' using errcode = 'P0001';
  end if;
  if not p.is_active then
    raise exception 'This student''s account is switched off. Switch it on first.' using errcode = 'P0001';
  end if;
  select is_archived into archived from public.courses where id = new.course_id;
  if archived then
    raise exception 'This course is archived. Restore it first.' using errcode = 'P0001';
  end if;
  return new;
end $$;

drop trigger if exists enrolments_check on public.enrolments;
create trigger enrolments_check before insert or update on public.enrolments
  for each row execute function private.check_enrolment();

create index if not exists enrolment_imports_recent on public.enrolment_imports (course_id, created_at desc);
