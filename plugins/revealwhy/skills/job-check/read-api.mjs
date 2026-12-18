// A companion API is never a page, credential destination or asset host.
export function permitsApiRead(u, method, kind, headers) {
  return ['GET', 'HEAD', 'OPTIONS'].includes(method) &&
    ['xhr', 'fetch'].includes(kind) && !u.username && !u.password &&
    ![...Object.keys(headers), ...u.searchParams.keys()].some(k => /^(?:_method|(?:x-)?(?:http-)?method(?:-override)?)$/i.test(k)) &&
    (!headers['access-control-request-method'] || ['GET', 'HEAD'].includes(headers['access-control-request-method']));
}
