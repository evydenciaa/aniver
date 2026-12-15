---
name: release-verification
description: "Executa gates de homologação, benchmark, segurança, evidências e handoff. Não realiza deploy real."
---
# release-verification

1. Leia [contrato principal](../../../docs/AGENT-WORKFLOW.md) e AGENTS.md; selecione ticket.
2. Leia PLAN/VERIFY; execute scripts/verify-foundation.py, lint/types/test/build se existirem; matriz CONCURRENCY-TESTS; medir p95/recursos; atualizar status/gates apenas com prova.
3. Registre comandos, testes e bloqueios em docs/VERIFY.md e docs/STATUS.md; marque gate apenas com prova.

Entrega: alteração mínima, testes sintéticos, evidência; sem segredos ou ações reais.


V8: leia docs/VPS-DEPLOY-V8.md, preflight SSH read-only, baseline, stack isolada, backup/release digest, Caddy validate/reload e rollback limitado. Não publicar demo nem modificar stacks vizinhas.
