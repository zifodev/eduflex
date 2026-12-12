-- Step 11: remembers the starter content that the sample-data tool put into real (non-sample) courses,
-- so "Remove the sample data" can take exactly that content out again. Only the server can see this table.
create table if not exists private.sample_fill (
  kind text not null check (kind in ('tutorial', 'assignment', 'quiz', 'material')),
  id uuid not null,
  primary key (kind, id)
);
