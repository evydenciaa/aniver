# Ingestão e filas

## Estado
received -> queued -> downloading -> processing -> validating -> ready -> published. retrying/failed/hidden/rejected. Guardas CAS por etapa e lease com fencing token para impedir worker expirado sobrescrever resultado recente. Reconciliação encontra inbox e etapas sem job/lease vencido, reenvia com chave idempotente. Nunca marcar processed antes de garantir próxima etapa durável.

## Filas propostas
inbound: 1-2; photo-download: 2; photo-process: 2; video-download: 1; video-process: 1; publish: 1; realtime: 1; reaction: 1. Números iniciais para teste, ajustar ao host. Isolar CPU/IO e limitar threads FFmpeg, memória, backlog e bytes; webhook não processa mídia síncrona. Redis timeout < retry_after; lease superior à duração máxima ou renovado; backoff com jitter e DLQ/failed_jobs. Não bloquear fotos com vídeos.

## Idempotência
UNIQUE(provider, instance_id, group_id, message_id) na inbox; UNIQUE(inbound_id) na mídia; UNIQUE(media_id, variant_key, version) nas variantes; UNIQUE(media_id, stage, generation) para intent de job. IDs não nulos e normalizados. Lock por mídia + constraints; retry só reanuda etapa pendente. Hash SHA-256 para detectar arquivos iguais sem apagar mensagens legitimamente distintas. Não usar perceptual hash para excluir automaticamente.

## Storage
Download streaming com tamanho/tempo limitados para temporário exclusivo; fsync quando necessário, rename atômico no mesmo filesystem ou upload versionado e confirmação; verificar checksum/mime real, nunca expor incompleto. Paths derivados de IDs internos, sem nomes de usuário. Originais privados; variantes thumb 320/640, feed960, gallery até 1600 no lado longo, wall contain 1920×1080 sem upscale (perfil CAMERA-FULLHD.md); EXIF orientation e remover GPS/metadados da versão pública. Vídeo: FFprobe, remux se compatível, senão H.264/AAC MP4 faststart, poster, limites e Range. Preferir 720p para reduzir custo; política de duração configurável; preservar original permitido. Nunca servir original automaticamente ao feed. Política de conteúdo automática com quarentena de risco e ocultação manual, consentimento dos convidados. Publicar somente variantes obrigatórias válidas.

## Operação
Tabela de execução por etapa: attempts, started_at, finished_at, lease, error_code, timings. Métricas fila/idade do job, throughput, memória/disco, tempo de chegada até published. Evitar logs de URL assinada ou corpo bruto. Retenção e export autorizados; limpeza de temporários e órfãos com dry-run.


## V2 — concorrência
Inbox e intent inicial no mesmo commit; ACK após persistência. Fencing no CAS de finalização de cada etapa, arquivos versionados por generation e ponteiro confirmado; worker antigo não sobrescreve novo. Reconciliar etapas faltantes, limitar threads FFmpeg, medir p95 foto sob saturação vídeo; preservar capacidade inbound/publish. Não publicar parcial. Ver CONCURRENCY-TESTS.md.
