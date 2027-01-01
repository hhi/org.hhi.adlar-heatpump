/** The Aurora II and Tuya pages load the same stylesheets. Only these paths are served. */
export const DASHBOARD_PAGE_STYLES: Record<string, string> = {
  '/': 'dashboard.css',
  '/live': 'dashboard-live.css',
  '/interactive': 'dashboard-interactive.css',
  '/expert': 'dashboard-expert.css',
  '/changelog': 'dashboard-changelog.css',
  '/heating-curve': 'heating_curve_line.css',
  '/processchema': 'dashboard-schema.css',
};

/** Every stylesheet that is served: those of the pages and that of the bar that all pages share. */
export const DASHBOARD_STYLES = [...Object.values(DASHBOARD_PAGE_STYLES), 'page-bar.css'];
