---
name: evolution-go
description: "Valida webhook Evolution Go, mídia, JID/LID, reação e resposta citada."
---
# evolution-go
Confirme digest/Swagger real, fixture sanitizada e Contract.php. Execute php apps/api/tests/Unit/EvolutionGo/contract-test.php. Verifique auth, grupo, dedupe, ACK, fallback, PN/LID (`POST /group/info`), distinção `Message` vs `SendMessage`, pré-reserva de ID outbound (`ANV...`) e feature flag V19 desligada por padrão; saída por intent e dry-run. Não alterar webhook existente.

Referências sob demanda: [EVOGO-CONTRACT-V6.md](../../../docs/EVOGO-CONTRACT-V6.md) · [EVOGO-BURSTS.md](../../../docs/EVOGO-BURSTS.md) · [WALL-PRESENTATIONS-V19.md](../../../docs/WALL-PRESENTATIONS-V19.md).
Registre evidência/bloqueio em VERIFY/STATUS; gate só com prova. Respeite AGENTS.md.
