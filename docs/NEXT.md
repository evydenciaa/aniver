# Próximos passos — Checklist Pré-Evento (V17 em Produção / V18 Pronta na PR #3)

Leia [STATUS.md](STATUS.md), [VERIFY.md](VERIFY.md) e, quando precisar operar o sistema no evento, [ops/OPERATOR-RUNBOOK.md](ops/OPERATOR-RUNBOOK.md). A **V17** (`v1.0.0-v17`) está ativa em produção (`https://foto.etijucas.com.br/`, `12/12` containers saudáveis) e a **V18** (PR #3, `feat/v18-wall-exclusive-permanent-delete`) está auditada, com CI Linux `5/5` verde e homologada em `aniver-hml` aguardando autorização expressa de merge/deploy.

| Ordem | Pendência pré-evento (20/12/2026) | Prova de conclusão |
| --- | --- | --- |
| 1 | Autorizar merge da PR #3 e rollout controlado da V18 em `aniver-prod` | Backup `pre-v18-*` + `SHA256SUMS`, pull por digest imutável, `migrate --force` (`000009` + `000010`), `feature_interval = 10` e smoke HTTPS estrito sem impactar vizinhos |
| 2 | Rotacionar a senha inicial do usuário `admin` em produção | Login em `/admin` com nova credencial forte (`0600` fora do Git) |
| 3 | Validação física em Android Chrome e iPhone Safari | Hero Royal Duo em arco, cards limpos sem rodapé, zoom/swipe no viewer, header sticky, dock inferior, ausência dos 2 vídeos `Só telão` na galeria pública e datas corretas no Safari |
| 4 | Validação física na TV Full HD (`1920×1080`, `F11` / tela cheia) + soak contínuo | Contorno dourado ajustado em fotos normais, transição limpa para os **2 vídeos `Só telão`** em tela cheia sem bordas/legendas a cada 10 mídias normais (alternando sem repetição), `Exibir agora`, recuperação de reload/heartbeat e estabilidade por 8h |
| 5 | Teste de lote da Canon EOS R6 Mark II (normal + 1 arquivo de teste `Só telão` descartável) + WhatsApp simultâneo | Confirmar processamento no `worker-photo-manual`, vídeo vertical `720×1280`, entrega imediata via `worker-realtime` e validação da exclusão permanente apenas no arquivo de teste descartável |

## Regras de Manutenção em `main`
- Preservar `main` sempre verde (`5/5` no CI Linux), sem segredos, fotos reais ou nomes/endereços pessoais no Git.
- Toda mudança em produção exige homologação prévia em `aniver-hml`, backup pré-rollout com `SHA256SUMS`, atualização por digest imutável GHCR (`--no-build`) e zero impacto nos serviços vizinhos da VPS.
- Após qualquer exclusão permanente em produção na V18, adotar correção **forward-fix** (evitar downgrade cego para binários V17 por causa dos tombstones).
- Comandos locais: `python3 scripts/verify-foundation.py`, `npm --prefix apps/web test`, `php apps/api/tests/Unit/EvolutionGo/contract-test.php` e `python3 scripts/verify-release.py --mode preview`.
