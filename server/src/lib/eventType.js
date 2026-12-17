const MAX_LENGTH = 100;

/**
 * Best-effort label for an incoming webhook such as "push", "issues.opened" or "payment.succeeded".
 * Uses well-known provider headers first, then a `type`/`event` field in a JSON body.
 */
export function detectEventType(headers, body) {
  const get = (name) => headers.find((header) => header.name.toLowerCase() === name)?.value;
  let parsed = null;
  try {
    if (body?.length) parsed = JSON.parse(body.toString('utf8'));
  } catch {
    parsed = null;
  }
  const action = typeof parsed?.action === 'string' ? parsed.action : null;

  const github = get('x-github-event');
  if (github) return (action ? `${github}.${action}` : github).slice(0, MAX_LENGTH);

  const explicit = get('x-event-type') ?? get('x-gitlab-event') ?? get('x-shopify-topic');
  if (explicit) return explicit.slice(0, MAX_LENGTH);

  const fromBody = [parsed?.type, parsed?.event, action].find((value) => typeof value === 'string' && value);
  return fromBody ? fromBody.slice(0, MAX_LENGTH) : null;
}
