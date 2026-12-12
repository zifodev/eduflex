-- EduFlex (Neon on Vercel) step 2: sign-in checks, password tools and the three test accounts.
-- Passwords are stored only as bcrypt hashes. Nothing here ever stores or shows a real password.

-- Check an email and password. Applies the lockout: 5 wrong passwords within 15 minutes locks the
-- account for 15 minutes (FR-05). Returns one row saying what happened.
create or replace function private.check_password(p_email text, p_password text, p_ip text, p_agent text)
returns table (result text, user_id uuid, role public.user_role, must_change_password boolean, totp_enabled boolean)
language plpgsql security definer set search_path = '' as $$
declare
  e text := lower(trim(p_email));
  p public.profiles%rowtype;
  c public.user_credentials%rowtype;
  ok boolean;
  fails integer;
  since timestamptz;
begin
  select * into p from public.profiles where email = e;
  if found then
    select * into c from public.user_credentials where user_credentials.user_id = p.id;
  end if;

  if p.id is not null and p.locked_until is not null and p.locked_until > now() then
    insert into public.login_attempts (email, succeeded, ip_address, user_agent) values (e, false, p_ip, p_agent);
    return query select 'locked'::text, null::uuid, null::public.user_role, null::boolean, null::boolean;
    return;
  end if;

  if c.password_hash is not null then
    ok := c.password_hash = public.crypt(p_password, c.password_hash);
  else
    -- Same amount of work for unknown emails, so the response time gives nothing away.
    perform public.crypt(p_password, '$2a$10$abcdefghijklmnopqrstuuJ3E6m0sQ2D5bq1dFQGkOV1u0ZzZ3e9S');
    ok := false;
  end if;

  insert into public.login_attempts (email, succeeded, ip_address, user_agent) values (e, ok, p_ip, p_agent);

  if not ok then
    select coalesce(max(attempted_at), '-infinity') into since from public.login_attempts
      where email = e and (succeeded or kind = 'admin_unlock');
    select count(*) into fails from public.login_attempts
      where email = e and not succeeded and kind = 'sign_in'
        and attempted_at > greatest(since, now() - interval '15 minutes');
    if p.id is not null and fails >= 5 then
      update public.profiles set locked_until = now() + interval '15 minutes' where id = p.id;
      return query select 'locked'::text, null::uuid, null::public.user_role, null::boolean, null::boolean;
      return;
    end if;
    return query select 'wrong'::text, null::uuid, null::public.user_role, null::boolean, null::boolean;
    return;
  end if;

  if not p.is_active then
    return query select 'inactive'::text, null::uuid, null::public.user_role, null::boolean, null::boolean;
    return;
  end if;

  return query select 'ok'::text, p.id, p.role, p.must_change_password, c.totp_enabled;
end $$;

-- Set a password. Used by the admin panel, by "change my password", and by you in the Neon SQL editor
-- to give the test accounts their first password:
--   select private.set_password('admin@eduflex.test', 'your own password here');
create or replace function private.set_password(p_email text, p_password text, p_must_change boolean default false)
returns text language plpgsql security definer set search_path = '' as $$
declare
  uid uuid;
begin
  if p_password is null or length(p_password) < 12 or p_password !~ '[A-Za-z]' or p_password !~ '[0-9]' then
    raise exception 'Passwords need at least 12 characters, with at least one letter and one number.';
  end if;
  select id into uid from public.profiles where email = lower(trim(p_email));
  if uid is null then
    raise exception 'No EduFlex account uses that email.';
  end if;
  insert into public.user_credentials (user_id, password_hash, password_changed_at)
  values (uid, public.crypt(p_password, public.gen_salt('bf', 10)), now())
  on conflict (user_id) do update set password_hash = excluded.password_hash, password_changed_at = now();
  update public.profiles set must_change_password = p_must_change, locked_until = null where id = uid;
  insert into public.login_attempts (email, succeeded, kind) values (lower(trim(p_email)), true, 'admin_unlock');
  -- Signing everyone out of that account when the password changes.
  update public.sessions set revoked_at = now() where user_id = uid and revoked_at is null;
  return 'Password set for ' || lower(trim(p_email)) || '.';
end $$;

-- Make an account with a random password nobody knows. A real password is set afterwards.
create or replace function private.create_login(p_email text, p_name text, p_role public.user_role, p_student_number text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  uid uuid;
begin
  insert into public.profiles (full_name, email, role, student_number)
  values (p_name, lower(trim(p_email)), p_role, p_student_number)
  on conflict (email) do update set full_name = excluded.full_name
  returning id into uid;
  insert into public.user_credentials (user_id, password_hash)
  values (uid, public.crypt(encode(public.gen_random_bytes(32), 'hex'), public.gen_salt('bf', 10)))
  on conflict (user_id) do nothing;
  return uid;
end $$;

revoke execute on function private.check_password, private.set_password, private.create_login from public, eduflex_app;

-- ===== Test data (made up) =====
do $$
declare
  admin_id uuid; tutor_id uuid; student_id uuid; course uuid;
begin
  admin_id := private.create_login('admin@eduflex.test', 'EduFlex Admin', 'admin');
  tutor_id := private.create_login('tutor@eduflex.test', 'Daniel Reyes', 'instructor');
  student_id := private.create_login('student@eduflex.test', 'Sara Ahmed', 'student', '20039999');

  insert into public.courses (code, name, trimester, description, created_by)
  values ('EDU101', 'Getting Started with EduFlex', 'T1 2027',
          'A short practice course to try EduFlex: materials, tutorials, assignments and quizzes.', admin_id)
  on conflict (code, trimester) do update set name = excluded.name
  returning id into course;

  insert into public.course_instructors (course_id, instructor_id, assigned_by) values (course, tutor_id, admin_id)
  on conflict do nothing;
  insert into public.enrolments (course_id, student_id, enrolled_by) values (course, student_id, admin_id)
  on conflict do nothing;
end $$;
