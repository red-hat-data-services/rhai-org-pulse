const { randomBytes } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { createInsightsData } = require('./insights-data');

const GRAPH_PLACEHOLDER = '__WORKFLOW_VALIDATION_INSIGHTS_DATA__';
// Published portal renderer from workflow-validation-insights (ad91aab), including its bundled D3.
const REPORT_TEMPLATE = readFileSync(join(__dirname, 'assets/insights-report.html'), 'utf8');
const REPORT_THEME = readFileSync(join(__dirname, 'assets/insights-orgpulse.css'), 'utf8');
const THEMED_REPORT = REPORT_TEMPLATE.replace('</head>', () => `<style id="org-pulse-theme">${REPORT_THEME}</style></head>`);
const REPORT_POLICY = [
  "default-src 'none'",
  "style-src 'unsafe-inline'",
  'img-src data: https://www.redhat.com',
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'self'",
  'sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox'
].join('; ');

function renderReport(graph, nonce) {
  // Encode characters that can change how the browser parses an inline script.
  const json = JSON.stringify(graph).replace(/[<>&'\u2028\u2029]/g,
    character => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`);
  return THEMED_REPORT.replace(/^<script>$/gm, `<script nonce="${nonce}">`)
    .replace(GRAPH_PLACEHOLDER, () => json);
}

function registerInsightsReport(router, { requireAuth, registerRefresh, demoMode, ...storage }) {
  const data = demoMode ? null : createInsightsData(storage);
  if (data) {
    registerRefresh?.('insights-report', {
      cadence: '1h',
      description: 'Refreshes the Workflow Validation Customers report from Insights.',
      handler: data.refresh
    });
  }

  /**
   * @openapi
   * /api/modules/workflow-validation/insights-report:
   *   get:
   *     summary: Render the Workflow Validation Insights report with the current or last saved graph
   *     tags: [Workflow Validation]
   *     responses:
   *       200: { description: Published report HTML }
   *       503: { description: The report graph is unavailable }
   */
  router.get('/insights-report', requireAuth, async function (_req, res) {
    const nonce = randomBytes(18).toString('base64');
    res.set('Content-Security-Policy', `${REPORT_POLICY}; script-src 'nonce-${nonce}'`);
    res.set('Cache-Control', 'private, no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Referrer-Policy', 'no-referrer');
    const graph = await data?.getGraph();
    if (!graph) {
      return res.status(503).type('html').send('<p>Workflow Validation Insights is temporarily unavailable.</p>');
    }
    return res.type('html').send(renderReport(graph, nonce));
  });
}

module.exports = { registerInsightsReport };
