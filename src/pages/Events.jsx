import { MapPin, CalendarDays } from 'lucide-react';
import CrudPage from '../components/CrudPage';
import { fmtDateTime } from '../lib/supabase';

const fields = [
  { key: 'title', label: 'Event title', required: true },
  { key: 'start_at', label: 'Starts', type: 'datetime', required: true },
  { key: 'end_at', label: 'Ends', type: 'datetime' },
  { key: 'venue', label: 'Venue' },
  { key: 'city', label: 'City' },
  { key: 'description', label: 'About the event', type: 'textarea' },
  { key: 'offering_ids', label: 'Offerings shown at this event', type: 'multiselect' },
  { key: 'registration_link', label: 'Registration link', type: 'url' },
  { key: 'active', label: 'Active — the chatbot can invite people', type: 'checkbox' },
];

export default function Events() {
  return (
    <CrudPage
      table="events"
      title="Event schedule"
      subtitle="Upcoming expos, demos and webinars. The chatbot invites interested visitors to the right one."
      fields={fields}
      defaults={{ active: true, offering_ids: [] }}
      orderBy="start_at"
      ascending
      optionSources={{ offering_ids: { table: 'offerings', label: 'name' } }}
      renderCard={(e, opts) => {
        const past = new Date(e.end_at || e.start_at) < new Date();
        const names = (opts.offering_ids ?? []).filter((o) => e.offering_ids?.includes(o.value)).map((o) => o.label);
        return (
          <>
            <div className="item-top">
              <span className={`tag ${past ? 'muted-tag' : 'green-tag'}`}>{past ? 'Past' : 'Upcoming'}</span>
              {!e.active && <span className="tag muted-tag">Hidden</span>}
            </div>
            <h3>{e.title}</h3>
            <p className="small"><CalendarDays size={14} className="inline-icon" /> {fmtDateTime(e.start_at)}</p>
            {(e.venue || e.city) && <p className="small"><MapPin size={14} className="inline-icon" /> {[e.venue, e.city].filter(Boolean).join(', ')}</p>}
            {names.length > 0 && <div className="chips">{names.map((n) => <span key={n} className="chip on static">{n}</span>)}</div>}
          </>
        );
      }}
    />
  );
}
