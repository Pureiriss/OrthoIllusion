/**
 * 错位接缝几何工具（纯数学，不依赖 Three.js）。
 * 核心思想：两方块在相机视平面上的位移方向，决定角色从当前方块哪一条边走出、
 * 从目标方块哪一条边进入；把“3D 位移”投影到视平面后，选择最接近的基本方向。
 */
import type { Vec3 } from '../types/level';

/** 方块顶面的四个基本水平方向（+X / -X / +Z / -Z） */
export const CARDINAL_DIRS: ReadonlyArray<Vec3> = [
  { x: 1, y: 0, z: 0 },
  { x: -1, y: 0, z: 0 },
  { x: 0, y: 0, z: 1 },
  { x: 0, y: 0, z: -1 },
];

/** 一条错位边在视觉上的接缝信息 */
export interface IllusionSeamInfo {
  /** 起点方块侧的接缝边缘点（世界坐标） */
  entryEdge: Vec3;
  /** 目标方块侧的接缝边缘点（世界坐标） */
  exitEdge: Vec3;
  /** 起点方块的出边方向；退化时为 null */
  startDir: Vec3 | null;
  /** 目标方块的入边方向（由目标指向起点）；退化时为 null */
  endDir: Vec3 | null;
}

function dotVec3(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

/**
 * 将向量投影到相机视平面：减去其在视线方向上的分量。
 * viewDir 必须为单位向量（目标指向相机）。
 */
export function projectOntoViewPlane(v: Vec3, viewDir: Vec3): Vec3 {
  const proj = dotVec3(v, viewDir);
  return {
    x: v.x - proj * viewDir.x,
    y: v.y - proj * viewDir.y,
    z: v.z - proj * viewDir.z,
  };
}

/**
 * 在四个基本方向中，选出投影到视平面后与 targetProj 方向余弦最大的一个。
 * 若目标投影退化（长度 < 1e-3）返回 null。
 */
export function pickBestProjectedCardinal(
  targetProj: Vec3,
  viewDir: Vec3
): Vec3 | null {
  const targetLen = Math.hypot(targetProj.x, targetProj.y, targetProj.z);
  if (targetLen < 1e-3) return null;

  let bestDir: Vec3 | null = null;
  let bestCos = -Infinity;

  for (const dir of CARDINAL_DIRS) {
    // 与视线平行的方向投影后会退化为零向量，直接跳过
    const dirProj = projectOntoViewPlane(dir, viewDir);
    const dirLen = Math.hypot(dirProj.x, dirProj.y, dirProj.z);
    if (dirLen < 1e-5) continue;

    // 余弦相似度：越大表示该基本方向在视平面上越接近目标位移
    const cosSim = dotVec3(targetProj, dirProj) / (targetLen * dirLen);
    if (cosSim > bestCos) {
      bestCos = cosSim;
      bestDir = dir;
    }
  }

  return bestDir;
}

/**
 * 计算两节点在正交相机视图方向下的视觉接缝边缘中点。
 * 步骤：
 * 1. 求起点到终点的 3D 位移并投影到视平面；
 * 2. 选起点方块的出边方向 startDir；
 * 3. 用反向投影位移选目标方块的入边方向 endDir；
 * 4. 边缘点 = 节点中心 + 0.5 * 方向（即顶面边的中点）。
 */
export function computeIllusionSeam(
  startPos: Vec3,
  endPos: Vec3,
  viewDir: Vec3
): IllusionSeamInfo {
  const diff: Vec3 = {
    x: endPos.x - startPos.x,
    y: endPos.y - startPos.y,
    z: endPos.z - startPos.z,
  };
  const projDiff = projectOntoViewPlane(diff, viewDir);
  // 起点出口方向：视觉上朝向目标方块的一侧
  const startDir = pickBestProjectedCardinal(projDiff, viewDir);

  if (!startDir) {
    return {
      entryEdge: { ...startPos },
      exitEdge: { ...endPos },
      startDir: null,
      endDir: null,
    };
  }

  const negProjDiff: Vec3 = {
    x: -projDiff.x,
    y: -projDiff.y,
    z: -projDiff.z,
  };
  // 目标入口方向：视觉上朝向起点方块的一侧；退化时取 startDir 反向
  const endDir = pickBestProjectedCardinal(negProjDiff, viewDir) ?? {
    x: -startDir.x,
    y: 0,
    z: -startDir.z,
  };

  return {
    entryEdge: {
      x: startPos.x + 0.5 * startDir.x,
      y: startPos.y,
      z: startPos.z + 0.5 * startDir.z,
    },
    exitEdge: {
      x: endPos.x + 0.5 * endDir.x,
      y: endPos.y,
      z: endPos.z + 0.5 * endDir.z,
    },
    startDir,
    endDir,
  };
}

/**
 * 给定同一接缝的两个对应点，求正交相机从目标指向相机的候选角。
 * 以较高点为基准确定视线方向，返回方位角（0~360°）与俯仰角（0~90°）；
 * 两点在同一竖直线上时无法确定方位，返回 null。
 */
export function seamAngles(a: Vec3, b: Vec3) {
  const sign = b.y < a.y ? -1 : 1;
  const x = sign * (b.x - a.x);
  const z = sign * (b.z - a.z);
  const horizontal = Math.hypot(x, z);
  if (horizontal < 1e-6) return null;
  return {
    azimuth: (Math.atan2(x, z) * 180 / Math.PI + 360) % 360,
    elevation: Math.atan2(Math.abs(b.y - a.y), horizontal) * 180 / Math.PI,
  };
}
