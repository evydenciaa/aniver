import React, {useEffect, useRef, useState} from 'react';
import {AlertTriangle, Trash2} from 'lucide-react';
import {getSenderDisplay} from './admin-media-store.js';

export function DeleteMediaDialog({media, busy, onClose, onConfirm}) {
  const dialog = useRef(null);
  const [confirmed, setConfirmed] = useState(false);
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => { if (node?.open) node.close(); };
  }, []);
  return (
    <dialog ref={dialog} className="sheet adm-delete-dialog" data-testid="admin-delete-modal"
      aria-labelledby="adm-delete-title" onCancel={e => {e.preventDefault(); if(!busy)onClose();}}>
      <div className="sheet-inner">
        <h2 id="adm-delete-title"><AlertTriangle size={22}/> Excluir permanentemente?</h2>
        {(media.poster || media.src) && media.type==='image' && <img src={media.src} alt="Mídia que será excluída"/>}
        {media.type==='video' && media.poster && <img src={media.poster} alt="Prévia do vídeo que será excluído"/>}
        <strong>{media.originalFilename || getSenderDisplay(media)}</strong>
        <p>A mídia sairá da galeria e do telão. O original e todas as versões serão excluídos do armazenamento ativo. Esta ação não pode ser desfeita.</p>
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
