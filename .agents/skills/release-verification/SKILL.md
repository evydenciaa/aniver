---
name: release-verification
description: "Verifica testes, build, segurança, evidências e handoff local; não implanta VPS."
---
# release-verification
Rode python3 scripts/verify-foundation.py; npm test, npm ci/build após lockfile revisado, browser e PHP pertinentes. Não confundir teste puro com homologação. Deploy é vps-operations.

Referências sob demanda: [UI-PREVIEW.md](../../../docs/UI-PREVIEW.md) · [CONCURRENCY-TESTS.md](../../../docs/CONCURRENCY-TESTS.md) · [PLAN.md](../../../docs/PLAN.md) · [VERIFY.md](../../../docs/VERIFY.md).
Registre evidência/bloqueio em VERIFY/STATUS; gate só com prova. Respeite AGENTS.md.

Execute python scripts/verify-release.py --mode preview ou --mode production no checkout autorizado. Produção exige suite real, não mocks; [E2E-ACCEPTANCE](../../../docs/E2E-ACCEPTANCE.md). Ordem em [NEXT](../../../docs/NEXT.md). Registre falhas, não contorne gate.
