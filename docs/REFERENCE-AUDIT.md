# Auditoria de referências — 2026-12-14
Leitura estática, sem cópia de código, acesso a produção ou execução. Checkouts autorizados locais via EVENT_SOURCE_DIR/GALLERY_SOURCE_DIR/EVOGO_SOURCE_DIR. Revisões observadas: projeto de eventos a2a7967c577973ba2f96274da4c94e7df02ff69c; galeria VIP 6dd87dd266b04869aa21db63de7576dfb6539aa5. Não registrar URLs internas, segredos, grupos ou payloads reais no repo público.

| Fonte observada | Decisão |
| --- | --- |
| docs/architecture/telao-manager-stack-ux-analysis-2026-04-08.md e apps/web/src/modules/wall/pages/EventWallManagerPage.tsx | Reusar separação palco, draft, diagnósticos; acrescentar CAS e ACK |
| apps/web/src/modules/wall/components/manager/stage/WallPreviewCanvas.tsx | Preview compartilha renderer; rotular separado de TV real |
| apps/api/app/Modules/Wall/Services/WallLiveSnapshotService.php | Current via heartbeat; next simulado; explicitar staleness |
| WallDiagnosticsService.php | Saúde real, sessão/seq e métricas operacionais |
| useWallRealtimeSync.ts e useWallPollingFallback.ts | Query cache + snapshot, polling degradado; validar versões e coalescer métricas |
| WallSimulationService.php | ETA usa intervalos; ajustar duração real de vídeo, fixtures golden |
| selectors.ts e WallRuntimeMediaService.php | Limites de reprises/remetente/queue_limit inadequados ao loop integral |
| VIP src/pages/Index.tsx, src/components/PhotoViewer.tsx, MasonryGrid.tsx | Infinite query, viewer por índice, redistribuição de colunas; substituir por grid virtual + ID/snapshot |
| VIP PhotoCard.tsx | Manter lazy decoding e dimensões |
| QueryPublicGalleryExternalMediaFeedAction.php | sort_order antes de published_at; migrar para sequência imutável |
| DownloadInboundMediaJob.php | Check-then-create, body em memória, retorno no retry se registro existe: constraint, lease/fence, streaming e intent durável |
| EventMedia/EventMediaVariant e PublicGalleryExternalMediaFeedController.php | Versionamento em várias etapas, feed calculado antes de 304, cache 30s/SWR120s: versão pública só para alteração visível e delta barato |

Confirmar schema instalado e licenças antes de implementação. Não afirmar constraint ausente em produção. Bibliotecas/boas práticas oficiais: ADR-002 e AGENT-WORKFLOW.md.


## V3 — moderação e repetição
| Fonte observada | Decisão |
| --- | --- |
| docs/active/remote-quick-moderation/STATUS.md e ANALISE-2026-04-25.md | Grade mobile 3 colunas, cursor, hide separado de reject |
| RemoteModerationGallery.tsx, RemoteMediaPreview.tsx, RemoteSwipeCard.tsx | Drawer, ações táteis, preview; simplificar |
| useRemoteModerationActions.ts | Optimistic + reconciliação; CAS e rollback versionado |
| HideEventMediaAction.php | Transação + lockForUpdate; override editorial durante processing |
| UpdateEventMediaFeaturedAction.php | Boolean e audit; juntar destaque e pin |
| UpdateEventMediaPinnedAction.php | MAX(sort_order)+1 sem lock explícito no método; risco de empate; contador transacional |
| selectors.ts | featured prioriza, não periodicidade garantida |
| adScheduler.ts | N avanços, RR índice, anti-loop; completion ID e cursor chave |
| WallDisplayCounterService.php | Contador agregado e tolerância temporal; playback ID/seq por sessão |
| WallEligibilityService.php / WallBroadcasterService.php | Gate e update/delete; projeção/tombstones em ambos |
Revisão do projeto de eventos a2a7967c577973ba2f96274da4c94e7df02ff69c. Leitura estática não prova falha em produção; nenhum código copiado.

## V7 — Cache/slideshow
Evento Vivo: engine/cache.ts, storage.ts, preload.ts, readiness.ts, WallVideoSurface.tsx, MediaSurface.tsx, useWallEngine.ts, runtime-profile.ts, transition-scheduler.ts; live-tv-vision-flow: Slideshow.tsx e useGalleryImages.ts (dedupe in-flight e antecipação, sem teto observado; não copiar lote de 10 URLs nem seleção por índice); festive-gallery-show: PhotoGallery.tsx (lotes); vipsocial-gallery: services/gallery.ts (mock). Decisões e limites em WALL-CACHE-V7.md.
