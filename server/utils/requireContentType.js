// Only accept request bodies that a web page on another site cannot send without a CORS preflight.
// A cross-origin form or fetch() can send text/plain, multipart or urlencoded bodies silently ("simple requests"),
// so routes that take raw uploads must insist on a specific type instead of accepting anything.
export function requireContentType(allowed) {
  return (req, res, next) => {
    const type = (req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    if (allowed.includes(type)) return next();
    res.status(415).json({ error: `Unsupported content type. Send ${allowed.join(' or ')}.` });
  };
}

export const BINARY_TYPES = ['application/octet-stream', 'application/json'];
export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/octet-stream'];
