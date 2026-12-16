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
