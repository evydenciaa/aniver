---
name: wall-player
description: "Corrige scheduler, slideshow, cache, preload, vídeo e watchdog do telão."
---
# wall-player
Reutilize engine. Em apps/web: node --test tests/scheduler.test.mjs tests/wall-cache.test.mjs. Teste first frame, pause, hide, quota, Range, checkpoint e N/RR em browser. Cache remoto só autorizado.

Referências sob demanda: [WALL-CACHE-V7.md](../../../docs/WALL-CACHE-V7.md) · [FEATURED-SCHEDULER.md](../../../docs/FEATURED-SCHEDULER.md) · [WALL.md](../../../docs/WALL.md).
Registre evidência/bloqueio em VERIFY/STATUS; gate só com prova. Respeite AGENTS.md.
