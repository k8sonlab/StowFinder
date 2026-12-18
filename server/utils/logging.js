import { randomUUID } from 'node:crypto';

export function debugLog(...args) {
  if (process.env.NODE_ENV !== 'production') console.debug(...args);
}

// Ties the proxy's log line, this server's access line and any audit line of one request together.
// An id from the proxy is reused when it looks sane; anything else is replaced.
const SAFE_REQUEST_ID = /^[A-Za-z0-9._-]{8,64}$/;

export function requestIdFor(req) {
  const incoming = req.headers?.['x-request-id'];
  return typeof incoming === 'string' && SAFE_REQUEST_ID.test(incoming) ? incoming : randomUUID();
}

// Header text is logged for investigations but cut short and never trusted
export const clip = (value, length = 200) => (typeof value === 'string' && value ? value.slice(0, length) : undefined);

export function accessLog(req, res, next) {
  const started = process.hrtime.bigint();
  const method = req.method;
  const path = req.originalUrl.split('?')[0];
  const remoteAddress = req.socket.remoteAddress;
  req.id = requestIdFor(req);
  res.setHeader?.('X-Request-Id', req.id);
  let logged = false;
  const log = () => {
    if (logged) return;
    logged = true;
    const aborted = !res.writableFinished;
    console.log(JSON.stringify({
      type: 'access',
      timestamp: new Date().toISOString(),
      method,
      path,
      status: aborted ? 499 : res.statusCode,
      duration_ms: Number(process.hrtime.bigint() - started) / 1e6,
      request_id: req.id,
      remote_address: remoteAddress,
      forwarded_for: clip(req.headers?.['x-forwarded-for']),
      user_agent: clip(req.headers?.['user-agent']),
      bytes: Number(res.getHeader?.('content-length')) || undefined,
      ...(aborted ? { aborted: true } : {})
    }));
  };
  res.once('finish', log);
  res.once('close', log);
  next();
}
