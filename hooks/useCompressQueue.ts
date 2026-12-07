import { useCallback, useEffect, useRef, useState } from 'react';
import { CompressLevel, downloadCompressed, uploadAndCompress } from '../services/compressService';
import { friendlyError } from './useQueue';

export type CompressStatus = 'queued' | 'uploading' | 'compressing' | 'done' | 'error';

export interface CompressItem {
  id: string;
  file: File;
  level: CompressLevel;
  status: CompressStatus;
  /** Avance de la subida, 0–1. */
  progress?: number;
  jobId?: string;
  outSize?: number;
  downloaded?: boolean;
  error?: string;
}

/** Cola de videos a comprimir, EN SERIE: el servidor procesa uno a la vez. Misma forma que useQueue. */
export function useCompressQueue() {
  const [items, setItems] = useState<CompressItem[]>([]);
  const busyRef = useRef(false);

  const update = (id: string, patch: Partial<CompressItem>) =>
    setItems((prev) => prev.map((i) => (i.id === id ? { ...i, ...patch } : i)));

  const run = async (item: CompressItem) => {
    update(item.id, { status: 'uploading', progress: 0, error: undefined });
    try {
      const { id, size } = await uploadAndCompress(
        item.file,
        item.level,
        (progress) => update(item.id, { progress }),
        () => update(item.id, { status: 'compressing' }),
      );
      update(item.id, { status: 'done', jobId: id, outSize: size });
    } catch (err: any) {
      console.error(err);
      update(item.id, { status: 'error', error: friendlyError(err) });
    }
  };

  useEffect(() => {
    if (busyRef.current) return;
    const next = items.find((i) => i.status === 'queued');
    if (!next) return;
    busyRef.current = true;
    run(next).finally(() => {
      busyRef.current = false;
      setItems((prev) => [...prev]); // vuelve a evaluar la cola
    });
  }, [items]);

  const add = useCallback((files: File[], level: CompressLevel) => {
    if (files.length === 0) return;
    setItems((prev) => [...prev, ...files.map((file) => ({ id: crypto.randomUUID(), file, level, status: 'queued' as const }))]);
  }, []);

  const remove = useCallback((id: string) => setItems((prev) => prev.filter((i) => i.id !== id)), []);

  const retry = useCallback((id: string) => {
    update(id, { status: 'queued', error: undefined, progress: undefined, jobId: undefined, outSize: undefined, downloaded: false });
  }, []);

  const clearFinished = useCallback(() => {
    setItems((prev) => prev.filter((i) => i.status !== 'done' && i.status !== 'error'));
  }, []);

  const reset = useCallback(() => setItems([]), []);

  const download = async (item: CompressItem) => {
    if (!item.jobId) return;
    try {
      await downloadCompressed(item.jobId, item.file.name);
      update(item.id, { downloaded: true });
    } catch (err: any) {
      update(item.id, { status: 'error', error: friendlyError(err) });
    }
  };

  return { items, add, remove, retry, clearFinished, reset, download };
}
