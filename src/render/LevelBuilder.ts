import * as THREE from 'three';
import type {
  BlockDef,
  BlockKind,
  GridCoord,
  LevelData,
  MechanismDef,
} from '../types/level';
import { makeCoordKey } from '../core/GraphManager';
import {
  BLOCK_PALETTES,
  type MonumentFacePalette,
  createCharacterShaderMaterial,
  createMonumentBlockMaterial,
} from './Shaders';

export interface BuiltMechanism {
  def: MechanismDef;
  group: THREE.Group;
  blockMeshes: THREE.Mesh[];
  interactiveMeshes: THREE.Mesh[];
}

export interface BuiltLevel {
  root: THREE.Group;
  blockMeshes: Map<string, THREE.Mesh>;
  mechanisms: Map<string, BuiltMechanism>;
  character: THREE.Group;
  fixtures?: ReturnType<typeof buildFixtures>;
}

const STATIC_EDGE_COLOR = 0xa89689;
const MECHANISM_EDGE_COLOR = 0x7392aa;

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

function createPaletteFromHex(hexStr: string): MonumentFacePalette {
  const base = new THREE.Color(hexStr);
  const top = base.clone().offsetHSL(0, -0.04, 0.08).getHex();
  const left = base.getHex();
  const right = base.clone().offsetHSL(0, 0.02, -0.11).getHex();
  const backLeft = base.clone().offsetHSL(0, 0.01, -0.06).getHex();
  const backRight = base.clone().offsetHSL(0, 0.02, -0.16).getHex();
  const bottom = base.clone().offsetHSL(0, 0.02, -0.24).getHex();
  return {
    top,
    left,
    right,
    backLeft,
    backRight,
    bottom,
    gradientTint: right,
  };
}

// 灯罩参与射线拾取，点击灯身与点击底座走到同一格。
function buildFixtures(root: THREE.Group, lamp: GridCoord, start: GridCoord) {
  const gate = new THREE.Group();
  gate.position.set(start.x, start.y + 0.5, start.z + 0.5);
  const brass = new THREE.MeshBasicMaterial({ color: 0xc48c50 });
  const enamel = new THREE.MeshBasicMaterial({ color: 0x335667 });
  for (const x of [-0.43, 0.43]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.74, 0.09), enamel);
    post.position.set(x, 0.37, 0);
    gate.add(post);
  }
  for (const y of [0.2, 0.51]) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.055, 0.06), brass);
    bar.position.y = y;
    gate.add(bar);
  }
  const beacon = new THREE.Mesh(new THREE.OctahedronGeometry(0.24),
    new THREE.MeshBasicMaterial({ color: 0xffae36 }));
  beacon.position.set(lamp.x, lamp.y + 0.91, lamp.z);
  beacon.userData = { nodeId: makeCoordKey(lamp), walkable: true };
  const halo = new THREE.Mesh(new THREE.RingGeometry(0.28, 0.35, 32),
    new THREE.MeshBasicMaterial({ color: 0xffcf70, side: THREE.DoubleSide }));
  halo.rotation.x = -Math.PI / 2;
  halo.position.set(lamp.x, lamp.y + 0.51, lamp.z);
  root.add(gate, beacon, halo);
  return { gate, beacon, halo };
}

export class LevelBuilder {
  private readonly boxGeometry = new THREE.BoxGeometry(1, 1, 1);
  private readonly edgesGeometry = new THREE.EdgesGeometry(this.boxGeometry);

  public build(
    level: LevelData,
    sharedResolution = new THREE.Vector2(1280, 720)
  ): BuiltLevel {
    assertIntegerCoord(level.start, 'level.start');
    if (level.goal) {
      assertIntegerCoord(level.goal, 'level.goal');
    }

    const root = new THREE.Group();
    root.name = `level-${level.id}`;

    const blockMeshes = new Map<string, THREE.Mesh>();
    const mechanisms = new Map<string, BuiltMechanism>();

    const staticEdgeMat = new THREE.LineBasicMaterial({
      color: STATIC_EDGE_COLOR,
      transparent: true,
      opacity: 0.36,
    });

    const mechEdgeMat = new THREE.LineBasicMaterial({
      color: MECHANISM_EDGE_COLOR,
      transparent: true,
      opacity: 0.48,
    });

    for (const block of level.blocks) {
      const nodeId = block.id ?? makeCoordKey(block);
      const mesh = this.createBlockMesh(block, staticEdgeMat, sharedResolution, {
        nodeId,
        isMechanism: false,
      });
      root.add(mesh);
      blockMeshes.set(nodeId, mesh);

      if (block.kind === 'goal') {
        root.add(this.createGoalAltarMark(block));
      }
    }

    for (const mech of level.mechanisms ?? []) {
      const builtMech = this.createMechanismGroup(
        mech,
        mechEdgeMat,
        sharedResolution,
        blockMeshes
      );
      root.add(builtMech.group);
      mechanisms.set(mech.id, builtMech);
    }

    const character = this.createCharacterMesh(level.start);
    root.add(character);

    const fixtures = level.corridor ? buildFixtures(root, level.corridor.lamp, level.start) : undefined;
    return { root, blockMeshes, mechanisms, character, fixtures };
  }

  private createGoalAltarMark(coord: GridCoord): THREE.Group {
    const marker = new THREE.Group();
    marker.position.set(coord.x, coord.y + 0.503, coord.z);

    const ringGeom = new THREE.RingGeometry(0.18, 0.25, 24);
    ringGeom.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xd96b52,
      transparent: true,
      opacity: 0.85,
    });
    const ring = new THREE.Mesh(ringGeom, ringMat);
    marker.add(ring);

    const dotGeom = new THREE.CircleGeometry(0.075, 16);
    dotGeom.rotateX(-Math.PI / 2);
    const dot = new THREE.Mesh(dotGeom, ringMat);
    marker.add(dot);

    return marker;
  }

  private createMechanismGroup(
    mech: MechanismDef,
    edgeMaterial: THREE.LineBasicMaterial,
    sharedResolution: THREE.Vector2,
    blockMeshes: Map<string, THREE.Mesh>
  ): BuiltMechanism {
    assertIntegerCoord(mech.pivot, `mechanism(${mech.id}).pivot`);

    const group = new THREE.Group();
    group.name = `mechanism-${mech.id}`;
    group.position.set(mech.pivot.x, mech.pivot.y, mech.pivot.z);

    const initialRad = THREE.MathUtils.degToRad(mech.initialAngleDeg ?? 0);
    group.rotation[mech.axis] = initialRad;

    const mechBlockMeshes: THREE.Mesh[] = [];
    const interactiveMeshes: THREE.Mesh[] = [];

    for (const localBlock of mech.blocks) {
      const localKey = makeCoordKey(localBlock);
      const nodeId = localBlock.id ?? `${mech.id}:${localKey}`;
      const mesh = this.createBlockMesh(
        localBlock,
        edgeMaterial,
        sharedResolution,
        {
          nodeId,
          isMechanism: true,
          mechanismId: mech.id,
        }
      );

      group.add(mesh);
      blockMeshes.set(nodeId, mesh);
      mechBlockMeshes.push(mesh);
      interactiveMeshes.push(mesh);
    }

    const handleMeshes = mech.hideHandle ? [] : this.createRotaryHandle(mech.id, sharedResolution);
    for (const handle of handleMeshes) {
      group.add(handle);
      interactiveMeshes.push(handle);
    }

    return {
      def: mech,
      group,
      blockMeshes: mechBlockMeshes,
      interactiveMeshes,
    };
  }

  /**
   * 在机关转轴下方生成纪念碑谷风格的旋转轮轴把手，便于辨识与拖拽旋转。
   */
  private createRotaryHandle(
    mechanismId: string,
    sharedResolution: THREE.Vector2
  ): THREE.Mesh[] {
    const handleMat = createMonumentBlockMaterial(
      BLOCK_PALETTES.handle,
      sharedResolution
    );
    const meshes: THREE.Mesh[] = [];

    const shaftGeom = new THREE.CylinderGeometry(0.16, 0.16, 0.85, 16);
    const shaft = new THREE.Mesh(shaftGeom, handleMat);
    shaft.position.set(0, -0.85, 0);
    shaft.userData = {
      mechanismId,
      isHandle: true,
      walkable: false,
    };
    meshes.push(shaft);

    const spokeGeom = new THREE.CylinderGeometry(0.06, 0.06, 0.9, 12);
    const spokeA = new THREE.Mesh(spokeGeom, handleMat);
    spokeA.rotation.z = Math.PI / 2;
    spokeA.position.set(0, -0.95, 0);
    spokeA.userData = { mechanismId, isHandle: true, walkable: false };
    meshes.push(spokeA);

    const spokeB = new THREE.Mesh(spokeGeom, handleMat);
    spokeB.rotation.x = Math.PI / 2;
    spokeB.position.set(0, -0.95, 0);
    spokeB.userData = { mechanismId, isHandle: true, walkable: false };
    meshes.push(spokeB);

    return meshes;
  }

  private createBlockMesh(
    block: BlockDef,
    edgeMaterial: THREE.LineBasicMaterial,
    sharedResolution: THREE.Vector2,
    meta: {
      nodeId: string;
      isMechanism: boolean;
      mechanismId?: string;
    }
  ): THREE.Mesh {
    assertIntegerCoord(block, `block(${meta.nodeId})`);

    const kind: BlockKind = block.kind ?? 'normal';
    let palette: MonumentFacePalette;
    if (block.color) {
      palette = createPaletteFromHex(block.color);
    } else if (meta.isMechanism) {
      palette = BLOCK_PALETTES.mechanism;
    } else {
      palette = BLOCK_PALETTES[kind];
    }

    const material = createMonumentBlockMaterial(palette, sharedResolution);

    const mesh = new THREE.Mesh(this.boxGeometry, material);
    mesh.position.set(block.x, block.y, block.z);
    mesh.userData = {
      nodeId: meta.nodeId,
      gridCoord: { x: block.x, y: block.y, z: block.z },
      walkable: block.walkable !== false && kind !== 'decorative',
      kind,
      isMechanism: meta.isMechanism,
      mechanismId: meta.mechanismId,
    };

    const wireframe = new THREE.LineSegments(this.edgesGeometry, edgeMaterial);
    mesh.add(wireframe);

    return mesh;
  }

  /**
   * 创建胶囊体角色，使用风格化边缘光着色器，站立在起点方块顶面 (y + 0.5) 上。
   */
  private createCharacterMesh(start: GridCoord): THREE.Group {
    const group = new THREE.Group();
    group.name = 'player-character';

    const radius = 0.22;
    const bodyHeight = 0.46;
    const capsuleGeom = new THREE.CapsuleGeometry(radius, bodyHeight, 8, 16);
    const bodyMat = createCharacterShaderMaterial(0xffffff, 0xd8dee6, 0xfff8f0);

    const body = new THREE.Mesh(capsuleGeom, bodyMat);
    body.position.y = 0.45;
    group.add(body);

    const hatGeom = new THREE.ConeGeometry(0.18, 0.28, 16);
    const hatMat = createCharacterShaderMaterial(0xf07f62, 0xb84a36, 0xffd5c8);
    const hat = new THREE.Mesh(hatGeom, hatMat);
    hat.position.y = 0.96;
    group.add(hat);

    group.position.set(start.x, start.y + 0.5, start.z);
    return group;
  }

  public disposeBuiltLevel(built: BuiltLevel): void {
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();

    built.root.traverse((obj: THREE.Object3D) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments) {
        if (
          obj.geometry !== this.boxGeometry &&
          obj.geometry !== this.edgesGeometry
        ) {
          geometries.add(obj.geometry);
        }
        if (Array.isArray(obj.material)) {
          for (const m of obj.material) materials.add(m);
        } else if (obj.material) {
          materials.add(obj.material);
        }
      }
    });

    for (const geom of geometries) geom.dispose();
    for (const mat of materials) mat.dispose();
  }

  public dispose(): void {
    this.boxGeometry.dispose();
    this.edgesGeometry.dispose();
  }
}
