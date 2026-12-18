// Some OIDC clients return to the site's root. Match the exact OAuth request,
// not a path heuristic, before treating a one-time code as an identity return.
export function identityReturn(site, providers) {
  let pending, target;
  return {
    observe(url) {
      const u = new URL(url);
      if (!providers.has(u.origin) || !/\/authorize\/?$/.test(u.pathname)) return;
      pending = target = undefined;
      const q = u.searchParams;
      const state = q.get('state');
      if (!state || state.length < 8 || q.get('response_type') !== 'code' || !q.get('client_id')) return;
      if (['redirect_uri','state','response_type','client_id'].some(k => q.getAll(k).length !== 1)) return;
      let back;
      try { back = new URL(q.get('redirect_uri')); } catch { return; }
      if (back.origin !== site || back.username || back.password || back.hash || back.search) return;
      pending = { provider: u.origin, path: back.pathname, state };
    },
    redirect(from, next) {
      const u = new URL(next);
      if (u.origin !== site || !pending || new URL(from).origin !== pending.provider) return false;
      const p = pending;
      pending = undefined;
      const q = u.searchParams;
      if (u.username || u.password || u.hash || u.pathname !== p.path || q.get('state') !== p.state ||
          !q.get('code') || [...q.keys()].length !== 2) return false;
      target = u.href;
      return true;
    },
    matches(u) { return target !== undefined && u.href === target; },
    clear() { pending = target = undefined; }
  };
}
