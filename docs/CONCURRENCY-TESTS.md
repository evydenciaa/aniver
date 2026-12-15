# Matriz de concorrência V2
Entrega at-least-once com efeito idempotente, sem prometer exactly-once de rede. PostgreSQL/Redis isolados reais, fixtures sintéticas, barriers/failpoints e relógio controlado, não sleep.

| Cenário | Invariante |
| --- | --- |
| 20 webhooks iguais, 2 workers | 1 inbox, 1 mídia, 1 publicação, 1 intent de reação |
| Redis indisponível / ACK perdido após commit | inbox e intent duráveis, reconciliar |
| lease expira com worker antigo ativo | fencing CAS impede stale overwrite |
| kill após arquivo salvo antes de commit | recuperar/limpar órfão; parcial jamais público |
| kill entre commit e enqueue ou publish/broadcast | outbox/intents retomam sem perda |
| rollback / commits A/B concorrentes | change_sequence commit-ordered, sem buraco de rollback |
| WS 5,3,4,5 | buffer, delta desde watermark contíguo, merge id+version |
| snapshot concorrente com publish/hide | watermark consistente, tombstones |
| history atrasado após hide | não ressuscitar mídia |
| filtro A -> B -> A | epoch/AbortSignal, cache por filtro, ignorar resposta velha |
| 100 fotos/20 vídeos em rajada | medir p95 foto com e sem vídeo, backlog/CPU |
| reação timeout ambíguo | UNKNOWN/reconciliar, sem spam, publicação permanece |
| dois operadores salvam settings | CAS rejeita stale, draft preservado |
| skip duplicado/heartbeat atrasado | um efeito, ACK e sessão monotônicos |
| 300 clientes, 3.000 mídias, wall 8h | p50/p95/p99, memória, falhas, cache e jitter |

Metas iniciais não medidas: ACK p95 <=500ms após persistir; foto p95 <=5s em rede/workload favorável; publish->cliente p95 <=1s WS saudável. Vídeo separado por codec/tamanho. Limitar FFmpeg threads, concorrência e bytes; reservar inbound/publish/realtime, backpressure 429/503 se persistir impossível conforme provider. Nunca descartar histórico para priorizar novidade. k6 ou equivalente + Playwright; não testar contra WhatsApp real sem autorização.
