import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ACCESS_MODE_LABELS,
  AUDIT_LEVEL_LABELS,
  ERROR_CODE_LABELS,
  IGNORED_REASON_LABELS,
  MEDIA_STATUS_LABELS,
  QUEUE_LABELS,
  ROLE_LABELS,
  UPLOAD_STATE_LABELS,
  WA_INTENT_STATE_LABELS,
  WA_KIND_LABELS,
  WALL_COMMAND_LABELS,
  WALL_COMMAND_STATUS_LABELS,
  WALL_HEALTH_LABELS,
  WALL_MODE_LABELS,
  formatAuditAction,
  formatAuditContextPt,
  formatBytesPt,
  formatDurationMsPt,
  labelOf,
} from '../src/app/admin/pt-br-labels.js';

test('PT-BR dictionary translates all upload, media, role, access, queue, wall, and WhatsApp states', () => {
  assert.equal(labelOf(ROLE_LABELS, 'admin'), 'Administrador');
  assert.equal(labelOf(ROLE_LABELS, 'operator'), 'Operador');
  assert.equal(labelOf(ACCESS_MODE_LABELS, 'public_link'), 'Aberto por link');
  assert.equal(labelOf(ACCESS_MODE_LABELS, 'private'), 'Privado (só equipe)');

  assert.equal(labelOf(UPLOAD_STATE_LABELS, 'uploading'), 'Enviando');
  assert.equal(labelOf(UPLOAD_STATE_LABELS, 'received'), 'Recebido');
  assert.equal(labelOf(UPLOAD_STATE_LABELS, 'processing'), 'Processando');
  assert.equal(labelOf(UPLOAD_STATE_LABELS, 'published'), 'Publicado');
  assert.equal(labelOf(UPLOAD_STATE_LABELS, 'failed'), 'Falhou');

  assert.equal(labelOf(MEDIA_STATUS_LABELS, 'ready'), 'Publicada');
  assert.equal(labelOf(WALL_MODE_LABELS, 'live'), 'Ao vivo');
  assert.equal(labelOf(WALL_HEALTH_LABELS, 'online'), 'Conectada');
  assert.equal(labelOf(WALL_COMMAND_LABELS, 'skip'), 'Avançar mídia');
  assert.equal(labelOf(WALL_COMMAND_STATUS_LABELS, 'acknowledged'), 'Confirmado');

  assert.equal(labelOf(QUEUE_LABELS, 'manual-photo'), 'Fotos da câmera');
  assert.equal(labelOf(QUEUE_LABELS, 'whatsapp-photo'), 'Fotos do WhatsApp');
  assert.equal(labelOf(QUEUE_LABELS, 'reaction'), 'Reações WhatsApp');

  assert.equal(labelOf(WA_KIND_LABELS, 'image'), 'Foto');
  assert.equal(labelOf(WA_INTENT_STATE_LABELS, 'sent'), 'Enviada');
  assert.equal(labelOf(WA_INTENT_STATE_LABELS, 'dry_run'), 'Simulação');
  assert.equal(labelOf(AUDIT_LEVEL_LABELS, 'info'), 'Normal');
  assert.equal(labelOf(IGNORED_REASON_LABELS, 'group'), 'Outro grupo');
  assert.match(labelOf(ERROR_CODE_LABELS, 'unknown_color_profile'), /Perfil de cor/);
});

test('PT-BR formatters produce human-friendly bytes, durations, and audit summaries', () => {
  assert.equal(formatBytesPt(154.3 * 1024 * 1024), '154,3 MB');
  assert.equal(formatBytesPt(512 * 1024), '512 KB');
  assert.equal(formatBytesPt(2 * 1024 ** 3), '2,00 GB');

  assert.equal(formatDurationMsPt(250), '250 ms');
  assert.equal(formatDurationMsPt(5584), '5,6 s');
  assert.equal(formatDurationMsPt(125000), '2 min 5 s');
  assert.equal(formatDurationMsPt(null), '—');

  assert.equal(formatAuditAction('processing', 'succeeded'), 'Mídia processada com sucesso');
  assert.equal(formatAuditAction('editorial', 'conflict_409'), 'Conflito de edição simultânea');

  const ctx = formatAuditContextPt({
    width: 6000,
    height: 4000,
    source_kind: 'manual',
    queue_wait_ms: 1500,
  });
  assert.equal(ctx, '6000×4000 · Câmera · Fila: 1,5 s');
});
