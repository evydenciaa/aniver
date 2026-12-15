---
name: live-sync
description: Projetar publicação, outbox, WebSocket, cursor, ordenação e recuperação de lacunas.
---
# live-sync

Leia docs/LIVE-SYNC.md. Teste commit concorrente e rollback antes de implementar. Separe sequência de primeira publicação e sequência de mudanças; outbox transacional, snapshot consistente, tombstones, merge idempotente, fallback polling. Teste eventos repetidos/atrasados e reconexão. Não depender só do WebSocket.
