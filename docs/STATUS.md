# Estado atual V11 — 2026-12-17
**Ambiente em produção funcional na VPS (`aniver-prod`)**: `https://foto.etijucas.com.br/`, `https://foto.etijucas.com.br/admin` e `https://foto.etijucas.com.br/tela` publicados com TLS válido via Caddy (reload gracioso com inode preservado e backup em `/srv/backups/caddy/`), publicação **100% automática sem fila de revisão**, **8 filas Redis + `scheduler` automático**, **estrutura completa de reações e respostas com emojis** (Evolution Go `0.7.3` em `EVOGO_DRY_RUN=true` seguro até ativação do grupo de teste autorizado) e zero degradação nos serviços vizinhos.

## Código implementado (branch `feat/bulk-camera-ingest`, PR #1)
- **Publicação automática sem fila de revisão**: `manual_auto_publish=true`, `whatsapp_auto_publish=true`, lotes Tus com `policy=auto_publish` por padrão, `LiveBulkUpload` sem checkbox de revisão e `AdminPage` focado em moderação pós-publicação (`Destacar`, `Ocultar`/`Restaurar`, `Reprocessar`, filtros `Processando` e `Falhas`).
- **Motor completo de reações e respostas com emojis (Evolution Go `0.7.3`)**:
  - `EvolutionGoClient` (`GET /instance/status`, `POST /message/react`, `POST /send/text`, `POST /send/media` validados por `Contract.php`), sem logar tokens ou JIDs.
  - `SendWhatsAppOutboundJob` na fila isolada `reaction` (rate-limit 1/s, revalidação de elegibilidade/ocultação, `5xx`/timeout -> `unknown` sem spam duplicado, `429` respeitando `Retry-After`, modo `dry_run` seguro).
  - Migração aditiva `2026_12_16_000006_extend_whatsapp_outbound_and_settings` (`reaction_intents` com `kind`, `emoji`, `preview_text`, `operation_id`, `provider_message_id`, `lease_until`, índices parciais para automáticos + manuais).
  - Endpoints `/api/admin/whatsapp/{messages,intents,status,react,reply,settings}`, `/api/admin/event/settings` e `/api/admin/ops/reconcile`.
  - Aba **WhatsApp & Filas** no `/admin` com profundidade das 8 filas (`inbound`, `manual-photo`, `whatsapp-photo`, `video`, `publish`, `realtime`, `reconcile`, `reaction`), status ao vivo da instância Evolution Go, seletor de emoji automático (`❤️`/`👍`/`🎉`), templates rápidos com emojis 1-toque e histórico `reaction_intents`.
- **Infraestrutura e segurança endurecidas**:
  - `deploy/docker/nginx.conf` preserva `X-Forwarded-Proto` via `$aniver_forwarded_proto` (garantindo `Location: https://...` no Tus e cookies `Secure` atrás do Caddy sem Mixed Content).
  - Aliases internos exclusivos (`aniver-api`, `aniver-tusd`, `aniver-reverb`) evitando qualquer colisão DNS na rede compartilhada `edge`.
  - Rede `egress` isolada exclusivamente em `api` e `worker-core`; `postgres`, `redis`, `tusd`, `reverb`, `worker-photo`, `worker-video` e `scheduler` isolados em `internal: true`.
  - `guzzlehttp/guzzle` atualizado para `7.19.1` (`composer audit`: 0 advisories; `npm audit --omit=dev`: 0 vulnerabilities).

## Evidências verificadas (2026-12-17)
- **CI Linux completo (`https://github.com/evydenciaa/aniver/actions/runs/49971493713`, commit `54e2f39`) — 5/5 jobs `success`**:
  - `unit` (7s), `browser` (1m05s — 8/8 Chromium+WebKit), `api-postgres-integration` (1m01s — PHPUnit PG 16 + Redis 7 + ciclo completo de reações/respostas com emojis + `libvips` 24MP/MPF/EXIF-8 + `composer audit` 0 advisories), `e2e-production-stack` (6m31s — E01–E10 + `E02-emojis`, E12 backup/restore, E11 300 clientes / 0 erros, `verify-release.py --mode production`), `publish-images` (3m43s — digests imutáveis GHCR).
- **Digests imutáveis em execução na VPS (`aniver-prod`)**:
  - `aniver-api`: `ghcr.io/evydenciaa/aniver-api@sha256:13201b4dcf3efc2159f57efea7203cf6cdb2ec0f93ef6ac9722ac9e14d4923c2`
  - `aniver-gateway`: `ghcr.io/evydenciaa/aniver-gateway@sha256:ee58f0f68eac4ddeaab96ce0443773e25ff42d6b3958910560fcae459072f16a`
  - `postgres`: `postgres@sha256:1d04b9ba1d4996401f2552b51beda8187f175c0645c091e4781134fc9c9a3eef`
  - `redis`: `redis@sha256:02419de7eddf55aa5bcf49efb74e88fa8d931b4d77c07eff8a6b2144472b6952`
  - `tusd`: `tusproject/tusd@sha256:060f117d224d057a5f25be79b4a4535168a0901515cc20cd02f62d0b8e623f5f`
- **Homologação `aniver-hml` (Fase 10) + Produção `aniver-prod` (Fase 11) na VPS**:
  - `aniver-hml` validada ponta a ponta (JPEG 24MP 6000×4000 + MP4 720p auto-publicados em 16s, `X-Accel-Redirect` 200 / original 404 / Range 206, hide/restore, wall pair/heartbeat, 5x webhook deduplicado + emojis, 5/5 outbox via Reverb 12–91ms, backup+SHA256 OK) e pausada ao promover para manter orçamento de stack única na VPS.
  - `aniver-prod` ativa em `https://foto.etijucas.com.br/` (`10/10` containers Up/healthy, ~280 MiB RAM em idle, `6.702 MiB` livres no host, `55 GB` livres em `/`, TLS estrito sem `-k`, cookie `Secure`, Tus retornando `Location: https://foto.etijucas.com.br/api/admin/uploads/tus/...`, WSS Reverb `101 Switching Protocols`, 8 filas + `scheduler` 1/min, backup inicial com SHA256 em `/srv/backups/aniver-prod/`). Vizinhos (`caddy`, `evolution-go`, `smartdialer`, `asterisk`, `meta-cloudapi`, `sms-gateway`, `telegram-campaign`) 100% saudáveis e intactos.

## Gates finais ainda dependentes do operador / hardware físico
- **Teste físico pelo operador**: validar `https://foto.etijucas.com.br/`, `/admin` e `/tela` em Android Chrome, iPhone Safari e TV física Full HD 1920×1080 + lote real da Canon EOS R6 Mark II (até 500 JPEGs) + soak contínuo de 8 horas na TV.
- **Canário WhatsApp real**: informar em canal privado a instância Evolution Go + JID do grupo de teste autorizado (gravados apenas em `/srv/secrets/aniver/prod.env` `0600`) e virar `EVOGO_DRY_RUN=false` após testar 1 foto, 1 vídeo, 1 texto, reação `❤️` e 1 resposta citada com emoji no grupo de teste antes de liberar o grupo oficial do evento.

Histórico preservado em [history/STATUS-V1-V8.md](history/STATUS-V1-V8.md).
