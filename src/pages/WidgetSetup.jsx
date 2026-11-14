import { useState } from 'react';
import { Copy, ExternalLink, Check } from 'lucide-react';
import { useTeam } from '../lib/team';

export default function WidgetSetup() {
  const origin = window.location.origin;
  // data-org tells the chatbot which organisation a visitor is talking to
  const { org } = useTeam();
  const key = org?.public_key ?? '';
  const snippet = `<script src="${origin}/widget.js"${key ? ` data-org="${key}"` : ''} data-color="#6d28d9" data-label="Chat with us" defer></script>`;
  const chatLink = `/chat${key ? `?org=${key}` : ''}`;
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try { await navigator.clipboard.writeText(snippet); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* ignore */ }
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Website widget</h1>
          <p className="muted">Add the chatbot to your website (or any landing page).</p>
        </div>
        <a className="btn ghost" href={chatLink} target="_blank" rel="noreferrer"><ExternalLink size={16} /> Test the chat</a>
      </div>

      <div className="card">
        <h2 className="card-title">1. Copy this code</h2>
        <pre className="code">{snippet}</pre>
        <button className="btn primary" onClick={copy}>{copied ? <><Check size={16} /> Copied</> : <><Copy size={16} /> Copy code</>}</button>
      </div>

      <div className="card">
        <h2 className="card-title">2. Paste it on your website</h2>
        <ul className="steps">
          <li>Paste the code just before the closing <code>&lt;/body&gt;</code> tag on every page (or in your site builder's “custom code / footer scripts” setting).</li>
          <li>Change <code>data-color</code> to your brand colour and <code>data-label</code> to the button text.</li>
          <li>Publish the site. A chat button appears in the bottom-right corner.</li>
        </ul>
      </div>

      <div className="card">
        <h2 className="card-title">3. Use it at events</h2>
        <p className="muted">Make a QR code that opens <code>{origin}/chat?{key ? `org=${key}&` : ''}page=event-name</code> and print it at your booth. Visitors who scan it chat with the same bot, and the event name shows in the Inbox.</p>
      </div>

      <div className="card">
        <h2 className="card-title">Marketing pages</h2>
        <p className="muted">Public pages with the chatbot built in. Toolkit downloads appear in Leads (source: landing) and in the Inbox.</p>
        <ul className="steps">
          <li><a className="link" href="/schools" target="_blank" rel="noreferrer">{origin}/schools</a> — landing page for schools</li>
          <li><a className="link" href="/vr-lab-for-schools" target="_blank" rel="noreferrer">{origin}/vr-lab-for-schools</a> — SEO article</li>
          <li>On any website, a button can open the chat into the demo flow: <code>{"onclick=\"PlinkMindChat.open('I want to book a demo')\""}</code></li>
        </ul>
      </div>
    </div>
  );
}
