-- Step 7: releasing marks to students should not change who marked the work or when.
-- The marker and time are stamped when a mark is first given or when the mark or feedback changes.
create or replace function private.stamp_marker()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.mark is not distinct from old.mark and new.feedback is not distinct from old.feedback then
    new.marked_by := old.marked_by;
    new.marked_at := old.marked_at;
    return new;
  end if;
  if private.uid() is not null then new.marked_by := private.uid(); end if;
  new.marked_at := now();
  return new;
end $$;
