---
name: media-pipeline
description: Implementar e auditar ingestão, concorrência, filas de fotos/vídeos, FFmpeg, storage e retries.
---
# media-pipeline

Leia docs/PIPELINE.md. Comece com constraints e testes de corrida em PostgreSQL, locks/leases e idempotência. Crie filas separadas, limites, streaming e variantes verificadas. Teste crash após registro e recuperação, saturação de vídeos e arquivos inválidos. Registre latências e recursos, não exponha originais.
