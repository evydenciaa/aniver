---
name: mobile-moderation
description: "Implementa a central administrativa de moderação rápida em 1 clique nas miniaturas (ocultar, restaurar, destacar, conflitos CAS, atribuição privada e revogação de cache)."
---
# mobile-moderation

## Arquitetura implementada
- **Grade administrativa independente**: `apps/web/src/app/admin/{AdminMediaGrid.jsx,AdminMediaCard.jsx,AdminMediaModal.jsx,AdminStatusStrip.jsx,admin-media-store.js}` — nunca acoplar ações editoriais ao `MediaGrid` público nem importar código de admin em `GalleryPage` ou `WallPage`.
- **Moderação 1 clique nas miniaturas**: `Eye`/`EyeOff` (ocultar/restaurar), `Star` (destacar/remover destaque), `Maximize2` (modal), `MessageSquare` (WhatsApp), `MoreVertical` (detalhes/reprocessar). Ocultar e destacar executam diretamente sem abrir modal.
- **Concorrência, CAS e consistência**:
  - Reutilizar exclusivamente `EditorialController`/`EditorialService` (`POST /api/admin/media/{publicId}/{action}` com `expected_revision` e `Idempotency-Key`).
  - Bloqueio por mídia (`inFlightIds`) contra duplo clique durante o request.
  - Atualizar o card pelo recibo confirmado do servidor (`revision`, `public_version`, `hidden`, `featured`); em `409`, recarregar somente o item via `GET /api/admin/media/{publicId}` e notificar o operador; em erro de rede, manter estado consistente; após `hide`, exibir toast com botão **Desfazer** (6 s) disparando nova operação autorizada `POST .../restore`.
- **Atribuição e timestamps (`America/Sao_Paulo`, ISO 8601)**:
  - Exibir remetente (`PushName` ou operador autenticado), origem (`whatsapp`/`manual`), arquivo privado (manual), duração de vídeo e horários distintos (`capturedAt`, `sentAt`, `receivedAt`, `publishedAt`). Nunca inventar nomes para registros antigos.
  - Metadados privados nunca podem entrar em `/api/public/*`, WebSocket público ou cache público.
- **Performance & Revogação**:
  - Paginação keyset (`cursor_id`, `has_more`, `next_cursor_id`), `TanStack Virtual`, infinite scroll, merge incremental por ID, `AbortController` + guarda de geração de consulta e pill fixo de novas publicações sem deslocar scroll.
  - `EventCacheService::invalidate()` síncrono na moderação e `MediaDeliveryController` com `Cache-Control: private, no-cache, must-revalidate` retornando `404` imediato para mídias ocultadas (inclusive em requisições condicionais `If-None-Match`).

## Verificação obrigatória (`ADM01–ADM15`)
- Playwright produção: `apps/web/e2e/production/admin-moderation.spec.mjs` (`ADM01–ADM13`).
- PHPUnit PG/Redis: `apps/api/tests/Feature/PostgreSqlIntegrationTest.php` (`ADM05/06/08/09/12/13/14/15`, incl. 3.000 itens).
- Unit frontend: `apps/web/tests/admin-moderation.test.mjs`.

Referências sob demanda: [MODERATION-MOBILE.md](../../../docs/MODERATION-MOBILE.md) · [DATABASE-MODEL.md](../../../docs/DATABASE-MODEL.md) · [FEATURED-SCHEDULER.md](../../../docs/FEATURED-SCHEDULER.md).
Registre evidência/bloqueio em VERIFY/STATUS; gate só com prova. Respeite AGENTS.md.
