/**
 * 整数网格坐标 (x, y, z)
 * 约束：所有静态方块坐标必须严格为整数，避免浮点精度漂移。
 */
export interface GridCoord {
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
