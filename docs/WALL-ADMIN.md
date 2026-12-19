# Painel operacional do telão — V2
Um evento, operação desktop e celular. Monitor do painel representa o último estado reportado pelo player, não transmissão da tela física. Preview de configuração e previsão da fila são diferentes de confirmação de exibição.

## Referências
A auditoria encontrou EventWallManagerPage (draft, queries, cancelamento, atualização otimista e rollback), WallPreviewCanvas (renderer e geometria), WallLiveSnapshotService (current e next simulado), WallDiagnosticsService (heartbeat/saúde), WallSimulationService e useWallRealtimeSync/useWallPollingFallback (4s em modo degradado para snapshot/diagnóstico). Ver REFERENCE-AUDIT.md. Reaproveitar padrões, não anúncios e limites editoriais SaaS.

## UX
- Topo: WhatsApp conectado de verdade, grupo autorizado, recebidas/processando/publicadas/falhas, saúde da TV, abrir telão e link/QR autorizado.
- Palco 16:9: última mídia confirmada, relógio, estado e idade do snapshot, seletor de TV; se stale/offline, aviso explícito. Preview separado para alterações não salvas.
- Próximas 12: previsão fresh/replay, tipo, duração e ETA aproximada usando duração real/cap; backlog pode tornar impossível exibir tudo na festa.
- Ações rápidas: iniciar, pausar, avançar, ocultar agora, retry; confirmação para reset/limpar cache; reprocessamento separado de reprodução.
- Abas Ao vivo, Mídias, Aparência e Diagnóstico; bottom action bar/drawer no celular. Métricas de backlog, latência, workers, cache, heartbeat e erros. Auditoria ator/commandId/resultado sem PII.

## Contratos propostos
GET /api/admin/wall/snapshot: desired, reported, settings_revision, player_session_id, heartbeat_seq, observed_at, current_media_id, next prediction, counts.
PATCH /api/admin/wall/settings com expected_revision ou If-Match: CAS transacional; 409/412 + versão atual, preservar draft e apresentar diff. Preview não grava. Atualização visual no boundary salvo ocultação.
POST /api/admin/wall/commands {command_id,player_id,expected_session,action,expires_at}: auth/RBAC, chave única, outbox durável. Player ACK {command_id,status,applied_at,session_id}. accepted != acknowledged != failed/expired. Skip idempotente, sessão antiga não executa após reconnect; persistir comandos processados durante sessão. Não reportar sucesso com TV offline. Start/pause reconciliam estado desejado.
POST /api/wall/heartbeat: auth, sessão, seq crescente, current_media_id, playback_instance_id, elapsed, cache, last_error, change watermark. Rejeitar heartbeat antigo; novo player invalida sessão anterior quando substituído. first-frame/ended idempotentes, prefetch não conta. Relógio servidor; sugestão 20s heartbeat, >45s degradado e >90s offline, validar. Ocultar interrompe imediatamente quando online. Realtime métricas coalescidas 250–500ms; hide/controle sem atraso; polling degradado 4s com jitter/abort; guardar versão e rejeitar resposta antiga. Não invalidar todas as queries por foto.
Simulador e player usam mesma regra pura ou golden fixtures para paridade. Preview usa mesmo renderer mas não controla TV. 

## V19 — Seção Apresentações em Telão e Festa
- `AdminPresentationsPanel.jsx` dentro de `/admin` → `Telão e Festa` permite criar apresentações de texto ou foto já publicada + legenda diretamente no ANIVER (independente da Evolution Go), com prévia Full HD 16:9 ao vivo, escolha de duração (`1..120 s`, padrão `30 s`), estilo Royal Duo, modo (`Próxima transição` ou `Exibir agora`), fila/histórico (cancelar/reexibir) e configuração da conta WhatsApp autorizada restrita a `admin`.
- Endpoints autenticados (RBAC + CSRF + `Idempotency-Key`) e confirmações de TV pareada documentados em [WALL-PRESENTATIONS-V19](WALL-PRESENTATIONS-V19.md).

## Gates
Duas abas editam mesma revisão; segunda não sobrescreve. Skip duplicado/ACK perdido só produz uma troca. Sessão nova e heartbeat atrasado não ressuscitam estado. TV offline mostra stale. Preview não altera produção. Hide em vídeo ativo. 100 fotos/20 vídeos sem bloquear painel; soak 8h. Cobertura automatizada em `PostgreSqlIntegrationTest.php`, `apps/web/tests/presentations.test.mjs` e `apps/web/e2e/production/wall-presentations.spec.mjs`.
