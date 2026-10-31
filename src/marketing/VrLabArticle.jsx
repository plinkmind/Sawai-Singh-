import { Link } from 'react-router-dom';
import { ArrowRight, PlayCircle } from 'lucide-react';
import { MkHeader, MkFooter, ToolkitForm, useChatWidget, useSeo, bookDemo, usePageView } from './shared';
import { subjects } from './schoolsContent';

// Cornerstone SEO article — primary keyword: "VR lab for schools in India"
const ARTICLE_FAQS = [
  { q: 'Is VR safe for school children?', a: 'VR is best used in short sessions of 10–15 minutes followed by discussion, with a teacher supervising. Follow the age guidance of the headset you use.' },
  { q: 'Can one headset serve a whole class?', a: 'Many schools start with a shared set of headsets and rotate groups, while the rest of the class works on a related activity. The right number depends on your class sizes and timetable.' },
  { q: 'Does it work for CBSE and state boards?', a: 'Yes. VR lessons cover core science, geography and history topics that appear across boards; map them to the chapters you teach.' },
  { q: 'What does a VR lab cost?', a: 'It depends on the number of devices, the content model and whether training is included. Compare vendors on the total cost per student per year.' },
];

const LD = [
  {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: 'VR Lab for Schools in India: A Practical Guide for Principals',
    author: { '@type': 'Organization', name: 'PlinkMind' },
    publisher: { '@type': 'Organization', name: 'PlinkMind', url: 'https://plinkmind.world' },
    datePublished: '2026-10-30',
  },
  {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: ARTICLE_FAQS.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
  },
];

function DemoBox() {
  return (
    <aside className="mk-inline-cta">
      <div>
        <b>See a VR lesson with your own students</b>
        <span>Free demo lesson for one class, on campus or online.</span>
      </div>
      <button className="mk-btn mk-btn-primary" onClick={bookDemo}><PlayCircle size={18} /> Book a demo</button>
    </aside>
  );
}

export default function VrLabArticle() {
  useChatWidget();
  usePageView(null);
  useSeo({
    title: "VR Lab for Schools in India: A Principal's Guide (2026)",
    description: 'How to set up a VR lab in your school: costs, syllabus fit, NEP 2020 alignment and a step-by-step plan. Free toolkit included.',
    jsonLd: LD,
  });

  return (
    <div className="mk">
      <MkHeader />
      <article className="mk-article">
        <div className="mk-wrap mk-narrow">
          <nav className="mk-crumbs"><Link to="/schools">Schools</Link> / <span>VR lab guide</span></nav>
          <h1>VR Lab for Schools in India: A Practical Guide for Principals</h1>
          <p className="mk-meta">By the PlinkMind team · 6 min read</p>

          <p className="mk-lead">
            Every school wants students who understand concepts, not just memorise them. Yet some topics — the inside of a cell,
            the scale of the solar system, how the heart pumps blood — are hard to grasp from a textbook diagram. A VR lab lets
            students <em>see</em> those concepts in 3D. This guide covers what a VR lab is, how it fits NEP 2020, what it costs,
            and how to start without wasting money.
          </p>

          <h2>What is a VR lab in a school?</h2>
          <p>
            A VR lab is a set of virtual reality headsets (or AR-enabled tablets) loaded with lessons that place students inside
            the topic. Instead of reading about the solar system, a Class 6 student floats past Jupiter. Instead of memorising the
            parts of a cell, a Class 8 student walks through one. The teacher leads the session, and the experience ends with
            discussion and questions.
          </p>

          <h2>Why schools are adding VR labs now</h2>
          <ul>
            <li><b>NEP 2020 asks for experiential learning.</b> The policy shifts teaching from rote memorisation to learning by doing and exploring. VR gives schools a practical, visible way to show this in classrooms.</li>
            <li><b>Abstract topics finally click.</b> Students build a mental picture they can recall in exams, which a flat diagram rarely gives them.</li>
            <li><b>Parents notice.</b> A VR experience is something students describe at home, and something a school can showcase at open days.</li>
            <li><b>Engagement rises.</b> A lesson students look forward to is a lesson they pay attention to.</li>
          </ul>

          <DemoBox />

          <h2>Which subjects work best in VR?</h2>
          <div className="mk-table-wrap">
            <table className="mk-table">
              <thead><tr><th>Subject</th><th>Classes</th><th>Example VR lesson</th></tr></thead>
              <tbody>
                {subjects.map((s) => <tr key={s.subject}><td><b>{s.subject}</b></td><td>{s.classes}</td><td>{s.lesson}</td></tr>)}
              </tbody>
            </table>
          </div>

          <h2>How much does a VR lab cost in India?</h2>
          <p>
            Cost depends on three choices: how many headsets you need (one per student or one per group), whether you buy or
            subscribe to the content, and whether training and support are included. Ask any vendor for the
            <b> total cost per student per year</b> — it is the fairest way to compare. PlinkMind shares a clear plan and quote
            after a free demo lesson, based on your classes and timetable.
          </p>

          <h2>5 mistakes schools make with VR labs</h2>
          <ol>
            <li><b>Buying hardware before content.</b> Headsets without syllabus-mapped lessons gather dust.</li>
            <li><b>No timetable slot.</b> If VR isn't scheduled weekly, it won't be used.</li>
            <li><b>No teacher champion.</b> One trained, enthusiastic teacher drives adoption for the whole school.</li>
            <li><b>Sessions that run too long.</b> 10–15 minutes in VR followed by discussion works better than a full period in a headset.</li>
            <li><b>Skipping a trial.</b> Run a demo lesson with one class before committing.</li>
          </ol>

          <h2>How to set up a VR lab in 4 steps</h2>
          <ol>
            <li><b>Pick 2–3 target chapters</b> where students struggle most.</li>
            <li><b>Run a demo lesson</b> with one class and watch the reactions.</li>
            <li><b>Plan the timetable</b> — one VR slot per class per week to start.</li>
            <li><b>Train a teacher champion</b>, then expand class by class.</li>
          </ol>

          <h2 id="toolkit">Get the free NEP 2020 toolkit</h2>
          <p>12 VR lesson ideas for Classes 6–10 plus a one-page readiness checklist for your coordinators.</p>
          <ToolkitForm compact />

          <h2>Frequently asked questions</h2>
          {ARTICLE_FAQS.map((f) => (
            <div key={f.q} className="mk-article-faq">
              <h3>{f.q}</h3>
              <p>{f.a}</p>
            </div>
          ))}

          <h2>Start with a free demo lesson</h2>
          <p>
            PlinkMind brings immersive VR and AR lessons to schools, mapped to the syllabus and ready for teachers to run.
            See it with your own students before you decide.
          </p>
          <div className="mk-ctas">
            <button className="mk-btn mk-btn-primary mk-btn-lg" onClick={bookDemo}>Book a free demo lesson <ArrowRight size={18} /></button>
            <Link className="mk-btn mk-btn-ghost mk-btn-lg" to="/schools">See how it works</Link>
          </div>
        </div>
      </article>
      <MkFooter />
    </div>
  );
}
