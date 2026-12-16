# Mapa de código e contratos
Leia apenas a linha pertinente. Reservado significa ainda não implementado.
| Tarefa | Código/destino | Contratos | Skill |
| --- | --- | --- | --- |
| WhatsApp | apps/api/app/Modules/WhatsApp/EvolutionGo/Contract.php (puro), Inbound reservado | EVOGO-CONTRACT-V6.md, EVOGO-BURSTS.md | evolution-go |
| Upload manual | apps/web/src/features/admin/upload (prévia de seleção); Upload reservado no backend | BULK-UPLOAD.md, UPPY-UPLOAD.md, CAMERA-FULLHD.md | bulk-upload |
| Perfil JPEG | scripts/camera-profile.py (referência offline), worker libvips reservado | CAMERA-FULLHD.md | media-pipeline |
| Download/jobs | Media, Processing (reservados) | PIPELINE.md, DATABASE-MODEL.md | media-pipeline |
| Publicação | Publication, Gallery (reservados) | LIVE-SYNC.md, DATABASE-MODEL.md | live-sync |
| Galeria | features/gallery/GalleryView.jsx, feed/{MediaFeed,FeedCard,model,feed.css}, viewer/; preview/GalleryPreview.jsx separado | MOBILE-FEED.md, MOBILE.md, LIVE-SYNC.md | mobile-gallery |
| Moderação | features/admin/moderation, Editorial reservado | MODERATION-MOBILE.md, DATABASE-MODEL.md | mobile-moderation |
| Player | features/wall/Wall.jsx e engine/ | WALL-CACHE-V7.md, FEATURED-SCHEDULER.md, WALL.md | wall-player |
| Controle remoto | features/admin/wall (reservado) | WALL-ADMIN.md | wall-admin |
| Tema/rotas | design-system, themes/royal-duo, shared/routes.js | EVENT-THEME.md, VPS-DEPLOY-V8.md | mobile-gallery |
| Preview | apps/web/src/main.jsx → src/preview/{entry.jsx,preview-store.jsx,demo-data.js} | UI-PREVIEW.md | release-verification |
| VPS | deploy/vps | VPS-DEPLOY-V8.md, ops/VPS-AUDIT.md | vps-operations |
| Testes | apps/web/tests, apps/api/tests/Unit/EvolutionGo; tests/concurrency reservado | CONCURRENCY-TESTS.md, VERIFY.md | release-verification |
## Precedência
AGENTS para invariantes, STATUS para estado, PLAN para gates, VERIFY para prova. Contratos específicos refinam ARCHITECTURE: V8 URLs/infra, V7 cache, V6 Evolution, V4 tema, V3 banco/editorial. Reconcile divergências com ADR. REFERENCE-AUDIT é histórico, não runtime.
API modular, nenhuma leitura do banco de outra stack. UI pública sem admin; shared genérico, demo separado da entrada produção. Features ainda importam preview-store explicitamente; F02-P migra para adapter real antes de publicar. Não reescrever engine nem dividir CSS sem teste visual.

## Verificação
scripts/verify-release.py (gate local fail-closed); E2E-ACCEPTANCE.md (contrato real pendente); NEXT.md (ordem de implementação). Viewer reconcile.js e testes de escala em apps/web/tests.
