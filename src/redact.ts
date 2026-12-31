import type { AxiosError } from 'axios';

// Users post their debug log in public issues, so nothing in it may give
// access to an account or tell where somebody lives.
const PRIVATE_KEYS = new Set([
  'cptoken', 'refreshtoken', 'auth', 'apptoken', 'memid', 'pw', 'password', 'email',
  'latlng', 'city', 'area', 'address',
]);

/** API data as text for the debug log, with everything private blanked out. */
export function redact(data: unknown): string {
  return JSON.stringify(data, (key, value) =>
    (PRIVATE_KEYS.has(key.toLowerCase()) && value ? '***' : value)) ?? String(data);
}

/**
 * A failed request for the debug log. The error itself must not be logged: it
 * carries the request, with the password or the session token.
 */
export function describeRequestError(error: AxiosError): string {
  const { config, response } = error;
  return `${config?.method?.toUpperCase() ?? 'Request'} ${config?.url ?? ''} failed: `
    + error.message + (response?.data !== undefined ? ` ${redact(response.data)}` : '');
}
