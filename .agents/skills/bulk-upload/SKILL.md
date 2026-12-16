---
name: bulk-upload
description: "Implementa upload massivo manual de JPEGs de câmera e vídeos: drag/drop, retomada, fila, progresso, quotas e publicação segura."
---
# bulk-upload
Leia [BULK-UPLOAD](../../../docs/BULK-UPLOAD.md) antes de alterar upload. Acione media-pipeline para processamento e live-sync para publicação; não duplicar engines. Confira PLAN, STATUS, CODE-MAP e AGENTS.
1. U01 painel/adapter; preview local claramente rotulado. Nenhum original em base64 ou preview de lote full-res.
2. U02 transporte autenticado por arquivo, retomada e quota. U03 spool/finalize idempotente e source neutra; reusar filas existentes.
3. U04 status server-side, moderação e publicação individual. Testar falha parcial, 500 JPEG grandes, vídeo >100 MB, rajada WhatsApp, recuperação e limites em ambiente autorizado.
Não tratar upload concluído como publicação. Não enviar reação WhatsApp para source manual. Não assumir dependências/versões, não fazer carga/deploy na VPS sem gate.
Registre testes e bloqueios em VERIFY/STATUS/PLAN. Referências: [PIPELINE](../../../docs/PIPELINE.md) · [DATABASE-MODEL](../../../docs/DATABASE-MODEL.md).
