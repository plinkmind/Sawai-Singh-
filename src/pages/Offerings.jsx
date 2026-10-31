import CrudPage from '../components/CrudPage';

const fields = [
  { key: 'name', label: 'Name', required: true, placeholder: 'e.g. VR Classroom Lab' },
  { key: 'category', label: 'Category', type: 'select', options: ['VR/XR', 'Education', 'Drone', 'Real Estate', 'Healthcare', 'Other'].map((v) => ({ value: v, label: v })) },
  { key: 'description', label: 'Description', type: 'textarea', help: 'What it is, in plain words. The chatbot uses this to explain the offering.' },
  { key: 'use_cases', label: 'Use cases', type: 'textarea' },
  { key: 'target_customers', label: 'Best for (target customers)', placeholder: 'Schools, hospitals, builders…' },
  { key: 'price_range', label: 'Price range', placeholder: 'Leave empty if the bot should not quote prices' },
  { key: 'link', label: 'Link (brochure / page)', type: 'url' },
  { key: 'keywords', label: 'Finder keywords (comma separated)', placeholder: 'e.g. vr lab, smart class, atal tinkering', help: 'Extra words the Opportunity Finder should match for this offering.' },
  { key: 'active', label: 'Active — the chatbot can recommend this', type: 'checkbox' },
];

export default function Offerings() {
  return (
    <CrudPage
      table="offerings"
      title="Offerings"
      subtitle="Everything the chatbot can sell. Keep descriptions accurate — it answers only from here."
      fields={fields}
      defaults={{ active: true }}
      orderBy="created_at"
      ascending
      renderCard={(o) => (
        <>
          <div className="item-top">
            <span className="tag">{o.category || 'Uncategorised'}</span>
            {!o.active && <span className="tag muted-tag">Hidden</span>}
          </div>
          <h3>{o.name}</h3>
          <p className="clamp">{o.description}</p>
          {o.target_customers && <p className="small muted"><b>Best for:</b> {o.target_customers}</p>}
          {o.price_range && <p className="small muted"><b>Price:</b> {o.price_range}</p>}
        </>
      )}
    />
  );
}
