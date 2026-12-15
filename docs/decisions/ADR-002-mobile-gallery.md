# ADR-002 — Galeria mobile-first
2026-12-14 | Decisão recomendada, PoC pendente.

React/TypeScript/Vite, Tailwind, @tanstack/react-query, @tanstack/react-virtual, yet-another-react-lightbox (Zoom e Video), vite-plugin-pwa/Workbox e pusher-js/Reverb. Fixar versões e lockfile após PoC, verificar licenças e bundle. Não instalar duas libs para mesma função.
- TanStack Virtual: headless, grid por linhas, janela+overscan, controle visual. Preferir três colunas compactas mobile, duas opcional, ordem row-major. Masonry só se preservar ordem e scroll. https://tanstack.com/virtual/latest/docs/api/virtualizer
- YARL: swipe, pinch, double tap, plugins de vídeo e zoom; adapter GalleryViewer recebe mediaId e snapshot estável de IDs; índice apenas na fronteira da lib. Lazy import; poster, preload none/metadata, playsInline, controls, sem autoplay na grade. https://yet-another-react-lightbox.com/documentation ; https://yet-another-react-lightbox.com/plugins/video ; https://yet-another-react-lightbox.com/plugins/zoom
- TanStack Query: histórico e delta separados; não invalidar infinite query toda a cada foto; guards, AbortSignal e reducer único. https://tanstack.com/query/latest/docs/framework/react/guides/infinite-queries
- React Virtuoso: alternativa de grid; não presumir API de prepend do Message List no Grid, conferir licenciamento. https://virtuoso.dev/react-virtuoso/virtuoso-grid/grid-responsive-columns/
- PhotoSwipe: excelente para fotos, vídeo exige conteúdo customizado. https://photoswipe.com/custom-content/
- React Photo Album: layout, não resolve virtualização/concorrência. https://react-photo-album.com/documentation
- lightGallery: GPLv3 ou comercial para código proprietário; não priorizar. https://www.lightgalleryjs.com/license/

## Gate F02-G
PoC com 3.000 mídias sintéticas (10% vídeos), rajada de 100 publicações, 320/360/390/430px e desktop. iPhone Safari e Android Chrome reais quando disponíveis; WebKit Playwright não equivale a iPhone. Testar zoom, swipe, vídeo, retorno de background, ocultação, filtro, âncora de scroll e viewer por ID durante rajadas. Medir DOM limitado ao viewport+overscan, memória em scroll repetido, bytes iniciais e LCP/INP/CLS. Metas propostas: JS público <=200 KiB gzip antes do viewer, primeira tela <=500 KiB total; ajustar por medição sem sacrificar acessibilidade. Não alegar benchmark já executado. Se falhar, registrar ADR revisada antes de substituir dependência.
