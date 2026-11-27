const { themeCheckRun } = require('@shopify/theme-check-node');
const path = require('node:path');

async function main() {
  const root = path.resolve(__dirname, '..');
  const { offenses } = await themeCheckRun(root);

  if (offenses.length === 0) {
    console.log('Shopify Theme Check: 0 offenses found.');
    return;
  }

  for (const o of offenses) {
    console.error(`[severity=${o.severity}] ${o.check} ${o.uri}:${o.start.line + 1} - ${o.message}`);
  }
  process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
