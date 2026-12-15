---
name: wall-player
description: "Implementa engine de telão, novidades/reprises, layouts, vídeo e cache. Use no player, não no painel."
---
# wall-player

1. Leia [contrato principal](../../../docs/WALL.md) e AGENTS.md; selecione ticket.
2. Engine pura, fresh FIFO/replay round-robin, prefetch limitado, watchdog/cache; golden tests, mídia única, backlog, hide, reconnect e soak 8h. Renderer compartilhado e confirmação real.
3. Registre comandos, testes e bloqueios em docs/VERIFY.md e docs/STATUS.md; marque gate apenas com prova.

Entrega: alteração mínima, testes sintéticos, evidência; sem segredos ou ações reais.
