import { useCallback, useEffect, useMemo, useState } from 'react';
import { getServerUrl } from './configService';
import { initSocket } from './socketService';
import { getSessionHeaders } from './storageService';
import type { Workflow } from '../types';

const cacheName = 'work-manager-workflow-images-v1';
const revisionOf = (workflow: Workflow) => workflow.imageRevision ?? workflow.updatedAt;

export async function requestWorkflow(route = '', options: RequestInit = {}) {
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

function createImageCache(userId: string, base: string) {
  const namespace = encodeURIComponent(JSON.stringify([base, userId]));
  const memory = new Map<string, Blob>();
  const pending = new Map<string, Promise<Blob>>();
  let disk: Promise<Cache | null> | undefined;
  const openDisk = () => disk ??= typeof caches === 'undefined'
    ? Promise.resolve(null)
    : caches.open(cacheName).catch(() => null);
  const keyFor = (workflow: Workflow) => workflow.id + '/' + encodeURIComponent(revisionOf(workflow));
  const diskUrl = (key = '') => new URL('/__workflow_cache__/' + namespace + '/' + key, location.href).href;

  const remember = (key: string, blob: Blob) => {
    memory.delete(key);
    memory.set(key, blob);
    if (memory.size > 12) memory.delete(memory.keys().next().value!);
    return blob;
  };

  const get = (workflow: Workflow) => {
    const key = keyFor(workflow);
    const ready = memory.get(key);
    if (ready) return Promise.resolve(remember(key, ready));
    const running = pending.get(key);
    if (running) return running;

    const task = (async () => {
      const cache = await openDisk();
      const url = cache && diskUrl(key);
      const stored = url ? await cache!.match(url).catch(() => undefined) : undefined;
      if (stored) return remember(key, await stored.blob());

      const response = await requestWorkflow('/' + workflow.id + '/image?revision=' + encodeURIComponent(revisionOf(workflow)));
      const blob = await response.blob();
      if (!blob.type.startsWith('image/')) throw new Error('Máy chủ trả về ảnh quy trình không hợp lệ.');
      remember(key, blob);
      if (cache && url) {
        await cache.put(url, new Response(blob, { headers: { 'Content-Type': blob.type } })).catch(() => {});
      }
      return blob;
    })().finally(() => { pending.delete(key); });
    pending.set(key, task);
    return task;
  };

  let latest = new Set<string>();
  const prefetch = async (workflows: Workflow[], signal: AbortSignal) => {
    const wanted = new Set(workflows.map(keyFor));
    latest = wanted;
    const cache = await openDisk();
    if (cache) {
      const prefix = diskUrl();
      const entries = await cache.keys().catch(() => []);
      for (const entry of entries) {
        if (signal.aborted || latest !== wanted) return;
        if (entry.url.startsWith(prefix) && !wanted.has(entry.url.slice(prefix.length))) {
          await cache.delete(entry).catch(() => {});
        }
      }
    }
    for (const key of memory.keys()) {
      if (!wanted.has(key)) memory.delete(key);
    }
    const queue = workflows.slice();
    const worker = async () => {
      while (!signal.aborted && latest === wanted) {
        const workflow = queue.shift();
        if (!workflow) return;
        const key = keyFor(workflow);
        if (cache && await cache.match(diskUrl(key)).catch(() => undefined)) continue;
        await get(workflow).catch(() => {});
        if (latest !== wanted && !latest.has(key)) {
          memory.delete(key);
          if (cache) await cache.delete(diskUrl(key)).catch(() => {});
        }
      }
    };
    await Promise.all([worker(), worker(), worker()]);
  };

  return { get, prefetch };
}

export function useWorkflowLibrary(userId?: string) {
  const base = getServerUrl();
  const cache = useMemo(() => userId ? createImageCache(userId, base) : null, [userId, base]);
  const [workflows, setWorkflows] = useState<Workflow[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshCount, setRefreshCount] = useState(0);
  const refresh = useCallback(() => setRefreshCount(count => count + 1), []);

  useEffect(() => {
    setWorkflows([]);
    setLoading(true);
    setError('');
    if (!cache) return;
    const socket = initSocket();
    socket.on('workflows-updated', refresh);
    socket.on('connect', refresh);
    window.addEventListener('focus', refresh);
    const timer = window.setInterval(refresh, 60_000);
    return () => {
      socket.off('workflows-updated', refresh);
      socket.off('connect', refresh);
      window.removeEventListener('focus', refresh);
      clearInterval(timer);
    };
  }, [cache, refresh]);

  useEffect(() => {
    if (!cache) return;
    const controller = new AbortController();
    requestWorkflow('', { signal: controller.signal })
      .then(res => res.json())
      .then((items: Workflow[]) => {
        if (!Array.isArray(items)) throw new Error('Máy chủ chưa hỗ trợ Quy trình làm việc.');
        if (controller.signal.aborted) return;
        setWorkflows(previous => previous.length === items.length && previous.every((item, index) =>
          item.id === items[index].id && item.title === items[index].title && revisionOf(item) === revisionOf(items[index])
        ) ? previous : items);
        setError('');
      })
      .catch(err => { if (!controller.signal.aborted) setError(err.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [cache, refreshCount]);

  useEffect(() => {
    if (!cache || loading || error) return;
    const controller = new AbortController();
    void cache.prefetch(workflows, controller.signal).catch(() => {});
    return () => controller.abort();
  }, [cache, loading, error, workflows]);

  return { workflows, setWorkflows, error, loading, refresh, getImage: cache?.get };
}
