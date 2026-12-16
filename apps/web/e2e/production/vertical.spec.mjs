import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {stat} from 'node:fs/promises';
// Target contract for F02-U04; fails today until real stack implements it.
// No mocks; run only against disposable local event. Fixture must be synthetic.
test('E01/E05 manual photo publishes across independent clients, then hide/restore',async({browser,request,baseURL})=>{
 const health=await request.get('/api/health');
 expect(health.ok()).toBeTruthy();
 expect(await health.json()).toMatchObject({mode:'production',environment:'e2e'});
 const fixture=process.env.ANIVER_E2E_JPEG;
 expect(fixture,'synthetic JPEG fixture path required').toBeTruthy();
 expect((await stat(fixture)).size).toBeGreaterThan(0);
 const user=process.env.ANIVER_E2E_USER,password=process.env.ANIVER_E2E_PASSWORD;
 expect(user&&password,'local test credentials required').toBeTruthy();
 const admin=await browser.newContext(),mobile=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true}),wall=await browser.newContext({viewport:{width:1920,height:1080}});
 try{
  const a=await admin.newPage(),g=await mobile.newPage(),w=await wall.newPage();
  await a.goto(baseURL+'/admin');
  await a.getByTestId('login-user').fill(user);await a.getByTestId('login-password').fill(password);await a.getByTestId('login-submit').click();
  await Promise.all([g.goto(baseURL+'/'),w.goto(baseURL+'/tela')]);
  const name='e2e-'+randomUUID()+'.jpg';
  const {readFile}=await import('node:fs/promises');
  await a.getByTestId('admin-upload').locator('input[type=file]').setInputFiles({name,mimeType:'image/jpeg',buffer:await readFile(fixture)});
  const row=a.getByTestId('upload-file-state').filter({hasText:name});
  await expect(row).toHaveAttribute('data-state','published',{timeout:90000});
  const id=await row.getAttribute('data-media-id');expect(id).toMatch(/^[a-zA-Z0-9_-]+$/);
  const tile=g.getByTestId('gallery-media').and(g.locator('[data-media-id="'+id+'"]'));
  const current=w.getByTestId('wall-current-media').and(w.locator('[data-media-id="'+id+'"]'));
  await expect(tile).toBeVisible({timeout:30000});await expect(current).toBeVisible({timeout:30000});
  await row.getByTestId('hide-media').click();
  await expect(tile).toHaveCount(0,{timeout:15000});await expect(current).toHaveCount(0,{timeout:15000});
  await row.getByTestId('restore-media').click();
  await expect(tile).toBeVisible({timeout:30000});await expect(current).toBeVisible({timeout:30000});
 }finally{await Promise.all([admin.close(),mobile.close(),wall.close()]);}
});
