import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import Uppy from '@uppy/core';
import Tus from '@uppy/tus';
import {useVirtualizer} from '@tanstack/react-virtual';
import {Eye, EyeOff, Images, MonitorPlay, Pause, Play, RefreshCw, Upload, X} from 'lucide-react';
import {LIMITS, selectFiles} from '../../features/admin/upload/selection.js';
import {apiFetch} from '../api/client.js';
import {UPLOAD_STATE_LABELS, formatBytesPt, labelOf} from './pt-br-labels.js';
import '../../features/admin/upload/upload.css';

const BATCH_STORAGE_KEY = 'aniver_active_upload_batch_v1';
const CHUNK_SIZE = 8 * 1024 * 1024; // 8 MiB

export default function LiveBulkUpload({eventAutoPublish = false, onMediaMutated}) {
  const inputRef = useRef(null);
  const listRef = useRef(null);
  const uppyRef = useRef(null);
  const tokenMapRef = useRef(new Map()); // uppyFileId -> { uploadFileId, token, batchId }
  const batchIdRef = useRef(sessionStorage.getItem(BATCH_STORAGE_KEY) || '');

  const [batchId, setBatchId] = useState(() => sessionStorage.getItem(BATCH_STORAGE_KEY) || '');
  const [wallOnly, setWallOnly] = useState(false);
  const [rows, setRows] = useState([]);
  const [errors, setErrors] = useState([]);
  const [drag, setDrag] = useState(false);
  const [paused, setPaused] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [notice, setNotice] = useState('');
  const prevPublishedRef = useRef(0);
  const userToggledRef = useRef(false);
  const autoCollapseDoneRef = useRef(false);

  const refreshBatch = useCallback(async (id) => {
    const target = id || batchIdRef.current;
    if (!target) return;
    try {
      const res = await apiFetch(`/api/admin/uploads/batches/${encodeURIComponent(target)}`);
      const serverFiles = res.files ?? [];
      setRows((prev) => {
        const byId = new Map(prev.map((r) => [r.id, r]));
        const merged = [];
        for (const sf of serverFiles) {
          const local = byId.get(sf.id);
          merged.push({
            id: sf.id,
            client_file_id: sf.client_file_id,
            name: sf.name,
            kind: sf.kind,
            declared_bytes: sf.declared_bytes,
            received_bytes: Math.max(Number(sf.received_bytes) || 0, Number(local?.received_bytes) || 0),
            state: sf.state,
            media_id: sf.media_id || null,
            wall_only: Boolean(sf.wall_only || sf.featured),
            hidden: Boolean(sf.hidden),
            featured: Boolean(sf.featured),
            editorial_revision: Number(sf.editorial_revision) || 0,
            thumb_url: sf.thumb_url || null,
            error_message: sf.error_message || null,
            uppy_id: local?.uppy_id || null,
          });
          byId.delete(sf.id);
        }
        return [...merged, ...byId.values()];
      });
    } catch (e) {
      if (e?.status === 404) {
        sessionStorage.removeItem(BATCH_STORAGE_KEY);
        batchIdRef.current = '';
        setBatchId('');
      }
    }
  }, []);

  // Initialize headless Uppy + Tus instance once
  useEffect(() => {
    const uppy = new Uppy({
      autoProceed: false,
      allowMultipleUploadBatches: true,
      restrictions: {
        maxNumberOfFiles: LIMITS.count,
      },
    });

    uppy.use(Tus, {
      endpoint: '/api/admin/uploads/tus',
      chunkSize: CHUNK_SIZE,
      limit: 4,
      withCredentials: true,
      retryDelays: [0, 1000, 3000, 5000, 10000],
      removeFingerprintOnSuccess: true,
      storeFingerprintForResuming: true,
      onBeforeRequest: (req) => {
        // Guard against duplicate XHR.setRequestHeader() calls, which concatenate values as "tok, tok"
        if (req.getHeader?.('X-Aniver-Upload-Token')) return;
        const url = req.getURL?.() || '';
        for (const meta of tokenMapRef.current.values()) {
          if (meta.token && url.includes(meta.uploadFileId)) {
            req.setHeader('X-Aniver-Upload-Token', meta.token);
            break;
          }
        }
      },
      headers: (file) => {
        const info = tokenMapRef.current.get(file.id);
        return info?.token ? {'X-Aniver-Upload-Token': info.token} : {};
      },
    });

    uppy.on('upload-progress', (file, progress) => {
      if (!file) return;
      const info = tokenMapRef.current.get(file.id);
      if (!info) return;
      setRows((prev) =>
        prev.map((r) =>
          r.id === info.uploadFileId
            ? {
                ...r,
                state: ['published', 'processing', 'received'].includes(r.state) ? r.state : 'uploading',
                received_bytes: Number(progress.bytesUploaded) || r.received_bytes,
              }
            : r
        )
      );
    });

    uppy.on('upload-success', (file) => {
      if (!file) return;
      const info = tokenMapRef.current.get(file.id);
      if (info) {
        setRows((prev) =>
          prev.map((r) =>
            r.id === info.uploadFileId && !['published', 'processing'].includes(r.state)
              ? {...r, state: 'received', received_bytes: r.declared_bytes}
              : r
          )
        );
      }
      void refreshBatch(info?.batchId);
    });

    uppy.on('upload-error', (file, error) => {
      if (!file) return;
      const info = tokenMapRef.current.get(file.id);
      if (info) {
        setRows((prev) =>
          prev.map((r) =>
            r.id === info.uploadFileId
              ? {...r, state: 'failed', error_message: error?.message || 'Falha no envio'}
              : r
          )
        );
      }
    });

    uppyRef.current = uppy;
    return () => {
      uppy.destroy();
      uppyRef.current = null;
    };
  }, [refreshBatch]);

  // Recover existing batch manifest after reload
  useEffect(() => {
    if (batchId) void refreshBatch(batchId);
  }, [batchId, refreshBatch]);

  // Poll durable server states while any file is active (uploading/received/processing)
  useEffect(() => {
    if (!batchId) return;
    const hasPending = rows.some((r) => ['selected', 'uploading', 'received', 'processing'].includes(r.state));
    if (!hasPending) return;
    const id = setInterval(() => {
      void refreshBatch(batchId);
    }, 1500);
    return () => clearInterval(id);
  }, [batchId, rows, refreshBatch]);

  // Warn before closing tab during active upload
  useEffect(() => {
    const hasUploading = rows.some((r) => r.state === 'uploading');
    if (!hasUploading) return;
    const onBeforeUnload = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [rows]);

  const ensureBatch = useCallback(async () => {
    if (batchIdRef.current) return batchIdRef.current;
    const res = await apiFetch('/api/admin/uploads/batches', {
      method: 'POST',
      body: {operation_id: crypto.randomUUID(), policy: 'auto_publish', wall_only: wallOnly},
    });
    const id = res.batch.id;
    batchIdRef.current = id;
    sessionStorage.setItem(BATCH_STORAGE_KEY, id);
    setBatchId(id);
    return id;
  }, [wallOnly]);

  const handleFiles = useCallback(async (fileList) => {
    const incoming = Array.from(fileList ?? []);
    if (!incoming.length) return;

    const remaining = Math.max(0, LIMITS.count - rows.filter((r) => r.state !== 'canceled').length);
    const {accepted, rejected} = selectFiles(incoming, remaining);
    if (rejected.length) {
      setErrors(rejected.map((r) => `${r.file.name}: ${r.reason}`));
    } else {
      setErrors([]);
    }
    if (!accepted.length) return;

    setNotice('');
    try {
      const activeBatchId = await ensureBatch();

      // Match re-selected files (for resume after refresh) by name + size against unfinished rows
      const unfinishedByKey = new Map();
      for (const r of rows) {
        if (['selected', 'uploading', 'failed'].includes(r.state)) {
          unfinishedByKey.set(`${r.name}::${r.declared_bytes}`, r.client_file_id);
        }
      }

      const payloadFiles = accepted.map(({file, kind}) => {
        const matchKey = `${file.name}::${file.size}`;
        const reusedClientId = unfinishedByKey.get(matchKey);
        return {
          client_file_id: reusedClientId || crypto.randomUUID(),
          name: file.name,
          kind,
          mime: file.type || (kind === 'video' ? 'video/mp4' : 'image/jpeg'),
          bytes: file.size,
          wall_only: wallOnly,
        };
      });

      const reg = await apiFetch(`/api/admin/uploads/batches/${encodeURIComponent(activeBatchId)}/files`, {
        method: 'POST',
        body: {files: payloadFiles},
      });

      if (reg.rejected?.length) {
        setErrors((prev) => [...prev, ...reg.rejected.map((x) => `${x.client_file_id}: ${x.code}`)]);
      }

      const byClientId = new Map(payloadFiles.map((p, i) => [p.client_file_id, {file: accepted[i].file, kind: accepted[i].kind, name: p.name}]));
      const uppy = uppyRef.current;

      const addedRows = [];
      for (const item of reg.accepted ?? []) {
        const src = byClientId.get(item.client_file_id);
        if (!src || !uppy) continue;

        let uppyId = null;
        if (!['received', 'processing', 'published'].includes(item.state)) {
          uppyId = uppy.addFile({
            name: src.name,
            type: src.file.type || (src.kind === 'video' ? 'video/mp4' : 'image/jpeg'),
            data: src.file,
            meta: {
              batch_id: activeBatchId,
              upload_file_id: item.id,
              upload_token: item.upload_token,
              filename: src.name,
            },
          });
          tokenMapRef.current.set(uppyId, {
            uploadFileId: item.id,
            token: item.upload_token,
            batchId: activeBatchId,
          });
        }

        addedRows.push({
          id: item.id,
          client_file_id: item.client_file_id,
          name: src.name,
          kind: src.kind,
          declared_bytes: item.declared_bytes,
          received_bytes: item.received_bytes || 0,
          state: item.state === 'selected' ? 'uploading' : item.state,
          media_id: null,
          wall_only: Boolean(item.wall_only ?? wallOnly),
          hidden: false,
          featured: Boolean(item.wall_only ?? wallOnly),
          editorial_revision: 0,
          thumb_url: null,
          error_message: null,
          uppy_id: uppyId,
        });
      }

      setRows((prev) => {
        const map = new Map(prev.map((r) => [r.id, r]));
        for (const r of addedRows) map.set(r.id, r);
        return [...map.values()];
      });
      userToggledRef.current = false;
      autoCollapseDoneRef.current = false;
      setExpanded(true);

      if (uppy && addedRows.some((r) => r.uppy_id)) {
        void uppy.upload();
      }
    } catch (e) {
      setNotice(e?.code === 'quota_exceeded' ? 'Cota de armazenamento do evento atingida (429).' : (e?.message || 'Erro ao iniciar envio.'));
    }
  }, [ensureBatch, rows, wallOnly]);

  const mutateRowMedia = useCallback(async (row, action) => {
    if (!row.media_id) return;
    try {
      const res = await apiFetch(`/api/admin/media/${encodeURIComponent(row.media_id)}/${action}`, {
        method: 'POST',
        headers: {'Idempotency-Key': crypto.randomUUID()},
        body: {expected_revision: row.editorial_revision},
      });
      setRows((prev) =>
        prev.map((r) =>
          r.id === row.id
            ? {...r, hidden: Boolean(res.hidden), featured: Boolean(res.featured), editorial_revision: Number(res.revision) || r.editorial_revision}
            : r
        )
      );
      onMediaMutated?.();
    } catch (e) {
      setNotice(e?.message || 'Erro ao moderar mídia.');
      void refreshBatch();
    }
  }, [onMediaMutated, refreshBatch]);

  const cancelRow = useCallback(async (row) => {
    try {
      if (row.uppy_id && uppyRef.current) {
        try { uppyRef.current.removeFile(row.uppy_id); } catch {}
      }
      await apiFetch(`/api/admin/uploads/files/${encodeURIComponent(row.id)}`, {method: 'DELETE'});
      setRows((prev) => prev.map((r) => (r.id === row.id ? {...r, state: 'canceled'} : r)));
    } catch (e) {
      setNotice(e?.message || 'Não foi possível cancelar.');
    }
  }, []);

  const retryRow = useCallback((row) => {
    if (row.uppy_id && uppyRef.current) {
      setRows((prev) => prev.map((r) => (r.id === row.id ? {...r, state: 'uploading', error_message: null} : r)));
      void uppyRef.current.retryUpload(row.uppy_id);
    } else {
      setNotice('Reselecione o arquivo para retomar do ponto salvo no servidor.');
    }
  }, []);

  const togglePause = () => {
    const uppy = uppyRef.current;
    if (!uppy) return;
    if (paused) {
      uppy.resumeAll();
      setPaused(false);
    } else {
      uppy.pauseAll();
      setPaused(true);
    }
  };

  const startNewBatch = () => {
    sessionStorage.removeItem(BATCH_STORAGE_KEY);
    batchIdRef.current = '';
    setBatchId('');
    setRows([]);
    setErrors([]);
    setNotice('');
    setExpanded(false);
    userToggledRef.current = false;
    autoCollapseDoneRef.current = false;
  };

  const totals = useMemo(() => {
    let totalBytes = 0;
    let uploadedBytes = 0;
    let published = 0;
    let failed = 0;
    let active = 0;
    for (const r of rows) {
      if (r.state === 'canceled') continue;
      totalBytes += Number(r.declared_bytes) || 0;
      uploadedBytes += Math.min(Number(r.declared_bytes) || 0, Number(r.received_bytes) || 0);
      if (r.state === 'published') published += 1;
      if (r.state === 'failed') failed += 1;
      if (['selected', 'uploading', 'received', 'processing'].includes(r.state)) active += 1;
    }
    return {count: rows.length, totalBytes, uploadedBytes, published, failed, active};
  }, [rows]);

  useEffect(() => {
    if (totals.published > prevPublishedRef.current) {
      onMediaMutated?.();
    }
    prevPublishedRef.current = totals.published;
  }, [totals.published, onMediaMutated]);

  // Auto-collapse large completed camera batches (>= 5 files) once 100% published without errors
  useEffect(() => {
    if (
      rows.length >= 5
      && totals.active === 0
      && totals.failed === 0
      && totals.published === totals.count
      && !userToggledRef.current
      && !autoCollapseDoneRef.current
    ) {
      const t = setTimeout(() => {
        autoCollapseDoneRef.current = true;
        setExpanded(false);
      }, 3000);
      return () => clearTimeout(t);
    }
  }, [rows.length, totals.active, totals.failed, totals.published, totals.count]);

  const showDetails = expanded || drag || errors.length > 0;

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => listRef.current,
    estimateSize: () => 64,
    overscan: 6,
  });

  return (
    <section
      className={'bulk-upload adm-upload-bar' + (showDetails ? ' is-expanded' : ' is-compact') + (drag ? ' is-dragging' : '')}
      data-testid="admin-upload"
      aria-label="Upload profissional em lote"
      onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setDrag(false); }}
      onDrop={(e) => { e.preventDefault(); setDrag(false); setExpanded(true); void handleFiles(e.dataTransfer.files); }}
    >
      <div className="adm-upload-strip">
        <button
          type="button"
          className="adm-upload-trigger"
          onClick={() => inputRef.current?.click()}
        >
          <Upload size={16} />
          <span>
            <strong>Enviar fotos ou vídeos</strong>
            <small className="muted">
              {wallOnly
                ? ' · Destino: Só telão (inserções programadas — fora da galeria)'
                : ' · Arraste aqui ou clique (até 500 arquivos · galeria e telão)'}
            </small>
          </span>
        </button>

        <div className="admin-row-wrap">
          <div className="adm-upload-dest" role="group" aria-label="Destino do envio manual">
            <button
              type="button"
              className={'mini-btn' + (!wallOnly ? ' gold' : '')}
              data-testid="upload-dest-normal"
              aria-pressed={!wallOnly}
              onClick={() => setWallOnly(false)}
              title="Publicação normal na galeria mobile e no rodízio do telão"
            >
              <Images size={13} /> Galeria e telão
            </button>
            <button
              type="button"
              className={'mini-btn' + (wallOnly ? ' gold' : '')}
              data-testid="upload-dest-wall-only"
              aria-pressed={wallOnly}
              onClick={() => setWallOnly(true)}
              title="Exclusiva do telão — entra apenas nas inserções programadas em tela cheia"
            >
              <MonitorPlay size={13} /> Só telão
            </button>
          </div>
          {rows.length > 0 && (
            <>
              <span className="state-pill" data-s={totals.active > 0 ? 'processing' : totals.failed > 0 ? 'failed' : 'published'}>
                {totals.published}/{totals.count} publicados · {formatBytesPt(totals.totalBytes)}
              </span>
              {totals.active > 0 && (
                <button type="button" className="mini-btn" onClick={togglePause}>
                  {paused ? <Play size={13} /> : <Pause size={13} />} {paused ? 'Retomar' : 'Pausar'}
                </button>
              )}
              <button type="button" className="mini-btn" onClick={startNewBatch}>Limpar lote</button>
            </>
          )}
          <button
            type="button"
            className="mini-btn"
            data-testid="upload-toggle-expand"
            onClick={() => {
              userToggledRef.current = true;
              setExpanded((v) => !v);
            }}
            aria-expanded={showDetails}
          >
            {showDetails ? 'Compactar' : (rows.length > 0 ? 'Ver fila' : 'Detalhes')}
          </button>
        </div>
      </div>

      <input
        ref={inputRef}
        type="file"
        hidden
        multiple
        accept=".jpg,.jpeg,.png,.webp,.mp4,.mov"
        onChange={(e) => { setExpanded(true); void handleFiles(e.target.files); e.target.value = ''; }}
      />

      {showDetails && rows.length === 0 && (
        <button
          type="button"
          className={'bulk-drop adm-upload-drop-compact ' + (drag ? 'is-dragging' : '')}
          onClick={() => inputRef.current?.click()}
        >
          <Upload size={20} />
          <strong>Solte fotos da câmera (24MP, JPG, PNG, MP4, MOV)</strong>
          <small>Envio retomável em partes de 8 MB · publicação automática imediata</small>
        </button>
      )}

      {showDetails && rows.length > 0 && (
        <>
          <div className="bulk-summary">
            <strong>
              {totals.published}/{totals.count} publicados · {formatBytesPt(totals.uploadedBytes)} / {formatBytesPt(totals.totalBytes)}
            </strong>
            {totals.failed > 0 && <span className="state-pill" data-s="failed">{totals.failed} falha(s)</span>}
          </div>
          <progress
            className="live-upload-progress"
            max={Math.max(1, totals.totalBytes)}
            value={totals.uploadedBytes}
          />
          <div ref={listRef} className="upload-list-scroll">
            <div style={{height: virtualizer.getTotalSize(), position: 'relative'}}>
              {virtualizer.getVirtualItems().map((vRow) => {
                const row = rows[vRow.index];
                const pct = row.declared_bytes > 0 ? Math.min(100, Math.round((row.received_bytes / row.declared_bytes) * 100)) : 0;
                return (
                  <div
                    key={row.id}
                    data-index={vRow.index}
                    ref={virtualizer.measureElement}
                    className="upload-row"
                    data-testid="upload-file-state"
                    data-state={row.state}
                    data-media-id={row.media_id || ''}
                    style={{
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      width: '100%',
                      transform: `translateY(${vRow.start}px)`,
                    }}
                  >
                    {row.thumb_url ? (
                      <img className="upload-row-thumb" src={row.thumb_url} alt="" loading="lazy" />
                    ) : (
                      <div className="upload-row-thumb" />
                    )}
                    <div className="upload-row-meta">
                      <strong>{row.name}</strong>
                      <div className="admin-row-wrap">
                        <span className="state-pill" data-s={row.state}>{labelOf(UPLOAD_STATE_LABELS, row.state)}</span>
                        {(row.wall_only || row.featured) && row.state !== 'deleted' && (
                          <span className="state-pill is-wall-only" data-testid="upload-row-wall-only">
                            <MonitorPlay size={11} /> Só telão
                          </span>
                        )}
                        <span className="muted">{pct}% · {formatBytesPt(row.declared_bytes)}</span>
                        {row.error_message && <span className="muted">{row.error_message}</span>}
                      </div>
                    </div>
                    <div className="upload-row-actions">
                      {row.state === 'published' && row.media_id && !row.hidden && (
                        <button type="button" className="mini-btn" data-testid="hide-media" onClick={() => void mutateRowMedia(row, 'hide')}>
                          <EyeOff size={13} /> Ocultar
                        </button>
                      )}
                      {row.state === 'published' && row.media_id && row.hidden && (
                        <button type="button" className="mini-btn gold" data-testid="restore-media" onClick={() => void mutateRowMedia(row, 'restore')}>
                          <Eye size={13} /> Restaurar
                        </button>
                      )}
                      {row.state === 'failed' && (
                        <button type="button" className="mini-btn" onClick={() => retryRow(row)}>
                          <RefreshCw size={13} /> Tentar
                        </button>
                      )}
                      {['selected', 'uploading', 'failed'].includes(row.state) && (
                        <button type="button" className="mini-btn" aria-label={`Cancelar ${row.name}`} onClick={() => void cancelRow(row)}>
                          <X size={13} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}

      {errors.length > 0 && (
        <details open className="bulk-errors">
          <summary>{errors.length} arquivo(s) recusado(s)</summary>
          <ul>{errors.map((e, i) => <li key={i}>{e}</li>)}</ul>
        </details>
      )}
      {notice && <p role="status" className="small muted">{notice}</p>}
    </section>
  );
}
