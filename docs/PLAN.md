# Plano incremental

Gate = evidência objetiva registrada em VERIFY; nenhum deploy implícito na VPS.

- [x] F01 Descoberta (VPS read-only + versão/Swagger Evolution Go 0.7.3 + stack Laravel 12/PG/Redis/Horizon/Reverb/libvips/FFmpeg confirmada).
- [x] F02 Scaffold executável: Laravel 12 + `composer.lock` (`guzzle 7.19.1`, 0 advisories), migrations PG 16 (6 migrations), env validation fail-closed, auth/RBAC/CSRF, health live/ready, stack Docker Compose e build produção segregado da prévia (run `49971493713`).
- [x] F03 Inbox: auth constante, allowlist fail-closed, `Contract.php`, persist+ACK, uniques, dedupe 20x concorrente e texto privado ao admin (verificado em PG 16, E2E e `aniver-hml`).
- [x] F04 Media: publicação 100% automática sem fila de revisão, filas isoladas (`manual-photo`, `whatsapp-photo`, `video`, `publish`, `realtime`, `inbound`, `reconcile`, `reaction`), storage privado `0700`, `libvips` 24MP/MPF/EXIF-8 + `FFmpeg` MP4 faststart Range 206, fencing/lease e `scheduler` automático 1/min.
- [x] F05 Publication: contador transacional, `published_sequence` imutável, `media_change_log`, outbox, cursor keyset 24, tombstones, Reverb WSS `101` + HTTP delta.
- [x] F06 Reação & Respostas com Emojis (motor completo): `EvolutionGoClient`, `SendWhatsAppOutboundJob` na fila `reaction` (rate-limit 1/s, `5xx -> unknown`), reação automática configurável (`❤️`/`👍`/`🎉`), templates 1-toque e resposta citada no `/admin`, validado em PG 16 + E2E + `aniver-hml` em `dry-run` seguro (aguarda apenas instância + grupo de teste autorizado para virar `EVOGO_DRY_RUN=false`).
- [x] F07 Galeria: Royal Duo preservado, feed vertical TanStack Virtual, keyset 24, `srcSet` real, viewer por ID, manifesto PWA, delta/tombstone/scroll estável em `https://foto.etijucas.com.br/`.
- [x] F08 Wall: scheduler/cache/watchdog preservados, `/tela` público somente leitura, 1920×1080 contain 4:4:4 Q92, cold-boot priority para novidades, pareamento sessão + heartbeat monotônico + comandos ACK em `https://foto.etijucas.com.br/tela`.
- [x] F09 Admin: login real HTTPS (`Secure` cookie), Uppy 6 + Tus retomável sobre HTTPS, publicação automática sem fila de revisão, moderação CAS (`hide`/`restore`/`feature`/`reprocess`), controle remoto completo do telão, inbox WhatsApp + emojis + 8 filas + reconciler em `https://foto.etijucas.com.br/admin`.
- [x] F10 Homologação na VPS (`aniver-hml`): stack isolada `127.0.0.1:18080`, JPEG 24MP + MP4, webhook 5x + emojis, Reverb, backup+SHA256 e baseline sem degradação de vizinhos aprovados.
- [ ] F11 Evento (fechamento final pré-festa): `aniver-prod` + Caddy `https://foto.etijucas.com.br/` + TLS + WSS + Tus HTTPS + backup inicial **CONCLUÍDOS**; pendentes apenas validação física em Android/iOS/TV Full HD, lote real Canon EOS R6 Mark II, soak 8h na TV e canário real no grupo de teste WhatsApp (`EVOGO_DRY_RUN=false`).

## Gates V2–V11 e Upload Manual P0
- [x] F02-DB / F02-R / F02-P / F02-T / V5-P: migrations PG 16 reais, rotas canônicas + 404 estrito, prévia segregada (`production-boundary.test.mjs`), 8/8 Playwright preview + 6/6 E2E produção (run `49971493713`).
- [x] F01-VPS / F01-VPS-A / F10-VPS: baseline read-only + `aniver-hml` + `aniver-prod` com digests imutáveis, `caddy validate` + `caddy reload` gracioso preservando inode e vizinhos intactos.
- [x] U01 / U02 / U03 / U04 (base funcional + HTTPS): Uppy 6 + Tus (`tusd v2.8.0`), `Location: https://...`, chunks 8 MiB, retomada >100 MB (E04), partial failed batch (E10), publicação automática imediata (E01/E05).
- [ ] F01-E (canário real) / F08-CP (soak 8h TV física) / U-500 (lote real 500 JPEGs câmera): aguardam teste físico do operador e credenciais privadas do grupo de teste WhatsApp.
