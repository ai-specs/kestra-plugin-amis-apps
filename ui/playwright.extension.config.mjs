import {defineConfig} from '@playwright/test';
export default defineConfig({
  testDir: './tests',
  outputDir: 'test-results-extension',
  testMatch: 'extension.spec.mjs',
  fullyParallel: false,
  workers: 1,
  timeout: 30000,
  reporter: [['list'], ['json', {outputFile: 'reports/extension-chromium.json'}], ['html', {outputFolder: 'reports/extension-chromium-html', open: 'never'}]],
  use: {browserName: 'chromium', channel: 'chromium', screenshot: 'on', trace: 'retain-on-failure'}
});
