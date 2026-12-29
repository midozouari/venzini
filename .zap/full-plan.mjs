// Writes the plan of the ZAP Automation Framework for one part of the full scan (.zap/full.sh).
import { readFileSync, writeFileSync } from 'node:fs';

const out = process.argv[2];
const { PATHS, DELAY, SESSION, SITE, PART, MINUTES } = process.env;
const pages = PART === 'pages';

if (!pages) {
  // Only the operations of this part, with the IDs of a real plan in the addresses.
  const doc = JSON.parse(readFileSync(`${out}/openapi.json`, 'utf8'));
  const plan = JSON.parse(readFileSync(`${out}/plan.json`, 'utf8'));
  const stop = plan.routes[0].stops[0];
  const ids = { '/plans/{id}': `/plans/${plan.plan.plan_id}`, '{stopId}': stop.stop_id };
  const wanted = new RegExp(PATHS);
  doc.paths = Object.fromEntries(
    Object.entries(doc.paths)
      .filter(([path]) => wanted.test(path) && !path.endsWith('/auth/logout'))
      .map(([path, operations]) => {
        // GET and POST /plans have their own speed (.zap/full.sh).
        if (path === '/api/v1/plans')
          operations = PART === 'newplan' ? { post: operations.post } : { get: operations.get };
        const real = Object.entries(ids).reduce((p, [from, to]) => p.replace(from, to), path);
        for (const op of Object.values(operations))
          op.parameters = op.parameters?.filter(
            (p) => p.in !== 'path' || real.includes(`{${p.name}}`),
          );
        return [real, operations];
      }),
  );
  doc.servers = [{ url: SITE }];
  console.log(`Operations: ${Object.values(doc.paths).flatMap((o) => Object.keys(o)).length}`);
  writeFileSync(`${out}/target.json`, JSON.stringify(doc));
}

const header = (description, name, value) => ({
  description,
  matchType: 'req_header',
  matchString: name,
  matchRegex: false,
  replacementString: value,
});
const plan = {
  env: {
    contexts: [
      {
        name: 'venzini',
        urls: [SITE],
        includePaths: [`${SITE}.*`],
        // The login has a part of its own, at the speed of its limit.
        excludePaths: [`${SITE}/api/v1/auth/log${PART === 'login' ? 'out' : '(out|in)'}.*`],
      },
    ],
    parameters: { failOnError: true, failOnWarning: false, progressToStdout: true },
  },
  jobs: [
    {
      type: 'replacer',
      parameters: { deleteAllRules: true },
      rules: [
        header('csrf', 'X-Requested-With', 'venzini'),
        ...(SESSION ? [header('session', 'Cookie', `vz_session=${SESSION}`)] : []),
      ],
    },
    ...(pages
      ? [
          { type: 'spider', parameters: { context: 'venzini', url: SITE, maxDuration: 3 } },
          {
            type: 'spiderAjax',
            parameters: {
              context: 'venzini',
              url: SITE,
              maxDuration: 8,
              numberOfBrowsers: 1,
              eventWait: 1500,
              // It would end the session of the scan.
              excludedElements: [{ description: 'logout', element: 'button', text: 'Log out' }],
            },
          },
        ]
      : [
          {
            type: 'openapi',
            parameters: { apiFile: '/zap/wrk/target.json', targetUrl: SITE, context: 'venzini' },
          },
        ]),
    { type: 'passiveScan-wait', parameters: { maxDuration: 5 } },
    {
      type: 'activeScan',
      parameters: {
        context: 'venzini',
        maxScanDurationInMins: Number(MINUTES),
        delayInMs: Number(DELAY),
        threadPerHost: 1,
        maxAlertsPerRule: 20,
      },
    },
    { type: 'passiveScan-wait', parameters: { maxDuration: 5 } },
    ...['traditional-json', 'traditional-html'].map((template) => ({
      type: 'report',
      parameters: {
        template,
        reportDir: '/zap/wrk',
        reportFile: `report.${template.split('-')[1]}`,
        reportTitle: `Venzini, full scan`,
      },
    })),
  ],
};
// JSON is YAML too.
writeFileSync(`${out}/plan.yaml`, JSON.stringify(plan, null, 2));
