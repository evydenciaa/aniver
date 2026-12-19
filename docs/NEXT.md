# Próximos passos — Checklist Pré-Evento (Pós-V19.1 em Produção)

Leia [STATUS.md](STATUS.md), [VERIFY.md](VERIFY.md) e, quando precisar operar o sistema no evento, [ops/OPERATOR-RUNBOOK.md](ops/OPERATOR-RUNBOOK.md). Todas as entregas `F01–F10` e `V10–V19.1` (tag **`v1.0.0-v19.1`**, commit `33be757`) estão concluídas, aprovadas em CI Linux (`5/5`) e ativas em produção (`https://foto.etijucas.com.br/`, `12/12` containers saudáveis).

| Ordem | Pendência pré-evento (20/12/2026) | Prova de conclusão |
| --- | --- | --- |
| 1 | Rotacionar a senha inicial do usuário `admin` em produção | Login em `/admin` com nova credencial forte (`0600` fora do Git) |
| 2 | Conferir a fila ativa em `/admin` → `Telão e Festa` → `Apresentações`. O inventário histórico da V19.2 registrou os dois testes como expirados. | Fila ativa revisada antes da abertura e qualquer aviso de teste ainda ativo identificado antes de cancelar |
| 3 | Parear a TV física oficial (`/admin` → `Telão e Festa` → **Parear este dispositivo como TV oficial**) e testar em tela cheia (`1920×1080`, `F11`) | Heartbeat ativo no `/admin`, apresentação de texto (`5-Texto`) e foto+legenda marcando `Concluída`, mídias `Só telão` a cada `10` normais sem repetição, `Exibir agora` imediato e estabilidade contínua |
| 4 | Validação física em Android Chrome e iPhone Safari | Hero Royal Duo em arco, cards limpos sem rodapé, zoom/swipe no viewer, header sticky, dock inferior, ausência de mídias `Só telão` e legendas/avisos privados na galeria pública e datas corretas no Safari |
| 5 | Teste de lote da Canon EOS R6 Mark II (normal + 1 arquivo de teste `Só telão` descartável) + WhatsApp simultâneo | Confirmar processamento no `worker-photo-manual`, vídeo vertical `720×1280`, entrega imediata via `worker-realtime` e exclusão permanente apenas no arquivo de teste descartável |

## Regras de Manutenção em `main`
- Preservar `main` sempre verde (`5/5` no CI Linux), sem segredos, fotos reais, telefones/LIDs ou nomes/endereços pessoais no Git.
- Toda mudança em produção exige homologação prévia em `aniver-hml`, backup pré-rollout com `SHA256SUMS`, atualização por digest imutável GHCR (`--no-build`) e zero impacto nos serviços vizinhos da VPS.
- **Rollback**: ajustes exclusivos de frontend/gateway como `V19.1` têm rollback instantâneo restaurando apenas `ANIVER_GATEWAY_IMAGE` e `cpus` do backup `pre-v19.1-*` (zero migrations). Após qualquer exclusão permanente em produção (V18+), adotar correção **forward-fix** para o backend (evitar downgrade cego para binários V17 por causa dos tombstones).
- Comandos locais: `python3 scripts/verify-foundation.py`, `npm --prefix apps/web test`, `php apps/api/tests/Unit/EvolutionGo/contract-test.php` e `python3 scripts/verify-release.py --mode preview`.
