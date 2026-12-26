import * as THREE from 'three';

// 辦公室／科技趣味飛寵 3D 程序化建模（無外部素材、零陰影貼圖成本、+Z 朝前）
// 每隻飛寵回傳 { group, update(dt, t, state), dispose(), trailType, emitOffsets }

function noShadow(obj) {
  obj.traverse((ch) => {
    if (ch.isMesh) {
      ch.castShadow = false;
      ch.receiveShadow = false;
    }
  });
  return obj;
}

function disposeGroup(group, extraTextures = []) {
  const geos = new Set();
  const mats = new Set();
  const texs = new Set(extraTextures);
  group.traverse((ch) => {
    if (ch.geometry) geos.add(ch.geometry);
    if (ch.material) {
      const arr = Array.isArray(ch.material) ? ch.material : [ch.material];
      for (const m of arr) {
        mats.add(m);
        for (const k of ['map', 'emissiveMap', 'roughnessMap', 'metalnessMap']) {
          if (m[k] && m[k].isTexture) texs.add(m[k]);
        }
      }
    }
  });
  for (const g of geos) g.dispose();
  for (const m of mats) m.dispose();
  for (const t of texs) t.dispose();
}

// 1. 折紙飛機（paper_plane）— crisp multi-fold origami jet + Motorsport Red wingtip stripe
function buildPaperPlane() {
  const group = new THREE.Group();
  const inner = new THREE.Group();
  group.add(inner);

  // 鼻尖在 +Z = 0.34，機尾在 -Z = -0.24
  const nose = [0, 0.015, 0.34];
  const keelMid = [0, -0.105, -0.22];
  const spineL = [-0.036, 0.042, -0.22];
  const spineR = [0.036, 0.042, -0.22];
  const wingL = [-0.285, 0.085, -0.21];
  const wingR = [0.285, 0.085, -0.21];
  const tipUpL = [-0.305, 0.145, -0.24];
  const tipUpR = [0.305, 0.145, -0.24];
  const midL = [-0.225, 0.068, -0.06];
  const midR = [0.225, 0.068, -0.06];

  const makeTriGeo = (tris) => {
    const pos = new Float32Array(tris.length * 9);
    for (let i = 0; i < tris.length; i++) {
      const [a, b, c] = tris[i];
      pos.set(a, i * 9);
      pos.set(b, i * 9 + 3);
      pos.set(c, i * 9 + 6);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.computeVertexNormals();
    return g;
  };

  const wingGeo = makeTriGeo([
    [nose, spineL, wingL],
    [nose, wingR, spineR],
    [wingL, tipUpL, midL],
    [wingR, midR, tipUpR],
  ]);
  const whitePaper = new THREE.MeshStandardMaterial({
    color: 0xf6f7fa,
    roughness: 0.62,
    metalness: 0.04,
    side: THREE.DoubleSide,
  });
  const innerShade = new THREE.MeshStandardMaterial({
    color: 0xd9e1ec,
    roughness: 0.72,
    metalness: 0.04,
    side: THREE.DoubleSide,
  });
  const redMat = new THREE.MeshStandardMaterial({
    color: 0xd9262e,
    emissive: 0x3a0507,
    emissiveIntensity: 0.35,
    roughness: 0.48,
    metalness: 0.1,
    side: THREE.DoubleSide,
  });

  const keelGeo = makeTriGeo([
    [nose, keelMid, spineL],
    [nose, spineR, keelMid],
  ]);

  const stripeGeo = makeTriGeo([
    [[-0.20, 0.068, -0.04], [-0.285, 0.085, -0.21], [-0.235, 0.075, -0.215]],
    [[0.20, 0.068, -0.04], [0.235, 0.075, -0.215], [0.285, 0.085, -0.21]],
    [[nose[0], nose[1] + 0.004, nose[2] - 0.01], [-0.048, 0.045, -0.215], [-0.022, 0.042, -0.215]],
    [[nose[0], nose[1] + 0.004, nose[2] - 0.01], [0.022, 0.042, -0.215], [0.048, 0.045, -0.215]],
  ]);

  const creaseGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(...nose), new THREE.Vector3(...keelMid),
    new THREE.Vector3(...nose), new THREE.Vector3(...spineL),
    new THREE.Vector3(...nose), new THREE.Vector3(...spineR),
    new THREE.Vector3(...nose), new THREE.Vector3(...wingL),
    new THREE.Vector3(...nose), new THREE.Vector3(...wingR),
  ]);
  const creaseMat = new THREE.LineBasicMaterial({ color: 0x9aa9be, transparent: true, opacity: 0.72 });

  inner.add(new THREE.Mesh(wingGeo, whitePaper));
  inner.add(new THREE.Mesh(keelGeo, innerShade));
  inner.add(new THREE.Mesh(stripeGeo, redMat));
  inner.add(new THREE.LineSegments(creaseGeo, creaseMat));

  const glowMat = new THREE.MeshBasicMaterial({
    color: 0xe6f4ff,
    transparent: true,
    opacity: 0.25,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const jetGeo = new THREE.ConeGeometry(0.032, 0.26, 5, 1, true);
  jetGeo.rotateX(-Math.PI / 2);
  jetGeo.translate(0, 0.01, -0.34);
  const jetMesh = new THREE.Mesh(jetGeo, glowMat);
  inner.add(jetMesh);

  noShadow(group);
  return {
    group,
    trailType: 'airflow',
    emitOffsets: [
      new THREE.Vector3(-0.27, 0.09, -0.22),
      new THREE.Vector3(0.27, 0.09, -0.22),
    ],
    update(dt, t, state) {
      const nitro = state?.nitro ? 1 : 0;
      const spd = Math.min(1, (state?.speed || 0) / 22);
      inner.position.y = Math.sin(t * 3.1) * 0.032;
      inner.rotation.z = Math.sin(t * 1.9) * 0.06;
      inner.rotation.x = -0.08 - spd * 0.07 - nitro * 0.1;
      jetMesh.scale.set(1 + nitro * 0.8, 1 + nitro * 0.8, 0.7 + spd * 0.8 + nitro * 1.5);
      glowMat.opacity = 0.12 + spd * 0.18 + nitro * 0.45;
    },
    dispose() {
      disposeGroup(group);
    },
  };
}

// 2. 迷你咖啡杯（coffee_cup）— Ceramic mug, dark coffee, Motorsport Red band & flapping wings
function buildCoffeeCup() {
  const group = new THREE.Group();
  const inner = new THREE.Group();
  group.add(inner);

  const ceramicMat = new THREE.MeshStandardMaterial({ color: 0xf7f5f0, roughness: 0.22, metalness: 0.04 });
  const redBandMat = new THREE.MeshStandardMaterial({ color: 0xd9262e, roughness: 0.32, metalness: 0.08 });
  const darkCoffeeMat = new THREE.MeshStandardMaterial({ color: 0x351e12, roughness: 0.18, metalness: 0.05 });
  const cremaMat = new THREE.MeshStandardMaterial({ color: 0xba8759, roughness: 0.35, metalness: 0.02 });
  const metalMat = new THREE.MeshStandardMaterial({ color: 0xd0d6de, roughness: 0.28, metalness: 0.75 });
  const wingMat = new THREE.MeshStandardMaterial({
    color: 0xfcfdff,
    emissive: 0x1b2430,
    emissiveIntensity: 0.18,
    roughness: 0.45,
    metalness: 0.05,
    side: THREE.DoubleSide,
  });

  const profile = [
    new THREE.Vector2(0, -0.15),
    new THREE.Vector2(0.128, -0.15),
    new THREE.Vector2(0.145, -0.125),
    new THREE.Vector2(0.155, 0.135),
    new THREE.Vector2(0.152, 0.155),
    new THREE.Vector2(0.132, 0.155),
    new THREE.Vector2(0.126, 0.08),
    new THREE.Vector2(0, 0.08),
  ];
  inner.add(new THREE.Mesh(new THREE.LatheGeometry(profile, 22), ceramicMat));

  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.155, 0.151, 0.055, 22, 1, true), redBandMat);
  band.position.y = -0.02;
  inner.add(band);

  const coffee = new THREE.Mesh(new THREE.CircleGeometry(0.129, 20), darkCoffeeMat);
  coffee.rotation.x = -Math.PI / 2;
  coffee.position.y = 0.118;
  inner.add(coffee);

  const crema = new THREE.Mesh(new THREE.RingGeometry(0.055, 0.095, 20), cremaMat);
  crema.rotation.x = -Math.PI / 2;
  crema.position.y = 0.12;
  inner.add(crema);

  const latteDot = new THREE.Mesh(new THREE.CircleGeometry(0.03, 14), ceramicMat);
  latteDot.rotation.x = -Math.PI / 2;
  latteDot.position.set(0, 0.121, 0.015);
  inner.add(latteDot);

  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.082, 0.022, 10, 18, Math.PI * 1.15), ceramicMat);
  handle.rotation.y = Math.PI / 2;
  handle.rotation.z = -Math.PI * 0.56;
  handle.position.set(0, -0.005, -0.145);
  inner.add(handle);

  const makeWing = (side) => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.155, 0.035, 0.0);
    pivot.add(new THREE.Mesh(new THREE.SphereGeometry(0.022, 8, 6), metalMat));

    const shape = new THREE.Shape();
    shape.moveTo(0, 0.02);
    shape.quadraticCurveTo(0.14, 0.14, 0.25, 0.09);
    shape.quadraticCurveTo(0.22, 0.02, 0.17, 0.005);
    shape.quadraticCurveTo(0.21, -0.035, 0.13, -0.055);
    shape.quadraticCurveTo(0.14, -0.095, 0.06, -0.09);
    shape.lineTo(0, -0.035);
    shape.closePath();
    const wingGeo = new THREE.ExtrudeGeometry(shape, { depth: 0.018, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.006, bevelSegments: 2 });
    wingGeo.translate(0, 0, -0.009);
    const mesh = new THREE.Mesh(wingGeo, wingMat);
    mesh.scale.x = side;
    mesh.rotation.y = side * -0.18;
    pivot.add(mesh);
    return pivot;
  };
  const wingL = makeWing(-1);
  const wingR = makeWing(1);
  inner.add(wingL, wingR);

  // 正面可愛眼睛與腮紅
  const eyeGeo = new THREE.SphereGeometry(0.016, 8, 6);
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0x1e2228 });
  const eyeL = new THREE.Mesh(eyeGeo, eyeMat);
  const eyeR = new THREE.Mesh(eyeGeo, eyeMat);
  eyeL.position.set(-0.048, 0.055, 0.15);
  eyeR.position.set(0.048, 0.055, 0.15);
  const cheekMat = new THREE.MeshBasicMaterial({ color: 0xf4978e, transparent: true, opacity: 0.72 });
  const cheekL = new THREE.Mesh(new THREE.CircleGeometry(0.016, 10), cheekMat);
  const cheekR = new THREE.Mesh(new THREE.CircleGeometry(0.016, 10), cheekMat);
  cheekL.position.set(-0.078, 0.032, 0.14);
  cheekL.rotation.y = -0.45;
  cheekR.position.set(0.078, 0.032, 0.14);
  cheekR.rotation.y = 0.45;
  inner.add(eyeL, eyeR, cheekL, cheekR);

  noShadow(group);
  return {
    group,
    trailType: 'steam',
    emitOffsets: [new THREE.Vector3(0, 0.16, 0)],
    update(dt, t, state) {
      const nitro = state?.nitro ? 1 : 0;
      const victory = state?.victory ? 1 : 0;
      const flapSpeed = 9.5 + nitro * 9 + victory * 3.5;
      const flap = Math.sin(t * flapSpeed) * (0.42 + nitro * 0.22);
      wingL.rotation.z = -flap - 0.12;
      wingR.rotation.z = flap + 0.12;
      inner.position.y = Math.sin(t * 4.2) * 0.035 + Math.abs(Math.sin(t * flapSpeed * 0.5)) * 0.018;
      inner.rotation.x = 0.06 + (state?.speed || 0) * 0.008 + nitro * 0.14;
      inner.rotation.z = Math.sin(t * 2.4) * 0.04;
    },
    dispose() {
      disposeGroup(group);
    },
  };
}

// 3. 四軸小無人機（mini_drone）— Carbon & red quadcopter, 4 spinning rotors, nav LEDs
function buildMiniDrone() {
  const group = new THREE.Group();
  const inner = new THREE.Group();
  group.add(inner);

  const carbonMat = new THREE.MeshStandardMaterial({ color: 0x20242c, roughness: 0.42, metalness: 0.48 });
  const redMat = new THREE.MeshStandardMaterial({ color: 0xd9262e, roughness: 0.3, metalness: 0.22 });
  const metalMat = new THREE.MeshStandardMaterial({ color: 0xbac4d1, roughness: 0.26, metalness: 0.8 });
  const rotorDiscMat = new THREE.MeshBasicMaterial({
    color: 0x8beeff,
    transparent: true,
    opacity: 0.28,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const bladeMat = new THREE.MeshStandardMaterial({ color: 0x16191f, roughness: 0.5, metalness: 0.2 });
  const camGlassMat = new THREE.MeshStandardMaterial({ color: 0x101824, roughness: 0.08, metalness: 0.9, emissive: 0x114466, emissiveIntensity: 0.55 });
  const cyanLedMat = new THREE.MeshBasicMaterial({ color: 0x4ef0ff });
  const greenLedMat = new THREE.MeshBasicMaterial({ color: 0x38ef7d });
  const redLedMat = new THREE.MeshBasicMaterial({ color: 0xff3b47 });

  inner.add(new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.068, 0.24), carbonMat));
  const canopy = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.044, 0.2), redMat);
  canopy.position.set(0, 0.046, 0.01);
  inner.add(canopy);
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.048, 0.21), new THREE.MeshStandardMaterial({ color: 0xf4f6f9, roughness: 0.35 }));
  stripe.position.set(0, 0.047, 0.01);
  inner.add(stripe);

  const gimbal = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.056, 0.062), metalMat);
  gimbal.position.set(0, -0.025, 0.13);
  inner.add(gimbal);
  const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.03, 14), camGlassMat);
  lens.rotation.x = Math.PI / 2;
  lens.position.set(0, -0.025, 0.158);
  inner.add(lens);
  const lensRing = new THREE.Mesh(new THREE.TorusGeometry(0.026, 0.004, 6, 16), cyanLedMat);
  lensRing.position.set(0, -0.025, 0.172);
  inner.add(lensRing);

  const rotorPivots = [];
  const ledMeshes = [];
  const armAngles = [
    { x: -0.2, z: 0.18, led: redLedMat },
    { x: 0.2, z: 0.18, led: greenLedMat },
    { x: -0.2, z: -0.18, led: redLedMat },
    { x: 0.2, z: -0.18, led: greenLedMat },
  ];
  for (let i = 0; i < armAngles.length; i++) {
    const a = armAngles[i];
    const len = Math.hypot(a.x, a.z);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.02, len), carbonMat);
    arm.position.set(a.x * 0.5, 0.005, a.z * 0.5);
    arm.rotation.y = Math.atan2(a.x, a.z);
    inner.add(arm);

    const pod = new THREE.Group();
    pod.position.set(a.x, 0.025, a.z);
    pod.add(new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.036, 0.042, 12), metalMat));
    const guard = new THREE.Mesh(new THREE.TorusGeometry(0.112, 0.007, 6, 20), carbonMat);
    guard.rotation.x = Math.PI / 2;
    guard.position.y = 0.015;
    pod.add(guard);

    const disc = new THREE.Mesh(new THREE.CircleGeometry(0.105, 18), rotorDiscMat);
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = 0.028;
    pod.add(disc);

    const rPivot = new THREE.Group();
    rPivot.position.y = 0.028;
    rPivot.add(new THREE.Mesh(new THREE.BoxGeometry(0.205, 0.004, 0.018), bladeMat));
    rPivot.add(new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.004, 0.205), bladeMat));
    pod.add(rPivot);
    rotorPivots.push({ pivot: rPivot, dir: i % 2 === 0 ? 1 : -1 });

    const led = new THREE.Mesh(new THREE.SphereGeometry(0.016, 8, 6), a.led);
    led.position.set(0, -0.025, 0);
    pod.add(led);
    ledMeshes.push(led);

    inner.add(pod);
  }

  const rearBar = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.018, 0.014), cyanLedMat);
  rearBar.position.set(0, 0.015, -0.125);
  inner.add(rearBar);

  noShadow(group);
  return {
    group,
    trailType: 'drone',
    emitOffsets: [
      new THREE.Vector3(-0.08, 0, -0.16),
      new THREE.Vector3(0.08, 0, -0.16),
    ],
    update(dt, t, state) {
      const nitro = state?.nitro ? 1 : 0;
      const spd = Math.min(1, (state?.speed || 0) / 22);
      const rps = 28 + spd * 18 + nitro * 30;
      for (const r of rotorPivots) {
        r.pivot.rotation.y += dt * rps * r.dir;
      }
      const blink = Math.sin(t * 9.5) > 0.15;
      for (const led of ledMeshes) led.visible = blink || nitro > 0;
      inner.position.y = Math.sin(t * 5.1) * 0.022;
      inner.rotation.x = 0.08 + spd * 0.18 + nitro * 0.2;
      rotorDiscMat.opacity = 0.22 + spd * 0.12 + nitro * 0.22;
    },
    dispose() {
      disposeGroup(group);
    },
  };
}

// 4. 迷你滅火器（mini_extinguisher）— Iconic red tank, brass valve, black CO2 horn & pressure gauge
function makeGaugeTexture() {
  const cv = document.createElement('canvas');
  cv.width = 128; cv.height = 128;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#f8f9fb';
  ctx.beginPath(); ctx.arc(64, 64, 60, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#1f2329'; ctx.lineWidth = 8; ctx.stroke();
  ctx.strokeStyle = '#22c55e'; ctx.lineWidth = 14;
  ctx.beginPath(); ctx.arc(64, 64, 38, -Math.PI * 0.72, -Math.PI * 0.28); ctx.stroke();
  ctx.strokeStyle = '#ef4444'; ctx.lineWidth = 14;
  ctx.beginPath(); ctx.arc(64, 64, 38, -Math.PI * 0.28, Math.PI * 0.12); ctx.stroke();
  ctx.strokeStyle = '#111418'; ctx.lineWidth = 6;
  ctx.beginPath(); ctx.moveTo(64, 64); ctx.lineTo(64, 24); ctx.stroke();
  ctx.fillStyle = '#111418'; ctx.beginPath(); ctx.arc(64, 64, 8, 0, Math.PI * 2); ctx.fill();
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeExtinguisherLabelTex() {
  const cv = document.createElement('canvas');
  cv.width = 256; cv.height = 96;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#f4f6fa';
  ctx.fillRect(0, 0, 256, 96);
  ctx.fillStyle = '#d9262e';
  ctx.fillRect(0, 0, 256, 18);
  ctx.fillRect(0, 78, 256, 18);
  ctx.fillStyle = '#14171d';
  ctx.font = 'bold 34px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('CO₂ TURBO', 128, 59);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildMiniExtinguisher() {
  const group = new THREE.Group();
  const inner = new THREE.Group();
  group.add(inner);

  const gaugeTex = makeGaugeTexture();
  const labelTex = makeExtinguisherLabelTex();

  const redTankMat = new THREE.MeshStandardMaterial({ color: 0xe02026, roughness: 0.26, metalness: 0.28 });
  const blackMat = new THREE.MeshStandardMaterial({ color: 0x1e2228, roughness: 0.45, metalness: 0.25 });
  const brassMat = new THREE.MeshStandardMaterial({ color: 0xd9a843, roughness: 0.28, metalness: 0.82 });
  const carbonMat = new THREE.MeshStandardMaterial({ color: 0x2a303a, roughness: 0.42, metalness: 0.45 });
  const labelMat = new THREE.MeshStandardMaterial({ map: labelTex, roughness: 0.5, metalness: 0.05 });
  const gaugeMat = new THREE.MeshBasicMaterial({ map: gaugeTex });

  const body = new THREE.Group();
  body.rotation.x = Math.PI * 0.42;
  inner.add(body);

  body.add(new THREE.Mesh(new THREE.CylinderGeometry(0.112, 0.112, 0.34, 20), redTankMat));
  const dome = new THREE.Mesh(new THREE.SphereGeometry(0.112, 18, 12, 0, Math.PI * 2, 0, Math.PI / 2), redTankMat);
  dome.position.y = 0.17;
  body.add(dome);
  const boot = new THREE.Mesh(new THREE.CylinderGeometry(0.116, 0.122, 0.065, 20), blackMat);
  boot.position.y = -0.175;
  body.add(boot);

  const label = new THREE.Mesh(new THREE.CylinderGeometry(0.1145, 0.1145, 0.12, 20, 1, true), labelMat);
  label.position.y = -0.02;
  label.rotation.y = Math.PI * 0.5;
  body.add(label);

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.044, 0.06, 12), brassMat);
  neck.position.y = 0.275;
  body.add(neck);
  const leverTop = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.016, 0.14), blackMat);
  leverTop.position.set(0, 0.32, -0.045);
  leverTop.rotation.x = 0.28;
  body.add(leverTop);
  const leverBot = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.016, 0.11), blackMat);
  leverBot.position.set(0, 0.285, -0.048);
  body.add(leverBot);

  const gaugeRim = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.034, 0.022, 14), brassMat);
  gaugeRim.rotation.z = Math.PI / 2;
  gaugeRim.position.set(0.046, 0.285, 0.015);
  body.add(gaugeRim);
  const gaugeFace = new THREE.Mesh(new THREE.CircleGeometry(0.028, 14), gaugeMat);
  gaugeFace.rotation.y = Math.PI / 2;
  gaugeFace.position.set(0.058, 0.285, 0.015);
  body.add(gaugeFace);

  const pin = new THREE.Mesh(new THREE.TorusGeometry(0.024, 0.0045, 6, 14), new THREE.MeshStandardMaterial({ color: 0xe3e8ef, metalness: 0.9, roughness: 0.2 }));
  pin.position.set(-0.045, 0.295, -0.005);
  pin.rotation.y = Math.PI / 2;
  body.add(pin);

  const horn = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.026, 0.13, 14, 1, true), blackMat);
  horn.position.set(0, -0.25, 0);
  body.add(horn);

  for (const s of [-1, 1]) {
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.12, 0.014), carbonMat);
    fin.position.set(s * 0.135, -0.1, 0);
    fin.rotation.z = s * -0.22;
    body.add(fin);
  }
  const topFin = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.12, 0.09), carbonMat);
  topFin.position.set(0, -0.1, -0.135);
  body.add(topFin);

  noShadow(group);
  return {
    group,
    trailType: 'co2',
    emitOffsets: [new THREE.Vector3(0, -0.05, -0.28)],
    update(dt, t, state) {
      const nitro = state?.nitro ? 1 : 0;
      const spd = Math.min(1, (state?.speed || 0) / 22);
      inner.position.y = Math.sin(t * 3.8) * 0.028;
      inner.position.x = nitro ? Math.sin(t * 48) * 0.012 : 0;
      inner.rotation.z = Math.sin(t * 2.5) * 0.05;
      body.rotation.x = Math.PI * 0.42 + spd * 0.08 + nitro * 0.1;
    },
    dispose() {
      disposeGroup(group, [gaugeTex, labelTex]);
    },
  };
}

// 5. 漂浮小螢幕機器人（desk_bot）— Dynamic OLED CanvasTexture face + hovering blue hologram ring
function drawDeskBotFace(ctx, expr, blink) {
  const W = 256, H = 192;
  ctx.fillStyle = '#07111a';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(72, 219, 255, 0.05)';
  for (let y = 0; y < H; y += 6) ctx.fillRect(0, y, W, 2);

  ctx.save();
  ctx.strokeStyle = '#5eeeff';
  ctx.fillStyle = '#5eeeff';
  ctx.lineWidth = 14;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.shadowColor = '#3ad8ff';
  ctx.shadowBlur = 18;

  if (expr === 'nitro') {
    ctx.strokeStyle = '#fff394';
    ctx.shadowColor = '#ffb703';
    ctx.beginPath();
    ctx.moveTo(46, 52); ctx.lineTo(96, 80); ctx.lineTo(46, 108);
    ctx.moveTo(210, 52); ctx.lineTo(160, 80); ctx.lineTo(210, 108);
    ctx.stroke();
    ctx.fillStyle = '#ff6b6b';
    ctx.shadowColor = '#ff3b3b';
    ctx.beginPath();
    ctx.arc(128, 134, 24, 0, Math.PI);
    ctx.fill();
  } else if (expr === 'victory') {
    ctx.strokeStyle = '#7dffb3';
    ctx.shadowColor = '#22e58b';
    ctx.beginPath();
    ctx.moveTo(44, 96); ctx.lineTo(74, 56); ctx.lineTo(104, 96);
    ctx.moveTo(152, 96); ctx.lineTo(182, 56); ctx.lineTo(212, 96);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(128, 118, 30, 0.15 * Math.PI, 0.85 * Math.PI);
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.fillStyle = 'rgba(255, 130, 150, 0.55)';
    ctx.beginPath(); ctx.ellipse(42, 116, 16, 9, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(214, 116, 16, 9, 0, 0, Math.PI * 2); ctx.fill();
  } else if (expr === 'drift') {
    ctx.beginPath();
    ctx.moveTo(48, 66); ctx.lineTo(100, 86);
    ctx.moveTo(208, 66); ctx.lineTo(156, 86);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(76, 92, 14, 0, Math.PI * 2);
    ctx.arc(180, 92, 14, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.moveTo(96, 138); ctx.quadraticCurveTo(132, 146, 162, 128);
    ctx.stroke();
  } else {
    if (blink) {
      ctx.beginPath();
      ctx.moveTo(48, 82); ctx.lineTo(102, 82);
      ctx.moveTo(154, 82); ctx.lineTo(208, 82);
      ctx.stroke();
    } else {
      ctx.beginPath();
      if (ctx.roundRect) {
        ctx.roundRect(54, 52, 42, 58, 18);
        ctx.roundRect(160, 52, 42, 58, 18);
      } else {
        ctx.rect(54, 52, 42, 58);
        ctx.rect(160, 52, 42, 58);
      }
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#e8fbff';
      ctx.beginPath(); ctx.arc(68, 68, 8, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(174, 68, 8, 0, Math.PI * 2); ctx.fill();
    }
    ctx.strokeStyle = '#5eeeff';
    ctx.shadowColor = '#3ad8ff';
    ctx.shadowBlur = 14;
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.arc(128, 118, 22, 0.18 * Math.PI, 0.82 * Math.PI);
    ctx.stroke();
  }
  ctx.restore();
}

function buildDeskBot() {
  const group = new THREE.Group();
  const inner = new THREE.Group();
  group.add(inner);

  const faceCanvas = document.createElement('canvas');
  faceCanvas.width = 256; faceCanvas.height = 192;
  const faceCtx = faceCanvas.getContext('2d');
  drawDeskBotFace(faceCtx, 'normal', false);
  const faceTex = new THREE.CanvasTexture(faceCanvas);
  faceTex.colorSpace = THREE.SRGBColorSpace;

  const shellMat = new THREE.MeshStandardMaterial({ color: 0xedeff4, roughness: 0.28, metalness: 0.12 });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0x2a313d, roughness: 0.4, metalness: 0.4 });
  const accentMat = new THREE.MeshStandardMaterial({ color: 0xd9262e, roughness: 0.35, metalness: 0.15 });
  const screenMat = new THREE.MeshBasicMaterial({ map: faceTex });
  const holoMat = new THREE.MeshBasicMaterial({
    color: 0x45e2ff,
    transparent: true,
    opacity: 0.52,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  inner.add(new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.25, 0.22), shellMat));
  const backPack = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.19, 0.065), trimMat);
  backPack.position.set(0, 0, -0.13);
  inner.add(backPack);
  const redStrip = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.025, 0.015), accentMat);
  redStrip.position.set(0, 0.065, -0.165);
  inner.add(redStrip);

  const bezel = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.21, 0.016), trimMat);
  bezel.position.set(0, 0.004, 0.106);
  inner.add(bezel);
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.248, 0.182), screenMat);
  screen.position.set(0, 0.004, 0.116);
  inner.add(screen);

  // 背面也有可愛微型顯示面，讓追尾鏡頭也能看到表情色！
  const rearScreen = new THREE.Mesh(new THREE.PlaneGeometry(0.20, 0.12), screenMat);
  rearScreen.rotation.y = Math.PI;
  rearScreen.position.set(0, -0.005, -0.165);
  inner.add(rearScreen);

  for (const s of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.056, 0.036, 14), trimMat);
    ear.rotation.z = Math.PI / 2;
    ear.position.set(s * 0.17, 0.0, 0.0);
    inner.add(ear);
    const earRing = new THREE.Mesh(new THREE.TorusGeometry(0.038, 0.007, 6, 14), holoMat);
    earRing.rotation.y = Math.PI / 2;
    earRing.position.set(s * 0.188, 0.0, 0.0);
    inner.add(earRing);
  }

  for (const s of [-1, 1]) {
    const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.01, 0.13, 8), trimMat);
    ant.position.set(s * 0.075, 0.175, -0.01);
    ant.rotation.z = s * -0.35;
    inner.add(ant);
    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.022, 10, 8), holoMat);
    tip.position.set(s * 0.102, 0.238, -0.01);
    inner.add(tip);
  }

  const holoRing = new THREE.Mesh(new THREE.TorusGeometry(0.145, 0.009, 8, 32), holoMat);
  holoRing.rotation.x = Math.PI / 2;
  holoRing.position.y = -0.175;
  inner.add(holoRing);
  const holoRingInner = new THREE.Mesh(new THREE.TorusGeometry(0.082, 0.0065, 8, 26), holoMat);
  holoRingInner.rotation.x = Math.PI / 2;
  holoRingInner.position.y = -0.22;
  inner.add(holoRingInner);

  let lastExpr = 'normal';
  let lastBlink = false;

  noShadow(group);
  return {
    group,
    trailType: 'pixel',
    emitOffsets: [new THREE.Vector3(0, -0.19, -0.06)],
    update(dt, t, state) {
      const nitro = !!(state && state.nitro);
      const victory = !!(state && state.victory);
      const drift = !!(state && state.drift > 0.25);
      const expr = victory ? 'victory' : (nitro ? 'nitro' : (drift ? 'drift' : 'normal'));
      const blink = expr === 'normal' && ((t % 3.6) > 3.44);
      if (expr !== lastExpr || blink !== lastBlink) {
        drawDeskBotFace(faceCtx, expr, blink);
        faceTex.needsUpdate = true;
        lastExpr = expr;
        lastBlink = blink;
      }
      holoMat.color.setHex(victory ? 0x5effa8 : (nitro ? 0xffd166 : 0x45e2ff));
      holoRing.rotation.z = t * (nitro ? 7.5 : 2.2);
      holoRing.scale.setScalar(1 + Math.sin(t * 6) * 0.06 + (nitro ? 0.14 : 0));
      holoRingInner.scale.setScalar(0.95 + Math.cos(t * 6) * 0.08);
      inner.position.y = Math.sin(t * 3.6) * 0.036;
      inner.rotation.z = Math.sin(t * 2.1) * 0.05;
      inner.rotation.x = nitro ? 0.16 : 0.02;
    },
    dispose() {
      disposeGroup(group, [faceTex]);
    },
  };
}

// 6. 黃金訂書機飛船（gold_stapler）— Legendary brushed-gold & carbon sci-fi starfighter
function buildGoldStapler() {
  const group = new THREE.Group();
  const inner = new THREE.Group();
  group.add(inner);

  const goldMat = new THREE.MeshStandardMaterial({
    color: 0xe6b44c,
    roughness: 0.22,
    metalness: 0.88,
    emissive: 0x3b2400,
    emissiveIntensity: 0.18,
  });
  const darkGoldMat = new THREE.MeshStandardMaterial({ color: 0xb07c1f, roughness: 0.34, metalness: 0.82 });
  const carbonMat = new THREE.MeshStandardMaterial({ color: 0x1d2128, roughness: 0.38, metalness: 0.55 });
  const chromeMat = new THREE.MeshStandardMaterial({ color: 0xe4e9f0, roughness: 0.16, metalness: 0.92 });
  const ventMat = new THREE.MeshBasicMaterial({ color: 0x4ce3ff, transparent: true, opacity: 0.92 });
  const glowConeMat = new THREE.MeshBasicMaterial({
    color: 0x5eeeff,
    transparent: true,
    opacity: 0.52,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const basePlate = new THREE.Mesh(new THREE.BoxGeometry(0.145, 0.036, 0.44), darkGoldMat);
  basePlate.position.set(0, -0.075, -0.01);
  inner.add(basePlate);
  const rubberFoot = new THREE.Mesh(new THREE.BoxGeometry(0.125, 0.016, 0.38), carbonMat);
  rubberFoot.position.set(0, -0.098, -0.01);
  inner.add(rubberFoot);
  const anvil = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.012, 0.085), chromeMat);
  anvil.position.set(0, -0.052, 0.15);
  inner.add(anvil);

  const magazine = new THREE.Mesh(new THREE.BoxGeometry(0.082, 0.048, 0.35), chromeMat);
  magazine.position.set(0, -0.008, 0.01);
  magazine.rotation.x = -0.14;
  inner.add(magazine);

  const upperArm = new THREE.Group();
  upperArm.position.set(0, -0.02, -0.2);
  upperArm.rotation.x = -0.22;
  const armShell = new THREE.Mesh(new THREE.BoxGeometry(0.132, 0.068, 0.43), goldMat);
  armShell.position.set(0, 0.06, 0.215);
  upperArm.add(armShell);
  const noseCap = new THREE.Mesh(new THREE.BoxGeometry(0.118, 0.05, 0.085), goldMat);
  noseCap.position.set(0, 0.05, 0.445);
  upperArm.add(noseCap);
  const topGrip = new THREE.Mesh(new THREE.BoxGeometry(0.094, 0.018, 0.24), carbonMat);
  topGrip.position.set(0, 0.098, 0.26);
  upperArm.add(topGrip);
  const redTrim = new THREE.Mesh(new THREE.BoxGeometry(0.138, 0.014, 0.12), new THREE.MeshStandardMaterial({ color: 0xd9262e, roughness: 0.3 }));
  redTrim.position.set(0, 0.072, 0.35);
  upperArm.add(redTrim);
  inner.add(upperArm);

  const hinge = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.048, 0.155, 14), carbonMat);
  hinge.rotation.z = Math.PI / 2;
  hinge.position.set(0, -0.015, -0.205);
  inner.add(hinge);

  for (const s of [-1, 1]) {
    const wing = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.018, 0.18), goldMat);
    wing.position.set(s * 0.138, -0.04, -0.06);
    wing.rotation.y = s * 0.36;
    wing.rotation.z = s * -0.14;
    inner.add(wing);

    const tipFin = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.068, 0.14), carbonMat);
    tipFin.position.set(s * 0.215, -0.015, -0.095);
    tipFin.rotation.z = s * -0.2;
    inner.add(tipFin);
  }

  const glowCones = [];
  const coneGeo = new THREE.ConeGeometry(0.036, 0.24, 8, 1, true);
  coneGeo.rotateX(-Math.PI / 2);
  coneGeo.translate(0, 0, -0.12);
  for (const sx of [-0.044, 0.044]) {
    const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.036, 0.055, 10), carbonMat);
    nozzle.rotation.x = Math.PI / 2;
    nozzle.position.set(sx, -0.055, -0.235);
    inner.add(nozzle);
    const core = new THREE.Mesh(new THREE.CircleGeometry(0.024, 10), ventMat);
    core.rotation.y = Math.PI;
    core.position.set(sx, -0.055, -0.264);
    inner.add(core);
    const cone = new THREE.Mesh(coneGeo, glowConeMat);
    cone.position.set(sx, -0.055, -0.26);
    inner.add(cone);
    glowCones.push(cone);
  }

  noShadow(group);
  return {
    group,
    trailType: 'gold',
    emitOffsets: [
      new THREE.Vector3(-0.044, -0.055, -0.27),
      new THREE.Vector3(0.044, -0.055, -0.27),
    ],
    update(dt, t, state) {
      const nitro = state?.nitro ? 1 : 0;
      const spd = Math.min(1, (state?.speed || 0) / 22);
      upperArm.rotation.x = -0.22 + Math.sin(t * 2.8) * 0.05 - nitro * 0.08;
      inner.position.y = Math.sin(t * 3.0) * 0.03;
      inner.rotation.z = Math.sin(t * 1.7) * 0.045;
      inner.rotation.x = -0.04 - spd * 0.06 - nitro * 0.08;
      const flicker = 0.85 + Math.sin(t * 34) * 0.15;
      for (const c of glowCones) {
        c.scale.set(1 + nitro * 0.55, 1 + nitro * 0.55, (0.65 + spd * 0.65 + nitro * 1.6) * flicker);
      }
      glowConeMat.opacity = 0.34 + spd * 0.22 + nitro * 0.35;
    },
    dispose() {
      disposeGroup(group);
    },
  };
}

const BUILDERS = {
  paper_plane: buildPaperPlane,
  coffee_cup: buildCoffeeCup,
  mini_drone: buildMiniDrone,
  mini_extinguisher: buildMiniExtinguisher,
  desk_bot: buildDeskBot,
  gold_stapler: buildGoldStapler,
};

export function buildPetModel(petId) {
  const fn = BUILDERS[petId];
  if (!fn) return null;
  return fn();
}
