# Aniver Live — instruções permanentes

Projeto AI-first para uma única festa. O usuário envia foto/vídeo em UM grupo autorizado; a mídia válida entra automaticamente na galeria mobile-first e no telão contínuo. A Evolution Go reage à mensagem original no grupo. Não construir SaaS, multi-tenant, pagamentos, reconhecimento facial ou chatbot.

## Como trabalhar
1. Leia docs/START.md e docs/STATUS.md. Escolha um ticket em docs/PLAN.md; leia somente a skill relevante em .agents/skills e o contrato correspondente.
2. Inspecione o código/manifestos existentes e fontes reais antes de definir APIs. Não invente endpoints, credenciais, versões nem resultados. Separe observação, hipótese e proposta.
3. Faça uma fatia vertical pequena com testes primeiro para invariantes. Mocks somente em testes/fixtures, explicitamente identificados.
4. Execute verificações disponíveis, registre comandos, resultado e limitações em docs/VERIFY.md; atualize STATUS e PLAN. Não marque concluído sem evidência.
5. Não faça deploy, alterações de webhook, pairing, envio real ou reação real sem autorização operacional separada. Use grupo/instância de teste. Preserve integrações existentes.
6. Não exponha segredos, JIDs reais, fotos, payloads privados, IPs, tokens, cookies, logs sensíveis ou referências de infraestrutura privada. Repo público. Não copie código de referência sem verificar licença. Nunca faça force push.

## Invariantes
- Grupo e instância allowlisted no servidor, falha fechada quando ausentes; texto, reação, status, mensagens privadas e outros grupos não geram mídia.
- Webhook ACK somente após persistência durável; retries idempotentes, unique no banco, locks por mídia, reconciliação de etapas e outbox transacional. Nenhum I/O lento dentro de transação.
- Fotos e vídeos com download e processamento isolados; backpressure e retries limitados. Originais privados, variantes verificadas, autorização em cada acesso.
- Publicação só após arquivo pronto e política de segurança aplicada. Sequência por commit para feed; log de mudanças separado de ordem da mídia. Clientes deduplicam por ID e versão, recuperam lacunas.
- Galeria mais recentes primeiro; scroll estável, viewer por ID, filtros fotos/vídeos, PWA mobile-first. Telão FIFO de novidades + reprises justas, sem limite permanente, sem interromper vídeo salvo ocultação/segurança.
- Reação de confirmação somente após publicação (coração configurável); fila isolada, dedupe por chave da mensagem, nunca trava ingestão. Nada de mensagens automáticas de texto.
- Operador pode ocultar, reprocessar, pausar e exportar; autorização, logs sanitizados e consentimento para publicação.

## Decisão inicial
Stack de referência proposta: Laravel + PostgreSQL + Redis/Horizon + Reverb; React/TypeScript/Vite PWA; FFmpeg/FFprobe; Nginx. Confirmar compatibilidade e recursos no ticket F01 antes de fixar versões. Monólito modular, um deploy, sem microserviços desnecessários. Ainda não existe runtime implementado.

## Índice de skills
- evolution-go: contrato real, webhook, mídia, reação
- media-pipeline: concorrência, storage, jobs, retries
- live-sync: ordenação, outbox, cursor, reconexão
- mobile-gallery: UX, performance, PWA e tema
- wall-player: loop, cache, vídeo, player
- release-verification: segurança, testes, operação, handoff

Não carregue todas as skills de uma vez. AGENTS.md é a fonte de regras; detalhes ficam em docs. Não duplique documentação entre agentes.


## V2 — contratos obrigatórios
- Leia docs/AGENT-WORKFLOW.md e docs/REFERENCE-AUDIT.md antes de repetir auditoria. Skills carregadas seletivamente.
- Galeria: ADR-002, TanStack Virtual + Yet Another React Lightbox Zoom/Video + TanStack Query, gate F02-G antes de expandir. Não reinventar gestos.
- Painel: docs/WALL-ADMIN.md; separar draft/desired/reported, CAS, command_id+ACK e heartbeat session/seq. Nunca falso online.
- Concorrência: docs/CONCURRENCY-TESTS.md, barriers/failpoints. Skill wall-admin para controle/preview/diagnóstico; wall-player para engine.
- Execute python3 scripts/verify-foundation.py (Windows py -3) ao mudar fundação. Regras críticas na raiz; sem duplicação de skills.


## V3 — moderação e destaques
Leia docs/DATABASE-MODEL.md, MODERATION-MOBILE.md e FEATURED-SCHEDULER.md. Skill mobile-moderation para painel, wall-player para scheduler. Destacar = topo galeria + extra no telão; ocultar = ambos, sem excluir. Restore respeita segurança. Não duplicar mídia. Feed recente imutável, seção destaque cursor separado. CAS editorial + operation_id, audit/outbox, hide vence publish concorrente; contar conclusões únicas, não heartbeat. N global default 5, RR sem interromper vídeo salvo hide. Propostas a homologar.


## V4 — identidade do evento
Leia docs/EVENT-THEME.md para templates, tema royal-duo e dados. Dados reais somente em config/local/event.json ignorado; nunca importar no bundle. Galeria mobile hero compacto, nomes/idades, destaques/recentes; telão sem data/local por default. Tema independente do pipeline e scheduler. Não publicar convite nem dados privados no Git.

## V5 — prévia de interface
Leia docs/UI-PREVIEW.md. apps/web agora tem prévia React real com store sintético descartável, não backend. Preserve componentes, tema e adapters; substitua store por API autorizada conforme gates, não exponha preview. Valide npm install/audit/test/build, lockfile e dispositivos antes de alegar pronto. Não versionar dados reais nem expor servidor dev.

## V6 — Evolution Go
Leia docs/EVOGO-CONTRACT-V6.md e EVOGO-BURSTS.md. Texto só operador privado; resposta citada manual autorizada; única reação automática após publicação. Isso complementa a proibição anterior de texto automático. Contract.php puro, nenhum HTTP real. Rajada e resposta no preview são simulações explícitas. Auth, spool, DB e outbound intent antes de produção. Nunca logar instanceToken, mediaKey, base64 ou URLs assinadas.



## V7 — cache do telão
Leia docs/WALL-CACHE-V7.md e skill wall-player. Prévia usa buffer de 2 nós, cache sintético, watchdog e cooldown. Não ativar cache remoto sem autorização/versionamento/lease e purge; não prometer offline após reload. Homologar F08-C/F08-CP.


## V8 — VPS e URLs
Leia docs/VPS-DEPLOY-V8.md. Canonical / galeria, /admin autenticado, /tela público somente leitura. Caddy/edge existentes, stack isolada; não publicar PreviewProvider. F01-VPS read-only e F10-VPS com autorização explícita antes de deploy. Sem credenciais/IP privado no Git, sem alteração das demais stacks.
