const THREE_URL = 'https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.module.js';

export async function initAtmosphere() {
  const host = document.querySelector('[data-atmosphere]');
  // WebGL — декоративный эффект только главной страницы; остальные экраны
  // сохраняют лёгкий CSS-фон и не создают постоянный GPU-рендер.
  if (!host || document.body.dataset.page !== 'home') return;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let dispose = () => {};
  let generation = 0;

  const mount = async () => {
    const current = ++generation;
    dispose();
    host.classList.add('is-fallback');
    host.dataset.mode = 'fallback';
    if (reduced.matches || navigator.connection?.saveData) return;
    try {
      const THREE = await import(THREE_URL);
      if (current !== generation || reduced.matches) return;
      dispose = createScene(THREE, host);
      host.classList.remove('is-fallback');
      host.dataset.mode = 'webgl';
    } catch {
      host.classList.add('is-fallback');
      host.dataset.mode = 'fallback';
    }
  };
  reduced.addEventListener('change', mount);
  window.addEventListener('pagehide', () => {
    generation += 1;
    dispose();
  });
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) mount();
  });
  await mount();
}

function createScene(THREE, host) {
  const mobile = matchMedia('(max-width: 767px)').matches;
  const renderer = new THREE.WebGLRenderer({
    alpha: true,
    antialias: !mobile,
    powerPreference: 'low-power',
  });
  const abort = new AbortController();
  const signal = abort.signal;
  const resources = new Set();
  const own = (resource) => {
    resources.add(resource);
    return resource;
  };
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x070707, 0.065);
  const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.1, 50);
  camera.position.z = 10;
  renderer.setClearColor(0x070707, 0);
  renderer.setPixelRatio(Math.min(devicePixelRatio, mobile ? 1.5 : 2));
  renderer.setSize(innerWidth, innerHeight);
  renderer.outputEncoding = THREE.sRGBEncoding;
  renderer.domElement.setAttribute('aria-hidden', 'true');
  host.prepend(renderer.domElement);

  const environment = document.createElement('canvas');
  environment.width = 128;
  environment.height = 64;
  const context = environment.getContext('2d');
  const gradient = context.createLinearGradient(0, 0, 128, 64);
  gradient.addColorStop(0, '#17110a');
  gradient.addColorStop(0.35, '#bfa36c');
  gradient.addColorStop(0.45, '#eee1bb');
  gradient.addColorStop(0.5, '#18130b');
  gradient.addColorStop(1, '#5c4723');
  context.fillStyle = gradient;
  context.fillRect(0, 0, 128, 64);
  const environmentTexture = own(new THREE.CanvasTexture(environment));
  environmentTexture.mapping = THREE.EquirectangularReflectionMapping;
  const generator = new THREE.PMREMGenerator(renderer);
  const environmentTarget = own(generator.fromEquirectangular(environmentTexture));
  scene.environment = environmentTarget.texture;
  generator.dispose();

  scene.add(new THREE.AmbientLight(0xd8bd83, 0.4));
  const directional = new THREE.DirectionalLight(0xffe4a6, 0.8);
  directional.position.set(3, 5, 4);
  scene.add(directional);
  const point = new THREE.PointLight(0xc9a55c, 0.65, 15);
  point.position.set(-3, 0, 5);
  scene.add(point);
  const metal = own(
    new THREE.MeshStandardMaterial({ color: 0x9b7739, metalness: 0.9, roughness: 0.25 }),
  );
  const lineMaterial = own(
    new THREE.LineBasicMaterial({ color: 0xc9a55c, transparent: true, opacity: 0.18 }),
  );
  const world = new THREE.Group();
  scene.add(world);
  const ring = new THREE.Mesh(
    own(new THREE.TorusGeometry(1.65, 0.007, 6, mobile ? 64 : 112)),
    metal,
  );
  ring.rotation.set(0.8, 0.4, -0.5);
  ring.position.set(3, 0.5, -1);
  world.add(ring);
  const starGeometry = own(new THREE.IcosahedronGeometry(0.8, 1));
  const star = new THREE.LineSegments(own(new THREE.EdgesGeometry(starGeometry)), lineMaterial);
  star.position.set(3, 0.5, -1);
  world.add(star);

  const objects = [];
  function mesh(geometry, group, x = 0, y = 0) {
    const item = new THREE.Mesh(own(geometry), metal);
    item.position.set(x, y, 0);
    group.add(item);
    return item;
  }
  const glass = new THREE.Group();
  const profile = [
    new THREE.Vector2(0.04, -0.1),
    new THREE.Vector2(0.15, -0.02),
    new THREE.Vector2(0.31, 0.3),
    new THREE.Vector2(0.33, 0.65),
  ];
  mesh(new THREE.LatheGeometry(profile, mobile ? 16 : 32), glass);
  mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.7, 8), glass, 0, -0.45);
  mesh(new THREE.CylinderGeometry(0.23, 0.23, 0.025, 24), glass, 0, -0.8);
  glass.position.set(-4.8, -1.7, -3);
  glass.rotation.z = -0.3;
  world.add(glass);
  objects.push(glass);
  const fork = new THREE.Group();
  mesh(new THREE.CylinderGeometry(0.035, 0.025, 1.2, 8), fork, 0, -0.3);
  mesh(new THREE.BoxGeometry(0.23, 0.08, 0.035), fork, 0, 0.35);
  for (let index = 0; index < 4; index++)
    mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.4, 6), fork, -0.095 + index * 0.063, 0.56);
  fork.position.set(5, -2.4, -2);
  fork.rotation.z = 0.45;
  world.add(fork);
  objects.push(fork);
  if (mobile) glass.visible = false;

  const particleCount = mobile ? 260 : 560;
  const positions = new Float32Array(particleCount * 3);
  for (let index = 0; index < positions.length; index += 3) {
    positions[index] = (Math.random() - 0.5) * 22;
    positions[index + 1] = (Math.random() - 0.5) * 16;
    positions[index + 2] = -Math.random() * 12;
  }
  const sprite = document.createElement('canvas');
  sprite.width = 32;
  sprite.height = 32;
  const spriteContext = sprite.getContext('2d');
  const glow = spriteContext.createRadialGradient(16, 16, 0, 16, 16, 16);
  glow.addColorStop(0, 'rgba(255,228,170,.8)');
  glow.addColorStop(0.2, 'rgba(201,165,92,.4)');
  glow.addColorStop(1, 'rgba(201,165,92,0)');
  spriteContext.fillStyle = glow;
  spriteContext.fillRect(0, 0, 32, 32);
  const particleGeometry = own(new THREE.BufferGeometry());
  particleGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const particleMaterial = own(
    new THREE.PointsMaterial({
      color: 0xc9a55c,
      size: 0.09,
      map: own(new THREE.CanvasTexture(sprite)),
      transparent: true,
      opacity: 0.6,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  scene.add(new THREE.Points(particleGeometry, particleMaterial));

  let frame = 0,
    last = 0,
    lastRender = 0,
    sampleTime = 0,
    sampleFrames = 0,
    quality = 0,
    resizeTimer = 0;
  let targetX = 0,
    targetY = 0,
    scroll = 0,
    disposed = false;
  function lowerQuality() {
    quality += 1;
    renderer.setPixelRatio(Math.min(devicePixelRatio, quality > 1 ? 0.85 : 1.1));
    particleGeometry.setDrawRange(0, Math.floor(particleCount / (quality + 1)));
    objects.forEach((object) => {
      object.visible = false;
    });
    if (quality > 1) star.visible = false;
  }
  const draw = (time) => {
    if (disposed || document.hidden || !document.hasFocus()) {
      frame = 0;
      return;
    }
    if (time - lastRender < 1000 / 30) {
      frame = requestAnimationFrame(draw);
      return;
    }
    lastRender = time;
    const elapsed = last ? Math.min((time - last) / 1000, 0.1) : 0;
    last = time;
    sampleTime += elapsed;
    sampleFrames += 1;
    if (sampleTime >= 2) {
      if (sampleFrames / sampleTime < 40 && quality < 2) lowerQuality();
      sampleTime = 0;
      sampleFrames = 0;
    }
    for (let index = 1; index < positions.length; index += 3) {
      positions[index] += elapsed * 0.045;
      if (positions[index] > 8) positions[index] = -8;
    }
    particleGeometry.attributes.position.needsUpdate = true;
    ring.rotation.z += elapsed * 0.025;
    star.rotation.y += elapsed * 0.02;
    world.rotation.y += (targetX * 0.035 - world.rotation.y) * 0.03;
    camera.position.x += (targetX * 0.1 - camera.position.x) * 0.025;
    camera.position.y += (targetY * 0.08 - scroll * 0.25 - camera.position.y) * 0.025;
    renderer.render(scene, camera);
    frame = requestAnimationFrame(draw);
  };
  const resume = () => {
    if (!frame && !disposed && !document.hidden && document.hasFocus()) {
      last = 0;
      frame = requestAnimationFrame(draw);
    }
  };
  const pause = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    last = 0;
    sampleTime = 0;
    sampleFrames = 0;
  };
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden) pause();
      else resume();
    },
    { signal },
  );
  window.addEventListener('blur', pause, { signal });
  window.addEventListener('focus', resume, { signal });
  window.addEventListener(
    'pointermove',
    (event) => {
      if (event.pointerType === 'mouse') {
        targetX = (event.clientX / innerWidth) * 2 - 1;
        targetY = (event.clientY / innerHeight) * 2 - 1;
      }
    },
    { passive: true, signal },
  );
  window.addEventListener(
    'scroll',
    () => {
      scroll = Math.min(scrollY / innerHeight, 5);
    },
    { passive: true, signal },
  );
  window.addEventListener(
    'resize',
    () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        camera.aspect = innerWidth / innerHeight;
        camera.updateProjectionMatrix();
        const narrow = innerWidth < 768;
        renderer.setPixelRatio(
          Math.min(devicePixelRatio, quality > 1 ? 0.85 : quality ? 1.1 : narrow ? 1.5 : 2),
        );
        particleGeometry.setDrawRange(
          0,
          Math.min(narrow ? 260 : particleCount, Math.floor(particleCount / (quality + 1))),
        );
        renderer.setSize(innerWidth, innerHeight);
      }, 150);
    },
    { signal },
  );
  const permissionButton = document.querySelector('[data-device-motion]');
  if (permissionButton && 'DeviceOrientationEvent' in window) {
    permissionButton.hidden = false;
    permissionButton.disabled = false;
    permissionButton.addEventListener(
      'click',
      async () => {
        try {
          if (
            typeof DeviceOrientationEvent.requestPermission === 'function' &&
            (await DeviceOrientationEvent.requestPermission()) !== 'granted'
          )
            return;
          window.addEventListener(
            'deviceorientation',
            (event) => {
              targetX = Math.max(-1, Math.min(1, (event.gamma || 0) / 30));
              targetY = Math.max(-1, Math.min(1, (event.beta || 0) / 60));
            },
            { signal },
          );
          permissionButton.disabled = true;
        } catch {
          permissionButton.hidden = true;
        }
      },
      { signal },
    );
  }
  renderer.domElement.addEventListener(
    'webglcontextlost',
    (event) => {
      event.preventDefault();
      cleanup();
      host.classList.add('is-fallback');
      host.dataset.mode = 'fallback';
    },
    { signal },
  );
  renderer.render(scene, camera);
  resume();
  function cleanup() {
    if (disposed) return;
    disposed = true;
    pause();
    abort.abort();
    clearTimeout(resizeTimer);
    if (permissionButton) permissionButton.hidden = true;
    for (const resource of resources) resource.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
    renderer.domElement.remove();
  }
  return cleanup;
}
