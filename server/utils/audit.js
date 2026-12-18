import { clip } from './logging.js';
import { findAuditAction } from './auditActions.js';

// Audit lines are JSON on stdout like the access log, marked "type":"audit", so a log collector can route them
// to longer retention. Tests (and a future file or database sink) can swap the output.
const defaultSink = (line) => console.log(line);
let sink = defaultSink;
export function setAuditSink(fn) { sink = fn ?? defaultSink; }

export function writeAudit(entry) {
  sink(JSON.stringify({ type: 'audit', timestamp: new Date().toISOString(), ...entry }));
}

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

// Who made the request. There is no login yet, so this is the network address and browser; once users exist,
// set req.actor (e.g. { type: 'user', id }) before the response ends and it is recorded instead.
function actorOf(req) {
  return req.actor ?? {
    type: 'anonymous',
    ip: req.socket?.remoteAddress,
    forwarded_for: clip(req.headers?.['x-forwarded-for']),
    user_agent: clip(req.headers?.['user-agent'])
  };
}

// Records every change made through the API (and the full backup download), whether it worked or not.
// Reads are not audited; the access log already has them.
export function auditLog(req, res, next) {
  const started = process.hrtime.bigint();
  const method = req.method;
  const path = req.originalUrl.split('?')[0];
  const known = findAuditAction(method, path);
  if (!known && (READ_METHODS.has(method) || !path.startsWith('/api/'))) return next();

  // Keep the small JSON answer (new id, restored counts, error text) for the audit line
  let answer;
  const json = res.json.bind(res);
  res.json = (body) => { answer = body; return json(body); };

  let written = false;
  const write = () => {
    if (written) return;
    written = true;
    const aborted = !res.writableFinished;
    const status = res.statusCode;
    const ok = !aborted && status < 400;
    const body = answer && typeof answer === 'object' && !Array.isArray(answer) ? answer : {};
    writeAudit({
      request_id: req.id,
      action: known?.action ?? 'api.write',
      // "aborted": the client went away before the answer; the change may still have been made
      outcome: aborted ? 'aborted' : ok ? 'success' : 'failure',
      status: aborted ? undefined : status,
      resource: known?.resource,
      resource_id: known ? (known.match[1] ? safeDecode(known.match[1]) : body.id) : undefined,
      actor: actorOf(req),
      details: known ? clean(known.details(req, body, known.match)) : { method, path },
      ...(!ok && !aborted && typeof body.error === 'string' ? { reason: body.error.slice(0, 200) } : {}),
      duration_ms: Number(process.hrtime.bigint() - started) / 1e6
    });
  };
  res.once('finish', write);
  res.once('close', write);
  next();
}

function safeDecode(value) {
  try { return decodeURIComponent(value); } catch { return value; }
}

// Drop empty values so the line only says what is known
function clean(details) {
  return Object.fromEntries(Object.entries(details ?? {}).filter(([, value]) => value !== undefined && value !== null && value !== ''));
}
