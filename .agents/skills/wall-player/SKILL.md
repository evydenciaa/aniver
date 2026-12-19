---
name: wall-player
description: "Corrige scheduler, slideshow, cache, preload, vídeo e watchdog do telão."
---
# wall-player
Reutilize engine. Em apps/web: node --test tests/scheduler.test.mjs tests/wall-cache.test.mjs tests/presentations.test.mjs. Teste first frame, pause, hide, quota, Range, checkpoint, N/RR, apresentações V19 (`show_now > next_transition > exclusiva > normal`, anti-starvation, `textContent`-only XSS, confirmação TV pareada vs ledger local) em browser. Cache remoto só autorizado.

Referências sob demanda: [WALL-CACHE-V7.md](../../../docs/WALL-CACHE-V7.md) · [FEATURED-SCHEDULER.md](../../../docs/FEATURED-SCHEDULER.md) · [WALL.md](../../../docs/WALL.md) · [WALL-PRESENTATIONS-V19.md](../../../docs/WALL-PRESENTATIONS-V19.md).
Registre evidência/bloqueio em VERIFY/STATUS; gate só com prova. Respeite AGENTS.md.
