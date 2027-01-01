/* eslint-disable import/no-unresolved, node/no-missing-import, import/extensions */
import fs from 'fs';
import http from 'http';
import path from 'path';

const FAVICON_LINK = '<link rel="icon" type="image/png" sizes="32x32" href="/favicon.png">';

const versions = new Map<string, string>();

/** The version in app.json, or an empty text; read once per app folder. */
function appVersion(appDir: string): string {
  let version = versions.get(appDir);
  if (version === undefined) {
    try {
      version = String(JSON.parse(fs.readFileSync(path.join(appDir, 'app.json'), 'utf8')).version ?? '');
    } catch {
      version = '';
    }
    versions.set(appDir, version);
  }
  return version;
}

/**
 * What every dashboard page gets in its head: the logo of the app, including when navigating to another tab, and the
 * version that public/page-bar.js shows.
 */
export function withDashboardHead(html: string, appDir: string): string {
  const icon = /<link\b[^>]*\brel=["'](?:shortcut )?icon["'][^>]*>/i;
  const version = appVersion(appDir).replace(/[^\w.+-]/g, '');
  const meta = version ? `  <meta name="app-version" content="${version}">\n` : '';
  const link = icon.test(html) ? '' : `  ${FAVICON_LINK}\n`;
  return html.replace(icon, FAVICON_LINK).replace(/<\/head>/i, `${link}${meta}</head>`);
}

export async function serveDashboardFavicon(appDir: string, res: http.ServerResponse): Promise<void> {
  try {
    const icon = await fs.promises.readFile(path.join(appDir, 'assets', 'dashboard-favicon.png'));
    res.writeHead(200, {
      'Content-Type': 'image/png',
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(icon);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  }
}
