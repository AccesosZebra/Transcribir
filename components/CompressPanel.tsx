import React, { useState } from 'react';
import { AlertCircle, Check, Download, X } from 'lucide-react';
import DropZone from './DropZone';
import FileItem from './FileItem';
import Segmented from './Segmented';
import { CompressItem, CompressStatus, useCompressQueue } from '../hooks/useCompressQueue';
import { CompressLevel } from '../services/compressService';
import { QueueStatus } from '../types';
import { formatBytes } from '../utils/format';

const LEVELS: { id: CompressLevel; label: string; hint: string }[] = [
  { id: 'ligera', label: 'Ligera', hint: 'Casi igual al original, ahorra menos espacio.' },
  { id: 'media', label: 'Media', hint: 'Buen equilibrio entre calidad y peso. Recomendada.' },
  { id: 'fuerte', label: 'Fuerte', hint: 'El archivo más pequeño; se nota algo de pérdida.' },
];

// FileItem conoce los estados del transcriptor; se reutilizan para la barra y los botones.
const AS_QUEUE: Record<CompressStatus, QueueStatus> = {
  queued: 'queued',
  uploading: 'extracting',
  compressing: 'transcribing',
  done: 'done',
  error: 'error',
};
const LABEL: Record<CompressStatus, string> = {
  queued: 'En cola',
  uploading: 'Subiendo',
  compressing: 'Comprimiendo',
  done: 'Listo',
  error: 'Error',
};

const toolBtn =
  'inline-flex items-center gap-1.5 whitespace-nowrap px-3 py-1.5 rounded-control text-sm font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed';

function Result({ item, onDownload }: { item: CompressItem; onDownload: () => void }) {
  if (item.status === 'error') return <p className="text-sm text-danger">{item.error}</p>;
  if (item.status !== 'done' || item.outSize === undefined) return null;
  const change = Math.round((1 - item.outSize / item.file.size) * 100);
  return (
    <div className="flex items-center justify-between gap-3">
      <p className="font-mono text-xs text-muted">
        {formatBytes(item.file.size)} → <span className="text-fg">{formatBytes(item.outSize)}</span>{' '}
        <span className="whitespace-nowrap">{change > 0 ? `(−${change} %)` : '(ya estaba comprimido)'}</span>
      </p>
      <button onClick={onDownload} disabled={item.downloaded} data-ds-theme="dark" className={`focus-on-light ${toolBtn} edge-on-light bg-accent text-on-accent hover:opacity-90`}>
        {item.downloaded ? <Check strokeWidth={1.75} size={16} /> : <Download strokeWidth={1.5} size={16} />}
        {item.downloaded ? 'Descargado' : 'Descargar'}
      </button>
    </div>
  );
}

export default function CompressPanel() {
  const [level, setLevel] = useState<CompressLevel>('media');
  const [notice, setNotice] = useState<string | null>(null);
  const queue = useCompressQueue();
  const finished = queue.items.filter((i) => i.status === 'done' || i.status === 'error').length;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      <div className="lg:col-span-5 flex flex-col gap-4">
        <div className="rounded-card bg-surface border border-line shadow-card p-4 flex flex-col gap-3">
          <span className="label">Nivel de compresión</span>
          <Segmented label="Nivel de compresión" options={LEVELS} value={level} onChange={setLevel} />
          <p className="text-sm text-muted">{LEVELS.find((l) => l.id === level)?.hint}</p>
        </div>

        <DropZone videoOnly onFiles={(files) => queue.add(files, level)} onInvalid={setNotice} />

        {notice && (
          <div role="alert" className="rounded-card bg-surface border border-line p-4 flex items-start gap-3 text-sm">
            <AlertCircle strokeWidth={1.5} size={18} className="text-danger shrink-0 mt-0.5" />
            <p className="flex-1 text-muted">{notice}</p>
            <button onClick={() => setNotice(null)} aria-label="Cerrar aviso" className="text-muted hover:text-fg">
              <X strokeWidth={1.5} size={16} />
            </button>
          </div>
        )}
      </div>

      <div className="lg:col-span-7">
        {/* Tarjeta blanca como la de resultados del transcriptor (ResultPanel). */}
        <div className="theme-light rounded-card bg-surface border border-line shadow-card p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <span className="label">Videos</span>
            {finished > 0 && (
              <button onClick={queue.clearFinished} className="font-mono text-xs text-muted underline underline-offset-4 hover:text-fg transition-colors">
                Limpiar terminados
              </button>
            )}
          </div>
          {queue.items.length === 0 ? (
            <p className="text-sm text-muted py-8 text-center">
              Los videos comprimidos aparecen aquí, listos para descargar en MP4.
            </p>
          ) : (
            <div className="flex flex-col gap-2">
              {queue.items.map((item) => (
                <FileItem
                  key={item.id}
                  file={item.file}
                  status={AS_QUEUE[item.status]}
                  statusLabel={LABEL[item.status]}
                  progress={item.status === 'uploading' ? item.progress : undefined}
                  onRemove={() => queue.remove(item.id)}
                  onRetry={() => queue.retry(item.id)}
                >
                  <Result item={item} onDownload={() => queue.download(item)} />
                </FileItem>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
