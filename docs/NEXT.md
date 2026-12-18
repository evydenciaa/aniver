# Próximos passos — Checklist Pré-Evento (Pós-V16)

Leia [STATUS.md](STATUS.md) e, quando precisar operar o sistema no evento, [ops/OPERATOR-RUNBOOK.md](ops/OPERATOR-RUNBOOK.md). Todas as entregas técnicas `F01–F10` e `V10–V16` estão concluídas, homologadas em CI Linux (`5/5`) e ativas em produção (`https://foto.etijucas.com.br/`).

| Ordem | Pendência pré-evento (20/12/2026) | Prova de conclusão |
| --- | --- | --- |
| 1 | Rotacionar a senha inicial do usuário `admin` em produção | Login em `/admin` com nova credencial forte (`0600` fora do Git) |
| 2 | Validação física em Android Chrome e iPhone Safari | Hero Royal Duo em arco, cards limpos sem rodapé, zoom/swipe no viewer, header sticky e dock inferior sem travamentos |
| 3 | Validação física na TV Full HD (`1920×1080`, `F11` / tela cheia) + soak contínuo | Contorno dourado ajustado em retratos/paisagens, coroa `★ Momento especial`, barra inferior simétrica, reconexão automática e estabilidade por 8h |
| 4 | Teste de lote amplo da Canon EOS R6 Mark II + 1 foto simultânea no WhatsApp | Confirmar ganho 2× no `worker-photo-manual` e publicação imediata do WhatsApp sem fila travada no `worker-photo-whatsapp` |

## Regras de Manutenção em `main`
- Preservar `main` sempre verde (`5/5` no CI Linux), sem segredos, fotos reais ou nomes/endereços pessoais no Git.
- Toda mudança em produção exige homologação prévia em `aniver-hml`, backup pré-rollout com `SHA256SUMS`, atualização por digest imutável GHCR (`--no-build`) e zero impacto nos serviços vizinhos da VPS.
- Comandos locais: `python3 scripts/verify-foundation.py`, `npm --prefix apps/web test`, `php apps/api/tests/Unit/EvolutionGo/contract-test.php` e `python3 scripts/verify-release.py --mode preview`.
