# Estado atual V13 — 2026-12-17

**Produção ao vivo na VPS (`aniver-prod`, atualizada com o release P0 `422186a`)**: `https://foto.etijucas.com.br/`, `https://foto.etijucas.com.br/admin` e `https://foto.etijucas.com.br/tela` publicados com TLS válido via Caddy, **Central de Moderação Profissional P0** (`P0.1–P0.7`), cache Redis versionado com revogação imediata (`ETag/304` + `private, no-cache, must-revalidate`), migração aditiva `000008` aplicada (`90,40 ms`), publicação **100% automática**, **Evolution Go `0.7.3` conectado ao vivo (`EVOGO_DRY_RUN=false`, `EVOGO_ALLOW_FROM_ME=true`)**, reações **`🕒 → 📸`** e `10/10` containers saudáveis (`~263 MiB` RAM total).

## O que entra no release P0 (`422186a`)
- **P0.1 — Moderação rápida em 1 clique nas miniaturas**:
  - `AdminMediaGrid` e `AdminMediaCard` independentes do `MediaGrid` público, sem abrir modal para ocultar (`Eye`/`EyeOff`) ou destacar (`Star`).
  - Ações rápidas por miniatura: Ocultar/Restaurar, Destacar/Remover destaque, Visualizar (`Maximize2`), WhatsApp (`MessageSquare`) e Mais opções (`MoreVertical`: detalhes e reprocessar).
  - Reutilização integral de `EditorialController`/`EditorialService` (`expected_revision`, `Idempotency-Key`, `media.changed`), bloqueio por mídia contra duplo clique, atualização pelo recibo do servidor, tratamento de conflito `409` com refresh unitário (`GET /api/admin/media/{publicId}`), rollback consistente em erro de rede e toast de 6s com **Desfazer** (`POST .../restore`).
- **P0.2 — Identificação administrativa & timestamps (`America/Sao_Paulo`, ISO 8601)**:
  - Migração aditiva `2026_12_17_000008_add_sender_and_capture_metadata` (`inbox_messages.sender_name`, `inbox_messages.provider_sent_at`, `media.captured_at` + índices seguros).
  - Captura de `PushName` e `Timestamp` da Evolution Go, EXIF/FFprobe `captured_at`, nome do operador autenticado e `originalFilename` privado no upload manual, sem inventar nomes para registros antigos.
  - Zero vazamento de `senderName`, telefone, JID ou `originalFilename` em projeções públicas (`/api/public/*`), WebSocket ou cache público.
- **P0.3 & P0.4 — Performance da galeria admin & UX operacional**:
  - Paginação keyset (`cursor_id`, `has_more`, `next_cursor_id`), `TanStack Virtual`, infinite scroll, merge incremental por ID, grade adaptativa (`2/3/4/5–6` colunas), miniaturas `320/640`, posters e duração nos vídeos sem baixar MP4.
  - Polling separado por seção ativa, `AbortController` + controle de geração de consulta e pill fixo de novas publicações (zero deslocamento do scroll).
  - `AdminPage` modularizado em `apps/web/src/app/admin/` (`AdminMediaGrid`, `AdminMediaCard`, `AdminMediaModal`, `AdminStatusStrip`, `AdminWallPanel`, `AdminOpsPanel`, `LiveBulkUpload` compacto expansível, `admin-media-store.js`), com barra de KPIs, filtros de estado/origem/tipo e busca autenticada `q`.
- **P0.5 — Performance real, cache versionado e revogação imediata**:
  - `EventCacheService` (meta + watermarks unificados em Redis com invalidação síncrona em `Event::saved`, `PublisherService`, `EditorialService` e `WallController::updateSettings` e reuso por atributo de request) + cache Redis de JSON pré-codificado com `ETag`/`304 Not Modified`.
  - Pré-cache `php artisan route:cache` e `event:cache` no build da imagem, `opcache.jit=tracing` (`32M`), `realpath_cache_size=4096K`, `pm.start_servers=8`, `gzip on` no Nginx gateway.
  - `MediaDeliveryController` alterado de `public, max-age=31536000, immutable` para `private, no-cache, must-revalidate`, revogando imediatamente (`404`, inclusive com `If-None-Match`) qualquer mídia ocultada.
  - `scripts/e2e-load-soak.mjs` e `scripts/verify-release.py` agora separam **Burst (300 clientes × 3)** de **Soak condicional `304` (60 clientes × 6)** com critérios SLO configuráveis de latência `p50/p95/p99`.
- **P0.6 — Verificação ao vivo do hotfix `7aca546` & fechamento de lacunas de log/contabilidade**:
  - Validados ao vivo em `aniver-prod` (pós-`7aca546`): vídeo 11,23 s processado em `5,16 s` (E2E `6,95 s`), foto 1600×900 em `2,58 s` (E2E `3,45 s`), `reaction` `<= 1 s`, `outbox` `18–48 ms`, `used_bytes = 3.958.287 B` exato, `6/6` inbox `processed`, `0 failed_jobs`, `--sleep=0.25` via `usleep` confirmado no Laravel, host com `6.596 MiB` RAM livre.
  - Lacunas residuais fechadas neste release: `lockForUpdate()` em `DownloadWhatsAppMediaJob` contra dupla contagem de `used_bytes` em retries concorrentes (`ADM14`), classificação explícita de `IsUnavailable` (`unavailable_message`), auditoria de `editorial.*` (incluindo `editorial.conflict_409` fora da transação revertida), `media_public_id` em `whatsapp_outbound.*` e telemetria `queue_wait_ms` (`avg`/`p95`/`max`) em `/api/admin/audit-logs`.

## Evidências verificadas (2026-12-17)
- **CI Linux completo (`https://github.com/evydenciaa/aniver/actions/runs/50064819865`, commit `422186a`) — 5/5 jobs `success`**:
  - `unit` (7 s): `verify-foundation.py` (30 arquivos, 10 skills) + **35/35** testes Node (incl. `admin-moderation.test.mjs` com merge de 3.000 itens em 9,8 ms).
  - `browser` (1m06s): **8/8** Playwright preview (Chromium + WebKit).
  - `api-postgres-integration` (60 s): **21/21** `contract-test.php` + **12/12** PHPUnit PG 16 / Redis 7 (incl. `ADM05/06/08/09/12/13/14/15` com benchmark PG de 3.000 itens) + `libvips` 24MP/MPF/EXIF-8 + `composer audit` 0 advisories.
  - `e2e-production-stack` (5m18s): **9/9** specs Playwright produção (`E01–E10` + `ADM01–ADM13`), **E12** backup/restore (64 mídias), **E11 Burst** (`p50=1437 ms`, **`p95=2704.87 ms`** vs `13264 ms` anterior = **-79,6%**, `p99=2912.72 ms`, `0 erros`), **E11 Soak** (`300/300` `304`, `p50=255 ms`, **`p95=490.61 ms`**, `p99=587.31 ms`, `0 erros`) e `verify-release.py --mode production` PASS (segunda rodada 9/9 em `43,5 s`).
  - `publish-images` (3m46s): novos digests imutáveis GHCR prontos para promoção:
    - `aniver-api`: `ghcr.io/evydenciaa/aniver-api@sha256:25fa29eb355614689a081b8b336899aba162257c89eed1c57b28f5b820db7f76`
    - `aniver-gateway`: `ghcr.io/evydenciaa/aniver-gateway@sha256:c6e8c70a322ef72c46f5c3ebbd8ef79ab9963e84bfe61d0eb02aef2e1bb5b476`
- **Homologação real isolada na VPS (`aniver-hml`, loopback `127.0.0.1:18080`, `EVOGO_DRY_RUN=true`)**:
  - Migração `2026_12_17_000008_add_sender_and_capture_metadata` aplicada em `81,56 ms`; `/api/health` e `/api/health/ready` OK; `aniver-hml` consumiu `~302,6 MiB` RAM total (`api` `74,17 MiB / 288 MiB`).
  - Validados ao vivo em HML: `ADM12` anônimo bloqueado (`401`/`419`), ingestão webhook com `PushName` + `Timestamp` publicada em `3,55 s` (`queue_wait_ms=1035 ms`), fail-closed `unknown_color_profile` marcando inbox `failed`, registros antigos preservando `senderName=null`, busca autenticada `q`, refresh unitário `/api/admin/media/{id}`, zero vazamento em `/api/public/gallery/media` e `/api/public/wall/state`, `gzip` + `ETag/304`, `Cache-Control: private, no-cache, must-revalidate`, revogação imediata pós-hide (`404` mesmo com `If-None-Match` e invalidação imediata da galeria), conflito `409`, restauração no mesmo ID e `audit-logs` com `editorial.*` + `queue_wait_ms`.
  - `aniver-hml` parado limpo (`docker compose ... stop`, volumes preservados); host voltou a `6.611 MiB` RAM livre (`Mem PSI 0.00`); `aniver-prod` e vizinhos 100% intocados.

## Digests imutáveis atualmente em execução em `aniver-prod` (rollout P0 concluído em 2026-12-17)
- `aniver-api`: `ghcr.io/evydenciaa/aniver-api@sha256:25fa29eb355614689a081b8b336899aba162257c89eed1c57b28f5b820db7f76`
- `aniver-gateway`: `ghcr.io/evydenciaa/aniver-gateway@sha256:c6e8c70a322ef72c46f5c3ebbd8ef79ab9963e84bfe61d0eb02aef2e1bb5b476`
- `postgres`: `postgres@sha256:1d04b9ba1d4996401f2552b51beda8187f175c0645c091e4781134fc9c9a3eef`
- `redis`: `redis@sha256:02419de7eddf55aa5bcf49efb74e88fa8d931b4d77c07eff8a6b2144472b6952`
- `tusd`: `tusproject/tusd@sha256:060f117d224d057a5f25be79b4a4535168a0901515cc20cd02f62d0b8e623f5f`
- **Backup pré-rollout com `SHA256SUMS`**: `/srv/backups/aniver-prod/pre-p0-20261217-110442` (digests anteriores `83e9c56b...` / `b1d5cf05...` prontos para rollback imediato).

## Pendências finais antes do evento (20/12/2026)
- **Homologação física**: Android Chrome, iPhone Safari, TV física Full HD 1920×1080 (soak 8h), lote real da Canon EOS R6 Mark II (até 500 JPEGs), envio real de teste no grupo autorizado para validar `PushName`/`Timestamp` + moderação 1 clique no `/admin` e rotação da senha inicial de `/admin`.

Histórico preservado em [history/STATUS-V1-V8.md](history/STATUS-V1-V8.md).
