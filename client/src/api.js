export class ApiError extends Error {
  constructor(status, error) {
    super(error?.message ?? 'Request failed');
    this.name = 'ApiError';
    this.status = status;
    this.code = error?.code;
    this.details = error?.details ?? [];
    this.requestId = error?.requestId;
  }
}

export async function api(path, options = {}) {
  const headers = new Headers(options.headers ?? {});
  if (options.body && !(options.body instanceof FormData)) headers.set('content-type', 'application/json');
  const response = await fetch(path, {
    ...options,
    headers,
    credentials: 'include',
    body: options.body && typeof options.body !== 'string' ? JSON.stringify(options.body) : options.body,
  });
  if (response.status === 204) return null;
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(response.status, payload?.error);
  if (payload && Object.hasOwn(payload, 'nextCursor')) return payload;
  return payload?.data ?? payload;
}

export const queryKeys = {
  me: ['me'],
  stats: ['stats'],
  events: ['events'],
  event: (id) => ['event', id],
  deliveries: ['deliveries'],
  sources: ['sources'],
  system: ['system'],
};
