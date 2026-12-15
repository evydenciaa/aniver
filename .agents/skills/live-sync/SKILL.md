---
name: live-sync
description: "Implementa feed cursorizado, outbox, delta, versões e WebSocket. Use em sincronização, não em tema."
---
# live-sync

1. Leia [contrato principal](../../../docs/LIVE-SYNC.md) e AGENTS.md; selecione ticket.
2. Teste commits/rollback, watermark, log contíguo, outbox e tombstones; HTTP epoch/abort e merge idempotente. Testar filtro/reconnect/histórico atrasado. Leia docs/CONCURRENCY-TESTS.md.
3. Registre comandos, testes e bloqueios em docs/VERIFY.md e docs/STATUS.md; marque gate apenas com prova.

Entrega: alteração mínima, testes sintéticos, evidência; sem segredos ou ações reais.
