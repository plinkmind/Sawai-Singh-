// Small helpers for showing team members (no React, so they can be tested).

/** "Ravi Kumar" → "RK", "ravi@x.in" → "RA" */
export const initials = (nameOrEmail = '') => {
  const s = String(nameOrEmail).split('@')[0].replace(/[._-]+/g, ' ').trim();
  const parts = s.split(/\s+/).filter(Boolean);
  return (parts.length > 1 ? parts[0][0] + parts[1][0] : s.slice(0, 2)).toUpperCase();
};

/** A stable colour per person, for avatars. */
export const avatarColor = (key = '') => {
  let h = 0;
  for (const ch of String(key)) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return `hsl(${h} 55% 45%)`;
};
