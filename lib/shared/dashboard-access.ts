/* eslint-disable import/no-unresolved, node/no-missing-import, import/extensions */
import { createHash, randomInt, timingSafeEqual } from 'crypto';
import http from 'http';
import de from '../../locales/de.json';
import en from '../../locales/en.json';
import fr from '../../locales/fr.json';
import nl from '../../locales/nl.json';
import { DashboardRequestError } from './dashboard-request-error';

export { DashboardRequestError };

/**
 * Protection shared by the local live monitoring servers (Aurora I/II Modbus, Aurora III, Tuya).
 *
 * Reading is open to everyone on the home network. Every route that writes to the heat pump requires the
 * access code of the device, and no request from the page of another website is accepted.
 */

/** Read-only device setting that shows the code. */
export const ACCESS_CODE_SETTING = 'dashboard_access_code';
/** Checkbox that replaces the code. */
export const ACCESS_CODE_RENEW_SETTING = 'dashboard_access_code_renew';
export const ACCESS_CODE_HEADER = 'x-adlar-access-code';
export const DASHBOARD_BODY_LIMIT = 4096;

// Without 0/O, 1/I/L: the code is copied by hand from the Homey app
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8;
const MAX_FAILED_ATTEMPTS = 5;
const BLOCK_MS = 60_000;
const MAX_TRACKED_CLIENTS = 200;
const RECEIVE_TIMEOUT_MS = 10_000;

const TEXTS: Record<string, typeof en.dashboardAccess> = {
  en: en.dashboardAccess, nl: nl.dashboardAccess, de: de.dashboardAccess, fr: fr.dashboardAccess,
};

function accessTexts(acceptLanguage = 'en'): typeof en.dashboardAccess {
  const language = acceptLanguage.split(',')
    .map((tag) => tag.split(';')[0].trim().toLowerCase().split('-')[0])
    .find((tag) => Object.prototype.hasOwnProperty.call(TEXTS, tag)) ?? 'en';
  return TEXTS[language];
}

/** Localized explanation for the page; a missing or wrong code also gets the texts of the question. */
export function describeRequestError(error: DashboardRequestError, acceptLanguage?: string): {
  code: string; message: string; prompt?: typeof en.dashboardAccess.prompt;
} {
  const { prompt, errors } = accessTexts(acceptLanguage);
  const text = (errors as Record<string, string>)[error.code] ?? errors.invalid_request;
  return {
    code: error.code,
    message: text.replace('__seconds__', String(error.retryAfterS ?? '')),
    ...(error.status === 401 ? { prompt } : {}),
  };
}

/** Do not keep a connection open for a request that was refused, nor receive the rest of it. */
export function setRequestErrorHeaders(res: http.ServerResponse, error: DashboardRequestError): void {
  res.setHeader('Connection', 'close');
  if (error.retryAfterS !== undefined) res.setHeader('Retry-After', String(error.retryAfterS));
}

/** Limits how long a client may take to send a request. */
export function limitReceiveTime(server: http.Server): void {
  server.requestTimeout = RECEIVE_TIMEOUT_MS;
  server.headersTimeout = RECEIVE_TIMEOUT_MS;
}

/**
 * Browsers name the page that sends a POST in `Origin`; only the dashboard's own pages may. Programs
 * outside a browser send no origin: for them the access code decides.
 */
export function assertOwnOrigin(req: http.IncomingMessage): void {
  const { origin, host } = req.headers ?? {};
  if (origin === undefined) return;
  let originHost: string | null = null;
  try {
    originHost = new URL(origin).host;
  } catch {
    // 'null' (a sandboxed page or a local file) is not our page
  }
  if (!originHost || originHost !== host?.toLowerCase()) throw new DashboardRequestError(403, 'foreign_origin');
}

/** Reads a JSON object of at most DASHBOARD_BODY_LIMIT bytes; stops receiving as soon as it is larger. */
export async function readDashboardBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  if (!/^application\/json\s*(;|$)/i.test(req.headers['content-type'] ?? '')) {
    throw new DashboardRequestError(415, 'invalid_request');
  }
  if (Number(req.headers['content-length']) > DASHBOARD_BODY_LIMIT) throw new DashboardRequestError(413, 'too_large');

  const content = await new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const onData = (chunk: Buffer) => {
      size += chunk.length;
      if (size > DASHBOARD_BODY_LIMIT) {
        req.removeListener('data', onData);
        req.pause();
        reject(new DashboardRequestError(413, 'too_large'));
        return;
      }
      chunks.push(chunk);
    };
    req.on('data', onData);
    req.once('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.once('error', reject);
  });

  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new DashboardRequestError(400, 'invalid_request');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new DashboardRequestError(400, 'invalid_request');
  return parsed as Record<string, unknown>;
}

const normalizeCode = (code: unknown): string => (typeof code === 'string' ? code.toUpperCase().replace(/[^A-Z0-9]/g, '') : '');
const digest = (code: string): Buffer => createHash('sha256').update(code).digest();

/** Checks the access code of write requests and slows down guessing, per client address. */
export class DashboardAccessGuard {
  private readonly failures = new Map<string, { count: number; blockedUntil: number }>();

  /** Throws unless the request carries the code. Without a known code nothing can be written. */
  authorize(req: http.IncomingMessage, expectedCode: unknown): void {
    const expected = normalizeCode(expectedCode);
    if (expected.length !== CODE_LENGTH) throw new DashboardRequestError(503, 'access_code_unavailable');

    const client = req.socket?.remoteAddress ?? 'unknown';
    const previous = this.failures.get(client);
    const blockedMs = (previous?.blockedUntil ?? 0) - Date.now();
    if (blockedMs > 0) throw new DashboardRequestError(429, 'access_code_blocked', Math.ceil(blockedMs / 1000));

    const given = normalizeCode(req.headers?.[ACCESS_CODE_HEADER]);
    if (!given) throw new DashboardRequestError(401, 'access_code_required');
    if (timingSafeEqual(digest(given), digest(expected))) {
      this.failures.delete(client);
      return;
    }

    const count = (previous?.count ?? 0) + 1;
    const blocked = count >= MAX_FAILED_ATTEMPTS;
    this.failures.delete(client);
    this.failures.set(client, { count: blocked ? 0 : count, blockedUntil: blocked ? Date.now() + BLOCK_MS : 0 });
    if (this.failures.size > MAX_TRACKED_CLIENTS) this.failures.delete(this.failures.keys().next().value as string);
    throw new DashboardRequestError(401, 'access_code_invalid');
  }
}

export function generateAccessCode(): string {
  const code = Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
  return `${code.slice(0, CODE_LENGTH / 2)}-${code.slice(CODE_LENGTH / 2)}`;
}

/** What a device offers to keep its code; matches Homey.Device structurally. */
export interface AccessCodeTarget {
  getSetting(key: string): unknown;
  setSettings(settings: Record<string, unknown>): Promise<void>;
}

/** Gives the device a code when it has none yet, or a new one when asked. The code itself is never logged. */
export async function ensureAccessCode(target: AccessCodeTarget, renew = false): Promise<void> {
  if (!renew && normalizeCode(target.getSetting(ACCESS_CODE_SETTING)).length === CODE_LENGTH) return;
  await target.setSettings({ [ACCESS_CODE_SETTING]: generateAccessCode(), [ACCESS_CODE_RENEW_SETTING]: false });
}
