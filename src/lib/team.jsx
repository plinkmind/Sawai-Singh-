// ─────────────────────────────────────────────────────────────
// Who is signed in, and what they may do.
//
//   const { me, isAdmin, members, memberName } = useTeam();
//
// • me        { user_id, email, name, role, active } for the signed-in person
// • isAdmin   true for admins. Before 020_team_roles.sql is run, everyone is
//             treated as an admin, so the app works exactly as before.
// • members   every active team member (for "Assign to" lists)
// • org       the organisation they belong to { id, name, public_key, agents_state }
// ─────────────────────────────────────────────────────────────
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { supabase } from './supabase';

const TeamContext = createContext({
  me: null, isAdmin: true, isOwner: false, members: [], org: null, ready: false, rolesOn: false, reload: () => {}, memberName: (e) => e ?? '',
});

export function TeamProvider({ session, children }) {
  const [state, setState] = useState({ me: null, members: [], org: null, ready: false, rolesOn: false, isOwner: false });

  const reload = useCallback(async () => {
    const user = session?.user;
    if (!user) return;
    const { data, error } = await supabase.from('team_members').select('*').order('name', { nullsFirst: false }).order('email');
    if (error) {
      // table not there yet → old behaviour: everyone is an admin
      setState({ me: { user_id: user.id, email: user.email, role: 'admin', active: true }, members: [], org: null, ready: true, rolesOn: false });
      return;
    }
    const all = data ?? [];
    const me = all.find((m) => m.user_id === user.id) ?? { user_id: user.id, email: user.email, role: 'rep', active: false };
    // the signed-in person's organisation (the database only ever shows their own)
    const { data: org } = await supabase.from('organizations').select('id, name, public_key, agents_state, agents_state_at').maybeSingle();
    // the owner of the app (admin of the original organisation) also sees Settings → Companies
    const { data: owner } = await supabase.rpc('is_platform_owner');
    setState({ me, members: all, org: org ?? null, ready: true, rolesOn: true, isOwner: owner === true });
  }, [session?.user]);

  useEffect(() => {
    reload();
    const ch = supabase.channel('team-members')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'team_members' }, reload)
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [reload]);

  const value = useMemo(() => {
    const byEmail = Object.fromEntries(state.members.map((m) => [m.email?.toLowerCase(), m]));
    return {
      ...state,
      isAdmin: state.me?.role === 'admin',
      activeMembers: state.members.filter((m) => m.active),
      reload,
      memberName: (email) => {
        if (!email) return '';
        const m = byEmail[String(email).toLowerCase()];
        return m?.name || String(email).split('@')[0];
      },
    };
  }, [state, reload]);

  return <TeamContext.Provider value={value}>{children}</TeamContext.Provider>;
}

export const useTeam = () => useContext(TeamContext);

export { initials, avatarColor } from './people.js';

/** Settings → Companies: only the owner of the app. */
export function OwnerOnly({ children }) {
  const { isOwner, ready } = useTeam();
  if (!ready) return <div className="center-screen muted">Loading…</div>;
  if (isOwner) return children;
  return <div className="page"><div className="card narrow"><h2>Not available</h2><p className="muted">Only the owner of PlinkMind Sales manages companies.</p></div></div>;
}

/** Shown instead of an admin-only page when a rep opens it. */
export function AdminOnly({ children }) {
  const { isAdmin, ready } = useTeam();
  if (!ready) return <div className="center-screen muted">Loading…</div>;
  if (isAdmin) return children;
  return (
    <div className="page">
      <div className="card narrow">
        <h2>Admins only</h2>
        <p className="muted">This page changes how the whole app works, so only admins can open it. Ask an admin if something here needs changing.</p>
      </div>
    </div>
  );
}
