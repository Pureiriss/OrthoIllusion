import * as THREE from 'three';
import type { BlockDef, BlockKind, GridCoord, LevelData } from '../types/level';

export interface BuiltLevel {
  root: THREE.Group;
  blockMeshes: Map<string, THREE.Mesh>;
  character: THREE.Group;
}

const PALETTE: Record<BlockKind, number> = {
  normal: 0xf0e4d7,
  start: 0xa8d5c2,
  goal: 0xf4a896,
  decorative: 0xd6dfe6,
};

const EDGE_LINE_COLOR = 0xc5b8aa;

export function coordKey(coord: GridCoord): string {
  return `${coord.x},${coord.y},${coord.z}`;
}

function assertIntegerCoord(coord: GridCoord, context: string): void {
  if (
    !Number.isInteger(coord.x) ||
    !Number.isInteger(coord.y) ||
    !Number.isInteger(coord.z)
  ) {
    throw new Error(
      `[LevelBuilder] ${context} 坐标必须为整数，收到 (${coord.x}, ${coord.y}, ${coord.z})`
    );
  }
}

export class LevelBuilder {
  private readonly boxGeometry = new THREE.BoxGeometry(1, 1, 1);
  private readonly edgesGeometry = new THREE.EdgesGeometry(this.boxGeometry);

  public build(level: LevelData): BuiltLevel {
    assertIntegerCoord(level.start, 'level.start');
    if (level.goal) {
      assertIntegerCoord(level.goal, 'level.goal');
    }

    const root = new THREE.Group();
    root.name = `level-${level.id}`;

    const blockMeshes = new Map<string, THREE.Mesh>();
    const edgeMaterial = new THREE.LineBasicMaterial({
      color: EDGE_LINE_COLOR,
      transparent: true,
      opacity: 0.45,
    });

    for (const block of level.blocks) {
      const mesh = this.createBlockMesh(block, edgeMaterial);
      root.add(mesh);
      blockMeshes.set(coordKey(block), mesh);
    }

    const character = this.createCharacterMesh(level.start);
    root.add(character);

    return { root, blockMeshes, character };
  }

  private createBlockMesh(
    block: BlockDef,
    edgeMaterial: THREE.LineBasicMaterial
  ): THREE.Mesh {
    assertIntegerCoord(block, `block(${block.id ?? 'unnamed'})`);

    const kind: BlockKind = block.kind ?? 'normal';
    const color = block.color ? new THREE.Color(block.color) : new THREE.Color(PALETTE[kind]);

    const material = new THREE.MeshLambertMaterial({
      color,
    });

    const mesh = new THREE.Mesh(this.boxGeometry, material);
    mesh.position.set(block.x, block.y, block.z);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.userData = {
      gridCoord: { x: block.x, y: block.y, z: block.z },
      walkable: block.walkable !== false,
      kind,
    };

    const wireframe = new THREE.LineSegments(this.edgesGeometry, edgeMaterial);
    mesh.add(wireframe);

    return mesh;
  }

  /**
   * 创建胶囊体角色，站立在起点方块顶面 (y + 0.5) 上。
   */
  private createCharacterMesh(start: GridCoord): THREE.Group {
    const group = new THREE.Group();
    group.name = 'player-character';

    const radius = 0.22;
    const bodyHeight = 0.46;
    const capsuleGeom = new THREE.CapsuleGeometry(radius, bodyHeight, 8, 16);
    const bodyMat = new THREE.MeshLambertMaterial({ color: 0xffffff });

    const body = new THREE.Mesh(capsuleGeom, bodyMat);
    // 胶囊体总高 = 2 * radius + bodyHeight = 0.90，底面接触 y = start.y + 0.5
    body.position.y = 0.45;
    body.castShadow = false;
    body.receiveShadow = false;
    group.add(body);

    // 极简珊瑚色圆锥帽饰，增强方向感与纪念碑谷剪影辨识度
    const hatGeom = new THREE.ConeGeometry(0.18, 0.28, 16);
    const hatMat = new THREE.MeshLambertMaterial({ color: 0xd96b52 });
    const hat = new THREE.Mesh(hatGeom, hatMat);
    hat.position.y = 0.96;
    hat.castShadow = false;
    hat.receiveShadow = false;
    group.add(hat);

    group.position.set(start.x, start.y + 0.5, start.z);
    return group;
  }

  public dispose(): void {
    this.boxGeometry.dispose();
    this.edgesGeometry.dispose();
  }
}
