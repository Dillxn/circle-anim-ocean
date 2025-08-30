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
      depth: false,
    });

    // Performance optimizations
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

    this.init();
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

  async createParticleSystem() {
    console.log('Creating particle system...');

    // Load SVG as texture
    const texture = await this.loadSVGTexture('/images/circle.svg');
    console.log('Texture loaded:', texture);

    // Grid parameters - optimized for performance
    const gridSize = 12; // Reduced from 15 for better performance
    const spacing = 1.0;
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

    // Create material with performance optimizations
    const material = new THREE.PointsMaterial({
      map: texture,
      size: 0.8,
      vertexColors: true,
      transparent: true,
      alphaTest: 0.1,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
      fog: false, // Disable fog calculations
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
    // Create composer for post-processing
    this.composer = new EffectComposer(this.renderer);

    // Add render pass
    const renderPass = new RenderPass(this.scene, this.camera);
    this.composer.addPass(renderPass);

    // Create extreme depth of field effect - focus on middle row
    const depthOfFieldEffect = new DepthOfFieldEffect(this.camera, {
      focusDistance: 0.12, // Adjusted focus distance for higher camera position
      focalLength: 0.008, // Slightly increased for better focus control
      bokehScale: 15.0, // Increased blur for more dramatic effect
      height: 480,
    });

    // Add effect pass
    const effectPass = new EffectPass(this.camera, depthOfFieldEffect);
    effectPass.renderToScreen = true;
    this.composer.addPass(effectPass);
  }

  loadSVGTexture(url) {
    return new Promise((resolve) => {
      // Convert SVG to canvas texture with optimizations
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        canvas.width = 64;
        canvas.height = 64;

        ctx.drawImage(img, 0, 0, 64, 64);

        const texture = new THREE.CanvasTexture(canvas);
        texture.generateMipmaps = false; // Disable mipmaps for better performance
        texture.minFilter = THREE.LinearFilter;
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

  animate() {
    requestAnimationFrame(() => this.animate());

    if (!this.grids || this.grids.length === 0) {
      this.composer.render();
      return;
    }

    // Use performance.now() for better precision
    const time = performance.now() * 0.001;
    const scrollSpeed = 1.0;

    // Infinite left scrolling with optimized loop
    for (let i = 0; i < this.grids.length; i++) {
      const grid = this.grids[i];
      grid.position.x = i * this.gridSpacing - time * scrollSpeed;

      // Wrap around when grid moves too far left
      if (grid.position.x < -this.gridSpacing) {
        grid.position.x += this.gridSpacing * 3;
      }
    }

    // Render with post-processing
    this.composer.render();
  }
}

// Initialize the app
new ParticleGrid();
