import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { InteractiveCanvas } from './InteractiveCanvas';
import { useDocStore } from '../../stores/useDocStore';
import { isAuthoringTab } from '../tabs/types';
import { createScene, type SceneGraph, type SceneNode } from '../scene-graph';
import { rasterizePage } from './pdfRaster';
import { registerBitmap, unregisterBitmap } from '../renderer/canvasRenderer';
import type { Annotation } from '../../lib/annotationTypes';
import type { UdmDocument } from '../core-model/types';
import type { WhiteboardStoreState } from './store';
import { exportBoardPdf, exportBoardPng, exportBoardSvg } from './export';

function downloadBlob(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

function dataUrlToBlob(dataUrl: string): Blob {
  const [meta, b64] = dataUrl.split(',');
  const mime = /data:(.*?);/.exec(meta)?.[1] ?? 'image/png';
  const bin = atob(b64 ?? '');
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

function isSceneNode(value: unknown): value is SceneNode {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return typeof v.id === 'string' && typeof v.type === 'string' && typeof v.bounds === 'object' && typeof v.transform === 'object';
}

function sceneFromUdm(udm: UdmDocument | undefined): SceneGraph {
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

function mergeSceneIntoUdm(udm: UdmDocument, scene: SceneGraph): UdmDocument {
  const nodes: UdmDocument['nodes'] = { ...udm.nodes };
  // Remove scene nodes that no longer exist (only nodes that look like scene nodes / were managed).
  for (const id of Object.keys(nodes)) {
    if (id === udm.rootId) continue;
    const existing = nodes[id] as unknown;
    if (isSceneNode(existing) && !scene.nodes[id]) delete nodes[id];
  }
  for (const [id, node] of Object.entries(scene.nodes)) {
    nodes[id] = { ...(nodes[id] ?? {}), ...(node as unknown as UdmDocument['nodes'][string]) };
  }
  // Ensure root keeps scene children.
  const root = scene.nodes[scene.rootId];
  if (root && nodes[udm.rootId]) {
    nodes[udm.rootId] = { ...nodes[udm.rootId], children: root.children, type: nodes[udm.rootId].type || 'canvas' } as any;
  }
  return { ...udm, nodes };
}

function pdfPageNodes(scene: SceneGraph): SceneNode[] {
  return Object.values(scene.nodes).filter((n) => n.type === 'image' && (n.attrs as { kind?: unknown })?.kind === 'pdf-page');
}

export function WhiteboardEditor() {
  const tab = useDocStore((s) => s.tabs.find((t) => t.id === s.activeId) ?? s.tabs[0]);
  const tabs = useDocStore((s) => s.tabs);
  const activeId = tab?.id ?? '';
  const [rasterVersion, setRasterVersion] = useState(0);
  const rasterVersionRef = useRef(0);

  const initialScene = useMemo(() => {
    if (!isAuthoringTab(tab) || tab.kind !== 'board') return createScene();
    return sceneFromUdm(tab.authoring.udm);
  }, [activeId]); // intentionally only on tab switch; local edits live in InteractiveCanvas

  useEffect(() => {
    let cancelled = false;
    const nodes = pdfPageNodes(initialScene);
    const registered: string[] = [];
    const run = async () => {
      let changed = false;
      for (const node of nodes) {
        if (cancelled) return;
        const attrs = node.attrs as { source?: { tabId?: string; pageId?: string; pdfUrl?: string; pageNumber?: number; widthMm?: number; heightMm?: number }; rasterKey?: string };
        const source = attrs.source;
        if (!source?.pdfUrl || !source.pageNumber || !source.widthMm || !source.heightMm) continue;
        const sourceTab = source.tabId ? tabs.find((t) => t.id === source.tabId) : undefined;
        const sourcePage = sourceTab?.pages.find((p) => p.id === source.pageId) ?? sourceTab?.pages[(source.pageNumber ?? 1) - 1];
        const annotations: Annotation[] = (sourcePage?.annotations ?? []) as Annotation[];
        const widthPx = Math.max(64, Math.round(node.bounds.w * 1.5));
        const heightPx = Math.max(64, Math.round(node.bounds.h * 1.5));
        const key = `${source.pdfUrl}|${source.pageNumber}|${widthPx}`;
        const canvas = await rasterizePage({ pdfUrl: source.pdfUrl, pageNumber: source.pageNumber, widthPx, heightPx, quality: 1.2, pageWidthMm: source.widthMm, pageHeightMm: source.heightMm, annotations });
        if (cancelled || !canvas) continue;
        registerBitmap(key, canvas);
        registerBitmap(`node:${node.id}`, canvas);
        (node.attrs as Record<string, unknown>).rasterKey = key;
        registered.push(key);
        registered.push(`node:${node.id}`);
        changed = true;
      }
      if (changed && !cancelled) {
        rasterVersionRef.current += 1;
        setRasterVersion(rasterVersionRef.current);
      }
    };
    void run();
    return () => {
      cancelled = true;
      for (const key of registered) unregisterBitmap(key);
    };
  }, [activeId, initialScene, tabs]);

  const handleStateChange = useCallback(
    (state: WhiteboardStoreState) => {
      const current = useDocStore.getState().tabs.find((t) => t.id === activeId);
      if (!isAuthoringTab(current) || current.kind !== 'board') return;
      const next = mergeSceneIntoUdm(current.authoring.udm, state.scene);
      useDocStore.getState().updateAuthoringUdm(activeId, next);
    },
    [activeId],
  );

  if (!isAuthoringTab(tab) || tab.kind !== 'board') return null;

  return (
    <div className="w-full overflow-auto rounded-lg border border-[var(--border)] bg-white" data-testid="whiteboard-board-view" data-raster-version={rasterVersion}>
      <div className="flex items-center gap-2 border-b border-[var(--border)] p-2" data-testid="whiteboard-export-bar">
        <span className="text-[11px] text-muted">Export board:</span>
        <button type="button" className="chip h-7 px-2 text-[11px]" onClick={() => downloadBlob('board.png', dataUrlToBlob(exportBoardPng(initialScene)))}>PNG</button>
        <button type="button" className="chip h-7 px-2 text-[11px]" onClick={() => downloadBlob('board.svg', new Blob([exportBoardSvg(initialScene)], { type: 'image/svg+xml' }))}>SVG</button>
        <button type="button" className="chip h-7 px-2 text-[11px]" onClick={() => { void exportBoardPdf(initialScene).then((bytes) => downloadBlob('board.pdf', new Blob([bytes as BlobPart], { type: 'application/pdf' }))); }}>PDF</button>
      </div>
      <InteractiveCanvas
        key={`${activeId}:${rasterVersion}`}
        width={1200}
        height={800}
        initialState={{ scene: initialScene }}
        onStateChange={handleStateChange}
      />
    </div>
  );
}
