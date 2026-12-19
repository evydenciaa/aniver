import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Activity, ArrowUp, CheckSquare, ChevronRight, Eye, EyeOff, Images, LogOut, Monitor, RefreshCw, Search, MonitorPlay, Tv, Undo2, X} from 'lucide-react';
import {apiFetch, setCsrfToken} from '../api/client.js';
import LiveBulkUpload from '../admin/LiveBulkUpload.jsx';
import {AdminBrandingPanel} from '../admin/AdminBrandingPanel.jsx';
import {AdminMediaGrid} from '../admin/AdminMediaGrid.jsx';
import {DeleteMediaDialog} from '../admin/DeleteMediaDialog.jsx';
import {AdminMediaModal} from '../admin/AdminMediaModal.jsx';
import {AdminOpsPanel} from '../admin/AdminOpsPanel.jsx';
import {AdminPresentationsPanel} from '../admin/AdminPresentationsPanel.jsx';
import {AdminStatusStrip} from '../admin/AdminStatusStrip.jsx';
import {AdminWallPanel} from '../admin/AdminWallPanel.jsx';
import {applyEditorialReceipt, mergeAdminItems, replaceAdminItem} from '../admin/admin-media-store.js';
import {ACCESS_MODE_LABELS, ACTION_LABELS, ROLE_LABELS, WALL_COMMAND_LABELS, labelOf} from '../admin/pt-br-labels.js';
import {connectRealtime} from '../store/media-store.js';

const PAGE_SIZE = 48;

function LoginView({onAuthenticated}) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await apiFetch('/api/auth/login', {
        method: 'POST',
        body: {username, password},
      });
      if (res.csrf_token) setCsrfToken(res.csrf_token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err?.status === 401 ? 'Usuário ou senha inválidos.' : 'Erro ao autenticar.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-shell" data-theme="royal-duo">
      <form className="auth-card" onSubmit={submit}>
        <span className="eyebrow">ANIVER · PAINEL OPERACIONAL</span>
        <h1>Acesso restrito</h1>
        <label className="auth-field">
          <span>Operador</span>
          <input
            type="text"
            autoComplete="username"
            required
            data-testid="login-user"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
        </label>
        <label className="auth-field">
          <span>Senha</span>
          <input
            type="password"
            autoComplete="current-password"
            required
            data-testid="login-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {error && <div className="auth-error" role="alert">{error}</div>}
        <button type="submit" className="action gold" data-testid="login-submit" disabled={busy}>
          {busy ? 'Entrando…' : 'Entrar no painel'}
        </button>
      </form>
    </main>
  );
}

export default function AdminPage() {
  const [user, setUser] = useState(null);
  const [checking, setChecking] = useState(true);
  const [section, setSection] = useState('media'); // media | wall | ops

  // Media moderation filters & keyset pagination
  const [tab, setTab] = useState('all');
  const [sourceFilter, setSourceFilter] = useState('all');
  const [kind, setKind] = useState('all');
  const [searchDraft, setSearchDraft] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  const [items, setItems] = useState([]);
  const [pendingNew, setPendingNew] = useState([]);
  const [hasMore, setHasMore] = useState(false);
  const [nextCursorId, setNextCursorId] = useState(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [pendingIds, setPendingIds] = useState(() => new Set());
  const [confirmedMap, setConfirmedMap] = useState(() => new Map());
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const deletedIdsRef = useRef(new Set());
  const [modalState, setModalState] = useState(null); // { id, mode }

  // Operational & section-specific states
  const [diag, setDiag] = useState(null);
  const [wallSnap, setWallSnap] = useState(null);
  const [presentationsData, setPresentationsData] = useState(null);
  const [presStateFilter, setPresStateFilter] = useState('active');
  const [branding, setBranding] = useState(null);
  const [waMessages, setWaMessages] = useState([]);
  const [waIntents, setWaIntents] = useState([]);
  const [waSettings, setWaSettings] = useState(null);
  const [waStatus, setWaStatus] = useState(null);
  const [waKindFilter, setWaKindFilter] = useState('all');
  const [auditLogs, setAuditLogs] = useState([]);
  const [auditSummary, setAuditSummary] = useState(null);
  const [auditLevel, setAuditLevel] = useState('all');
  const [auditCategory, setAuditCategory] = useState('all');
  const [auditQuery, setAuditQuery] = useState('');
  const [replyDrafts, setReplyDrafts] = useState({});
  const [autoReplyDraft, setAutoReplyDraft] = useState('');

  // Toast with optional Undo (restore) action
  const [toast, setToast] = useState(null); // { message, undoMediaId?, undoRevision? }

  const scrollRef = useRef(null);
  const queryGenRef = useRef(0);
  const mediaAbortRef = useRef(null);
  const pollInFlightRef = useRef(false);
  const pendingIdsRef = useRef(new Set());
  const confirmTimersRef = useRef(new Map());
  const itemsRef = useRef([]);
  const sectionRef = useRef(section);
  const syncMediaIncrementalRef = useRef(null);
  const loadDiagnosticsRef = useRef(null);
  const loadPresentationsRef = useRef(null);
  const requeueAttemptsRef = useRef(new Map());
  const toastTimerRef = useRef(null);

  itemsRef.current = items;
  sectionRef.current = section;

  useEffect(() => {
    apiFetch('/api/auth/me')
      .then((res) => setUser(res.user))
      .catch(() => setUser(null))
      .finally(() => setChecking(false));
  }, []);

  // Debounce admin search input to avoid overlapping queries on every keystroke
  useEffect(() => {
    const id = setTimeout(() => setSearchQuery(searchDraft.trim()), 260);
    return () => clearTimeout(id);
  }, [searchDraft]);

  const showToast = useCallback((message, undo = null, durationMs = 3800) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({message, undo});
    toastTimerRef.current = setTimeout(() => setToast(null), durationMs);
  }, []);

  const buildMediaUrl = useCallback(({cursorId = 0, sinceId = 0} = {}) => {
    const qs = new URLSearchParams({
      tab,
      type: kind,
      source: sourceFilter,
      limit: String(PAGE_SIZE),
    });
    if (searchQuery) qs.set('q', searchQuery);
    if (cursorId > 0) qs.set('cursor_id', String(cursorId));
    if (sinceId > 0) qs.set('since_id', String(sinceId));
    return `/api/admin/media?${qs.toString()}`;
  }, [tab, kind, sourceFilter, searchQuery]);

  const loadDiagnostics = useCallback(async (signal) => {
    if (!user) return;
    try {
      const d = await apiFetch('/api/admin/diagnostics', {signal});
      setDiag(d);
    } catch (e) {
      if (e?.status === 401) setUser(null);
    }
  }, [user]);

  // Initial / filter-change query with AbortController + generation token
  const loadMediaInitial = useCallback(async () => {
    if (!user) return;
    queryGenRef.current += 1;
    const gen = queryGenRef.current;
    mediaAbortRef.current?.abort();
    const ac = new AbortController();
    mediaAbortRef.current = ac;

    try {
      const res = await apiFetch(buildMediaUrl(), {signal: ac.signal});
      if (gen !== queryGenRef.current) return;
      for (const id of res.deleted_ids ?? []) deletedIdsRef.current.add(id);
      setItems((prev) => mergeAdminItems(prev, (res.items ?? []).filter(x=>!deletedIdsRef.current.has(x.id)), 'replace'));
      setPendingNew([]);
      setHasMore(Boolean(res.has_more));
      setNextCursorId(res.next_cursor_id ?? null);
    } catch (e) {
      if (e?.name === 'AbortError') return;
      if (e?.status === 401) setUser(null);
    }
  }, [user, buildMediaUrl]);

  // Non-overlapping incremental refresh preserving scroll, selection, and older pages
  const syncMediaIncremental = useCallback(async () => {
    if (!user || pollInFlightRef.current) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;

    const gen = queryGenRef.current;
    pollInFlightRef.current = true;
    try {
      const res = await apiFetch(buildMediaUrl());
      if (gen !== queryGenRef.current) return;
      const deletedBatch = res.deleted_ids ?? [];
      if (deletedBatch.length > 0) {
        for (const id of deletedBatch) deletedIdsRef.current.add(id);
        setModalState((cur) => (cur && deletedIdsRef.current.has(cur.id) ? null : cur));
        setSelectedIds((prev) => {
          let changed = false;
          const next = new Set(prev);
          for (const id of deletedBatch) {
            if (next.delete(id)) changed = true;
          }
          return changed ? next : prev;
        });
      }
      setItems(prev=>prev.filter(x=>!deletedIdsRef.current.has(x.id)));
      setPendingNew(prev=>prev.filter(x=>!deletedIdsRef.current.has(x.id)));
      const incoming = (res.items ?? []).filter(x=>!deletedIdsRef.current.has(x.id));
      const current = itemsRef.current;
      const currentIds = new Set(current.map((x) => x.id));
      const brandNew = incoming.filter((x) => !currentIds.has(x.id));
      const updatesOnly = incoming.filter((x) => currentIds.has(x.id));
      const scrolledDown = (scrollRef.current?.scrollTop ?? 0) > 80;

      if (scrolledDown && current.length > 0 && brandNew.length > 0) {
        // Preserve scroll position pixel-exact: update already-loaded items in place, buffer brand-new arrivals
        if (updatesOnly.length > 0) {
          setItems((prev) => mergeAdminItems(prev, updatesOnly, 'prepend'));
        }
        setPendingNew((prev) => mergeAdminItems(prev, brandNew, 'prepend'));
      } else {
        setItems((prev) => {
          if (prev.length === 0) return mergeAdminItems(prev, incoming, 'replace');
          return mergeAdminItems(prev, incoming, 'prepend');
        });
        if (current.length === 0) {
          setHasMore(Boolean(res.has_more));
          setNextCursorId(res.next_cursor_id ?? null);
        }
      }
    } catch (e) {
      if (e?.status === 401) setUser(null);
    } finally {
      pollInFlightRef.current = false;
    }
  }, [user, buildMediaUrl]);

  const revealPendingNew = useCallback(() => {
    if (pendingNew.length === 0) return;
    setItems((prev) => mergeAdminItems(prev, pendingNew.filter(x=>!deletedIdsRef.current.has(x.id)), 'prepend'));
    setPendingNew([]);
    scrollRef.current?.scrollTo({top: 0, behavior: 'smooth'});
  }, [pendingNew]);

  const loadMoreMedia = useCallback(async () => {
    if (!user || !hasMore || !nextCursorId || loadingMore) return;
    const gen = queryGenRef.current;
    setLoadingMore(true);
    try {
      const res = await apiFetch(buildMediaUrl({cursorId: nextCursorId}));
      if (gen !== queryGenRef.current) return;
      for (const id of res.deleted_ids ?? []) deletedIdsRef.current.add(id);
      setItems((prev) => mergeAdminItems(prev.filter(x=>!deletedIdsRef.current.has(x.id)), (res.items ?? []).filter(x=>!deletedIdsRef.current.has(x.id)), 'append'));
      setHasMore(Boolean(res.has_more));
      setNextCursorId(res.next_cursor_id ?? null);
    } catch (e) {
      if (e?.status === 401) setUser(null);
    } finally {
      if (gen === queryGenRef.current) setLoadingMore(false);
    }
  }, [user, hasMore, nextCursorId, loadingMore, buildMediaUrl]);

  const loadWallSnapshot = useCallback(async (signal) => {
    if (!user) return;
    try {
      const w = await apiFetch('/api/admin/wall/snapshot', {signal});
      setWallSnap(w);
    } catch (e) {
      if (e?.status === 401) setUser(null);
    }
  }, [user]);

  const loadPresentations = useCallback(async (signal) => {
    if (!user) return;
    try {
      const res = await apiFetch(`/api/admin/wall/presentations?state=${encodeURIComponent(presStateFilter)}&limit=60`, {signal});
      setPresentationsData(res);
    } catch (e) {
      if (e?.status === 401) setUser(null);
    }
  }, [user, presStateFilter]);

  const loadBranding = useCallback(async (signal) => {
    if (!user) return;
    try {
      const res = await apiFetch('/api/admin/event/branding', {signal});
      if (res?.branding) setBranding(res.branding);
    } catch {}
  }, [user]);

  const loadWhatsApp = useCallback(async (freshStatus = false) => {
    if (!user) return;
    try {
      const [msgRes, intRes, stRes] = await Promise.all([
        apiFetch(`/api/admin/whatsapp/messages?limit=40&kind=${encodeURIComponent(waKindFilter)}`),
        apiFetch('/api/admin/whatsapp/intents?limit=40'),
        apiFetch(`/api/admin/whatsapp/status${freshStatus ? '?fresh=1' : ''}`),
      ]);
      setWaMessages(msgRes.messages ?? []);
      if (msgRes.settings) {
        setWaSettings(msgRes.settings);
        setAutoReplyDraft((prev) => prev || msgRes.settings.auto_reply_text_template || '');
      }
      setWaIntents(intRes.intents ?? []);
      setWaStatus(stRes);
    } catch {}
  }, [user, waKindFilter]);

  const loadAuditLogs = useCallback(async () => {
    if (!user) return;
    try {
      const qs = new URLSearchParams({limit: '60'});
      if (auditLevel !== 'all') qs.set('level', auditLevel);
      if (auditCategory !== 'all') qs.set('category', auditCategory);
      if (auditQuery.trim()) qs.set('q', auditQuery.trim());
      const res = await apiFetch(`/api/admin/audit-logs?${qs.toString()}`);
      setAuditLogs(res.logs ?? []);
      setAuditSummary(res.summary ?? null);
    } catch {}
  }, [user, auditLevel, auditCategory, auditQuery]);

  // Keep latest callbacks in refs so the persistent realtime socket does not reconnect on filter changes
  syncMediaIncrementalRef.current = syncMediaIncremental;
  loadDiagnosticsRef.current = loadDiagnostics;
  loadPresentationsRef.current = loadPresentations;

  // Realtime multi-panel synchronization (immediate removal on permanent deletion + live editorial refresh)
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    let disconnect = () => {};
    let syncDebounce = null;
    const ac = new AbortController();

    apiFetch('/api/public/manifest', {signal: ac.signal})
      .then((manifest) => {
        if (cancelled) return;
        const rt = manifest?.realtime;
        if (!rt?.key || !rt?.channel) return;
        disconnect = connectRealtime({
          key: rt.key,
          channel: rt.channel,
          onMediaChange(delta) {
            const pubId = delta?.public_id;
            if (!pubId) return;
            if (delta.operation === 'remove' && delta.deleted === true) {
              deletedIdsRef.current.add(pubId);
              setItems((prev) => prev.filter((x) => x.id !== pubId));
              setPendingNew((prev) => prev.filter((x) => x.id !== pubId));
              setSelectedIds((prev) => {
                if (!prev.has(pubId)) return prev;
                const next = new Set(prev);
                next.delete(pubId);
                return next;
              });
              setModalState((cur) => {
                if (cur?.id === pubId) {
                  showToast('Esta mídia foi excluída permanentemente em outro painel.');
                  return null;
                }
                return cur;
              });
              void loadDiagnosticsRef.current?.();
              return;
            }
            if (!pendingIdsRef.current.has(pubId)) {
              clearTimeout(syncDebounce);
              syncDebounce = setTimeout(() => {
                if (sectionRef.current === 'media') {
                  void syncMediaIncrementalRef.current?.();
                }
                void loadDiagnosticsRef.current?.();
              }, 250);
            }
          },
          onWallPresentations() {
            if (sectionRef.current === 'wall') {
              void loadPresentationsRef.current?.();
            }
          },
        });
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      ac.abort();
      clearTimeout(syncDebounce);
      disconnect();
    };
  }, [user, showToast]);

  // Lightweight diagnostics polling (always active for top status strip, pauses on hidden tab)
  useEffect(() => {
    if (!user) return;
    const ac = new AbortController();
    void loadDiagnostics(ac.signal);
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') void loadDiagnostics();
    }, 6000);
    return () => {
      ac.abort();
      clearInterval(id);
    };
  }, [user, loadDiagnostics]);

  // Section-scoped: Media gallery
  useEffect(() => {
    if (!user || section !== 'media') return;
    void loadMediaInitial();
    const id = setInterval(() => void syncMediaIncremental(), 5000);
    return () => {
      mediaAbortRef.current?.abort();
      clearInterval(id);
    };
  }, [user, section, loadMediaInitial, syncMediaIncremental]);

  // Section-scoped: Wall remote, Interactive Presentations & Event branding
  useEffect(() => {
    if (!user || section !== 'wall') return;
    const ac = new AbortController();
    void loadWallSnapshot(ac.signal);
    void loadPresentations(ac.signal);
    void loadBranding(ac.signal);
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadWallSnapshot();
        void loadPresentations();
      }
    }, 5000);
    return () => {
      ac.abort();
      clearInterval(id);
    };
  }, [user, section, loadWallSnapshot, loadPresentations, loadBranding]);

  // Section-scoped: WhatsApp & Audit Ops
  useEffect(() => {
    if (!user || section !== 'ops') return;
    void loadWhatsApp(false);
    void loadAuditLogs();
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadWhatsApp(false);
        void loadAuditLogs();
      }
    }, 6000);
    return () => clearInterval(id);
  }, [user, section, loadWhatsApp, loadAuditLogs]);

  const refreshSingleMedia = useCallback(async (publicId) => {
    try {
      const res = await apiFetch(`/api/admin/media/${encodeURIComponent(publicId)}`);
      if (res?.item && !deletedIdsRef.current.has(publicId)) {
        setItems((prev) => replaceAdminItem(prev, res.item, tab));
      }
    } catch (e) { if(e?.status===404) { deletedIdsRef.current.add(publicId); setItems(prev=>prev.filter(x=>x.id!==publicId)); setPendingNew(prev=>prev.filter(x=>x.id!==publicId)); } }
  }, [tab]);

  const markConfirmed = useCallback((mediaId, revision, publicVersion, action) => {
    const prevTimer = confirmTimersRef.current.get(mediaId);
    if (prevTimer) clearTimeout(prevTimer);
    setConfirmedMap((prev) => {
      const next = new Map(prev);
      next.set(mediaId, {
        revision: Number(revision) || 0,
        publicVersion: Number(publicVersion) || 0,
        action,
      });
      return next;
    });
    const t = setTimeout(() => {
      confirmTimersRef.current.delete(mediaId);
      setConfirmedMap((prev) => {
        if (!prev.has(mediaId)) return prev;
        const next = new Map(prev);
        next.delete(mediaId);
        return next;
      });
    }, 4500);
    confirmTimersRef.current.set(mediaId, t);
  }, []);

  // Quick 1-click moderation with per-media double-click lock, CAS receipt, visual version confirmation, 409 recovery, and Undo toast
  const handleMediaAction = useCallback(async (media, action, overrideRevision = null) => {
    const id = typeof media === 'string' ? media : media?.id;
    if (!id || pendingIdsRef.current.has(id)) return;

    const currentItem = typeof media === 'object' && media !== null
      ? media
      : itemsRef.current.find((x) => x.id === id);
    const expectedRev = overrideRevision !== null
      ? overrideRevision
      : (currentItem?.editorialRevision ?? 0);

    pendingIdsRef.current.add(id);
    setPendingIds(new Set(pendingIdsRef.current));

    try {
      const receipt = await apiFetch(`/api/admin/media/${encodeURIComponent(id)}${action==='delete'?'':'/'+action}`, {
        method: action==='delete'?'DELETE':'POST',
        headers: {'Idempotency-Key': crypto.randomUUID()},
        body: {expected_revision: expectedRev, ...(action==='delete'?{confirm:true}:{})},
      });

      if (action==='delete') {
        deletedIdsRef.current.add(id);
        setPendingNew(prev=>prev.filter(x=>x.id!==id));
        setSelectedIds(prev=>{const next=new Set(prev);next.delete(id);return next;});
        setModalState(null);
      }
      setItems((prev) => applyEditorialReceipt(prev, receipt, tab));
      markConfirmed(id, receipt.revision, receipt.public_version, action);
      void loadDiagnostics();

      const verTag = `rev #${receipt.revision}`;
      if (action === 'delete') {
        showToast('Mídia excluída da galeria e do telão. Limpeza permanente agendada.');
      } else if (action === 'hide') {
        showToast(
          `Mídia ocultada da galeria e do telão (${verTag}).`,
          {mediaId: id, revision: Number(receipt.revision)},
          6000
        );
      } else if (action === 'restore') {
        showToast(receipt.featured ? `Mídia restaurada exclusivamente no telão (${verTag}).` : `Mídia restaurada na galeria e no telão (${verTag}).`);
      } else if (action === 'feature') {
        showToast(`Mídia exclusiva do telão (${verTag}).`);
      } else if (action === 'unfeature') {
        showToast(`Mídia retornou à galeria (${verTag}).`);
      } else if (action === 'reprocess') {
        showToast(`Reprocessamento solicitado (${verTag}).`);
      } else {
        showToast(`Ação "${labelOf(ACTION_LABELS, action)}" aplicada (${verTag}).`);
      }
    } catch (e) {
      if(e?.code==='media_busy_delete'){
        showToast('A mídia ainda está em processamento. Aguarde antes de excluir.');
      } else if (e?.status === 404) {
        deletedIdsRef.current.add(id);
        setItems((prev) => prev.filter((x) => x.id !== id));
        setPendingNew((prev) => prev.filter((x) => x.id !== id));
        setSelectedIds((prev) => {
          if (!prev.has(id)) return prev;
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
        setModalState((cur) => (cur?.id === id ? null : cur));
        void loadDiagnostics();
        showToast('Esta mídia já foi excluída permanentemente.');
      } else if (e?.status === 409) {
        showToast('Outro operador alterou esta mídia; card sincronizado.');
        await refreshSingleMedia(id);
      } else if (e?.status === 401) {
        setUser(null);
      } else if (!e?.status) {
        showToast('Falha de rede ao moderar mídia. Atualizando o estado do servidor.');
        await refreshSingleMedia(id);
      } else {
        showToast('Não foi possível confirmar a ação. Atualizando o estado do servidor.');
        await refreshSingleMedia(id);
      }
    } finally {
      pendingIdsRef.current.delete(id);
      setPendingIds(new Set(pendingIdsRef.current));
    }
  }, [tab, loadDiagnostics, markConfirmed, refreshSingleMedia, showToast]);

  const handleUndoHide = useCallback(() => {
    const u = toast?.undo;
    if (!u?.mediaId) return;
    setToast(null);
    void handleMediaAction(u.mediaId, 'restore', u.revision);
  }, [toast, handleMediaAction]);

  const toggleSelectId = useCallback((id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else if (next.size < 50) next.add(id);
      return next;
    });
  }, []);

  const clearSelection = useCallback(() => {
    setSelectedIds(new Set());
    setSelectMode(false);
  }, []);

  const handleBulkAction = useCallback(async (action) => {
    const ids = [...selectedIds];
    if (ids.length === 0 || bulkBusy) return;
    if (action === 'hide' && ids.length > 1) {
      if (!window.confirm(`Ocultar ${ids.length} mídias selecionadas da galeria e do telão?`)) return;
    }
    setBulkBusy(true);
    try {
      const res = await apiFetch('/api/admin/media/bulk', {
        method: 'POST',
        headers: {'Idempotency-Key': crypto.randomUUID()},
        body: {media_ids: ids, action},
      });
      const receipts = res.succeeded ?? [];
      if (receipts.length > 0) {
        setItems((prev) => {
          let next = prev;
          for (const r of receipts) {
            next = applyEditorialReceipt(next, r, tab);
          }
          return next;
        });
        for (const r of receipts) {
          markConfirmed(r.media_id, r.revision, r.public_version, action);
        }
        void loadDiagnostics();
      }
      const failCount = (res.failed ?? []).length;
      showToast(
        failCount > 0
          ? `${receipts.length} mídia(s) atualizada(s) (${labelOf(ACTION_LABELS, action)}); ${failCount} falha(s).`
          : `${receipts.length} mídia(s) atualizada(s): ${labelOf(ACTION_LABELS, action)}.`
      );
      setSelectedIds(new Set());
      setSelectMode(false);
    } catch (e) {
      if (e?.status === 401) setUser(null);
      else showToast('Falha ao executar ação em lote.');
    } finally {
      setBulkBusy(false);
    }
  }, [selectedIds, bulkBusy, tab, loadDiagnostics, markConfirmed, showToast]);

  const handleShowOnWall = useCallback(async (media) => {
    const id = media?.id;
    if (!id || pendingIdsRef.current.has(id)) return;
    pendingIdsRef.current.add(id);
    setPendingIds(new Set(pendingIdsRef.current));
    try {
      await apiFetch('/api/admin/wall/commands', {
        method: 'POST',
        body: {
          command_id: crypto.randomUUID(),
          player_id: 'tv-main',
          action: 'show_now',
          payload: {media_id: id},
        },
      });
      const wallMode = diag?.wall?.mode;
      showToast(
        wallMode && wallMode !== 'live'
          ? 'Comando enviado, mas o telão está fora do modo "Reproduzir" (altere em Telão e Festa).'
          : 'Exibindo agora no telão.'
      );
      if (section === 'wall') void loadWallSnapshot();
    } catch (e) {
      showToast(e?.status === 422 ? 'Apenas mídias publicadas e visíveis podem ser enviadas ao telão.' : (e?.message || 'Falha ao enviar para o telão.'));
    } finally {
      pendingIdsRef.current.delete(id);
      setPendingIds(new Set(pendingIdsRef.current));
    }
  }, [diag?.wall?.mode, section, loadWallSnapshot, showToast]);

  const handleWhatsAppReact = async (inboxId, emoji) => {
    try {
      const res = await apiFetch('/api/admin/whatsapp/react', {
        method: 'POST',
        headers: {'Idempotency-Key': crypto.randomUUID()},
        body: {inbox_id: inboxId, emoji},
      });
      showToast(res.dry_run
        ? `Reação ${emoji} registrada em modo simulação.`
        : `Reação ${emoji} colocada na fila de envio.`);
      if (section === 'ops') void loadWhatsApp(false);
      void loadDiagnostics();
    } catch (e) {
      showToast(e?.message || 'Falha ao enviar reação.');
    }
  };

  const handleWhatsAppReply = async (inboxId, text) => {
    if (!text) return;
    try {
      const res = await apiFetch('/api/admin/whatsapp/reply', {
        method: 'POST',
        headers: {'Idempotency-Key': crypto.randomUUID()},
        body: {inbox_id: inboxId, text},
      });
      showToast(res.dry_run
        ? 'Resposta registrada em modo simulação.'
        : 'Resposta colocada na fila de envio.');
      setReplyDrafts((prev) => ({...prev, [inboxId]: ''}));
      if (section === 'ops') void loadWhatsApp(false);
    } catch (e) {
      showToast(e?.message || 'Falha ao enviar resposta.');
    }
  };

  const saveWhatsAppSettings = async (patch) => {
    try {
      const res = await apiFetch('/api/admin/whatsapp/settings', {method: 'PATCH', body: patch});
      if (res.settings) setWaSettings(res.settings);
      showToast('Configurações de emojis WhatsApp salvas.');
      void loadDiagnostics();
    } catch (e) {
      showToast(e?.status === 403 ? 'Somente administradores podem alterar regras de emojis.' : (e?.message || 'Erro ao salvar.'));
    }
  };

  const saveBranding = async (payload) => {
    try {
      const res = await apiFetch('/api/admin/event/branding', {method: 'PATCH', body: payload});
      if (res?.branding) setBranding(res.branding);
      showToast('Identidade da festa atualizada na galeria e no telão!');
    } catch (e) {
      showToast(e?.status === 403 ? 'Somente administradores podem editar a identidade.' : (e?.message || 'Erro ao salvar identidade.'));
    }
  };

  const toggleAccessMode = async () => {
    const next = diag?.event?.access_mode === 'public_link' ? 'private' : 'public_link';
    const nextLabel = labelOf(ACCESS_MODE_LABELS, next);
    if (!window.confirm(`Alterar acesso da galeria e do telão para "${nextLabel}"?`)) return;
    try {
      await apiFetch('/api/admin/event/settings', {method: 'PATCH', body: {access_mode: next}});
      showToast(`Acesso alterado para ${nextLabel}.`);
      void loadDiagnostics();
    } catch (e) {
      showToast(e?.message || 'Erro ao alterar acesso.');
    }
  };

  const triggerReconcile = async () => {
    try {
      const res = await apiFetch('/api/admin/ops/reconcile', {method: 'POST'});
      const s = res.stats || {};
      showToast(`Verificação concluída: ${s.recovered_runs ?? 0} recuperados, ${s.published_stragglers ?? 0} publicados, ${s.dispatched_outbox ?? 0} avisos ao vivo e ${s.dispatched_reactions ?? 0} reações.`);
      void loadDiagnostics();
      if (section === 'ops') {
        void loadWhatsApp(false);
        void loadAuditLogs();
      }
    } catch (e) {
      showToast(e?.message || 'Erro ao verificar filas.');
    }
  };

  const patchWall = async (patch) => {
    try {
      const rev = wallSnap?.desired?.revision;
      await apiFetch('/api/admin/wall/settings', {method: 'PATCH', body: {expected_revision: rev, ...patch}});
      showToast('Configuração do telão atualizada.');
      void loadWallSnapshot();
      void loadDiagnostics();
    } catch (e) {
      showToast(e?.status === 409 ? 'Outro operador atualizou o telão; recarregando.' : (e?.message || 'Erro ao atualizar telão.'));
      void loadWallSnapshot();
    }
  };

  const sendWallCmd = async (action, playerId = 'tv-main') => {
    if (action === 'clear_cache' && !window.confirm('Limpar a memória local de mídia da TV oficial?')) return;
    try {
      await apiFetch('/api/admin/wall/commands', {
        method: 'POST',
        body: {command_id: crypto.randomUUID(), player_id: playerId, action},
      });
      showToast(`Comando "${labelOf(WALL_COMMAND_LABELS, action)}" enviado.`);
      void loadWallSnapshot();
    } catch (e) {
      showToast(e?.message || 'Falha ao enviar comando.');
    }
  };

  const pairThisDeviceAsWall = async () => {
    try {
      const res = await apiFetch('/api/wall/pair', {
        method: 'POST',
        body: {wall_id: 'main', player_id: 'tv-main'},
      });
      localStorage.setItem('aniver_wall_session_v1', JSON.stringify(res));
      showToast('Dispositivo pareado como TV oficial! Abra /tela neste navegador.');
      void loadWallSnapshot();
      void loadDiagnostics();
    } catch (e) {
      showToast(e?.message || 'Falha no pareamento.');
    }
  };

  const createPresentation = async (payload) => {
    try {
      await apiFetch('/api/admin/wall/presentations', {
        method: 'POST',
        headers: {'Idempotency-Key': crypto.randomUUID()},
        body: payload,
      });
      const wallMode = diag?.wall?.mode;
      showToast(
        wallMode && wallMode !== 'live'
          ? 'Apresentação salva, mas o telão está fora do modo "Reproduzir".'
          : payload.display_mode === 'show_now'
            ? 'Apresentação na fila para exibição imediata pela TV oficial.'
            : 'Apresentação colocada na fila para a próxima transição.'
      );
      void loadPresentations();
      return true;
    } catch (e) {
      showToast(e?.status === 422 ? 'Verifique o texto, a duração (1–120 s) ou a foto selecionada.' : (e?.message || 'Erro ao criar apresentação.'));
      return false;
    }
  };

  const cancelPresentation = async (item) => {
    try {
      await apiFetch(`/api/admin/wall/presentations/${encodeURIComponent(item.id)}/cancel`, {
        method: 'POST',
        body: {expected_revision: item.revision},
      });
      showToast('Apresentação cancelada.');
      void loadPresentations();
    } catch (e) {
      showToast(e?.status === 409 ? 'Apresentação atualizada por outro operador; recarregando.' : (e?.message || 'Erro ao cancelar apresentação.'));
      void loadPresentations();
    }
  };

  const requeuePresentation = async (item, displayMode = 'next_transition') => {
    const target = `${item.id}:${displayMode}`;
    const attempts = requeueAttemptsRef.current;
    const previous = attempts.get(target);
    if (previous?.sending) return;
    const attempt = {key: previous?.key ?? crypto.randomUUID(), sending: true};
    attempts.set(target, attempt);
    try {
      await apiFetch(`/api/admin/wall/presentations/${encodeURIComponent(item.id)}/requeue`, {
        method: 'POST',
        headers: {'Idempotency-Key': attempt.key},
        body: {display_mode: displayMode},
      });
      attempts.delete(target);
      showToast(displayMode === 'show_now' ? 'Apresentação reenviada para exibição imediata pela TV oficial.' : 'Apresentação reenviada para a próxima transição.');
      void loadPresentations();
    } catch (e) {
      if (e?.status >= 400 && e.status < 500) attempts.delete(target);
      else attempt.sending = false;
      showToast(e?.status === 422 ? 'A foto desta apresentação não está mais visível/elegível.' : (e?.message || 'Erro ao reexibir apresentação.'));
    }
  };

  const savePresentationSettings = async (patch) => {
    try {
      const res = await apiFetch('/api/admin/wall/presentations/settings', {
        method: 'PATCH',
        body: patch,
      });
      if (res?.settings) {
        setPresentationsData((prev) => prev ? {...prev, settings: res.settings} : prev);
      }
      showToast('Configuração de apresentações WhatsApp salva.');
      return true;
    } catch (e) {
      showToast(e?.status === 403 ? 'Somente administradores podem alterar essa configuração.' : (e?.message || 'Erro ao salvar configuração.'));
      return false;
    }
  };

  const syncPresentationIdentity = async () => {
    try {
      const res = await apiFetch('/api/admin/wall/presentations/sync-whatsapp-identity', {method: 'POST'});
      if (res?.settings) {
        setPresentationsData((prev) => prev ? {...prev, settings: res.settings} : prev);
      }
      showToast(
        (res?.resolved_count ?? 0) > 0
          ? `Identidade sincronizada (${res.resolved_count} LID verificado).`
          : 'Sincronização concluída, mas o telefone autorizado não foi encontrado nos participantes do grupo.'
      );
    } catch (e) {
      showToast(e?.status === 403 ? 'Somente administradores podem sincronizar.' : 'Não foi possível consultar a Evolution Go agora.');
    }
  };

  const logout = async () => {
    try { await apiFetch('/api/auth/logout', {method: 'POST'}); } catch {}
    setUser(null);
  };

  if (checking) return <div className="loading">Verificando sessão…</div>;
  if (!user) return <LoginView onAuthenticated={setUser} />;

  const selectedMedia = modalState ? items.find((x) => x.id === modalState.id) : null;
  const templates = waSettings?.quick_templates ?? [
    '📸 Foto linda! Já entrou na galeria e no telão ao vivo ✨🎉',
    '🎬 Vídeo publicado no telão! Obrigado por compartilhar 🥳🙌',
    '⭐ Momento especial! Destacamos essa lembrança na festa 💛✨',
    '💛 Obrigado pelo carinho! Mensagem recebida pela organização 🎉',
  ];

  return (
    <main className="phone-app admin adm-workspace" data-theme="royal-duo">
      <div className="scroll-body" ref={scrollRef}>
        <header className="admin-head">
          <div>
            <span className="eyebrow">ANIVER · {user.username} ({labelOf(ROLE_LABELS, user.role)})</span>
            <h1>Central de moderação</h1>
          </div>
          <div className="admin-row-wrap">
            <a className="icon-btn" href="/tela" target="_blank" rel="noreferrer" aria-label="Abrir telão"><Monitor /></a>
            <button type="button" className="icon-btn" onClick={logout} aria-label="Sair"><LogOut size={19} /></button>
          </div>
        </header>

        <AdminStatusStrip
          diag={diag}
          waStatus={waStatus}
          onSelectTab={(nextTab) => {
            setSection('media');
            setTab(nextTab);
          }}
        />

        {section === 'media' && (
          <>
            <LiveBulkUpload
              eventAutoPublish={true}
              onMediaMutated={() => {
                void syncMediaIncremental();
                void loadDiagnostics();
              }}
            />

            <div className="adm-filters-bar" aria-label="Filtros de moderação">
              <div className="adm-filter-row">
                <div className="chips adm-chips" aria-label="Filtro de estado">
                  {[['all', 'Todas'], ['published', 'Publicadas'], ['featured', 'Só telão'], ['hidden', 'Ocultadas'], ['processing', 'Processando'], ['failed', 'Falhas']].map(([v, l]) => (
                    <button key={v} type="button" data-testid={`admin-filter-tab-${v}`} aria-pressed={tab === v} onClick={() => setTab(v)}>
                      {l}
                    </button>
                  ))}
                </div>
                <div className="chips adm-chips" aria-label="Filtro de origem">
                  {[['all', 'Todas origens'], ['whatsapp', 'WhatsApp'], ['manual', 'Câmera']].map(([v, l]) => (
                    <button key={v} type="button" data-testid={`admin-filter-source-${v}`} aria-pressed={sourceFilter === v} onClick={() => setSourceFilter(v)}>
                      {l}
                    </button>
                  ))}
                </div>
                <div className="chips adm-chips" aria-label="Tipo de mídia">
                  {[['all', 'Fotos e vídeos'], ['image', 'Fotos'], ['video', 'Vídeos']].map(([v, l]) => (
                    <button key={v} type="button" data-testid={`admin-filter-type-${v}`} aria-pressed={kind === v} onClick={() => setKind(v)}>
                      {l}
                    </button>
                  ))}
                </div>
              </div>

              <div className="adm-search-row">
                <div className="adm-search-box">
                  <Search size={14} className="muted" />
                  <input
                    type="search"
                    className="adm-search-input"
                    data-testid="admin-search-input"
                    placeholder="Buscar por remetente, operador ou arquivo…"
                    value={searchDraft}
                    onChange={(e) => setSearchDraft(e.target.value)}
                  />
                  {searchDraft && (
                    <button type="button" className="adm-clear-btn" aria-label="Limpar busca" onClick={() => setSearchDraft('')}>
                      <X size={13} />
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  className={'mini-btn' + (selectMode ? ' gold' : '')}
                  data-testid="admin-toggle-select-mode"
                  onClick={() => {
                    if (selectMode) clearSelection();
                    else setSelectMode(true);
                  }}
                >
                  <CheckSquare size={13} /> {selectMode ? `Selecionando (${selectedIds.size})` : 'Selecionar'}
                </button>
                <button type="button" className="mini-btn" onClick={() => void loadMediaInitial()}>
                  <RefreshCw size={13} /> Atualizar
                </button>
              </div>
            </div>

            {pendingNew.length > 0 && (
              <div className="adm-new-banner-wrap">
                <button
                  type="button"
                  className="mini-btn gold adm-new-banner"
                  data-testid="admin-reveal-new"
                  onClick={revealPendingNew}
                >
                  <ArrowUp size={14} /> {pendingNew.length} nova(s) mídia(s) · Mostrar no topo
                </button>
              </div>
            )}

            <AdminMediaGrid
              items={items}
              scrollRef={scrollRef}
              pendingIds={pendingIds}
              confirmedMap={confirmedMap}
              selectMode={selectMode}
              selectedIds={selectedIds}
              onToggleSelect={toggleSelectId}
              hasMore={hasMore}
              loadingMore={loadingMore}
              onLoadMore={loadMoreMedia}
              onQuickAction={handleMediaAction}
              onShowOnWall={handleShowOnWall}
              canDelete={user?.role==='admin'}
              onOpenModal={(id, mode) => setModalState({id, mode})}
            />

            {selectMode && selectedIds.size > 0 && (
              <div className="adm-bulk-bar" data-testid="admin-bulk-bar" role="region" aria-label="Ações coletivas">
                <strong>{selectedIds.size} selecionada(s)</strong>
                <div className="admin-row-wrap">
                  <button type="button" className="mini-btn" disabled={bulkBusy} onClick={() => void handleBulkAction('hide')}>
                    <EyeOff size={13} /> Ocultar
                  </button>
                  <button type="button" className="mini-btn" disabled={bulkBusy} onClick={() => void handleBulkAction('restore')}>
                    <Eye size={13} /> Restaurar
                  </button>
                  <button type="button" className="mini-btn gold" disabled={bulkBusy} onClick={() => void handleBulkAction('feature')}>
                    <MonitorPlay size={13} /> Só telão
                  </button>
                  <button type="button" className="mini-btn" disabled={bulkBusy} onClick={() => void handleBulkAction('unfeature')}>
                    Voltar à galeria
                  </button>
                  <button type="button" className="mini-btn" disabled={bulkBusy} onClick={clearSelection}>
                    <X size={13} /> Limpar
                  </button>
                </div>
              </div>
            )}
          </>
        )}

        {section === 'wall' && (
          <>
            <AdminWallPanel
              wallSnap={wallSnap}
              onPatchWall={patchWall}
              onSendCommand={sendWallCmd}
              onPairWall={pairThisDeviceAsWall}
            />
            <AdminPresentationsPanel
              isAdmin={user?.role === 'admin'}
              data={presentationsData}
              branding={branding}
              stateFilter={presStateFilter}
              onStateFilterChange={setPresStateFilter}
              onRefresh={loadPresentations}
              onCreate={createPresentation}
              onCancel={cancelPresentation}
              onRequeue={requeuePresentation}
              onSaveSettings={savePresentationSettings}
              onSyncIdentity={syncPresentationIdentity}
              onPairWall={pairThisDeviceAsWall}
            />
            <AdminBrandingPanel
              branding={branding}
              isAdmin={user?.role === 'admin'}
              onSaveBranding={saveBranding}
            />
          </>
        )}

        {section === 'ops' && (
          <AdminOpsPanel
            user={user}
            diag={diag}
            waStatus={waStatus}
            waSettings={waSettings}
            waMessages={waMessages}
            waIntents={waIntents}
            waKindFilter={waKindFilter}
            onWaKindChange={setWaKindFilter}
            templates={templates}
            replyDrafts={replyDrafts}
            onReplyDraftChange={(id, val) => setReplyDrafts((prev) => ({...prev, [id]: val}))}
            autoReplyDraft={autoReplyDraft}
            onAutoReplyDraftChange={setAutoReplyDraft}
            onTriggerReconcile={triggerReconcile}
            onToggleAccessMode={toggleAccessMode}
            onRefreshWhatsApp={loadWhatsApp}
            onSaveWhatsAppSettings={saveWhatsAppSettings}
            onWhatsAppReact={handleWhatsAppReact}
            onWhatsAppReply={handleWhatsAppReply}
            auditLogs={auditLogs}
            auditSummary={auditSummary}
            auditLevel={auditLevel}
            onAuditLevelChange={setAuditLevel}
            auditCategory={auditCategory}
            onAuditCategoryChange={setAuditCategory}
            auditQuery={auditQuery}
            onAuditQueryChange={setAuditQuery}
            onRefreshAudit={loadAuditLogs}
          />
        )}

        <div className="admin-foot">
          <a href="/">Abrir galeria <ChevronRight size={15} /></a>
          <span className="muted">Acesso: {labelOf(ACCESS_MODE_LABELS, diag?.event?.access_mode ?? 'private')}</span>
        </div>
      </div>

      <nav className="bottom-nav" aria-label="Navegação administrativa">
        <button type="button" aria-current={section === 'media' ? 'page' : undefined} onClick={() => setSection('media')}>
          <Images size={21} /><span>Moderação e Envio</span>
        </button>
        <button type="button" aria-current={section === 'wall' ? 'page' : undefined} onClick={() => setSection('wall')}>
          <Tv size={21} /><span>Telão e Festa</span>
        </button>
        <button type="button" aria-current={section === 'ops' ? 'page' : undefined} onClick={() => setSection('ops')}>
          <Activity size={21} /><span>WhatsApp e Filas</span>
        </button>
      </nav>

      {selectedMedia && modalState?.mode==='delete' && user?.role==='admin' && (
        <DeleteMediaDialog key={selectedMedia.id} media={selectedMedia} busy={pendingIds.has(selectedMedia.id)}
          onClose={()=>setModalState(null)} onConfirm={()=>void handleMediaAction(selectedMedia,'delete')}/>
      )}
      {selectedMedia && modalState?.mode!=='delete' && (
        <AdminMediaModal
          media={selectedMedia}
          initialMode={modalState?.mode || 'viewer'}
          busy={pendingIds.has(selectedMedia.id)}
          canDelete={user?.role === 'admin'}
          templates={templates}
          onClose={() => setModalState(null)}
          onAction={handleMediaAction}
          onRequestDelete={(mid) => setModalState({id: mid, mode: 'delete'})}
          onShowOnWall={handleShowOnWall}
          onReact={handleWhatsAppReact}
          onReply={handleWhatsAppReply}
        />
      )}

      {toast && (
        <div className="toast adm-toast" role="status">
          <span>{toast.message}</span>
          {toast.undo && (
            <button
              type="button"
              className="mini-btn gold adm-undo-btn"
              data-testid="toast-undo-hide"
              onClick={handleUndoHide}
            >
              <Undo2 size={13} /> Desfazer
            </button>
          )}
        </div>
      )}
    </main>
  );
}

