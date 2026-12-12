-- EduFlex (Neon on Vercel) step 2: tables.
-- 22 planned tables, plus 2 login tables (user_credentials, sessions) because Neon has no built-in login system.

create extension if not exists pgcrypto;
create schema if not exists private;

-- Who is signed in for the current request (set by the EduFlex server code, never by the browser).
create or replace function private.uid()
returns uuid language sql stable set search_path = '' as $$
  select nullif(current_setting('app.user_id', true), '')::uuid
$$;
-- 'aal2' once the person has also entered the 6-digit code from their authenticator app.
create or replace function private.aal()
returns text language sql stable set search_path = '' as $$
  select coalesce(nullif(current_setting('app.aal', true), ''), 'aal1')
$$;

create type public.user_role as enum ('admin', 'instructor', 'student');
create type public.content_status as enum ('draft', 'published');
create type public.progress_status as enum ('not_started', 'in_progress', 'complete');
create type public.step_type as enum ('lesson', 'activity');

-- ===== Accounts and logins =====
create table public.profiles (
  id uuid primary key default gen_random_uuid(),
  full_name text not null check (length(trim(full_name)) > 0),
  email text not null unique check (email = lower(trim(email)) and email like '%_@_%'),
  role public.user_role not null default 'student',
  student_number text unique,
  is_active boolean not null default true,
  must_change_password boolean not null default true,
  privacy_accepted_at timestamptz,
  locked_until timestamptz,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.profiles is 'One row per person. Passwords are kept in user_credentials, never here.';

-- Password hashes and 2-step secrets. The website's own database role can never read this table.
create table public.user_credentials (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  password_hash text not null,
  totp_secret_enc text,
  totp_pending_enc text,
  totp_enabled boolean not null default false,
  totp_last_step bigint,
  password_changed_at timestamptz not null default now()
);

-- Signed-in sessions. Only a fingerprint (hash) of each session key is stored.
create table public.sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  token_hash text not null unique,
  panel text not null check (panel in ('site', 'admin')),
  aal text not null default 'aal1' check (aal in ('aal1', 'aal2')),
  mfa_failures integer not null default 0,
  ip_address text,
  user_agent text,
  created_at timestamptz not null default now(),
  last_active_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '12 hours',
  revoked_at timestamptz
);
create index sessions_user on public.sessions (user_id);

create table public.login_attempts (
  id bigint generated always as identity primary key,
  email text not null,
  succeeded boolean not null,
  kind text not null default 'sign_in' check (kind in ('sign_in', 'admin_unlock')),
  ip_address text,
  user_agent text,
  attempted_at timestamptz not null default now()
);
create index login_attempts_email_time on public.login_attempts (email, attempted_at desc);
comment on table public.login_attempts is 'Every login try, used for the 5-fails-in-15-minutes lockout (FR-05).';

create table public.audit_log (
  id bigint generated always as identity primary key,
  actor_id uuid references public.profiles (id) on delete set null,
  action text not null,
  target_table text,
  target_id text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index audit_log_time on public.audit_log (created_at desc);
create index audit_log_actor on public.audit_log (actor_id);

-- ===== Courses and who is in them =====
create table public.courses (
  id uuid primary key default gen_random_uuid(),
  code text not null check (length(trim(code)) > 0),
  name text not null check (length(trim(name)) > 0),
  trimester text not null check (length(trim(trimester)) > 0),
  description text,
  is_archived boolean not null default false,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (code, trimester)
);

create table public.course_instructors (
  course_id uuid not null references public.courses (id) on delete cascade,
  instructor_id uuid not null references public.profiles (id),
  assigned_by uuid references public.profiles (id) on delete set null,
  assigned_at timestamptz not null default now(),
  primary key (course_id, instructor_id)
);
create index course_instructors_instructor on public.course_instructors (instructor_id);

create table public.enrolments (
  course_id uuid not null references public.courses (id) on delete cascade,
  student_id uuid not null references public.profiles (id),
  enrolled_by uuid references public.profiles (id) on delete set null,
  enrolled_at timestamptz not null default now(),
  primary key (course_id, student_id)
);
create index enrolments_student on public.enrolments (student_id);

create table public.enrolment_imports (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses (id) on delete cascade,
  file_name text not null,
  rows_total integer not null default 0,
  rows_added integer not null default 0,
  rows_skipped integer not null default 0,
  error_report jsonb not null default '[]'::jsonb,
  uploaded_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index enrolment_imports_course on public.enrolment_imports (course_id);

create table public.materials (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses (id) on delete cascade,
  title text not null check (length(trim(title)) > 0),
  description text,
  file_url text,
  file_name text,
  link_url text check (link_url is null or link_url ~* '^https?://'),
  is_published boolean not null default true,
  uploaded_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (file_url is not null or link_url is not null)
);
create index materials_course on public.materials (course_id);

-- ===== Tutorials =====
create table public.tutorials (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses (id) on delete cascade,
  title text not null check (length(trim(title)) > 0),
  summary text,
  week_number integer check (week_number between 1 and 24),
  status public.content_status not null default 'draft',
  published_at timestamptz,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index tutorials_course on public.tutorials (course_id);

create table public.tutorial_steps (
  id uuid primary key default gen_random_uuid(),
  tutorial_id uuid not null references public.tutorials (id) on delete cascade,
  position integer not null check (position > 0),
  step_type public.step_type not null default 'lesson',
  title text not null check (length(trim(title)) > 0),
  content text,
  image_url text,
  video_url text,
  activity_prompt text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tutorial_id, position) deferrable initially deferred,
  check (step_type = 'lesson' or activity_prompt is not null)
);

create table public.tutorial_progress (
  tutorial_id uuid not null references public.tutorials (id) on delete cascade,
  student_id uuid not null references public.profiles (id),
  last_step_position integer not null default 1 check (last_step_position > 0),
  status public.progress_status not null default 'in_progress',
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (tutorial_id, student_id)
);
create index tutorial_progress_student on public.tutorial_progress (student_id);

create table public.tutorial_responses (
  id uuid primary key default gen_random_uuid(),
  step_id uuid not null references public.tutorial_steps (id) on delete cascade,
  student_id uuid not null default private.uid() references public.profiles (id),
  response_text text not null check (length(trim(response_text)) > 0),
  submitted_at timestamptz not null default now()
);
create index tutorial_responses_step on public.tutorial_responses (step_id, student_id);
create index tutorial_responses_student on public.tutorial_responses (student_id);

-- ===== Assignments =====
create table public.assignments (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses (id) on delete cascade,
  title text not null check (length(trim(title)) > 0),
  brief text not null default '',
  total_points integer not null check (total_points > 0),
  due_at timestamptz not null,
  status public.content_status not null default 'draft',
  published_at timestamptz,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index assignments_course on public.assignments (course_id);

create table public.submissions (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.assignments (id) on delete cascade,
  student_id uuid not null default private.uid() references public.profiles (id),
  url text not null check (url ~* '^https?://[^\s]+$'),
  submitted_at timestamptz not null default now()
);
create index submissions_latest on public.submissions (assignment_id, student_id, submitted_at desc);
create index submissions_student on public.submissions (student_id);
comment on table public.submissions is 'Every link a student submits. The newest one per student counts; all are kept (FR-18).';

create table public.marks (
  assignment_id uuid not null references public.assignments (id) on delete cascade,
  student_id uuid not null references public.profiles (id),
  mark numeric(6,2) not null check (mark >= 0),
  feedback text,
  released boolean not null default true,
  marked_by uuid references public.profiles (id) on delete set null,
  marked_at timestamptz not null default now(),
  primary key (assignment_id, student_id)
);
create index marks_student on public.marks (student_id);

-- ===== Quizzes =====
create table public.quizzes (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses (id) on delete cascade,
  title text not null check (length(trim(title)) > 0),
  instructions text not null default '',
  opens_at timestamptz not null,
  closes_at timestamptz not null,
  status public.content_status not null default 'draft',
  published_at timestamptz,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (closes_at > opens_at)
);
create index quizzes_course on public.quizzes (course_id);

create table public.quiz_questions (
  id uuid primary key default gen_random_uuid(),
  quiz_id uuid not null references public.quizzes (id) on delete cascade,
  position integer not null check (position > 0),
  prompt text not null check (length(trim(prompt)) > 0),
  unique (quiz_id, position) deferrable initially deferred
);
create index quiz_questions_quiz on public.quiz_questions (quiz_id);

create table public.quiz_options (
  id uuid primary key default gen_random_uuid(),
  question_id uuid not null references public.quiz_questions (id) on delete cascade,
  position smallint not null check (position between 1 and 4),
  option_text text not null check (length(trim(option_text)) > 0),
  unique (question_id, position) deferrable initially deferred
);
create index quiz_options_question on public.quiz_options (question_id);

create table public.quiz_answer_keys (
  question_id uuid primary key references public.quiz_questions (id) on delete cascade,
  correct_option_id uuid not null references public.quiz_options (id) on delete cascade
);
create index quiz_answer_keys_option on public.quiz_answer_keys (correct_option_id);
comment on table public.quiz_answer_keys is 'Correct answers. Students can never read this table.';

create table public.quiz_attempts (
  id uuid primary key default gen_random_uuid(),
  quiz_id uuid not null references public.quizzes (id) on delete cascade,
  student_id uuid not null references public.profiles (id),
  attempt_number integer not null default 1 check (attempt_number > 0),
  started_at timestamptz not null default now(),
  submitted_at timestamptz,
  score integer check (score >= 0),
  max_score integer check (max_score >= 0),
  unique (quiz_id, student_id, attempt_number)
);
create index quiz_attempts_student on public.quiz_attempts (student_id);

create table public.quiz_attempt_answers (
  attempt_id uuid not null references public.quiz_attempts (id) on delete cascade,
  question_id uuid not null references public.quiz_questions (id) on delete cascade,
  selected_option_id uuid references public.quiz_options (id) on delete set null,
  is_correct boolean not null default false,
  primary key (attempt_id, question_id)
);
create index quiz_attempt_answers_question on public.quiz_attempt_answers (question_id);
create index quiz_attempt_answers_option on public.quiz_attempt_answers (selected_option_id);

create table public.quiz_retakes (
  id uuid primary key default gen_random_uuid(),
  quiz_id uuid not null references public.quizzes (id) on delete cascade,
  student_id uuid not null references public.profiles (id),
  allowed_by uuid references public.profiles (id) on delete set null,
  allowed_at timestamptz not null default now(),
  used_at timestamptz
);
create index quiz_retakes_lookup on public.quiz_retakes (quiz_id, student_id);
create index quiz_retakes_student on public.quiz_retakes (student_id);

-- Switch the security rules on for every table straight away.
do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;
