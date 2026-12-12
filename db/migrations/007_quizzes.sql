-- Step 8: quizzes and the gradebook.
-- Quizzes are multiple choice: each question has 2 to 4 answers, one of them right, and is worth 1 mark.
-- A quiz can have a time limit. Students get one try; a tutor can allow another. The best try counts.
-- Starting, answering and finishing a quiz happen only in the functions below, so the website can never
-- write a score itself, and students can never read the right answers while a quiz is still open.

alter table public.quizzes
  add column if not exists time_limit_minutes integer
  check (time_limit_minutes is null or time_limit_minutes between 1 and 300);

-- When a try must end: the quiz's close time, or the time limit after it started, whichever comes first.
create or replace function private.attempt_deadline(att uuid)
returns timestamptz language sql stable security definer set search_path = '' as $$
  select least(q.closes_at, case when q.time_limit_minutes is null then q.closes_at
                                 else a.started_at + make_interval(mins => q.time_limit_minutes) end)
    from public.quiz_attempts a join public.quizzes q on q.id = a.quiz_id where a.id = att
$$;

-- Marks one try against the answer key and finishes it. Only used inside the functions below.
create or replace function private.mark_quiz_attempt(att uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  qz uuid;
begin
  select quiz_id into qz from public.quiz_attempts where id = att and submitted_at is null for update;
  if not found then return; end if;
  -- A question left blank still gets a row, so the review shows it as unanswered.
  insert into public.quiz_attempt_answers (attempt_id, question_id, selected_option_id)
  select att, qq.id, null from public.quiz_questions qq where qq.quiz_id = qz
  on conflict (attempt_id, question_id) do nothing;
  update public.quiz_attempt_answers x
     set is_correct = coalesce(x.selected_option_id = k.correct_option_id, false)
    from public.quiz_questions qq left join public.quiz_answer_keys k on k.question_id = qq.id
   where x.attempt_id = att and qq.id = x.question_id;
  update public.quiz_attempts a
     set submitted_at = least(now(), coalesce(private.attempt_deadline(att), now())),
         score = (select count(*) from public.quiz_attempt_answers x where x.attempt_id = att and x.is_correct),
         max_score = (select count(*) from public.quiz_questions qq where qq.quiz_id = qz)
   where a.id = att;
end $$;

-- Finishes every try in a course whose time has run out, with the answers saved so far.
-- Called before quiz pages and the gradebook load, so nobody waits on a try that was left open.
create or replace function private.finish_overdue_quizzes(course uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  r record; n integer := 0;
begin
  if not private.can_view_course(course) then return 0; end if;
  for r in select a.id from public.quiz_attempts a join public.quizzes q on q.id = a.quiz_id
            where q.course_id = course and a.submitted_at is null
              and private.attempt_deadline(a.id) + interval '30 seconds' < now() loop
    perform private.mark_quiz_attempt(r.id);
    n := n + 1;
  end loop;
  return n;
end $$;

-- A student starts a quiz, or carries on with the try they already started. Returns the try's id.
create or replace function private.start_quiz_attempt(qz uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.uid();
  z record;
  att uuid;
  tries integer;
  retake uuid;
begin
  if me is null or private.my_role() is distinct from 'student' then
    raise exception 'Only students take quizzes.' using errcode = 'P0001';
  end if;
  select q.*, c.is_archived into z from public.quizzes q join public.courses c on c.id = q.course_id where q.id = qz;
  if not found or z.status <> 'published' or not private.enrolled_in(z.course_id) then
    raise exception 'This quiz isn''t available to you.' using errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(qz::text || me::text, 0));
  perform private.finish_overdue_quizzes(z.course_id);
  select id into att from public.quiz_attempts
   where quiz_id = qz and student_id = me and submitted_at is null order by attempt_number desc limit 1;
  if found then return att; end if;
  if z.is_archived then raise exception 'This course is archived, so its quizzes are closed.' using errcode = 'P0001'; end if;
  if now() < z.opens_at then raise exception 'This quiz hasn''t opened yet.' using errcode = 'P0001'; end if;
  if now() >= z.closes_at then raise exception 'This quiz has closed.' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.quiz_questions where quiz_id = qz) then
    raise exception 'This quiz has no questions yet. Please ask your tutor.' using errcode = 'P0001';
  end if;
  select count(*) into tries from public.quiz_attempts where quiz_id = qz and student_id = me;
  if tries > 0 then
    select id into retake from public.quiz_retakes
     where quiz_id = qz and student_id = me and used_at is null order by allowed_at limit 1 for update;
    if retake is null then raise exception 'You have already done this quiz.' using errcode = 'P0001'; end if;
    update public.quiz_retakes set used_at = now() where id = retake;
  end if;
  insert into public.quiz_attempts (quiz_id, student_id, attempt_number) values (qz, me, tries + 1) returning id into att;
  return att;
end $$;

-- A student saves one answer (or clears it with a null answer) while their try is running.
create or replace function private.save_quiz_answer(att uuid, question uuid, answer uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  a record;
begin
  select x.id, x.quiz_id, x.student_id, x.submitted_at into a from public.quiz_attempts x where x.id = att for update;
  if not found or a.student_id is distinct from private.uid() then
    raise exception 'This quiz isn''t available to you.' using errcode = 'P0001';
  end if;
  if a.submitted_at is not null then raise exception 'This quiz is already finished.' using errcode = 'P0001'; end if;
  if private.attempt_deadline(att) + interval '30 seconds' < now() then
    raise exception 'Time is up, so answers can''t be changed now.' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.quiz_questions where id = question and quiz_id = a.quiz_id) then
    raise exception 'That question isn''t part of this quiz.' using errcode = 'P0001';
  end if;
  if answer is not null and not exists (select 1 from public.quiz_options where id = answer and question_id = question) then
    raise exception 'That answer isn''t one of the choices.' using errcode = 'P0001';
  end if;
  insert into public.quiz_attempt_answers (attempt_id, question_id, selected_option_id) values (att, question, answer)
  on conflict (attempt_id, question_id) do update set selected_option_id = excluded.selected_option_id;
end $$;

-- A student hands in their try. It is marked straight away.
create or replace function private.submit_quiz_attempt(att uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.quiz_attempts where id = att and student_id = private.uid()) then
    raise exception 'This quiz isn''t available to you.' using errcode = 'P0001';
  end if;
  perform private.mark_quiz_attempt(att);
end $$;

-- The right answers for one finished try. Students get them only once the quiz has closed; staff any time.
create or replace function private.quiz_review(att uuid)
returns table (question_id uuid, correct_option_id uuid) language sql stable security definer set search_path = '' as $$
  select k.question_id, k.correct_option_id
    from public.quiz_attempts a
    join public.quizzes q on q.id = a.quiz_id
    join public.quiz_questions qq on qq.quiz_id = q.id
    join public.quiz_answer_keys k on k.question_id = qq.id
   where a.id = att and a.submitted_at is not null
     and ((a.student_id = private.uid() and q.closes_at <= now()) or private.is_staff(q.course_id))
$$;

-- Who allowed a retake is stamped by the database.
create or replace function private.stamp_retake()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if private.uid() is not null then new.allowed_by := private.uid(); end if;
  new.allowed_at := now();
  new.used_at := null;
  return new;
end $$;
drop trigger if exists stamp_retake on public.quiz_retakes;
create trigger stamp_retake before insert on public.quiz_retakes for each row execute function private.stamp_retake();

-- New functions can be run by anyone by default in PostgreSQL, so lock them down first.
revoke execute on function private.attempt_deadline(uuid), private.mark_quiz_attempt(uuid), private.finish_overdue_quizzes(uuid),
  private.start_quiz_attempt(uuid), private.save_quiz_answer(uuid, uuid, uuid), private.submit_quiz_attempt(uuid),
  private.quiz_review(uuid), private.stamp_retake() from public;
grant execute on function private.attempt_deadline(uuid), private.finish_overdue_quizzes(uuid), private.start_quiz_attempt(uuid),
  private.save_quiz_answer(uuid, uuid, uuid), private.submit_quiz_attempt(uuid), private.quiz_review(uuid) to eduflex_app;

create index if not exists quiz_attempts_quiz_student on public.quiz_attempts (quiz_id, student_id);
