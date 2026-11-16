import { Navigate, useLocation } from 'react-router-dom';

// Old addresses keep working: bookmarks, links in alert emails (/calls, /inbox?c=…)
// and alerts saved before the menu was simplified. The ?query and #hash are kept.
export default function Redirect({ to }) {
  const { search, hash } = useLocation();
  const [path, ownSearch] = to.split('?');
  const merged = new URLSearchParams(search);
  new URLSearchParams(ownSearch ?? '').forEach((v, k) => merged.set(k, v));
  const qs = merged.toString();
  return <Navigate to={{ pathname: path, search: qs ? `?${qs}` : '', hash }} replace />;
}
