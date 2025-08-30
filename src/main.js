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

    // Mouse interaction
    this.mouse = new THREE.Vector2();
    this.raycaster = new THREE.Raycaster();
    this.hoveredParticle = null;
    this.hoverAnimations = new Map(); // Track hover animations for each particle

    this.init();
    this.setupControls();
    this.setupMouseControls();
    this.initializeApp();
  }

  async initializeApp() {
    await this.loadCameraState();
    await this.start();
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

  setupMouseControls() {
    // Mouse move event for hover detection
    window.addEventListener('mousemove', (event) => {
      // Convert mouse coordinates to normalized device coordinates (-1 to +1)
      this.mouse.x = (event.clientX / window.innerWidth) * 2 - 1;
      this.mouse.y = -(event.clientY / window.innerHeight) * 2 + 1;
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
    const gridSize = 40; // Reduced from 15 for better performance
    const spacing = 2.1;
    const particleSize = 1.8;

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

    // Create floating white particles
    await this.createFloatingParticles();

    // Wave parameters for ocean-like effect
    this.waveParams = {
      amplitude: 1, // Height of waves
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

          // Add vibrant color variation across the spectrum with seamless grid repetition
          const worldI = i + gridIndex * gridSize; // Global position across all grids
          const hue = ((worldI + j) / (gridSize * 2)) % 1.0; // Full color spectrum
          const saturation = 0.85 + Math.sin((worldI + j) * 0.5) * 0.15; // Much higher saturation
          const lightness = 0.55 + Math.cos((worldI - j) * 0.3) * 0.25; // Brighter colors
          const color = new THREE.Color().setHSL(hue, saturation, lightness);
          plane.material.color = color;

          // Store the original base color for animation
          plane.userData.baseColor = color.clone();
          plane.userData.hoverMultiplier = 1.0; // Current hover color multiplier
          plane.userData.targetHoverMultiplier = 1.0; // Target hover multiplier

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

      // Calculate distance-based opacity for depth of field effect
      const distanceToCamera = particle
        .getWorldPosition(new THREE.Vector3())
        .distanceTo(this.camera.position);
      const minDistance = 8.0; // Distance where opacity starts to fade (increased for more gradual)
      const maxDistance = 40.0; // Distance where opacity reaches minimum (extended range)
      const minOpacity = 0.02; // Lower minimum opacity for more dramatic fade

      // Calculate opacity based on distance with smooth exponential curve
      let depthOpacity = 1.0;
      if (distanceToCamera > minDistance) {
        const fadeRange = maxDistance - minDistance;
        const fadeProgress = Math.min(
          (distanceToCamera - minDistance) / fadeRange,
          1.0
        );

        // Use smooth exponential curve for more natural falloff
        const smoothProgress = 1.0 - Math.pow(1.0 - fadeProgress, 2.5);
        depthOpacity = 1.0 - smoothProgress * (1.0 - minOpacity);
      }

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

      // Apply color with dramatic fade in/out effect and hover multiplier
      particle.material.color.copy(particle.userData.baseColor);
      particle.material.color.multiplyScalar(
        finalMultiplier * particle.userData.hoverMultiplier
      );

      // Apply depth-based opacity
      particle.material.opacity = depthOpacity;
    });
  }

  async createFloatingParticles() {
    console.log('Creating floating white particles...');

    // Parameters for floating particles
    const particleCount = 50000;
    const heightRange = { min: -3, max: 7 }; // Height range for particles

    // Create geometry for smaller white dots
    const dotGeometry = new THREE.SphereGeometry(0.01, 3, 2); // Smaller radius and fewer segments

    // Create white material with more transparency
    const dotMaterial = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.8, // More transparent
    });

    // Create particle system - use multiple groups like the main grid for scrolling
    this.floatingParticleGroups = [];

    // Create 3 groups of particles to match the grid system
    for (let groupIndex = 0; groupIndex < 3; groupIndex++) {
      const particleGroup = new THREE.Group();

      for (let i = 0; i < particleCount / 3; i++) {
        const particle = new THREE.Mesh(dotGeometry, dotMaterial.clone());

        // Position particles within the grid area
        particle.position.set(
          (Math.random() - 0.5) * this.gridSpacing,
          heightRange.min + Math.random() * (heightRange.max - heightRange.min),
          (Math.random() - 0.5) * this.gridSpacing
        );

        // Store movement parameters for each particle
        particle.userData = {
          originalY: particle.position.y,
          floatOffset: Math.random() * Math.PI * 2, // Random phase for floating motion
          size: 0.015 + Math.random() * 0.015, // Smaller size variation
          opacity: 0.15 + Math.random() * 0.25, // Lower opacity variation
          driftZ: (Math.random() - 0.5) * 0.3, // Gentle Z drift
        };

        // Apply size and opacity variations
        particle.scale.setScalar(particle.userData.size / 0.02);
        particle.material.opacity = particle.userData.opacity;

        particleGroup.add(particle);
      }

      // Position groups to match grid spacing
      particleGroup.position.x = groupIndex * this.gridSpacing;
      particleGroup.position.z = 0;

      this.scene.add(particleGroup);
      this.floatingParticleGroups.push(particleGroup);
    }

    console.log(
      'Created',
      particleCount,
      'floating particles in',
      this.floatingParticleGroups.length,
      'groups'
    );
  }

  animateFloatingParticles(time, scrollOffset) {
    if (!this.floatingParticleGroups) return;

    // Apply the same scrolling logic as the main grids
    const totalWidth = this.gridSpacing * this.floatingParticleGroups.length;

    for (let i = 0; i < this.floatingParticleGroups.length; i++) {
      const particleGroup = this.floatingParticleGroups[i];
      const basePosition = i * this.gridSpacing;

      // Apply same scrolling as main grid
      particleGroup.position.x = basePosition - scrollOffset;

      // Wrap groups that have moved too far left to the right side
      if (particleGroup.position.x < -this.gridSpacing) {
        particleGroup.position.x += totalWidth;
      }

      // Animate individual particles within each group
      particleGroup.children.forEach((particle) => {
        const userData = particle.userData;

        // Gentle floating motion
        particle.position.y =
          userData.originalY +
          Math.sin(time * 0.4 + userData.floatOffset) * 0.4;

        // Subtle Z drift
        particle.position.z += userData.driftZ * 0.016;

        // Keep particles within bounds
        const halfGrid = this.gridSpacing / 2;
        if (particle.position.z > halfGrid) {
          particle.position.z = -halfGrid;
        } else if (particle.position.z < -halfGrid) {
          particle.position.z = halfGrid;
        }

        // Calculate distance-based opacity for floating particles
        const distanceToCamera = particle
          .getWorldPosition(new THREE.Vector3())
          .distanceTo(this.camera.position);
        const minDistance = 6.0; // Closer fade start for floating particles (increased)
        const maxDistance = 35.0; // Distance where opacity reaches minimum (extended)
        const minOpacity = 0.01; // Very low minimum opacity for floating particles

        // Calculate depth opacity with smooth curve
        let depthOpacity = 1.0;
        if (distanceToCamera > minDistance) {
          const fadeRange = maxDistance - minDistance;
          const fadeProgress = Math.min(
            (distanceToCamera - minDistance) / fadeRange,
            1.0
          );

          // Use gentler exponential curve for floating particles
          const smoothProgress = 1.0 - Math.pow(1.0 - fadeProgress, 3.0);
          depthOpacity = 1.0 - smoothProgress * (1.0 - minOpacity);
        }

        // Subtle opacity pulsing combined with depth opacity
        const pulsePhase = time * 0.6 + userData.floatOffset;
        const opacityMultiplier = 0.8 + Math.sin(pulsePhase) * 0.2;
        particle.material.opacity =
          userData.opacity * opacityMultiplier * depthOpacity;
      });
    }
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

  async saveCameraState() {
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
      const response = await fetch('http://localhost:3001/api/camera-state', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(cameraState),
      });

      if (response.ok) {
        console.log('Camera state saved:', cameraState);
      } else {
        console.warn('Failed to save camera state:', await response.text());
      }
    } catch (error) {
      console.warn('Failed to save camera state:', error);
    }
  }

  async loadCameraState() {
    try {
      const response = await fetch('http://localhost:3001/api/camera-state');

      if (response.ok) {
        const cameraState = await response.json();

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
      console.log('Using default camera position');
    }
  }

  updateMouseInteraction() {
    // Update raycaster with camera and mouse position
    this.raycaster.setFromCamera(this.mouse, this.camera);

    // Get all particles from all grids
    const allParticles = [];
    this.grids.forEach((grid) => {
      grid.children.forEach((particle) => {
        allParticles.push(particle);
      });
    });

    // Check for intersections
    const intersects = this.raycaster.intersectObjects(allParticles);

    // Reset previous hover state
    if (
      this.hoveredParticle &&
      this.hoveredParticle !== intersects[0]?.object
    ) {
      this.hoveredParticle.userData.targetHoverMultiplier = 1.0;
      this.hoveredParticle = null;
    }

    // Set new hover state
    if (intersects.length > 0) {
      const newHoveredParticle = intersects[0].object;
      if (newHoveredParticle !== this.hoveredParticle) {
        this.hoveredParticle = newHoveredParticle;
        this.hoveredParticle.userData.targetHoverMultiplier = 8.0; // Multiply color by 8x
      }
    }
  }

  animateHoverEffects(deltaTime) {
    // Animate hover color transitions for all particles
    this.grids.forEach((grid) => {
      grid.children.forEach((particle) => {
        const userData = particle.userData;

        // Smooth transition to target hover multiplier
        const lerpSpeed = 8.0; // Speed of color transition
        userData.hoverMultiplier = THREE.MathUtils.lerp(
          userData.hoverMultiplier,
          userData.targetHoverMultiplier,
          lerpSpeed * deltaTime
        );
      });
    });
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

    // Update mouse interaction
    this.updateMouseInteraction();

    // Animate hover effects
    this.animateHoverEffects(deltaTime);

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

    // Animate floating white particles with same scroll offset
    this.animateFloatingParticles(currentTime * 2, scrollOffset * 0.5);

    // Render with post-processing
    this.composer.render();
  }
}

// Initialize the app
new ParticleGrid();
