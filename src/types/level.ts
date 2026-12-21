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

/** 方块语义类型：普通 / 起点 / 终点 / 纯装饰（不参与寻路） */
export type BlockKind = 'normal' | 'start' | 'goal' | 'decorative';

/**
 * 单个方块定义。
 * 静态方块使用世界整数坐标；机关方块使用相对 pivot 的整数局部坐标。
 */
export interface BlockDef extends GridCoord {
  /** 节点唯一 id；省略时由坐标自动生成 */
  id?: string;
  /** 是否可行走，默认 true；false 时不注册为图节点 */
  walkable?: boolean;
  /** 方块语义类型，默认 normal */
  kind?: BlockKind;
  /** 可选十六进制颜色，覆盖默认调色板 */
  color?: string;
}

/** 机关旋转轴 */
export type RotationAxis = 'x' | 'y' | 'z';

/**
 * 可旋转机关定义
 * blocks 中的坐标为相对于 pivot 的整数局部偏移。
 */
export interface MechanismDef {
  /** 机关唯一 id，同时用于节点 id 前缀与 HUD 按钮绑定 */
  id: string;
  /** 机关显示名称 */
  name?: string;
  /** 旋转中心（整数世界坐标） */
  pivot: GridCoord;
  /** 旋转轴，当前关卡均使用 y 轴 */
  axis: RotationAxis;
  /** 组成机关的方块，坐标为相对 pivot 的整数局部偏移 */
  blocks: BlockDef[];
  /** 初始角度，默认 0°，逻辑层会归一化到 90° 倍数 */
  initialAngleDeg?: number;
  /** 是否隐藏轮轴把手；第 3 关的桥仅通过拖拽/按钮旋转 */
  hideHandle?: boolean;
}

/**
 * 模式 A（标准规则）：当机关旋转到指定角度时触发的视觉错位边
 */
export interface IllusionRuleDef {
  /** 规则 id，便于调试与日志定位 */
  id?: string;
  /** 触发该规则的机关 id */
  mechanismId: string;
  /** 机关需要吸附到的目标角度（90° 倍数） */
  targetAngleDeg: number;
  /** 错位边起点节点 id */
  fromNodeId: string;
  /** 错位边终点节点 id */
  toNodeId: string;
  /** 规则要求的相机方位角；省略时按标准等轴测 45° 处理 */
  cameraAzimuthDeg?: number;
  /** 规则要求的相机俯仰角（度）；省略时按标准 35.264° 校验 */
  cameraElevationDeg?: number;
}

/**
 * 关卡 JSON 数据结构
 */
export interface LevelData {
  /** 关卡唯一 id */
  id: string;
  /** 关卡显示名称 */
  name: string;
  /** 关卡描述 */
  description?: string;
  /** 操作提示，显示在左上 HUD */
  hint?: string;
  /** 通关文案，显示在底部浮窗 */
  completionText?: string;
  /** 是否默认开启水平单轴旋转实验视角 */
  enableHorizontalOrbit?: boolean;
  /** 水平旋转的磁吸目标角度列表 */
  magneticAzimuths?: number[];
  /** 俯仰角磁吸目标角度列表（双轴关卡使用） */
  magneticElevations?: number[];
  /**
   * 第 3 关“错位回廊”配置：
   * - lamp：金灯所在世界坐标；
   * - outbound / inbound：去程与回程接缝的两端世界坐标；
   * - returnAzimuth / returnElevation：回程要求的相机方位角与俯仰角。
   */
  corridor?: {
    lamp: GridCoord;
    returnAzimuth: number;
    returnElevation: number;
    outbound: GridCoord[];
    inbound: GridCoord[];
  };
  /** 正交相机注视点 */
  cameraTarget?: Vec3;
  /** 正交视锥高度（世界单位） */
  orthoFrustumHeight?: number;
  /** 角色起点（整数网格坐标） */
  start: GridCoord;
  /** 终点坐标（可选，用于数据校验） */
  goal?: GridCoord;
  /** 静态方块列表 */
  blocks: BlockDef[];
  /** 可旋转机关列表 */
  mechanisms?: MechanismDef[];
  /** 模式 A 使用的错位规则列表 */
  illusionRules?: IllusionRuleDef[];
}

/**
 * 相机视角模式
 */
export type CameraMode = 'orthographic' | 'perspective';

/**
 * 图节点与边类型
 */
/** 图的边类型：物理相邻边 / 视觉错位边 */
export type EdgeType = 'physical' | 'illusion';

/** 错位判定模式：规则判定 / 正交投影判定 */
export type IllusionDetectionMode = 'rule' | 'projection';

/**
 * 可行走图节点。
 * worldPos 为方块顶面中心（gridCoord.y + 0.5），角色插值与相机投影均使用该坐标。
 */
export interface WalkableNode {
  /** 节点唯一 id */
  id: string;
  /** 当前世界整数网格坐标（机关节点会随旋转更新） */
  gridCoord: GridCoord;
  /** 方块顶面中心世界坐标 */
  worldPos: Vec3;
  /** 方块语义类型 */
  kind: BlockKind;
  /** 所属机关 id；静态方块为 undefined */
  mechanismId?: string;
  /** 机关方块相对 pivot 的局部坐标，用于重算世界坐标 */
  localCoord?: GridCoord;
}

/** IllusionDetector 输出的无向错位边 */
export interface IllusionEdgeLink {
  fromId: string;
  toId: string;
}

/**
 * BFS 路径中的一步。
 * edgeType 表示“如何到达 node”：起点为 null，后续为 physical 或 illusion。
 */
export interface PathStep {
  node: WalkableNode;
  edgeType: EdgeType | null;
}
