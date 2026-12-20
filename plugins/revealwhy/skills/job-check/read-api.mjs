// A companion API is never a page, credential destination or asset host.
export function permitsApiRead(u, method, kind, headers) {
  return ['GET', 'HEAD', 'OPTIONS'].includes(method) &&
    ['xhr', 'fetch'].includes(kind) && !u.username && !u.password &&
    ![...Object.keys(headers), ...u.searchParams.keys()].some(k => /^(?:_method|(?:x-)?(?:http-)?method(?:-override)?)$/i.test(k)) &&
    (!headers['access-control-request-method'] || ['GET', 'HEAD'].includes(headers['access-control-request-method']));
}

// A setup-only grant, separate from ordinary inspection. Never accept a URL,
// method override or arbitrary product fields from the caller.
export function ownerSetupRequest(request, frameOrigin) {
  if (frameOrigin !== 'https://my.revealwhy.com' ||
      request.url() !== 'https://beta.revealwhy.com/api/products' ||
      !['fetch','xhr'].includes(request.resourceType())) return false;
  const h=request.headers();
  if (Object.keys(h).some(k=>/method|override/i.test(k) && k!=='access-control-request-method')) return false;
  if (request.method()==='OPTIONS') return h['access-control-request-method']==='POST';
  if (request.method()!=='POST' || !/^application\/json(?:;|$)/i.test(h['content-type']||'') ||
      !/^Bearer /i.test(h.authorization||'')) return false;
  try {
    const body=JSON.parse(request.postData());
    return Object.keys(body).length===1 && ['https://my.revealwhy.com','https://my.revealwhy.com/'].includes(body.address);
  } catch { return false; }
}

// An owner may seed only a single unambiguous managed demo workspace.
// Never accept the target product identifier from the caller.
export function ownedDemo(products) {
  const owned = Array.isArray(products) && products.filter(p =>
    p?.owned === true && p.address === 'https://my.revealwhy.com' &&
    typeof p.id === 'string' && /^[a-f0-9-]{36}$/i.test(p.id));
  return owned?.length === 1 ? owned[0].id : undefined;
}

export function firstJourneyRequest(request, origin, product) {
  if (!product || origin !== 'https://my.revealwhy.com' ||
      request.url() !== 'https://beta.revealwhy.com/api/projects/' + product + '/jobs' ||
      !['fetch','xhr'].includes(request.resourceType())) return false;
  const h=request.headers();
  if (Object.keys(h).some(k=>/method|override/i.test(k) && k!=='access-control-request-method')) return false;
  if (request.method()==='OPTIONS') return h['access-control-request-method']==='PUT';
  if (request.method()!=='PUT' || !/^application\/json(?:;|$)/i.test(h['content-type']||'') ||
      !/^Bearer /i.test(h.authorization||'')) return false;
  try {
    const body=JSON.parse(request.postData());
    return body.base_version===null && body.schema==='job-list/1' && body.source==='pasted' &&
      Array.isArray(body.jobs) && body.jobs.length===1 && Array.isArray(body.roles) && body.roles.length===1 &&
      Object.keys(body).every(k=>['base_version','schema','source','jobs','roles'].includes(k));
  } catch {return false;}
}
