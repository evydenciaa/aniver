---
name: live-sync
description: "Implementa publicação, outbox, deltas, cursores e WebSocket."
---
# live-sync
Valide sequência imutável, versão pública, CAS, tombstones, cursor destaque, `last_presentation_rev` (sinalização Reverb sem texto/PII em `wall.presentations`) e recuperação de lacuna. Teste concorrência, replay/out-of-order, refresh e hide; não refetch geral.

Referências sob demanda: [LIVE-SYNC.md](../../../docs/LIVE-SYNC.md) · [DATABASE-MODEL.md](../../../docs/DATABASE-MODEL.md) · [CONCURRENCY-TESTS.md](../../../docs/CONCURRENCY-TESTS.md) · [WALL-PRESENTATIONS-V19.md](../../../docs/WALL-PRESENTATIONS-V19.md).
Registre evidência/bloqueio em VERIFY/STATUS; gate só com prova. Respeite AGENTS.md.
