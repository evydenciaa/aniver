import {test, expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';

const USER = process.env.ANIVER_E2E_USER;
const PASS = process.env.ANIVER_E2E_PASSWORD;
const JPEG_SMALL = process.env.ANIVER_E2E_SMALL_JPEG || process.env.ANIVER_E2E_JPEG;
const VIDEO_MP4 = process.env.ANIVER_E2E_VIDEO;
const WH_SECRET = process.env.ANIVER_E2E_WEBHOOK_SECRET || 'wh-e2e-secret';
const EVO_INSTANCE = process.env.ANIVER_E2E_EVO_INSTANCE || 'inst-e2e';
const EVO_TOKEN = process.env.ANIVER_E2E_EVO_TOKEN || 'tok-e2e';
const EVO_GROUP = process.env.ANIVER_E2E_EVO_GROUP || '120363000000000001@g.us';

async function loginAdmin(page, baseURL) {
  await page.goto(baseURL + '/admin');
  await page.getByTestId('login-user').fill(USER);
  await page.getByTestId('login-password').fill(PASS);
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('admin-status-strip')).toBeVisible({timeout: 15000});
}

async function sendWaPhoto(request, jpegB64, {id, pushName, timestamp, sender = '5548999997777@s.whatsapp.net'}) {
  const resp = await request.post('/api/webhooks/evolution-go', {
    headers: {'X-Webhook-Secret': WH_SECRET},
    data: {
      event: 'Message',
      instanceId: EVO_INSTANCE,
      instanceToken: EVO_TOKEN,
      data: {
        Info: {
          ID: id,
          Chat: EVO_GROUP,
          Sender: sender,
          PushName: pushName,
          Timestamp: timestamp,
          IsGroup: true,
          IsFromMe: false,
        },
        Message: {
          imageMessage: {mimetype: 'image/jpeg', caption: 'private-caption-' + id},
          base64: jpegB64,
        },
      },
    },
  });
  expect(resp.ok()).toBeTruthy();
}

test('ADM01-ADM04 + ADM08 + ADM12 + ADM13: 1-click card moderation, Undo, live sync, wall cache purge, and attribution privacy', async ({browser, request, baseURL}) => {
  // ADM12: Anonymous caller rejected 401 on admin media endpoints
  expect((await request.get('/api/admin/media')).status()).toBe(401);
  const csrf = await (await request.get('/api/csrf')).json();
  expect((await request.post('/api/admin/media/nonexistent123/hide', {
    headers: {'X-CSRF-TOKEN': csrf.csrf_token},
    data: {expected_revision: 0},
  })).status()).toBe(401);

  const jpegB64 = (await readFile(JPEG_SMALL)).toString('base64');
  const uniqueGuest = 'Convidado VIP ' + randomUUID().slice(0, 6);
  const sentIso = '2026-12-17T14:30:00Z'; // 11:30 America/Sao_Paulo

  await sendWaPhoto(request, jpegB64, {
    id: 'ADM-LIVE-' + randomUUID(),
    pushName: uniqueGuest,
    timestamp: sentIso,
  });

  const adminCtx = await browser.newContext({viewport: {width: 1366, height: 900}});
  const mobileCtx = await browser.newContext({viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true});
  const wallCtx = await browser.newContext({viewport: {width: 1920, height: 1080}});

  try {
    const a = await adminCtx.newPage();
    const g = await mobileCtx.newPage();
    const w = await wallCtx.newPage();

    await loginAdmin(a, baseURL);

    // ADM08: Wait for card with sender name & America/Sao_Paulo time in admin grid
    const card = a.getByTestId('admin-media-card').filter({hasText: uniqueGuest}).first();
    await expect(card).toBeVisible({timeout: 45000});
    const mediaId = await card.getAttribute('data-media-id');
    expect(mediaId).toMatch(/^[a-zA-Z0-9_-]+$/);
    await expect(card.getByTestId('card-sender')).toContainText(uniqueGuest);
    await expect(card.getByTestId('card-time')).not.toHaveText('—');

    // Open mobile gallery & live wall
    await Promise.all([g.goto(baseURL + '/'), w.goto(baseURL + '/tela')]);
    const mobileTile = g.getByTestId('gallery-media').and(g.locator(`[data-media-id="${mediaId}"]`));
    await expect(mobileTile).toBeVisible({timeout: 30000});

    // ADM08: Verify zero leakage of senderName or private metadata in public gallery & wall HTML/APIs
    const [pubGalRes, pubWallRes] = await Promise.all([
      request.get('/api/public/gallery/media?limit=50'),
      request.get('/api/public/wall/state'),
    ]);
    const pubText = (await pubGalRes.text()) + (await pubWallRes.text());
    expect(pubText).not.toContain(uniqueGuest);
    expect(pubText).not.toContain('5548999997777');
    expect(await g.content()).not.toContain(uniqueGuest);

    // ADM13: Verify Cache-Control on variant is revocable (no immutable) and wall caches/displays it
    const varResp = await request.get(`/media/${mediaId}/wall_1920/1`);
    expect(varResp.status()).toBe(200);
    expect((varResp.headers()['cache-control'] || '').toLowerCase()).not.toContain('immutable');
    expect((varResp.headers()['cache-control'] || '').toLowerCase()).toContain('must-revalidate');

    // Wait until wall shows this media (or at least reconciles it into active display)
    const wallCurrent = w.getByTestId('wall-current-media').and(w.locator(`[data-media-id="${mediaId}"]`));
    await expect(wallCurrent).toBeVisible({timeout: 35000});

    // ADM04: 1-click Feature & Unfeature directly on card without opening modal
    await card.getByTestId('card-toggle-feature').click();
    await expect(card).toHaveAttribute('data-featured', 'true', {timeout: 15000});
    await expect(mobileTile).toHaveCount(0, {timeout: 15000});
    await card.getByTestId('card-delete').click();
    await expect(a.getByTestId('admin-delete-modal')).toBeVisible();
    await expect(a.getByTestId('confirm-delete')).toBeDisabled();
    await a.getByRole('button', {name:'Cancelar',exact:true}).click();
    await expect(a.getByTestId('admin-delete-modal')).toHaveCount(0);
    await expect(a.getByTestId('admin-media-modal')).toHaveCount(0);
    await card.getByTestId('card-toggle-feature').click();
    await expect(card).toHaveAttribute('data-featured', 'false', {timeout: 15000});

    // ADM01: 1-click Hide directly on card (no modal) + immediate Undo via toast
    await card.getByTestId('card-toggle-hide').click();
    await expect(a.getByTestId('admin-media-modal')).toHaveCount(0);
    await expect(card).toHaveAttribute('data-hidden', 'true', {timeout: 15000});
    await expect(a.getByTestId('toast-undo-hide')).toBeVisible({timeout: 5000});
    await a.getByTestId('toast-undo-hide').click();
    await expect(card).toHaveAttribute('data-hidden', 'false', {timeout: 15000});
    await expect(mobileTile).toBeVisible({timeout: 20000});

    // ADM02 + ADM13: Hide via card -> disappears from mobile & active wall, revokes 404, purges WallAssetCache, survives reload
    await card.getByTestId('card-toggle-hide').click();
    await expect(card).toHaveAttribute('data-hidden', 'true', {timeout: 15000});
    await expect(mobileTile).toHaveCount(0, {timeout: 15000});
    await expect(wallCurrent).toHaveCount(0, {timeout: 15000});
    expect((await request.get(`/media/${mediaId}/wall_1920/1`)).status()).toBe(404);

    // Confirm wall Cache API purged this revoked asset
    const cachedMatchCount = await w.evaluate(async (id) => {
      if (!globalThis.caches) return 0;
      let count = 0;
      for (const name of await caches.keys()) {
        const c = await caches.open(name);
        for (const req of await c.keys()) {
          if (req.url.includes(id)) count++;
        }
      }
      return count;
    }, mediaId);
    expect(cachedMatchCount).toBe(0);

    // Reload wall -> remains hidden after reconnect
    await w.reload();
    await expect(wallCurrent).toHaveCount(0, {timeout: 10000});

    // ADM03: Restore directly via card Eye button preserving exact same ID
    await card.getByTestId('card-toggle-hide').click();
    await expect(card).toHaveAttribute('data-hidden', 'false', {timeout: 15000});
    expect(await card.getAttribute('data-media-id')).toBe(mediaId);
    await expect(mobileTile).toBeVisible({timeout: 20000});
  } finally {
    await Promise.all([adminCtx.close(), mobileCtx.close(), wallCtx.close()]);
  }
});

test('ADM05 + ADM06 + ADM07 + ADM11: operator conflict 409, double-click lock, network failure rollback, and video card poster without MP4 fetch', async ({browser, request, baseURL}) => {
  const ctx1 = await browser.newContext({viewport: {width: 1280, height: 800}});
  const ctx2 = await browser.newContext({viewport: {width: 1280, height: 800}});

  try {
    const a1 = await ctx1.newPage();
    const a2 = await ctx2.newPage();

    // ADM11: Track any MP4 network requests while loading admin media grid
    const mp4Requests = [];
    a1.on('request', (req) => {
      if (req.url().includes('/video_mp4/')) mp4Requests.push(req.url());
    });

    await Promise.all([loginAdmin(a1, baseURL), loginAdmin(a2, baseURL)]);

    // Pick first visible image card shared by both operators, then anchor both locators strictly by data-media-id
    const firstImg = a1.locator('[data-testid="admin-media-card"][data-type="image"][data-hidden="false"]').first();
    await expect(firstImg).toBeVisible({timeout: 20000});
    const mediaId = await firstImg.getAttribute('data-media-id');
    const imgCard1 = a1.locator(`[data-testid="admin-media-card"][data-media-id="${mediaId}"]`);
    const imgCard2 = a2.locator(`[data-testid="admin-media-card"][data-media-id="${mediaId}"]`);
    await expect(imgCard1).toBeVisible({timeout: 15000});
    await expect(imgCard2).toBeVisible({timeout: 15000});

    // ADM11: If a video exists from E01-video, verify poster + duration badge and ZERO <video>/MP4 downloads in grid
    const videoCard = a1.locator('[data-testid="admin-media-card"][data-type="video"]').first();
    if ((await videoCard.count()) > 0) {
      await expect(videoCard.getByTestId('card-duration')).toBeVisible();
      await expect(a1.getByTestId('admin-media-grid').locator('video')).toHaveCount(0);
      expect(mp4Requests.length).toBe(0);
    }

    // Hold a2 background list polling so a2 genuinely keeps stale revision until ADM05 click
    await a2.route('**/api/admin/media?*', (route) => route.abort('aborted'));

    // ADM07: Network failure on hide leaves card consistent (still not hidden) and shows error toast
    let aborted = false;
    await a1.route(`**/api/admin/media/${mediaId}/hide`, async (route) => {
      if (!aborted) {
        aborted = true;
        await route.abort('failed');
        return;
      }
      await route.continue();
    });
    await imgCard1.getByTestId('card-toggle-hide').click();
    await expect(a1.locator('.toast')).toContainText(/Falha de rede/i, {timeout: 10000});
    await expect(imgCard1).toHaveAttribute('data-hidden', 'false');
    await a1.unroute(`**/api/admin/media/${mediaId}/hide`);

    // ADM06: Rapid double click while hide POST is in-flight sends ONLY ONE hide POST (locked per ID)
    let hidePosts = 0;
    let releaseHide;
    const hideGate = new Promise((resolve) => { releaseHide = resolve; });
    await a1.route(`**/api/admin/media/${mediaId}/hide`, async (route) => {
      hidePosts += 1;
      await hideGate;
      await route.continue();
    });
    const btn = imgCard1.getByTestId('card-toggle-hide');
    await btn.click();
    await expect(btn).toBeDisabled({timeout: 5000});
    // Attempt forced rapid second DOM click while request is still in-flight
    await btn.evaluate((el) => el.click());
    releaseHide();
    await expect(imgCard1).toHaveAttribute('data-hidden', 'true', {timeout: 15000});
    expect(hidePosts).toBe(1);
    await a1.unroute(`**/api/admin/media/${mediaId}/hide`);

    // ADM05: Operator 2 (still holding stale revision) tries to feature -> 409 conflict handled & card synced to hidden=true
    await a2.unroute('**/api/admin/media?*');
    await imgCard2.getByTestId('card-toggle-feature').click();
    await expect(a2.locator('.toast')).toContainText(/Outro operador/i, {timeout: 15000});
    await expect(imgCard2).toHaveAttribute('data-hidden', 'true', {timeout: 15000});

    // Restore media cleanly so gallery stays populated
    await imgCard1.getByTestId('card-toggle-hide').click();
    await expect(imgCard1).toHaveAttribute('data-hidden', 'false', {timeout: 15000});
  } finally {
    await Promise.all([ctx1.close(), ctx2.close()]);
  }
});

test('ADM09 + ADM10: load > 60 items via keyset cursor pagination and preserve scroll position during new arrivals', async ({browser, request, baseURL}) => {
  test.setTimeout(240000);
  const jpegB64 = (await readFile(JPEG_SMALL)).toString('base64');

  // Ensure at least 62 items exist via fast small WhatsApp webhooks
  const initialCount = (await (await request.get('/api/public/gallery/media?limit=1')).json()).total || 0;
  const needed = Math.max(0, 62 - initialCount);
  if (needed > 0) {
    const batch = [];
    for (let i = 0; i < needed; i++) {
      batch.push(
        sendWaPhoto(request, jpegB64, {
          id: `ADM09-${i}-${randomUUID().slice(0, 8)}`,
          pushName: `Lote Cursor ${i + 1}`,
          timestamp: '2026-12-17T14:00:00Z',
        })
      );
      if (batch.length >= 10) {
        await Promise.all(batch.splice(0, batch.length));
      }
    }
    if (batch.length > 0) await Promise.all(batch);

    await expect
      .poll(async () => (await (await request.get('/api/public/gallery/media?limit=1')).json()).total, {timeout: 120000})
      .toBeGreaterThanOrEqual(62);
  }

  const ctx = await browser.newContext({viewport: {width: 1280, height: 800}});
  try {
    const a = await ctx.newPage();
    await loginAdmin(a, baseURL);

    // Wait for first page (48 items) and load > 60 items via keyset cursor (infinite scroll or load-more button)
    const loadMoreBtn = a.getByTestId('admin-load-more');
    await expect(loadMoreBtn).toBeVisible({timeout: 20000});
    await loadMoreBtn.click().catch(() => {});
    await expect(a.locator('.adm-load-more-bar')).toContainText(/Fim do acervo \((6[2-9]|[7-9]\d|\d{3,}) carregadas\)/i, {timeout: 25000});

    // ADM10: Scroll down past 300px, ingest a brand-new photo while scrolled, and verify scrollTop stays stable + reveal pill appears
    const scrollBefore = await a.evaluate(() => {
      const sc = document.querySelector('.scroll-body');
      sc.scrollTop = 420;
      return sc.scrollTop;
    });
    expect(scrollBefore).toBeGreaterThanOrEqual(300);

    await sendWaPhoto(request, jpegB64, {
      id: 'ADM10-NEW-' + randomUUID().slice(0, 8),
      pushName: 'Nova Foto Scroll',
      timestamp: '2026-12-17T15:00:00Z',
    });

    await expect(a.getByTestId('admin-reveal-new')).toBeVisible({timeout: 30000});
    const scrollAfter = await a.evaluate(() => document.querySelector('.scroll-body').scrollTop);
    expect(Math.abs(scrollAfter - scrollBefore)).toBeLessThanOrEqual(20);
  } finally {
    await ctx.close();
  }
});

test('V18: direct-to-wall upload (So telao), fullscreen exclusive display via show_now, and confirmed permanent deletion with multi-admin sync', async ({browser, request, baseURL}) => {
  test.setTimeout(180000);
  const adminCtx1 = await browser.newContext({viewport: {width: 1366, height: 900}});
  const adminCtx2 = await browser.newContext({viewport: {width: 1280, height: 800}});
  const mobileCtx = await browser.newContext({viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true});
  const wallCtx = await browser.newContext({viewport: {width: 1920, height: 1080}});
  const unpairedWallCtx = await browser.newContext({viewport: {width: 1920, height: 1080}});

  try {
    const a1 = await adminCtx1.newPage();
    const a2 = await adminCtx2.newPage();
    const g = await mobileCtx.newPage();
    const w = await wallCtx.newPage();
    const wUnpaired = await unpairedWallCtx.newPage();

    await Promise.all([loginAdmin(a1, baseURL), loginAdmin(a2, baseURL)]);

    // Pair wallCtx as official tv-main; leave unpairedWallCtx completely unpaired to verify instant global show_now
    const pairPayload = await a1.evaluate(async () => {
      const csrfRes = await fetch('/api/csrf', {credentials: 'same-origin'}).then((r) => r.json());
      const res = await fetch('/api/wall/pair', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {'Content-Type': 'application/json', 'X-CSRF-TOKEN': csrfRes.csrf_token},
        body: JSON.stringify({wall_id: 'main', player_id: 'tv-main'}),
      });
      if (!res.ok) throw new Error('wall_pair_failed_' + res.status);
      return res.json();
    });
    await w.addInitScript((session) => {
      localStorage.setItem('aniver_wall_session_v1', JSON.stringify(session));
    }, pairPayload);

    await Promise.all([g.goto(baseURL + '/'), w.goto(baseURL + '/tela'), wUnpaired.goto(baseURL + '/tela')]);

    // Capture public gallery count before direct-to-wall upload
    const galBefore = await (await request.get('/api/public/gallery/media?limit=24')).json();

    // 1. Select "Só telão" destination and upload disposable synthetic JPEG via Uppy/TUS
    await a1.getByTestId('upload-dest-wall-only').click();
    const fileName = 'v18-wall-only-' + randomUUID().slice(0, 8) + '.jpg';
    await a1.getByTestId('admin-upload').locator('input[type=file]').setInputFiles({
      name: fileName,
      mimeType: 'image/jpeg',
      buffer: await readFile(JPEG_SMALL),
    });

    const uploadRow = a1.getByTestId('upload-file-state').filter({hasText: fileName});
    await expect(uploadRow).toHaveAttribute('data-state', 'published', {timeout: 90000});
    await expect(uploadRow.getByTestId('upload-row-wall-only')).toBeVisible();
    const wallOnlyId = await uploadRow.getAttribute('data-media-id');
    expect(wallOnlyId).toMatch(/^[a-zA-Z0-9_-]+$/);

    // 2. Verify wall-only media NEVER entered public gallery or inflated public counts, and IS in wall state
    const galAfter = await (await request.get('/api/public/gallery/media?limit=24')).json();
    expect(galAfter.total).toBe(galBefore.total);
    expect(galAfter.items.some((x) => x.id === wallOnlyId)).toBe(false);
    expect((await (await request.get('/api/public/gallery/featured')).json()).items).toEqual([]);
    await expect(g.getByTestId('gallery-media').and(g.locator(`[data-media-id="${wallOnlyId}"]`))).toHaveCount(0);

    const wallState = await (await request.get('/api/public/wall/state')).json();
    const wallItem = wallState.items.find((x) => x.id === wallOnlyId);
    expect(wallItem).toBeTruthy();
    expect(wallItem.wallOnly).toBe(true);

    // 3. Locate card in both admin panels under "Só telão" filter
    await a1.getByTestId('admin-filter-tab-featured').click();
    await a2.getByTestId('admin-filter-tab-featured').click();
    const card1 = a1.locator(`[data-testid="admin-media-card"][data-media-id="${wallOnlyId}"]`);
    const card2 = a2.locator(`[data-testid="admin-media-card"][data-media-id="${wallOnlyId}"]`);
    await expect(card1).toBeVisible({timeout: 20000});
    await expect(card2).toBeVisible({timeout: 20000});

    // 4. Trigger show_now -> BOTH paired and unpaired /tela render fullscreen exclusive slide with zero frames/overlays
    await card1.getByTestId('card-show-now').click();
    const wallCurrent = w.getByTestId('wall-current-media').and(w.locator(`[data-media-id="${wallOnlyId}"]`));
    const unpairedWallCurrent = wUnpaired.getByTestId('wall-current-media').and(wUnpaired.locator(`[data-media-id="${wallOnlyId}"]`));
    await Promise.all([
      expect(wallCurrent).toBeVisible({timeout: 10000}),
      expect(unpairedWallCurrent).toBeVisible({timeout: 10000}),
    ]);
    for (const screen of [w, wUnpaired]) {
      await expect(screen.locator('.wall-canvas.is-exclusive-slide')).toBeVisible();
      await expect(screen.locator('.wall-buffer-layer.is-exclusive.is-visible')).toBeVisible();
      await expect(screen.locator('.orn-frame')).toHaveCount(0);
      await expect(screen.locator('.wall-live-ribbon')).toHaveCount(0);
      await expect(screen.locator('.wall-featured-crown')).toHaveCount(0);
    }

    // 5. Anonymous permanent delete rejected (401)
    const anonCsrf = await (await request.get('/api/csrf')).json();
    expect((await request.delete(`/api/admin/media/${wallOnlyId}`, {
      headers: {'X-CSRF-TOKEN': anonCsrf.csrf_token},
      data: {confirm: true, expected_revision: 0},
    })).status()).toBe(401);

    // 6. Confirmed permanent deletion while actively displayed on /tela
    await card1.getByTestId('card-delete').click();
    const delModal = a1.getByTestId('admin-delete-modal');
    await expect(delModal).toBeVisible();
    await expect(a1.getByTestId('confirm-delete')).toBeDisabled();
    await delModal.locator('input[type="checkbox"]').check();
    await expect(a1.getByTestId('confirm-delete')).toBeEnabled();
    await a1.getByTestId('confirm-delete').click();

    // Immediately gone from admin1, synced out of admin2, vanished from BOTH /tela screens, delivery 404, Cache API purged
    await expect(delModal).toHaveCount(0, {timeout: 15000});
    await expect(card1).toHaveCount(0, {timeout: 15000});
    await expect(card2).toHaveCount(0, {timeout: 15000});
    await expect(wallCurrent).toHaveCount(0, {timeout: 15000});
    await expect(unpairedWallCurrent).toHaveCount(0, {timeout: 15000});
    expect((await request.get(`/media/${wallOnlyId}/wall_1920/1`)).status()).toBe(404);

    const wallAfterDel = await (await request.get('/api/public/wall/state')).json();
    expect(wallAfterDel.items.some((x) => x.id === wallOnlyId)).toBe(false);

    const wallCacheHits = await w.evaluate(async (id) => {
      if (!globalThis.caches) return 0;
      let count = 0;
      for (const name of await caches.keys()) {
        const c = await caches.open(name);
        for (const req of await c.keys()) {
          if (req.url.includes(id)) count++;
        }
      }
      return count;
    }, wallOnlyId);
    expect(wallCacheHits).toBe(0);
  } finally {
    await Promise.all([adminCtx1.close(), adminCtx2.close(), mobileCtx.close(), wallCtx.close(), unpairedWallCtx.close()]);
  }
});

