# Estado atual V17 (Homologado — Aguardando Autorização para Produção) — 2026-12-18

**Produção ao vivo na VPS (`aniver-prod`) permanece intocada na V16 (`1b51c44`, `11/11` containers saudáveis)** até autorização explícita para rollout. **O pacote de confiabilidade, performance e moderação V17 (`fix/reliability-hardening-v17`, PR #2) está 100% concluído, aprovado em CI Linux `5/5` (`50303205687`) e homologado em `aniver-hml` (`127.0.0.1:18080`, `EVOGO_DRY_RUN=true`) com recomendação objetiva: `GO` para promoção controlada em `aniver-prod`.**

## O que entra no release V17 (`8187b14` .. `123b5cd`, PR #2) — Confiabilidade, Performance & Central de Moderação
- **Fase 1 — Reprodução, Integridade & Concorrência**:
  - **Recuperação transacional de falhas entre DB e Redis**: novo `SafeQueueDispatcher` isola quedas do Redis pós-commit (com log estruturado de aviso sem derrubar requisições), `DownloadWhatsAppMediaJob` persiste `processing_runs(stage='process', state='pending')` transacionalmente e `ReconcilerService` recupera `stage='download'` (com tratamento de referência expirada), `stage='process'` e mídias órfãs `queued`.
  - **Desacoplamento de falhas**: processamento (`ProcessMediaJob`), publicação (`PublisherService`), realtime (`DispatchOutboxJob`) e reações (`SendWhatsAppOutboundJob`) isolados — falha de realtime ou reação nunca reverte mídia publicada.
  - **Fencing, leases e updates condicionais**: variantes gravadas por tentativa (`variants/{event}/{id}/g{gen}/f{fencing}/{vk}.{ext}` com `chmod 0755` recursivo), lease + `fencing_token` no download WhatsApp (`retrying` transitório vs `failed` terminal) e updates condicionais de propriedade em `DispatchOutboxJob` e `SendWhatsAppOutboundJob`.
  - **Integridade de snapshot/watermark, ocultação em reconexão e heartbeat do telão**: `applySnapshot(replace:false)` nunca avança watermark durante paginação; `applyDelta` aplica `remove` imediatamente mesmo sob gap de sequência; `connectRealtime` sincroniza em `pusher:subscription_succeeded` + `online`/`visibilitychange` + loop `has_more`; `WallController::heartbeat` retorna `409` estruturado (`reason: 'stale_seq'|'session_replaced'`, `current_heartbeat_seq`) com recuperação automática em `WallPage.jsx` e deduplicação por `command_id` (`createCommandLedger`).
  - **Proteção fail-closed do E12, cota WhatsApp e autorização TUS**: `scripts/e2e-backup-restore.sh` exige 5 barreiras (opt-in explícito, nome de projeto descartável, `compose.integration.yaml`, loopback e `ANIVER_DISPOSABLE_TEST_ENV=1` ausente em HML/PROD); `StorageService::reserveQuota()` aplicado também nos fluxos inline/download WhatsApp; Nginx `auth_request /_internal_tus_auth` bloqueia `POST`/`PATCH`/`HEAD`/`DELETE` TUS sem token/sessão com `HTTP 401` (antes `PATCH` anônimo chegava ao `tusd` com `404`); `LiveBulkUpload.jsx` blindado contra duplicação de `X-Aniver-Upload-Token` no XHR `PATCH` (bug real descoberto pelo CI E2E); `cancelFile` e `finalizeUploadedFile` serializados via `lockForUpdate()`.
- **Fase 2 — Performance, Cache & Vídeo Vertical**:
  - **Split do `worker-core`**: separado em `worker-realtime` (`realtime,publish,reconcile`, `64m / 0.08 vCPU`, apenas rede `internal` sem egress) e `worker-whatsapp` (`reaction,inbound`, `80m / 0.07 vCPU`, `internal + egress`), eliminando bloqueio de eventos do telão/galeria por chamadas externas da Evolution Go.
  - **Cache imune a repopulação obsoleta + URLs desacopladas**: URLs de mídia usam `/media/{id}/{vk}/{gen}` (sem `?v=` acoplado a `public_version`, preservando cache de arquivo em mutações de destaque); `EventCacheService` usa épocas monotônicas + Lua CAS atômico no Redis e invalidação `DB::afterCommit()`.
  - **Perfil FFmpeg vertical**: `VideoProcessor::buildScaleFilter()` transcodifica vídeos verticais rotacionados para **`720×1280`** (antes esmagados para **`404×720`** na V16), preservando remux lossless **`1080×1920`** quando compatível.
  - **Telemetria cgroup v2 & Calibração medida em `aniver-hml`**: `scripts/vps-hml-telemetry.sh` e `scripts/e2e-multimedia-load.mjs` (300 clientes + imagens binárias + vídeo Range 206 + 4 uploads Tus simultâneos) provaram saturação de `scheduler` (`96,0/96,0 MiB`) e throttling de CPU em `api`/`gateway`/`redis`. Rebalanceamento medido em `compose.prod.yaml` e `compose.hml.yaml` (**`0 MiB` de aumento líquido de RAM** via `postgres 320m→288m` / `scheduler 96m→128m` e rebalance de CPU `+0,28 vCPU` líquidos no host de 6 cores) reduziu o `p95` multimídia em **-67,5% (`26,6 s → 8,6 s`)** e o `p95` do E11 Soak em **-62,4% (`3,40 s → 1,27 s`)** com `0 erros`, `0 OOM kills` e zero impacto nos vizinhos.
- **Fase 3 — Central de Moderação**:
  - **Identificação administrativa & fuso `America/Sao_Paulo`**: `senderRole` (`participant` / `self` / `operator`), `senderTag` mascarado, `groupContext`, `operatorName`/`operatorUsername` e `actor_username` privados ao `/admin`; normalização ISO-8601 (`TimestampFormatter`) em todas as respostas e parser compatível com Safari no frontend.
  - **Contadores unificados & confirmação por versão**: `MediaVisibilityScope` unifica filtros e contadores públicos/admin (`/api/public/changes` passa a devolver `counts` autoritativos); cada card exibe badge confirmado pelo servidor (`✓ v{rev}`) com guarda monotônica anti-poll stale (`isIncomingStale`).
  - **Ações coletivas & exibição imediata no telão**: `show_now` fail-closed (`POST /api/admin/wall/commands`, `202` em mídia elegível / `422` em oculta ou inexistente) e moderação em lote opt-in (`POST /api/admin/media/bulk`, até 50 itens delegando ao `EditorialService::mutate`).

## Digests imutáveis V17 prontos para promoção autorizada (CI `50303205687`, `43ec994`, homologados em `aniver-hml`)
- `aniver-api`: `ghcr.io/evydenciaa/aniver-api@sha256:6deb0acf7f9a1ab608c7fbb331039b51bc87a230e7d62af9693a1d78a3e6993b`
- `aniver-gateway`: `ghcr.io/evydenciaa/aniver-gateway@sha256:cc51e0a3b18b1582d3825188004b239f8b921190c47f306096db5016b4fdb4bc`
- *Nota*: `123b5cd` alterou apenas `deploy/vps/compose.{prod,hml}.yaml` (calibração de cgroups) e documentação; os digests acima correspondem à imagem exata validada em `aniver-hml` e no CI 5/5 (atualizados se houver novo build do `publish-images` no merge).

## Base consolidada em produção (`aniver-prod`, V16 `1b51c44` — sem alteração automática)
- `https://foto.etijucas.com.br/`, `https://foto.etijucas.com.br/admin` e `https://foto.etijucas.com.br/tela` seguem ativos com TLS válido via Caddy, `11/11` containers saudáveis (`Up 15h–34h`), host com `6.441 MiB` RAM livre (`Mem PSI 0.00`), vizinhos (`caddy`, `evolution-go`, `smartdialer`, `asterisk`, `meta`, `sms`, `telegram`) intocados.
- **Digests em execução em `aniver-prod` (V16 — referência imediata de rollback)**:
  - `aniver-api`: `ghcr.io/evydenciaa/aniver-api@sha256:1df0c1b77902d8a2d15703b95141403b52826497069bd5c78f3e5761589b346c`
  - `aniver-gateway`: `ghcr.io/evydenciaa/aniver-gateway@sha256:6833f685f761286e58a800175f8df6e6381e63a9eca914e13898c2c4ab1e555b`
  - `postgres`: `postgres@sha256:1d04b9ba1d4996401f2552b51beda8187f175c0645c091e4781134fc9c9a3eef`
  - `redis`: `redis@sha256:02419de7eddf55aa5bcf49efb74e88fa8d931b4d77c07eff8a6b2144472b6952`
  - `tusd`: `tusproject/tusd@sha256:060f117d224d057a5f25be79b4a4535168a0901515cc20cd02f62d0b8e623f5f`
- **Backup pré-rollout V16 com `SHA256SUMS`**: `/srv/backups/aniver-prod/pre-v16-20261217-223850` (e backup HML em `/srv/backups/aniver-hml/pre-v17-*`).

## O que entra no release V16 (`0791f09` .. `1b51c44`) — Telão Full HD Royal Duo & Otimização 300 Clientes
- **Redesign do slide do telão Full HD (`/tela`, janela e `:fullscreen`)**:
  - **Palco seguro (`top: 6.4%`, `bottom: 11.4%`, `sides: 4.8%`)**: fotos e vídeos verticais (`9:16` / `2:3`) ou horizontais (`3:2` / `16:9`) nunca mais cruzam ou cortam a moldura dourada externa (`.orn-frame`).
  - **Contorno ajustado exatamente às bordas reais da mídia**: `computeSlideFit()` (`playback-policy.js`) + `ResizeObserver` em `slideshow.js` definem `data-fit="tall"|"wide"` e `aspectRatio` real no `<img>`/`<video>`, fazendo cantos arredondados (`14 px`), sombra e moldura dourada abraçarem exatamente as 4 bordas da foto/vídeo com crossfade suave entre retratos e paisagens.
  - **Destaque (`★ Momento especial`)**: coroa flutuante dourada centralizada no topo da moldura + borda dupla dourada luminosa com halo champanhe ao redor da foto/vídeo + realce do palco, ativo sempre que a mídia estiver destacada (`item.featured` ou slot `featured`), mantendo o scheduler intacto.
  - **Assinatura inferior simétrica sem overflow**: corrigido o vazamento de idade na cápsula (`flex: none; max-width: none; border-left: 0`), com pílulas metálicas azul-marinho e vinho, filetes laterais dourados e tela de boas-vindas com nomes compostos alinhados em linha única ao lado do QR Code SVG offline.
- **Correção iOS Safari / WebKit na galeria mobile**: `GalleryView.jsx` agora verifica `sc.current?.scrollTop < 80` de forma síncrona antes de avançar `boundary`, eliminando *race condition* de chegada ao vivo antes do frame `onScroll`.
- **Otimização real do caminho quente `/api/public/*` (300 convidados simultâneos)**:
  - TTLs versionados de cache Redis elevados de `10 s`/`20 s` para `60 s` em `EventCacheService`, `GalleryController` e `WallController` (mantendo 100% da invalidação síncrona imediata em mutações), eliminando *cache stampedes* durante rajadas.
  - Rate-limit de `/api/public/` movido para memória C do Nginx (`limit_req_zone rate=500r/s burst=1200 nodelay`, removendo 3 chamadas Redis por leitura no PHP; `throttle:login` e `throttle:webhook` preservados no Laravel) e `php artisan config:cache` habilitado no boot do PHP-FPM (`Dockerfile.api`).
  - Resultado comprovado no `E11` (`0,5 vCPU`, 300 clientes simultâneos × 3 = 900 reqs): **`p50 = 1.043 ms`**, **`p95 = 1.985 ms`** (-85% vs `13.264 ms` inicial), **`p99 = 2.081 ms`**, `0 erros`.

## Base consolidada do release V15 (`c765339`) — Galeria Mobile-First Estilo App Nativo
- **Cards de mídia 100% limpos (zero rodapé / zero ícone de expandir)**: remoção completa de `.feed-card-footer`, dos textos abaixo das fotos e do botão `Maximize2`; toque direto na foto abre o visualizador em tela cheia; vídeos exibem medalhão `▶` translúcido + pílula de duração (`formatMediaDuration`, ex.: `0:11`) e reproduzem inline sob toque (1 vídeo ativo por vez).
- **Hero Royal Duo em arco fiel ao tema do evento**: arco dourado SVG leve (`orn-arch`) com veludo azul-marinho e bordô; no mobile (`<= 520 px`), empilhamento centralizado dos homenageados com divisória horizontal dourada `&` eliminando quebras desalinhadas de nomes compostos; zero dados pessoais no Git (todo texto vem de `/api/public/manifest`).
- **Interações de aplicativo nativo (zero bibliotecas extras)**: barra superior sticky translúcida (`sticky-appbar`) que desliza ao rolar (`> 165 px`) e volta ao topo sob toque (com guarda anti-cancelamento para listas virtualizadas longas), dock inferior flutuante com indicador dourado e atalho de toque na aba ativa para voltar ao topo, rail de destaques com aro dourado e snap horizontal, shimmer GPU-only desligado ao carregar (`is-ready`), contador e duplo toque para zoom no `GalleryViewer` (`YARL`) e correção de incremento em tempo real de `totalCount` em `GalleryPage`.
- **Performance mobile**: `estimateCard()` ajustado de `+68` para `+14` no `TanStack Virtual`, `priority` nos 2 primeiros cards visíveis, `contain: layout style paint`, `0 px` de overflow horizontal em `390×844` e `GalleryPage` gzip de apenas `7,53 kB`.

## Base consolidada do release V14 (`d73f4d7`)
- **Pilar A — Aceleração real do pipeline Canon 24 MP e correção de gargalos sob lote**:
  - **Auditoria do lote real de 24 JPEGs brutos da Canon EOS R6 Mark II (`154,31 MiB`) em `aniver-prod`**: upload Tus em `28 s` (24/24 publicados, `used_bytes` exato, 0 erros), porém o `ImageProcessor` decodificava o JPEG 24 MP 5 vezes (`5,58 s`/foto, fila max `113,4 s`) e o `ReconcilerService` re-enfileirou falsamente 12 jobs pendentes após 30 s.
  - **`ImageProcessor` pirâmide 2 estágios (`libvips` `.v`) + `getimagesize()` in-process**: única decodificação 24 MP + única conversão ICC sRGB → `wall_1920` (4:4:4 Q92) + `gallery_1600` (Q90) → derivação rápida de `feed_960` (Q88), `thumb_640` (Q84) e `thumb_320` (Q82). Tempo real em 24 MP 6000×4000 caiu de **`5,58 s` para `2,79 s`** na VPS (`aniver-hml`, `0.60 vCPU`) e **`0,98 s`** no CI Linux.
  - **`ReconcilerService` protegido contra backlog ativo**: runs `pending` com `< 15 min` não são re-enfileirados quando há fila Redis ativa; re-enfileiramentos legítimos roteiam para a fila correta (`whatsapp-photo` / `manual-photo` / `video`).
  - **Isolamento de filas de foto (`compose.prod.yaml` e `compose.hml.yaml`)**: `worker-photo` dividido em `worker-photo-manual` (`0.60 vCPU`, `224m`) e `worker-photo-whatsapp` (`0.30 vCPU`, `192m`), impedindo que lotes de 500 fotos da câmera bloqueiem convidados no WhatsApp.
  - **UX e eficiência de upload Tus**: `TusHookController::postReceive` ignora write redundante no último chunk (`offset >= size`), `UploadService::syncBatchState()` fecha `upload_batches.state` (`completed`/`partial_failed`), Uppy `limit: 3 -> 4`, botão `Compactar` funcional, auto-colapso em lotes concluídos (`>= 5` arquivos, 0 falhas) e botão `Ocultar` exibido somente após publicação.
- **Pilar B — Template Royal Duo moderno (`/` e `/tela`), QR Code SVG offline e API de Identidade da Festa**:
  - `Event::publicProjection()` / `Event::adminBrandingProjection()` + `GET /api/admin/event/branding` (`admin,operator`) e `PATCH /api/admin/event/branding` (`admin` apenas, com incremento de `branding_revision`, invalidação de `EventCacheService` e auditoria `branding.updated`).
  - Identidade real configurada exclusivamente no banco privado da VPS (zero nomes pessoais ou endereços no Git); `venue_address` nunca entra em `/api/public/*`.
  - Novo componente `QrSvg` offline (ISO/IEC 18004 via `qrcode-generator`, 0 vulnerabilidades), `PartyBrand` editorial com hairline SVG geométrico, divisão em duas colunas com `&`, pílulas metálicas de idade, glow azul-marinho/vinho e faixa inferior moderna no telão Full HD (`/tela`).
  - Novo painel `Identidade da Festa` no `/admin` (`AdminBrandingPanel`) para ajustar nomes, idades, data/hora, frases e toggles de exibição em tempo real.
- **Pilar C — Painel `/admin` 100% em português claro**:
  - Dicionário central `apps/web/src/app/admin/pt-br-labels.js` traduzindo estados, papéis, modos de acesso, 8 filas, estados/tipos do WhatsApp, comandos/saúde do telão, níveis/categorias/ações/motivos dos logs de auditoria, códigos de erro, unidades (`KB/MB/GB`) e durações humanas, preservando atributos técnicos `data-*` para testes automatizados.

## Base consolidada do release P0 (`422186a`)
- **P0.1–P0.4**: `AdminMediaGrid` / `AdminMediaCard` com moderação 1 clique, `expected_revision` + `Idempotency-Key` + conflito `409` + toast Desfazer, identificação administrativa (`PushName`, `Timestamp`, EXIF/FFprobe `captured_at`, operador, `America/Sao_Paulo`) sem vazamento público, paginação keyset + `TanStack Virtual` + filtros/busca autenticada.
- **P0.5–P0.7**: `EventCacheService` + `ETag/304`, `Cache-Control: private, no-cache, must-revalidate` com revogação imediata (`404` pós-hide), `lockForUpdate()` em `used_bytes`, `queue_wait_ms` em `/api/admin/audit-logs`, cobertura `ADM01–ADM15` + `E01–E12` (Burst + Soak com SLO).

## Evidências verificadas (2026-12-17)
- **CI Linux completo V16 (`https://github.com/evydenciaa/aniver/actions/runs/50172569452`, commit `1b51c44`) — 5/5 jobs `success`**:
  - `unit` (8 s): `verify-foundation.py` + **39/39** testes Node (incl. `computeSlideFit`).
  - `browser` (1m39s): **8/8** Playwright preview (Chromium + WebKit com correção iOS Safari `scrollTop < 80`).
  - `api-postgres-integration` (1m16s): **21/21** contrato + **14/14** PHPUnit PG/Redis + `libvips` 24 MP.
  - `e2e-production-stack` (5m26s): **9/9** Playwright produção + E12 restore + **E11 Burst** (`p50=1.043 ms`, **`p95=1.985 ms`**, `p99=2.081 ms`, `elapsed=5.964 ms`, `0 erros`) + **E11 Soak** (`0 erros`) + `verify-release.py --mode production` PASS.
  - `publish-images` (3m56s): novos digests imutáveis GHCR de `aniver-api` e `aniver-gateway`.
- **Homologação `aniver-hml` e promoção controlada V16 em `aniver-prod`**:
  - Validados em `aniver-hml`: `config.php` cacheado no boot do PHP-FPM, `limit_req_zone` ativo no Nginx, bundle V16 (`wall-featured-crown`, `wall-live-ribbon-wrap`, `wall-side-accent`), parada limpa ao final.
  - Backup pré-rollout com `SHA256SUMS` salvo em `/srv/backups/aniver-prod/pre-v16-20261217-223850` (`postgres.dump`, `prod.env`, `compose.prod.yaml`, `chmod 600`).
  - HTTPS estrito em `https://foto.etijucas.com.br/`: `/`, `/admin`, `/tela`, `/api/health`, `/api/health/ready` `200`; `/api/admin/event/branding` anônimo `401`; `/api/public/manifest` sem vazamento de endereço; `/api/public/gallery/media` e `/api/public/wall/state` `200 + 304`; `11/11` containers saudáveis (`~293 MiB` RAM total; `api` `59,38 MiB`, `gateway` `5,95 MiB`), host com `6.525 MiB` RAM livre (`Mem PSI 0.00`), vizinhos intocados.
- **CI Linux completo V15 (`https://github.com/evydenciaa/aniver/actions/runs/50154357124`, commit `c765339`) — 5/5 jobs `success`**:
  - `unit` (14 s): `verify-foundation.py` + **38/38** testes Node (incl. `estimateCard` sem rodapé e `formatMediaDuration`).
  - `browser` (1m17s): **8/8** Playwright preview (Chromium + WebKit) validando ausência de `.feed-card-footer`/`.feed-expand`, abertura do viewer por toque direto com contador, barra sticky com retorno ao topo e `0 px` de overflow horizontal.
  - `api-postgres-integration` (1m15s), `e2e-production-stack` (5m51s, 9/9 + E11/E12 + `verify-release.py --mode production`) e `publish-images` (3m36s) todos aprovados de primeira.
- **Homologação `aniver-hml` e rollout cirúrgico V15 em `aniver-prod`**:
  - Novo digest `aniver-gateway@sha256:57861765...` validado primeiro em `aniver-hml` (`nginx -t`, assets `sticky-appbar`/`orn-arch`/`feed-duration` presentes e zero `feed-card-footer`/`feed-expand`), `aniver-hml` parada limpa.
  - Backup pré-rollout com `SHA256SUMS` salvo em `/srv/backups/aniver-prod/pre-v15-20261217-210252`; troca exclusiva do container `gateway` (`--no-build --no-deps`, zero interrupção nos outros 10 containers da stack e nos serviços vizinhos).
  - HTTPS estrito validado em `https://foto.etijucas.com.br/` (`/`, `/admin`, `/tela`, `/api/health`, `/api/health/ready` `200`; `/api/admin/event/branding` anônimo `401`; `/api/public/manifest` sem vazamento de endereço; `/api/public/gallery/media` `200 + 304`, `30` mídias intactas; bundle V15 ativo no `gateway`); host com `6.529 MiB` RAM livre (`Mem PSI 0.00`).
- **CI Linux completo V14 (`https://github.com/evydenciaa/aniver/actions/runs/50080196529`, commit `d73f4d7`) — 5/5 jobs `success`**:
  - `unit` (8 s): `verify-foundation.py` (30 arquivos, 10 skills) + **37/37** testes Node (incl. `pt-br-labels.test.mjs` e `admin-moderation.test.mjs`).
  - `browser` (59 s): **8/8** Playwright preview (Chromium + WebKit) com novo template Royal Duo.
  - `api-postgres-integration` (1m04s): **21/21** `contract-test.php` + **14/14** PHPUnit PG 16 / Redis 7 (incl. RBAC/privacidade de branding, guarda de backlog do reconciliador, fechamento de lote e `libvips` 24MP/MPF/EXIF-8 em **`0,98 s`**).
  - `e2e-production-stack` (6m08s): **9/9** specs Playwright produção (incl. painel PT-BR, botão `Compactar`, painel `Identidade da Festa`), E11 Burst (`p95=4040 ms`, 0 erros), E11 Soak (`p95=696 ms`, 0 erros), E12 backup/restore e `verify-release.py --mode production` PASS.
  - `publish-images` (3m03s): novos digests imutáveis GHCR promovidos para HML e PROD.
- **Homologação isolada na VPS (`aniver-hml`)**:
  - 11/11 containers (`worker-photo-manual` `34,85 MiB` + `worker-photo-whatsapp` `32,12 MiB`, `~295 MiB` RAM total); benchmark real 24 MP 6000×4000 sRGB JPEG em **`2,791 s`** (**2× mais rápido** que os `5,584 s` anteriores em PROD); `/api/public/manifest` validado; `aniver-hml` parada limpa ao final.
- **Promoção autorizada em `aniver-prod` (`https://foto.etijucas.com.br/`)**:
  - Backup pré-rollout com `SHA256SUMS` verificado em `/srv/backups/aniver-prod/pre-v14-20261217-150340`.
  - Rollout `--no-build --remove-orphans`: antigo `worker-photo-1` substituído pelos dois workers dedicados (`worker-photo-manual-1` e `worker-photo-whatsapp-1`), `11/11` containers Up/healthy (`~309 MiB` RAM total), lote `#2` (`24/24`) sincronizado para `completed`.
  - Identidade real do evento aplicada via `PATCH /api/admin/event/branding` autenticado (`branding_revision=4`), validada em `/api/public/manifest` com **zero vazamento de local/endereço privado** (`venueName=null`); `/api/public/gallery/media` (`ETag/304`, 30 mídias preservadas), `/api/public/wall/state` (`30` mídias), `/api/admin/diagnostics` (8 filas = `0`, `0 failed_jobs`) e `/api/admin/whatsapp/status?fresh=1` (`connected=True, reachable=True, dry_run=False`).
  - Host VPS com `6.433 MiB` RAM disponível (`Mem PSI 0.00`, `49 GB` livres em `/`); todos os serviços vizinhos (`caddy`, `evolution-go`, `smartdialer`, `meta-cloudapi`, `sms-gateway`, `telegram-campaign`, `asterisk`) intocados sem reinício.

## Pendências finais antes do evento (20/12/2026)
- **Promoção autorizada da V17 em `aniver-prod`**: merge da PR #2 (`fix/reliability-hardening-v17`), backup pré-rollout com `SHA256SUMS`, aplicação do `compose.prod.yaml` calibrado (substituindo `worker-core` por `worker-realtime` + `worker-whatsapp` via `--no-build --remove-orphans`) e smoke test HTTPS estrito.
- **Homologação física**: Android Chrome, iPhone Safari, TV física Full HD 1920×1080 (soak 8h), teste de novo lote Canon EOS R6 Mark II + foto simultânea WhatsApp e rotação da senha inicial de `/admin`.

Histórico preservado em [history/STATUS-V1-V8.md](history/STATUS-V1-V8.md).
