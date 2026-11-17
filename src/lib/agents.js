// The nine agents, as shown on Automation → Agents and activity. Everything else about them
// (status, counters, log) comes from the database; nothing is made up here.
export const AGENTS = [
  { kind: 'orchestrator', name: 'Master Orchestrator', does: 'Coordinates the other agents, retries what fails, and keeps your business profile up to date from your website.', task: 'analyze_website' },
  { kind: 'web_scout', name: 'Web Scout', does: 'Finds the official contact details of buyers already discovered, and lists organisations that fit your ideal customer.', task: 'scout_companies' },
  { kind: 'opportunity_finder', name: 'Opportunity Finder', does: 'Searches tenders, requests for quotation and public posts for people asking for what you sell right now.', task: 'scan_sources' },
  { kind: 'lead_qualifier', name: 'Lead Qualification', does: 'Checks every open lead, marks it hot, warm or cold and suggests the next step.', task: 'qualify_leads' },
  { kind: 'sales_rep', name: 'AI Sales Representative', does: 'Emails eligible prospects, follows up, and answers replies.', task: 'outreach' },
  { kind: 'meeting_scheduler', name: 'Meeting Scheduler', does: 'Keeps track of booked calls and reminds your team before each one.', task: 'reminders' },
  { kind: 'sales_manager', name: 'Sales Manager', does: 'Reviews the pipeline and the other agents: what needs you today, searches that only bring rejects, and whether the match threshold should move.', task: 'manage' },
  { kind: 'health_monitor', name: 'Health Monitor', does: 'Checks the whole app every 6 hours: setup, schedule, agents, sources, chats, meetings and email. Fixes what is safe to fix by itself and reports the rest.', task: 'health_check' },
  { kind: 'assistant', name: 'Assistant', does: 'Sends you one summary a day on WhatsApp and email: opportunities, leads, meetings and the Manager’s list.', task: 'daily_brief' },
];

export const STATUS = {
  working: { label: 'Working', cls: 'tag' },
  active: { label: 'Active', cls: 'tag green-tag' },
  waiting: { label: 'Waiting', cls: 'tag warn-tag' },
  paused: { label: 'Paused', cls: 'tag muted-tag' },
  idle: { label: 'Idle', cls: 'tag muted-tag' },
  error: { label: 'Error', cls: 'tag danger-tag' },
};

// standard minutes between runs (same numbers as agent_default_minutes in 027_health_cleardata.sql)
export const DEFAULT_MINUTES = { orchestrator: 10080, web_scout: 60, opportunity_finder: 60, lead_qualifier: 180, sales_rep: 15, meeting_scheduler: 5, sales_manager: 240, assistant: 30, health_monitor: 360 };

export const everyText = (m) => {
  if (m >= 1440) { const d = Math.round(m / 1440); return d === 1 ? 'every day' : `every ${d} days`; }
  if (m >= 60) { const h = Math.round(m / 60); return h === 1 ? 'every hour' : `every ${h} hours`; }
  return `every ${m} minutes`;
};

export const stateText = (s) => (s === 'running' ? 'Running' : s === 'paused' ? 'Paused' : 'Stopped');
