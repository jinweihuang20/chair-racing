import * as THREE from 'three';

// 氮氣與完美起步的輕量特效：每台椅子後方兩道青藍噴焰，加上少量火花。
// 幾何與材質共用，每幀只改縮放與透明度，不重新配置。
// 噴焰幾何預設朝群組局部 -Z；椅背在前時椅子模型繞 Y 轉了 180 度，因此將特效群組再轉 180 度對齊車尾後方。

const SPARKS = 10;

export class NitroFx {
  constructor(scene) {
    this.scene = scene;
    this.items = [];
    this.flameGeo = new THREE.ConeGeometry(0.11, 0.72, 7, 1, true);
    this.flameGeo.rotateX(-Math.PI / 2); // 錐尖朝 -Z（車尾後方）
    this.flameGeo.translate(0, 0, -0.36);
    this.coreGeo = new THREE.ConeGeometry(0.055, 0.42, 6, 1, true);
    this.coreGeo.rotateX(-Math.PI / 2);
    this.coreGeo.translate(0, 0, -0.21);
    this.sparkGeo = new THREE.SphereGeometry(0.035, 5, 4);
    this.flameMat = new THREE.MeshBasicMaterial({
      color: 0x4fd2ff, transparent: true, opacity: 0.72,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    });
    this.coreMat = new THREE.MeshBasicMaterial({
      color: 0xe8fbff, transparent: true, opacity: 0.9,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    });
    this.sparkMat = new THREE.MeshBasicMaterial({
      color: 0x9be7ff, transparent: true, opacity: 0.85,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
  }

  ensure(views) {
    if (this.items.length === views.length && this.items.every((it, i) => it.model === views[i].model)) return;
    this.clear();
    for (const v of views) {
      const group = new THREE.Group();
      group.visible = false;
      if (v.model.userData?.backrestFront !== false) {
        group.rotation.y = Math.PI;
      }
      const flames = [];
      const low = v.model.userData?.nitroMount;
      for (const x of low ? [-low.x, low.x] : [-0.16, 0.16]) {
        const outer = new THREE.Mesh(this.flameGeo, this.flameMat);
        const core = new THREE.Mesh(this.coreGeo, this.coreMat);
        // 滑板的氮氣從車尾翹板末端噴出
        outer.position.set(x, low ? low.y + low.tailLift : 0.28, low ? low.z : -0.42);
        core.position.set(x, low ? low.y + low.tailLift : 0.28, low ? low.z : -0.42);
        group.add(outer);
        group.add(core);
        flames.push(outer, core);
      }
      const sparks = [];
      for (let i = 0; i < SPARKS; i++) {
        const sp = new THREE.Mesh(this.sparkGeo, this.sparkMat);
        group.add(sp);
        sparks.push(sp);
      }
      v.model.add(group);
      this.items.push({ model: v.model, group, flames, sparks, phase: Math.random() * 6 });
    }
  }

  update(views, time) {
    this.ensure(views);
    for (let i = 0; i < views.length; i++) {
      const r = views[i].r;
      const it = this.items[i];
      const nitro = (r.nitroTimer || 0) > 0;
      const start = (r.perfectStartTimer || 0) > 0.55;
      const on = nitro || start;
      it.group.visible = on;
      if (!on) continue;
      const pulse = 0.82 + 0.18 * Math.sin(time * 28 + it.phase);
      const len = (nitro ? 1 : 0.72) * pulse;
      for (let k = 0; k < it.flames.length; k++) {
        const f = it.flames[k];
        f.scale.set(pulse, pulse, len * (k % 2 === 0 ? 1 : 0.85));
      }
      for (let k = 0; k < it.sparks.length; k++) {
        const sp = it.sparks[k];
        const u = (time * 2.4 + k * 0.17 + it.phase) % 1;
        const side = (k % 2 === 0 ? -1 : 1) * (0.08 + (k % 3) * 0.04);
        sp.position.set(side, 0.22 + Math.sin(k * 1.7) * 0.06, (it.model.userData?.nitroMount ? -0.7 : -0.5) - u * 0.85);
        const sc = (1 - u) * (nitro ? 1 : 0.7);
        sp.scale.setScalar(Math.max(0.05, sc));
      }
    }
  }

  clear() {
    for (const it of this.items) {
      if (it.group.parent) it.group.parent.remove(it.group);
    }
    this.items = [];
  }
}
