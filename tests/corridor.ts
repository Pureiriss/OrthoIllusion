import assert from 'node:assert/strict';
import { OrthographicCamera, Vector3 } from 'three';
import { GraphManager } from '../src/core/GraphManager';
import { IllusionDetector } from '../src/core/IllusionDetector';
import { CharacterController } from '../src/core/CharacterController';
import { Corridor } from '../src/core/Corridor';
import { seamAngles } from '../src/core/illusionMath';
import level from '../src/levels/level3.json';
import type { LevelData } from '../src/types/level';

const angles = seamAngles({ x: 2.5, y: 0.5, z: 0 }, { x: 4.5, y: 2.5, z: 1 })!;
assert.ok(Math.abs(angles.azimuth - level.magneticAzimuths[0]) < 1e-6);
assert.ok(Math.abs(angles.elevation - level.magneticElevations[0]) < 1e-6);
const back = seamAngles({ x: 2.5, y: 0.5, z: 4 }, { x: 3.5, y: 2.5, z: 7 })!;
assert.ok(Math.abs(back.azimuth - level.corridor.returnAzimuth) < 1e-6);
assert.ok(Math.abs(back.elevation - level.corridor.returnElevation) < 1e-6);
for (const rotation of [90, 270]) for (const gold of [90, 270]) {
  const graph = new GraphManager();
  graph.buildFromLevel(level as LevelData);
  const state = new Corridor(level.corridor);
  const h = level.orthoFrustumHeight / 2;
  const camera = new OrthographicCamera(-h * 16 / 9, h * 16 / 9, h, -h, 0.1, 200);
  const detector = new IllusionDetector({ mode: 'projection', rules: [], orthoCamera: camera });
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
  for (const [az, pitch] of [[45, 35.264], [azimuth + 5, elevation], [azimuth, elevation - 5]]) {
    aim(az, pitch);
    assert.equal(graph.findPath(start.id, lamp.id), null);
  }
  const player = new CharacterController(start);
  player.onStep = (from, to) => state.step(graph, from, to);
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
  assert.equal(graph.findPath(start.id, goal.id), null);
  walk(lamp.id, view, 8);
  assert.ok(state.lit && state.shifting);
  graph.setMechanismState('bridge', 0, false);
  assert.deepEqual(state.advance(0.25).lift, 0);
  assert.deepEqual(state.advance(1.25), { fold: 1, lift: 1 });
  graph.setMechanismState('bridge', rotation + 90, true);
  graph.setMechanismState('return', 0, true);
  aim(back.azimuth, back.elevation);
  assert.equal(graph.findPath(lamp.id, goal.id), null);
  graph.setMechanismState('return', gold, true);
  for (const [az, pitch] of [[azimuth, elevation], [back.azimuth, elevation], [azimuth, back.elevation]]) {
    aim(az, pitch);
    assert.equal(graph.findPath(lamp.id, goal.id), null);
  }
  const returnView = aim(back.azimuth, back.elevation);
  assert.ok(state.inbound && !state.outbound);
  assert.equal(graph.findPath(lamp.id, goal.id, false), null);
  walk(goal.id, returnView, 14);
  assert.ok(state.returned);
  graph.openGate();
  assert.ok(graph.hasPhysicalEdge(start.id, goal.id));
  graph.buildFromLevel(level as LevelData);
  assert.ok(!graph.hasPhysicalEdge(start.id, goal.id));
  console.log('PASS', rotation, gold);
}
