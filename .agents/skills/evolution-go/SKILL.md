---
name: evolution-go
description: "Valida webhook, download e reação Evolution Go. Use em integração WhatsApp, não em layout/player."
---
# evolution-go

1. Leia [contrato principal](../../../docs/EVOLUTION-GO.md) e AGENTS.md; selecione ticket.
2. Confirme versão/contrato em fonte autorizada; fixture sintética; adapter, allowlist, ACK durável, reação pós-publicação; teste duplicatas, grupo errado, fromMe e timeout ambíguo. Sem conexão real.
3. Registre comandos, testes e bloqueios em docs/VERIFY.md e docs/STATUS.md; marque gate apenas com prova.

Entrega: alteração mínima, testes sintéticos, evidência; sem segredos ou ações reais.

V6: leia docs/EVOGO-CONTRACT-V6.md e EVOGO-BURSTS.md; adapter Contract.php é puro. Validar envelope e JIDs reais, mediaUrl/base64/download, reply quoted e burst. Não inventar endpoint nem alterar webhook existente; `php apps/api/tests/Unit/EvolutionGo/contract-test.php` no checkout. Saídas reais somente após gates.
