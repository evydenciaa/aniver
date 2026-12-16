# Plano incremental

Gate = evidência objetiva registrada em VERIFY; nenhum deploy implícito na VPS.

- [x] F01 Descoberta (VPS read-only + versão/Swagger Evolution Go 0.7.3 + stack Laravel 12/PG/Redis/Horizon/Reverb/libvips/FFmpeg confirmada; pendência apenas captura payload grupo real + coexistência antes da Fase 11).
- [x] F02 Scaffold executável: Laravel 12 + `composer.lock` (0 advisories), migrations PG 16, env validation fail-closed, auth/RBAC/CSRF, health live/ready, stack Docker Compose descartável e build produção segregado da prévia (run `49845518950`).
- [x] F03 Inbox: auth constante, allowlist fail-closed, `Contract.php`, persist+ACK, uniques, dedupe 20x concorrente e texto privado ao admin (verificado em PG 16 + E2E).
- [x] F04 Media: filas isoladas (`manual-photo`, `whatsapp-photo`, `video`, `publish`, `realtime`), storage privado `0700`, variantes `libvips` 24MP/MPF/EXIF-8 + `FFmpeg` MP4 faststart Range 206, fencing/lease e reconciler (burst sintético 100/20 + 500 JPEGs em carga estendida ainda pendente).
- [x] F05 Publication: contador transacional, `published_sequence` imutável, `media_change_log`, outbox, cursor keyset 24, tombstones, Reverb WS + HTTP delta (verificado em PG 16 + E2E).
- [ ] F06 Reação: intents persistentes e `dry-run` implementados; envio real e resposta citada aguardam autorização após P0.
- [x] F07 Galeria (integração CI): Royal Duo preservado, feed vertical TanStack Virtual, keyset 24, `srcSet` real, viewer por ID, manifesto PWA, delta/tombstone/scroll estável (validação física iOS/Android e 3000 itens em hardware real pendentes em F10).
- [x] F08 Wall (integração CI): scheduler/cache/watchdog preservados, `/tela` público somente leitura, 1920×1080 contain 4:4:4 Q92, cold-boot priority para novidades, pareamento sessão + heartbeat monotônico + comandos ACK (soak 8h e TV física pendentes em F10).
- [x] F09 Admin: login real, Uppy 6 + Tus retomável, status server-side, moderação CAS (`hide`/`restore`/`feature`/`approve`/`reprocess`), controle remoto telão, inbox privado WhatsApp e diagnósticos.
- [ ] F10 Homologação: E01–E10 + E12 + E11 (300 clientes, 0 erros) aprovados em CI Linux; pendentes lote 500 JPEGs + 100/20 burst, soak 8h, dispositivos físicos (Android/iOS/TV), stack `aniver-hml` na VPS e aprovação operacional.
- [ ] F11 Evento: runbook, plano de rollback, contingência offline, encerramento, retenção/consentimento, `aniver-prod`, bloco Caddy `foto.etijucas.com.br` e canário grupo de teste autorizado.

## Gates V2–V9 e Upload Manual P0
- [x] F02-DB / F02-R / F02-P / F02-T / V5-P: migrations PG 16 reais, rotas canônicas + 404 estrito, prévia segregada da entrada produção (`production-boundary.test.mjs`), `aniver:bootstrap-event`, 8/8 Playwright preview (run `49843384567`).
- [x] F01-VPS / F01-VPS-A: baseline 3 amostras read-only, inventário real, Caddy validado, orçamento <= 1,6 GiB RAM / <= 1,25 vCPU / 20 GB disco e abort thresholds em `.agents/local/`.
- [ ] F01-E (finalização): versão `0.7.3` + Swagger confirmados; falta captura sanitizada de mensagem real de grupo e definição de coexistência webhook antes da Fase 11.
- [x] U01 / U02 / U03 / U04 (base funcional): Uppy 6 headless + Tus (`tusd v2.8.0`), chunks 8 MiB, retomada >100 MB pós-abort (E04), partial failed batch (E10), publicação individual imediata (E01/E05); pendente teste real 500 JPEGs 24MP.
- [ ] F10-VPS / F08-CP / F10-R: `aniver-hml`, `aniver-prod`, soak 8h e homologação física aguardam autorização operacional explícita.
