// 第 3 关“错位回廊”回归测试：
// 校验两组接缝角度、蓝桥/金桥各 90°/270° 落位下的投影判定、过场状态、门锁与寻路。
import assert from 'node:assert/strict';
import { OrthographicCamera, Vector3 } from 'three';
import { GraphManager } from '../src/core/GraphManager';
import { IllusionDetector } from '../src/core/IllusionDetector';
import { CharacterController } from '../src/core/CharacterController';
import { Corridor } from '../src/core/Corridor';
import { seamAngles } from '../src/core/illusionMath';
import level from '../src/levels/level3.json';
import type { LevelData } from '../src/types/level';

// 去程接缝：高台金灯两侧对应点的连线应产生关卡配置的磁吸方位角与俯仰角
const angles = seamAngles({ x: 2.5, y: 0.5, z: 0 }, { x: 4.5, y: 2.5, z: 1 })!;
assert.ok(Math.abs(angles.azimuth - level.magneticAzimuths[0]) < 1e-6);
assert.ok(Math.abs(angles.elevation - level.magneticElevations[0]) < 1e-6);
// 回程接缝：低层回廊与金桥对应点的连线应产生关卡配置的回程角度
const back = seamAngles({ x: 2.5, y: 0.5, z: 4 }, { x: 3.5, y: 2.5, z: 7 })!;
assert.ok(Math.abs(back.azimuth - level.corridor.returnAzimuth) < 1e-6);
assert.ok(Math.abs(back.elevation - level.corridor.returnElevation) < 1e-6);
// 覆盖蓝桥/金桥各自 90° 与 270° 两种等价落位
for (const rotation of [90, 270]) for (const gold of [90, 270]) {
  const graph = new GraphManager();
  graph.buildFromLevel(level as LevelData);
  const state = new Corridor(level.corridor);
  const h = level.orthoFrustumHeight / 2;
  const camera = new OrthographicCamera(-h * 16 / 9, h * 16 / 9, h, -h, 0.1, 200);
  const detector = new IllusionDetector({ mode: 'projection', rules: [], orthoCamera: camera });
  // 设置正交相机球坐标视角并刷新错位边，返回目标指向相机的单位向量
  function aim(az: number, pitch: number) {
    const dir = new Vector3().setFromSphericalCoords(1, (90 - pitch) * Math.PI / 180, az * Math.PI / 180);
    camera.position.copy(dir).multiplyScalar(35);
    camera.lookAt(0, 0, 0);
    graph.setIllusionEdges(state.filter(graph, detector.detect(graph)));
    return dir;
  }
  const { azimuth, elevation } = angles;
  const start = graph.getNodeAtCoord(level.start)!;
  const goal = graph.getNodeAtCoord(level.goal)!;
  const lamp = graph.getNodeAtCoord(level.corridor.lamp)!;
  graph.setMechanismState('return', 0, false);
  aim(azimuth, elevation);
  assert.ok(!state.inbound && !state.outbound);
  graph.setMechanismState('bridge', rotation, true);
  // 蓝桥转向后，只有准确的双轴视角才能接通去程接缝
  for (const [az, pitch] of [[45, 35.264], [azimuth + 5, elevation], [azimuth, elevation - 5]]) {
    aim(az, pitch);
    assert.equal(graph.findPath(start.id, lamp.id), null);
  }
  const player = new CharacterController(start);
  player.onStep = (from, to) => state.step(graph, from, to);
  // 按当前错位边寻路并逐帧推进，直到角色到达指定节点
  const walk = (id: string, view: Vector3, steps: number) => {
    const path = graph.findPath(player.getCurrentNodeId(), id)!;
    assert.equal(path.length - 1, steps);
    player.setViewDirection(view);
    player.setPath(path);
    for (let i = 0; i < 600; ++i) player.update(1 / 60);
    assert.equal(player.getCurrentNodeId(), id);
  };
  const view = aim(azimuth, elevation);
  assert.ok(!state.inbound && state.outbound);
  // 未点灯时门锁阻断起点到终点的直接捷径
  assert.equal(graph.findPath(start.id, goal.id), null);
  walk(lamp.id, view, 8);
  assert.ok(state.lit && state.shifting);
  // 过场前 0.25s 金桥尚未升起，1.5s 后折叠/升起进度均为 1
  graph.setMechanismState('bridge', 0, false);
  assert.deepEqual(state.advance(0.25).lift, 0);
  assert.deepEqual(state.advance(1.25), { fold: 1, lift: 1 });
  graph.setMechanismState('bridge', rotation + 90, true);
  graph.setMechanismState('return', 0, true);
  aim(back.azimuth, back.elevation);
  assert.equal(graph.findPath(lamp.id, goal.id), null);
  graph.setMechanismState('return', gold, true);
  // 回程需要同时匹配回程方位角与俯仰角
  for (const [az, pitch] of [[azimuth, elevation], [back.azimuth, elevation], [azimuth, back.elevation]]) {
    aim(az, pitch);
    assert.equal(graph.findPath(lamp.id, goal.id), null);
  }
  const returnView = aim(back.azimuth, back.elevation);
  assert.ok(state.inbound && !state.outbound);
  assert.equal(graph.findPath(lamp.id, goal.id, false), null);
  walk(goal.id, returnView, 14);
  assert.ok(state.returned);
  // 完成回程后解除门锁，起点与终点恢复一步物理边；重建关卡后门锁重新生效
  graph.openGate();
  assert.ok(graph.hasPhysicalEdge(start.id, goal.id));
  graph.buildFromLevel(level as LevelData);
  assert.ok(!graph.hasPhysicalEdge(start.id, goal.id));
  console.log('PASS', rotation, gold);
}
