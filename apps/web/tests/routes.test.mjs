import test from 'node:test';
import assert from 'node:assert/strict';
import {ROUTES,resolveRoute} from '../src/shared/routes.js';
test('canonical routes',()=>{for(const [route,path] of Object.entries(ROUTES))assert.deepEqual(resolveRoute(path),{route,canonical:path});});
test('direct reload and trailing slash',()=>{assert.deepEqual(resolveRoute('/tela/'),{route:'wall',canonical:'/tela'});assert.deepEqual(resolveRoute('/admin/'),{route:'admin',canonical:'/admin'});});
test('old preview links migrate',()=>{assert.equal(resolveRoute('/','#/telao').canonical,'/tela');assert.equal(resolveRoute('/','#/admin').canonical,'/admin');assert.equal(resolveRoute('/galeria').canonical,'/');});
test('unknown and API paths are not gallery routes',()=>{for(const p of ['/admin-evil','/api/webhooks/evolution-go','/assets/absent.js','/app/key'])assert.equal(resolveRoute(p).route,'not-found');});
