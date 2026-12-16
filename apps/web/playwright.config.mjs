import {defineConfig,devices} from '@playwright/test';
export default defineConfig({
 testDir:'./e2e/preview',timeout:30000,workers:1,retries:0,
 use:{baseURL:'http://127.0.0.1:4173',trace:'retain-on-failure'},
 projects:[{name:'desktop',use:{...devices['Desktop Chrome']}},{name:'mobile',use:{...devices['iPhone 13']}}],
 webServer:{command:'npm run dev:preview -- --port 4173 --strictPort',url:'http://127.0.0.1:4173',reuseExistingServer:false,timeout:60000}
});
