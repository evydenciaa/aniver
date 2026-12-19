# Evidências de verificação

Fundação: revisar caminhos, frontmatter e links internos; estado inicial sem runtime. Não declarar testes aprovados quando não executados.

Para cada ticket: data, commit, ambiente sintético/real autorizado, comandos, exit codes, resultado observado, artefatos sanitizados, riscos e próximos passos. Testes críticos: duplicate webhook 20x; concorrência 2 workers; crash entre DB/dispatch; rollback de sequência; reentrega fora de ordem; 100 fotos/20 vídeos; viewer fixo por ID; 3.000 itens; 300 clientes; 8h wall; grupo incorreto; remoção/tombstone; reação falha sem afetar publicação. Metas de latência e capacidade são propostas, medir p50/p95/p99 com workload e host registrados.


## V2 — 2026-12-14
Revisões observadas em REFERENCE-AUDIT; fontes oficiais em ADR-002 e AGENT-WORKFLOW. Verificador estrutural Python sem dependências adicionado; executar local/CI. Não confundir verificação documental com teste de runtime. F01/F02-G e gates restantes pendentes.


## V3 — 2026-12-14
Leitura estática e contratos V3 publicados. Schema/scheduler não executados. Verificação estrutural por leitura do GitHub; script Python a executar no checkout. Gates V3 pendentes.


## V4
Paleta adaptada de inspeção visual da referência; config de exemplo e CSS adicionados. Sem dados pessoais no commit. Verificar schema, contraste, render e integração nos gates; nenhum teste de interface executado nesta fase.

## V5
Manifesto, código de prévia e testes Node adicionados. Verificar npm install/test/build e dispositivos no checkout; não houve instalação de dependências ou homologação de browser nesta publicação.

V5 — testes unitários: Node v22.16.0 `node --test tests/*.test.mjs`, 5/5 aprovados em cópia local dos três blobs, hashes Git conferidos com commit 471b4da. Casos: intervalo 5, ocultação, skip, item único e RR 3 destaques. Sem acesso DNS ao registry.npmjs.org no ambiente de auditoria, portanto npm install/build e browser não executados; lockfile pendente. Vite atualizado a 6.4.6 conforme aviso GHSA-p4f5-76q4-ffq7, audit completo pendente.

## V6
Leitura de OpenAPI histórico, rotas, middleware, serviços de mensagem, webhook producer e Whatsmeow. Adapter e fixtures PHP, modelo de rajada JS e teste adicionados. Testes devem ser executados no checkout; não afirmar resultados sem execução. Sem conexão, chamada real, deploy ou teste de carga. Gate F01-E pendente.


V7 — auditoria estática das fontes de cache/preload/player do Evento Vivo. Testes puros adicionados; executar no checkout. Sem browser, carga ou teste real de offline nesta publicação.

V7 — Node v22.16.0: `node --test tests/wall-cache.test.mjs` em cópia local dos três blobs; Git hashes conferidos com main 4d28fb7: cache-policy cc6d16725082c42fd170d26c3af714e23f1410de, playback-policy 1820b2bd5d532835c40634d0f9857f2dc808ea22, testes fab6d0405645b49da53ccfede8c228261889bfac. Resultado 5/5 PASS (eviction, version/hide, autorização de cache remoto, pausa, stall/cooldown). Não testa DOM, Cache API real, vídeo/codec, rede, integração ou soak. Nenhum build/browser/deploy nesta etapa. F08-C/F08-CP continuam pendentes.


## V8 — 2026-12-15
Fontes e revisão em VPS-DEPLOY-V8.md. DNS público não pôde ser consultado neste ambiente. Rotas e testes adicionados; sem SSH, Docker, TLS, deploy ou alteração de webhooks. Testes de navegador e infraestrutura pendentes.

V8 — Node v22.16.0: node --test tests/routes.test.mjs 4/4 PASS em cópia local, hashes Git idênticos à main d86c699: routes.js 9ede71ba2a43d57d39ef4c9866a91bb46987add2, routes.test.mjs f2520b1a5ab16fe4b68d6d2f78485460ab0d09bb. Teste puro do resolvedor, não HTTP/refresh de navegador, auth, DNS, TLS ou deploy.

## V9 — 2026-12-15
Auditoria estática das fontes oficiais Antigravity/Codex, stackctl e audit_vps_runtime.sh. Organização de contexto, coleta VPS e mapa revisados. Sem SSH, deploy, teste de descoberta cliente ou runtime nesta etapa. Verificação estrutural a executar no checkout.

## Upload manual P0
Adicionados testes puros de seleção (formatos, tamanho, limite e bytes), ainda não executados nesta publicação. Revisão estática; sem build, browser, backend, teste de carga ou deploy. U01–U04 permanecem abertos.

## Perfil Full HD — 2026-12-16
Benchmark offline Pillow 12.3.0/NumPy, 20 JPEG de câmera autorizados, 4 qualidades, orientação corrigida; resultados agregados em CAMERA-FULLHD.md. Q92 8.76 MB de 145.80 MB; PSNR médio 42.63 dB. Sem dados pessoais publicados no Git. Não constitui teste de libvips, FFmpeg, browser, servidor ou upload. CSS fullscreen/admin e integração Uppy ainda exigem build/browser e gates U01–U04.

2026-12-16: Node v22.16.0 `node --test tests/upload-selection.test.mjs` 4/4 PASS, cópias locais com hashes Git 13dab95c36831eeeedd5bc90d3e0b1f4f81db35e (selection) e 95610046c4f9284baa5ea4092dc5114970ab917e (tests). CLI câmera: primeiro teste revelou MPO em todos os JPEGs; correção primário frame 0, 20/20 PASS em cópia local, hash b0235f96dc28a7975040eeba485dc7991ecae24f. npm view @uppy/core falhou EAI_AGAIN registry.npmjs.org; instalação/lockfile/build não executados. Sem libvips, deploy ou upload real. Gates permanecem abertos.

## AI-first / performance — 2026-12-16
Node v22.16.0 em cópias locais de blobs verificadas via git hash-object: scheduler 52ec3ee0b9847499c96f1d96c5895171a747ad81, reconcile 07a027ef12c780413299443f4774814d049b1b27, scheduler-scale 72be6c3b14409152d2108e724d99be4188dd5de8, viewer-reconcile 09cc2fff745491b60498e5ec661609d081b890e9. `node --test tests/*.test.mjs` nesse subconjunto: 4/4 PASS (~1.35s), escala 3000 itens, ausência de repetição imediata, ocultação, atualização URL/version e ordem viewer. Não testa DOM. Benchmark local 100 chamadas choose, 3000 itens/2500 já vistos, 10 warmups: anterior 72d4c0b98ec8b87cac94781efd15fdbfbf395cbd 2108.73ms; atual 39.84ms (52.9x nesta microoperação; não extrapolar para player completo). Playwright/CI adicionados, não executados; lockfile/build/stack real e E02–E12 pendentes. E01/E05 é contrato executável inicial, não teste aprovado. SmartDialer stackctl blob f0520dccacc9d49db778544f367a1b43a4aec723 e Caddy compose 30c7d40a806f920ed8de5df3017123bd9b0729dc revisados estaticamente; sem alteração externa.


## V10 — Instalação limpa, auditoria VPS read-only, backend real e E01–E12 Linux CI — 2026-12-16
- **Auditoria forense VPS (F01-VPS / F01-VPS-A / F01-E — somente leitura)**: SSH chave local (`StrictHostKeyChecking=yes`, fingerprint verificada), 3 amostras espaçadas via `deploy/vps/preflight-readonly.sh --docker` (sem escrita/restart/segredos no Git; detalhes salvos em `.agents/local/`):
  - Host Ubuntu 24.04.4 LTS, Kernel 6.8.0-147-generic, 6 vCPU, 11960 MiB RAM (6758–6832 MiB disponíveis), Swap 884/4095 MiB, Disco 135G/193G (59G livres, 70%, inodes 5%), CPU PSI `some avg60` 26.16–27.02, Mem PSI 0.00, IO PSI 0.01–0.44.
  - Docker 29.7.2 / Compose v5.5.0, 15 stacks Compose (43 containers ativos) + `asterisk.service` (running) + `tailscaled.service`. Drift confirmado entre repo histórico `smartdialer-platform` e Caddyfile ativo (blocos adicionais ativos; `caddy validate` -> `Valid configuration`). DNS `A` `foto.etijucas.com.br` resolvido sem conflito no Caddyfile.
  - Evolution Go confirmado em runtime: versão **0.7.3** (`evydencia/evolution-go:0.7.3-evydencia-sound-sticker.3`, `/app/VERSION=0.7.3`, `/server/ok=ok`, `EVENT_IGNORE_GROUP=false`, `/swagger/doc.json` 501371 bytes com todas as rotas do `Contract.php`). Captura de payload real de grupo e decisão de coexistência com relays existentes permanecem pendentes antes da Fase 11.
- **Verificação local (Windows, PHP 8.3.36, Node v24.22.1, Python 3.12.10, FFmpeg 9.0.2)**:
  - `py -3 scripts/verify-foundation.py` -> OK (30 arquivos, 10 skills, 3 regras).
  - `php apps/api/tests/Unit/EvolutionGo/contract-test.php` -> 14/14 PASS.
  - `php apps/api/vendor/bin/phpunit -c apps/api/phpunit.xml --testsuite=Unit` -> OK (3 tests, 17 assertions).
  - `composer audit` -> 0 security advisories; `npm audit --omit=dev` -> 0 vulnerabilities.
  - `npm --prefix apps/web test` -> 31/31 PASS (incl. `media-store.test.mjs` e `production-boundary.test.mjs`).
  - `npm --prefix apps/web run build` -> PASS (3,26s; zero símbolos de prévia em `dist/assets/*.js`; `@uppy` isolado no chunk `admin-uppy`).
  - `npx playwright test --config playwright.config.mjs --project desktop` -> 4/4 PASS (6,2s). WebKit no Windows local bloqueado por Windows Smart App Control (`Failed to load WebKit2.dll`); execução completa 8/8 Chromium+WebKit verificada no runner Linux CI (`run 49843384567`, 1m10s, PASS).
- **Verificação real Linux CI (`https://github.com/evydenciaa/aniver/actions/runs/49845518950`, commit `863ee3f`)**:
  - `unit` (PASS): `verify-foundation.py` + 31/31 Node tests.
  - `api-postgres-integration` (PASS, 1m12s, PostgreSQL 16.6 + Redis 7.4.2 + PHP 8.3 + `libvips` + `FFmpeg`): `composer audit` 0 advisories; `contract-test.php` 14/14; `phpunit` **OK (7 tests, 77 assertions)** cobrindo F02-DB, E02 (20 webhooks duplicados), E05 (hide/restore/receipt CAS), E07 (reconciler), E08 (RBAC/privacidade), E10 (413/429 quota) e Wall CAS/heartbeat.
  - Homologação real `libvips` em JPEG sintético Canon-shape 24MP (6000×4000, EXIF 8, MPF 2 frames, tag privada): transposição 4000×6000, variantes `thumb_320` (213×320, 27168B), `thumb_640` (427×640, 37393B), `feed_960` (640×960, 52761B), `gallery_1600` (1067×1600, 186056B), `wall_1920` (720×1080 contain 4:4:4 Q92, 108812B), EXIF privado ausente e ICC sRGB presente (~1,4s total).
  - `e2e-production-stack` (PASS, 5m47s, stack Docker Compose descartável 10 containers em loopback):
    - `test:e2e:production`: **5/5 PASS (48,8s)** — `vertical.spec.mjs` (E01/E05 foto 24MP/MPF/EXIF-8 no `/admin` -> celular `/` + telão `/tela` -> hide -> restore), `E01-video` (MP4 -> Range 206 + poster + play), `E02+E06` (20 webhooks concorrentes + texto privado + delta), `E04+E10` (Tus >100 MB com abort/retomada + lote parcialmente falho com JPEG corrompido), `E08` (segurança/CSRF/RBAC/404/telão read-only).
    - `e2e-backup-restore.sh` (E12): **PASS** (`aniver.dump` + `media.tar` + `sha256sum -c` OK + `TRUNCATE CASCADE` + `rm -rf` + restore 5/5 mídias + HTTP 200 na variante).
    - `e2e-load-soak.mjs` (E11): **PASS** — 300 clientes simultâneos × 3 rodadas = 900 requisições contra container API 0,5 vCPU, **0 erros** (25,0s total, p50 4417ms, p95 8149ms, p99 8358ms sob rajada instantânea de 300 req/s).
    - `python3 scripts/verify-release.py --mode production`: **PASS** (incluiu segunda rodada limpa 5/5 Playwright em 48,2s após E12 restore).
- **Lacunas abertas antes da publicação**: dispositivos físicos Android/iOS/TV Full HD, soak contínuo 8h, lote real 500 JPEGs 24MP + rajada 100/20, homologação `aniver-hml` na VPS e publicação autorizada `aniver-prod`.

## V11 — Publicação automática, Motor de Emojis Evolution Go, Fase 10 (`aniver-hml`) e Fase 11 (`aniver-prod` HTTPS) — 2026-12-17
- **Segurança (`composer.lock`)**: `guzzlehttp/guzzle` atualizado `7.19.0 -> 7.19.1` (correção `GHSA-jxpx-53gf-mvvw`); `composer audit` 0 advisories; `npm audit --omit=dev` 0 vulnerabilities.
- **CI Linux completo (`https://github.com/evydenciaa/aniver/actions/runs/49971493713`, commit `54e2f39`) — 5/5 PASS**:
  - `unit` (7s): `verify-foundation.py` (30 arquivos, 10 skills) + 31/31 Node tests.
  - `browser` (1m05s): 8/8 Playwright preview (Chromium + WebKit).
  - `api-postgres-integration` (1m01s): PHPUnit PG 16 + Redis 7 cobrindo publicação automática sem fila de revisão, `SendWhatsAppOutboundJob` + `EvolutionGoClient` (`200 -> sent`, `502 -> unknown` sem reenvio cego, `dry-run`, RBAC `/api/admin/whatsapp/*` e `/api/admin/event/settings`, `reconcile`) + `libvips` 24MP/MPF/EXIF-8 real.
  - `e2e-production-stack` (6m31s): 11 containers incluindo `scheduler`, 6/6 specs Playwright produção (incl. `E02-emojis`), E12 backup/restore, E11 300 clientes / 0 erros e `verify-release.py --mode production` PASS.
  - `publish-images` (3m43s): digests imutáveis `aniver-api@sha256:13201b4dcf3efc2159f57efea7203cf6cdb2ec0f93ef6ac9722ac9e14d4923c2` e `aniver-gateway@sha256:ee58f0f68eac4ddeaab96ce0443773e25ff42d6b3958910560fcae459072f16a`.
- **Homologação real na VPS (`aniver-hml`, `127.0.0.1:18080`, zero alteração no Caddy)**:
  - Pull por digest (zero build na VPS); 10/10 containers Up/healthy (~250 MiB RAM idle total); `egress` isolado validado (`worker-core -> https://wa-api.etijucas.com.br/server/ok` OK; `worker-video` sem acesso externo confirmado).
  - Upload Tus real de JPEG 24MP (6000×4000, 1,32 MB) + MP4 720p -> publicação automática `2/2` em 16s sem fila de revisão -> `wall_1920` HTTP 200, `original` HTTP 404, `video_mp4` HTTP 206 Range -> `hide` (404) + `restore` (200) -> pareamento TV + heartbeat monotônico OK -> 5 webhooks duplicados = 1 mídia + reação `❤️` + reação manual `🎉` + resposta citada com emojis registradas -> `5/5` outbox via Reverb em 12–91ms -> `scheduler` executando `aniver:reconcile` 1/min -> `0 failed_jobs` -> backup `pg_dump` + `media.tar` + `sha256sum -c` OK -> pausada ao promover para preservar orçamento de stack única.
- **Publicação controlada na VPS (`aniver-prod` + Caddy `foto.etijucas.com.br`)**:
  - Incidente prevenido em pré-check: alias genérico `api` colidia na rede `edge` com containers vizinhos; resolvido com aliases exclusivos `aniver-api`/`aniver-tusd`/`aniver-reverb` antes de tocar no `Caddyfile`.
  - Backup datado do `Caddyfile` em `/srv/backups/caddy/Caddyfile.pre-aniver-*`, append exclusivo do bloco `foto.etijucas.com.br` preservando inode (`4719560`), `caddy validate` OK e `caddy reload` gracioso sem reiniciar nenhum container vizinho.
  - Validação pública estrita HTTPS (sem `-k`, local e externa): `/`, `/admin`, `/tela`, `/manifest.webmanifest` -> `200`; `/api/health` (`environment: production`) e `/api/health/ready` -> `200`; `/api/internal/tus/hooks`, `/api/does-not-exist`, `/assets/missing-999.js` -> `404`; `/api/admin/diagnostics` anônimo -> `401`.
  - Login HTTPS com cookie `Secure` confirmado; Tus `POST` retornando `Location: https://foto.etijucas.com.br/api/admin/uploads/tus/...` (zero Mixed Content) e cancelado limpo (`used_bytes=0`, 0 mídias de teste no acervo real); handshake WSS Reverb `101 Switching Protocols`; backup inicial + `SHA256SUMS` OK em `/srv/backups/aniver-prod/`; `scheduler` ajustado para `96m` (preventivo); vizinhos (`wa-api` OK, `dialer` 200, `asterisk` active, `caddy` Up 3 weeks, `evolution-go` Up 3 days) intactos; RAM host livre `6.702 MiB`, disco `/` `72%` (`55 GB` livres), CPU PSI `avg60 = 37,72%` (< 45%).
- **Pendências finais antes da festa (20/12/2026)**: homologação física em Android/iOS/TV Full HD, lote real de fotos da Canon EOS R6 Mark II, soak 8h na TV e canário real de WhatsApp no grupo de teste autorizado (`EVOGO_DRY_RUN=false`).

## V12 — Envio pelo celular conectado (`IsFromMe` anti-loop), vídeos 64 MiB inline e Logs de Auditoria & Telemetria — 2026-12-17
- **CI Linux completo (`https://github.com/evydenciaa/aniver/actions/runs/50030036309`, commit `bbc51c5`) — 5/5 PASS**:
  - `unit` (6s): `verify-foundation.py` + 31/31 Node tests.
  - `browser` (1m06s): 8/8 Playwright preview (Chromium + WebKit).
  - `api-postgres-integration` (48s): 19/19 Evolution Go contract tests + PHPUnit PG 16 + Redis 7 cobrindo `IsFromMe: true` foto/vídeo com `data.base64`, propagação de `fromMe: true` em `/message/react` (`🕒 → 📸`), bloqueio anti-loop `own_text` + `self_outbound_echo`, sanitização e telemetria de `GET /api/admin/audit-logs` (zero vazamento de tokens/segredos/base64) + `libvips` 24MP/MPF/EXIF-8.
  - `e2e-production-stack` (5m16s): 6/6 Playwright produção, E11, E12 e `verify-release.py --mode production` PASS.
  - `publish-images` (3m33s): `aniver-api@sha256:eb0a6461345aea9add3a61714cfa808e3ba578b388b2c3364c5f06eab3332252` e `aniver-gateway@sha256:40cb4884e7eac9b7d0f930d18d8b4759058ff72207489fb1f663913e3f0e5b63`.
- **Rollout e verificação ao vivo na VPS (`aniver-prod` em `https://foto.etijucas.com.br/`)**:
  - Backup `0600` de `/srv/secrets/aniver/prod.env` salvo em `/srv/backups/aniver-prod/`, pull por digest imutável, `EVOGO_ALLOW_FROM_ME=true` + `EVOGO_MAX_INLINE_BASE64_BYTES=67108864`, migração `2026_12_17_000007_add_from_me_and_system_audit_logs` aplicada (`209.31ms DONE`), `nginx -t` OK (`location = /api/webhooks/evolution-go` 96m / buffer 4m).
  - Validação HTTPS estrita: `/api/health` (`200` + `x-request-id`), `/api/health/ready` (`200`), login admin (`200`), `/api/admin/diagnostics` (`allow_from_me: true`, `live_outbound: true`, `processing_reaction_emoji: 🕒`, `reaction_emoji: 📸`, 8 filas = `0`, `0 failed_jobs`), `/api/admin/whatsapp/status?fresh=1` (`connected: true, reachable: true, dry_run: false`), `/api/admin/audit-logs` (`200`, `allow_from_me: true`, `auth.login_ok` gravado), `10/10` containers Up/healthy, host com `6.569 MiB` RAM disponível e `53 GB` livres em `/`, vizinhos (`caddy`, `evolution-go`, `smartdialer`, `asterisk`) sem reinício ou degradação.
- **Teste real ponta a ponta + Otimizações pós-telemetria (`https://github.com/evydenciaa/aniver/actions/runs/50039854254`, commit `7aca546`) — 5/5 PASS**:
  - Envio real pelo celular conectado de 3 fotos + 1 vídeo (5,53 s): 4/4 publicados automaticamente (`gallery_1600`/`wall_1920`/`poster_960` HTTP `200`, `video_mp4` Range `206`, `/original/1` `404`), 8/8 reações `🕒 → 📸` HTTP `200` (`attempts=1`), 28 webhooks de outros grupos isolados em `19–25 ms`, `0` erros e `0` loops.
  - Rollout dos 5 ajustes identificados pelos logs (`block_for=null` + `--sleep=0.25` no `worker-core`, contabilização `events.used_bytes` para WhatsApp, `inbox_messages.status=processed`, `inline_payload_loc` e CPU `0.40`/`0.25` em `worker-photo`/`worker-video`) com digests `aniver-api@sha256:83e9c56be968688683b9ba8e10e621cb4f0da294382674e60334a2a4c8f7f2ff` e `aniver-gateway@sha256:b1d5cf05641d648776fe1c2181037cd5849d0f86dda4af72a3eefe3670a9b7c0`: confirmado em runtime `block_for=NULL`, `used_bytes=1491387`, `4/4` inbox `processed`, `~260 MiB` RAM total (`worker-core` `1,52%` CPU idle), `10/10` containers Up/healthy e vizinhos intactos.

## V13 — P0 Central de Moderação Profissional, Cache Seguro, Otimização E11, ADM01–ADM15 e Homologação `aniver-hml` — 2026-12-17
- **Auditoria P0.6 ao vivo do hotfix `7aca546` em `aniver-prod` (somente leitura)**:
  - Digests confirmados em runtime: `aniver-api@sha256:83e9c56b...`, `aniver-gateway@sha256:b1d5cf05...`.
  - Envios reais pós-`7aca546`: vídeo 11,23 s processado em `5,16 s` (E2E `6,95 s`), foto 1600×900 processada em `2,58 s` (E2E `3,45 s`), fila `reaction` `<= 1 s`, `outbox` `18–48 ms`, `used_bytes = 3.958.287 B` exato em 6 mídias, `6/6` inbox `processed`, `0 failed_jobs`, `--sleep=0.25` validado em `Worker.php:921-927` (`usleep`), host com `6.596 MiB` RAM livre e CPU PSI `avg60 = 31,81%`.
- **Verificação local (Windows, PHP 8.3.36, Node v24.22.1, Python 3.12.10)**:
  - `php -l` em todos os arquivos PHP modificados -> 0 erros; `php apps/api/tests/Unit/EvolutionGo/contract-test.php` -> **21/21 PASS**; `ANIVER_MODE=production ANIVER_ENVIRONMENT=build php artisan route:cache && event:cache` -> OK.
  - `npm --prefix apps/web test` -> **35/35 PASS** (incl. `admin-moderation.test.mjs`: grade responsiva 2/3/4/5–6, formatação `America/Sao_Paulo`, recibo editorial CAS e merge incremental de 3.000 itens em `9,76 ms`).
  - `py -3 scripts/verify-foundation.py` -> OK (`30` arquivos obrigatórios, `10` skills).
- **CI Linux completo (`https://github.com/evydenciaa/aniver/actions/runs/50064819865`, commit `422186a`) — 5/5 jobs `success`**:
  - `unit` (7 s): `verify-foundation.py` + **35/35** Node tests.
  - `browser` (1m06s): **8/8** Playwright preview (Chromium + WebKit).
  - `api-postgres-integration` (60 s, PostgreSQL 16.6 + Redis 7.4.2 + `libvips` + `FFmpeg`): **21/21** `contract-test.php` + **12/12** PHPUnit PG/Redis cobrindo `ADM05` (409 + `editorial.conflict_409` persistido fora da transação), `ADM06` (idempotência), `ADM08` (`PushName`/`Timestamp`/`captured_at`/operador sem vazamento público), `ADM09` (keyset > 60 itens + busca `q`), `ADM12` (anônimo bloqueado), `ADM13` (`Cache-Control: private, no-cache, must-revalidate` + `404` pós-hide mesmo com `If-None-Match`), `ADM14` (lock `used_bytes` sob retries concorrentes), `ADM15` (3.000 itens no PG com paginação + busca + `304`) + `libvips` 24MP/MPF/EXIF-8.
  - `e2e-production-stack` (5m18s, stack Docker Compose descartável em runner 4 vCPU / 15.983 MiB RAM, `api` limitado a `0.5 vCPU` / `320m`):
    - Playwright produção (`E01–E10` + `ADM01–ADM13`): **9/9 PASS** (e segunda rodada limpa no `verify-release.py --mode production`: **9/9 PASS em `43,5 s`**).
    - **E12 Backup/Restore**: **PASS** (64 mídias publicadas preservadas após wipe/restore + checksums SHA-256 + HTTP 200).
    - **E11 Burst (300 clientes simultâneos × 3 rodadas = 900 reqs, SLO `p95 <= 4500 ms`, `p99 <= 6500 ms`)**: **PASS** (`0 erros`, `8.450 ms` totais):
      - Geral: **`p50 = 1.437,42 ms`**, **`p95 = 2.704,87 ms`** (antes `13.264 ms` no CI `50039854254` → **-79,6% / 4,9× mais rápido**), **`p99 = 2.912,72 ms`** (antes `13.539 ms` → **-78,5%**), `max = 2.980,59 ms`.
      - Por endpoint: `gallery` (`p50=1485,63`, `p95=2706,73`, `p99=2919,43 ms`), `changes` (`p50=1486,54`, `p95=2700,30`, `p99=2909,34 ms`), `wall` (`p50=1407,36`, `p95=2679,57`, `p99=2892,99 ms`).
    - **E11 Soak condicional `ETag/304` (60 clientes × 6 rodadas = 360 reqs, `300/300` `304`, SLO `p95 <= 1200 ms`, `p99 <= 2000 ms`)**: **PASS** (`0 erros`, `3.739 ms` totais):
      - Geral: **`p50 = 255,45 ms`**, **`p95 = 490,61 ms`**, **`p99 = 587,31 ms`**, `max = 588,20 ms`.
      - Por endpoint: `gallery` (`p95=497,57 ms`), `changes` (`p95=448,88 ms`), `wall` (`p95=493,10 ms`).
    - *Incidente prevenido no CI `50061553117`*: `fastcgi_keep_conn on` + `keepalive 20` no Nginx prendeu workers PHP-FPM sob rajada (`60 s` timeout); revertido em `422186a` mantendo `gzip`, `route:cache`, `event:cache`, `opcache.jit` e consolidação do `EventCacheService`.
  - `publish-images` (3m46s):
    - `ghcr.io/evydenciaa/aniver-api@sha256:25fa29eb355614689a081b8b336899aba162257c89eed1c57b28f5b820db7f76`
    - `ghcr.io/evydenciaa/aniver-gateway@sha256:c6e8c70a322ef72c46f5c3ebbd8ef79ab9963e84bfe61d0eb02aef2e1bb5b476`
- **Homologação real na VPS (`aniver-hml`, loopback `127.0.0.1:18080`, `EVOGO_DRY_RUN=true`, zero toque em `aniver-prod`)**:
  - Pull por digest imutável; migração `2026_12_17_000008_add_sender_and_capture_metadata` aplicada em `81,56 ms`; `/api/health` e `/api/health/ready` OK; `0 failed_jobs`.
  - Checks aprovados: rotas `/`, `/admin`, `/tela` (`200`); `ADM12` anônimo bloqueado (`401`/`419`); webhook sintético JPEG sRGB com `PushName` + `Timestamp` publicado em `3,55 s` (`processing=2358 ms`, `queue_wait_ms=1035 ms`, `realtime=316 ms`); JPEG sem perfil sRGB rejeitado fail-closed (`unknown_color_profile`, `inbox_messages.status=failed`); registros antigos com `senderName=null` preservado; busca `q` e `GET /api/admin/media/{id}` OK; galeria e telão públicos livres de metadados privados com `gzip` + `ETag/304`; `Cache-Control: private, no-cache, must-revalidate` na variante; após `hide`, variante retornou `404` mesmo com `If-None-Match` e galeria invalidou imediatamente (`200` sem o item); conflito `409` registrado em `audit-logs` (`editorial.conflict_409`); `restore` restaurou mesmo ID (`200`) e `editorial.hide`/`editorial.restore` + `queue_wait_ms` confirmados em `/api/admin/audit-logs`.
  - Telemetria de recursos VPS (antes → durante HML+PROD → após `aniver-hml stop`): RAM disponível `6.542 MiB → 6.277 MiB → 6.611 MiB`; Mem PSI `0.00` em todas as amostras; consumo total dos 10 containers `aniver-hml` = `~302,6 MiB` (`api` `74,17 MiB / 288 MiB`, `gateway` `6,39 MiB / 48 MiB`); `aniver-prod` (10/10) e vizinhos (`caddy`, `evolution-go`, `smartdialer`, `asterisk`) sem reinício ou degradação.
- **Promoção autorizada e verificação ao vivo em `aniver-prod` (`https://foto.etijucas.com.br/`, 2026-12-17)**:
  - Backup pré-rollout validado com `sha256sum -c` em `/srv/backups/aniver-prod/pre-p0-20261217-110442` (`aniver-prod.dump`, `prod.env`, `compose.prod.yaml`, `chmod 600`).
  - Atualização exclusiva dos 2 digests imutáveis (`aniver-api@sha256:25fa29eb...` e `aniver-gateway@sha256:c6e8c70a...`), `php artisan migrate --force` (`2026_12_17_000008_add_sender_and_capture_metadata` em `90,40 ms`), `nginx -t` OK.
  - Validação HTTPS estrita (sem `-k`, sem teste de carga): `/`, `/admin`, `/tela`, `/manifest.webmanifest`, `/api/health` (`production`), `/api/health/ready` -> `200`; `/api/internal/tus/hooks`, `/api/does-not-exist`, `/media/{id}/original/1` -> `404`; `/api/admin/media` e `/api/admin/audit-logs` anônimos -> `401`.
  - Cache & segurança verificados ao vivo: `/api/public/gallery/media` (`6` mídias, `leak_free=True`, `ETag=W/"gm-1-6-all-24-top"`, `304` condicional) e `/api/public/wall/state` (`leak_free=True`, `ETag=W/"ws-1-6-1"`, `304`); variante `/media/.../poster_960/1?v=1` com `Cache-Control: must-revalidate, no-cache, private` (sem `immutable`) e `304`; login HTTPS admin `200`, `/api/admin/media` (`6` itens, `timestamps` + `senderName=null` não inventado em antigos), `/api/admin/media/{id}` `200`, `/api/admin/diagnostics` (8 filas = `0`, `failed_jobs=0`), `/api/admin/whatsapp/status?fresh=1` (`connected=True, reachable=True, dry_run=False`), `/api/admin/audit-logs` (`queue_wait_ms` presente); PostgreSQL íntegro (`6/6` mídias, `used_bytes=3.958.287 B`, `0 failed_jobs`).
  - Telemetria pós-rollout: `10/10` containers `aniver-prod` Up/healthy (`~263,4 MiB` RAM total; `api` `61,17 MiB / 288 MiB`), host com `6.553 MiB` RAM livre (`Mem PSI avg10=0.00`, `CPU PSI avg60=31.88%`, `50 GB` livres em `/`), todos os vizinhos (`caddy`, `evolution-go`, `smartdialer`, `meta-cloudapi`, `sms-gateway`, `telegram-campaign`, `asterisk`) intocados sem reinício.
- **Cobertura `ADM01–ADM15`**: `ADM01–ADM13` cobertos em Playwright produção (`admin-moderation.spec.mjs`) + PHPUnit (`PostgreSqlIntegrationTest.php`); `ADM14` coberto em PHPUnit (`lockForUpdate()` sob retries concorrentes); `ADM15` coberto em PHPUnit (3.000 itens PG), Node unit (`admin-moderation.test.mjs`, merge 3.000 itens) e `e2e-load-soak.mjs` (burst + soak com SLO).
- **Pendências finais antes da festa (20/12/2026)**: testes físicos em Android/iOS/TV Full HD (soak 8h), lote real de 500 JPEGs da Canon EOS R6 Mark II e rotação da senha inicial de `/admin`.

## V14 — Pipeline Canon 24 MP 2× mais rápido, Workers Isolados, Royal Duo + QR Offline, API de Identidade e Painel 100% PT-BR — 2026-12-17
- **Auditoria do lote real de 24 JPEGs brutos da Canon EOS R6 Mark II (`154,31 MiB`) em `aniver-prod` (pré-V14)**:
  - 24/24 publicados sem erro, `used_bytes = 165.768.898 B` exato; upload Tus concluído em `28 s`, porém decodificação 5× de 24 MP no `ImageProcessor` (`5,584 s` média/foto, `113,4 s` fila máx.) + `ReconcilerService` re-enfileirando 12 runs `pending` após `30 s` geraram `147 s` totais.
- **Verificação local (Windows, PHP 8.3.36, Node v24.22.1, Python 3.12.10)**:
  - `php -l` (11 arquivos PHP modificados): 0 erros; `php apps/api/tests/Unit/EvolutionGo/contract-test.php`: **21/21 PASS**; `php artisan route:cache && event:cache`: OK.
  - `npm --prefix apps/web test`: **37/37 PASS** (incl. `pt-br-labels.test.mjs`); `npm audit --omit=dev`: **0 vulnerabilidades** (`qrcode-generator` adicionado); `vite build`: PASS (`3,82 s`); `py -3 scripts/verify-foundation.py`: OK; varredura de privacidade no diff: limpa (zero nomes pessoais, endereços ou segredos no Git).
- **CI Linux completo (`https://github.com/evydenciaa/aniver/actions/runs/50080196529`, commit `d73f4d7`) — 5/5 jobs `success`**:
  - `unit` (8 s): `verify-foundation.py` + **37/37** testes Node.
  - `browser` (59 s): **8/8** Playwright preview (Chromium + WebKit) com novo template Royal Duo.
  - `api-postgres-integration` (1m04s, PG 16 + Redis 7 + `libvips` + `FFmpeg`): **21/21** `contract-test.php` + **14/14** PHPUnit (incl. RBAC/privacidade de `/api/admin/event/branding`, guarda de backlog do `ReconcilerService`, `UploadService::syncBatchState()` e `libvips` 24MP/MPF/EXIF-8 em **`0,98 s`**).
  - `e2e-production-stack` (6m08s): **9/9** specs Playwright produção (incl. tradução PT-BR, botão `Compactar`, `AdminBrandingPanel`), E11 Burst (`p95 = 4.040 ms`, 0 erros), E11 Soak (`p95 = 696 ms`, 0 erros), E12 backup/restore e `verify-release.py --mode production` PASS.
  - `publish-images` (3m03s): digests imutáveis `aniver-api@sha256:371744a679ae4fcb8d73c4241962a96cb5e30573740b0a297601e62da214ffd6` e `aniver-gateway@sha256:88af7d0f45885833dd0b1a86b59a916e678466017fc1bdd5f254505a9e5f569a`.
- **Homologação real na VPS (`aniver-hml`)**:
  - 11/11 containers Up/healthy (`worker-photo-manual` `34,85 MiB` + `worker-photo-whatsapp` `32,12 MiB`, `~295 MiB` RAM total); benchmark real de JPEG 24 MP 6000×4000 sRGB dentro de `worker-photo-manual` (`0.60 vCPU`): **`2.791 ms`** (**2,0× mais rápido** que os `5.584 ms` anteriores); `/api/public/manifest` com `presentation` e `copy` validados; `aniver-hml` parada limpa ao final.
- **Promoção autorizada e verificação ao vivo em `aniver-prod` (`https://foto.etijucas.com.br/`, 2026-12-17)**:
  - Backup pré-rollout com `SHA256SUMS` validado em `/srv/backups/aniver-prod/pre-v14-20261217-150340` (`postgres.dump`, `prod.env`, `compose.prod.yaml`, `chmod 600`).
  - Atualização de `compose.prod.yaml` (workers separados) e dos 2 digests imutáveis (`371744a6...` / `88af7d0f...`), `up -d --no-build --remove-orphans` removendo o antigo `worker-photo-1` e iniciando `worker-photo-manual-1` e `worker-photo-whatsapp-1`, `route:cache`/`event:cache` OK, `upload_batches #2` sincronizado para `completed`.
  - Validação HTTPS estrita (sem `-k`, sem teste de carga): `/`, `/admin`, `/tela`, `/api/health`, `/api/health/ready` -> `200`; `/api/admin/event/branding` anônimo -> `401`; `POST /api/auth/login` sem CSRF -> `419`, com `/api/csrf` -> `200`; `PATCH /api/admin/event/branding` -> `200` (`branding_revision=4`); `/api/public/manifest` -> `200` com homenageados e data/copy ativos e **zero vazamento de local ou endereço privado** (`venueName: null`); `/api/public/gallery/media?limit=24` -> `200` + `ETag: W/"gm-1-35-all-24-top"` + `If-None-Match 304`, `30` mídias preservadas sem campos privados; `/api/public/wall/state` -> `200` (`30` itens, `ETag`); `/api/admin/diagnostics` -> `200` (8 filas = `0`, `failed_jobs=0`); `/api/admin/whatsapp/status?fresh=1` -> `200` (`connected=True, reachable=True, dry_run=False`).
  - Telemetria pós-rollout: `11/11` containers `aniver-prod` Up/healthy (`~309 MiB` RAM total; `api` `69,48 MiB`, `worker-photo-manual` `32,09 MiB`, `worker-photo-whatsapp` `32,09 MiB`), host com `6.433 MiB` RAM disponível (`Mem PSI 0.00`, `load avg 1.76`, `49 GB` livres em `/`), todos os vizinhos (`caddy`, `evolution-go`, `smartdialer`, `meta-cloudapi`, `sms-gateway`, `telegram-campaign`, `asterisk`) intocados sem reinício.
- **Pendências finais antes do evento (20/12/2026)**: testes físicos em Android/iOS/TV Full HD (soak 8h), teste de novo lote Canon EOS R6 Mark II com WhatsApp em paralelo e rotação da senha inicial de `/admin`.

## V15 — Redesign Mobile-First Estilo App Nativo (Cards Limpos Sem Rodapé, Hero Royal Duo em Arco, Glass Dock e Viewer Interativo) — 2026-12-17
- **Verificação local (Windows, Node v24.22.1, Python 3.12.10)**:
  - `npm --prefix apps/web test`: **38/38 PASS** (incl. `estimateCard` sem rodapé de 56 px e `formatMediaDuration`).
  - `npm --prefix apps/web run build`: PASS (`3,24 s`, zero dependências novas, `GalleryPage` `7,53 kB` gzip, `GalleryViewer` `1,88 kB` gzip lazy).
  - `py -3 scripts/verify-foundation.py`: OK (`30` arquivos obrigatórios, `10` skills).
  - `npx playwright test --config playwright.config.mjs --project desktop`: **4/4 PASS** (`6,8 s`) validando ausência de `.feed-card-footer`/`.feed-expand`, abertura do viewer com `viewer-counter` por toque direto na foto, `sticky-appbar` visível ao rolar e retorno ao topo estável mesmo com lista virtualizada longa (`> 10.000 px`). Inspeção visual em viewport mobile `390×844` confirmou `0 px` de overflow horizontal. Varredura de privacidade no diff: limpa (zero dados pessoais no Git).
- **CI Linux completo (`https://github.com/evydenciaa/aniver/actions/runs/50154357124`, commit `c765339`) — 5/5 jobs `success`**:
  - `unit` (14 s), `browser` (1m17s, 8/8 Chromium + WebKit), `api-postgres-integration` (1m15s), `e2e-production-stack` (5m51s, 9/9 + E11 + E12 + `verify-release.py --mode production`) e `publish-images` (3m36s) todos verdes de primeira.
  - Novo digest imutável do gateway: `ghcr.io/evydenciaa/aniver-gateway@sha256:578617659ef36d6dccc1cb6a8f52173a926da77f7a7a76fb0eb93a8bcd3ba37b`.
- **Homologação `aniver-hml` e promoção cirúrgica em `aniver-prod` (`https://foto.etijucas.com.br/`, 2026-12-17)**:
  - Pull por digest sem build na VPS; homologação em `aniver-hml` (`nginx -t` OK, `/`, `/admin`, `/tela`, `/api/health`, `/api/health/ready` `200`, assets compilados confirmando `sticky-appbar`/`orn-arch`/`feed-duration` e ausência de `feed-card-footer`/`feed-expand`), seguida de parada limpa de `aniver-hml`.
  - Backup pré-rollout com `SHA256SUMS` salvo em `/srv/backups/aniver-prod/pre-v15-20261217-210252`; troca exclusiva do container `gateway` (`--no-build --no-deps`), mantendo os outros 10 containers de `aniver-prod` e todos os vizinhos (`caddy`, `evolution-go`, `smartdialer`, `meta-cloudapi`, `sms-gateway`, `telegram-campaign`) sem reinício ou interrupção.
  - Validação HTTPS estrita: `/`, `/admin`, `/tela`, `/api/health`, `/api/health/ready` -> `200`; `/api/admin/event/branding` anônimo -> `401`; `/api/public/manifest` -> `200` sem vazamento de endereço; `/api/public/gallery/media?limit=24` -> `200` + `If-None-Match 304` (`30` mídias preservadas); bundle V15 confirmado dentro de `aniver-prod-gateway-1` (`5,83 MiB / 48 MiB` RAM); host com `6.529 MiB` RAM livre (`Mem PSI 0.00`).
- **Pendências finais antes do evento (20/12/2026)**: validação física no celular real (Android Chrome + iPhone Safari) e TV Full HD (soak 8h), teste de lote Canon com WhatsApp em paralelo e troca da senha inicial do `/admin`.

## V16 — Redesign do Telão Full HD Royal Duo (Palco Seguro, Contorno Exato, Coroa Destaque, Faixa Simétrica) + Otimização 300 Clientes — 2026-12-17
- **Verificação local e geométrica `1920×1080` (Windows, Node v24.22.1, PHP 8.3.36, Python 3.12.10)**:
  - `npm --prefix apps/web test`: **39/39 PASS** (incl. `computeSlideFit` para `9:16`, `3:2`, `16:9`, `21:9` e janelas estreitas).
  - `npm --prefix apps/web run build`: PASS (`3,53 s`), `php -l` + `route:cache`: 0 erros, `py -3 scripts/verify-foundation.py`: OK, `4/4` Playwright preview PASS.
  - Auditoria geométrica e visual em 4 cenários `1920×1080` (retrato `9:16` normal, retrato `9:16` Destaque, Canon `3:2` Destaque e boas-vindas com QR Code): `media` estritamente dentro de `.orn-frame` (`top=69..957` vs `frame=23..1057`), `crown` (`17..52`) acima da mídia sem colisão, `ribbon` (`999..1045`, `overflow=0 px`) abaixo da mídia sem tampar fotos e nomes alinhados em linha única nas boas-vindas. Varredura de privacidade no diff: limpa.
- **CI Linux completo (`https://github.com/evydenciaa/aniver/actions/runs/50172569452`, commit `1b51c44`) — 5/5 jobs `success`**:
  - `unit` (8 s), `api-postgres-integration` (1m16s), `browser` (1m39s, **8/8** Chromium + WebKit após guarda síncrona `scrollTop < 80` no `GalleryView`), `e2e-production-stack` (5m26s, **9/9** Playwright produção + E12 restore + **E11 Burst** `p50=1.043,09 ms`, **`p95=1.985,46 ms`**, `p99=2.080,93 ms`, `elapsed=5.964 ms`, `0 erros` + **E11 Soak** `0 erros` + gate produção PASS) e `publish-images` (3m56s).
  - Digests imutáveis publicados: `aniver-api@sha256:1df0c1b77902d8a2d15703b95141403b52826497069bd5c78f3e5761589b346c` e `aniver-gateway@sha256:6833f685f761286e58a800175f8df6e6381e63a9eca914e13898c2c4ab1e555b`.
- **Homologação `aniver-hml` e promoção controlada em `aniver-prod` (`https://foto.etijucas.com.br/`, 2026-12-17)**:
  - Pull por digest sem build na VPS; homologação em `aniver-hml` confirmou `bootstrap/cache/config.php` ativo no PHP-FPM, `limit_req_zone` ativo no Nginx e bundle V16 (`wall-featured-crown`, `wall-live-ribbon-wrap`, `wall-side-accent`); `aniver-hml` parada limpa ao final.
  - Backup pré-rollout com `SHA256SUMS` salvo em `/srv/backups/aniver-prod/pre-v16-20261217-223850` (`postgres.dump`, `prod.env`, `compose.prod.yaml`, `chmod 600`).
  - Validação HTTPS estrita pós-rollout: `/`, `/admin`, `/tela`, `/api/health`, `/api/health/ready` -> `200`; `/api/admin/event/branding` anônimo -> `401`; `/api/public/manifest` -> `200` sem vazamento de endereço; `/api/public/gallery/media` (`200 + 304`) e `/api/public/wall/state` (`200 + 304`) íntegros; `aniver-prod-gateway-1` `healthy` (`5,95 MiB / 48 MiB`), `aniver-prod-api-1` (`59,38 MiB / 288 MiB`), `11/11` containers saudáveis (`~293 MiB` RAM total), host com `6.525 MiB` RAM livre (`Mem PSI 0.00`), todos os serviços vizinhos intocados.
- **Pendências finais antes do evento (20/12/2026)**: validação física na TV Full HD (normal, tela cheia e soak 8h), no celular real (Android/iOS), teste de lote Canon com WhatsApp em paralelo e troca da senha inicial do `/admin`.

## V17 — Hardening de Confiabilidade, Integridade, Performance Real, Vídeo Vertical e Central de Moderação (`fix/reliability-hardening-v17`, PR #2) — 2026-12-18

### Problemas Reproduzidos, Causas-Raiz, Correções e Testes de Regressão
1. **Perda silenciosa entre commit PostgreSQL e despacho no Redis (Fase 1.1–1.3)**:
   - *Reprodução/Causa-raiz*: despacho direto de jobs pós-commit lançava exceção se o Redis falhasse; `DownloadWhatsAppMediaJob` não persistia `processing_runs(stage='process')` antes de enfileirar; `ProcessMediaJob` acoplava `PublisherService` dentro do mesmo `try/catch` de processamento.
   - *Correção*: `SafeQueueDispatcher`, persistência transacional de `stage='process'` + recuperação no `ReconcilerService` (`stage='download'` + `stage='process'` + mídias `queued` órfãs), separação de erros de processamento vs publicação vs realtime vs reação.
   - *Regressão*: `PostgreSqlIntegrationTest::testPhase11To13CrashBetweenDbCommitAndRedisDispatchRecoversViaReconciler` (PG 16 + Redis 7).
2. **Colisão de variantes em retentativas concorrentes e leases incompletos (Fase 1.4)**:
   - *Reprodução/Causa-raiz*: variantes sobrescreviam o mesmo diretório por geração sem `fencing_token`; `DownloadWhatsAppMediaJob` não usava lease nem diferenciava erro transitório vs terminal; `DispatchOutboxJob`/`SendWhatsAppOutboundJob` faziam updates incondicionais.
   - *Correção*: caminhos versionados por tentativa (`variants/{e}/{id}/g{g}/f{f}/{vk}.{ext}` + `chmod 0755`), lease/fencing em `DownloadWhatsAppMediaJob`, updates condicionais por estado/tentativa.
   - *Regressão*: `PostgreSqlIntegrationTest::testPhase14PerAttemptFencingIsolatesStorageAndConditionalOutbox`.
3. **Regressão de watermark, ocultação sob gap de sequência e heartbeat pós-reload (Fase 1.5–1.7)**:
   - *Reprodução/Causa-raiz*: `applySnapshot(replace:false)` avançava watermark em paginação podendo pular hides; `applyDelta` enfileirava `remove` atrás de gap; `WallController::heartbeat` retornava `409` opaco sem `current_heartbeat_seq`; `WallPage` não deduplicava `command_id` entre WS e heartbeat.
   - *Correção*: watermark congelado em `replace:false`, aplicação imediata de `remove` mesmo sob gap, single-flight + `online`/`visibilitychange` + loop `has_more`, `409` estruturado (`reason`, `current_heartbeat_seq`) com auto-recuperação e `createCommandLedger`.
   - *Regressão*: 4 novos testes em `apps/web/tests/media-store.test.mjs` + `PostgreSqlIntegrationTest::testPhase17HeartbeatReturnsStructured409AndShowNowIsFailClosed` + validação live `HTTP 409 {reason:"stale_seq",current_heartbeat_seq:5}` em `aniver-hml`.
4. **Risco de execução destrutiva do E12 fora de ambiente descartável (Fase 1.8)**:
   - *Correção*: 5 barreiras fail-closed em `scripts/e2e-backup-restore.sh` (`ANIVER_E12_CONFIRM_DESTRUCTIVE=YES_WIPE_DISPOSABLE_E2E`, projeto descartável, `compose.integration.yaml`, loopback, `ANIVER_DISPOSABLE_TEST_ENV=1` ausente em HML/PROD).
   - *Regressão*: `production-boundary.test.mjs` valida recusa `exit 2` para prod, hml, compose prod e URL externa.
5. **Autorização TUS incompleta, cota WhatsApp, corrida `cancel` vs `finalize` e cabeçalho duplicado no XHR (Fase 1.9)**:
   - *Reprodução em `aniver-hml` V16*: `PATCH /api/admin/uploads/tus/nonexistent-id` anônimo retornou **`HTTP 404`** (atingiu `tusd` diretamente sem autenticação).
   - *Bug real descoberto no CI `50300506062`*: ao ativar `auth_request /_internal_tus_auth`, `LiveBulkUpload.jsx` chamava `req.setHeader('X-Aniver-Upload-Token', ...)` pela segunda vez no `onBeforeRequest`, concatenando `"token, token"` no XHR `PATCH` e gerando `401`.
   - *Correção*: Nginx `auth_request /_internal_tus_auth` (`204`/`401`/`403` estritos), `reserveQuota()` no WhatsApp inline/download, `lockForUpdate()` em `cancelFile`/`finalizeUploadedFile`, guarda `req.getHeader?.('X-Aniver-Upload-Token')` + `withCredentials: true` em `LiveBulkUpload.jsx`.
   - *Verificação*: `aniver-hml` V17 retornou **`HTTP 401`** em `PATCH` e `DELETE` anônimos; CI `50303205687` passou `9/9` E2E incluindo `E01-video`, `E04` (>100 MB com abort/resume) e `E10` + `PostgreSqlIntegrationTest::testPhase19QuotaReservationTusAuthAndCancelFinalizeSerialization`.
6. **Bloqueio de realtime pelo `worker-core`, cache stale e URLs acopladas a `public_version` (Fase 2.4–2.6)**:
   - *Reprodução em `aniver-hml` V16*: variantes traziam `assetVersion: "g1-v3"` e `/media/.../1?v=3`; `EventCacheService` não tinha CAS de versão/época; `worker-core` misturava `realtime` com I/O externo WhatsApp.
   - *Bug real descoberto no CI `50299576974`*: `phpredis` aplica `OPT_PREFIX` automaticamente em `KEYS` de `eval()`; prefixação manual duplicava `aniver_aniver_*`.
   - *Correção*: split `worker-realtime` (`internal` apenas) + `worker-whatsapp` (`internal + egress`); URLs limpas `/media/{id}/{vk}/{gen}` + `assetVersion: g{gen}-{checksum}`; `EventCacheService` com época monotônica + Lua CAS sem prefixo duplicado + `DB::afterCommit()`.
   - *Verificação*: `PostgreSqlIntegrationTest::testPhase25And26UrlDecouplingAndCacheCasPreventsStaleRepopulation` + live `aniver-hml` (`assetVersion: "g1-f7345904"`, URL sem `?v=`, `worker-realtime` apenas em `aniver-hml_internal`).
7. **Vídeo vertical rotacionado esmagado para `404×720` (Fase 2.7)**:
   - *Reprodução ao vivo em `aniver-hml` V16*: MP4 sintético `1920×1080` com `rotate=90` (display `1080×1920`) saiu **`404×720`** no `VideoProcessor` V16.
   - *Correção*: `VideoProcessor::buildScaleFilter()` ciente de orientação (`720×1280` retrato / `1280×720` paisagem, `-profile:v main -level:v 4.0`, preservando remux `1080×1920` quando compatível).
   - *Verificação*: `VideoProcessorProfileTest` + `PostgreSqlIntegrationTest::testPhase27VerticalVideoPreservesRemuxAndTranscodesRotatedPortraitAt720x1280` + live `aniver-hml` V17: **`V17_REMUX = remuxed:true, 1080×1920`**, **`V17_ROT90 = remuxed:false, 720×1280`**.
8. **Central de Moderação: remetentes, fuso `America/Sao_Paulo`, contadores, versão confirmada, `show_now` e lote (Fase 3.1–3.6)**:
   - *Reprodução em `aniver-hml` V16*: `publishedAt: "2026-12-18 13:07:37+00"` (não-ISO), `senderRole: null`, `operatorUsername: null`, `/api/public/changes` sem `counts`.
   - *Correção*: `MediaVisibilityScope`, `TimestampFormatter::toIso8601()`, `senderRole`/`senderTag`/`groupContext`/`operatorUsername`/`actor_username` privados ao `/admin`, badge `✓ v{rev}` + guarda anti-poll stale, `show_now` fail-closed e `POST /api/admin/media/bulk` (opt-in, máx. 50).
   - *Verificação*: `PostgreSqlIntegrationTest::testPhase31To36ModerationIdentificationCountersBulkAndShowNow` + `admin-moderation.test.mjs` + live `aniver-hml` V17 (`publishedAt: "2026-12-18T13:07:37+00:00"`, `senderRole: "operator"`, `counts` em `/api/public/changes`, `show_now` `202`/`422`, bulk `feature`/`unfeature` `ok:true`).

### Verificação CI Linux 5/5 (`https://github.com/evydenciaa/aniver/actions/runs/50303205687`, commit `43ec994`)
- `unit` (9 s): `verify-foundation.py` (`30` arquivos, `10` skills) + **46/46** testes Node (`apps/web`).
- `browser` (1m24s): **8/8** Playwright preview (Chromium + WebKit).
- `api-postgres-integration` (1m11s): **22/22** `contract-test.php` + **23/23** PHPUnit PG 16 / Redis 7 (incl. Lua CAS em Redis real + FFmpeg vertical) + `libvips` 24MP/MPF/EXIF-8.
- `e2e-production-stack` (6m33s): **9/9** Playwright produção (`48,4 s` pós-E12), **E12 Backup/Restore** (`ANIVER_E12_CONFIRM_DESTRUCTIVE=YES_WIPE_DISPOSABLE_E2E` PASS), **E11 Burst** (`300c × 3 = 900 reqs`, `0 erros`, `p50=1.281,87 ms`, **`p95=2.292,98 ms`**, `p99=2.386,35 ms`, `elapsed=7.108 ms`), **E11 Soak** (`60c × 6 = 360 reqs`, `300/300 304`, `0 erros`, `p50=238,03 ms`, **`p95=396,63 ms`**, `p99=497,45 ms`) e `verify-release.py --mode production` PASS.
- `publish-images` (2m50s):
  - `ghcr.io/evydenciaa/aniver-api@sha256:6deb0acf7f9a1ab608c7fbb331039b51bc87a230e7d62af9693a1d78a3e6993b`
  - `ghcr.io/evydenciaa/aniver-gateway@sha256:cc51e0a3b18b1582d3825188004b239f8b921190c47f306096db5016b4fdb4bc`

### Métricas Antes vs Depois em `aniver-hml` na VPS Real (6 vCPU, 11.960 MiB RAM, `127.0.0.1:18080`, `EVOGO_DRY_RUN=true`)

| Métrica (`aniver-hml` na VPS compartilhada) | V16 ANTES (caps originais) | V17 DEPOIS (caps idênticos) | V17 DEPOIS (calibração medida `123b5cd`) | Ganho Total |
| --- | ---: | ---: | ---: | ---: |
| Erros HTTP (Multimídia 900 + E11 1.260) | `0` | `0` | `0` | `0 erros` |
| Uploads Tus simultâneos sob 300 clientes | `4/4` (`0 err`) | `4/4` (`0 err`) | `4/4` (`0 err`) | `100%` |
| Multimídia 300c — Tempo total | `67.976 ms` | `59.941 ms` | **`30.698 ms`** | **-54,8% (2,21×)** |
| Multimídia 300c — JSON `p50 / p95 / p99` | `11.451 / 26.560 / 28.568 ms` | `9.645 / 18.982 / 19.756 ms` | **`4.942 / 8.638 / 10.006 ms`** | **-67,5% p95 (3,07×)** |
| Multimídia 300c — Imagens `p50 / p95 / p99` | `11.448 / 27.148 / 29.690 ms` | `10.061 / 19.601 / 20.584 ms` | **`5.692 / 10.696 / 11.224 ms`** | **-60,6% p95 (2,54×)** |
| Multimídia 300c — Vídeo Range 206 `p50 / p95` | `12.954 / 28.344 ms` | `10.874 / 19.791 ms` | **`5.667 / 10.346 ms`** | **-63,5% p95 (2,74×)** |
| E11 Burst (300c, 900 reqs) `p50 / p95 / p99` | `7.190 / 16.302 / 17.721 ms` | `9.581 / 16.002 / 17.284 ms` | **`2.988 / 10.839 / 11.329 ms`** | **-58,4% p50 / -33,5% p95** |
| E11 Soak (60c, `300/300 304`) `p50 / p95 / p99` | `1.827 / 3.395 / 3.584 ms` | `1.746 / 3.035 / 3.334 ms` | **`637 / 1.275 / 1.479 ms`** | **-65,1% p50 / -62,4% p95** |
| Cgroup `api` throttling (`THROT_MS`) / `PEAK` | `469.624 ms` / `98,4 MiB` | `568.107 ms` / `99,0 MiB` | **`120.594 ms`** / `99,3 MiB` | **-78,8% throttling** |
| Cgroup `gateway` throttling (`THROT_MS`) | `110.233 ms` | `87.022 ms` | **`7.783 ms`** | **-92,9% throttling** |
| Cgroup `redis` throttling (`THROT_MS`) / RAM | `101.743 ms` / `1,94 MiB` | `245.743 ms` / `2,09 MiB` | **`4.284 ms`** / `2,33 MiB` | **-98,3% throttling** |
| Cgroup `scheduler` `PEAK / Cap` / `THROT_MS` | `96,0/96m` (100%) / `206.208 ms` | `96,0/96m` (100%) / `113.605 ms` | **`97,7/128m` (76%) / `15.052 ms`** | **OOM cliff eliminado** |
| `worker-realtime` / `worker-whatsapp` `PEAK` | `worker-core: 37,5 MiB` | `37,2 / 32,3 MiB` (`0 OOM`) | **`37,0 / 32,3 MiB`** (`0 OOM`) | **Isolado, 0 OOM** |
| Vídeo vertical `rotate=90` (`1080×1920`) | `404×720` (esmagado) | **`720×1280`** (remux `1080×1920`) | **`720×1280`** | **+216% área útil** |
| TUS `PATCH`/`DELETE` anônimo | `HTTP 404` (vazava ao `tusd`) | **`HTTP 401`** (Nginx `auth_request`) | **`HTTP 401`** | **Bloqueio na borda** |
| `OOM_KILL` / Vizinhos VPS / `aniver-prod` | `0` / Intactos / Intocada | `0` / Intactos / Intocada | **`0` / Intactos / Intocada** | **Zero regressão** |

- **Pós-homologação**: `aniver-hml` parada limpa (`0` containers rodando), `/tmp/aniver-hml-bench` removido, host retornou imediatamente a `6.441 MiB` RAM livre (`Mem PSI 0.00`, `CPU PSI avg10 = 29,28%`), `aniver-prod` (`11/11`, Up 15h–34h) e todos os serviços vizinhos intocados.

### Riscos Residuais & Recomendação Objetiva de Release
- **Riscos residuais conhecidos**:
  1. Em rajadas sintéticas instantâneas de 300 clientes simultâneos na VPS compartilhada (`CPU PSI` base dos vizinhos ~30–40%), o `p95` da rajada calibrada fica em `8,6–10,8 s` (com `0 erros` e soak `p95 = 1,27 s`). Mitigação operacional: no evento real os 300 convidados não clicam no mesmo milissegundo e o WebSocket Reverb + `ETag/304` absorvem a maior parte do tráfego.
  2. Validação física pendente (Android Chrome, iPhone Safari, TV Full HD 8h soak) e troca da senha inicial do `/admin`.
- **Recomendação**: **`GO` para promoção controlada da V17 em `aniver-prod`** mediante autorização explícita do usuário (zero migrations destrutivas, backup `SHA256SUMS` pré-rollout, rollback imediato para digests V16 documentado).

### Promoção Autorizada em Produção (`aniver-prod` em `https://foto.etijucas.com.br/`, 2026-12-18)
- **Merge & CI final**: PR #2 mergeada em `main` (`e762f59`, tag `v1.0.0-v17`); CI Linux `5/5` no HEAD (`https://github.com/evydenciaa/aniver/actions/runs/50307122134`) emitiu os digests imutáveis `aniver-api@sha256:2a17724874e685725197e1da20e752d7d62b5a3a8a32cd81b2e10706135253c9` e `aniver-gateway@sha256:e38c929b69716aeab6c38af6d751fb0d0f162873051362446d22a1f1974b8072`.
- **Backup pré-rollout verificado**: `/srv/backups/aniver-prod/pre-v17-20261218-110818` (`postgres.dump` `162 KB`, `prod.env` `0600`, `compose.prod.yaml` V16, `sha256sum -c SHA256SUMS` OK).
- **Rollout cirúrgico (`--no-build --remove-orphans`)**: `worker-core` removido limpo; `worker-realtime` (`aniver-prod_internal` apenas, confirmado `INTERNAL_ONLY_OK`) e `worker-whatsapp` (`aniver-prod_egress + aniver-prod_internal`, `Evolution Go connected=true, reachable=true`) ativos; `migrate --force` (`Nothing to migrate`); `nginx -t` OK; `12/12` containers Up/healthy (`~337 MiB` RAM total; `api` `63,2 MiB / 288m`, `scheduler` `32,9 MiB / 128m`, `gateway` `6,2 MiB / 48m`, `worker-realtime` `32,2 MiB / 64m`, `worker-whatsapp` `32,2 MiB / 80m`).
- **Smoke HTTPS estrito (sem `-k`, sem teste de carga)**: `/`, `/admin`, `/tela`, `/manifest.webmanifest`, `/api/health` (`production`), `/api/health/ready` → `200`; `/api/internal/tus/hooks`, `/api/does-not-exist`, `/assets/nonexistent-v17.js`, `/media/{id}/original/1` → `404`; `/api/admin/{media,audit-logs,diagnostics,event/branding}` e `PATCH`/`DELETE /api/admin/uploads/tus/*` anônimos → `401`; `/api/public/manifest` sem vazamento de endereço; `/api/public/gallery/media` (`32` visíveis / `43` totais no banco preservadas, `used_bytes=188.786.653`, `branding_rev=4`, `assetVersion="g1-9d747b68"`, `hasQueryV=false`, ISO-8601, `ETag/304`, `hasPrivateLeak=false`); `/api/public/changes` (`counts` presentes); `/api/public/wall/state` (`32` itens, `ETag/304`); `8/8` filas Redis = `0`, `0 failed_jobs`; host com `6.467 MiB` RAM livres (`Mem PSI avg10=0.00`, `CPU PSI avg10=35,83%`, `46 GB` livres em `/`); todos os serviços vizinhos (`caddy`, `evolution-go`, `smartdialer`, `meta-cloudapi`, `sms-gateway`, `telegram-campaign`) intocados sem reinício.

---

## V18 — Auditoria Forense PR #3, Exclusão Permanente, "Só telão", Upload Direto ao Telão e Homologação em `aniver-hml` — 2026-12-18

### Diagnóstico Forense da PR #3 (`2b4c3f1`) e Correções Aplicadas (`8f60fa7` .. `a0308d9`)
1. **Falha no CI `50333024098` (`PostgreSqlIntegrationTest.php:1334`)**: teste legado `testPhase25And26...` lia `items.0` de `/api/public/gallery/media` após `feature`, mas na V18 `feature` remove o item da galeria pública e o mantém em `/api/public/wall/state`. Atualizado para validar remoção da galeria, manutenção de `assetVersion`/`src`/`wallSrc` no telão e retorno à galeria em `unfeature`.
2. **Bug real de repetição consecutiva para 2 vídeos exclusivos (`scheduler.js:19`)**: `chooseExclusive()` filtrava por `state.current?.id` (que após 10 fotos normais é a 10ª foto normal, não o último exclusivo!), podendo repetir o mesmo vídeo na virada de rodada no acervo real de produção (2 vídeos destacados). Corrigido para usar `state.lastFeatured ?? state.current?.id` e validado em 20 seeds no teste unitário.
3. **Bug real de CHECK constraint ao cancelar `show_now` em exclusão (`EditorialService.php:152`)**: descoberto pelo novo teste PostgreSQL; `wall_commands_status_check` aceita `accepted|acknowledged|failed|expired` (não `cancelled`). Corrigido para `'expired'`.
4. **Hardening da exclusão permanente e purge físico (`8f60fa7`)**:
   - Criado `PurgeDeletedMediaJob` (fila `reconcile`, 3 tentativas, backoff `[2,10,30]`) disparado via `SafeQueueDispatcher` após commit + `Cache::lock('aniver_purge:{id}', 30)` em `PermanentMediaPurge`.
   - Guarda de 7 min restringida a runs ativos/leased ou retentados (`attempts > 1`), permitindo limpeza física imediata em runs limpos de 1 tentativa e mantendo retentativa segura em falhas parciais de disco (`editorial.purge_retry`).
   - Regex case-insensitive (`/iD`) para extensões de câmera (`.JPG`/`.MOV`), `safety_status='rejected'` no tombstone (proteção contra ressurreição em eventual rollback V17), `'deleted' => true` no outbox `media.changed`, defesa em profundidade `role === 'admin'` no controller, limite de 500 `deleted_ids` e projeção `state='deleted', media_id=null` em `UploadController::showBatch()`.
5. **Estabilidade visual e cadência do telão exclusivo (`453a3bc`)**:
   - `show_now` (`forced: true`) preserva `normalSince`/`specialSeen`/`specialRound`; `is-exclusive` aplicado imediatamente em `prepare()` + paridade `:fullscreen` sem `transform` no fade; `seedExisting()` ignora exclusivas; `readCheckpoint()` sanitiza estado exclusivo; fallback `feature_interval` alinhado `5 → 10` em `BootstrapEventCommand` e `ManifestController`.
6. **Upload manual direto para `Só telão` (`b0b4c64`)**:
   - Migration `2026_12_18_000010_add_upload_wall_only` (`upload_batches.wall_only`, `upload_files.wall_only`); `UploadService::finalizeUploadedFile()` trava `event_counters` na ordem estrita e grava `media_editorial.featured=true` + `feature_sequence` antes do processamento/publicação (zero exposição transitória na galeria); seletor `Galeria e telão` / `Só telão` em `LiveBulkUpload.jsx` compatível com Uppy/TUS/retomada/deduplicação.
7. **UX Administrativa P1 e sincronia realtime (`e38b9ff`, `44554fa`)**:
   - Lixeira movida para a extremidade direita do card (afastada do botão Ocultar) e adicionada ao `AdminMediaModal`; `DeleteMediaDialog` usa miniatura rápida + tipo/duração/remetente/arquivo/`America/Sao_Paulo`; tooltip do card distingue recebimento e captura; listener Reverb no `AdminPage` remove cards excluídos instantaneamente em outros painéis conectados (com fallback `404` e toast de rede `ADM07` restaurado); dicionário `pt-br-labels.js` atualizado.

### Verificação CI Linux 5/5 (`https://github.com/evydenciaa/aniver/actions/runs/50339951486`, commit `a0308d9`)
- `unit` (9 s): `verify-foundation.py` (`30` arquivos, `10` skills) + **53/53** testes Node (incl. `wall-exclusive.test.mjs` com `show_now` e 20 seeds para 2 vídeos exclusivos).
- `browser` (1m16s): Vite build (`3,9 s`) + **8/8** Playwright preview (Chromium + WebKit).
- `api-postgres-integration` (1m15s): **22/22** `contract-test.php` + **26/26** PHPUnit PG 16 / Redis 7 (incl. exclusão permanente RBAC/CAS/idempotência/expiração `show_now`/tombstone `rejected`/purge imediato, adiamento em run retentado + retentativa após falha parcial de disco, e upload direto `Só telão` pré-publicação + pós-publicação + exclusão no lote) + `libvips` 24MP/MPF/EXIF-8.
- `e2e-production-stack` (6m56s): **10/10** Playwright produção (`48,0 s`, incluindo novo teste V18 de upload direto `Só telão` via Uppy/TUS + `show_now` fullscreen sem molduras/ornamentos + exclusão permanente durante reprodução ativa com remoção em 2º painel admin e purga de Cache API), **E12 Backup/Restore** PASS, **E11 Burst** (`300c × 3 = 900 reqs`, `0 erros`, `p50=1.134,87 ms`, **`p95=2.192,06 ms`**, `p99=2.294,09 ms`), **E11 Soak** (`60c × 6 = 360 reqs`, `300/300 304`, `0 erros`, `p50=182,06 ms`, **`p95=392,10 ms`**, `p99=492,96 ms`) e `verify-release.py --mode production` PASS.
- `publish-images` (3m44s):
  - `ghcr.io/evydenciaa/aniver-api@sha256:f840a10a7a8b768578282a990d90ebde2f62c61dc7e0238bbb2dada238ecf645`
  - `ghcr.io/evydenciaa/aniver-gateway@sha256:d4a401f931a903875c45d64a304cfce49279e5ff14c1a575c497fd255902738f`

### Homologação Sintética Isolada em `aniver-hml` (`127.0.0.1:18080`, `EVOGO_DRY_RUN=true`, 2026-12-18)
- **Backup pré-V18 em HML**: `/srv/backups/aniver-hml/pre-v18-20261218-134934` (`aniver-hml-pre-v18.dump` `116K`, `hml.env` `0600`, `compose.hml.yaml`).
- **Migrations em PostgreSQL real**: `2026_12_18_000009` (`274,92 ms`) e `2026_12_18_000010` (`120,91 ms`); `wall_settings.feature_interval` migrado automaticamente `5 → 10` (`revision 1 → 2`).
- **45+ verificações sintéticas ponta a ponta (`PASS`)**:
  - Upload TUS real (`POST 201` + `PATCH 204`) de JPEG `800×600` e MP4 vertical `720×1280` com `wall_only=true` → processados pelos workers reais, `0` exposição em `/api/public/gallery/media` e `/api/public/gallery/featured`, presentes em `/api/public/wall/state` com `wallOnly: true`, `ETag → HTTP 304`, MP4 `Range → HTTP 206 (bytes 0-1023/6124)`, `/original/1 → 404`.
  - Ingestão simultânea de webhook WhatsApp sintético (`EVOGO_DRY_RUN=true`) + foto normal via TUS → publicados em paralelo (`+2` exato na galeria pública).
  - Exclusão permanente em item sintético descartável: anônimo rejeitado (`419`/`401`), sem `confirm` (`422`), revisão obsoleta (`409`), admin confirmado (`200`), replay idempotente (`200`), entrega `/media/*` imediata `404`, lote `state='deleted', media_id=null`, **`PurgeDeletedMediaJob` assíncrono via Redis `reconcile`** concluiu purge físico automaticamente (`purged_at` preenchido, `safety_status='rejected'`, original e variantes removidos do disco, arquivo vizinho 100% preservado, cota exata liberada `2.670.551 → 2.667.477 = -3.074 B`, auditoria `editorial.delete` + `editorial.purged` gravada).
  - Limpeza de todos os itens sintéticos descartáveis (`pending_purge = 0`, `failed_jobs = 0`, `8/8` filas Redis = `0`), desativação dos usuários temporários de teste, parada limpa de `aniver-hml`.
- **Impacto em recursos e vizinhos**: RAM ativa total `aniver-hml` `~431 MiB` (`api 76 MiB / 288`, `postgres 52,2 MiB / 320`, `scheduler 62,5 MiB / 96`, workers `32–40 MiB`), host pós-parada com `6.277 MiB` disponíveis (`Mem PSI full avg300=0.00`), **`aniver-prod` (`12/12`) e todos os vizinhos VPS (`caddy`, `evolution-go`, `smartdialer`, `asterisk`, `meta`, `sms`, `telegram`) 100% intactos sem reinício**.

### Política de Rollback / Forward-Fix V18 & Recomendação
- **Transição do acervo real de `aniver-prod` (verificado read-only)**: as `30` fotos normais permanecem na galeria e no rodízio normal; os **`2` vídeos já destacados (`featured=true`)** passam automaticamente para `Só telão` (sem reenvio), alternando-se sem repetição consecutiva em tela cheia a cada `10` mídias normais; os `11` itens ocultos permanecem ocultos.
- **Rollback seguro**: antes de qualquer exclusão permanente em produção, rollback para digests V17 (`pre-v18-*`) é totalmente reversível (migrations estritamente aditivas). **Após ocorrer qualquer exclusão permanente em produção**, prefira **forward-fix** sobre V18; em emergência extrema de volta a V17, os tombstones já gravam `safety_status='rejected'` + `hidden=true` + zero variantes (impedindo exibição pública), devendo-se apenas evitar `approve` manual em tombstones até corrigir forward.
- **Recomendação**: **`GO` aprovado e promovido em produção** mediante autorização expressa do usuário.

### Promoção Autorizada em Produção (`aniver-prod` em `https://foto.etijucas.com.br/`, 2026-12-18)
- **Merge & CI `main` 5/5**: PR #3 mesclada em `main` (`b412062`, preservando todo o histórico, tag `v1.0.0-v18`); CI Linux `5/5` em `main` (`https://github.com/evydenciaa/aniver/actions/runs/50353163793`) emitiu os digests imutáveis `aniver-api@sha256:1565277579b3d54860d669c1c7c77c1c40fb4998583bcf645d384d9efddc67ce` e `aniver-gateway@sha256:d61887adc49f0629b1df22d2bbd8627a476f29a29e8653d1b4b70ff90dce46ea`.
- **Backup pré-rollout verificado**: `/srv/backups/aniver-prod/pre-v18-20261218-144725` (`postgres.dump` `165 KB`, `prod.env` `0600`, `compose.prod.yaml`, `sha256sum -c SHA256SUMS` 3/3 OK).
- **Rollout cirúrgico (`--no-build --remove-orphans`)**: pull exclusivo por digest, `aniver-prod` recriada (`12/12` Up/healthy, `~336 MiB` RAM total), migrations `2026_12_18_000009` (`36,55 ms`) e `2026_12_18_000010` (`5,33 ms`) aplicadas (`wall_settings.feature_interval 5 → 10`, `revision 1 → 2`), `nginx -t` OK, `43/43` mídias reais preservadas (`29` galeria normal + `3` `wallOnly` [`1` foto + `2` vídeos] + `11` ocultas, `0` excluídas, `used_bytes=188.786.653`).
- **Smoke HTTPS estrito (`34/34` PASS, sem `-k`, sem teste de carga)**: `/`, `/admin`, `/tela`, `/manifest.webmanifest`, `/api/health` (`production`), `/api/health/ready` → `200`; `/api/internal/tus/hooks`, `/api/does-not-exist`, `/assets/nonexistent-v18.js`, `/media/{id}/original/1` → `404`; anônimos em `/api/admin/*` e `PATCH`/`DELETE /api/admin/uploads/tus/*` → `401`, `DELETE /api/admin/media/{id}` → `419`; `/api/public/manifest` (`feature_interval=10`, zero endereço privado); `/api/public/gallery/media` (`29` fotos normais, `0` destaques, `ETag: W/"gm18-1-65-all-50-top"`, `304`, zero leak privado); `/api/public/gallery/featured` → `[]`; `/api/public/wall/state` (`32` itens, `3` `wallOnly` incluindo os `2` vídeos destacados, `ETag: W/"ws18-1-65-2"`, `304`); vídeo `wallOnly` real com `HTTP Range 206` (`bytes 0-1023/11013734`); `/api/public/changes` (`counts.all=29`); `8/8` filas Redis = `0`, `0 failed_jobs`; `worker-realtime` estritamente `aniver-prod_internal`; host com `6.443 MiB` RAM livres (`Mem PSI avg300=0.00`, `43 GB` livres em `/`); todos os serviços vizinhos (`caddy`, `evolution-go`, `smartdialer`, `meta-cloudapi`, `sms-gateway`, `telegram-campaign`) intocados sem reinício.

---

## V18.1 — Exibição Instantânea (`Exibir agora`) no Telão (`df5c53a`, PR #4, tag `v1.0.0-v18.1`) — 2026-12-19

- **Causa-raiz e correção**: comandos globais `show_now` agora disparam broadcast direto via Reverb `wall.command` e sincronização imediata no `WallPage.jsx` inclusive em telas `/tela` não pareadas, eliminando o atraso anterior de ~12 s de polling.
- **CI Linux `5/5` (`https://github.com/evydenciaa/aniver/actions/runs/50424294569`)**: aprovado integralmente.
- **Promoção autorizada em produção (`aniver-prod`)**: backup `/srv/backups/aniver-prod/pre-v18.1-20261219-011930` (`SHA256SUMS` OK), smoke HTTPS estrito `20/20` PASS, `12/12` containers saudáveis (`~348 MiB` RAM), serviços vizinhos intocados.

---

## V19 — Central de Apresentações Interativas (`0140ffb`, PR #5, tag `v1.0.0-v19`) — 2026-12-19

- **Escopo entregue**: tabela dedicada `wall_presentations` + `wall_presentation_playbacks` (migration `2026_12_19_000011_create_wall_presentations_table.php`), `event_counters.last_presentation_rev` independente da galeria, parser único (`5-Texto`, `10-Texto`, padrão `30 s`, `1..120 s`), segurança WhatsApp fail-closed com PN + `@lid` via `POST /group/info` somente leitura, rejeição explícita de `SendMessage`, pré-reserva de ID outbound (`ANV...`), ciclo de vida transacional `image_caption`, sinalização Reverb sem texto/PII (`wall.presentations`) + `GET /api/public/wall/presentations` com `ETag/304`, confirmação exclusiva de TV pareada (`401` anônimo), correção de bug real de `revision` no `/started` (`9e73675`) e seção **Apresentações** em `/admin`.
- **CI Linux `5/5` (`https://github.com/evydenciaa/aniver/actions/runs/50474948600` e `https://github.com/evydenciaa/aniver/actions/runs/50484237545`, commit `0140ffb`)**:
  - `unit` (9 s): `verify-foundation.py` + **59/59** testes Node.
  - `browser` (58 s): Vite build + **8/8** Playwright preview.
  - `api-postgres-integration`: **29/29** `contract-test.php` + **34/34** PHPUnit PG 16 / Redis 7 (incl. segurança PN/`@lid`, anti-race outbound, `image_caption`, `>500` mídias, ETag e TV pareada) + `libvips` 24MP.
  - `e2e-production-stack`: **12/12** Playwright produção (incl. `wall-presentations.spec.mjs`: texto, `image_caption`, XSS, TV pareada, hide/cancel sem `409`), **E11 Burst** `p95=1.982 ms` / **Soak** `p95=308 ms` / `0` erros, **E12 Restore** e `verify-release.py --mode production` PASS.
  - `publish-images`: `ghcr.io/evydenciaa/aniver-api@sha256:bad9ebe36e0c0028f9221b805a7b2097835a3159ee43f9e69b7ce960ded4806f`.
- **Promoção & ativação autorizada em produção (`aniver-prod`, 2026-12-19)**:
  - Backup `/srv/backups/aniver-prod/pre-v19-20261219-115604` (`postgres.dump` `168K`, `prod.env` `0600`, `compose.prod.yaml`, `SHA256SUMS` 3/3 OK).
  - Migration `000011` aplicada em `339,60 ms` (`43/43` mídias, `110/110` variantes e `used_bytes=143.574.761` preservados).
  - WhatsApp fail-closed ativado com `@lid` sincronizado via `POST /group/info` (`resolved_count=1`) e `LIVE_SENDER_SECURITY_CHECK=PASS` (`matchLid=true`, `matchPn=true`, `rejectGuestPn=false`, `rejectGuestLid=false`).
  - Smoke HTTPS estrito **`23/23` PASS** (`https://foto.etijucas.com.br/`), criação + cancelamento ao vivo via painel validados e limpos (`tmp_users=0`), `12/12` containers saudáveis (`~364 MiB` RAM), `8/8` filas = `0`, `0 failed_jobs`, vizinhos VPS intocados.

---

## V19.1 — Centralização Royal Duo Gala, Auto-Fit, Precisão de Tempo e Boot Rápido do `/tela` (`33be757`, PR #6, tag `v1.0.0-v19.1`) — 2026-12-19

- **Diagnóstico forense em produção e correções (`bebe225`, `7a11f47`)**:
  1. **Card deslocado no canto inferior direito**: corrigido com especificidade CSS `0,3,0`/`0,4,0` (janela e `:fullscreen`) + novo template Royal Duo Gala (moldura dupla dourada, 4 florões, fio dourado com losango, contador regressivo discreto, barra de progresso `70 ms linear`, assinatura do evento e prévia 1:1 no `/admin` via `container-type: inline-size`).
  2. **Slide travado com barra em 100% / tempo excedido**: `WallAssetCache` passou a devolver `ObjectURL` instantâneo em hit e `{ src, source: 'direct' }` imediato em miss com `warm()` paralelo (`25 s`, `cache: 'default'` respeitando `ETag/must-revalidate`); `slideshow.js` ganhou slot `standby` preservando a próxima foto decodificada (`0 ms` de retomada), `warmLookahead()`, tick `50 ms`, expiração estrita (`350 ms` fallback / teto `1200 ms`) e `fitPresentationText()` por busca binária (`<= 8` iterações, `ResizeObserver`).
  3. **Boot lento do `/tela`**: chunk dedicado `react-vendor` em `vite.config.js` eliminou `~305 KB` (`admin-uppy` + `gallery-lightbox`) do HTML/boot inicial; guarda `initialLoadedRef` em `WallPage.jsx` eliminou `GET /api/public/changes?after=0`; `gateway` ajustado de `0.15` para `0.25 vCPU` (`0 MiB` extras de RAM).
- **CI Linux `5/5` (`https://github.com/evydenciaa/aniver/actions/runs/50497855660` na PR #6 e `https://github.com/evydenciaa/aniver/actions/runs/50499967740` em `main`)**:
  - `unit` (6 s): `verify-foundation.py` + **61/61** testes Node (incl. isolamento `react-vendor` e `WallAssetCache` não bloqueante).
  - `browser` (1m25s): Vite build + **8/8** Playwright preview.
  - `api-postgres-integration` (1m29s): **29/29** contrato + **34/34** PHPUnit PG/Redis.
  - `e2e-production-stack` (6m24s): **12/12** Playwright produção (incl. asserções `1920×1080` de centralização `960×540`, texto curto gigante, texto longo 360+ chars e `0 px` overflow), **E11 Soak** `p95=299 ms`, **E12 Restore** e `verify-release.py --mode production` PASS.
  - `publish-images` (3m31s): `ghcr.io/evydenciaa/aniver-gateway@sha256:8111fe69a1f81246bc7ff952671b980bf90227aedc313ea7598264e5f07f7f12`.
- **Homologação isolada `aniver-hml` + Promoção autorizada em `aniver-prod` (`2026-12-19`)**:
  - `aniver-hml` (`127.0.0.1:18080`): confirmados `react-vendor`, zero `admin-uppy`/`gallery-lightbox`, CSS Royal Duo Gala, auto-fit, slot `standby`, `nginx -t` OK, `/api/health` e `/api/health/ready` `200`; parada limpa (`HML_RUNNING_AFTER=0`).
  - Backup pré-rollout: `/srv/backups/aniver-prod/pre-v19.1-20261219-144043` (`postgres.dump` `184K`, `prod.env` `0600`, `compose.prod.yaml`, `SHA256SUMS` 3/3 OK).
  - Rollout cirúrgico exclusivo de `gateway` (`--no-build --no-deps`, zero migrations, zero reinício nos demais 11 containers `aniver-prod`; `NanoCpus=250000000`, `nginx -t` OK, `healthy`).
  - **Smoke HTTPS estrito + Chromium `1920×1080` ao vivo em `https://foto.etijucas.com.br/tela`**: rotas `200`, `ETag → 304` em `/api/public/gallery/media`, `/api/public/wall/state` e `/api/public/wall/presentations`, segurança `401`/`404` intacta; captura real ao vivo em **`960×540`**, `1755×985 px`, fonte **`155 px`**, **`0 px` overflow**, transição automática em **`~5 s`** sem travamento, `0` erros JS, `0` requisições a `admin-uppy`/`gallery-lightbox`, `0` chamadas prematuras `changes?after=0`; `12/12` containers `aniver-prod` (`~368 MiB` RAM total, `gateway` `6,08 MiB`), `8/8` filas Redis = `0`, `0 failed_jobs`, `43/43` mídias e `110/110` variantes intactas, host com `6.284 MiB` livres e **todos os vizinhos VPS (`caddy`, `evolution-go`, `smartdialer`, `meta-cloudapi`, `sms-gateway`, `telegram-campaign`) com `StartedAt` inalterado**.

---

## V19.2 — Auditoria Forense, Exibição Única Autoritativa, Precisão Monotônica, Visual Royal Duo e Engine O(1) (`feat/v19-2-oneshot-timing-visual`, em revisão) — 2026-12-19

### Inventário Somente Leitura Pré-Alteração em `aniver-prod`
- `wall_presentations`: `2` avisos históricos de teste (`id=2` e `id=3`), ambos já em `state='expired'` (`queued=0`, `displaying=0`, `completed=0`); zero registros reais em risco.
- `wall_player_sessions`: `0` sessões pareadas (confirmando a causa de avisos permanecerem `queued` em navegadores não pareados).

### Comparativo Real de Performance do Motor (`1.000` ticks @ `20 Hz` = `50 s` reais com transições a cada `6 s`)
| Acervo | ANTES (`totalMs`) | DEPOIS (`totalTickMs`) | ANTES `p50 / p95` | DEPOIS `p50 / p95` | `scheduleComputes` | `React setStatus` | Ganho |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `43` mídias | `19,63 ms` | **`6,35 ms`** | `0,0131 / 0,0406 ms` | **`0,0016 / 0,0114 ms`** | `1.000 → 24` (`-97,6%`) | `100 → 8` (`-92%`) | **3,1×** |
| `100` mídias | `35,86 ms` | **`4,40 ms`** | `0,0289 / 0,0614 ms` | **`0,0009 / 0,0043 ms`** | `1.000 → 24` (`-97,6%`) | `100 → 8` (`-92%`) | **8,1×** |
| `300` mídias | `85,66 ms` | **`9,17 ms`** | `0,0848 / 0,1588 ms` | **`0,0009 / 0,0038 ms`** | `1.000 → 24` (`-97,6%`) | `100 → 8` (`-92%`) | **9,3×** |
| `600` mídias | `141,65 ms` | **`7,67 ms`** | `0,1228 / 0,2433 ms` | **`0,0004 / 0,0008 ms`** | `1.000 → 24` (`-97,6%`) | `100 → 8` (`-92%`) | **18,5× (`p95 -99,7%`)** |

### Validação Visual Multi-Resolução (`1280×720`, `1920×1080`, `3840×2160`)
- Safe area exata de **`5,0%` × `5,0%`**, centralização pixel-perfect (`640×360` em 720p, `960×540` em 1080p, `1920×1080` em 4K), fonte principal sans-serif do sistema (`90 px` em 720p, `104 px` curto / `62 px` longo 360+ chars / `40 px` legenda em 1080p, `270 px` em 4K), `0 px` de overflow, nomes em serif + etiquetas de idade vindos dinamicamente de `manifest.event.honorees` e contador/barra ocultos por padrão (`timerVisible=false`, `progressVisible=false`).

### Testes Executados (25 Cenários Obrigatórios)
- Local: `verify-foundation.py` OK (`30` arquivos, `10` skills), `contract-test.php` **`29/29` PASS**, `npm test` **`64/64` PASS** (incl. `slideshow-v19-2.test.mjs`), Vite build (`3,97 s`), `test:e2e:preview` **`8/8` PASS** (Chromium + WebKit) e `verify-release.py --mode preview` **PASS**.
- CI do `abd6014` confirmado no [run 50519939017](https://github.com/evydenciaa/aniver/actions/runs/50519939017). Os cinco jobs passaram. O E2E em stack descartável contou `12/12` nas duas execuções, incluindo o gate de release com E11 e E12. Esse teste de duas abas media a quantidade visível depois da disputa. A revisão do código confirmou que ambas podiam chegar à promoção antes da autorização.

### Continuação da auditoria

- Testes locais com a nova admissão prévia. `verify-foundation.py` passou com 30 arquivos e 10 skills. Node `66/66`, PHPUnit Unit `8/8` com 65 asserções, contrato Evolution Go `29/29`, Playwright preview `8/8` em Chromium e WebKit e build Vite passaram. O novo teste unitário segura a admissão, entrega a revisão de `displaying` antes da resposta e verifica que não há pintura durante a espera. Aceitação tardia após revogação produz interrupção com `0 ms`.
- O gate `verify-release.py --mode production` local chegou ao E2E e bloqueou pela ausência de stack descartável de PostgreSQL, Redis, Nginx e workers no Windows. O E2E acrescentado retém a resposta de admissão após o commit no banco, confere zero abas visíveis, simula perda da resposta e verifica a retentativa com o mesmo playback e uma única aba visível. A validação com banco e navegadores precisa passar no CI deste checkout.
- Layout do build de produção com API simulada, texto curto em Chromium `1280×720`, médio em `1920×1080` e longo em `3840×2160`, e texto longo em WebKit `1920×1080`. Os quatro ensaios mediram margem de `5%`, overflow `0 px`, ambas as idades e contador/barra ocultos. O teste visual não usa dados do evento.
- O Chromium mediu `5.019 ms`, `10.230 ms` e `30.233 ms` entre promoção e retirada do nó visível com API simulada, entrada autorizada após `650 ms` e sem mídia seguinte pronta. A diferença de `19–233 ms` ficou dentro da tolerância de `250 ms` nos três ensaios.
- A duração finita durante pausa, o descarte imediato ao avançar e a cadência sem crédito para avisos de foto receberam cobertura unitária. O E2E encerra uma conexão Reverb e exige a reinscrição antes de verificar que o aviso concluído continua ausente.
- Aferição na TV física, soak de oito horas, ensaio com WhatsApp autorizado e homologação do par API/gateway continuam pendentes. O comparativo de ticks e o inventário de produção citados acima são históricos.
