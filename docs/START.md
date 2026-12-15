# Entrada para Codex / Antigravity

Clone o repo e abra sua raiz. AGENTS.md é carregado como instrução permanente; .agents/skills contém skills compartilhadas. Se uma versão do cliente não detectar a pasta, abra o SKILL.md explicitamente (não crie cópias divergentes).

Leia STATUS, PLAN, ARCHITECTURE; execute F01 e pare no gate antes de qualquer acesso real. Referências privadas devem estar em checkouts locais autorizados, fora deste repositório; paths em .env.local ou config ignorada. Descobrir contratos em código, OpenAPI e testes, nunca copiar .env.

Documentação oficial: https://antigravity.google/docs/skills/ ; https://antigravity.google/docs/rules/ ; https://developers.openai.com/codex/skills ; https://developers.openai.com/codex/guides/agents-md . Consulte versões atuais se necessário.

Primeiro prompt: leia AGENTS.md e docs/START.md, execute F01 do PLAN com as skills evolution-go e release-verification. Inspecione checkouts de referência autorizados em modo leitura, confirme versões/rotas/payloads, produza fixtures sintéticas e decisão de stack, sem chamadas de escrita nem deploy. Atualize STATUS e VERIFY.


## V2
Leia [workflow](AGENT-WORKFLOW.md), [auditoria](REFERENCE-AUDIT.md), [ADR mobile](decisions/ADR-002-mobile-gallery.md) e [painel](WALL-ADMIN.md) conforme ticket. F01 obrigatório, depois F02-G PoC. Verifique fundação com python3 scripts/verify-foundation.py.


## V3
Para moderação/schema/destaque leia DATABASE-MODEL.md, MODERATION-MOBILE.md e FEATURED-SCHEDULER.md; skills mobile-moderation e wall-player seletivas. Gates V3 em PLAN.


V8: antes de iniciar, leia docs/VPS-DEPLOY-V8.md e deploy/vps/README.md. F01-VPS junto com F01-E; receber SSH de modo protegido, auditar sem escrita. Rotas reais /, /admin e /tela.

Handoff pronto: [HANDOFF-ANTIGRAVITY.md](HANDOFF-ANTIGRAVITY.md).
