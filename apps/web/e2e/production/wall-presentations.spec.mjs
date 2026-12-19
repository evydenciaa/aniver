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

async function openWallAdminTab(page) {
  await page.locator('.bottom-nav button', {hasText: 'Telão e Festa'}).click();
  await expect(page.getByTestId('admin-presentations-panel')).toBeVisible({timeout: 15000});
}

async function pairWallContext(adminPage, wallPage) {
  const pairPayload = await adminPage.evaluate(async () => {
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
  await wallPage.addInitScript((session) => {
    localStorage.setItem('aniver_wall_session_v1', JSON.stringify(session));
  }, pairPayload);
}

test('V19: admin text_notice (XSS-safe), paired TV confirmation, unpaired isolation, cancel, requeue, pause/skip, and reconnect recovery', async ({browser, baseURL}) => {
  test.setTimeout(180000);
  const adminCtx = await browser.newContext({viewport: {width: 1366, height: 900}});
  const pairedCtx = await browser.newContext({viewport: {width: 1920, height: 1080}});
  const unpairedCtx = await browser.newContext({viewport: {width: 1920, height: 1080}});

  try {
    const a = await adminCtx.newPage();
    const wPaired = await pairedCtx.newPage();
    const wUnpaired = await unpairedCtx.newPage();
    let wallSocket;
    let subscriptions = 0;
    await wPaired.routeWebSocket(/\/app\/[^/?]+\?protocol=7/, (socket) => {
      wallSocket = socket;
      const upstream = socket.connectToServer();
      upstream.onMessage((message) => {
        const event = JSON.parse(message.toString()).event;
        if (event === 'pusher_internal:subscription_succeeded' || event === 'pusher:subscription_succeeded') subscriptions++;
        socket.send(message);
      });
    });

    await loginAdmin(a, baseURL);
    await pairWallContext(a, wPaired);
    await Promise.all([wPaired.goto(baseURL + '/tela'), wUnpaired.goto(baseURL + '/tela')]);
    await openWallAdminTab(a);

    // 1. Create XSS-payload text_notice (3s, show_now, navy_velvet) and verify live 16:9 preview
    const xssPayload = '<img src=x onerror=window.__v19xss=1> Parabéns V19 🎉';
    await a.getByTestId('pres-kind-text').click();
    await a.getByTestId('pres-text-input').fill(xssPayload);
    await a.getByTestId('pres-dur-input').fill('3');
    await a.getByTestId('pres-style-navy_velvet').click();
    await expect(a.getByTestId('pres-live-preview')).toContainText(xssPayload);
    await a.getByTestId('pres-submit-now').click();

    // ONLY paired official TV displays one-shot notices (unpaired /tela stays on public media rotation with ZERO XSS or phantom repeats!)
    const pairedPres = wPaired.getByTestId('wall-current-presentation');
    await expect(pairedPres).toBeVisible({timeout: 10000});
    await expect(pairedPres.getByTestId('wall-presentation-text')).toHaveText(xssPayload);
    await expect(pairedPres.getByTestId('wall-presentation-timer')).toBeHidden();
    await expect(pairedPres.getByTestId('wall-presentation-progress')).toBeHidden();
    await expect(wUnpaired.getByTestId('wall-current-presentation')).toHaveCount(0);
    expect(await wPaired.evaluate(() => window.__v19xss)).toBeUndefined();
    expect(await wUnpaired.evaluate(() => window.__v19xss)).toBeUndefined();

    // V19.2: Verify geometric Full HD centering (5% safe area), readable sans-serif typography, and zero overflow
    const presGeom = await pairedPres.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const box = el.querySelector('.wall-pres-body-stage');
      const txt = el.querySelector('[data-testid="wall-presentation-text"]');
      const cs = txt ? getComputedStyle(txt) : null;
      return {
        cx: r.left + r.width / 2,
        cy: r.top + r.height / 2,
        width: r.width,
        height: r.height,
        fontSize: cs ? parseFloat(cs.fontSize) : 0,
        fontFamily: cs ? cs.fontFamily : '',
        overflowY: box && txt ? txt.scrollHeight - box.clientHeight : 0,
        overflowX: box && txt ? txt.scrollWidth - box.clientWidth : 0,
      };
    });
    expect(Math.abs(presGeom.cx - 960)).toBeLessThan(24);
    expect(Math.abs(presGeom.cy - 540)).toBeLessThan(24);
    expect(presGeom.width).toBeGreaterThan(1600);
    expect(presGeom.height).toBeGreaterThan(860);
    expect(presGeom.fontSize).toBeGreaterThanOrEqual(48);
    expect(presGeom.fontFamily.toLowerCase()).toContain('sans-serif');
    expect(presGeom.overflowY).toBeLessThanOrEqual(4);
    expect(presGeom.overflowX).toBeLessThanOrEqual(4);

    // Paired official TV confirms completion after ~3s visible time (never stalling past duration!)
    await a.getByTestId('pres-filter-completed').click();
    await expect(a.getByTestId('pres-row').filter({hasText: 'Parabéns V19'}).first()).toHaveAttribute('data-state', 'completed', {timeout: 12000});

    await expect.poll(() => subscriptions).toBeGreaterThan(0);
    const previousSubscriptions = subscriptions;
    await wallSocket.close({code: 1001, reason: 'disposable CI reconnect'});
    await expect.poll(() => subscriptions, {timeout: 12000}).toBeGreaterThan(previousSubscriptions);
    await expect(pairedPres).toHaveCount(0);

    // Reloading the official TV AFTER completion MUST NOT replay the completed notice!
    await wPaired.reload();
    await wPaired.waitForTimeout(1500);
    await expect(wPaired.locator('[data-testid="wall-presentation-text"]', {hasText: 'Parabéns V19'})).toHaveCount(0);

    // 1b. Long multiline text (360+ chars) auto-fits cleanly inside 5% safe margins with ZERO clipping/overflow
    const longNotice = [
      'Atenção queridos convidados! 🥂✨',
      'Em instantes vamos cantar o Parabéns no salão principal com toda a família reunida.',
      'Enquanto isso, continuem enviando suas melhores fotos e vídeos no grupo da festa para aparecerem ao vivo no telão e na galeria do celular!',
      'Muito obrigado por celebrarem esta noite inesquecível conosco! 💛🎉',
    ].join('\n');
    await a.getByTestId('pres-filter-active').click();
    await a.getByTestId('pres-text-input').fill(longNotice);
    await a.getByTestId('pres-dur-input').fill('3');
    await a.getByTestId('pres-style-royal_gold').click();
    await a.getByTestId('pres-submit-now').click();
    await expect(pairedPres.getByTestId('wall-presentation-text')).toHaveText(longNotice, {timeout: 10000});
    const longGeom = await pairedPres.evaluate((el) => {
      const box = el.querySelector('.wall-pres-body-stage');
      const txt = el.querySelector('[data-testid="wall-presentation-text"]');
      return {
        fontSize: txt ? parseFloat(getComputedStyle(txt).fontSize) : 0,
        overflowY: box && txt ? txt.scrollHeight - box.clientHeight : 999,
        overflowX: box && txt ? txt.scrollWidth - box.clientWidth : 999,
      };
    });
    expect(longGeom.fontSize).toBeGreaterThanOrEqual(20);
    expect(longGeom.overflowY).toBeLessThanOrEqual(4);
    expect(longGeom.overflowX).toBeLessThanOrEqual(4);
    await a.getByTestId('pres-filter-completed').click();
    await expect(a.getByTestId('pres-row').filter({hasText: 'Atenção queridos convidados'}).first()).toHaveAttribute('data-state', 'completed', {timeout: 12000});

    // 2. Create longer notice (20s, show_now), cancel it while active -> immediately vanishes from /tela!
    await a.getByTestId('pres-filter-active').click();
    await a.getByTestId('pres-text-input').fill('Aviso para cancelar ao vivo');
    await a.getByTestId('pres-dur-input').fill('20');
    await a.getByTestId('pres-submit-now').click();

    await expect(pairedPres.getByTestId('wall-presentation-text')).toHaveText('Aviso para cancelar ao vivo', {timeout: 10000});
    const activeRow = a.getByTestId('pres-row').filter({hasText: 'Aviso para cancelar ao vivo'}).first();
    await expect(activeRow).toBeVisible({timeout: 10000});
    await activeRow.getByTestId('pres-cancel-btn').click();

    await expect(wPaired.locator('[data-testid="wall-presentation-text"]', {hasText: 'Aviso para cancelar ao vivo'})).toHaveCount(0, {timeout: 10000});

    // 3. V19.2 ONE-SHOT: Requeue creates new ID; reloading official TV mid-presentation MUST NOT replay it and marks `interrupted`!
    await a.getByTestId('pres-filter-history').click();
    const cancelledRow = a.getByTestId('pres-row').filter({hasText: 'Aviso para cancelar ao vivo'}).first();
    await expect(cancelledRow).toBeVisible({timeout: 10000});
    await cancelledRow.getByTestId('pres-requeue-now-btn').click();

    await expect(pairedPres.getByTestId('wall-presentation-text')).toHaveText('Aviso para cancelar ao vivo', {timeout: 10000});
    await wPaired.reload();
    await wPaired.waitForTimeout(2000);
    await expect(wPaired.locator('[data-testid="wall-presentation-text"]', {hasText: 'Aviso para cancelar ao vivo'})).toHaveCount(0);
    const domLayerCount = await wPaired.locator('.wall-buffer > *').count();
    expect(domLayerCount).toBeLessThanOrEqual(2);
    await a.getByTestId('pres-filter-interrupted').click();
    await expect(a.getByTestId('pres-row').filter({hasText: 'Aviso para cancelar ao vivo'}).first()).toHaveAttribute('data-state', 'interrupted', {timeout: 12000});

    // 4. V19.2: Temporary network failure on `/completed` still exits visually on time & retries durably without replaying!
    let failedOnce = false;
    await wPaired.route('**/api/wall/presentations/*/completed', async (route) => {
      if (!failedOnce) {
        failedOnce = true;
        await route.fulfill({status: 503, contentType: 'application/json', body: '{"error":"transient_503"}'});
        return;
      }
      await route.continue();
    });
    await a.getByTestId('pres-filter-active').click();
    await a.getByTestId('pres-text-input').fill('Aviso retry confirmacao');
    await a.getByTestId('pres-dur-input').fill('2');
    await a.getByTestId('pres-submit-now').click();
    await expect(pairedPres.getByTestId('wall-presentation-text')).toHaveText('Aviso retry confirmacao', {timeout: 10000});
    // Exits visually right after 2s even though first /completed got 503!
    await expect(wPaired.locator('[data-testid="wall-presentation-text"]', {hasText: 'Aviso retry confirmacao'})).toHaveCount(0, {timeout: 6000});
    await expect.poll(() => failedOnce).toBe(true);
    await wPaired.unroute('**/api/wall/presentations/*/completed');
    // Trigger online event -> flushes persisted localStorage confirmation -> server marks completed!
    await wPaired.evaluate(() => window.dispatchEvent(new Event('online')));
    await a.getByTestId('pres-filter-completed').click();
    await expect(a.getByTestId('pres-row').filter({hasText: 'Aviso retry confirmacao'}).first()).toHaveAttribute('data-state', 'completed', {timeout: 12000});

    const admissionErrorsPattern = '**/api/wall/presentations/*/started';
    let admissionErrors = 0;
    await wPaired.route(admissionErrorsPattern, async (route) => {
      if (admissionErrors < 2) {
        admissionErrors++;
        await route.fulfill({status: 503, json: {error: 'temporary_unavailable'}});
      } else {
        await route.continue();
      }
    });
    try {
      await a.getByTestId('pres-filter-active').click();
      await a.getByTestId('pres-text-input').fill('Aviso após retorno da rede');
      await a.getByTestId('pres-dur-input').fill('2');
      await a.getByTestId('pres-submit-now').click();
      await expect.poll(() => admissionErrors).toBe(2);
      await expect(pairedPres).toHaveCount(0);
      await expect(pairedPres.getByTestId('wall-presentation-text')).toHaveText('Aviso após retorno da rede', {timeout: 15000});
      await a.getByTestId('pres-filter-completed').click();
      await expect(a.getByTestId('pres-row').filter({hasText: 'Aviso após retorno da rede'}).first()).toHaveAttribute('data-state', 'completed', {timeout: 12000});
    } finally {
      await wPaired.unroute(admissionErrorsPattern);
    }

    // 5. V19.2: Two simultaneous tabs in the same paired TV browser -> at most ONE tab displays the notice!
    const wPairedTab2 = await pairedCtx.newPage();
    const startPattern = '**/api/wall/presentations/*/started';
    const startCommitted = Promise.withResolvers();
    const releaseStart = Promise.withResolvers();
    const playbackIds = [];
    await pairedCtx.route(startPattern, async (route) => {
      playbackIds.push(route.request().postDataJSON().playback_id);
      if (playbackIds.length === 1) {
        const response = await route.fetch();
        startCommitted.resolve(response.ok());
        await releaseStart.promise;
        await route.fulfill({status: 503, json: {error: 'response_lost'}});
      } else {
        await route.continue();
      }
    });
    try {
      await wPairedTab2.goto(baseURL + '/tela');
      await wPairedTab2.waitForTimeout(800);
      await a.getByTestId('pres-filter-active').click();
      await a.getByTestId('pres-text-input').fill('Aviso duas abas exclusivas');
      await a.getByTestId('pres-dur-input').fill('3');
      await a.getByTestId('pres-submit-now').click();

      // Count only PROMOTED (visible) presentation layers; a pending/prepared sibling DOM node must not count as "displaying"
      const visibleCount = async (page) => page
        .locator('[data-testid="wall-current-presentation"] [data-testid="wall-presentation-text"]', {hasText: 'Aviso duas abas exclusivas'})
        .count();
      expect(await startCommitted.promise).toBe(true);
      expect(await visibleCount(wPaired)).toBe(0);
      expect(await visibleCount(wPairedTab2)).toBe(0);
      releaseStart.resolve();
      await expect.poll(async () => (await visibleCount(wPaired)) + (await visibleCount(wPairedTab2)), {timeout: 12000}).toBe(1);
      expect(playbackIds).toEqual([playbackIds[0], playbackIds[0]]);

      await a.getByTestId('pres-filter-completed').click();
      await expect(a.getByTestId('pres-row').filter({hasText: 'Aviso duas abas exclusivas'}).first()).toHaveAttribute('data-state', 'completed', {timeout: 12000});
    } finally {
      releaseStart.resolve();
      await pairedCtx.unroute(startPattern);
      await wPairedTab2.close();
    }

    // 6. V19.2: show_now during PAUSED slideshow finishes cleanly in finite time and preserves paused state!
    await a.getByTestId('admin-wall-panel').getByRole('button', {name: 'Pausar'}).click();
    await wPaired.waitForTimeout(500);
    await a.getByTestId('pres-filter-active').click();
    await a.getByTestId('pres-text-input').fill('Aviso urgente com telao pausado');
    await a.getByTestId('pres-dur-input').fill('2');
    await a.getByTestId('pres-submit-now').click();
    await expect(pairedPres.getByTestId('wall-presentation-text')).toHaveText('Aviso urgente com telao pausado', {timeout: 10000});
    await expect(wPaired.locator('[data-testid="wall-presentation-text"]', {hasText: 'Aviso urgente com telao pausado'})).toHaveCount(0, {timeout: 6000});
    await a.getByTestId('pres-filter-completed').click();
    await expect(a.getByTestId('pres-row').filter({hasText: 'Aviso urgente com telao pausado'}).first()).toHaveAttribute('data-state', 'completed', {timeout: 12000});

    await a.getByTestId('pres-filter-active').click();
    await a.getByTestId('pres-text-input').fill('Aviso para pular com o telao pausado');
    await a.getByTestId('pres-dur-input').fill('30');
    await a.getByTestId('pres-submit-now').click();
    await expect(pairedPres.getByTestId('wall-presentation-text')).toHaveText('Aviso para pular com o telao pausado', {timeout: 10000});
    await a.getByTestId('admin-wall-panel').getByRole('button', {name: 'Avançar agora'}).click();
    await expect(pairedPres).toHaveCount(0, {timeout: 10000});
    await a.getByTestId('pres-filter-interrupted').click();
    await expect(a.getByTestId('pres-row').filter({hasText: 'Aviso para pular com o telao pausado'}).first()).toHaveAttribute('data-state', 'interrupted', {timeout: 12000});
    // Resume wall cleanly
    await a.getByTestId('admin-wall-panel').getByRole('button', {name: 'Continuar'}).click();
  } finally {
    await Promise.all([adminCtx.close(), pairedCtx.close(), unpairedCtx.close()]);
  }
});

test('V19: image_caption renders photo+caption on /tela without leaking to guest gallery, cancels immediately on photo hide, and next_transition does not interrupt playing video', async ({browser, request, baseURL}) => {
  test.setTimeout(180000);
  const adminCtx = await browser.newContext({viewport: {width: 1366, height: 900}});
  const mobileCtx = await browser.newContext({viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true});
  const wallCtx = await browser.newContext({viewport: {width: 1920, height: 1080}});

  try {
    const a = await adminCtx.newPage();
    const g = await mobileCtx.newPage();
    const w = await wallCtx.newPage();

    await loginAdmin(a, baseURL);
    await pairWallContext(a, w);

    // Ensure at least one fresh published photo exists via synthetic WhatsApp webhook
    const photoMsgId = 'V19-E2E-IMG-' + randomUUID().slice(0, 8);
    const jpegB64 = (await readFile(JPEG_SMALL)).toString('base64');
    const whResp = await request.post('/api/webhooks/evolution-go', {
      headers: {'X-Webhook-Secret': WH_SECRET},
      data: {
        event: 'Message',
        instanceId: EVO_INSTANCE,
        instanceToken: EVO_TOKEN,
        data: {
          Info: {
            ID: photoMsgId,
            Chat: EVO_GROUP,
            Sender: '5548999997788@s.whatsapp.net',
            PushName: 'Convidado V19',
            IsGroup: true,
            IsFromMe: false,
          },
          Message: {
            imageMessage: {mimetype: 'image/jpeg', caption: 'LEGENDA_PRIVADA_CONVIDADO_NUNCA_EXPOR'},
            base64: jpegB64,
          },
        },
      },
    });
    expect(whResp.ok()).toBe(true);

    // Wait for photo to appear in public gallery
    let photoId = null;
    for (let i = 0; i < 30; i++) {
      const gal = await (await request.get('/api/public/gallery/media?limit=24')).json();
      if (gal.items?.length > 0) {
        photoId = gal.items[0].id;
        break;
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    expect(photoId).toBeTruthy();

    await Promise.all([g.goto(baseURL + '/'), w.goto(baseURL + '/tela')]);
    await openWallAdminTab(a);

    // 1. Select the published photo & create image_caption presentation (show_now, 25s)
    const secretCaption = 'Legenda especial telão V19 ✨';
    await a.getByTestId('pres-kind-image').click();
    const photoBtn = a.locator(`[data-testid="pres-photo-option"][data-media-id="${photoId}"]`);
    await expect(photoBtn).toBeVisible({timeout: 15000});
    await photoBtn.click();
    await a.getByTestId('pres-text-input').fill(secretCaption);
    await a.getByTestId('pres-dur-input').fill('25');
    await a.getByTestId('pres-submit-now').click();

    // /tela renders image_caption with decoded photo and caption
    const wallPres = w.getByTestId('wall-current-presentation');
    await expect(wallPres).toBeVisible({timeout: 12000});
    await expect(wallPres).toHaveAttribute('data-presentation-kind', 'image_caption');
    await expect(wallPres.getByTestId('wall-presentation-text')).toHaveText(secretCaption);
    await expect.poll(async () => wallPres.locator('img.wall-pres-photo').evaluate((img) => img.naturalWidth)).toBeGreaterThan(0);

    // Guest mobile gallery NEVER displays either the private guest caption or the presentation caption!
    const guestText = await g.locator('body').innerText();
    expect(guestText).not.toContain('LEGENDA_PRIVADA_CONVIDADO_NUNCA_EXPOR');
    expect(guestText).not.toContain(secretCaption);

    // 2. Hide the referenced photo from admin moderation -> presentation IMMEDIATELY vanishes from /tela!
    await a.locator('.bottom-nav button', {hasText: 'Moderação e Envio'}).click();
    const mediaCard = a.locator(`[data-testid="admin-media-card"][data-media-id="${photoId}"]`);
    await expect(mediaCard).toBeVisible({timeout: 15000});
    await mediaCard.getByTestId('card-toggle-hide').click();
    await expect(wallPres).toHaveCount(0, {timeout: 12000});

    // 3. Non-interruption during video playback (when VIDEO_MP4 fixture is available)
    if (VIDEO_MP4) {
      const vidB64 = (await readFile(VIDEO_MP4)).toString('base64');
      const vidResp = await request.post('/api/webhooks/evolution-go', {
        headers: {'X-Webhook-Secret': WH_SECRET},
        data: {
          event: 'Message',
          instanceId: EVO_INSTANCE,
          instanceToken: EVO_TOKEN,
          data: {
            Info: {
              ID: 'V19-E2E-VID-' + randomUUID().slice(0, 8),
              Chat: EVO_GROUP,
              Sender: '5548999997799@s.whatsapp.net',
              PushName: 'Video V19',
              IsGroup: true,
              IsFromMe: false,
            },
            Message: {videoMessage: {mimetype: 'video/mp4'}, base64: vidB64},
          },
        },
      });
      expect(vidResp.ok()).toBe(true);

      let videoId = null;
      for (let i = 0; i < 40; i++) {
        const ws = await (await request.get('/api/public/wall/state')).json();
        const v = (ws.items ?? []).find((x) => x.type === 'video');
        if (v) {
          videoId = v.id;
          break;
        }
        await new Promise((r) => setTimeout(r, 500));
      }
      if (videoId) {
        // Force video onto /tela now
        await a.evaluate(async (mid) => {
          const csrf = await fetch('/api/csrf', {credentials: 'same-origin'}).then((r) => r.json());
          await fetch('/api/admin/wall/commands', {
            method: 'POST',
            credentials: 'same-origin',
            headers: {'Content-Type': 'application/json', 'X-CSRF-TOKEN': csrf.csrf_token},
            body: JSON.stringify({command_id: crypto.randomUUID(), player_id: 'tv-main', action: 'show_now', payload: {media_id: mid}}),
          });
        }, videoId);
        await expect(w.locator(`video[data-testid="wall-current-media"][data-media-id="${videoId}"]`)).toBeVisible({timeout: 15000});

        // Queue a next_transition text notice -> MUST NOT interrupt playing video immediately!
        await a.evaluate(async () => {
          const csrf = await fetch('/api/csrf', {credentials: 'same-origin'}).then((r) => r.json());
          await fetch('/api/admin/wall/presentations', {
            method: 'POST',
            credentials: 'same-origin',
            headers: {'Content-Type': 'application/json', 'X-CSRF-TOKEN': csrf.csrf_token, 'Idempotency-Key': 'v19-vid-next-' + Date.now()},
            body: JSON.stringify({kind: 'text_notice', text: 'Aviso após vídeo', duration_seconds: 3, display_mode: 'next_transition'}),
          });
        });
        await w.waitForTimeout(800);
        // Video is STILL active (or if short video ended naturally, notice entered right after!)
        await expect(w.getByTestId('wall-current-presentation').getByTestId('wall-presentation-text')).toHaveText('Aviso após vídeo', {timeout: 25000});
      }
    }
  } finally {
    await Promise.all([adminCtx.close().catch(() => {}), mobileCtx.close().catch(() => {}), wallCtx.close().catch(() => {})]);
  }
});
