-- EduFlex step 3: the admin makes every tutor and student account and chooses the first password.
-- Passwords are stored only as bcrypt hashes. People can change their own password later (optional).

-- Accounts the admin makes don't have to change their password at first sign-in.
alter table public.profiles alter column must_change_password set default false;

-- Add one person. Returns 'added' or 'skipped' with a plain reason, so a big CSV import keeps going.
create or replace function private.admin_create_account(p_name text, p_email text, p_role public.user_role,
                                                        p_student_number text, p_password text)
returns table (status text, message text, user_id uuid)
language plpgsql security definer set search_path = '' as $$
declare
  e text := lower(trim(coalesce(p_email, '')));
  n text := trim(coalesce(p_name, ''));
  sn text := nullif(trim(coalesce(p_student_number, '')), '');
  uid uuid;
begin
  if not private.is_admin() then
    raise exception 'Only an administrator can add people.' using errcode = '42501';
  end if;
  if n = '' then return query select 'skipped', 'The name is missing.', null::uuid; return; end if;
  if length(n) > 120 then return query select 'skipped', 'The name is too long.', null::uuid; return; end if;
  if e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(e) > 200 then
    return query select 'skipped', 'The email address doesn''t look right.', null::uuid; return;
  end if;
  if p_role is null or p_role = 'admin' then
    return query select 'skipped', 'The role must be student or tutor.', null::uuid; return;
  end if;
  if p_role <> 'student' then sn := null; end if;
  if p_password is null or length(p_password) < 12 or p_password !~ '[A-Za-z]' or p_password !~ '[0-9]' then
    return query select 'skipped', 'The password needs at least 12 characters, with a letter and a number.', null::uuid; return;
  end if;
  if exists (select 1 from public.profiles where email = e) then
    return query select 'skipped', 'Someone already uses this email.', null::uuid; return;
  end if;
  if sn is not null and exists (select 1 from public.profiles where student_number = sn) then
    return query select 'skipped', 'Someone already has this student number.', null::uuid; return;
  end if;
  begin
    insert into public.profiles (full_name, email, role, student_number, must_change_password, created_by)
    values (n, e, p_role, sn, false, private.uid())
    returning id into uid;
    insert into public.user_credentials (user_id, password_hash)
    values (uid, public.crypt(p_password, public.gen_salt('bf', 10)));
  exception when unique_violation then
    return query select 'skipped', 'Someone already uses this email or student number.', null::uuid; return;
  end;
  return query select 'added', 'Added.', uid;
end $$;

-- Give someone a new password (for example when they forget theirs). Signs them out everywhere.
create or replace function private.admin_set_password(p_user uuid, p_password text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  e text;
begin
  if not private.is_admin() then
    raise exception 'Only an administrator can do that.' using errcode = '42501';
  end if;
  if p_user = private.uid() then
    raise exception 'Use Change password for your own account.' using errcode = '42501';
  end if;
  select email into e from public.profiles where id = p_user;
  if e is null then raise exception 'That account doesn''t exist.'; end if;
  return private.set_password(e, p_password, false);
end $$;

-- Unlock an account that was locked after too many wrong passwords.
create or replace function private.admin_unlock(p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  e text;
begin
  if not private.is_admin() then
    raise exception 'Only an administrator can do that.' using errcode = '42501';
  end if;
  update public.profiles set locked_until = null where id = p_user returning email into e;
  if e is null then raise exception 'That account doesn''t exist.'; end if;
  insert into public.login_attempts (email, succeeded, kind) values (e, true, 'admin_unlock');
end $$;

-- When an account is switched off, its role changes or its email changes, sign it out everywhere.
create or replace function private.end_sessions_on_change()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (old.is_active and not new.is_active) or new.role is distinct from old.role or new.email is distinct from old.email then
    update public.sessions set revoked_at = now() where user_id = new.id and revoked_at is null;
  end if;
  return null;
end $$;
create trigger end_sessions_on_change after update on public.profiles
  for each row execute function private.end_sessions_on_change();

-- Only the server can use these (it checks the admin first).
revoke execute on function private.admin_create_account, private.admin_set_password, private.admin_unlock,
  private.end_sessions_on_change from public, eduflex_app;
