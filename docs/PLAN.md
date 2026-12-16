# Plano incremental

Todos os tickets abaixo estão pendentes. Gate = evidência objetiva registrada em VERIFY; não fazer deploy por padrão.

- [ ] F01 Descoberta: versão/contrato real Evolution Go, fontes autorizadas, capacidade, decisão de stack, fixtures sintéticas. Sem escrita externa.
- [ ] F02 Scaffold executável: dependências fixadas, manifests, env validation fail-closed, PostgreSQL/Redis local, lint/test/build e health. Sem produção.
- [ ] F03 Inbox: auth, allowlist, normalize, persist+ACK, uniques, recuperação. Teste 20 deliveries e 2 workers.
- [ ] F04 Media: filas independentes, download stream, variantes, storage seguro, quarentena, retry e reconciler. Teste 100 fotos/20 vídeos em burst sintético.
- [ ] F05 Publication: contador transacional, outbox, change feed, cursor, auth, tombstones. Testar concorrência de commits, crash/replay, gap e versões.
- [ ] F06 Reação: adapter real baseado em contrato F01; dry-run; intent pós-publicação, retries seguros. Testar chave original de grupo. Real somente após autorização.
- [ ] F07 Galeria: tema, tabs, virtualização, viewer, PWA, delta/scroll stable; teste mobile e 3.000 itens.
- [ ] F08 Wall: loop justo, preload, cache, vídeo, comandos, offline e heartbeat. Teste 8h e backlog.
- [ ] F09 Admin: estados, métricas, falhas, ocultar/reprocessar/exportar, acesso e auditoria.
- [ ] F10 Homologação: 300 clientes simulados (ajustar cenário), p95 latência, perda/duplicatas, load, backup/restore, grupo de teste autorizado e canário; aprovação antes de produção.
- [ ] F11 Evento: runbook, plano de rollback, contingência offline, encerramento, retenção e export.

Entregar fatias pequenas, commits convencionais, status e evidência. Não reescrever stack inteira se já houver implementação.


## Gates V2 (pendentes)
- [ ] F02-G: PoC grid virtual/lightbox em mobile, licença, lockfile e bundle (ADR-002).
- [ ] F03–F05-C: concorrência com PostgreSQL/Redis, failpoints, commit e recuperação.
- [ ] F07-M: filtro/delta/scroll/viewer, iOS/Android e orçamento recursos.
- [ ] F08–F09-P: preview vs reported, CAS, comandos ACK, heartbeat monotônico, operador mobile.
- [ ] F10-R: carga p95/p99, 300 conexões, 3.000 mídias, 8h, backup/restore.


## Gates V3 pendentes
- [ ] F02-DB: migrations/constraints e índices conforme DATABASE-MODEL; Postgres real, EXPLAIN e locks.
- [ ] F05-E: editorial CAS, recibos, audit/outbox, hide vs publish, restore, destaque cursor separado.
- [ ] F07-F: seção destaque + recentes, filtros e viewer/scroll estável.
- [ ] F08-F: scheduler N/RR, completion idempotente, checkpoint, falhas e players independentes.
- [ ] F09-M: painel mobile, destacar/ocultar/restaurar, frequência, ACK, auth e iOS/Android.


## Gates V4 pendentes
- [ ] F02-T: validar schema e import idempotente config/local/event.json, manifest com projeção autorizada e branding_revision.
- [ ] F07-T: galeria royal-duo, mobile 320–430, contraste, viewport e estados.
- [ ] F08-T: layouts 16:9 idle/reprodução/encerramento, QR, vídeo e offline; sem alterar scheduler.

## V5 — gate de prévia (pendente)
- [ ] V5-P: instalar dependências, gerar/revisar lockfile, npm test/build, validar mobile/TV conforme docs/UI-PREVIEW.md. Não concluir F02/F07/F08 só com a prévia.

## V6 gates pendentes
- [ ] F01-E: confirmar digest/Swagger da instância, envelope real sanitizado, JID/LID, subscribe e storage mode; preservar integrações.
- [ ] F03-E: auth, spool/inbox durável, parser puro + fixtures reais sanitizadas, dedupe/ACK e falha do provedor.
- [ ] F04-B: 100 fotos/20 vídeos com reentrega, isolamento/limites, medir Evolution Go e ANIVER.
- [ ] F06-Q: reação e respostas citadas texto/imagem com intents persistentes, unknown/retry e RBAC; homologar grupo de teste com autorização.
- [ ] F09-W: painel real de filas/interação, remover simulação de produção.


V7 gate pendente: F08-C — npm test/build, browser com Cache API, vídeo real, revogação, quota, pause e refresh; F08-CP — cache remoto autorizado, IndexedDB por sessão, Range, offline lease, 8h soak e TV real.


## V8 gates pendentes
- [ ] F01-VPS: inventário atual SSH somente leitura, capacidade, DNS/TLS, Caddy ativo, edge, Meta, Evolution e coexistência de webhook.
- [ ] F02-R: rotas canônicas, build e reload direto, API/assets 404, auth real e preview segregado.
- [ ] F10-VPS: stack completa isolada, limites, backup/restore, health, Caddy reload gracioso, TLS, canário e baseline dos vizinhos; deploy só após autorização.

## V9
- [ ] F01-VPS-A: baseline, limites de abort, digests, backup/restore e rollback conforme ops/VPS-AUDIT.md.
- [ ] F02-P: separar preview da entrada real, retirar store demo das features de produção; testar grafo de imports.

## Upload manual P0 (U01–U04, paralelo à descoberta Evolution)
- [ ] U01: seleção/drop, fila visual e adapter; prévia local adicionada, build/browser pendentes.
- [ ] U02: sessão autenticada, quota, transferência por arquivo retomável.
- [ ] U03: source neutra, spool/finalize, pipeline comum e isolamento de rajadas.
- [ ] U04: status real, moderação, publicação individual e testes de carga/recuperação.
Contrato e aceite: [BULK-UPLOAD](BULK-UPLOAD.md). U03 depende de F02–F05; U01/U02 não dependem de acesso Evolution.

## Ordem e release
[NEXT](NEXT.md) é a ordem P0. [E2E-ACCEPTANCE](E2E-ACCEPTANCE.md) define aceite; scripts/verify-release.py --mode production bloqueia se faltar lockfile, build ou suite real. Não substituir E2E por preview.
