/**
 * 整数网格坐标 (x, y, z)
 * 约束：所有静态方块坐标必须严格为整数，避免浮点精度漂移。
 */
export interface GridCoord {
  x: number;
  y: number;
  z: number;
}

/**
 * 连续 3D 坐标（用于节点顶面中心与角色插值位置）
 */
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export type BlockKind = 'normal' | 'start' | 'goal' | 'decorative';

export interface BlockDef extends GridCoord {
  id?: string;
  walkable?: boolean;
  kind?: BlockKind;
  color?: string;
}

export type RotationAxis = 'x' | 'y' | 'z';

/**
 * 可旋转机关定义
 * blocks 中的坐标为相对于 pivot 的整数局部偏移。
 */
export interface MechanismDef {
  id: string;
  name?: string;
  pivot: GridCoord;
  axis: RotationAxis;
  blocks: BlockDef[];
  initialAngleDeg?: number;
  hideHandle?: boolean;
}

/**
 * 模式 A（标准规则）：当机关旋转到指定角度时触发的视觉错位边
 */
export interface IllusionRuleDef {
  id?: string;
  mechanismId: string;
  targetAngleDeg: number;
  fromNodeId: string;
  toNodeId: string;
  cameraAzimuthDeg?: number;
  cameraElevationDeg?: number;
}

/**
 * 关卡 JSON 数据结构
 */
export interface LevelData {
  id: string;
  name: string;
  description?: string;
  hint?: string;
  completionText?: string;
  enableHorizontalOrbit?: boolean;
  magneticAzimuths?: number[];
  magneticElevations?: number[];
  corridor?: {
    lamp: GridCoord;
    returnAzimuth: number;
    returnElevation: number;
    outbound: GridCoord[];
    inbound: GridCoord[];
  };
  cameraTarget?: Vec3;
  orthoFrustumHeight?: number;
  start: GridCoord;
  goal?: GridCoord;
  blocks: BlockDef[];
  mechanisms?: MechanismDef[];
  illusionRules?: IllusionRuleDef[];
}

/**
 * 相机视角模式
 */
export type CameraMode = 'orthographic' | 'perspective';

/**
 * 图节点与边类型
 */
export type EdgeType = 'physical' | 'illusion';

export type IllusionDetectionMode = 'rule' | 'projection';

export interface WalkableNode {
  id: string;
  gridCoord: GridCoord;
  worldPos: Vec3;
  kind: BlockKind;
  mechanismId?: string;
  localCoord?: GridCoord;
}

export interface IllusionEdgeLink {
  fromId: string;
  toId: string;
}

export interface PathStep {
  node: WalkableNode;
  edgeType: EdgeType | null;
}
