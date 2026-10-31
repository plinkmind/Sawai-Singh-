// ─────────────────────────────────────────────────────────────
// Copy for the public schools pages (/schools and /vr-lab-for-schools).
// Edit the text here; the pages update automatically.
// Sections with empty lists (proof, stats) stay hidden until you fill them.
// ─────────────────────────────────────────────────────────────

export const DEMO_MESSAGE = "I'd like to book a free demo lesson for my school";
export const TOOLKIT_PDF = '/nep-experiential-learning-toolkit.pdf';
export const TOOLKIT_NAME = 'NEP 2020 Experiential Learning Toolkit';

export const hero = {
  eyebrow: 'VR & AR learning for Indian schools',
  headline: "Give your students lessons they'll never forget",
  sub: 'Syllabus-mapped virtual reality lessons that make science, geography and history come alive. Book a free demo lesson for one class, or download the free NEP 2020 toolkit.',
  primaryCta: 'Book a free demo lesson',
  secondaryCta: 'Download the free toolkit',
};

// A/B test of the landing headline (Phase 4). Each visitor sees one variant, always the same one.
// Results are on the Insights page. When a winner is clear, put it in hero.headline and set AB_TEST_ON = false.
// Preview a variant without counting it: /schools?v=b
export const AB_TEST_ON = true;
export const headlineVariants = {
  a: "Give your students lessons they'll never forget",
  b: 'Make your hardest science chapters the ones students understand best',
  c: 'The VR classroom that parents talk about',
};

export const benefits = [
  { title: 'Abstract becomes visible', body: 'Students walk inside a cell, stand on Mars and watch a volcano erupt — and remember what they saw.' },
  { title: 'Mapped to your syllabus', body: 'Lessons follow the chapters you already teach, so they fit the timetable instead of fighting it.' },
  { title: 'Ready from day one', body: 'Teachers get ready-to-run lessons and training. No tech expertise needed.' },
  { title: 'A showcase for parents', body: 'A VR station at open day shows families your school is ahead — and students talk about it at home.' },
];

export const steps = [
  { title: 'Book a demo', body: 'Pick a class and a date that suits you, on campus or online.' },
  { title: 'We run a lesson', body: 'Our team runs a VR lesson with your students while you watch.' },
  { title: 'Get your plan', body: 'See the reactions yourself, then get a plan and quote for your school.' },
];

export const subjects = [
  { subject: 'Biology', classes: '6–10', lesson: 'Inside a plant and animal cell; the human heart and circulation' },
  { subject: 'Physics', classes: '6–10', lesson: 'The solar system to scale; light and reflection' },
  { subject: 'Chemistry', classes: '8–10', lesson: 'Atoms and molecules in 3D; chemical bonds' },
  { subject: 'Geography', classes: '6–9', lesson: "Volcanoes, earthquakes and landforms; inside the Earth's layers" },
  { subject: 'History', classes: '6–8', lesson: 'Walking through historical monuments and ancient cities' },
];

// Add real proof here — it appears on the page automatically.
// stats example: { value: '25+', label: 'schools' }
// testimonials example: { quote: 'Our Class 8 students...', name: 'Mrs. Sharma', role: 'Principal', school: 'ABC School, Jaipur' }
export const stats = [];
export const testimonials = [];

export const faqs = [
  { q: 'Is the demo lesson really free?', a: 'Yes. We run a demo lesson with one of your classes, on campus or online, so you can see the reactions yourself before deciding.' },
  { q: 'Do we need to buy VR headsets?', a: 'It depends on the experiences you choose. During the demo we recommend the right setup and number of devices for your school.' },
  { q: 'How much does it cost?', a: 'Pricing depends on the number of classes and devices. After the demo you get a clear plan and quote for your school.' },
  { q: 'Will our teachers be able to run it?', a: 'Yes. Lessons are ready to run and we train your teachers, so no tech expertise is needed.' },
  { q: 'Which classes and subjects are covered?', a: 'Lessons cover science, geography and history topics for Classes 6–10. We map them to your timetable with you.' },
];
