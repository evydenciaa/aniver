# Arquitetura de referência (proposta, não implementada)

Evolution Go existente -> webhook autenticado -> inbox durável -> filas de download por tipo -> variantes por tipo -> validação/moderação -> publicação + change log/outbox -> Reverb -> galeria e telão. PostgreSQL fonte de verdade; Redis acelera filas/cache, não é única cópia. Nginx entrega assets autorizados com Range; armazenamento fora do webroot para originais.

## Domínios
WhatsApp (adapter/normalizer), Inbound (inbox/allowlist), Media (metadata/storage), Processing (jobs), Publication (transactions/outbox), Gallery (feed/changes), Wall (playlist), Operations (admin/health). API única; frontend com features independentes e contratos compartilhados. Não duplicar mídia para cada tela.

## Rotas e contratos
V8 prevalece: / galeria, /tela slideshow público somente leitura, /admin autenticado. /api/webhooks/evolution-go, /api/public/... e /api/admin/... são contratos previstos; confirmar schemas no gate. Consulte VPS-DEPLOY-V8.md.

## Reutilização
Referências autorizadas locais: projeto de eventos (engine do wall, pipeline, API cursorizada), galeria VIP (masonry, viewer e gestures), stack Evolution Go (Dockerfile/patches e contrato). Não acoplar banco/infra ou importar código de forma cega. Auditar licenças e versões; registrar apenas metadados não sensíveis no repo público.

## Decisões a confirmar F01
Versões runtime e gerenciadores, capacidade CPU/RAM/disco/rede, topologia local/VPS, armazenamento, política de vídeo e moderação, TTL/retention e autorização. Não fazer provisionamento automático.


## V2
Galeria pública, admin e wall com route chunks independentes; design tokens compartilhados, não importar admin na entrada pública. Contratos em WALL-ADMIN.md; ADR-002 seleciona libs candidatas; scheduler/renderer compartilhados ou golden fixtures. Versões públicas somente para alteração visível, não thumbnail intermediária.
