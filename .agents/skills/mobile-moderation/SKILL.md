---
name: mobile-moderation
description: "Painel mobile de mídias, destaque, ocultação, restauração e frequência. Use em moderação editorial, não na engine."
---
# mobile-moderation

1. Leia [contrato principal](../../../docs/MODERATION-MOBILE.md), AGENTS.md e DATABASE-MODEL.md em docs.
2. Defina CAS/idempotência antes de UI; grade/preview por ID, drawer, ações táteis, feedback pendente/confirmado, hide ambos destinos, restore seguro. Leia FEATURED-SCHEDULER.md.
3. Teste duas sessões, offline, iOS/Android, scroll e hide durante vídeo; registre comandos, testes e bloqueios em VERIFY/STATUS. Não marcar gate sem prova.

Entrega: mudança mínima, testes sintéticos, sem segredos/ações reais.
