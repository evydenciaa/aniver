# Estado atual V12 — 2026-12-17
**Ambiente em produção conectado ao vivo na VPS (`aniver-prod`)**: `https://foto.etijucas.com.br/`, `https://foto.etijucas.com.br/admin` e `https://foto.etijucas.com.br/tela` publicados com TLS válido via Caddy (reload gracioso com inode preservado), publicação **100% automática sem fila de revisão**, **8 filas Redis + `scheduler` automático**, **Evolution Go `0.7.3` conectado ao vivo (`EVOGO_DRY_RUN=false`, `EVOGO_ALLOW_FROM_ME=true`)** com reações automáticas em 2 etapas (**`🕒` na recepção → `📸` após publicação**), suporte a fotos e vídeos do próprio celular conectado com 5 camadas anti-loop, payloads base64 inline de até 64 MiB (96 MiB no Nginx/PHP) e **camada completa de Logs de Auditoria e Telemetria** (`system_audit_logs` + `GET /api/admin/audit-logs` + painel ao vivo no `/admin`).

## Código implementado (branch `feat/bulk-camera-ingest`, PR #1)
- **Publicação automática sem fila de revisão**: `manual_auto_publish=true`, `whatsapp_auto_publish=true`, lotes Tus com `policy=auto_publish` por padrão, `LiveBulkUpload` sem checkbox de revisão e `AdminPage` focado em moderação pós-publicação (`Destacar`, `Ocultar`/`Restaurar`, `Reprocessar`, filtros `Processando` e `Falhas`).
- **Motor completo de reações e respostas com emojis (Evolution Go `0.7.3`) + `IsFromMe` anti-loop**:
  - `EvolutionGoClient` (`GET /instance/status` com suporte a PascalCase `Connected`/`LoggedIn`, `POST /message/react`, `POST /send/text`, `POST /send/media` validados por `Contract.php`), sem logar tokens ou JIDs.
  - Suporte seguro a fotos e vídeos enviados pelo próprio celular conectado (`EVOGO_ALLOW_FROM_ME=true`) com 5 camadas anti-loop: somente `image`/`video` aceitos (textos próprios e reações ignorados como `own_text`), bloqueio `self_outbound_echo` contra `reaction_intents.provider_message_id`, allowlist estrita de instância + grupo, propagação exata de `from_me` em `/message/react` (`🕒 → 📸`) e deduplicação transacional.
  - Suporte a vídeos reais inline base64 do celular: `location = /api/webhooks/evolution-go` com `client_max_body_size 96m` e `client_body_buffer_size 4m`, `php-aniver.ini` `96M`, `EVOGO_MAX_INLINE_BASE64_BYTES=64 MiB` e extração multi-nível (`Message.base64` / `data.base64` / `base64`).
  - Migrações aditivas `2026_12_16_000006_extend_whatsapp_outbound_and_settings` e `2026_12_17_000007_add_from_me_and_system_audit_logs` (`inbox_messages.from_me`, índice parcial `reaction_intents_provider_msg_idx` e tabela `system_audit_logs`).
- **Logs Estruturados de Auditoria & Telemetria**:
  - `AuditLogService` (gravação sanitizada em `stderr` JSON + PostgreSQL `system_audit_logs`, remoção automática de segredos/tokens/base64 e mascaramento de JIDs), middleware `AssignCorrelationId` (`X-Request-Id`), instrumentação fim-a-fim (webhook, download, `libvips`/`FFmpeg`, publicação `e2e_ms`, Evolution Go outbound, upload, auth e reconciler com poda automática > 14 dias / 10.000 linhas).
  - Endpoint autenticado `GET /api/admin/audit-logs` com filtros (`level`, `category`, `q`), contagem de `webhook.ignored` por `reason` e latência `avg`/`p95`/`max` nas últimas 24h, exibido em tempo real na aba **WhatsApp & Filas** do `/admin`.
- **Infraestrutura e segurança endurecidas**:
  - `deploy/docker/nginx.conf` preserva `X-Forwarded-Proto` via `$aniver_forwarded_proto` (garantindo `Location: https://...` no Tus e cookies `Secure` atrás do Caddy sem Mixed Content).
  - Aliases internos exclusivos (`aniver-api`, `aniver-tusd`, `aniver-reverb`) evitando qualquer colisão DNS na rede compartilhada `edge`.
  - Rede `egress` isolada exclusivamente em `api` e `worker-core`; `postgres`, `redis`, `tusd`, `reverb`, `worker-photo`, `worker-video` e `scheduler` isolados em `internal: true`.
  - `guzzlehttp/guzzle` atualizado para `7.19.1` (`composer audit`: 0 advisories; `npm audit --omit=dev`: 0 vulnerabilities).

## Evidências verificadas (2026-12-17)
- **CI Linux completo (`https://github.com/evydenciaa/aniver/actions/runs/50039854254`, commit `7aca546`) — 5/5 jobs `success`**:
  - `unit` (9s), `browser` (46s — 8/8 Chromium+WebKit), `api-postgres-integration` (59s — PHPUnit PG 16 + Redis 7 + `IsFromMe: true` mídia/anti-loop `own_text` & `self_outbound_echo`, `events.used_bytes`, `inbox_messages.status=processed`, `inline_payload_loc`, `/api/admin/audit-logs` sem vazamento de segredos + `libvips` 24MP/MPF/EXIF-8 + `composer audit` 0 advisories), `e2e-production-stack` (6m53s — E01–E10 + `E02-emojis`, E12 backup/restore, E11 300 clientes / 0 erros, `verify-release.py --mode production`), `publish-images` (3m28s — digests imutáveis GHCR).
- **Digests imutáveis em execução na VPS (`aniver-prod`)**:
  - `aniver-api`: `ghcr.io/evydenciaa/aniver-api@sha256:83e9c56be968688683b9ba8e10e621cb4f0da294382674e60334a2a4c8f7f2ff`
  - `aniver-gateway`: `ghcr.io/evydenciaa/aniver-gateway@sha256:b1d5cf05641d648776fe1c2181037cd5849d0f86dda4af72a3eefe3670a9b7c0`
  - `postgres`: `postgres@sha256:1d04b9ba1d4996401f2552b51beda8187f175c0645c091e4781134fc9c9a3eef`
  - `redis`: `redis@sha256:02419de7eddf55aa5bcf49efb74e88fa8d931b4d77c07eff8a6b2144472b6952`
  - `tusd`: `tusproject/tusd@sha256:060f117d224d057a5f25be79b4a4535168a0901515cc20cd02f62d0b8e623f5f`
- **Produção `aniver-prod` verificada ao vivo na VPS (`https://foto.etijucas.com.br/`)**:
  - Validação ponta a ponta real de 3 fotos + 1 vídeo enviados pelo celular conectado no grupo autorizado: 4/4 publicados automaticamente (`ready`/`approved`), 8/8 reações `🕒 → 📸` entregues (`HTTP 200`, `attempts=1`), 28 mensagens de outros grupos descartadas em `19–25 ms` (`reason=group`), zero loops, `0` erros/alertas/failed jobs, `video_mp4` com `Range 206` e `/original/1` bloqueado (`404`).
  - Otimizações pós-telemetria aplicadas e verificadas ao vivo: `queue.connections.redis.block_for=null` + `worker-core` `--queue=realtime,reaction,publish,inbound,reconcile --sleep=0.25` (eliminando atraso de 5 s em múltiplas filas), `events.used_bytes` somando mídias do WhatsApp (`1.491.387 B` reconciliado), `inbox_messages.status=processed`, `inline_payload_loc` legível nos logs e CPU `0.40`/`0.25` em `worker-photo`/`worker-video`. `10/10` containers Up/healthy (`~260 MiB` RAM total), host com `6.522 MiB` RAM disponível e `52 GB` livres em `/`; vizinhos intactos.

## Gates finais ainda dependentes do operador / hardware físico
- **Teste real ao vivo no grupo autorizado**: enviar 1 foto e 1 vídeo diretamente pelo celular conectado (e também por outro convidado) no grupo autorizado para validar `🕒 → 📸`, publicação automática em `/` e `/tela` e inspeção da telemetria em `/admin` → **Logs de Auditoria & Telemetria**.
- **Teste físico de hardware**: validar `https://foto.etijucas.com.br/`, `/admin` e `/tela` em Android Chrome, iPhone Safari e TV física Full HD 1920×1080 + lote real da Canon EOS R6 Mark II (até 500 JPEGs) + soak contínuo de 8 horas na TV + rotação da senha inicial de `/admin` antes do evento (20/12/2026).

Histórico preservado em [history/STATUS-V1-V8.md](history/STATUS-V1-V8.md).
