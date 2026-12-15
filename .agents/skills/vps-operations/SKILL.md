---
name: vps-operations
description: "Audita VPS por SSH read-only, capacidade, Caddy, stackctl, canário e rollback autorizado."
---
# vps-operations
Rode bash deploy/vps/preflight-readonly.sh após SSH autorizado; --docker só com acesso existente. Não usar sudo automático. Preencha evidência privada, baseline, digests e rollback; preserve vizinhos. Não usar stackctl rollback como reversão de imagem.

Referências sob demanda: [ops/VPS-AUDIT.md](../../../docs/ops/VPS-AUDIT.md) · [VPS-DEPLOY-V8.md](../../../docs/VPS-DEPLOY-V8.md).
Registre evidência/bloqueio em VERIFY/STATUS; gate só com prova. Respeite AGENTS.md.
