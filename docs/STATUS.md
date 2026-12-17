# Estado atual V15 — 2026-12-17

**Produção ao vivo na VPS (`aniver-prod`, atualizada com o release V15 `c765339` no gateway + V14 `d73f4d7` na API/workers)**: `https://foto.etijucas.com.br/`, `https://foto.etijucas.com.br/admin` e `https://foto.etijucas.com.br/tela` publicados com TLS válido via Caddy, **galeria mobile-first estilo app nativo (`V15`: cards de foto limpos sem rodapé e sem botão de expandir, hero Royal Duo em arco sem quebra desalinhada de nomes, barra sticky translúcida, dock inferior flutuante, shimmer GPU-only e viewer interativo com contador e duplo toque)**, **pipeline Canon EOS R6 Mark II 24 MP em pirâmide single-decode (`libvips` 2× mais rápido)**, **workers de foto isolados (`worker-photo-manual` `0.60 vCPU` + `worker-photo-whatsapp` `0.30 vCPU`)**, **API de identidade visual (`PATCH /api/admin/event/branding`)**, **painel `/admin` 100% em português claro**, **Central de Moderação Profissional P0**, publicação **100% automática**, **Evolution Go `0.7.3` conectado ao vivo (`EVOGO_DRY_RUN=false`, `EVOGO_ALLOW_FROM_ME=true`)**, reações **`🕒 → 📸`** e `11/11` containers saudáveis (`~335 MiB` RAM total).

## O que entra no release V15 (`c765339`) — Galeria Mobile-First Estilo App Nativo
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

## Digests imutáveis atualmente em execução em `aniver-prod` (rollout V15 concluído em 2026-12-17)
- `aniver-api`: `ghcr.io/evydenciaa/aniver-api@sha256:371744a679ae4fcb8d73c4241962a96cb5e30573740b0a297601e62da214ffd6`
- `aniver-gateway`: `ghcr.io/evydenciaa/aniver-gateway@sha256:578617659ef36d6dccc1cb6a8f52173a926da77f7a7a76fb0eb93a8bcd3ba37b`
- `postgres`: `postgres@sha256:1d04b9ba1d4996401f2552b51beda8187f175c0645c091e4781134fc9c9a3eef`
- `redis`: `redis@sha256:02419de7eddf55aa5bcf49efb74e88fa8d931b4d77c07eff8a6b2144472b6952`
- `tusd`: `tusproject/tusd@sha256:060f117d224d057a5f25be79b4a4535168a0901515cc20cd02f62d0b8e623f5f`
- **Backup pré-rollout V15 com `SHA256SUMS`**: `/srv/backups/aniver-prod/pre-v15-20261217-210252` (digest anterior do gateway `88af7d0f...` pronto para rollback imediato).

## Pendências finais antes do evento (20/12/2026)
- **Homologação física**: Android Chrome, iPhone Safari, TV física Full HD 1920×1080 (soak 8h), teste de novo lote Canon EOS R6 Mark II (medindo ganho 2× ao vivo e isolamento de WhatsApp em paralelo) e rotação da senha inicial de `/admin`.

Histórico preservado em [history/STATUS-V1-V8.md](history/STATUS-V1-V8.md).
