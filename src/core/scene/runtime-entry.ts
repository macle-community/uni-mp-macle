import { createScene2DContext, type Canvas2DAdapter, type CanvasFlushPayload } from './canvas2dAdapter';
import { applyNodeToSlot, makeEmptySlot } from './styles';

interface MacleSceneRef {
  data?: { poolSize?: number; width?: number; height?: number };
  applyFrame?: (payload: {
    nodes: Array<{
      id: number;
      style: string;
      innerStyle: string;
      src: string;
      spriteStyle: string;
      text: string;
      textStyle: string;
    }>;
    clearedIds: number[];
    svgDataUri: string;
  }) => void;
}

interface SelectableHost {
  selectComponent?: (selector: string) => MacleSceneRef | null | undefined;
}

function resolveSceneComponent(canvasId: string, componentInstance?: SelectableHost): MacleSceneRef | null {
  const selector = `#${canvasId}`;
  if (componentInstance && typeof componentInstance.selectComponent === 'function') {
    const found = componentInstance.selectComponent(selector);
    if (found) return found;
  }
  const host = globalThis as { getCurrentPages?: () => SelectableHost[] };
  if (typeof host.getCurrentPages === 'function') {
    const pages = host.getCurrentPages();
    const current = Array.isArray(pages) && pages.length > 0 ? pages[pages.length - 1] : undefined;
    if (current && typeof current.selectComponent === 'function') {
      const found = current.selectComponent(selector);
      if (found) return found;
    }
  }
  return null;
}

function toNativeNodes(payload: CanvasFlushPayload) {
  const out = [];
  for (const node of payload.nodes) {
    const view = applyNodeToSlot(makeEmptySlot(node.id), node);
    if (!view) continue;
    out.push({
      id: view.id,
      style: view.style,
      innerStyle: view.innerStyle,
      src: view.imgSrc,
      spriteStyle: view.spriteStyle,
      text: view.text,
      textStyle: view.textStyle,
    });
  }
  return out;
}

export function createCanvasContext(canvasId: string, componentInstance?: SelectableHost): Canvas2DAdapter {
  const comp = resolveSceneComponent(canvasId, componentInstance);
  const width = comp?.data?.width ?? 300;
  const height = comp?.data?.height ?? 150;
  const poolSize = comp?.data?.poolSize ?? 64;

  return createScene2DContext(width, height, poolSize, (payload) => {
    const target = comp ?? resolveSceneComponent(canvasId, componentInstance);
    if (!target || typeof target.applyFrame !== 'function') return;
    target.applyFrame({
      nodes: toNativeNodes(payload),
      clearedIds: payload.clearedIds,
      svgDataUri: payload.svgDataUri,
    });
  });
}
