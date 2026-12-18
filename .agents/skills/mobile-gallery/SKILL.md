---
name: mobile-gallery
description: "Melhora galeria mobile, feed vertical virtual, grade opcional, filtros, viewer, PWA e tema."
---
# mobile-gallery
Preserve TanStack Virtual/YARL; viewer por ID, feed vertical default (uma mídia por card), grade opcional, seção destaque, safe area e scroll estável. Teste 320/360/390/430px, iOS/Android e 3.000 itens. Sem admin/demo na entrada pública real.

Referências sob demanda: [MOBILE.md](../../../docs/MOBILE.md) · [EVENT-THEME.md](../../../docs/EVENT-THEME.md) · [decisions/ADR-002-mobile-gallery.md](../../../docs/decisions/ADR-002-mobile-gallery.md).
Registre evidência/bloqueio em VERIFY/STATUS; gate só com prova. Respeite AGENTS.md.

Leia [MOBILE-FEED](../../../docs/MOBILE-FEED.md) para variantes 320/640/960/1600, cursor, posters, vídeo sob toque e animações leves. Preserve GalleryView independente do preview; adapter real injeta projeção autorizada, cursor e status. Execute testes feed-model e Playwright gallery-feed; não confundir paginação local com cursor real. Não introduzir outra biblioteca de scroll/motion sem evidência.
