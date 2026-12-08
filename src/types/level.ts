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

/**
 * 预留：可旋转机关定义（Phase 3 使用）
 */
export interface MechanismDef {
  id: string;
  pivot: GridCoord;
  axis: 'x' | 'y' | 'z';
  blocks: BlockDef[];
  initialAngleDeg?: number;
}

/**
 * 关卡 JSON 数据结构
 */
export interface LevelData {
  id: string;
  name: string;
  description?: string;
  start: GridCoord;
  goal?: GridCoord;
  blocks: BlockDef[];
  mechanisms?: MechanismDef[];
}

/**
 * 相机视角模式
 */
export type CameraMode = 'orthographic' | 'perspective';

/**
 * 图节点与边类型（Phase 2 / Phase 3）
 */
export type EdgeType = 'physical' | 'illusion';

export interface WalkableNode {
  id: string;
  gridCoord: GridCoord;
  worldPos: Vec3;
  kind: BlockKind;
  mechanismId?: string;
}

export interface GraphEdge {
  from: string;
  to: string;
  type: EdgeType;
}

export interface PathStep {
  node: WalkableNode;
  edgeType: EdgeType | null;
}
