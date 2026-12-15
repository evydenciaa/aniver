# Integração Evolution Go — gate obrigatório

A Evolution Go é serviço externo já existente, não instalar uma segunda instância nem alterar stack ou sessão. O código upstream documenta MESSAGE e /message/react, mas o fork/deploy pode divergir. Fonte pública: https://github.com/evolution-foundation/evolution-go e docs/wiki/guias-api/api-messages.md. Não confundir Evolution API v2 /sendReaction/{instance} com Evolution Go.

## Descoberta somente leitura
Inspecione checkout local autorizado (EVOGO_SOURCE_DIR), Dockerfile, tag/digest, patches, router/handlers/OpenAPI e DTOs. Compare com versão efetivamente instalada em ambiente autorizado sem imprimir segredos. Confirme auth por instância vs global, status, listagem de grupos, webhook de mensagem, media download (base64, URL temporária ou endpoint), send reaction, campos de JID e participante, formatos para mensagens próprias/encaminhadas, álbum e mídia view-once. Não capturar view-once, mensagens apagadas/efêmeras sem consentimento, nem contornar restrições.
Verifique se webhook permite adicionar assinante sem sobrescrever integração existente; se não, propor relay/fan-out autorizado. Sem alterar produção.

## Contrato interno normalizado (não payload real)
provider, instanceId, groupJid, senderJid, messageId, fromMe, eventType, mediaType, mediaRef, receivedAt, providerTimestamp. Preservar chave original e participante quando exigido pelo provedor. Campo mediaRef é interno e sensível. Aceitar somente image/video comuns do grupo e instância exatos. Mensagens próprias humanas só após distinguir de eventos automáticos, configuração padrão false. Ignorar reações, receipts, history sync, duplicatas, mensagens privadas. Não confiar no nome do grupo.

## Reação
Após mídia publicada, inserir intent de reação no mesmo commit (emoji ❤️ configurável); worker separado chama adapter react(originalKey, emoji). Chave única por instância, grupo, messageId e finalidade. Não enviar ao privado nem criar mensagem textual. Em timeout ambíguo consultar estado se API suportar ou marcar UNKNOWN e reconciliar; não repetir cegamente. Retry 429/5xx com jitter, 4xx permanente salvo exceção documentada. Falha de reação não desfaz mídia. Desabilitado por padrão; dry-run usa fixture e não rede.

## Segurança
TLS, secret/header validado conforme contrato ou proxy autenticado, limite corpo, rate limit, allowlist, redaction; credenciais somente servidor. URLs remotas: hosts permitidos, resolver e bloquear redes privadas não autorizadas, redirects validados, timeouts, tamanho máximo; se servidor interno explicitamente autorizado, allowlist restrita do host/porta. MIME real, scan e política de conteúdo. Nenhum raw payload ou mídia real no Git.

## Evidências F01
Tabela com endpoint/método/auth/campos/versão/fonte/teste e lacunas; fixtures sintéticas de foto/vídeo grupo autorizado, outro grupo, duplicata, reação, fromMe, media ausente, timeout. Estado atual: contrato exato do deploy NÃO validado, sem credenciais, sem conexão ativa.

## V6 — contrato auditado
Leia [EVOGO-CONTRACT-V6](EVOGO-CONTRACT-V6.md) e [EVOGO-BURSTS](EVOGO-BURSTS.md). Eles refinam o contrato anterior: texto permitido apenas para operador privado, resposta citada manual mediante autorização, reação automática somente pós-publicação. PHP Contract puro em apps/api/app/Modules/WhatsApp/EvolutionGo. Não confundir com transporte executável; auth, persistência e workers ainda pendentes. Snapshot OpenAPI e upstream confrontados; deploy real ainda a verificar.
