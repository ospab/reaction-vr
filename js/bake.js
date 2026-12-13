import * as THREE from 'three';

/**
 * Заменяет сетки на костях обычными деталями: каждый треугольник уходит в группу
 * с именем кости, которая сильнее всех тянет его первую вершину. После этого затвор
 * и магазин таких моделей двигаются так же, как у моделей из отдельных деталей.
 */
export function bakeSkinned(scene) {
  scene.updateMatrixWorld(true);
  const skinned = [];
  scene.traverse((o) => { if (o.isSkinnedMesh) skinned.push(o); });
  if (!skinned.length) return scene;

  const groups = new Map(); // имя кости -> группа в координатах сцены
  const v = new THREE.Vector3();
  for (const mesh of skinned) {
    mesh.skeleton.update();
    const geo = mesh.geometry;
    const { position, skinIndex, skinWeight } = geo.attributes;
    const baked = new Float32Array(position.count * 3);
    for (let i = 0; i < position.count; i++) {
      v.fromBufferAttribute(position, i);
      mesh.applyBoneTransform(i, v);
      v.applyMatrix4(mesh.matrixWorld).toArray(baked, i * 3);
    }
    const index = geo.index ? geo.index.array : [...Array(position.count).keys()];
    const byBone = new Map();
    for (let t = 0; t < index.length; t += 3) {
      const i = index[t];
      let best = 0;
      for (let c = 1; c < 4; c++) if (skinWeight.getComponent(i, c) > skinWeight.getComponent(i, best)) best = c;
      const name = mesh.skeleton.bones[skinIndex.getComponent(i, best)].name;
      if (!byBone.has(name)) byBone.set(name, []);
      byBone.get(name).push(index[t], index[t + 1], index[t + 2]);
    }
    for (const [name, list] of byBone) {
      const data = new Float32Array(list.length * 3);
      list.forEach((i, n) => data.set(baked.subarray(i * 3, i * 3 + 3), n * 3));
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(data, 3));
      g.computeVertexNormals();
      if (!groups.has(name)) { const group = new THREE.Group(); group.name = name; groups.set(name, group); }
      groups.get(name).add(new THREE.Mesh(g, mesh.material));
    }
  }
  // кости и исходные сетки больше не нужны
  const out = new THREE.Group();
  for (const group of groups.values()) out.add(group);
  return out;
}
