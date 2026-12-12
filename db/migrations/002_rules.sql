-- EduFlex (Neon on Vercel) step 2: helper checks, automatic stamps, audit trail and security rules.
-- The website talks to the database as the limited role "eduflex_app". Before each request the server sets
-- app.user_id (who is signed in) and app.aal (aal2 = passed the 6-digit code), and these rules use them.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'eduflex_app') then
    create role eduflex_app nologin;
  end if;
  execute format('grant eduflex_app to %I', current_user);
end $$;

grant usage on schema public, private to eduflex_app;
grant execute on function private.uid(), private.aal() to eduflex_app;

-- ---------- 2. Helper checks (kept in a private area the website cannot call directly) ----------

-- The signed-in person's role, only if their account is active and not locked.
create or replace function private.my_role()
returns public.user_role language sql stable security definer set search_path = '' as $$
  select p.role from public.profiles p
  where p.id = private.uid() and p.is_active
    and (p.locked_until is null or p.locked_until <= now())
$$;

-- Admin = admin role AND signed in with the second step (6-digit code from an authenticator app).
create or replace function private.is_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(private.my_role() = 'admin' and private.aal() = 'aal2', false)
$$;

create or replace function private.teaches(course uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(private.my_role() = 'instructor' and exists (
    select 1 from public.course_instructors ci
    where ci.course_id = course and ci.instructor_id = private.uid()), false)
$$;

create or replace function private.enrolled_in(course uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(private.my_role() = 'student' and exists (
    select 1 from public.enrolments e
    where e.course_id = course and e.student_id = private.uid()), false)
$$;

-- Staff for a course = admin, or a tutor assigned to that course.
create or replace function private.is_staff(course uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_admin() or private.teaches(course)
$$;

create or replace function private.can_view_course(course uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_staff(course) or private.enrolled_in(course)
$$;

-- Tutor can see a student who is in one of the tutor's courses.
create or replace function private.teaches_student(student uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(private.my_role() = 'instructor' and exists (
    select 1 from public.enrolments e
    join public.course_instructors ci on ci.course_id = e.course_id
    where e.student_id = student and ci.instructor_id = private.uid()), false)
$$;

-- Student can see the tutors of their own courses (name and work email on the course page).
create or replace function private.is_my_tutor(tutor uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(private.my_role() = 'student' and exists (
    select 1 from public.course_instructors ci
    join public.enrolments e on e.course_id = ci.course_id
    where ci.instructor_id = tutor and e.student_id = private.uid()), false)
$$;

-- Tutorials, assignments and quizzes: staff see everything in their course; students see published items in their courses.
create or replace function private.tutorial_course(t uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select course_id from public.tutorials where id = t
$$;
create or replace function private.can_see_tutorial(t uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select private.is_staff(x.course_id) or (x.status = 'published' and private.enrolled_in(x.course_id))
                   from public.tutorials x where x.id = t), false)
$$;
create or replace function private.step_tutorial(s uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select tutorial_id from public.tutorial_steps where id = s
$$;

create or replace function private.assignment_course(a uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select course_id from public.assignments where id = a
$$;
create or replace function private.can_see_assignment(a uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select private.is_staff(x.course_id) or (x.status = 'published' and private.enrolled_in(x.course_id))
                   from public.assignments x where x.id = a), false)
$$;

create or replace function private.quiz_course(q uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select course_id from public.quizzes where id = q
$$;
create or replace function private.can_see_quiz(q uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select private.is_staff(x.course_id) or (x.status = 'published' and private.enrolled_in(x.course_id))
                   from public.quizzes x where x.id = q), false)
$$;
-- Questions appear to students only once the quiz has opened.
create or replace function private.can_see_quiz_questions(q uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select private.is_staff(x.course_id)
                       or (x.status = 'published' and x.opens_at <= now() and private.enrolled_in(x.course_id))
                   from public.quizzes x where x.id = q), false)
$$;
create or replace function private.question_quiz(qq uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select quiz_id from public.quiz_questions where id = qq
$$;
create or replace function private.attempt_owner_or_staff(att uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select a.student_id = private.uid() or private.is_staff(q.course_id)
                   from public.quiz_attempts a join public.quizzes q on q.id = a.quiz_id
                   where a.id = att), false)
$$;

-- ---------- 3. Automatic stamps ----------
create or replace function private.touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['profiles','courses','materials','tutorials','tutorial_steps','tutorial_progress','assignments','quizzes'] loop
    execute format('create trigger touch_updated_at before update on public.%I for each row execute function private.touch_updated_at()', t);
  end loop;
end $$;

-- Stamp the creator and publish time automatically, so the website cannot fake them.
create or replace function private.stamp_creator()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' and private.uid() is not null then
    new.created_by := private.uid();
  end if;
  if new.status = 'published' and (tg_op = 'INSERT' or old.status is distinct from 'published') then
    new.published_at := now();
  elsif new.status = 'draft' then
    new.published_at := null;
  end if;
  return new;
end $$;
do $$
declare t text;
begin
  foreach t in array array['tutorials','assignments','quizzes'] loop
    execute format('create trigger stamp_creator before insert or update on public.%I for each row execute function private.stamp_creator()', t);
  end loop;
end $$;

create or replace function private.stamp_marker()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if private.uid() is not null then new.marked_by := private.uid(); end if;
  new.marked_at := now();
  return new;
end $$;
create trigger stamp_marker before insert or update on public.marks for each row execute function private.stamp_marker();

-- Students can only submit for themselves; the time is set by the server.
create or replace function private.stamp_student_work()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if private.uid() is not null and private.my_role() = 'student' then
    new.student_id := private.uid();
  end if;
  if tg_table_name = 'submissions' then new.submitted_at := now(); end if;
  if tg_table_name = 'tutorial_responses' then new.submitted_at := now(); end if;
  return new;
end $$;
create trigger stamp_student_work before insert on public.submissions for each row execute function private.stamp_student_work();
create trigger stamp_student_work before insert on public.tutorial_responses for each row execute function private.stamp_student_work();

-- People can update a few things on their own profile, never their role, email, student ID or lock.
create or replace function private.guard_profile_update()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if private.uid() is not null and not private.is_admin() then
    if new.role is distinct from old.role or new.email is distinct from old.email
       or new.student_number is distinct from old.student_number or new.is_active is distinct from old.is_active
       or new.locked_until is distinct from old.locked_until or new.full_name is distinct from old.full_name
       or new.created_by is distinct from old.created_by or new.created_at is distinct from old.created_at
       or (new.must_change_password = true and old.must_change_password = false) then
      raise exception 'Only an administrator can change that.' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
create trigger guard_profile_update before update on public.profiles for each row execute function private.guard_profile_update();

-- ---------- 4. Audit trail (who did what, when) ----------
create or replace function private.audit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  r jsonb; o jsonb; d jsonb := '{}'::jsonb; k text; actor uuid;
begin
  actor := private.uid();
  if tg_op = 'DELETE' then
    r := to_jsonb(old); d := jsonb_build_object('removed', r);
  elsif tg_op = 'INSERT' then
    r := to_jsonb(new); d := jsonb_build_object('added', r);
  else
    r := to_jsonb(new); o := to_jsonb(old);
    for k in select jsonb_object_keys(r) loop
      if k <> 'updated_at' and (r -> k) is distinct from (o -> k) then
        d := d || jsonb_build_object(k, jsonb_build_object('from', o -> k, 'to', r -> k));
      end if;
    end loop;
    if d = '{}'::jsonb then return null; end if;
  end if;
  insert into public.audit_log (actor_id, action, target_table, target_id, details)
  values (case when exists (select 1 from public.profiles where id = actor) then actor end,
          lower(tg_op), tg_table_name,
          coalesce(r ->> 'id', concat_ws(':', r ->> 'course_id', r ->> 'assignment_id', r ->> 'quiz_id', r ->> 'student_id', r ->> 'instructor_id')),
          d);
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['profiles','courses','course_instructors','enrolments','materials','tutorials','assignments','marks','quizzes','quiz_answer_keys','quiz_retakes'] loop
    execute format('create trigger audit after insert or update or delete on public.%I for each row execute function private.audit()', t);
  end loop;
end $$;

-- ---------- 8. Security rules, table by table ----------
-- profiles
create policy "see own, tutors see their students, students see their tutors, admin sees all"
  on public.profiles for select to eduflex_app
  using (id = private.uid() or private.is_admin() or private.teaches_student(id) or private.is_my_tutor(id));
create policy "update own profile (limited) or admin" on public.profiles for update to eduflex_app
  using (id = private.uid() or private.is_admin())
  with check (id = private.uid() or private.is_admin());
create policy "admin adds profiles" on public.profiles for insert to eduflex_app with check (private.is_admin());
create policy "admin removes profiles" on public.profiles for delete to eduflex_app using (private.is_admin());

-- login_attempts and audit_log: admin can read; only the server writes
create policy "admin reads login attempts" on public.login_attempts for select to eduflex_app using (private.is_admin());
create policy "admin reads audit log" on public.audit_log for select to eduflex_app using (private.is_admin());

-- courses
create policy "see courses you teach or are enrolled in" on public.courses for select to eduflex_app
  using (private.can_view_course(id));
create policy "admin adds courses" on public.courses for insert to eduflex_app with check (private.is_admin());
create policy "admin edits courses" on public.courses for update to eduflex_app using (private.is_admin()) with check (private.is_admin());
create policy "admin removes courses" on public.courses for delete to eduflex_app using (private.is_admin());

-- course_instructors
create policy "see tutors of your courses" on public.course_instructors for select to eduflex_app
  using (private.can_view_course(course_id));
create policy "admin assigns tutors" on public.course_instructors for insert to eduflex_app with check (private.is_admin());
create policy "admin changes tutors" on public.course_instructors for update to eduflex_app using (private.is_admin()) with check (private.is_admin());
create policy "admin removes tutors" on public.course_instructors for delete to eduflex_app using (private.is_admin());

-- enrolments
create policy "students see own enrolments, staff see class list" on public.enrolments for select to eduflex_app
  using (student_id = private.uid() or private.is_staff(course_id));
create policy "admin enrols" on public.enrolments for insert to eduflex_app with check (private.is_admin());
create policy "admin changes enrolments" on public.enrolments for update to eduflex_app using (private.is_admin()) with check (private.is_admin());
create policy "admin removes enrolments" on public.enrolments for delete to eduflex_app using (private.is_admin());

-- enrolment_imports
create policy "admin reads import history" on public.enrolment_imports for select to eduflex_app using (private.is_admin());
create policy "admin records imports" on public.enrolment_imports for insert to eduflex_app with check (private.is_admin());

-- materials
create policy "staff see all materials, students see published" on public.materials for select to eduflex_app
  using (private.is_staff(course_id) or (is_published and private.enrolled_in(course_id)));
create policy "staff add materials" on public.materials for insert to eduflex_app with check (private.is_staff(course_id));
create policy "staff edit materials" on public.materials for update to eduflex_app using (private.is_staff(course_id)) with check (private.is_staff(course_id));
create policy "staff remove materials" on public.materials for delete to eduflex_app using (private.is_staff(course_id));

-- tutorials
create policy "staff see all tutorials, students see published" on public.tutorials for select to eduflex_app
  using (private.is_staff(course_id) or (status = 'published' and private.enrolled_in(course_id)));
create policy "staff add tutorials" on public.tutorials for insert to eduflex_app with check (private.is_staff(course_id));
create policy "staff edit tutorials" on public.tutorials for update to eduflex_app using (private.is_staff(course_id)) with check (private.is_staff(course_id));
create policy "staff remove tutorials" on public.tutorials for delete to eduflex_app using (private.is_staff(course_id));

-- tutorial_steps
create policy "see steps of tutorials you can see" on public.tutorial_steps for select to eduflex_app
  using (private.can_see_tutorial(tutorial_id));
create policy "staff add steps" on public.tutorial_steps for insert to eduflex_app with check (private.is_staff(private.tutorial_course(tutorial_id)));
create policy "staff edit steps" on public.tutorial_steps for update to eduflex_app
  using (private.is_staff(private.tutorial_course(tutorial_id))) with check (private.is_staff(private.tutorial_course(tutorial_id)));
create policy "staff remove steps" on public.tutorial_steps for delete to eduflex_app using (private.is_staff(private.tutorial_course(tutorial_id)));

-- tutorial_progress
create policy "see own progress, staff see class progress" on public.tutorial_progress for select to eduflex_app
  using (student_id = private.uid() or private.is_staff(private.tutorial_course(tutorial_id)));
create policy "students save own progress" on public.tutorial_progress for insert to eduflex_app
  with check (student_id = private.uid() and private.can_see_tutorial(tutorial_id));
create policy "students update own progress" on public.tutorial_progress for update to eduflex_app
  using (student_id = private.uid()) with check (student_id = private.uid() and private.can_see_tutorial(tutorial_id));
create policy "admin clears progress" on public.tutorial_progress for delete to eduflex_app using (private.is_admin());

-- tutorial_responses (kept as a timestamped history, never edited)
create policy "see own answers, staff see class answers" on public.tutorial_responses for select to eduflex_app
  using (student_id = private.uid() or private.is_staff(private.tutorial_course(private.step_tutorial(step_id))));
create policy "students answer activities" on public.tutorial_responses for insert to eduflex_app
  with check (student_id = private.uid() and private.enrolled_in(private.tutorial_course(private.step_tutorial(step_id)))
              and private.can_see_tutorial(private.step_tutorial(step_id)));
create policy "admin removes answers" on public.tutorial_responses for delete to eduflex_app using (private.is_admin());

-- assignments
create policy "staff see all assignments, students see published" on public.assignments for select to eduflex_app
  using (private.is_staff(course_id) or (status = 'published' and private.enrolled_in(course_id)));
create policy "staff add assignments" on public.assignments for insert to eduflex_app with check (private.is_staff(course_id));
create policy "staff edit assignments" on public.assignments for update to eduflex_app using (private.is_staff(course_id)) with check (private.is_staff(course_id));
create policy "staff remove assignments" on public.assignments for delete to eduflex_app using (private.is_staff(course_id));

-- submissions (every link kept; newest counts)
create policy "see own submissions, staff see class submissions" on public.submissions for select to eduflex_app
  using (student_id = private.uid() or private.is_staff(private.assignment_course(assignment_id)));
create policy "students submit links" on public.submissions for insert to eduflex_app
  with check (student_id = private.uid() and private.enrolled_in(private.assignment_course(assignment_id))
              and private.can_see_assignment(assignment_id));
create policy "admin removes submissions" on public.submissions for delete to eduflex_app using (private.is_admin());

-- marks
create policy "staff see marks, students see own released marks" on public.marks for select to eduflex_app
  using (private.is_staff(private.assignment_course(assignment_id)) or (student_id = private.uid() and released));
create policy "staff add marks" on public.marks for insert to eduflex_app with check (private.is_staff(private.assignment_course(assignment_id)));
create policy "staff edit marks" on public.marks for update to eduflex_app
  using (private.is_staff(private.assignment_course(assignment_id))) with check (private.is_staff(private.assignment_course(assignment_id)));
create policy "staff remove marks" on public.marks for delete to eduflex_app using (private.is_staff(private.assignment_course(assignment_id)));

-- quizzes
create policy "staff see all quizzes, students see published" on public.quizzes for select to eduflex_app
  using (private.is_staff(course_id) or (status = 'published' and private.enrolled_in(course_id)));
create policy "staff add quizzes" on public.quizzes for insert to eduflex_app with check (private.is_staff(course_id));
create policy "staff edit quizzes" on public.quizzes for update to eduflex_app using (private.is_staff(course_id)) with check (private.is_staff(course_id));
create policy "staff remove quizzes" on public.quizzes for delete to eduflex_app using (private.is_staff(course_id));

-- quiz_questions and quiz_options (students see them only once the quiz opens)
create policy "see questions of open quizzes" on public.quiz_questions for select to eduflex_app
  using (private.can_see_quiz_questions(quiz_id));
create policy "staff add questions" on public.quiz_questions for insert to eduflex_app with check (private.is_staff(private.quiz_course(quiz_id)));
create policy "staff edit questions" on public.quiz_questions for update to eduflex_app
  using (private.is_staff(private.quiz_course(quiz_id))) with check (private.is_staff(private.quiz_course(quiz_id)));
create policy "staff remove questions" on public.quiz_questions for delete to eduflex_app using (private.is_staff(private.quiz_course(quiz_id)));

create policy "see options of open quizzes" on public.quiz_options for select to eduflex_app
  using (private.can_see_quiz_questions(private.question_quiz(question_id)));
create policy "staff add options" on public.quiz_options for insert to eduflex_app with check (private.is_staff(private.quiz_course(private.question_quiz(question_id))));
create policy "staff edit options" on public.quiz_options for update to eduflex_app
  using (private.is_staff(private.quiz_course(private.question_quiz(question_id))))
  with check (private.is_staff(private.quiz_course(private.question_quiz(question_id))));
create policy "staff remove options" on public.quiz_options for delete to eduflex_app using (private.is_staff(private.quiz_course(private.question_quiz(question_id))));

-- quiz_answer_keys: staff only, students never
create policy "staff see answer keys" on public.quiz_answer_keys for select to eduflex_app
  using (private.is_staff(private.quiz_course(private.question_quiz(question_id))));
create policy "staff set answer keys" on public.quiz_answer_keys for insert to eduflex_app with check (private.is_staff(private.quiz_course(private.question_quiz(question_id))));
create policy "staff change answer keys" on public.quiz_answer_keys for update to eduflex_app
  using (private.is_staff(private.quiz_course(private.question_quiz(question_id))))
  with check (private.is_staff(private.quiz_course(private.question_quiz(question_id))));
create policy "staff remove answer keys" on public.quiz_answer_keys for delete to eduflex_app using (private.is_staff(private.quiz_course(private.question_quiz(question_id))));

-- quiz_attempts and answers: read only from the website; starting and marking happen in server functions (step 8)
create policy "see own attempts, staff see class attempts" on public.quiz_attempts for select to eduflex_app
  using (student_id = private.uid() or private.is_staff(private.quiz_course(quiz_id)));
create policy "admin removes attempts" on public.quiz_attempts for delete to eduflex_app using (private.is_admin());
create policy "see own attempt answers, staff see class answers" on public.quiz_attempt_answers for select to eduflex_app
  using (private.attempt_owner_or_staff(attempt_id));

-- quiz_retakes
create policy "see own retakes, staff see class retakes" on public.quiz_retakes for select to eduflex_app
  using (student_id = private.uid() or private.is_staff(private.quiz_course(quiz_id)));
create policy "staff allow retakes" on public.quiz_retakes for insert to eduflex_app with check (private.is_staff(private.quiz_course(quiz_id)));
create policy "staff remove retakes" on public.quiz_retakes for delete to eduflex_app using (private.is_staff(private.quiz_course(quiz_id)));


-- ---------- Table permissions for the website role (the rules above then filter the rows) ----------
grant select, insert, update, delete on all tables in schema public to eduflex_app;
grant usage on all sequences in schema public to eduflex_app;
-- Login secrets, sessions and the login log are handled only by the server's own sign-in code.
revoke all on public.user_credentials, public.sessions from eduflex_app;
revoke insert, update, delete on public.login_attempts, public.audit_log from eduflex_app;

-- Trigger-only functions must not be callable on their own.
revoke execute on function private.touch_updated_at, private.stamp_creator, private.stamp_marker, private.stamp_student_work,
  private.guard_profile_update, private.audit from public, eduflex_app;
-- Helper checks: the website role may use them inside the rules.
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'private' and p.prorettype <> 'trigger'::regtype loop
    execute format('grant execute on function %s to eduflex_app', f.sig);
  end loop;
end $$;
