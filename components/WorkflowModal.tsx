import React, { useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { TransformComponent, TransformWrapper } from 'react-zoom-pan-pinch';
import { MAX_WORKFLOW_IMAGE_BYTES, type Workflow } from '../types';
import { getServerUrl } from '../services/configService';
import { getSessionHeaders } from '../services/storageService';

interface Props {
  canEdit: boolean;
  onClose: () => void;
}

interface Draft {
  id?: string;
  title: string;
  file?: File;
}

const button = 'rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50';
const field = 'w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900';
const imageTypes = 'image/png,image/jpeg,image/gif,image/webp';
const fileExtensions: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };

async function requestWorkflow(route = '', options: RequestInit = {}) {
  const res = await fetch(getServerUrl() + '/api/workflows' + route, {
    ...options,
    headers: { ...getSessionHeaders(), ...options.headers }
  });
  if (!res.ok) {
    const error = await res.json().catch(() => null);
    throw new Error(error?.message || 'Không thể kết nối đến thư viện quy trình.');
  }
  return res;
}

function readBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(new Error('Không đọc được tệp ảnh.'));
    reader.readAsDataURL(file);
  });
}

export default function WorkflowModal({ canEdit, onClose }: Props) {
  const [workflows, setWorkflows] = useState<Workflow[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [viewLarge, setViewLarge] = useState(false);
  const [preview, setPreview] = useState<{ id: string; url: string; blob: Blob } | null>(null);
  const [error, setError] = useState('');
  const [previewError, setPreviewError] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [reload, setReload] = useState(0);
  const closeButton = useRef<HTMLButtonElement>(null);
  const openLargeButton = useRef<HTMLButtonElement>(null);
  const selected = workflows.find(workflow => workflow.id === selectedId);
  const image = preview?.id === selectedId ? preview : null;

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    closeButton.current?.focus();
    return () => previous?.focus();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    requestWorkflow('', { signal: controller.signal })
      .then(res => res.json())
      .then((items: Workflow[]) => {
        if (!Array.isArray(items)) throw new Error('Máy chủ chưa hỗ trợ Quy trình làm việc.');
        if (controller.signal.aborted) return;
        setWorkflows(items);
        setSelectedId(previous => items.some(item => item.id === previous) ? previous : items[0]?.id ?? '');
      })
      .catch(err => { if (!controller.signal.aborted) setError(err.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [reload]);

  useEffect(() => {
    setPreview(null);
    setPreviewError('');
    if (!selected) return;
    const controller = new AbortController();
    let url: string | undefined;
    requestWorkflow('/' + selected.id + '/image', { signal: controller.signal })
      .then(res => res.blob())
      .then(blob => {
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(blob);
        setPreview({ id: selected.id, url, blob });
      })
      .catch(err => { if (!controller.signal.aborted) setPreviewError(err.message); });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [selected]);

  const closeLargeImage = () => {
    setViewLarge(false);
    requestAnimationFrame(() => openLargeButton.current?.focus());
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!draft || !canEdit || busy) return;
    if (draft.file && draft.file.size > MAX_WORKFLOW_IMAGE_BYTES) {
      setError('Ảnh không được vượt quá 3 MB.');
      return;
    }
    setError('');
    setBusy(true);
    try {
      const res = await requestWorkflow(draft.id ? '/' + draft.id : '', {
        method: draft.id ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: draft.title, image: draft.file ? await readBase64(draft.file) : undefined })
      });
      const saved: Workflow = await res.json();
      setWorkflows(previous => [...previous.filter(item => item.id !== saved.id), saved]
        .sort((a, b) => a.title.localeCompare(b.title, 'vi')));
      setSelectedId(saved.id);
      setDraft(null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!selected || !canEdit || busy || !window.confirm('Xóa quy trình “' + selected.title + '”?')) return;
    setError('');
    setBusy(true);
    try {
      await requestWorkflow('/' + selected.id, { method: 'DELETE' });
      const remaining = workflows.filter(item => item.id !== selected.id);
      setWorkflows(remaining);
      setSelectedId(remaining[0]?.id ?? '');
      setDraft(null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const download = async () => {
    if (!selected || !image || downloading) return;
    setDownloading(true);
    setError('');
    const safeName = selected.title.replace(/[<>:"/\\|?*]/g, '_').replace(/[. ]+$/, '') || 'Quy trinh';
    const fileName = safeName + '.' + (fileExtensions[image.blob.type] ?? 'png');
    try {
      if (Capacitor.isNativePlatform()) {
        const { Filesystem, Directory } = await import('@capacitor/filesystem');
        const { Share } = await import('@capacitor/share');
        const file = await Filesystem.writeFile({
          path: fileName,
          data: await readBase64(image.blob),
          directory: Directory.Cache
        });
        await Share.share({ title: selected.title, url: file.uri });
      } else {
        const link = document.createElement('a');
        link.href = image.url;
        link.download = fileName;
        link.click();
      }
    } catch {
      setError('Không thể tải ảnh xuống.');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[115] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm md:p-6" onKeyDown={event => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        if (viewLarge) closeLargeImage();
        else onClose();
      }
    }}>
      <section role="dialog" aria-modal="true" aria-labelledby="workflow-heading" inert={viewLarge} aria-hidden={viewLarge || undefined} className="flex h-full w-full max-w-6xl flex-col overflow-hidden bg-white text-slate-800 shadow-2xl dark:bg-slate-900 dark:text-slate-100 md:h-[88vh] md:rounded-[2rem]">
        <header className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200 px-4 pb-4 dark:border-slate-800 md:px-7" style={{ paddingTop: 'calc(env(safe-area-inset-top) + 16px)' }}>
          <h2 id="workflow-heading" className="text-lg font-black uppercase tracking-tight md:text-2xl">Quy trình làm việc</h2>
          <button ref={closeButton} type="button" onClick={onClose} className={button} aria-label="Đóng"><i className="fas fa-times" /></button>
        </header>
        {error && <p role="alert" className="bg-red-50 px-4 py-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-200">{error}</p>}
        <div className="grid min-h-0 flex-1 grid-cols-4">
          <aside className="min-w-0 overflow-y-auto border-r border-slate-200 bg-slate-50 p-2 dark:border-slate-800 dark:bg-slate-950 md:p-4">
            {canEdit && <button type="button" disabled={busy} className={button + ' mb-3 w-full'} onClick={() => { setDraft({ title: '' }); setError(''); }}>Thêm quy trình</button>}
            <nav aria-label="Các loại quy trình" className="space-y-2">
              {workflows.map(item => (
                <button key={item.id} type="button" disabled={busy} aria-pressed={item.id === selectedId && !draft} onClick={() => { setSelectedId(item.id); setDraft(null); setError(''); }} className={button + ' w-full break-words text-left ' + (item.id === selectedId && !draft ? 'bg-sky-100 text-sky-900 dark:bg-sky-900 dark:text-white' : 'bg-white dark:bg-slate-900')}>{item.title}</button>
              ))}
            </nav>
          </aside>
          <main className="col-span-3 flex min-w-0 flex-col overflow-auto p-3 md:p-6">
            {draft ? (
              <form key={draft.id ?? 'new'} onSubmit={save} className="max-w-xl space-y-4">
                <h3 className="font-bold">{draft.id ? 'Sửa quy trình' : 'Thêm quy trình'}</h3>
                <label className="block space-y-1"><span className="text-sm font-semibold">Tên quy trình / loại công việc</span>
                  <input className={field} required maxLength={120} value={draft.title} onChange={event => setDraft({ ...draft, title: event.target.value })} />
                </label>
                <label className="block space-y-1"><span className="text-sm font-semibold">{draft.id ? 'Thay ảnh (tùy chọn)' : 'Ảnh quy trình'}</span>
                  <input className={field} type="file" accept={imageTypes} required={!draft.id} onChange={event => {
                    const file = event.target.files?.[0];
                    if (file && file.size > MAX_WORKFLOW_IMAGE_BYTES) {
                      event.target.value = '';
                      setDraft({ ...draft, file: undefined });
                      setError('Ảnh không được vượt quá 3 MB.');
                    } else {
                      setDraft({ ...draft, file });
                      setError('');
                    }
                  }} />
                </label>
                <p className="text-xs text-slate-500 dark:text-slate-400">PNG, JPEG, GIF hoặc WebP · tối đa 3 MB</p>
                <div className="flex gap-2">
                  <button disabled={busy} className={button + ' bg-sky-700 text-white hover:bg-sky-800'} type="submit">{busy ? 'Đang lưu…' : 'Lưu'}</button>
                  <button disabled={busy} className={button} type="button" onClick={() => { setDraft(null); setError(''); }}>Hủy</button>
                </div>
              </form>
            ) : loading ? (
              <p role="status">Đang tải quy trình…</p>
            ) : selected ? (
              <>
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                  <h3 className="min-w-0 break-words text-base font-bold md:text-xl">{selected.title}</h3>
                  <div className="flex flex-wrap gap-2">
                    <button ref={openLargeButton} type="button" className={button} disabled={!image} onClick={() => setViewLarge(true)}>Xem ảnh lớn</button>
                    <button type="button" className={button} disabled={!image || downloading} onClick={download}>Tải xuống</button>
                    {canEdit && <>
                      <button type="button" className={button} disabled={busy} onClick={() => { setDraft({ id: selected.id, title: selected.title }); setError(''); }}>Sửa</button>
                      <button type="button" className={button + ' text-red-600 dark:text-red-300'} disabled={busy} onClick={remove}>Xóa</button>
                    </>}
                  </div>
                </div>
                <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-2xl border border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-950">
                  {image ? <img src={image.url} alt={selected.title} className="h-full w-full object-contain" />
                    : <p className="p-4 text-center text-sm text-slate-500" role="status">{previewError || 'Đang tải ảnh…'}</p>}
                </div>
              </>
            ) : error ? (
              <button type="button" className={button + ' self-start'} onClick={() => { setError(''); setLoading(true); setReload(value => value + 1); }}>Thử lại</button>
            ) : (
              <p className="text-sm text-slate-500 dark:text-slate-400">Chưa có quy trình làm việc.</p>
            )}
          </main>
        </div>
      </section>
      {viewLarge && image && selected && (
        <div role="dialog" aria-modal="true" aria-label={selected.title} className="fixed inset-0 z-[120] overflow-hidden bg-slate-950 text-white">
          <TransformWrapper minScale={1} maxScale={6} centerOnInit>
            <TransformComponent wrapperStyle={{ width: '100%', height: '100%' }} contentStyle={{ width: '100%', height: '100%' }}>
              <img src={image.url} alt={selected.title} draggable={false} className="h-full w-full object-contain" />
            </TransformComponent>
          </TransformWrapper>
          <button
            autoFocus
            type="button"
            aria-label="Đóng ảnh lớn"
            onClick={closeLargeImage}
            className="absolute z-10 flex h-11 w-11 items-center justify-center rounded-full border border-white/40 bg-slate-950/90 text-3xl leading-none text-white shadow-lg hover:bg-slate-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
            style={{
              top: window.electronAPI
                ? 'calc(max(env(titlebar-area-height, 32px), 32px) + 12px)'
                : 'calc(env(safe-area-inset-top, 0px) + 12px)',
              right: 'calc(env(safe-area-inset-right, 0px) + 12px)'
            }}
          >
            <span aria-hidden="true">×</span>
          </button>
        </div>
      )}
    </div>
  );
}
