import {
  createScene2DContext,
  type Canvas2DAdapter,
  type CanvasFlushHandler,
  type CanvasFlushPayload,
} from './canvas2dAdapter';

export interface MacleSceneHost {
  width: number;
  height: number;
  poolSize?: number;
  flush: CanvasFlushHandler;
}

const sceneRegistry = new Map<string, MacleSceneHost>();

export function registerMacleScene(canvasId: string, host: MacleSceneHost): void {
  sceneRegistry.set(canvasId, host);
}

export function unregisterMacleScene(canvasId: string): void {
  sceneRegistry.delete(canvasId);
}

export function getRegisteredMacleScene(canvasId: string): MacleSceneHost | undefined {
  return sceneRegistry.get(canvasId);
}

export interface CreateCanvasContextOptions {
  width?: number;
  height?: number;
  poolSize?: number;
  onFlush?: CanvasFlushHandler;
}

/**
 * Drop-in `uni.createCanvasContext(canvasId)` runtime shim backed by
 * `Canvas2DAdapter` + `SvgLayer`. Looks up a mounted `MacleScene` host by
 * `canvasId` and flushes `{ nodes, clearedIds, svgDataUri }` in one batch on `draw()`.
 */
export function createMacleCanvasContext(
  canvasId: string,
  options: CreateCanvasContextOptions = {}
): Canvas2DAdapter {
  const host = sceneRegistry.get(canvasId);
  const width = options.width ?? host?.width ?? 300;
  const height = options.height ?? host?.height ?? 150;
  const poolSize = options.poolSize ?? host?.poolSize ?? 64;
  const onFlush: CanvasFlushHandler = (payload: CanvasFlushPayload) => {
    if (options.onFlush) options.onFlush(payload);
    else if (host) host.flush(payload);
  };
  return createScene2DContext(width, height, poolSize, onFlush);
}
