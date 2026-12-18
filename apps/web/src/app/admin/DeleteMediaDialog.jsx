import React, {useEffect, useRef, useState} from 'react';
import {AlertTriangle, Trash2} from 'lucide-react';
import {formatDuration, formatSaoPauloFull, getSenderDisplay} from './admin-media-store.js';

export function DeleteMediaDialog({media, busy, onClose, onConfirm}) {
  const dialog = useRef(null);
  const [confirmed, setConfirmed] = useState(false);
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => { if (node?.open) node.close(); };
  }, []);

  const isVideo = media.type === 'video';
  const previewSrc = isVideo ? media.poster : (media.variants?.thumb640?.src || media.src);
  const sender = getSenderDisplay(media);
  const durationLabel = isVideo ? formatDuration(media.durationMs) : null;
  const receivedLabel = formatSaoPauloFull(media.timestamps?.receivedAt || media.createdAt);

  return (
    <dialog ref={dialog} className="sheet adm-delete-dialog" data-testid="admin-delete-modal"
      aria-labelledby="adm-delete-title" onCancel={e => {e.preventDefault(); if(!busy)onClose();}}>
      <div className="sheet-inner">
        <h2 id="adm-delete-title"><AlertTriangle size={22}/> Excluir permanentemente?</h2>
        {previewSrc && (
          <img src={previewSrc} alt={isVideo ? 'Prévia do vídeo que será excluído' : 'Mídia que será excluída'} />
        )}
        <div className="adm-delete-meta">
          <strong>{media.originalFilename || sender}</strong>
          <span className="small muted">
            {isVideo ? `Vídeo${durationLabel ? ` · ${durationLabel}` : ''}` : 'Foto'} · {sender} · {receivedLabel}
          </span>
        </div>
        <p>A mídia sairá imediatamente da galeria e do telão. O arquivo original e todas as versões serão removidos do armazenamento ativo. Esta ação não pode ser desfeita.</p>
        <label className="adm-delete-check">
          <input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/>
          Entendo que a exclusão é permanente.
        </label>
        <div className="admin-row-wrap">
          <button type="button" className="mini-btn" autoFocus disabled={busy} onClick={onClose}>Cancelar</button>
          <button type="button" className="mini-btn adm-danger-btn" data-testid="confirm-delete"
            disabled={!confirmed||busy} onClick={onConfirm}><Trash2 size={16}/>{busy?'Excluindo…':'Excluir definitivamente'}</button>
        </div>
      </div>
    </dialog>
  );
}
