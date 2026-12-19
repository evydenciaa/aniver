// Dicionário centralizado de rótulos em português claro para todo o painel administrativo.
// Atributos técnicos (data-state, data-s, data-testid) permanecem em inglês para CSS e testes.

export const ROLE_LABELS = {
  admin: 'Administrador',
  operator: 'Operador',
};

export const ACCESS_MODE_LABELS = {
  public_link: 'Aberto por link',
  private: 'Privado (só equipe)',
};

export const UPLOAD_STATE_LABELS = {
  selected: 'Na fila',
  uploading: 'Enviando',
  received: 'Recebido',
  processing: 'Processando',
  published: 'Publicado',
  failed: 'Falhou',
  canceled: 'Cancelado',
  deleted: 'Excluída',
};

export const MEDIA_STATUS_LABELS = {
  received: 'Recebida',
  downloading: 'Baixando',
  queued: 'Na fila',
  processing: 'Processando',
  retrying: 'Tentando novamente',
  ready: 'Publicada',
  failed: 'Falhou',
  quarantined: 'Bloqueada',
  deleted: 'Excluída',
};

export const ACTION_LABELS = {
  hide: 'Ocultar',
  restore: 'Restaurar',
  feature: 'Exclusiva do telão',
  unfeature: 'Voltar à galeria',
  approve: 'Aprovar',
  reprocess: 'Reprocessar',
  delete: 'Excluir permanentemente',
};

export const WALL_MODE_LABELS = {
  waiting: 'Boas-vindas',
  live: 'Ao vivo',
  ended: 'Encerrado',
};

export const WALL_HEALTH_LABELS = {
  online: 'Conectada',
  degraded: 'Sinal lento',
  offline: 'Desconectada',
};

export const WALL_COMMAND_LABELS = {
  pause: 'Pausar telão',
  resume: 'Continuar telão',
  skip: 'Avançar mídia',
  mode: 'Alterar modo',
  clear_cache: 'Limpar memória da TV',
  show_now: 'Exibir agora no telão',
};

export const WALL_COMMAND_STATUS_LABELS = {
  accepted: 'Enviado',
  acknowledged: 'Confirmado',
  failed: 'Falhou',
  expired: 'Expirado',
};

export const PRESENTATION_STATE_LABELS = {
  waiting_media: 'Aguardando foto',
  queued: 'Na fila',
  displaying: 'Em exibição',
  completed: 'Concluída',
  interrupted: 'Interrompida',
  expired: 'Expirada',
  cancelled: 'Cancelada',
};

export const PRESENTATION_REASON_LABELS = {
  admin_cancelled: 'Cancelada pelo operador',
  media_hidden: 'Foto vinculada foi ocultada',
  media_rejected: 'Foto vinculada foi rejeitada',
  media_deleted: 'Foto vinculada foi excluída',
  processing_failed: 'Falha ao processar a foto vinculada',
  ttl_expired: 'Tempo limite na fila expirado',
  expired_during_display: 'Expirou durante exibição',
  tv_reloaded_mid_playback: 'TV recarregou durante a exibição',
  operator_preempted: 'Substituída por intervenção do operador',
  operator_skipped: 'Pulada pelo operador',
  browser_closed: 'Navegador da TV fechado',
  media_unavailable: 'Mídia indisponível na TV',
  playback_failed: 'Falha ao exibir na TV',
  playback_interrupted: 'Exibição interrompida',
  playback_interrupted_timeout: 'TV não confirmou conclusão no prazo (não reexibida)',
};

export const PRESENTATION_KIND_LABELS = {
  text_notice: 'Aviso de texto',
  image_caption: 'Foto + legenda',
};

export const PRESENTATION_SOURCE_LABELS = {
  whatsapp: 'WhatsApp',
  admin: 'Painel',
};

export const PRESENTATION_ERROR_LABELS = {
  empty_text: 'Digite uma mensagem antes de enviar.',
  invalid_duration: 'A duração deve estar entre 1 e 120 segundos.',
  text_too_long: 'A mensagem ultrapassou o limite de caracteres permitido.',
  too_many_lines: 'A mensagem excedeu o limite máximo de 12 linhas.',
  invalid_utf8: 'Texto contém caracteres inválidos.',
  media_not_eligible: 'Selecione uma foto publicada e visível.',
  missing_media_id: 'Selecione uma foto publicada antes de enviar.',
};

export const QUEUE_LABELS = {
  inbound: 'Entrada WhatsApp',
  'manual-photo': 'Fotos da câmera',
  'whatsapp-photo': 'Fotos do WhatsApp',
  video: 'Vídeos',
  publish: 'Publicação',
  realtime: 'Tempo real',
  reconcile: 'Verificação',
  reaction: 'Reações WhatsApp',
};

export const WA_KIND_LABELS = {
  image: 'Foto',
  video: 'Vídeo',
  text: 'Mensagem de texto',
};

export const WA_INTENT_STATE_LABELS = {
  pending: 'Na fila',
  sending: 'Enviando',
  sent: 'Enviada',
  dry_run: 'Simulação',
  cancelled: 'Substituída',
  unknown: 'Status incerto',
  failed: 'Falhou',
};

export const AUDIT_LEVEL_LABELS = {
  info: 'Normal',
  warning: 'Alerta',
  error: 'Erro',
};

export const AUDIT_CATEGORY_LABELS = {
  editorial: 'Moderação',
  webhook: 'Recebimento WA',
  download: 'Download',
  processing: 'Processamento',
  publication: 'Publicação',
  realtime: 'Tempo real',
  whatsapp_outbound: 'Envio WA',
  upload: 'Envio câmera',
  auth: 'Acesso',
  reconciler: 'Verificação',
  branding: 'Identidade',
  presentation: 'Apresentações',
};

export const AUDIT_ACTION_LABELS = {
  'auth.login_ok': 'Login realizado',
  'auth.login_failed': 'Falha no login',
  'branding.updated': 'Identidade da festa atualizada',
  'editorial.hide': 'Mídia ocultada',
  'editorial.restore': 'Mídia restaurada',
  'editorial.feature': 'Mídia exclusiva do telão',
  'editorial.unfeature': 'Mídia retornou à galeria',
  'editorial.delete': 'Exclusão permanente solicitada',
  'editorial.purged': 'Arquivos removidos definitivamente',
  'editorial.purge_retry': 'Retentativa de limpeza física',
  'editorial.reprocess': 'Reprocessamento solicitado',
  'editorial.approve': 'Mídia aprovada',
  'editorial.conflict_409': 'Conflito de edição simultânea',
  'processing.succeeded': 'Mídia processada com sucesso',
  'processing.failed': 'Falha no processamento da mídia',
  'publication.published': 'Mídia publicada ao vivo',
  'realtime.dispatched': 'Atualização enviada às telas',
  'reconciler.recovered': 'Verificação automática executada',
  'upload.finalized': 'Arquivo da câmera recebido',
  'upload.failed': 'Falha no envio da câmera',
  'webhook.accepted': 'Mídia recebida do WhatsApp',
  'webhook.text_saved': 'Mensagem de texto recebida no WhatsApp',
  'webhook.ignored': 'Mensagem do WhatsApp ignorada',
  'webhook.auth_failed': 'Tentativa de webhook não autorizada',
  'whatsapp_outbound.sent': 'Reação ou resposta enviada no WhatsApp',
  'whatsapp_outbound.failed': 'Falha ao enviar no WhatsApp',
  'whatsapp_outbound.ambiguous': 'Envio WhatsApp com status incerto',
  'whatsapp_outbound.dry_run': 'Envio WhatsApp simulado',
  'download.succeeded': 'Download de mídia concluído',
  'download.failed': 'Falha no download de mídia',
  'presentation.created': 'Apresentação criada para o telão',
  'presentation.cancelled': 'Apresentação cancelada',
  'presentation.parse_rejected': 'Apresentação rejeitada na validação',
  'presentation.caption_parse_rejected': 'Legenda rejeitada na validação',
  'presentation.tv_started': 'Apresentação iniciada na TV oficial',
  'presentation.tv_completed': 'Apresentação concluída na TV oficial',
  'presentation.tv_skipped': 'Apresentação pulada na TV oficial',
  'presentation.tv_interrupted': 'Apresentação interrompida na TV oficial',
  'presentation.tv_failed': 'Falha ao exibir apresentação na TV',
  'presentation.interrupted': 'Apresentação encerrada como interrompida',
  'presentation.settings_updated': 'Configuração de apresentações atualizada',
  'presentation.whatsapp_identity_synced': 'Identidade WhatsApp sincronizada',
};

export const IGNORED_REASON_LABELS = {
  group: 'Outro grupo',
  instance: 'Outra instância',
  event: 'Evento não suportado',
  shape: 'Formato incompatível',
  own_or_unknown: 'Mensagem própria bloqueada',
  own_text: 'Texto do próprio celular',
  own_text_unauthorized_sender: 'Texto próprio de conta não autorizada',
  api_send_message_event: 'Evento de envio via API (SendMessage)',
  self_outbound_echo: 'Eco de resposta própria',
  restricted: 'Visualização única ou efêmera',
  restricted_or_control: 'Mensagem de controle ou reação',
  unavailable_message: 'Mídia indisponível no WhatsApp',
  history_source: 'Histórico antigo',
  key: 'Identificador inválido',
  unsupported: 'Tipo não suportado',
};

export const ERROR_CODE_LABELS = {
  unknown_color_profile: 'Perfil de cor não suportado (foto bloqueada por segurança)',
  processing_failed: 'Não foi possível processar esta mídia',
  invalid_format: 'Formato de arquivo inválido',
  file_too_large: 'Arquivo maior que o limite permitido',
  size_mismatch: 'Tamanho recebido diferente do arquivo original',
  quota_exceeded: 'Limite de armazenamento atingido',
  expired: 'Envio expirado antes de concluir',
};

export function labelOf(map, key, fallback = null) {
  if (key === null || key === undefined || key === '') return fallback ?? '—';
  const k = String(key);
  return map[k] ?? fallback ?? k;
}

export function formatBytesPt(bytes) {
  const n = Number(bytes) || 0;
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(2).replace('.', ',')} GB`;
  if (n >= 1024 ** 2) return `${(n / 1024 ** 2).toFixed(1).replace('.', ',')} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} B`;
}

export function formatDurationMsPt(ms) {
  if (ms === null || ms === undefined || Number.isNaN(Number(ms))) return '—';
  const n = Number(ms);
  if (n >= 60000) {
    const mins = Math.floor(n / 60000);
    const secs = Math.round((n % 60000) / 1000);
    return `${mins} min ${secs} s`;
  }
  if (n >= 1000) {
    return `${(n / 1000).toFixed(1).replace('.', ',')} s`;
  }
  return `${Math.round(n)} ms`;
}

export function formatAuditAction(category, action) {
  const key = `${category}.${action}`;
  if (AUDIT_ACTION_LABELS[key]) return AUDIT_ACTION_LABELS[key];
  return `${labelOf(AUDIT_CATEGORY_LABELS, category)} · ${action}`;
}

export function formatAuditContextPt(context) {
  if (!context || typeof context !== 'object') return '';
  const parts = [];
  if (context.width && context.height) parts.push(`${context.width}×${context.height}`);
  if (context.bytes) parts.push(formatBytesPt(context.bytes));
  if (context.reason) parts.push(`Motivo: ${labelOf(IGNORED_REASON_LABELS, context.reason)}`);
  if (context.source_kind) parts.push(context.source_kind === 'whatsapp' ? 'WhatsApp' : 'Câmera');
  if (context.queue_wait_ms !== undefined && context.queue_wait_ms !== null) {
    parts.push(`Fila: ${formatDurationMsPt(context.queue_wait_ms)}`);
  }
  if (context.error_code) parts.push(labelOf(ERROR_CODE_LABELS, context.error_code));
  if (context.username) parts.push(`Usuário: ${context.username}`);
  if (context.recovered_runs) parts.push(`Recuperados: ${context.recovered_runs}`);
  if (context.emoji) parts.push(`Emoji: ${context.emoji}`);
  if (context.published_sequence) parts.push(`Nº #${context.published_sequence}`);
  if (context.from_me === true) parts.push('Próprio celular');
  return parts.join(' · ');
}

