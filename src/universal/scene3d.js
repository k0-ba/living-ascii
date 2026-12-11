// A small 3D scene that knows its own geometry. It renders twice per frame:
//   colour — lit, textured materials, the "video" a camera would see;
//   struct — plain N·L shading from the true normals, no texture, plus a dark
//            gap at depth silhouettes. Fed in as the structure source, it lets
//            strokes follow the surface (isophotes, outlines) instead of
//            whatever the texture or noise happens to do.
import * as THREE from 'three';

const STRUCT_VS = /* glsl */`
  varying vec3 vN;
  varying float vDepth;
  void main() {
    vN = normalize(normalMatrix * normal);
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vDepth = -mv.z;
    gl_Position = projectionMatrix * mv;
  }`;
const STRUCT_FS = /* glsl */`
  uniform vec3 uLight;
  varying vec3 vN;
  varying float vDepth;
  void main() {
    float shade = 0.12 + 0.88 * max(dot(normalize(vN), uLight), 0.0);
    gl_FragColor = vec4(shade, vDepth, 0.0, 1.0);
  }`;

function stripeTexture() {
  // busy surface texture: the colour has detail the shape doesn't
  const cv = document.createElement('canvas');
  cv.width = cv.height = 256;
  const g = cv.getContext('2d');
  for (let y = 0; y < 256; y += 16) {
    g.fillStyle = y % 32 ? '#d9a441' : '#b3402e';
    g.fillRect(0, y, 256, 16);
  }
  for (let i = 0; i < 900; i++) {
    g.fillStyle = `rgba(255,255,255,${Math.random() * 0.25})`;
    g.fillRect(Math.random() * 256, Math.random() * 256, 2, 2);
  }
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(6, 1);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function createScene3d(renderer, W, H) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x10151c);
  const camera = new THREE.PerspectiveCamera(38, W / H, 0.1, 50);
  camera.position.set(0, 1.4, 7.2);
  camera.lookAt(0, 0.3, 0);
  const lightDir = new THREE.Vector3(-0.5, 0.8, 0.6).normalize();
  const sun = new THREE.DirectionalLight(0xfff1dc, 2.6);
  sun.position.copy(lightDir).multiplyScalar(10);
  scene.add(sun, new THREE.HemisphereLight(0x9ec3ff, 0x30261c, 0.9));

  const knot = new THREE.Mesh(new THREE.TorusKnotGeometry(0.95, 0.32, 260, 40), new THREE.MeshStandardMaterial({ map: stripeTexture(), roughness: 0.45, metalness: 0.1 }));
  knot.position.set(-1.25, 0.55, 0);
  const ball = new THREE.Mesh(new THREE.IcosahedronGeometry(0.85, 6), new THREE.MeshStandardMaterial({ color: 0x5fa8d9, roughness: 0.3 }));
  ball.position.set(1.55, 0.25, 0.4);
  const box = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.9, 0.9), new THREE.MeshStandardMaterial({ color: 0x8fd18a, roughness: 0.6 }));
  box.position.set(0.35, -0.35, 1.4);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(30, 30), new THREE.MeshStandardMaterial({ color: 0x2a2f36, roughness: 0.9 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.8;
  scene.add(knot, ball, box, floor);

  const opts = { type: THREE.HalfFloatType, samples: 4 };
  const colorRT = new THREE.WebGLRenderTarget(W, H, opts);
  const structRT = new THREE.WebGLRenderTarget(W, H, opts);
  const structMat = new THREE.ShaderMaterial({ vertexShader: STRUCT_VS, fragmentShader: STRUCT_FS, uniforms: { uLight: { value: new THREE.Vector3() } } });

  return {
    colorRT, structRT,
    // t: seconds. Everything turns a whole number of times in 8 s, so it loops.
    render(t) {
      const p = (t / 8) * Math.PI * 2;
      knot.rotation.set(p, 2 * p, 0);
      ball.position.y = 0.25 + 0.35 * Math.sin(2 * p);
      box.rotation.set(p, -p, 0);
      camera.position.x = 1.2 * Math.sin(p);
      camera.lookAt(0, 0.3, 0);
      renderer.setRenderTarget(colorRT);
      renderer.render(scene, camera);
      // structure: light direction in view space, background dark
      structMat.uniforms.uLight.value.copy(lightDir).transformDirection(camera.matrixWorldInverse);
      scene.overrideMaterial = structMat;
      const bg = scene.background;
      scene.background = new THREE.Color(0x000000);
      renderer.setRenderTarget(structRT);
      renderer.render(scene, camera);
      scene.overrideMaterial = null;
      scene.background = bg;
    },
  };
}
