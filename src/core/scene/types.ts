export type SceneShape = 'rect' | 'circle' | 'line' | 'image' | 'sprite'

export interface SceneSpriteOpts {
  sheetUrl: string
  frames: number
  fps?: number
  loop?: boolean
}

export interface SceneTimelineStep {
  anim?: SceneAnimation
  waitMs?: number
}

export interface SceneCommand {
  seq: number
  type: 'frame' | 'batch' | 'burst' | 'popup' | 'shockwave' | 'flash' | 'shake' | 'sequence' | 'camera' | 'resetCamera' | 'clear' | 'event'
  nodes?: readonly SceneNode[]
  clearedIds?: readonly number[]
  anims?: readonly SceneNodeAnimEntry[]
  cx?: number
  cy?: number
  count?: number
  palette?: readonly string[]
  radius?: number
  size?: number
  color?: string
  text?: string
  intensity?: number
  durationMs?: number
  id?: number
  steps?: readonly SceneTimelineStep[]
  camera?: SceneCameraState
  event?: SceneRawEvent
}

export type SceneAnchor = 'top-left' | 'center'

export type SceneInputMode = 'drag' | 'orbit'

export type SceneAnimPreset =
  | 'pop'
  | 'pulse'
  | 'shake'
  | 'recoil'
  | 'floatUp'
  | 'burst'
  | 'flip'
  | 'slideTo'
  | 'arcTo'
  | 'bounce'
  | 'spring'
  | 'spin'
  | 'fadeIn'
  | 'fadeOut'

export interface SceneCameraState {
  x?: number
  y?: number
  zoom?: number
  rx?: number
  ry?: number
  rz?: number
  durationMs?: number
}

export interface SceneAnimation {
  preset: SceneAnimPreset
  durationMs?: number
  delayMs?: number
  dx?: number
  dy?: number
  scale?: number
  rotation?: number
}

export interface SceneDrawOpts {
  color?: string
  strokeColor?: string
  strokeWidth?: number
  shadow?: string
  radius?: string
  opacity?: number
  z?: number
  zIndex?: number
  rotation?: number
  rx?: number
  ry?: number
  anchor?: SceneAnchor
  text?: string
  textColor?: string
  src?: string
  sprite?: SceneSpriteOpts
}

export interface SceneNode {
  id: number
  shape: SceneShape
  x: number
  y: number
  z?: number
  width: number
  height: number
  rotation?: number
  rx?: number
  ry?: number
  matrix?: string
  opacity?: number
  color?: string
  strokeColor?: string
  strokeWidth?: number
  shadow?: string
  radius?: string
  zIndex?: number
  anchor?: SceneAnchor
  text?: string
  textColor?: string
  src?: string
  sprite?: SceneSpriteOpts
}

export interface SceneHitResult {
  nodeId: number
  localX: number
  localY: number
}

export interface SceneNodeAnimEntry {
  id: number
  anim: SceneAnimation
}

export interface SceneAnimEndPayload {
  id: number
  preset: SceneAnimPreset
}

export interface SceneGridRect {
  left: number
  top: number
  width: number
  height: number
}

export interface SceneCell {
  row: number
  col: number
}

export interface SceneRawEvent {
  type: 'start' | 'move' | 'end' | 'tap' | 'orbit'
  x: number
  y: number
}

export interface SceneGesturePayload {
  type: 'start' | 'move' | 'end' | 'tap' | 'orbit'
  x: number
  y: number
  row: number
  col: number
  changedCell: boolean
}

export interface SceneSegmentStyle {
  midX: number
  midY: number
  length: number
  angleDeg: number
}
