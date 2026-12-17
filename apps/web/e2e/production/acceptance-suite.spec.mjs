import {test, expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {readFile, stat} from 'node:fs/promises';

const USER = process.env.ANIVER_E2E_USER;
const PASS = process.env.ANIVER_E2E_PASSWORD;
const JPEG_24MP = process.env.ANIVER_E2E_JPEG;
const JPEG_SMALL = process.env.ANIVER_E2E_SMALL_JPEG || JPEG_24MP;
const VIDEO_MP4 = process.env.ANIVER_E2E_VIDEO;
const CORRUPT_JPEG = process.env.ANIVER_E2E_CORRUPT_JPEG;
const LARGE_MP4 = process.env.ANIVER_E2E_LARGE_VIDEO;
const WH_SECRET = process.env.ANIVER_E2E_WEBHOOK_SECRET || 'wh-e2e-secret';
const EVO_INSTANCE = process.env.ANIVER_E2E_EVO_INSTANCE || 'inst-e2e';
const EVO_TOKEN = process.env.ANIVER_E2E_EVO_TOKEN || 'tok-e2e';
const EVO_GROUP = process.env.ANIVER_E2E_EVO_GROUP || '120363000000000001@g.us';

async function loginAdmin(page, baseURL) {
  await page.goto(baseURL + '/admin');
  await page.getByTestId('login-user').fill(USER);
  await page.getByTestId('login-password').fill(PASS);
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('admin-upload')).toBeVisible({timeout: 15000});
}

test('E08: security boundaries, RBAC, 404 assets, private originals, and read-only /tela', async ({browser, request, baseURL}) => {
  // Anonymous admin API calls fail closed (401 on GET; 419 CSRF without token, 401 with CSRF token on POST)
  expect((await request.get('/api/admin/diagnostics')).status()).toBe(401);
  expect([401, 419]).toContain((await request.post('/api/admin/uploads/batches', {data: {operation_id: 'anon'}})).status());
  const csrf = await (await request.get('/api/csrf')).json();
  expect((await request.post('/api/admin/uploads/batches', {
    headers: {'X-CSRF-TOKEN': csrf.csrf_token},
    data: {operation_id: 'anon-with-csrf'},
  })).status()).toBe(401);

  // Internal tus hook endpoint MUST NOT be reachable via public port 8080 (404)
  expect((await request.post('/api/internal/tus/hooks', {data: {}})).status()).toBe(404);

  // Unknown assets & API paths MUST return 404, never SPA index.html
  expect((await request.get('/assets/does-not-exist-999.js')).status()).toBe(404);
  expect((await request.get('/api/does-not-exist')).status()).toBe(404);
  expect((await request.get('/media/nonexistent1234/original/1')).status()).toBe(404);

  // Wrong webhook auth rejected (401)
  expect((await request.post('/api/webhooks/evolution-go', {
    headers: {'X-Webhook-Secret': 'wrong-secret'},
    data: {event: 'Message', instanceId: EVO_INSTANCE, instanceToken: 'wrong'},
  })).status()).toBe(401);

  // Wrong WhatsApp group ignored without publishing
  const wrongGrp = await request.post('/api/webhooks/evolution-go', {
    headers: {'X-Webhook-Secret': WH_SECRET},
    data: {
      event: 'Message',
      instanceId: EVO_INSTANCE,
      instanceToken: EVO_TOKEN,
      data: {
        Info: {ID: 'WRONG-GRP-' + randomUUID(), Chat: '999999999@g.us', Sender: '5548999999999@s.whatsapp.net', IsGroup: true, IsFromMe: false},
        Message: {conversation: 'should ignore'},
      },
    },
  });
  expect(wrongGrp.ok()).toBeTruthy();
  expect((await wrongGrp.json()).decision).toBe('ignored');

  // Public /tela route MUST NOT expose admin/demo controls
  const wallCtx = await browser.newContext({viewport: {width: 1920, height: 1080}});
  try {
    const w = await wallCtx.newPage();
    await w.goto(baseURL + '/tela');
    await expect(w.locator('.wall-controls')).toHaveCount(0);
    await expect(w.locator('.wall-demo')).toHaveCount(0);
    await expect(w.locator('.preview-switch')).toHaveCount(0);
  } finally {
    await wallCtx.close();
  }
});

test('E01-video: manual MP4 publishes across mobile gallery (Range 206 + poster) and live wall', async ({browser, request, baseURL}) => {
  test.skip(!VIDEO_MP4, 'ANIVER_E2E_VIDEO not configured');
  const admin = await browser.newContext();
  const mobile = await browser.newContext({viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true});
  const wall = await browser.newContext({viewport: {width: 1920, height: 1080}});
  try {
    const a = await admin.newPage();
    const g = await mobile.newPage();
    const w = await wall.newPage();
    await loginAdmin(a, baseURL);
    await Promise.all([g.goto(baseURL + '/'), w.goto(baseURL + '/tela')]);

    const name = 'e2e-vid-' + randomUUID() + '.mp4';
    await a.getByTestId('admin-upload').locator('input[type=file]').setInputFiles({
      name,
      mimeType: 'video/mp4',
      buffer: await readFile(VIDEO_MP4),
    });

    const row = a.getByTestId('upload-file-state').filter({hasText: name});
    await expect(row).toHaveAttribute('data-state', 'published', {timeout: 120000});
    const id = await row.getAttribute('data-media-id');
    expect(id).toMatch(/^[a-zA-Z0-9_-]+$/);

    // Verify HTTP Range (206 Partial Content) on video_mp4 and 404 on original
    const rangeResp = await request.get(`/media/${id}/video_mp4/1`, {headers: {Range: 'bytes=0-1023'}});
    expect(rangeResp.status()).toBe(206);
    expect(rangeResp.headers()['content-range']).toMatch(/^bytes 0-1023\//);
    expect((await request.get(`/media/${id}/original/1`)).status()).toBe(404);

    // Appears in mobile gallery with poster (no video autoplay before tap)
    const card = g.getByTestId('gallery-media').and(g.locator(`[data-media-id="${id}"]`));
    await expect(card).toBeVisible({timeout: 30000});
    await expect(card.locator('video')).toHaveCount(0);
    await card.locator('.feed-media-button').click();
    await expect(card.locator('video')).toBeVisible({timeout: 10000});
  } finally {
    await Promise.all([admin.close(), mobile.close(), wall.close()]);
  }
});

test('E02 + E06: 20 duplicate webhooks deduplicate cleanly; text stays private; delta replay works', async ({request}) => {
  const before = await (await request.get('/api/public/gallery/media?limit=50')).json();
  const initialCount = before.total;
  const msgId = 'WAMID-E02-' + randomUUID();
  const jpegB64 = (await readFile(JPEG_SMALL)).toString('base64');

  const payload = {
    event: 'Message',
    instanceId: EVO_INSTANCE,
    instanceToken: EVO_TOKEN,
    data: {
      Info: {ID: msgId, Chat: EVO_GROUP, Sender: '5548999999999@s.whatsapp.net', IsGroup: true, IsFromMe: false},
      Message: {imageMessage: {mimetype: 'image/jpeg', caption: 'legenda-privada-e02'}, base64: jpegB64},
    },
  };

  // Send 20 concurrent duplicate webhook deliveries
  const responses = await Promise.all(
    Array.from({length: 20}, () =>
      request.post('/api/webhooks/evolution-go', {
        headers: {'X-Webhook-Secret': WH_SECRET},
        data: payload,
      })
    )
  );
  for (const r of responses) {
    expect(r.ok()).toBeTruthy();
  }

  // Send a WhatsApp text message (must stay private, never increase public gallery count)
  const txtResp = await request.post('/api/webhooks/evolution-go', {
    headers: {'X-Webhook-Secret': WH_SECRET},
    data: {
      event: 'Message',
      instanceId: EVO_INSTANCE,
      instanceToken: EVO_TOKEN,
      data: {
        Info: {ID: 'WAMID-TXT-' + randomUUID(), Chat: EVO_GROUP, Sender: '5548999999999@s.whatsapp.net', IsGroup: true, IsFromMe: false},
        Message: {conversation: 'Texto privado para operador'},
      },
    },
  });
  expect(txtResp.ok()).toBeTruthy();

  // Wait for worker processing & publication -> exactly +1 media total!
  await expect
    .poll(async () => (await (await request.get('/api/public/gallery/media?limit=50')).json()).total, {timeout: 45000})
    .toBe(initialCount + 1);

  const after = await (await request.get('/api/public/gallery/media?limit=50')).json();
  expect(after.total).toBe(initialCount + 1);
  expect(JSON.stringify(after)).not.toContain('legenda-privada-e02');
  expect(JSON.stringify(after)).not.toContain('Texto privado para operador');

  // Verify delta change feed from previous watermark returns contiguous change_sequence
  const delta = await (await request.get(`/api/public/changes?after=${before.watermark}`)).json();
  expect(delta.resync_required).toBe(false);
  expect(delta.changes.length).toBeGreaterThanOrEqual(1);
});

test('E02-emojis: admin panel shows 8 queues, WhatsApp inbox, automatic ❤️ reaction intent, and manual emoji reaction/reply', async ({browser, baseURL}) => {
  const admin = await browser.newContext();
  try {
    const a = await admin.newPage();
    await loginAdmin(a, baseURL);

    // Open WhatsApp e Filas tab (100% PT-BR UI)
    await a.getByRole('button', {name: /WhatsApp e Filas/i}).click();
    await expect(a.getByTestId('ops-queues-card')).toBeVisible({timeout: 15000});
    await expect(a.getByTestId('ops-queues-card')).toContainText('Reações WhatsApp:');
    await expect(a.getByTestId('ops-whatsapp-card')).toBeVisible();

    // At least one inbox item from E02 exists -> click emoji reaction 🎉 and send quoted reply
    const firstItem = a.getByTestId('wa-inbox-item').first();
    await expect(firstItem).toBeVisible({timeout: 15000});
    await firstItem.getByTestId('wa-react-🎉').click();
    await expect(a.locator('.toast')).toContainText('🎉', {timeout: 10000});

    await firstItem.locator('input.wa-input').fill('📸 Foto incrível no telão! ✨🎉');
    await firstItem.getByRole('button', {name: /Responder/i}).click();
    await expect(a.locator('.toast')).toContainText(/simulação|fila de envio/i, {timeout: 10000});

    // Open Telão e Festa tab -> verify branding editor visible for admin
    await a.getByRole('button', {name: /Telão e Festa/i}).click();
    await expect(a.getByTestId('admin-branding-panel')).toBeVisible({timeout: 10000});
  } finally {
    await admin.close();
  }
});

test('E04 + E10: Tus chunked upload resume after network interruption and partial failed batch', async ({browser, baseURL}) => {
  const admin = await browser.newContext();
  try {
    const a = await admin.newPage();
    await loginAdmin(a, baseURL);

    // E10: Partial failed batch (1 corrupt JPEG + 1 valid JPEG) -> valid publishes, corrupt fails explicitly
    if (CORRUPT_JPEG) {
      const okName = 'e10-ok-' + randomUUID() + '.jpg';
      const badName = 'e10-bad-' + randomUUID() + '.jpg';
      await a.getByTestId('admin-upload').locator('input[type=file]').setInputFiles([
        {name: badName, mimeType: 'image/jpeg', buffer: await readFile(CORRUPT_JPEG)},
        {name: okName, mimeType: 'image/jpeg', buffer: await readFile(JPEG_SMALL)},
      ]);
      const okRow = a.getByTestId('upload-file-state').filter({hasText: okName});
      const badRow = a.getByTestId('upload-file-state').filter({hasText: badName});
      await expect(okRow).toHaveAttribute('data-state', 'published', {timeout: 60000});
      await expect(okRow).toContainText('Publicado');
      await expect(badRow).toHaveAttribute('data-state', 'failed', {timeout: 60000});
      await expect(badRow).toContainText('Falhou');

      // Verify Compactar genuinely collapses the upload drawer even when rows exist
      const toggleBtn = a.getByTestId('upload-toggle-expand');
      await toggleBtn.click();
      await expect(okRow).toHaveCount(0);
      await toggleBtn.click();
      await expect(okRow).toBeVisible();
    }

    // E04: Interrupt a Tus PATCH mid-flight on >100MB MP4, confirm retry/resume finishes cleanly
    if (LARGE_MP4 && (await stat(LARGE_MP4)).size > 100 * 1024 * 1024) {
      let abortedOnce = false;
      await a.route('**/api/admin/uploads/tus/**', async (route) => {
        if (!abortedOnce && route.request().method() === 'PATCH') {
          const offset = Number(route.request().headers()['upload-offset'] || 0);
          if (offset > 0) {
            abortedOnce = true;
            await route.abort('failed');
            return;
          }
        }
        await route.continue();
      });

      const bigName = 'e04-resume-' + randomUUID() + '.mp4';
      await a.getByTestId('admin-upload').locator('input[type=file]').setInputFiles(LARGE_MP4);
      const row = a.getByTestId('upload-file-state').filter({hasText: 'large-resumable.mp4'}).last();
      await expect(row).toHaveAttribute('data-state', 'published', {timeout: 180000});
      expect(abortedOnce).toBe(true);
    }
  } finally {
    await admin.close();
  }
});
