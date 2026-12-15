---
trigger: model_decision
description: "Aplica a SSH, VPS, Docker, Caddy, recursos, deploy e rollback."
---
Use vps-operations e docs/ops/VPS-AUDIT.md. Inventário histórico não é runtime. Sem escrita no preflight; stackctl rollback genérico não reverte imagem. Gate, baseline, backup restaurável e canário; preserve vizinhos.
