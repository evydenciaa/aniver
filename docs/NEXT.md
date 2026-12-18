# Próximos passos — Checklist Pré-Evento (Pós-V17 Homologado)

Leia [STATUS.md](STATUS.md), [VERIFY.md](VERIFY.md) e, quando precisar operar o sistema no evento, [ops/OPERATOR-RUNBOOK.md](ops/OPERATOR-RUNBOOK.md). A produção (`https://foto.etijucas.com.br/`) segue operando na V16 até autorização explícita; o pacote de confiabilidade V17 (`fix/reliability-hardening-v17`, PR #2) está aprovado em CI Linux (`5/5`) e homologado em `aniver-hml` com recomendação **`GO`**.

| Ordem | Pendência pré-evento (20/12/2026) | Prova de conclusão |
| --- | --- | --- |
| 0 | **Autorizar e promover V17 (PR #2) para `aniver-prod`** | Merge PR #2, backup `SHA256SUMS` em `/srv/backups/aniver-prod/`, `compose.prod.yaml` calibrado + digests imutáveis V17 via `up -d --no-build --remove-orphans` (`worker-realtime` + `worker-whatsapp`, `12/12` containers) e smoke HTTPS estrito |
| 1 | Rotacionar a senha inicial do usuário `admin` em produção | Login em `/admin` com nova credencial forte (`0600` fora do Git) |
| 2 | Validação física em Android Chrome e iPhone Safari | Hero Royal Duo em arco, cards limpos sem rodapé, zoom/swipe no viewer, header sticky, dock inferior e datas corretas no Safari |
| 3 | Validação física na TV Full HD (`1920×1080`, `F11` / tela cheia) + soak contínuo | Contorno dourado ajustado em retratos/paisagens, coroa `★ Momento especial`, comando `Exibir agora`, recuperação de reload/heartbeat e estabilidade por 8h |
| 4 | Teste de lote amplo da Canon EOS R6 Mark II + 1 foto/vídeo vertical simultâneos no WhatsApp | Confirmar processamento Canon no `worker-photo-manual`, vídeo vertical `720×1280` e entrega imediata do telão via `worker-realtime` sem bloqueio por reações WhatsApp |

## Regras de Manutenção em `main`
- Preservar `main` sempre verde (`5/5` no CI Linux), sem segredos, fotos reais ou nomes/endereços pessoais no Git.
- Toda mudança em produção exige homologação prévia em `aniver-hml`, backup pré-rollout com `SHA256SUMS`, atualização por digest imutável GHCR (`--no-build`) e zero impacto nos serviços vizinhos da VPS.
- Comandos locais: `python3 scripts/verify-foundation.py`, `npm --prefix apps/web test`, `php apps/api/tests/Unit/EvolutionGo/contract-test.php` e `python3 scripts/verify-release.py --mode preview`.
