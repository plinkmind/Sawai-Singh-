import { createClient } from '@supabase/supabase-js';

export const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
export const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;

export const supabase = createClient(SUPABASE_URL || 'http://localhost', SUPABASE_KEY || 'missing-key');

export const CHAT_URL = `${SUPABASE_URL}/functions/v1/chat`;

export const STAGES = [
  { key: 'new', label: 'New', color: '#64748b' },
  { key: 'qualified', label: 'Qualified', color: '#2563eb' },
  { key: 'demo_booked', label: 'Demo booked', color: '#7c3aed' },
  { key: 'proposal', label: 'Proposal', color: '#d97706' },
  { key: 'won', label: 'Won', color: '#059669' },
  { key: 'lost', label: 'Lost', color: '#dc2626' },
];

export const stageLabel = (k) => STAGES.find((s) => s.key === k)?.label ?? k;

export const inr = (n) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(Number(n) || 0);

export const fmtDateTime = (iso) =>
  iso ? new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '';

export const timeAgo = (iso) => {
  if (!iso) return '';
  const s = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
};
