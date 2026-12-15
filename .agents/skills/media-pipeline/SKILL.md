---
name: media-pipeline
description: "Implementa filas de fotos/vídeos, storage, idempotência, leases e FFmpeg. Use em ingestão, não no viewer."
---
# media-pipeline

1. Leia [contrato principal](../../../docs/PIPELINE.md) e AGENTS.md; selecione ticket.
2. Defina constraints/intents; teste barriers PostgreSQL; filas separadas, streaming, fencing, variantes, reconciler; medir p95 sob saturação de vídeo. Leia docs/CONCURRENCY-TESTS.md.
3. Registre comandos, testes e bloqueios em docs/VERIFY.md e docs/STATUS.md; marque gate apenas com prova.

Entrega: alteração mínima, testes sintéticos, evidência; sem segredos ou ações reais.
