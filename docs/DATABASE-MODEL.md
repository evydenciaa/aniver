# Modelagem PostgreSQL (V3–V19, aplicada em produção via migrations `000001`..`000011`)
Evento único explícito (event_id), sem tenancy comercial. UTC timestamptz, bigint interno, public_id UUID/ULID opaco. Uma mídia para os dois destinos; originais privados. Migrations executadas e validadas com PostgreSQL 16 real (`apps/api/tests/Feature/PostgreSqlIntegrationTest.php`).

| Tabela | Campos e invariantes |
| --- | --- |
| events | id, slug unique, state, theme_json |
| inbox_messages | id, event_id, provider, instance_id, group_id, message_id, received_at, status; UNIQUE(provider,instance_id,group_id,message_id) |
| media | id, public_id unique, event_id FK, inbound_id unique FK, media_type image/video, width,height,duration_ms, storage_key privado, checksum, processing_status, safety_status, first_published_at, published_sequence nullable imutável, public_version bigint; UNIQUE(event_id,published_sequence) |
| media_editorial | media_id PK/FK, hidden default false, featured default false, feature_sequence nullable, featured_at, hidden_at, updated_by, revision bigint default 0; CHECK(featured = (feature_sequence IS NOT NULL)) |
| media_variants | media_id, variant_key, generation, storage_key, mime, bytes, checksum; UNIQUE(media_id,variant_key,generation), ponteiro confirmado |
| processing_runs | media_id, stage, generation, state, attempts, lease_until, fencing_token; UNIQUE(media_id,stage,generation) |
| event_counters | event_id PK, last_published_seq,last_change_seq,last_feature_seq,last_presentation_rev (V19) |
| media_change_log | event_id,change_sequence,media_id,public_version,operation upsert/remove,projection_json; UNIQUE(event_id,change_sequence) |
| outbox | id, kind, dedupe_key unique, payload, state, lease_until, attempts, available_at, sent_at |
| editorial_audit | id, media_id, actor_id, operation_id, before/after JSON, created_at; UNIQUE(actor_id,operation_id) |
| operation_receipts | actor_id, operation_id, request_hash, result_revision, result_json; UNIQUE(actor_id,operation_id) |
| wall_settings | event_id PK, revision, feature_enabled, feature_interval default 5 CHECK 1..30, feature_unit media/photo, photo_seconds, video_policy |
| wall_player_sessions | id, wall_id,player_id,session_epoch,heartbeat_seq,last_seen_at,current_media_id,status; UNIQUE(wall_id,player_id,session_epoch) |
| wall_playbacks | playback_instance_id unique, session_id,media_id,slot_kind normal/featured,first_frame_at,completed_at,exit_reason,completion_seq; UNIQUE(session_id,completion_seq) |
| wall_scheduler_checkpoints | session_id PK, revision, normal_since_feature, last_feature_key,last_completed_seq, cycle_cursor, updated_at |
| reaction_intents | inbox_id,purpose,state,attempts,provider_message_id; UNIQUE(inbox_id,purpose) — V19 pré-reserva `provider_message_id` (`ANV...`) antes do envio HTTP |
| wall_presentations | V19 (`000011`): id, public_id ULID, event_id, kind (`text_notice`/`image_caption`), source (`whatsapp`/`admin`), visual_style (`royal_gold`/`navy_velvet`/`wine_gala`), display_mode (`next_transition`/`show_now`), inbox_message_id, source_message_id, media_id FK, normalized_text, duration_seconds CHECK 1..120, state (`waiting_media`/`queued`/`displaying`/`completed`/`expired`/`cancelled`), revision, actor_id, operation_id, expires_at; partial UNIQUEs por `(event_id,source,source_message_id)` e `(actor_id,operation_id)` |
| wall_presentation_playbacks | V19 (`000011`): id, presentation_id FK, session_id FK, playback_id, event_type (`started`/`completed`/`skipped`/`failed`), visible_ms; UNIQUE(playback_id,event_type) |

## Visibilidade e concorrência
Elegível = first_published_at IS NOT NULL + processing ready + safety approved + NOT editorial.hidden + variantes válidas. Mapear enum real; fail closed. Telão acrescenta admissão de vídeo. featured_effective = eligible AND editorial.featured. Não duplicar flags gallery/wall. Ocultar suspende destaque sem perder preferência; restaurar não aprova quarentena/rejeitada. Se hide antes de primeira publicação, esperar restore elegível; se já publicada, restaurar com sequência original, sem nova reação. public_version muda somente projeção pública; editorial_revision somente ação editorial. Worker não sobrescreve override. 
Transação curta: claim recibo unique (mesmo hash retorna resultado; diferente 409), lock event_counters -> media -> editorial; padronizar ordem para publisher e admin. CAS revisão; alocar feature_sequence em false->true por contador, nunca MAX+1; alocar published_sequence somente primeira publicação, change_sequence apenas mudança visível. Audit, receipt, change log/outbox no mesmo commit. Sem HTTP/FFmpeg sob lock. No-op guarda recibo sem novo evento. Retry deadlock limitado. Restore nunca recria mídia. 
Índices: media(event_id,published_sequence DESC) e (event_id,media_type,published_sequence DESC) WHERE published_sequence IS NOT NULL; media(event_id,created_at DESC,id DESC) admin; media_editorial(feature_sequence DESC,media_id) WHERE featured AND NOT hidden; unique feature_sequence no MVP singleton; media_change_log(event_id,change_sequence); outbox(state,available_at,id); wall_playbacks(session_id,completed_at); audit(media_id,created_at DESC). Predicado JOIN não cabe em índice parcial de media; medir EXPLAIN ANALYZE e só criar projeção denormalizada se justificada e mantida transacionalmente.
GET /api/gallery/media cursor por published_sequence; GET /api/gallery/featured cursor próprio feature_sequence e filtro tipo; seção separada acima de Recentes. Admin inclui ocultadas/pendentes, cursor imutável por created_at,id. Sem sort_order mutável no feed. Retenção, backups e autorização; caches revogáveis, downloads externos não revogáveis.
