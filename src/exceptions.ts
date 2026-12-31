import axios from 'axios';

class PanasonicBaseException extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PanasonicBaseException';
  }
}

export class PanasonicRefreshTokenNotFound extends PanasonicBaseException {
  constructor(){
    super('Refresh token not existed. You may need to login again.');
    this.name = 'PanasonicRefreshTokenNotFound';
  }
}

/** Whether a login failed because the server refused it, not for an outage or the rate limit. */
export function isRefusal(error: unknown): boolean {
  if (!axios.isAxiosError(error)) {
    return true;
  }
  const status = error.response?.status;
  return status !== undefined && status < 500 && status !== 429;
}

/**
 * A request failed because of a global condition (full queue, rate-limit
 * pause, client shutdown) rather than the targeted device. Accessories must
 * not treat these as a device failure (no 'Not Responding').
 */
export class TransientApiError extends PanasonicBaseException {
  constructor(message: string) {
    super(message);
    this.name = 'TransientApiError';
  }
}
