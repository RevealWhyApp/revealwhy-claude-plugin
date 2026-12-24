// A companion API is never a page, credential destination or asset host.
export function permitsApiRead(u, method, kind, headers) {
  return ['GET', 'HEAD', 'OPTIONS'].includes(method) &&
    ['xhr', 'fetch'].includes(kind) && !u.username && !u.password &&
    ![...Object.keys(headers), ...u.searchParams.keys()].some(k => /^(?:_method|(?:x-)?(?:http-)?method(?:-override)?)$/i.test(k)) &&
    (!headers['access-control-request-method'] || ['GET', 'HEAD'].includes(headers['access-control-request-method']));
}

// A setup-only grant, separate from ordinary inspection. Never accept a URL,
// method override or arbitrary product fields from the caller.
// Slots 2 to 5 come from the hosted runner's own configuration (JC_MANAGED_SITES, four https origins), never
// from the caller. Without it, RevealWhy's own sites.
const slotSites = (process.env.JC_MANAGED_SITES || '').split(',').map(s => s.trim()).filter(s => /^https:\/\/[a-z0-9.-]+$/.test(s));
const managedSites = ['https://my.revealwhy.com', ...(slotSites.length === 4 ? slotSites : ['https://revealwhy.com','https://beta.revealwhy.com',
  'https://revealwhy-practice-sknkcga5ua-uc.a.run.app','https://revealwhy-testsite-sknkcga5ua-uc.a.run.app'])];
export function ownerSetupRequest(request, frameOrigin, slot='1') {
  if(typeof slot!=='string'|| !/^[1-5]$/.test(slot))return false;
  const site=managedSites[Number(slot)-1];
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
    return Object.keys(body).length===1 && [site,site+'/'].includes(body.address);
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

// A team fixture can expose only a single demo product. Require the workspace
// from the signed-in product list, never a caller-provided workspace or address.
export function teamWorkspace(products) {
  if (!Array.isArray(products) || products.length !== 1 || !ownedDemo(products)) return;
  const p = products[0];
  if (p.viewer_is_owner === true && typeof p.workspace_id === 'string' &&
      /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(p.workspace_id)) return p.workspace_id;
}

export function teamRequest(request, origin, {workspace, member, token, previewed}) {
  if (origin !== 'https://my.revealwhy.com' || !['fetch','xhr'].includes(request.resourceType())) return;
  const path = request.url(), api='https://beta.revealwhy.com/api/';
  const op = workspace && member && path === api+'organizations/'+workspace+'/invites' ? 'invite'
    : token && /^[a-f0-9]{64}$/.test(token) && path === api+'organization-invites/preview' ? 'preview'
    : token && previewed && /^[a-f0-9]{64}$/.test(token) && path === api+'organization-invites/accept' ? 'accept' : null;
  if (!op) return;
  const h=request.headers();
  if (Object.keys(h).some(k=>/method|override/i.test(k) && k!=='access-control-request-method')) return;
  if (request.method()==='OPTIONS') return h['access-control-request-method']==='POST' ? 'options' : undefined;
  if (request.method()!=='POST' || !/^application\/json(?:;|$)/i.test(h['content-type']||'') ||
      !/^Bearer /i.test(h.authorization||'')) return;
  try {
    const b=JSON.parse(request.postData());
    if (op==='invite' ? b.role==='member' && b.email===member && Object.keys(b).length===2
      : b.token===token && Object.keys(b).length===1) return op;
  } catch { /* malformed input */ }
}

// One assistant approval for the managed owner of RevealWhy's own test workspace.
// The code is bound when the walk starts, never taken from the page or a step.
// Only a sign-in request for an existing owned product: no new product, staging
// grant, extension of another connection, denial or second approval.
export const ACCESS_CODE = /^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/;
// The assistant's approval page opened by the access_link step: the main-frame GET of the exact link only.
// The general guard never opens a link with a code in it, since such links usually act when opened.
export function accessLinkNavigation(request, mainFrame, code) {
  return typeof code === 'string' && ACCESS_CODE.test(code) && request.method() === 'GET' &&
    request.isNavigationRequest() && request.frame() === mainFrame && !request.redirectedFrom() &&
    request.url() === 'https://my.revealwhy.com/app/start?code=' + code;
}
export function accessApprovalRequest(request, frameOrigin, code) {
  if (typeof code !== 'string' || !ACCESS_CODE.test(code) || frameOrigin !== 'https://my.revealwhy.com' ||
      request.url() !== 'https://beta.revealwhy.com/api/free/approve' ||
      !['fetch','xhr'].includes(request.resourceType())) return;
  const h=request.headers();
  if (Object.keys(h).some(k=>/method|override/i.test(k) && k!=='access-control-request-method')) return;
  if (request.method()==='OPTIONS') return h['access-control-request-method']==='POST' ? 'options' : undefined;
  if (request.method()!=='POST' || !/^application\/json(?:;|$)/i.test(h['content-type']||'') ||
      !/^Bearer /i.test(h.authorization||'')) return;
  try {
    const b=JSON.parse(request.postData());
    if (!b || typeof b!=='object' || Array.isArray(b) ||
        !Object.keys(b).every(k=>['user_code','project_id','extra_scopes'].includes(k)) ||
        b.user_code!==code || typeof b.project_id!=='string' || !/^[a-f0-9-]{36}$/i.test(b.project_id) ||
        (b.extra_scopes!==undefined && (!Array.isArray(b.extra_scopes) || b.extra_scopes.length>12 ||
          !b.extra_scopes.every(s=>typeof s==='string' && /^(?:read|run|write):[a-z_]{1,24}$/.test(s)))))
      return;
    return 'approve';
  } catch { /* malformed input */ }
}
