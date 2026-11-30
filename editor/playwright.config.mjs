import {defineConfig} from '@playwright/test';
export default defineConfig({
  testDir:'./tests',testMatch:'transport.spec.mjs',fullyParallel:false,workers:1,retries:0,timeout:45000,
  outputDir:'../.work/p3-browser-tests/results',
  reporter:[['list'],['json',{outputFile:'../.work/p3-browser-tests/playwright.json'}],['./tests/transport-reporter.mjs']],
  use:{browserName:'chromium',channel:'chromium',baseURL:'http://127.0.0.1:4190',viewport:{width:1440,height:1000},screenshot:'on',trace:'retain-on-failure'},
  globalSetup:'./tests/freeze-inputs.mjs',
  webServer:{command:'P3_TEST_PORT=4190 P3_TEST_DIST=../.work/p3-browser-tests/dist P3_TEST_RUNTIME_DIST=../.work/p3-browser-tests/runtime-dist node tests/server.mjs',url:'http://127.0.0.1:4190/health',reuseExistingServer:false}
});
