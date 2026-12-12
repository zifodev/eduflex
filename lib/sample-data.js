// Made-up sample data so EduFlex looks full for demos: tutors, students, courses, tutorials, assignments,
// quizzes and class links. Everything here is invented. Sample accounts all end in @sample.eduflex.test and
// sample courses all use the trimester SAMPLE_TRIMESTER, so they can be found (and removed) in one go.

export const SAMPLE_DOMAIN = 'sample.eduflex.test';
export const SAMPLE_TRIMESTER = 'T1 2027 (sample)';

const TUTORS = ['Helen Marsh', 'Daniel Reyes', 'Mei Lin Zhang', 'Arjun Mehta', 'Fatima Al Sayed', 'Tom Obrien',
  'Grace Okafor', 'Peter Novak', 'Anita Rao', 'James Whitfield'];

const FIRST = ['Sara', 'Priya', 'Liam', 'Noah', 'Amira', 'Kenji', 'Olivia', 'Ravi', 'Mia', 'Omar', 'Chloe', 'Tariq',
  'Isla', 'Jin', 'Zara', 'Ethan', 'Nadia', 'Lucas', 'Aisha', 'Hugo', 'Sofia', 'Dev', 'Ruby', 'Yusuf', 'Ella',
  'Kai', 'Layla', 'Sam', 'Anika', 'Jack', 'Mariam', 'Ben', 'Tanvir', 'Grace', 'Rafi', 'Lena',
  'Arjun', 'Hana', 'Felix', 'Imran', 'Maya', 'Leo', 'Fatema', 'Oscar', 'Rina', 'Adam', 'Tara', 'Nikhil'];
const LAST = ['Ahmed', 'Nair', 'Nguyen', 'Chen', 'Hassan', 'Tanaka', 'Smith', 'Patel', 'Kim', 'Khan', 'Wilson', 'Rahman',
  'Brown', 'Park', 'Ali', 'Jones', 'Sharma', 'Silva', 'Begum', 'Evans', 'Costa', 'Singh', 'Taylor', 'Malik', 'Lee',
  'Murray', 'Hussain', 'Clarke', 'Das', 'Walker', 'Noor', 'Young', 'Islam', 'Hall', 'Chowdhury', 'Weber',
  'Fernandes', 'Ito', 'Mitchell', 'Karim', 'Lopez', 'Rossi', 'Uddin', 'Baker', 'Sato', 'Green', 'Reid', 'Joshi'];

const slug = s => s.toLowerCase().replace(/[^a-z]+/g, '.').replace(/^\.|\.$/g, '');

export function samplePeople() {
  const tutors = TUTORS.map(name => ({ name, email: `${slug(name)}@${SAMPLE_DOMAIN}`, role: 'tutor' }));
  const students = FIRST.map((f, i) => {
    const name = `${f} ${LAST[(i * 7 + 3) % LAST.length]}`;
    return { name, email: `${slug(name)}${i + 1}@${SAMPLE_DOMAIN}`, role: 'student', student_number: 'SAMPLE' + String(i + 1).padStart(3, '0') };
  });
  return { tutors, students };
}

// One entry per course. "tut" are the 4 weekly tutorials (3 steps each); each week also gets a lecture link with the same topic, "asg" are assignments (days from today, negative = already due),
// "quiz" (and "quiz2" where a course has two) has three questions with four answers each (the first answer is the right one).
export const SAMPLE_COURSES = [
  { code: 'ICT106', name: 'Data Communications and Networks', about: 'How data moves: layers, addressing, switching and routing, with simple network design.',
    read: 'https://en.wikipedia.org/wiki/OSI_model',
    tut: [['What is a network?', 'Devices, links and the idea of layers.'], ['IP addresses and subnets', 'How addresses are split into networks.'], ['Switching and routing', 'How data finds its way.'], ['Wireless and security', 'Wi-Fi, mobile networks and keeping them safe.']],
    asg: [['Network design brief', 'Design a small office network and explain your choices.', 30, -6], ['Subnetting worksheet', 'Work out the subnets for the table given in class.', 20, 4]],
    quiz: ['Networking basics', [['Which layer of the OSI model handles routing?', ['Network', 'Physical', 'Session', 'Application']], ['What does a switch use to forward frames?', ['MAC addresses', 'Email addresses', 'Domain names', 'Port numbers']], ['What is the loopback IPv4 address?', ['127.0.0.1', '10.0.0.1', '192.168.0.1', '8.8.8.8']]], 9],
    quiz2: ['Subnetting check', [['How many hosts fit in a /30 network?', ['2', '30', '254', '1']], ['What does DHCP do?', ['Hands out IP addresses', 'Encrypts traffic', 'Stores web pages', 'Blocks viruses']], ['Which device joins different networks?', ['Router', 'Keyboard', 'Monitor', 'Printer']]], 20] },
  { code: 'ICT201', name: 'Computer Organisation and Architecture', about: 'What is inside a computer: the CPU, memory, buses and how instructions run.',
    read: 'https://en.wikipedia.org/wiki/Von_Neumann_architecture',
    tut: [['Inside the CPU', 'Registers, the ALU and the control unit.'], ['Memory and caches', 'Why caches make computers faster.'], ['Instructions at work', 'The fetch, decode and execute cycle.'], ['Input, output and storage', 'How devices and disks talk to the CPU.']],
    asg: [['Cache lab report', 'Measure how array size changes speed and explain the result.', 25, -3], ['Instruction cycle diagram', 'Draw and explain one instruction moving through the CPU.', 15, 12]],
    quiz: ['CPU and memory check', [['What does the ALU do?', ['Arithmetic and logic', 'Stores files', 'Draws graphics', 'Cools the CPU']], ['Which memory is fastest?', ['Registers', 'Hard disk', 'USB drive', 'Network drive']], ['What is the first step of the cycle?', ['Fetch', 'Execute', 'Store', 'Print']]], 14] },
  { code: 'ICT203', name: 'Human-Computer Interaction', about: 'Designing software people can actually use: usability, accessibility and testing with real users.',
    read: 'https://www.w3.org/WAI/fundamentals/accessibility-intro/',
    tut: [['Know your users', 'Personas and simple user research.'], ['Usability principles', 'Clear, consistent and forgiving design.'], ['Testing with people', 'Running a small usability test.'], ['Accessible design', 'Designing for people with different needs.']],
    asg: [['Usability review', 'Review a website you use and list five problems with fixes.', 20, -9], ['Low-fidelity prototype', 'Sketch three screens for a booking app.', 30, 8]],
    quiz: ['Usability quick quiz', [['What is a persona?', ['A made-up but realistic user', 'A login name', 'A colour palette', 'A database table']], ['Good error messages should…', ['Say what went wrong and how to fix it', 'Show an error code only', 'Blame the user', 'Disappear quickly']], ['How many users find most usability problems in a small test?', ['About five', 'About five hundred', 'Exactly one', 'None']]], 17] },
  { code: 'ICT205', name: 'Cyber Security', about: 'Protecting systems and data: common attacks, strong passwords, encryption and safe habits.',
    read: 'https://owasp.org/www-project-top-ten/',
    tut: [['Threats and attackers', 'Who attacks, and why.'], ['Passwords and two-step sign-in', 'Why length beats complexity.'], ['Encryption basics', 'Keeping data private in storage and in transit.'], ['Responding to incidents', 'What to do when something goes wrong.']],
    asg: [['Risk register', 'List six risks for a small business and rate them.', 25, -2], ['Phishing awareness poster', 'Make a one-page poster for staff.', 15, 6]],
    quiz: ['Security basics', [['Which password is strongest?', ['A long phrase of random words', 'Password1!', 'Your birthday', 'qwerty']], ['What is phishing?', ['Tricking people into giving details', 'A type of fish', 'A faster network', 'A backup method']], ['HTTPS protects data…', ['In transit', 'Only on the disk', 'Only in memory', 'Never']]], 11],
    quiz2: ['Threats and defences', [['What does a firewall do?', ['Filters network traffic', 'Speeds up the CPU', 'Backs up files', 'Prints reports']], ['Two-step sign-in adds…', ['A second proof such as a code', 'A second password field', 'A bigger screen', 'A new email']], ['Ransomware…', ['Locks files and asks for payment', 'Cleans the disk', 'Updates software', 'Sends newsletters']]], 24] },
  { code: 'ICT272', name: 'Web Design and Development', about: 'Build real web pages with HTML, CSS and JavaScript, and make them work on every device.',
    read: 'https://developer.mozilla.org/en-US/docs/Learn',
    tut: [['Your first web page', 'HTML tags and the shape of a page.'], ['Styling with CSS', 'Colour, spacing and layout.'], ['Making it interactive', 'A first taste of JavaScript.'], ['Publishing your site', 'Hosting, domains and going live.']],
    asg: [['Portfolio page', 'Build a one-page site about yourself.', 20, -5], ['Responsive layout', 'Make your page work well on a phone.', 30, 10]],
    quiz: ['HTML and CSS check', [['Which tag holds the main heading?', ['<h1>', '<p>', '<div>', '<span>']], ['Which CSS property changes text colour?', ['color', 'font-size', 'margin', 'display']], ['What does alt text describe?', ['A picture', 'A link colour', 'A heading size', 'A font']]], 7],
    quiz2: ['JavaScript basics', [['Which keyword declares a constant?', ['const', 'var', 'loop', 'fixed']], ['What does the DOM represent?', ['The page as objects', 'The server', 'The database', 'The font']], ['Which event fires on a click?', ['click', 'load', 'hover', 'type']]], 16] },
  { code: 'ICT274', name: 'Electronic Commerce', about: 'How online business works: stores, payments, marketing and keeping customers safe.',
    read: 'https://en.wikipedia.org/wiki/E-commerce',
    tut: [['How online stores work', 'Catalogues, carts and checkouts.'], ['Payments and trust', 'Cards, wallets and fraud basics.'], ['Getting found online', 'Search and social marketing.'], ['Running the business', 'Orders, delivery and customer service.']],
    asg: [['Store teardown', 'Analyse an online store and suggest three improvements.', 20, -1], ['Marketing plan', 'Plan a four-week launch for a new product.', 30, 15]],
    quiz: ['E-commerce basics', [['What is a shopping cart?', ['A list of items a customer plans to buy', 'A delivery van', 'A payment card', 'A search engine']], ['What does SSL/TLS provide?', ['Encrypted connections', 'Cheaper shipping', 'More followers', 'Faster typing']], ['Conversion rate measures…', ['Visitors who buy', 'Page colours', 'Server speed', 'Staff numbers']]], 19] },
  { code: 'ICT275', name: 'Innovation and Technology Management', about: 'Turning ideas into products: innovation, teams, planning and managing technology change.',
    read: 'https://en.wikipedia.org/wiki/Innovation',
    tut: [['What is innovation?', 'New ideas that create value.'], ['Managing projects', 'Scope, time, cost and risk.'], ['Leading change', 'Helping people adopt new technology.'], ['Measuring success', 'Simple ways to tell if a change worked.']],
    asg: [['Innovation case study', 'Study a company that changed its industry.', 25, -7], ['Project plan', 'Plan a small technology project with a timeline.', 30, 13]],
    quiz: ['Management concepts', [['What is project scope?', ['What the project will and will not deliver', 'The office size', 'The team name', 'The budget colour']], ['A risk is…', ['Something that might go wrong', 'A finished task', 'A meeting', 'A report']], ['Stakeholders are…', ['People affected by the project', 'Only the managers', 'Only the customers', 'Software tools']]], 21] },
  { code: 'ICT301', name: 'Information Technology Project 1', about: 'A team project: plan, build and present a real system for a client, from requirements to demonstration.',
    read: 'https://en.wikipedia.org/wiki/Software_development_process',
    tut: [['Understanding the client', 'Interviews and requirements.'], ['Planning the build', 'Tasks, roles and timelines.'], ['Testing and handover', 'Checking your work and presenting it.'], ['Presenting to the client', 'Showing your work clearly and confidently.']],
    asg: [['Requirements report', 'Write up what the client needs, in plain language.', 20, -4], ['Prototype demonstration', 'Present a working prototype to your tutor.', 40, 18]],
    quiz: ['Project methods quiz', [['What is a requirement?', ['Something the system must do', 'A team member', 'A colour', 'A holiday']], ['Why test early?', ['Problems are cheaper to fix', 'It is more fun', 'It skips planning', 'It hides bugs']], ['A sprint is…', ['A short, fixed block of work', 'A type of bug', 'A report', 'A server']]], 23] },
  { code: 'ICT371', name: 'Artificial Intelligence', about: 'How machines learn: search, classification and knowledge-based systems, with hands-on projects.',
    read: 'https://en.wikipedia.org/wiki/Machine_learning',
    tut: [['What is AI?', 'Intelligent behaviour from computers.'], ['Learning from data', 'Training and testing a classifier.'], ['Measuring results', 'Accuracy, precision and recall.'], ['AI and ethics', 'Fairness, bias and using AI responsibly.']],
    asg: [['Classifier comparison', 'Compare two classifiers on a small dataset.', 30, -8], ['Knowledge-based project', 'Build a rule-based advisor for a chosen topic.', 40, 21]],
    quiz: ['AI concepts', [['Supervised learning uses…', ['Labelled examples', 'No data', 'Only rules', 'Random guesses']], ['Overfitting means…', ['Learning the training data too closely', 'Training too fast', 'Using too little memory', 'Having no labels']], ['Accuracy is…', ['Correct predictions out of all predictions', 'Training time', 'Data size', 'Number of features']]], 25] },
  { code: 'ICT101', name: 'Introduction to Programming', about: 'Your first steps in code: variables, decisions, loops and functions, using Python.',
    read: 'https://docs.python.org/3/tutorial/',
    tut: [['Hello, Python', 'Running your first program.'], ['Making decisions', 'If statements and conditions.'], ['Repeating with loops', 'For and while loops.'], ['Writing functions', 'Breaking problems into small parts.']],
    asg: [['Number guessing game', 'Write a small game that uses loops and decisions.', 25, -4], ['Grade calculator', 'Write a program that works out a final grade.', 25, 9]],
    quiz: ['Python basics', [['Which symbol starts a comment in Python?', ['#', '//', '<!--', '%']], ['What does print() do?', ['Shows text on screen', 'Sends to a printer', 'Saves a file', 'Deletes text']], ['Which value is a whole number?', ['42', '"42"', '4.2', 'True']]], 5],
    quiz2: ['Loops and functions', [['A for loop is used to…', ['Repeat steps', 'Stop a program', 'Name a file', 'Draw a box']], ['What does def do?', ['Defines a function', 'Deletes a file', 'Divides numbers', 'Defends the code']], ['What does return do?', ['Sends a value back', 'Restarts the computer', 'Prints a page', 'Ends Python']]], 18] },
  { code: 'ICT102', name: 'Computer Systems Fundamentals', about: 'How computers, operating systems and files work, explained from the ground up.',
    read: 'https://en.wikipedia.org/wiki/Operating_system',
    tut: [['Parts of a computer', 'Hardware you can point to.'], ['Operating systems', 'What Windows, macOS and Linux do.'], ['Files and folders', 'How storage is organised.'], ['Binary and data', 'How everything becomes ones and zeros.']],
    asg: [['Build-a-PC plan', 'Choose parts for a student computer and explain why.', 20, -6], ['Command line exercise', 'Complete ten tasks using the terminal.', 20, 11]],
    quiz: ['Systems basics', [['What does an operating system do?', ['Manages hardware and programs', 'Only plays games', 'Prints paper', 'Cools the CPU']], ['8 bits make a…', ['Byte', 'Kilobyte', 'Pixel', 'Word']], ['RAM loses its data when…', ['Power is off', 'You save a file', 'You type', 'Never']]], 12] },
  { code: 'ICT103', name: 'Database Systems', about: 'Storing and finding data well: tables, keys, SQL queries and good database design.',
    read: 'https://www.postgresql.org/docs/current/tutorial.html',
    tut: [['What is a database?', 'Tables, rows and columns.'], ['Writing SQL queries', 'SELECT, WHERE and ORDER BY.'], ['Keys and relationships', 'Linking tables together.'], ['Designing a database', 'From a story to a set of tables.']],
    asg: [['SQL query set', 'Write fifteen queries for the shop database.', 25, -3], ['Database design', 'Design tables for a small library system.', 30, 14]],
    quiz: ['SQL essentials', [['Which command reads data?', ['SELECT', 'DELETE', 'DROP', 'GRANT']], ['A primary key must be…', ['Unique for each row', 'A number only', 'Empty', 'The same in every row']], ['WHERE is used to…', ['Filter rows', 'Sort rows', 'Rename tables', 'Join servers']]], 15] },
  { code: 'ICT104', name: 'Professional Practice in IT', about: 'Working well in IT: teamwork, ethics, communication and your career.',
    read: 'https://www.acs.org.au/memberships/professional-ethics-conduct-and-complaints.html',
    tut: [['The IT profession', 'Roles, skills and career paths.'], ['Ethics at work', 'Doing the right thing with technology.'], ['Communicating clearly', 'Emails, reports and meetings.'], ['Working in teams', 'Roles, trust and sorting out problems.']],
    asg: [['Ethics case study', 'Discuss an ethical problem in a real tech company.', 20, -8], ['Career plan', 'Write a two-year plan for your IT career.', 20, 10]],
    quiz: ['Professional practice', [['A code of ethics helps you…', ['Make good decisions', 'Code faster', 'Avoid all meetings', 'Get free software']], ['Good team feedback is…', ['Specific and kind', 'Vague', 'Only negative', 'Anonymous always']], ['Plagiarism means…', ['Using others\' work as your own', 'Citing sources', 'Working in a team', 'Asking questions']]], 22] },
  { code: 'ICT202', name: 'Software Engineering', about: 'Building software as a team: requirements, design, version control and testing.',
    read: 'https://git-scm.com/book/en/v2',
    tut: [['From idea to requirements', 'User stories and acceptance criteria.'], ['Version control with Git', 'Commits, branches and merging.'], ['Designing software', 'Modules and diagrams.'], ['Testing your code', 'Unit tests and bug reports.']],
    asg: [['User story map', 'Write and order user stories for a food app.', 20, -2], ['Team repository', 'Set up a shared Git repository and show your workflow.', 30, 16]],
    quiz: ['Engineering practice', [['A user story describes…', ['What a user needs and why', 'A bug', 'A server', 'A password']], ['git commit…', ['Saves a snapshot of changes', 'Deletes a branch', 'Uploads a picture', 'Restarts Git']], ['A unit test checks…', ['One small piece of code', 'The whole company', 'The network cable', 'The monitor']]], 13] },
  { code: 'ICT204', name: 'Cloud Computing', about: 'Running systems in the cloud: servers, storage, scaling and keeping costs down.',
    read: 'https://en.wikipedia.org/wiki/Cloud_computing',
    tut: [['What is the cloud?', 'Renting computers over the internet.'], ['Cloud service models', 'IaaS, PaaS and SaaS.'], ['Storage and databases', 'Keeping data safe in the cloud.'], ['Scaling and costs', 'Growing without overspending.']],
    asg: [['Cloud comparison', 'Compare two cloud providers for a small business.', 25, -5], ['Deploy a web app', 'Put a simple web app online and explain the setup.', 30, 12]],
    quiz: ['Cloud basics', [['SaaS means…', ['Software as a Service', 'Server as a Service', 'Storage at a Site', 'Secure access as a Service']], ['Scaling out means…', ['Adding more servers', 'Using a bigger screen', 'Deleting data', 'Turning servers off']], ['A benefit of the cloud is…', ['Pay for what you use', 'No internet needed', 'No security needed', 'Free forever']]], 8],
    quiz2: ['Cloud services check', [['Which is an example of IaaS?', ['Renting a virtual machine', 'Using a web email app', 'Buying a laptop', 'Printing a document']], ['Object storage is good for…', ['Files such as images and backups', 'CPU registers', 'Keyboard input', 'Screen brightness']], ['A region is…', ['A group of data centres in one area', 'A type of password', 'A coding language', 'A database row']]], 26] },
  { code: 'ICT302', name: 'Mobile App Development', about: 'Designing and building apps for phones, from screen layouts to publishing in an app store.',
    read: 'https://developer.android.com/courses',
    tut: [['Planning a mobile app', 'Users, screens and flows.'], ['Layouts for small screens', 'Designing for thumbs.'], ['Data in your app', 'Saving and loading information.'], ['Publishing your app', 'Testing and app store release.']],
    asg: [['App wireframes', 'Design the main screens of your app.', 20, -7], ['Working prototype', 'Build a working prototype with three screens.', 40, 19]],
    quiz: ['Mobile design', [['Touch targets should be…', ['Big enough to tap easily', 'As small as possible', 'Hidden', 'Text only']], ['A wireframe shows…', ['The layout of a screen', 'The final colours only', 'The server code', 'The price']], ['Why test on real phones?', ['To see real speed and size', 'It is required by law', 'To avoid design', 'To skip testing']]], 6],
    quiz2: ['App development check', [['An app store review checks…', ['That the app follows the store rules', 'Your bank account', 'Your typing speed', 'The phone colour']], ['Local storage in an app keeps…', ['Data on the device', 'Data only on paper', 'Nothing at all', 'Only pictures']], ['Push notifications should be…', ['Useful and not too frequent', 'Sent every minute', 'Always loud', 'Hidden from users']]], 27] },
  { code: 'ICT303', name: 'Data Analytics and Visualisation', about: 'Turning data into answers: cleaning data, finding patterns and making clear charts.',
    read: 'https://en.wikipedia.org/wiki/Data_visualization',
    tut: [['Asking good questions', 'Starting from what you want to know.'], ['Cleaning data', 'Fixing gaps and mistakes.'], ['Finding patterns', 'Averages, trends and outliers.'], ['Telling the story', 'Charts that people understand.']],
    asg: [['Data cleaning task', 'Clean the sales spreadsheet and explain each fix.', 25, -1], ['Dashboard report', 'Build a small dashboard that answers three questions.', 35, 17]],
    quiz: ['Data basics', [['An outlier is…', ['A value far from the rest', 'The average', 'A column name', 'A chart title']], ['Which chart shows change over time?', ['Line chart', 'Pie chart', 'Word cloud', 'Map pin']], ['Cleaning data means…', ['Fixing errors and gaps', 'Deleting everything', 'Colouring cells', 'Printing it']]], 10] },
];

// Which tutors teach which course, and which courses each student takes.
export function sampleLinks(nTutors, nStudents) {
  const n = SAMPLE_COURSES.length;
  // Each course gets one lead tutor; every second course also gets a second tutor.
  const tutorsOf = SAMPLE_COURSES.map((_, c) => [...new Set([c % nTutors, c % 2 ? (c + 3) % nTutors : c % nTutors])]);
  // Each student takes 5 different courses, spread evenly.
  const coursesOf = Array.from({ length: nStudents }, (_, i) => [0, 1, 2, 3, 4].map(k => (i * 3 + 4 * k) % n));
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
