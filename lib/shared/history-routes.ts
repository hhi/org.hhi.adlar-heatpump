/* eslint-disable import/no-unresolved, node/no-missing-import, import/extensions */
/**
 * The page with charts in live monitoring and the measured values it shows (v3.20.0, ADR-073)
 *
 * Reading only: nothing here writes to the heat pump or to the file, so no access code is needed. The file goes to the
 * browser as it is and the browser calculates; converting 31 days to JSON costs Homey twenty times as much.
 *
 * @module lib/shared/history-routes
 */
import { promises as fs } from 'fs';
import http from 'http';
import path from 'path';
import de from '../../locales/de.json';
import en from '../../locales/en.json';
import fr from '../../locales/fr.json';
import nl from '../../locales/nl.json';
import { withDashboardHead } from './dashboard-favicon';
import { HISTORY_TOTALS, HISTORY_VALUES } from './measurement-history';

const TEXTS: Record<string, typeof en.charts> = {
  en: en.charts, nl: nl.charts, de: de.charts, fr: fr.charts,
};

const FILES: Record<string, [name: string, type: string]> = {
  '/grafieken': ['dashboard-charts.html', 'text/html'],
  '/grafieken.html': ['dashboard-charts.html', 'text/html'],
  '/charts-data.js': ['charts-data.js', 'text/javascript'],
  '/charts.js': ['charts.js', 'text/javascript'],
  '/charts-settings.js': ['charts-settings.js', 'text/javascript'],
  '/styles/dashboard-charts.css': ['styles/dashboard-charts.css', 'text/css'],
};

/** The recorded settings and their changes, in the units that the user knows */
export interface SettingsOverview {
  settings: Array<{
    /** P57, or the address of a setting without a number; also the key of its name in the texts */
    code: string;
    address: string;
    /** The part of the list it is in, in charts.settings.groups; the settings of one group follow each other */
    group: string;
    /** The name in the documentation of the manufacturer */
    factoryName: string;
    unit: string;
    /** The lowest and the highest value, for a number of which the documentation gives both */
    range: [lowest: number, highest: number] | null;
    /** The texts for the values, in charts.settings.options */
    options: string | null;
    /** The heat pump uses a text for the value: the number is only how the history keeps it */
    isText?: boolean;
    /** The heat pump may adjust it itself, according to its heating curve */
    followsCurve: boolean;
    value: number;
    /** From this time on the changes are complete */
    since: number;
  }>;
  changes: Array<{ time: number; code: string; from: number | null; to: number; origin: string }>;
}

/** What differs on the page per type of heat pump */
export interface HistoryPage {
  /** Live monitoring has a page for the heating curve */
  hasHeatingCurve: boolean;
  /** Aurora III reports the speed of the fan, the others its frequency */
  fanUnit: 'Hz' | 'rpm';
  /** The names of the other pages, when live monitoring is not in Dutch only */
  navigation?: (language: string) => Record<string, string>;
  /** Several heat pumps in one live monitoring: all of them, and the one that is shown */
  devices?: Array<{ id: string; name: string }>;
  device?: string;
}

/** The heat pump of which the page shows the values */
export interface HistorySource {
  name(): string;
  timeZone(): string;
  isRecording(): boolean;
  /** The complete file; null when it can not be read */
  read(): Promise<Buffer | null>;
  /** The changes of the settings; null when they are not recorded */
  settings(): SettingsOverview | null;
}

function pageLanguage(acceptLanguage = 'en'): string {
  return acceptLanguage.split(',')
    .map((tag) => tag.split(';')[0].trim().toLowerCase().split('-')[0])
    .find((tag) => Object.prototype.hasOwnProperty.call(TEXTS, tag)) ?? 'en';
}

function sendJson(res: http.ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

/** Answers a GET request for the page, its files or the measured values. False: the path is not one of these. */
export async function serveHistory(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  url: string,
  publicDir: string,
  source: HistorySource | null,
  page: HistoryPage,
): Promise<boolean> {
  if (Object.prototype.hasOwnProperty.call(FILES, url)) {
    const [name, type] = FILES[url];
    const content = await fs.readFile(path.join(publicDir, name));
    res.writeHead(200, {
      'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff',
    });
    if (type === 'text/html') {
      const html = withDashboardHead(content.toString('utf8'), path.dirname(publicDir));
      res.end(page.hasHeatingCurve ? html : html.replace(/\s*<a href="\/heating-curve">.*?<\/a>/, ''));
    } else res.end(content);
    return true;
  }

  if (url === '/api/history/info') {
    // Live monitoring of Tuya lets the user choose a language
    const chosen = new URL(req.url ?? '/', 'http://localhost').searchParams.get('language');
    const language = pageLanguage(chosen ?? req.headers?.['accept-language']);
    sendJson(res, 200, {
      language,
      texts: TEXTS[language],
      connected: source !== null,
      recording: source?.isRecording() ?? false,
      name: source?.name() ?? '',
      timeZone: source?.timeZone() ?? 'UTC',
      values: HISTORY_VALUES,
      totals: HISTORY_TOTALS,
      fanUnit: page.fanUnit,
      navigation: page.navigation?.(language),
      devices: page.devices,
      device: page.device,
    });
    return true;
  }

  if (url === '/api/history/settings') {
    const overview = source?.settings() ?? null;
    if (overview) sendJson(res, 200, overview);
    else sendJson(res, 503, { error: 'not_available' });
    return true;
  }

  if (url === '/api/history') {
    const content = source?.isRecording() ? await source.read() : null;
    if (!content) {
      sendJson(res, 503, { error: 'not_available' });
      return true;
    }
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Length': content.length,
      'Cache-Control': 'no-store',
      // The clock of the browser may differ from the clock that made the records
      'X-Adlar-Time': String(Date.now()),
    });
    res.end(content);
    return true;
  }
  return false;
}
