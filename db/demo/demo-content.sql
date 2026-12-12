-- EduFlex demo course: sample work for showing EduFlex to the client and tutor.
-- Made-up content only. Uses the starter test accounts (tutor@eduflex.test, student@eduflex.test).
-- Safe to run more than once: it does nothing if the DEMO101 course already exists.
-- To remove it later: delete from public.courses where code = 'DEMO101' and trimester = 'T1 2027';
do $$
declare
  admin_id uuid; tutor_id uuid; student_id uuid; c uuid; t uuid; z uuid; qq uuid; o uuid;
begin
  if exists (select 1 from public.courses where code = 'DEMO101' and trimester = 'T1 2027') then
    raise notice 'DEMO101 already exists, nothing added';
    return;
  end if;
  select id into admin_id from public.profiles where email = 'admin@eduflex.test';
  select id into tutor_id from public.profiles where email = 'tutor@eduflex.test';
  select id into student_id from public.profiles where email = 'student@eduflex.test';
  if tutor_id is null or student_id is null then
    raise notice 'Test tutor or student account missing, nothing added';
    return;
  end if;

  insert into public.courses (code, name, trimester, description, created_by)
  values ('DEMO101', 'Web Design Basics', 'T1 2027',
          'A sample course for demos: two tutorials, two assignments and a quiz about building simple, accessible web pages.', admin_id)
  returning id into c;
  insert into public.course_instructors (course_id, instructor_id, assigned_by) values (c, tutor_id, admin_id);
  insert into public.enrolments (course_id, student_id, enrolled_by) values (c, student_id, admin_id);

  -- Tutorial 1
  insert into public.tutorials (course_id, title, summary, week_number, status, published_at, created_by)
  values (c, 'Your first web page', 'What HTML is and how a page is put together.', 1, 'published', now(), tutor_id)
  returning id into t;
  insert into public.tutorial_steps (tutorial_id, position, step_type, title, content, activity_prompt) values
    (t, 1, 'lesson', 'What is HTML?', 'HTML is the language that tells a browser what is on a page: headings, paragraphs, pictures and links. Each part sits inside a tag, such as <h1> for the main heading and <p> for a paragraph.', null),
    (t, 2, 'lesson', 'The shape of a page', 'Every page has a <head> with its title and a <body> with what people see. Keep one main heading per page and use smaller headings (h2, h3) for sections, so screen readers can jump around easily.', null),
    (t, 3, 'activity', 'Your turn', 'Think of a page about yourself.', 'Write the main heading and two section headings you would use for a page about yourself.');

  -- Tutorial 2
  insert into public.tutorials (course_id, title, summary, week_number, status, published_at, created_by)
  values (c, 'Making pages easy for everyone', 'Simple habits that make a page work for every visitor.', 2, 'published', now(), tutor_id)
  returning id into t;
  insert into public.tutorial_steps (tutorial_id, position, step_type, title, content, activity_prompt) values
    (t, 1, 'lesson', 'Why accessibility matters', 'About one in five Australians lives with a disability. A page that works with a keyboard, has clear text and describes its pictures works better for everyone, on any device.', null),
    (t, 2, 'lesson', 'Three quick wins', '1. Give every picture short alt text that says what it shows. 2. Make link text say where it goes, not "click here". 3. Keep enough contrast between text and background.', null),
    (t, 3, 'activity', 'Spot the problem', 'Look at a website you use often.', 'Name one thing on that site that could be hard for someone to use, and how you would fix it.');

  -- Assignments
  insert into public.assignments (course_id, title, brief, total_points, due_at, status, published_at, created_by) values
    (c, 'About me page', 'Build a one-page site about yourself with a main heading, two sections, one picture with alt text and one link. Put it in a Google Drive folder or GitHub and hand in the link.', 20,
     date_trunc('day', now() + interval '7 days') + interval '13 hours', 'published', now(), tutor_id),
    (c, 'Accessibility check', 'Pick any public website and write half a page on three things it does well or badly for accessibility. Hand in a link to your document.', 10,
     date_trunc('day', now() + interval '14 days') + interval '13 hours', 'published', now(), tutor_id);

  -- Quiz, open now for two weeks, 10 minutes
  insert into public.quizzes (course_id, title, instructions, opens_at, closes_at, time_limit_minutes, status, published_at, created_by)
  values (c, 'HTML basics check', 'Five quick questions on the first two tutorials. Pick one answer for each.',
          now() - interval '1 hour', now() + interval '14 days', 10, 'published', now(), tutor_id)
  returning id into z;
  insert into public.quiz_questions (quiz_id, position, prompt) values (z, 1, 'Which tag holds the main heading of a page?') returning id into qq;
  insert into public.quiz_options (question_id, position, option_text) values (qq, 1, '<h1>') returning id into o;
  insert into public.quiz_answer_keys (question_id, correct_option_id) values (qq, o);
  insert into public.quiz_options (question_id, position, option_text) values (qq, 2, '<p>') returning id into o;
  insert into public.quiz_options (question_id, position, option_text) values (qq, 3, '<head>') returning id into o;
  insert into public.quiz_options (question_id, position, option_text) values (qq, 4, '<title>') returning id into o;
  insert into public.quiz_questions (quiz_id, position, prompt) values (z, 2, 'Where does the page title that shows in the browser tab go?') returning id into qq;
  insert into public.quiz_options (question_id, position, option_text) values (qq, 1, 'In the <body>') returning id into o;
  insert into public.quiz_options (question_id, position, option_text) values (qq, 2, 'In the <head>') returning id into o;
  insert into public.quiz_answer_keys (question_id, correct_option_id) values (qq, o);
  insert into public.quiz_options (question_id, position, option_text) values (qq, 3, 'In an <h1>') returning id into o;
  insert into public.quiz_options (question_id, position, option_text) values (qq, 4, 'In the footer') returning id into o;
  insert into public.quiz_questions (quiz_id, position, prompt) values (z, 3, 'What should alt text on a picture do?') returning id into qq;
  insert into public.quiz_options (question_id, position, option_text) values (qq, 1, 'Say what the picture shows') returning id into o;
  insert into public.quiz_answer_keys (question_id, correct_option_id) values (qq, o);
  insert into public.quiz_options (question_id, position, option_text) values (qq, 2, 'Repeat the file name') returning id into o;
  insert into public.quiz_options (question_id, position, option_text) values (qq, 3, 'Say "image"') returning id into o;
  insert into public.quiz_options (question_id, position, option_text) values (qq, 4, 'Be left empty every time') returning id into o;
  insert into public.quiz_questions (quiz_id, position, prompt) values (z, 4, 'Which link text is best?') returning id into qq;
  insert into public.quiz_options (question_id, position, option_text) values (qq, 1, 'Click here') returning id into o;
  insert into public.quiz_options (question_id, position, option_text) values (qq, 2, 'Read more') returning id into o;
  insert into public.quiz_options (question_id, position, option_text) values (qq, 3, 'Read the 2027 timetable') returning id into o;
  insert into public.quiz_answer_keys (question_id, correct_option_id) values (qq, o);
  insert into public.quiz_options (question_id, position, option_text) values (qq, 4, 'Link') returning id into o;
  insert into public.quiz_questions (quiz_id, position, prompt) values (z, 5, 'Why use h2 and h3 headings for sections?') returning id into qq;
  insert into public.quiz_options (question_id, position, option_text) values (qq, 1, 'They make text bigger') returning id into o;
  insert into public.quiz_options (question_id, position, option_text) values (qq, 2, 'Screen readers can jump between sections') returning id into o;
  insert into public.quiz_answer_keys (question_id, correct_option_id) values (qq, o);
  insert into public.quiz_options (question_id, position, option_text) values (qq, 3, 'Browsers need at least three headings') returning id into o;
  insert into public.quiz_options (question_id, position, option_text) values (qq, 4, 'They load faster') returning id into o;
end $$;
