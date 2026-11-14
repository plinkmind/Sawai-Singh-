// The six agents, as shown on the AI Agents page. Everything else about them
// (status, counters, log) comes from the database; nothing is made up here.
export const AGENTS = [
  { kind: 'orchestrator', name: 'Master Orchestrator', does: 'Coordinates the other agents, retries what fails, and keeps your business profile up to date from your website.', task: 'analyze_website' },
  { kind: 'web_scout', name: 'Web Scout', does: 'Searches for organisations that fit your ideal customer and finds their public contact details.', task: 'scout_companies' },
  { kind: 'opportunity_finder', name: 'Opportunity Finder', does: 'Scans tenders, public posts and connected sources for people who need what you sell right now.', task: 'scan_sources' },
  { kind: 'lead_qualifier', name: 'Lead Qualification', does: 'Checks every open lead, marks it hot, warm or cold and suggests the next step.', task: 'qualify_leads' },
  { kind: 'sales_rep', name: 'AI Sales Representative', does: 'Emails eligible prospects, follows up, and answers replies.', task: 'outreach' },
  { kind: 'meeting_scheduler', name: 'Meeting Scheduler', does: 'Keeps track of booked calls and reminds your team before each one.', task: 'reminders' },
];

export const STATUS = {
  working: { label: 'Working', cls: 'tag' },
  active: { label: 'Active', cls: 'tag green-tag' },
  waiting: { label: 'Waiting', cls: 'tag warn-tag' },
  paused: { label: 'Paused', cls: 'tag muted-tag' },
  idle: { label: 'Idle', cls: 'tag muted-tag' },
  error: { label: 'Error', cls: 'tag danger-tag' },
};

// standard minutes between runs (same numbers as agent_default_minutes in 023_agents.sql)
export const DEFAULT_MINUTES = { orchestrator: 10080, web_scout: 180, opportunity_finder: 180, lead_qualifier: 360, sales_rep: 15, meeting_scheduler: 5 };

export const everyText = (m) => {
  if (m >= 1440) { const d = Math.round(m / 1440); return d === 1 ? 'every day' : `every ${d} days`; }
  if (m >= 60) { const h = Math.round(m / 60); return h === 1 ? 'every hour' : `every ${h} hours`; }
  return `every ${m} minutes`;
};

export const stateText = (s) => (s === 'running' ? 'Running' : s === 'paused' ? 'Paused' : 'Stopped');
