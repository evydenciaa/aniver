# Mapa de código e contratos
Leia apenas a linha pertinente. Todas as camadas core de backend e frontend estão implementadas em produção.
| Tarefa | Código/destino | Contratos | Skill |
| --- | --- | --- | --- |
| WhatsApp | `apps/api/app/Modules/WhatsApp/EvolutionGo/{Contract,EvolutionGoClient}.php`, `apps/api/app/Modules/Inbound/{Http/Controllers/EvolutionWebhookController,Http/Controllers/WhatsAppAdminController,Jobs/DownloadWhatsAppMediaJob,Jobs/SendWhatsAppOutboundJob}.php` | EVOGO-CONTRACT-V6.md, EVOGO-BURSTS.md | evolution-go |
| Upload manual | `apps/web/src/app/admin/LiveBulkUpload.jsx`, `apps/api/app/Modules/Upload/Http/Controllers/{UploadController,TusHookController}.php` | BULK-UPLOAD.md, UPPY-UPLOAD.md, CAMERA-FULLHD.md | bulk-upload |
| Perfil JPEG & Vídeo | `apps/api/app/Modules/Processing/Services/{ImageProcessor,VideoProcessor}.php`, `apps/api/app/Modules/Processing/Jobs/ProcessMediaJob.php`, `scripts/camera-profile.py` | CAMERA-FULLHD.md, PIPELINE.md | media-pipeline |
| Publicação & Cache | `apps/api/app/Modules/Publication/{Services/PublisherService,Jobs/DispatchOutboxJob}.php`, `apps/api/app/Modules/Media/Services/{ProjectionBuilder,StorageService}.php`, `apps/api/app/Modules/Operations/Services/EventCacheService.php` | LIVE-SYNC.md, DATABASE-MODEL.md | live-sync |
| Galeria pública | `apps/web/src/app/pages/GalleryPage.jsx`, `apps/web/src/features/gallery/{GalleryView.jsx,feed/,viewer/}`, `apps/api/app/Modules/Gallery/Http/Controllers/{GalleryController,MediaDeliveryController}.php` | MOBILE-FEED.md, MOBILE.md, LIVE-SYNC.md | mobile-gallery |
| Central de moderação | `apps/web/src/app/pages/AdminPage.jsx`, `apps/web/src/app/admin/{AdminMediaGrid,AdminMediaCard,AdminMediaModal,AdminStatusStrip,AdminOpsPanel,admin-media-store.js}`, `apps/api/app/Modules/Editorial/{Http/Controllers/EditorialController,Services/EditorialService}.php` | MODERATION-MOBILE.md, DATABASE-MODEL.md | mobile-moderation |
| Telão (Player) | `apps/web/src/app/pages/WallPage.jsx`, `apps/web/src/features/wall/{Wall.jsx,engine/}` | WALL-CACHE-V7.md, FEATURED-SCHEDULER.md, WALL.md | wall-player |
| Controle remoto telão | `apps/web/src/app/admin/AdminWallPanel.jsx`, `apps/api/app/Modules/Wall/Http/Controllers/WallController.php` | WALL-ADMIN.md | wall-admin |
| Auditoria & Operação | `apps/api/app/Modules/Operations/{Services/AuditLogService,Http/Controllers/AuditLogController,Http/Controllers/DiagnosticsController,Console/ReconcileCommand}.php`, `apps/api/database/migrations/2026_12_17_000007_*`, `2026_12_17_000008_*` | ARCHITECTURE.md, VPS-DEPLOY-V8.md | vps-operations |
| Tema/rotas | `apps/web/src/design-system`, `apps/web/src/themes/royal-duo`, `apps/web/src/shared/routes.js`, `apps/web/src/styles/app-production.css` | EVENT-THEME.md, VPS-DEPLOY-V8.md | mobile-gallery |
| Preview (isolado) | `apps/web/src/main.jsx` → `src/preview/{entry.jsx,preview-store.jsx,demo-data.js}` (nunca importado em produção) | UI-PREVIEW.md | release-verification |
| VPS & Docker | `deploy/docker/{Dockerfile.api,Dockerfile.gateway,nginx.conf,php-aniver.ini,zz-aniver.conf,compose.integration.yaml}`, `deploy/vps/{compose.hml.yaml,compose.prod.yaml,preflight-readonly.sh}` | VPS-DEPLOY-V8.md, ops/VPS-AUDIT.md | vps-operations |
| Testes & Gates | `apps/web/tests/*.test.mjs`, `apps/web/e2e/production/*.spec.mjs`, `apps/api/tests/{Unit,Feature}`, `scripts/{e2e-load-soak.mjs,e2e-backup-restore.sh,verify-release.py}` | CONCURRENCY-TESTS.md, E2E-ACCEPTANCE.md, VERIFY.md | release-verification |

## Precedência
AGENTS para invariantes, STATUS para estado, PLAN para gates, VERIFY para prova. Contratos específicos refinam ARCHITECTURE: V8 URLs/infra, V7 cache, V6 Evolution, V4 tema, V3 banco/editorial. Reconciliar divergências com ADR. REFERENCE-AUDIT é histórico, não runtime.
API modular, nenhuma leitura do banco de outra stack. UI pública (`GalleryPage`, `WallPage`) nunca importa módulos de admin, Uppy ou `src/preview` (garantido por `production-boundary.test.mjs`). `AdminMediaGrid`/`AdminMediaCard` são independentes da grade pública. Metadados privados (`senderName`, `originalFilename`, telefone, JID) ficam restritos às rotas autenticadas `/api/admin/*`.

## Verificação
`scripts/verify-release.py --mode preview|production` (gates executáveis fail-closed); `scripts/e2e-load-soak.mjs` (burst + soak condicional com SLO de latência); `apps/web/e2e/production/admin-moderation.spec.mjs` (`ADM01–ADM13`); `apps/api/tests/Feature/PostgreSqlIntegrationTest.php` (`F02`, `E02`, `E05`, `E07`, `E08`, `E10`, `ADM05–ADM15`).
