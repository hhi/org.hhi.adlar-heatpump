/* eslint-disable import/prefer-default-export */
/** A refused request: the HTTP status and a code that names the reason. */
export class DashboardRequestError extends Error {
  constructor(public readonly status: number, public readonly code: string, public readonly retryAfterS?: number) {
    super(code);
  }
}
