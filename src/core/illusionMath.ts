import type { Vec3 } from '../types/level';

export const CARDINAL_DIRS: ReadonlyArray<Vec3> = [
  { x: 1, y: 0, z: 0 },
  { x: -1, y: 0, z: 0 },
  { x: 0, y: 0, z: 1 },
  { x: 0, y: 0, z: -1 },
];

export interface IllusionSeamInfo {
  entryEdge: Vec3;
  exitEdge: Vec3;
  startDir: Vec3 | null;
  endDir: Vec3 | null;
}

function dotVec3(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function projectOntoViewPlane(v: Vec3, viewDir: Vec3): Vec3 {
  const proj = dotVec3(v, viewDir);
  return {
    x: v.x - proj * viewDir.x,
    y: v.y - proj * viewDir.y,
    z: v.z - proj * viewDir.z,
  };
}

export function pickBestProjectedCardinal(
  targetProj: Vec3,
  viewDir: Vec3
): Vec3 | null {
  const targetLen = Math.hypot(targetProj.x, targetProj.y, targetProj.z);
  if (targetLen < 1e-3) return null;

  let bestDir: Vec3 | null = null;
  let bestCos = -Infinity;

  for (const dir of CARDINAL_DIRS) {
    const dirProj = projectOntoViewPlane(dir, viewDir);
    const dirLen = Math.hypot(dirProj.x, dirProj.y, dirProj.z);
    if (dirLen < 1e-5) continue;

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

/** 给定同一接缝的两个对应点，求正交相机从目标指向相机的候选角。 */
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
