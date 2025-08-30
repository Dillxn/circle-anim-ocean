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
    const gridSize = 48; // Reduced from 15 for better performance
    const spacing = 2.1;
    const particleSize = 2;

    // Create a single plane geometry for all particles
    const planeGeometry = new THREE.PlaneGeometry(particleSize, particleSize);

    // Create material for flat-lying SVGs
    const material = new THREE.MeshBasicMaterial({
      map: texture,
      transparent: true,
      alphaTest: 0.1,
      side: THREE.DoubleSide, // Visible from both sides
      depthWrite: true,
      depthTest: true,
    });

    // Store grid parameters for animation
    this.gridSize = gridSize;
    this.spacing = spacing;
    this.gridSpacing = gridSize * spacing;

    // Wave parameters for ocean-like effect
    this.waveParams = {
      amplitude: 0.4, // Height of waves
      frequency: 0.8, // Wave frequency
      speed: 1.2, // Wave animation speed
      waveLength: 4.0, // Distance between wave peaks
      secondaryAmplitude: 0.15, // Secondary wave height
      secondaryFrequency: 1.5, // Secondary wave frequency
    };

    // Create multiple grids for infinite scrolling
    this.grids = [];
    for (let gridIndex = 0; gridIndex < 3; gridIndex++) {
      const gridGroup = new THREE.Group();

      // Create individual planes for each position in the grid
      for (let i = 0; i < gridSize; i++) {
        for (let j = 0; j < gridSize; j++) {
          const plane = new THREE.Mesh(planeGeometry, material.clone());

          // Store original grid position for wave calculations
          const originalX = (i - gridSize / 2) * spacing;
          const originalZ = (j - gridSize / 2) * spacing;

          plane.userData = {
            originalX: originalX,
            originalZ: originalZ,
            gridI: i,
            gridJ: j,
          };

          // Position the plane
          plane.position.set(
            originalX, // X: left-right
            0, // Y: height (will be animated with waves)
            originalZ // Z: forward-back
          );

          // Rotate to lie flat on the ground (facing up)
          plane.rotation.x = -Math.PI / 2;

          // Add some color variation with ocean-like blues and greens
          const hue = 0.5 + (i + j) / (gridSize * 8); // Blue-green range
          const saturation = 0.6 + Math.sin((i + j) * 0.5) * 0.2;
          const lightness = 0.4 + Math.cos((i - j) * 0.3) * 0.2;
          const color = new THREE.Color().setHSL(hue, saturation, lightness);
          plane.material.color = color;

          // Store the original base color for animation
          plane.userData.baseColor = color.clone();

          gridGroup.add(plane);
        }
      }

      gridGroup.position.x = gridIndex * this.gridSpacing;
      gridGroup.position.z = 0;
      gridGroup.frustumCulled = true;

      this.scene.add(gridGroup);
      this.grids.push(gridGroup);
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

    // Create bokeh DOF with clear foreground focus zone using bokeh shader 2
    const depthOfFieldEffect = new DepthOfFieldEffect(this.camera, {
      focusDistance: 0.01, // Focus on particles in the middle distance
      focalLength: 0.01, // Wider focus zone for clear foreground
      bokehScale: 8.0, // Large bokeh circles for background
      height: 720, // High resolution for smooth bokeh
      width: 720,
      bokeh: 2, // Use bokeh shader 2 for different bokeh rendering
    });

    // Add effect pass
    const effectPass = new EffectPass(this.camera, depthOfFieldEffect);
    effectPass.renderToScreen = true;
    this.composer.addPass(effectPass);
  }

  animateWaves(grid, time) {
    // Animate each particle in the grid with wave motion
    grid.children.forEach((particle) => {
      if (!particle.userData) return;

      const { originalX, originalZ } = particle.userData;

      // Calculate world position including grid offset
      const worldX = originalX + grid.position.x;
      const worldZ = originalZ + grid.position.z;

      // Primary wave - main ocean swell
      const primaryWave =
        Math.sin(
          worldX / this.waveParams.waveLength + time * this.waveParams.speed
        ) * this.waveParams.amplitude;

      // Secondary wave - cross-directional waves for more realistic motion
      const secondaryWave =
        Math.sin(
          worldZ / (this.waveParams.waveLength * 0.7) +
            worldX / (this.waveParams.waveLength * 1.3) +
            time * this.waveParams.speed * this.waveParams.secondaryFrequency
        ) * this.waveParams.secondaryAmplitude;

      // Tertiary wave - small ripples for detail
      const ripples = Math.sin(worldX * 2.5 + worldZ * 1.8 + time * 3.0) * 0.05;

      // Combine all wave components
      const totalWaveHeight = primaryWave + secondaryWave + ripples;

      // Apply wave height to particle position
      particle.position.y = totalWaveHeight;

      // Add subtle rotation based on wave slope for more realism
      const waveSlope =
        Math.cos(
          worldX / this.waveParams.waveLength + time * this.waveParams.speed
        ) * 0.1;

      particle.rotation.z = waveSlope * 0.2;

      // Subtle color variation based on wave height for depth effect
      const waveIntensity =
        (totalWaveHeight + this.waveParams.amplitude) /
        (this.waveParams.amplitude * 2);

      // Create dramatic pulsing highlight effect that fades in and out
      const pulseSpeed = 1.5; // Speed of the pulse cycle
      const pulsePhase =
        (time * pulseSpeed + worldX * 0.8 + worldZ * 0.6) % (Math.PI * 2);
      const pulseIntensity = (Math.sin(pulsePhase) + 1) * 0.5; // 0 to 1

      // Create a more dramatic pulse curve (sharper peaks)
      const sharpPulse = Math.pow(pulseIntensity, 0.3);

      // Combine wave-based color with dramatic pulsing highlight
      const baseMultiplier = 0.6 + waveIntensity * 0.4; // Slightly darker base
      const highlightMultiplier = 1.0 + sharpPulse * 2.5; // Much brighter highlights
      const finalMultiplier = baseMultiplier * highlightMultiplier;

      // Apply color with dramatic fade in/out effect
      particle.material.color.copy(particle.userData.baseColor);
      particle.material.color.multiplyScalar(finalMultiplier);
    });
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

    const scrollSpeed = 2.0;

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

      // Apply wave animation to each particle in the grid
      this.animateWaves(grid, currentTime);
    }

    // Render with post-processing
    this.composer.render();
  }
}

// Initialize the app
new ParticleGrid();
