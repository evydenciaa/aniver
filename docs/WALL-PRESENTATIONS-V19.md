# Central de Apresentações Interativas — ANIVER V19

Módulo unificado para exibir avisos de texto (`text_notice`) e fotografias com legenda (`image_caption`) no telão Full HD (`1920×1080`), criados diretamente pelo `/admin` (sem dependência da Evolution Go) ou recebidos da conta WhatsApp própria explicitamente autorizada.

## 1. Arquitetura e Fonte de Verdade
- **PostgreSQL como fonte de verdade** (`migrations/2026_12_19_000011_create_wall_presentations_table.php`):
  - `wall_presentations`: `id`, `public_id` (ULID), `event_id`, `kind` (`text_notice` | `image_caption`), `source` (`whatsapp` | `admin`), `visual_style` (`royal_gold` | `navy_velvet` | `wine_gala`), `display_mode` (`next_transition` | `show_now`), `priority`, `inbox_message_id`, `source_message_id`, `media_id` (`FK media`), `media_public_id`, `normalized_text`, `duration_seconds` (`1..120`, default `30`), `state` (`waiting_media` | `queued` | `displaying` | `completed` | `expired` | `cancelled`), `revision`, `actor_id`, `operation_id`, `expires_at`, `started_at`, `completed_at`, `cancelled_at`, `cancelled_reason`, `active_playback_id`, `displayed_by_session_id`, `actual_visible_ms`.
  - Restrições únicas e integridade: `UNIQUE(event_id, source, source_message_id)` (parcial para WhatsApp), `UNIQUE(actor_id, operation_id)` (parcial para idempotência admin), `CHECK` em `kind`, `source`, `state`, `display_mode`, `visual_style`, `duration_seconds BETWEEN 1 AND 120` e `(kind = 'text_notice' AND media_id IS NULL) OR (kind = 'image_caption')`.
  - `wall_presentation_playbacks`: confirmações idempotentes da TV pareada (`UNIQUE(playback_id, event_type)`), gravando `presentation_id`, `session_id`, `playback_id`, `event_type` (`started` | `completed` | `skipped` | `failed`) e `visible_ms`.
  - `event_counters.last_presentation_rev`: revisão monotônica independente de `last_change_seq` / `public_version` da galeria.
- **Zero conversão em mídia / zero FFmpeg ou libvips**: avisos de texto nunca entram em `media`, `media_variants`, `events.used_bytes` ou `/api/public/gallery/*`.
- **Realtime sem vazamento de texto no canal compartilhado**: `DispatchOutboxJob` emite `wall.presentations` com payload estritamente de sinalização (`{presentation_rev, action, presentation_id, immediate}`), sem texto, legenda, remetente ou URL. O telão rebusca `GET /api/public/wall/presentations` com `ETag`/`If-None-Match` (`304 Not Modified`), mantendo `/api/public/gallery/*` e o cache da galeria mobile 100% isolados.

## 2. Segurança WhatsApp (Fail-Closed, PN/LID e Anti-Race Outbound)
- **Feature flag desligada por padrão**: `ANIVER_WALL_PRESENTATIONS_WHATSAPP_ENABLED=false` (e `events.theme_json.wall_presentations_whatsapp_enabled = false`). A regra global `own_text` permanece bloqueada quando a flag está inativa ou quando o remetente não casa com a conta autorizada.
- **Validação estrita de remetente (`Contract::matchesAuthorizedSender`)**:
  - Exige `IsFromMe=true` + instância e grupo allowlisted + evento `Message` (evento `SendMessage` é rejeitado explicitamente como `api_send_message_event`).
  - Valida telefone configurado em `wall_presentations_whatsapp_phone` (comparando dígitos normalizados sem sufixo `:device`, com equivalência BR 12↔13 dígitos para o 9º dígito) OU `@lid` previamente resolvido via consulta somente leitura `POST /group/info` (`EvolutionGoClient::resolveAuthorizedLidsForPhone()`), armazenado em `events.theme_json.wall_presentations_authorized_lids` e cache Redis. Nunca confia apenas em `IsFromMe=true`.
  - Conserva integralmente rejeições de outros grupos, `history`, edições, `view-once`, mensagens efêmeras, reações e controles.
- **Anti-race de respostas automáticas outbound**:
  - Confirmado no upstream `evolution-foundation/evolution-go` (`api-messages.md`, `send_service.go`, OpenAPI runtime `0.7.2` e binário `0.7.3`) que `/send/text` e `/send/media` aceitam campo customizado `"id"` (`whatsmeow.SendRequestExtra{ID}`).
  - Antes da chamada HTTP ao provedor, `WhatsAppAdminController::reply()` e `PublisherService` geram e persistem um ID único (`ANV...`) em `reaction_intents.provider_message_id` e no body outbound. Se o webhook devolver eco próprio com esse ID, `PresentationService::isKnownOutboundMessageId()` bloqueia imediatamente, impedindo que respostas automáticas virem apresentações.

## 3. Parser Único (`PresentationTextParser` / `presentation-parser.js`)
- `5-Texto` → `5 s`; `10-Texto` → `10 s`; sem prefixo `<digitos>-` → `30 s`.
- Faixa aceita: `1..120` segundos (`0-Texto` e `121-Texto` são rejeitados com `invalid_duration`).
- Remove apenas o prefixo inicial de duração; preserva UTF-8, acentuação, emojis, espaços internos e quebras de linha.
- Rejeita strings vazias, prefixos sem texto, UTF-8 inválido e textos acima de `360` caracteres (`mb_strlen`).

## 4. Ciclo de Vida de `image_caption` e Moderação
- Reaproveita `inbox_messages.caption` (já persistido pelo webhook) sem alterar o fluxo público da galeria — legendas de convidados continuam privadas ao `/admin`, e a legenda da conta autorizada só aparece no telão via `wall_presentations`, nunca em `/api/public/gallery/*`.
- Ao receber foto da conta autorizada com legenda válida: cria `wall_presentations(kind='image_caption', state='waiting_media')` vinculada a `media_id`.
- A promoção `waiting_media → queued` ocorre transacionalmente somente após a mídia ficar elegível e publicada (`PublisherService::publishIfEligible`, `EditorialService` em restauração/aprovação manual).
- Quando a mídia vinculada é ocultada, rejeitada, falha no processamento (`ProcessMediaJob`) ou excluída permanentemente (`EditorialService`), todas as apresentações pendentes/ativas vinculadas são canceladas transacionalmente no mesmo commit e sinalizadas ao telão via outbox.
- O endpoint `/api/public/wall/presentations` embute a projeção sanitizada `media` (`wall_1920`, `gallery_1600`, dimensões e tipo) para `image_caption`, garantindo exibição correta mesmo quando o acervo ultrapassa `500` itens no snapshot principal do telão.

## 5. Slideshow, Prioridades, Anti-Starvation e TV Pareada
- **Ordem de prioridade (`scheduler.js` / `slideshow.js`)**:
  1. Comando manual `show_now` (mídia ou apresentação `display_mode='show_now'`).
  2. Apresentações pendentes (`display_mode='next_transition'`) na próxima transição segura.
  3. Mídias exclusivas do telão (`Só telão`) conforme `feature_interval`.
  4. Rotação normal (`fresh` FIFO 3:1 `replay`).
- **Não interrupção de vídeo**: apresentações `next_transition` aguardam o término natural do vídeo em reprodução; apenas `show_now` explícito preempta.
- **Anti-starvation**: `MAX_CONSECUTIVE_PRESENTATIONS = 3` garante alternância com o acervo fotográfico quando há longas filas de avisos.
- **Contabilização justa**: `text_notice` não incrementa `normalSince` (contador para `Só telão`); `image_caption` conta como `1` exibição normal e marca `media.id` em `played` para evitar repetição imediata como foto inédita.
- **Renderização segura Full HD**: HTML/CSS nativo no tema Royal Duo (`royal_gold`, `navy_velvet`, `wine_gala`), tipografia adaptativa em 4 faixas, barra de progresso pelo tempo efetivamente visível (pausa congela o relógio), inserção estritamente via `textContent` (imune a XSS, sem interpretação de HTML e sem fontes externas).
- **Confirmação da TV oficial pareada**:
  - `POST /api/wall/presentations/{publicId}/started` admite o slide antes da exibição. `/completed` confirma a transição terminal para o playback admitido. Ambos exigem Bearer da sessão pareada `main` / `tv-main`. Sessões anônimas, substituídas ou secundárias recebem `401`.
  - `ReconcilerService::runOnce()` expira apresentações vencidas (`expires_at`) e encerra avisos em `displaying` que ultrapassam o prazo em `interrupted`.

## 6. Contratos HTTP
- **Leitura pelo telão**. `GET /api/public/wall/state` entrega as mídias, as configurações e a revisão da fila sem o conteúdo dos avisos. `GET /api/public/wall/presentations` exige o Bearer da TV oficial para entregar `items`, `displaying` e `display_options` (`ETag/304` privado). Sem essa sessão, os arrays da fila retornam vazios.
- **TV pareada (Bearer token)**:
  - `POST /api/wall/presentations/{publicId}/started` (`playback_id`). Só promover o slide ao receber `accepted: true` e `state: displaying`.
  - `POST /api/wall/presentations/{publicId}/completed` (`playback_id`, `visible_ms`, `exit_reason`). O servidor identifica a sessão pelo Bearer nos dois endpoints.
- **Painel `/admin` (sessão + CSRF + RBAC)**:
  - `GET /api/admin/wall/presentations` (`admin,operator`) — lista fila, histórico, contadores e configurações sanitizadas.
  - `POST /api/admin/wall/presentations` (`admin,operator`, `Idempotency-Key`) — cria `text_notice` ou `image_caption` direto no ANIVER (independente da Evolution Go).
  - `POST /api/admin/wall/presentations/{publicId}/cancel` (`admin,operator`)
  - `POST /api/admin/wall/presentations/{publicId}/requeue` (`admin,operator`)
  - `PATCH /api/admin/wall/presentations/settings` (`admin` apenas) — configura flag WhatsApp, telefone autorizado e padrão visual/expiração.
  - `POST /api/admin/wall/presentations/sync-identity` (`admin` apenas) — sincroniza `@lid` via consulta somente leitura `POST /group/info`.

## 7. Refinamentos V19.1 (Template Royal Duo Gala, Auto-Fit, Cache Não Bloqueante e Boot Rápido)
- **Centralização absoluta e estética Royal Duo Gala (`app-production.css`, `AdminPresentationsPanel.jsx`)**:
  - Seletores com especificidade elevada (`0,3,0`/`0,4,0`, janela e `:fullscreen`) garantem centralização exata (`960×540` em Full HD) sem conflito com as camadas de mídia.
  - Moldura dupla dourada com 4 florões de canto, fio dourado superior com losango, contador regressivo discreto (`wall-pres-timer`), barra de progresso suave (`70 ms linear`), assinatura do evento no rodapé e prévia 1:1 no `/admin` (`container-type: inline-size`).
- **Tipografia gigante com `0 px` de overflow (`slideshow.js`, `presentation-parser.js`)**:
  - `fitPresentationText()` executa busca binária (`<= 8` iterações, `< 1 ms`) dentro dos limites de `getPresentationFontBounds(sizeTier, kind, hostWidth)` e reexecuta em `ResizeObserver`, garantindo leitura a longa distância em textos curtos (`~155 px`), longos de 360+ caracteres (`~68 px`) e barras `image_caption` (`~44 px`) sem jamais sair das margens.
- **Tempo preciso e `WallAssetCache` não bloqueante (`asset-cache.js`, `slideshow.js`)**:
  - Cache hit devolve `ObjectURL` imediato (`< 5 ms`, offline-ready); cache miss retorna `{ src: item.src, source: 'direct' }` sem aguardar download completo enquanto `warm()` aquece a Cache API em paralelo (`25 s` timeout, `cache: 'default'` respeitando `ETag/must-revalidate` para revogação imediata), eliminando o congelamento de `8 s` e downloads duplicados.
  - Slot `standby` desacoplado preserva a próxima mídia já decodificada durante apresentações (`0 ms` de retomada), `warmLookahead()` pré-aquece os próximos ativos, tick `50 ms` e expiração estrita (`350 ms` fallback / teto `1200 ms`).
- **Boot isolado do `/tela` (`vite.config.js`, `WallPage.jsx`, `compose.{hml,prod}.yaml`)**:
  - Chunk `react-vendor` remove `admin-uppy` e `gallery-lightbox` (`~305 KB`) do HTML inicial de `/tela`; guarda `initialLoadedRef` evita `GET /api/public/changes?after=0` prematuro; `gateway` calibrado para `0.25 vCPU` (`0 MiB` extras de RAM).

## 8. Endurecimento V19.2 (Exibição Única Autoritativa, Precisão Monotônica, Visual Royal Duo e Engine O(1))
- **Exibição única (`at-most-once`) e ownership atômico (`migrations/2026_12_19_000012_harden_wall_presentations_oneshot.php`, `PresentationService.php`)**:
  - Novo estado terminal **`interrupted`** (`CHECK` constraint aditiva + índice composto `(presentation_id, session_id, playback_id, event_type)`).
  - `expireStalePresentations()` **nunca** devolve uma apresentação já iniciada (`displaying`) para `queued`: encerra em `state='interrupted'` (`playback_interrupted_timeout` / `expired_during_display`) com auditoria estruturada; `Reexibir` cria nova linha com novo `public_id` (ULID) e idempotência `Idempotency-Key`.
  - `confirmPlaybackEvent()` trava a propriedade por sessão e playback. Uma segunda aba recebe `409 already_displaying` e uma TV secundária recebe `401`. A conclusão sem admissão recebe `409 playback_not_started`. Retentativas com a mesma tupla são idempotentes e eventos em estados terminais preservam o resultado. Avisos vencidos não recebem admissão (`ttl_expired`, padrão `30 min`). [ADR-003](decisions/ADR-003-admissao-avisos-tv.md)
  - `GET /api/public/wall/presentations` retorna apenas `state = 'queued'` em `items` e lista leve de propriedade `displaying` separada (zero texto/PII) para confirmação de cancelamento sem permitir re-agendamento após reload.
- **TV oficial pareada + ledger persistente (`media-store.js`, `WallPage.jsx`, `AdminPresentationsPanel.jsx`)**:
  - Somente a **TV oficial pareada** recebe e confirma avisos únicos (`/tela` público não pareado continua reproduzindo fotos, vídeos e `Só telão` normalmente sem mutações anônimas).
  - `createOfficialPresentationLedger(localStorage)` + `BroadcastChannel` coordenam múltiplas abas, recuperam recarregamentos no meio da apresentação como `interrupted` (`tv_reloaded_mid_playback`) sem reexibir e mantêm fila durável de retentativa de `/completed` em falhas temporárias de rede.
- **Precisão temporal monotônica & performance `O(1)` (`slideshow.js`, `asset-cache.js`)**:
  - Cronômetro baseado em relógio monotônico real (`performance.now()`) iniciado no primeiro `requestAnimationFrame` visível + `setTimeout` dedicado (imune a janks `> 500 ms`); `show_now` executa com duração finita mesmo com o slideshow pausado e restaura o estado pausado ao encerrar; preempção emite `interrupted` (`operator_preempted`); retirada garantida em `<= 180 ms` mesmo sob rede lenta ou vídeo sem primeiro frame (`VIDEO_FIRST_FRAME_TIMEOUT_MS = 3500`).
  - Memoização de `eligibleItems` + `target` (`scheduleDirty`) reduz cálculos por 1.000 ticks de `1.000 → 24` (`-97,6%`) e elimina `92%` das atualizações React redundantes no steady state (`600` mídias: `141,65 ms → 7,67 ms`, `p95` `-99,7%`).
- **Refinamento visual Royal Duo (`app-production.css`, `PartyBrand.jsx`, `AdminPresentationsPanel.jsx`)**:
  - Safe area de `5%` validada em `1280×720`, `1920×1080` e `3840×2160`, tipografia principal **sans-serif** de alta legibilidade para TVs/projetores (zero fontes externas), assinatura dinâmica com nomes em **serif elegante + etiquetas de idade** vindos exclusivamente de `manifest.event.honorees` (zero hardcode), contador e barra de progresso (animação CSS GPU) desativados por padrão no `/tela` com toggles opcionais no `/admin` e prévia 16:9 sincronizada 1:1.
- **Observabilidade sanitizada**: `system_audit_logs` correlaciona `presentation_id`, `playback_id`, `session_id`, `source`, `state`, `duration_seconds`, `visible_ms`, `arrival_to_visible_ms`, `overhold_ms`, `transition_ms`, `fallback_used`, `cache_hit` e `reason` sem gravar texto da mensagem, telefone ou JID.
