import { useEffect, useMemo, useRef, useState } from 'react';
import { useDocStore } from '../../stores/useDocStore';
import { isAuthoringTab } from '../tabs/types';
import { createScene, type SceneGraph, type SceneNode } from '../scene-graph';
import { renderScene, registerBitmap, unregisterBitmap, type CanvasLike } from '../renderer/canvasRenderer';
import { rasterizePage } from './pdfRaster';
import { exportBoardPdf, exportBoardPng, exportBoardSvg } from './export';
import type { Annotation } from '../../lib/annotationTypes';

function downloadBlob(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

function isSceneNode(value: unknown): value is SceneNode {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return typeof v.id === 'string' && typeof v.type === 'string' && typeof v.bounds === 'object' && typeof v.transform === 'object';
}

function sceneFromUdm(udm: { rootId: string; nodes: Record<string, unknown> } | undefined): SceneGraph {
  const base = createScene(udm?.rootId ?? 'root');
  if (!udm) return base;
  const nodes: Record<string, SceneNode> = { ...base.nodes };
  for (const [id, raw] of Object.entries(udm.nodes)) {
    if (!isSceneNode(raw)) continue;
    const node = raw as SceneNode;
    nodes[id] = { ...node, parent: node.parent ?? null, children: Array.isArray(node.children) ? node.children : [] };
  }
  if (!nodes[base.rootId]) nodes[base.rootId] = base.nodes[base.rootId];
  return { rootId: udm.rootId || base.rootId, nodes };
}

function pdfPageNodes(scene: SceneGraph): SceneNode[] {
  return Object.values(scene.nodes).filter((n) => n.type === 'image' && (n.attrs as { kind?: unknown })?.kind === 'pdf-page');
}

export function WhiteboardEditor() {
  const tab = useDocStore((s) => s.tabs.find((t) => t.id === s.activeId) ?? s.tabs[0]);
  const tabs = useDocStore((s) => s.tabs);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [rasterVersion, setRasterVersion] = useState(0);

  const scene = useMemo(() => {
    if (!isAuthoringTab(tab) || tab.kind !== 'board') return createScene();
    return sceneFromUdm(tab.authoring.udm as any);
  }, [tab]);

  useEffect(() => {
    let cancelled = false;
    const nodes = pdfPageNodes(scene);
    const registered: string[] = [];

    const run = async () => {
      let changed = false;
      for (const node of nodes) {
        if (cancelled) return;
        const attrs = node.attrs as {
          source?: { tabId?: string; pageId?: string; pdfUrl?: string; pageNumber?: number; widthMm?: number; heightMm?: number };
          rasterKey?: string;
        };
        const source = attrs.source;
        if (!source?.pdfUrl || !source.pageNumber || !source.widthMm || !source.heightMm) continue;
        const sourceTab = source.tabId ? tabs.find((t) => t.id === source.tabId) : undefined;
        const sourcePage = sourceTab?.pages.find((p) => p.id === source.pageId) ?? sourceTab?.pages[(source.pageNumber ?? 1) - 1];
        const annotations: Annotation[] = (sourcePage?.annotations ?? []) as Annotation[];
        const widthPx = Math.max(64, Math.round(node.bounds.w * 1.5));
        const heightPx = Math.max(64, Math.round(node.bounds.h * 1.5));
        const key = `${source.pdfUrl}|${source.pageNumber}|${widthPx}`;
        const canvas = await rasterizePage({
          pdfUrl: source.pdfUrl,
          pageNumber: source.pageNumber,
          widthPx,
          heightPx,
          quality: 1.2,
          pageWidthMm: source.widthMm,
          pageHeightMm: source.heightMm,
          annotations,
        });
        if (cancelled || !canvas) continue;
        registerBitmap(key, canvas);
        (node.attrs as Record<string, unknown>).rasterKey = key;
        registered.push(key);
        changed = true;
      }
      if (changed && !cancelled) setRasterVersion((v) => v + 1);
    };

    void run();
    return () => {
      cancelled = true;
      for (const key of registered) unregisterBitmap(key);
    };
  }, [scene, tabs]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    renderScene(ctx as unknown as CanvasLike, scene, { x: -canvas.width / 2, y: -canvas.height / 2, zoom: 1, width: canvas.width, height: canvas.height });
  }, [scene, rasterVersion]);

  return (
    <div className="w-full overflow-auto rounded-lg border border-[var(--border)] bg-white" data-testid="whiteboard-board-view">
      <div className="flex items-center gap-2 border-b border-[var(--border)] p-2" data-testid="whiteboard-export-bar">
        <span className="text-[11px] text-muted">Export board:</span>
        <button type="button" className="chip h-7 px-2 text-[11px]" onClick={() => downloadBlob('board.png', dataUrlToBlob(exportBoardPng(scene)))}>PNG</button>
        <button type="button" className="chip h-7 px-2 text-[11px]" onClick={() => downloadBlob('board.svg', new Blob([exportBoardSvg(scene)], { type: 'image/svg+xml' }))}>SVG</button>
        <button
          type="button"
          className="chip h-7 px-2 text-[11px]"
          onClick={() => {
            void exportBoardPdf(scene).then((bytes) => downloadBlob('board.pdf', new Blob([bytes as BlobPart], { type: 'application/pdf' })));
          }}
        >
          PDF
        </button>
      </div>
      <canvas ref={canvasRef} width={1200} height={800} style={{ display: 'block', width: '100%', maxWidth: 1200, height: 'auto' }} />
    </div>
  );
}

function dataUrlToBlob(dataUrl: string): Blob {
  const [meta, b64] = dataUrl.split(',');
  const mime = /data:(.*?);/.exec(meta)?.[1] ?? 'image/png';
  const bin = atob(b64 ?? '');
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}
