# Estado atual V14 — 2026-12-17

**Produção ao vivo na VPS (`aniver-prod`, atualizada com o release V14 `d73f4d7`)**: `https://foto.etijucas.com.br/`, `https://foto.etijucas.com.br/admin` e `https://foto.etijucas.com.br/tela` publicados com TLS válido via Caddy, **pipeline Canon EOS R6 Mark II 24 MP em pirâmide single-decode (`libvips` 2× mais rápido)**, **workers de foto isolados (`worker-photo-manual` `0.60 vCPU` + `worker-photo-whatsapp` `0.30 vCPU`)**, **template Royal Duo estruturado com QR Code SVG offline e API de identidade visual (`PATCH /api/admin/event/branding`)**, **painel `/admin` 100% em português claro**, **Central de Moderação Profissional P0** (`P0.1–P0.7`), publicação **100% automática**, **Evolution Go `0.7.3` conectado ao vivo (`EVOGO_DRY_RUN=false`, `EVOGO_ALLOW_FROM_ME=true`)**, reações **`🕒 → 📸`** e `11/11` containers saudáveis (`~309 MiB` RAM total).

## O que entra no release V14 (`d73f4d7`)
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
- **CI Linux completo (`https://github.com/evydenciaa/aniver/actions/runs/50080196529`, commit `d73f4d7`) — 5/5 jobs `success`**:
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

## Digests imutáveis atualmente em execução em `aniver-prod` (rollout V14 concluído em 2026-12-17)
- `aniver-api`: `ghcr.io/evydenciaa/aniver-api@sha256:371744a679ae4fcb8d73c4241962a96cb5e30573740b0a297601e62da214ffd6`
- `aniver-gateway`: `ghcr.io/evydenciaa/aniver-gateway@sha256:88af7d0f45885833dd0b1a86b59a916e678466017fc1bdd5f254505a9e5f569a`
- `postgres`: `postgres@sha256:1d04b9ba1d4996401f2552b51beda8187f175c0645c091e4781134fc9c9a3eef`
- `redis`: `redis@sha256:02419de7eddf55aa5bcf49efb74e88fa8d931b4d77c07eff8a6b2144472b6952`
- `tusd`: `tusproject/tusd@sha256:060f117d224d057a5f25be79b4a4535168a0901515cc20cd02f62d0b8e623f5f`
- **Backup pré-rollout com `SHA256SUMS`**: `/srv/backups/aniver-prod/pre-v14-20261217-150340` (digests anteriores `25fa29eb...` / `c6e8c70a...` prontos para rollback imediato).

## Pendências finais antes do evento (20/12/2026)
- **Homologação física**: Android Chrome, iPhone Safari, TV física Full HD 1920×1080 (soak 8h), teste de novo lote Canon EOS R6 Mark II (medindo ganho 2× ao vivo e isolamento de WhatsApp em paralelo) e rotação da senha inicial de `/admin`.

Histórico preservado em [history/STATUS-V1-V8.md](history/STATUS-V1-V8.md).
