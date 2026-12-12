// Made-up sample data so EduFlex looks full for demos: tutors, students, courses, tutorials, assignments,
// quizzes and class links. Everything here is invented. Sample accounts all end in @sample.eduflex.test and
// sample courses all use the trimester SAMPLE_TRIMESTER, so they can be found (and removed) in one go.

export const SAMPLE_DOMAIN = 'sample.eduflex.test';
export const SAMPLE_TRIMESTER = 'T1 2027 (sample)';

const TUTORS = ['Helen Marsh', 'Daniel Reyes', 'Mei Lin Zhang', 'Arjun Mehta', 'Fatima Al Sayed', 'Tom Obrien'];

const FIRST = ['Sara', 'Priya', 'Liam', 'Noah', 'Amira', 'Kenji', 'Olivia', 'Ravi', 'Mia', 'Omar', 'Chloe', 'Tariq',
  'Isla', 'Jin', 'Zara', 'Ethan', 'Nadia', 'Lucas', 'Aisha', 'Hugo', 'Sofia', 'Dev', 'Ruby', 'Yusuf', 'Ella',
  'Kai', 'Layla', 'Sam', 'Anika', 'Jack', 'Mariam', 'Ben', 'Tanvir', 'Grace', 'Rafi', 'Lena'];
const LAST = ['Ahmed', 'Nair', 'Nguyen', 'Chen', 'Hassan', 'Tanaka', 'Smith', 'Patel', 'Kim', 'Khan', 'Wilson', 'Rahman',
  'Brown', 'Park', 'Ali', 'Jones', 'Sharma', 'Silva', 'Begum', 'Evans', 'Costa', 'Singh', 'Taylor', 'Malik', 'Lee',
  'Murray', 'Hussain', 'Clarke', 'Das', 'Walker', 'Noor', 'Young', 'Islam', 'Hall', 'Chowdhury', 'Weber'];

const slug = s => s.toLowerCase().replace(/[^a-z]+/g, '.').replace(/^\.|\.$/g, '');

export function samplePeople() {
  const tutors = TUTORS.map(name => ({ name, email: `${slug(name)}@${SAMPLE_DOMAIN}`, role: 'tutor' }));
  const students = FIRST.map((f, i) => {
    const name = `${f} ${LAST[(i * 7 + 3) % LAST.length]}`;
    return { name, email: `${slug(name)}${i + 1}@${SAMPLE_DOMAIN}`, role: 'student', student_number: 'SAMPLE' + String(i + 1).padStart(3, '0') };
  });
  return { tutors, students };
}

// One entry per course. "tut" are tutorials (3 steps each), "asg" are assignments (days from today, negative = already due),
// "quiz" has three questions with four answers each (the first answer is the right one).
export const SAMPLE_COURSES = [
  { code: 'ICT106', name: 'Data Communications and Networks', about: 'How data moves: layers, addressing, switching and routing, with simple network design.',
    read: 'https://en.wikipedia.org/wiki/OSI_model',
    tut: [['What is a network?', 'Devices, links and the idea of layers.'], ['IP addresses and subnets', 'How addresses are split into networks.'], ['Switching and routing', 'How data finds its way.']],
    asg: [['Network design brief', 'Design a small office network and explain your choices.', 30, -6], ['Subnetting worksheet', 'Work out the subnets for the table given in class.', 20, 4]],
    quiz: ['Networking basics', [['Which layer of the OSI model handles routing?', ['Network', 'Physical', 'Session', 'Application']], ['What does a switch use to forward frames?', ['MAC addresses', 'Email addresses', 'Domain names', 'Port numbers']], ['What is the loopback IPv4 address?', ['127.0.0.1', '10.0.0.1', '192.168.0.1', '8.8.8.8']]], 9] },
  { code: 'ICT201', name: 'Computer Organisation and Architecture', about: 'What is inside a computer: the CPU, memory, buses and how instructions run.',
    read: 'https://en.wikipedia.org/wiki/Von_Neumann_architecture',
    tut: [['Inside the CPU', 'Registers, the ALU and the control unit.'], ['Memory and caches', 'Why caches make computers faster.'], ['Instructions at work', 'The fetch, decode and execute cycle.']],
    asg: [['Cache lab report', 'Measure how array size changes speed and explain the result.', 25, -3], ['Instruction cycle diagram', 'Draw and explain one instruction moving through the CPU.', 15, 12]],
    quiz: ['CPU and memory check', [['What does the ALU do?', ['Arithmetic and logic', 'Stores files', 'Draws graphics', 'Cools the CPU']], ['Which memory is fastest?', ['Registers', 'Hard disk', 'USB drive', 'Network drive']], ['What is the first step of the cycle?', ['Fetch', 'Execute', 'Store', 'Print']]], 14] },
  { code: 'ICT203', name: 'Human-Computer Interaction', about: 'Designing software people can actually use: usability, accessibility and testing with real users.',
    read: 'https://www.w3.org/WAI/fundamentals/accessibility-intro/',
    tut: [['Know your users', 'Personas and simple user research.'], ['Usability principles', 'Clear, consistent and forgiving design.'], ['Testing with people', 'Running a small usability test.']],
    asg: [['Usability review', 'Review a website you use and list five problems with fixes.', 20, -9], ['Low-fidelity prototype', 'Sketch three screens for a booking app.', 30, 8]],
    quiz: ['Usability quick quiz', [['What is a persona?', ['A made-up but realistic user', 'A login name', 'A colour palette', 'A database table']], ['Good error messages should…', ['Say what went wrong and how to fix it', 'Show an error code only', 'Blame the user', 'Disappear quickly']], ['How many users find most usability problems in a small test?', ['About five', 'About five hundred', 'Exactly one', 'None']]], 17] },
  { code: 'ICT205', name: 'Cyber Security', about: 'Protecting systems and data: common attacks, strong passwords, encryption and safe habits.',
    read: 'https://owasp.org/www-project-top-ten/',
    tut: [['Threats and attackers', 'Who attacks, and why.'], ['Passwords and two-step sign-in', 'Why length beats complexity.'], ['Encryption basics', 'Keeping data private in storage and in transit.']],
    asg: [['Risk register', 'List six risks for a small business and rate them.', 25, -2], ['Phishing awareness poster', 'Make a one-page poster for staff.', 15, 6]],
    quiz: ['Security basics', [['Which password is strongest?', ['A long phrase of random words', 'Password1!', 'Your birthday', 'qwerty']], ['What is phishing?', ['Tricking people into giving details', 'A type of fish', 'A faster network', 'A backup method']], ['HTTPS protects data…', ['In transit', 'Only on the disk', 'Only in memory', 'Never']]], 11] },
  { code: 'ICT272', name: 'Web Design and Development', about: 'Build real web pages with HTML, CSS and JavaScript, and make them work on every device.',
    read: 'https://developer.mozilla.org/en-US/docs/Learn',
    tut: [['Your first web page', 'HTML tags and the shape of a page.'], ['Styling with CSS', 'Colour, spacing and layout.'], ['Making it interactive', 'A first taste of JavaScript.']],
    asg: [['Portfolio page', 'Build a one-page site about yourself.', 20, -5], ['Responsive layout', 'Make your page work well on a phone.', 30, 10]],
    quiz: ['HTML and CSS check', [['Which tag holds the main heading?', ['<h1>', '<p>', '<div>', '<span>']], ['Which CSS property changes text colour?', ['color', 'font-size', 'margin', 'display']], ['What does alt text describe?', ['A picture', 'A link colour', 'A heading size', 'A font']]], 7] },
  { code: 'ICT274', name: 'Electronic Commerce', about: 'How online business works: stores, payments, marketing and keeping customers safe.',
    read: 'https://en.wikipedia.org/wiki/E-commerce',
    tut: [['How online stores work', 'Catalogues, carts and checkouts.'], ['Payments and trust', 'Cards, wallets and fraud basics.'], ['Getting found online', 'Search and social marketing.']],
    asg: [['Store teardown', 'Analyse an online store and suggest three improvements.', 20, -1], ['Marketing plan', 'Plan a four-week launch for a new product.', 30, 15]],
    quiz: ['E-commerce basics', [['What is a shopping cart?', ['A list of items a customer plans to buy', 'A delivery van', 'A payment card', 'A search engine']], ['What does SSL/TLS provide?', ['Encrypted connections', 'Cheaper shipping', 'More followers', 'Faster typing']], ['Conversion rate measures…', ['Visitors who buy', 'Page colours', 'Server speed', 'Staff numbers']]], 19] },
  { code: 'ICT275', name: 'Innovation and Technology Management', about: 'Turning ideas into products: innovation, teams, planning and managing technology change.',
    read: 'https://en.wikipedia.org/wiki/Innovation',
    tut: [['What is innovation?', 'New ideas that create value.'], ['Managing projects', 'Scope, time, cost and risk.'], ['Leading change', 'Helping people adopt new technology.']],
    asg: [['Innovation case study', 'Study a company that changed its industry.', 25, -7], ['Project plan', 'Plan a small technology project with a timeline.', 30, 13]],
    quiz: ['Management concepts', [['What is project scope?', ['What the project will and will not deliver', 'The office size', 'The team name', 'The budget colour']], ['A risk is…', ['Something that might go wrong', 'A finished task', 'A meeting', 'A report']], ['Stakeholders are…', ['People affected by the project', 'Only the managers', 'Only the customers', 'Software tools']]], 21] },
  { code: 'ICT301', name: 'Information Technology Project 1', about: 'A team project: plan, build and present a real system for a client, from requirements to demonstration.',
    read: 'https://en.wikipedia.org/wiki/Software_development_process',
    tut: [['Understanding the client', 'Interviews and requirements.'], ['Planning the build', 'Tasks, roles and timelines.'], ['Testing and handover', 'Checking your work and presenting it.']],
    asg: [['Requirements report', 'Write up what the client needs, in plain language.', 20, -4], ['Prototype demonstration', 'Present a working prototype to your tutor.', 40, 18]],
    quiz: ['Project methods quiz', [['What is a requirement?', ['Something the system must do', 'A team member', 'A colour', 'A holiday']], ['Why test early?', ['Problems are cheaper to fix', 'It is more fun', 'It skips planning', 'It hides bugs']], ['A sprint is…', ['A short, fixed block of work', 'A type of bug', 'A report', 'A server']]], 23] },
  { code: 'ICT371', name: 'Artificial Intelligence', about: 'How machines learn: search, classification and knowledge-based systems, with hands-on projects.',
    read: 'https://en.wikipedia.org/wiki/Machine_learning',
    tut: [['What is AI?', 'Intelligent behaviour from computers.'], ['Learning from data', 'Training and testing a classifier.'], ['Measuring results', 'Accuracy, precision and recall.']],
    asg: [['Classifier comparison', 'Compare two classifiers on a small dataset.', 30, -8], ['Knowledge-based project', 'Build a rule-based advisor for a chosen topic.', 40, 21]],
    quiz: ['AI concepts', [['Supervised learning uses…', ['Labelled examples', 'No data', 'Only rules', 'Random guesses']], ['Overfitting means…', ['Learning the training data too closely', 'Training too fast', 'Using too little memory', 'Having no labels']], ['Accuracy is…', ['Correct predictions out of all predictions', 'Training time', 'Data size', 'Number of features']]], 25] },
];

// Which tutors teach which course, and which courses each student takes.
export function sampleLinks(nTutors, nStudents) {
  const tutorsOf = SAMPLE_COURSES.map((_, c) => [...new Set([c % nTutors, c < 3 ? (c + 3) % nTutors : c % nTutors])]);
  const coursesOf = Array.from({ length: nStudents }, (_, i) => [0, 1, 2, 3].map(k => (i + 2 * k) % SAMPLE_COURSES.length));
  return { tutorsOf, coursesOf };
}

// A strong random password that is easy to read out: letters and numbers only, with no look-alike characters.
export function makePassword(randomBytes) {
  const letters = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ', digits = '23456789';
  const b = randomBytes(14);
  let out = '';
  for (let i = 0; i < 12; i++) out += (i === 4 || i === 9 ? digits : letters)[b[i] % (i === 4 || i === 9 ? digits.length : letters.length)];
  return out + digits[b[12] % digits.length] + digits[b[13] % digits.length];
}
