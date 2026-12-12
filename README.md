# EduFlex (version 1.0.0)

EduFlex is the ICT301 Group 3 learning site. Students and tutors use the learning site; the school's administrator uses a separate admin panel with its own sign-in.

- Learning site: https://eduflex-ict-301.vercel.app
- Admin panel: https://eduflex-ict-301.vercel.app/admin/
- Help page: https://eduflex-ict-301.vercel.app/help.html

## What it does

- **Admin panel:** add students and tutors (one at a time or from a CSV file), choose their first passwords, unlock or switch off accounts, create courses, put tutors and students in classes, upload course materials. Admins also need a 6-digit code from an authenticator app.
- **Tutorials:** step-by-step lessons (read or watch) and activities (students type an answer). Students' place and answers are saved; tutors see progress for the whole class.
- **Assignments:** students hand in a link (Google Drive, OneDrive or GitHub). The newest link counts and late ones are flagged. Tutors mark, write feedback and release marks when ready.
- **Quizzes:** multiple choice with open and close times and an optional timer. Answers save as students go; time running out hands the quiz in. One try, tutors can allow another and the best try counts. Right answers show after the quiz closes.
- **Gradebook:** every mark in a course, downloadable as a CSV file. Students see "My grades".

## Test accounts (made-up people)

| Who | Email | Where to sign in |
|---|---|---|
| Administrator | admin@eduflex.test | /admin/ |
| Tutor (Daniel Reyes) | tutor@eduflex.test | / |
| Student (Sara Ahmed) | student@eduflex.test | / |

Passwords are not stored in this file. To set one, open the Neon SQL editor for the EduFlex database and run:

```sql
select private.set_password('student@eduflex.test', 'choose-a-password-here');
```

## Showing EduFlex to the client and tutor (about 10 minutes)

Before the meeting: set the three test passwords, sign in once as each person, and set up the admin's authenticator code. Use two browser windows (one normal, one private) so you can be the tutor and the student at the same time.

1. **Sign-in page (1 min).** Show the simple sign-in, the Show password button, the "See how it works" help link, and that nobody can make their own account.
2. **Admin panel (2 min).** Sign in at /admin/ with the code. Show People (add one person, choose a first password), Courses, and putting a student in a class. Point out that the admin panel is a different site section with stricter sign-in.
3. **Student home (1 min).** Sign in as the student. Show "what's next": tutorials, assignments due and open quizzes in one list.
4. **Tutorial (1 min).** Open "Your first web page" in Web Design Basics. Go step by step and answer the activity.
5. **Quiz (2 min).** Open "HTML basics check". Show the clear start screen, the timer, answers saving, then finish and see the score.
6. **Assignment (1 min).** Hand in a link for "About me page". Then, as the tutor, open the marking page, give a mark and feedback, and release it.
7. **Gradebook (1 min).** As the tutor, open the gradebook, show the quiz score and assignment mark, and download the CSV. As the student, show My grades.
8. **Phone (1 min).** Open the site on a phone to show it fits small screens.

The Web Design Basics (DEMO101) course comes from `db/demo/demo-content.sql`. It is only in the live database if it has been loaded there.

## How it is built

- **Pages:** plain HTML, CSS and JavaScript in `public/` (learning site) and `public/admin/` (admin panel). Shared code is in `public/assets/`.
- **Server:** one Vercel function, `api/index.js`, which uses `lib/api.js` for every `/api/...` request.
- **Database:** Neon Postgres (free plan). Tables and rules are in `db/migrations/`, which run in order during every deploy (`scripts/migrate.js`). Row-level security means each person can only read what they are allowed to, even if the website code had a mistake.
- **Files:** Vercel Blob storage for uploaded course materials.
- **Passwords:** stored only as bcrypt hashes. Sign-in cookies are signed and expire. 5 wrong passwords lock an account for 15 minutes.
- **Security headers:** set in `vercel.json` (Content-Security-Policy, no framing, no camera or microphone access).

## Tests

Run from a folder that has `@electric-sql/pglite`, `jsdom` and `pg` installed, with the app copied to `./app`:

- `node e2e.mjs`: the whole site through the real API (336 checks)
- `node test-rules.mjs`: database security rules (51 checks)
- `node ui-test.mjs`: the pages in a simulated browser (124 checks)
- `node demo-test.mjs`: the demo course script (14 checks)

## Limits to know about

- Free plans: Neon sleeps when unused, so the first page after a quiet spell can take a few seconds.
- No email is sent by EduFlex. Password resets are done by the administrator.
- Assignments are handed in as links, not uploaded files.
