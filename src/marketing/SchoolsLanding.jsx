import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Eye, BookOpenCheck, Rocket, Users, ChevronDown, PlayCircle, Download, ArrowRight } from 'lucide-react';
import { MkHeader, MkFooter, ToolkitForm, useChatWidget, useSeo, bookDemo, useVariant, usePageView } from './shared';
import { hero, benefits, steps, subjects, stats, testimonials, faqs, AB_TEST_ON, headlineVariants } from './schoolsContent';

const ICONS = [Eye, BookOpenCheck, Rocket, Users];

function HeroArt() {
  // a lesson card mock-up: what a student "sees" in VR
  return (
    <div className="mk-hero-art" aria-hidden="true">
      <div className="mk-lesson-card">
        <div className="mk-lesson-top">
          <span className="mk-chip">Class 8 · Biology</span>
          <span className="mk-live">● Live in VR</span>
        </div>
        <svg viewBox="0 0 320 220" className="mk-cell">
          <defs>
            <radialGradient id="cellg" cx="50%" cy="45%" r="60%">
              <stop offset="0%" stopColor="#c4b5fd" />
              <stop offset="100%" stopColor="#6d28d9" />
            </radialGradient>
            <radialGradient id="nucg" cx="40%" cy="35%" r="70%">
              <stop offset="0%" stopColor="#fef3c7" />
              <stop offset="100%" stopColor="#f59e0b" />
            </radialGradient>
          </defs>
          <ellipse cx="160" cy="110" rx="138" ry="92" fill="url(#cellg)" opacity="0.9" />
          <ellipse cx="160" cy="110" rx="138" ry="92" fill="none" stroke="#ede9fe" strokeWidth="3" strokeDasharray="6 6" />
          <circle cx="150" cy="104" r="34" fill="url(#nucg)" />
          <circle cx="142" cy="98" r="9" fill="#b45309" opacity="0.7" />
          <ellipse cx="236" cy="78" rx="22" ry="11" fill="#38bdf8" transform="rotate(-20 236 78)" />
          <ellipse cx="90" cy="150" rx="20" ry="10" fill="#38bdf8" transform="rotate(25 90 150)" />
          <ellipse cx="230" cy="150" rx="16" ry="8" fill="#34d399" />
          <circle cx="86" cy="80" r="6" fill="#f0abfc" />
          <circle cx="206" cy="118" r="5" fill="#f0abfc" />
          <circle cx="118" cy="160" r="4" fill="#f0abfc" />
        </svg>
        <div className="mk-lesson-foot">
          <b>Inside the animal cell</b>
          <span>Walk up to the nucleus and tap to explore</span>
        </div>
      </div>
      <div className="mk-float mk-float-a">🪐 Solar system to scale</div>
      <div className="mk-float mk-float-b">🌋 Inside a volcano</div>
    </div>
  );
}

function Faq() {
  const [open, setOpen] = useState(0);
  return (
    <div className="mk-faq">
      {faqs.map((f, i) => (
        <div key={f.q} className={`mk-faq-item ${open === i ? 'open' : ''}`}>
          <button onClick={() => setOpen(open === i ? -1 : i)} aria-expanded={open === i}>
            <span>{f.q}</span><ChevronDown size={18} />
          </button>
          {open === i && <p>{f.a}</p>}
        </div>
      ))}
    </div>
  );
}

const FAQ_LD = {
  '@context': 'https://schema.org',
  '@type': 'FAQPage',
  mainEntity: faqs.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
};

export default function SchoolsLanding() {
  useChatWidget();
  const variant = useVariant('schools-headline', headlineVariants, AB_TEST_ON);
  usePageView(AB_TEST_ON ? variant : null);
  const headline = AB_TEST_ON ? headlineVariants[variant] : hero.headline;
  useSeo({
    title: 'VR & AR Learning for Schools in India | PlinkMind',
    description: 'Syllabus-mapped VR and AR lessons for Classes 6–10. Book a free demo lesson for one class or download the free NEP 2020 Experiential Learning Toolkit.',
    jsonLd: FAQ_LD,
  });

  return (
    <div className="mk">
      <MkHeader />

      <section className="mk-hero">
        <div className="mk-wrap mk-hero-in">
          <div>
            <span className="mk-eyebrow">{hero.eyebrow}</span>
            <h1>{headline}</h1>
            <p className="mk-lead">{hero.sub}</p>
            <div className="mk-ctas">
              <button className="mk-btn mk-btn-primary mk-btn-lg" onClick={bookDemo}><PlayCircle size={20} /> {hero.primaryCta}</button>
              <a className="mk-btn mk-btn-ghost mk-btn-lg" href="#toolkit"><Download size={18} /> {hero.secondaryCta}</a>
            </div>
            <p className="mk-small">Classes 6–10 · Science, geography & history · On campus or online</p>
          </div>
          <HeroArt />
        </div>
      </section>

      {stats.length > 0 && (
        <section className="mk-stats">
          <div className="mk-wrap mk-stats-in">
            {stats.map((s) => <div key={s.label}><b>{s.value}</b><span>{s.label}</span></div>)}
          </div>
        </section>
      )}

      <section className="mk-section">
        <div className="mk-wrap">
          <h2 className="mk-h2">Why schools choose VR lessons</h2>
          <p className="mk-sub">Principals don't need more gadgets. They need lessons students understand — and a school parents talk about.</p>
          <div className="mk-cards4">
            {benefits.map((b, i) => {
              const Icon = ICONS[i % ICONS.length];
              return (
                <div key={b.title} className="mk-card">
                  <div className="mk-icon"><Icon size={22} /></div>
                  <h3>{b.title}</h3>
                  <p>{b.body}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      <section className="mk-section mk-tint">
        <div className="mk-wrap">
          <h2 className="mk-h2">How it works</h2>
          <p className="mk-sub">One demo lesson is all it takes to see the difference.</p>
          <ol className="mk-steps">
            {steps.map((s, i) => (
              <li key={s.title}>
                <span className="mk-step-n">{i + 1}</span>
                <h3>{s.title}</h3>
                <p>{s.body}</p>
              </li>
            ))}
          </ol>
          <div className="mk-center"><button className="mk-btn mk-btn-primary mk-btn-lg" onClick={bookDemo}>Book a free demo lesson <ArrowRight size={18} /></button></div>
        </div>
      </section>

      <section className="mk-section">
        <div className="mk-wrap">
          <h2 className="mk-h2">Lessons for the chapters students find hardest</h2>
          <p className="mk-sub">A few examples of what your students can explore.</p>
          <div className="mk-subjects">
            {subjects.map((s) => (
              <div key={s.subject} className="mk-subject">
                <div><b>{s.subject}</b><span className="mk-chip">Classes {s.classes}</span></div>
                <p>{s.lesson}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {testimonials.length > 0 && (
        <section className="mk-section mk-tint">
          <div className="mk-wrap">
            <h2 className="mk-h2">What schools say</h2>
            <div className="mk-quotes">
              {testimonials.map((t) => (
                <figure key={t.name} className="mk-quote">
                  <blockquote>“{t.quote}”</blockquote>
                  <figcaption><b>{t.name}</b>, {t.role} · {t.school}</figcaption>
                </figure>
              ))}
            </div>
          </div>
        </section>
      )}

      <section className="mk-section mk-toolkit" id="toolkit">
        <div className="mk-wrap mk-toolkit-in">
          <div>
            <span className="mk-eyebrow light">Free download</span>
            <h2>The NEP 2020 Experiential Learning Toolkit</h2>
            <ul className="mk-ticks">
              <li>What NEP 2020 asks schools to do about experiential learning, in plain words</li>
              <li>12 VR lesson ideas for Classes 6–10, each with what students see and a discussion question</li>
              <li>A one-page readiness checklist: space, devices, timetable slot, teacher champion</li>
            </ul>
            <p className="mk-small light">Useful even if you never buy from us — share it with your coordinators.</p>
          </div>
          <ToolkitForm />
        </div>
      </section>

      <section className="mk-section">
        <div className="mk-wrap mk-narrow">
          <h2 className="mk-h2">Questions principals ask</h2>
          <Faq />
          <p className="mk-small mk-center">Planning a VR lab? Read our <Link to="/vr-lab-for-schools">principal's guide to VR labs</Link>.</p>
        </div>
      </section>

      <section className="mk-final">
        <div className="mk-wrap mk-center">
          <h2>See it with your own students</h2>
          <p>One class. One lesson. Free. Then decide.</p>
          <button className="mk-btn mk-btn-white mk-btn-lg" onClick={bookDemo}>Book a free demo lesson <ArrowRight size={18} /></button>
        </div>
      </section>

      <MkFooter />
    </div>
  );
}
