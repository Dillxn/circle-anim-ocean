import * as THREE from 'three';
import {
  EffectComposer,
  EffectPass,
  RenderPass,
  DepthOfFieldEffect,
} from 'postprocessing';

class ParticleGrid {
  constructor() {
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(
      75,
      window.innerWidth / window.innerHeight,
      0.1,
      1000
    );
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      stencil: false,
      depth: true, // Enable depth buffer for proper DOF
      alpha: false, // Better performance when we don't need transparency
    });

    // Use full device pixel ratio for crisp rendering on high-DPI displays
    this.renderer.setPixelRatio(window.devicePixelRatio);

    // Camera controls
    this.keys = {};
    this.cameraRotation = { x: 0, y: 0 };
    this.moveSpeed = 5.0;
    this.lookSpeed = 2.0; // Speed for arrow key rotation

    // Camera persistence
    this.cameraStateFile = 'camera-state.json';
    this.lastMovementTime = 0;
    this.saveDelay = 1000; // Save after 1 second of no movement
    this.isMoving = false;

    this.init();
    this.setupControls();
    this.loadCameraState();
    this.start();
  }

  async start() {
    await this.createParticleSystem();
    this.animate();
  }

  init() {
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.setClearColor(0x000000);
    document.body.appendChild(this.renderer.domElement);

    // Position camera slightly above and to the right of the grid
    this.camera.position.set(3, 4, 6);
    this.camera.lookAt(3, 0, 0);

    // Setup post-processing for DOF
    this.setupPostProcessing();

    // Handle window resize with throttling
    let resizeTimeout;
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimeout);
      resizeTimeout = setTimeout(() => {
        this.camera.aspect = window.innerWidth / window.innerHeight;
        this.camera.updateProjectionMatrix();
        this.renderer.setSize(window.innerWidth, window.innerHeight);
        this.composer.setSize(window.innerWidth, window.innerHeight);
      }, 100);
    });
  }

  setupControls() {
    // Keyboard controls
    window.addEventListener('keydown', (event) => {
      this.keys[event.code] = true;
    });

    window.addEventListener('keyup', (event) => {
      this.keys[event.code] = false;
    });
  }

  updateCamera(deltaTime) {
    // Handle movement input (WASD)
    const moveVector = new THREE.Vector3();

    if (this.keys['KeyW']) moveVector.z -= 1;
    if (this.keys['KeyS']) moveVector.z += 1;
    if (this.keys['KeyA']) moveVector.x -= 1;
    if (this.keys['KeyD']) moveVector.x += 1;

    // Handle rotation input (Arrow keys)
    let rotationChanged = false;
    if (this.keys['ArrowLeft']) {
      this.cameraRotation.y += this.lookSpeed * deltaTime;
      rotationChanged = true;
    }
    if (this.keys['ArrowRight']) {
      this.cameraRotation.y -= this.lookSpeed * deltaTime;
      rotationChanged = true;
    }
    if (this.keys['ArrowUp']) {
      this.cameraRotation.x += this.lookSpeed * deltaTime;
      rotationChanged = true;
    }
    if (this.keys['ArrowDown']) {
      this.cameraRotation.x -= this.lookSpeed * deltaTime;
      rotationChanged = true;
    }

    // Clamp vertical rotation
    this.cameraRotation.x = Math.max(
      -Math.PI / 2,
      Math.min(Math.PI / 2, this.cameraRotation.x)
    );

    // Check if camera is moving
    const isCurrentlyMoving = moveVector.length() > 0 || rotationChanged;

    // Normalize movement vector
    if (moveVector.length() > 0) {
      moveVector.normalize();

      // Get camera's current direction vectors (including vertical component)
      const cameraDirection = new THREE.Vector3();
      this.camera.getWorldDirection(cameraDirection);

      const right = new THREE.Vector3();
      right.crossVectors(cameraDirection, this.camera.up).normalize();

      const up = new THREE.Vector3();
      up.crossVectors(right, cameraDirection).normalize();

      // Create movement relative to camera orientation (including vertical)
      const movement = new THREE.Vector3();
      movement.addScaledVector(cameraDirection, -moveVector.z); // Forward/backward
      movement.addScaledVector(right, moveVector.x); // Left/right

      // Apply movement
      this.camera.position.addScaledVector(
        movement,
        this.moveSpeed * deltaTime
      );
    }

    // Apply rotation
    this.camera.rotation.order = 'YXZ';
    this.camera.rotation.y = this.cameraRotation.y;
    this.camera.rotation.x = this.cameraRotation.x;

    // Handle camera state saving
    if (isCurrentlyMoving) {
      this.isMoving = true;
      this.lastMovementTime = performance.now();
    } else if (
      this.isMoving &&
      performance.now() - this.lastMovementTime > this.saveDelay
    ) {
      this.isMoving = false;
      this.saveCameraState();
    }
  }

  async createParticleSystem() {
    console.log('Creating particle system...');

    // Load SVG as texture
    const texture = await this.loadSVGTexture('/images/circle.svg');
    console.log('Texture loaded:', texture);

    // Grid parameters - optimized for performance
    const gridSize = 12; // Reduced from 15 for better performance
    const spacing = 0.7;
    const particleCount = gridSize * gridSize;

    // Create geometry
    const geometry = new THREE.BufferGeometry();
    const positions = new Float32Array(particleCount * 3);
    const colors = new Float32Array(particleCount * 3);

    let index = 0;
    for (let i = 0; i < gridSize; i++) {
      for (let j = 0; j < gridSize; j++) {
        positions[index * 3] = (i - gridSize / 2) * spacing; // X: left-right
        positions[index * 3 + 1] = 0; // Y: height (ground level)
        positions[index * 3 + 2] = (j - gridSize / 2) * spacing; // Z: forward-back

        // Add some color variation
        const hue = (i + j) / (gridSize * 2);
        const color = new THREE.Color().setHSL(hue, 0.7, 0.6);
        colors[index * 3] = color.r;
        colors[index * 3 + 1] = color.g;
        colors[index * 3 + 2] = color.b;

        index++;
      }
    }

    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    // Create material optimized for DOF
    const material = new THREE.PointsMaterial({
      map: texture,
      size: 0.8,
      vertexColors: true,
      transparent: true,
      alphaTest: 0.1,
      blending: THREE.NormalBlending, // Use normal blending for proper depth
      sizeAttenuation: true,
      fog: false, // Disable fog calculations
      depthWrite: true, // Enable depth writing for DOF
      depthTest: true, // Enable depth testing for DOF
    });

    // Share geometry across all grids to save memory
    this.sharedGeometry = geometry;

    // Store grid parameters for animation
    this.gridSize = gridSize;
    this.spacing = spacing;
    this.gridSpacing = gridSize * spacing;

    // Create multiple grids for infinite scrolling - reuse geometry
    this.grids = [];
    for (let i = 0; i < 3; i++) {
      const particles = new THREE.Points(this.sharedGeometry, material);
      particles.position.x = i * this.gridSpacing;
      particles.position.z = 0;
      particles.frustumCulled = true; // Enable frustum culling
      this.scene.add(particles);
      this.grids.push(particles);
    }

    console.log('Particle system created with', this.grids.length, 'grids');
  }

  setupPostProcessing() {
    // Create composer for post-processing with higher resolution
    this.composer = new EffectComposer(this.renderer, {
      frameBufferType: THREE.HalfFloatType, // Better precision for DOF
    });

    // Add render pass
    const renderPass = new RenderPass(this.scene, this.camera);
    this.composer.addPass(renderPass);

    // Create bokeh DOF with clear foreground focus zone
    const depthOfFieldEffect = new DepthOfFieldEffect(this.camera, {
      focusDistance: .1, // Focus on particles in the middle distance
      focalLength: .5, // Wider focus zone for clear foreground
      bokehScale: 8.0, // Large bokeh circles for background
      height: 720, // High resolution for smooth bokeh
      width: 720,
    });

    // Add effect pass
    const effectPass = new EffectPass(this.camera, depthOfFieldEffect);
    effectPass.renderToScreen = true;
    this.composer.addPass(effectPass);
  }

  loadSVGTexture(url) {
    return new Promise((resolve) => {
      // Convert SVG to canvas texture with high resolution
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');

        // Use higher resolution for crisp rendering
        const size = 256; // Increased from 64 to 256 for better quality
        canvas.width = size;
        canvas.height = size;

        // Enable image smoothing for better quality
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';

        ctx.drawImage(img, 0, 0, size, size);

        const texture = new THREE.CanvasTexture(canvas);
        texture.generateMipmaps = true; // Enable mipmaps for better quality at distance
        texture.minFilter = THREE.LinearMipmapLinearFilter;
        texture.magFilter = THREE.LinearFilter;
        texture.needsUpdate = true;

        // Clean up blob URL to prevent memory leaks
        URL.revokeObjectURL(img.src);

        resolve(texture);
      };

      // Convert SVG to data URL
      fetch(url)
        .then((response) => response.text())
        .then((svgText) => {
          const blob = new Blob([svgText], { type: 'image/svg+xml' });
          img.src = URL.createObjectURL(blob);
        });
    });
  }

  saveCameraState() {
    const cameraState = {
      position: {
        x: this.camera.position.x,
        y: this.camera.position.y,
        z: this.camera.position.z,
      },
      rotation: {
        x: this.cameraRotation.x,
        y: this.cameraRotation.y,
      },
    };

    try {
      localStorage.setItem(this.cameraStateFile, JSON.stringify(cameraState));
      console.log('Camera state saved:', cameraState);
    } catch (error) {
      console.warn('Failed to save camera state:', error);
    }
  }

  loadCameraState() {
    try {
      const savedState = localStorage.getItem(this.cameraStateFile);
      if (savedState) {
        const cameraState = JSON.parse(savedState);

        // Restore camera position
        this.camera.position.set(
          cameraState.position.x,
          cameraState.position.y,
          cameraState.position.z
        );

        // Restore camera rotation
        this.cameraRotation.x = cameraState.rotation.x;
        this.cameraRotation.y = cameraState.rotation.y;

        // Apply rotation to camera
        this.camera.rotation.order = 'YXZ';
        this.camera.rotation.x = this.cameraRotation.x;
        this.camera.rotation.y = this.cameraRotation.y;

        console.log('Camera state loaded:', cameraState);
      } else {
        console.log('No saved camera state found, using default position');
      }
    } catch (error) {
      console.warn('Failed to load camera state:', error);
    }
  }

  animate() {
    requestAnimationFrame(() => this.animate());

    if (!this.grids || this.grids.length === 0) {
      this.composer.render();
      return;
    }

    // Use performance.now() for better precision
    const currentTime = performance.now() * 0.001;
    const deltaTime = currentTime - (this.lastTime || currentTime);
    this.lastTime = currentTime;

    // Update camera controls
    this.updateCamera(deltaTime);

    const scrollSpeed = 1.0;

    // Infinite left scrolling with proper wrapping
    const totalWidth = this.gridSpacing * this.grids.length;
    const scrollOffset = (currentTime * scrollSpeed) % totalWidth;

    for (let i = 0; i < this.grids.length; i++) {
      const grid = this.grids[i];
      const basePosition = i * this.gridSpacing;
      grid.position.x = basePosition - scrollOffset;

      // Wrap grids that have moved too far left to the right side
      if (grid.position.x < -this.gridSpacing) {
        grid.position.x += totalWidth;
      }
    }

    // Render with post-processing
    this.composer.render();
  }
}

// Initialize the app
new ParticleGrid();
