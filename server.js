import express from 'express';
import cors from 'cors';
import { readFileSync, writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const app = express();
const PORT = 3001;

// Middleware
app.use(cors());
app.use(express.json());

const CAMERA_STATE_FILE = join(__dirname, 'src', 'camera-state.json');

// GET endpoint to load camera state
app.get('/api/camera-state', (req, res) => {
  try {
    const data = readFileSync(CAMERA_STATE_FILE, 'utf8');
    const cameraState = JSON.parse(data);
    res.json(cameraState);
  } catch (error) {
    console.error('Error reading camera state:', error);
    // Return default camera state if file doesn't exist or is invalid
    const defaultState = {
      position: { x: 3, y: 4, z: 6 },
      rotation: { x: 0, y: 0 }
    };
    res.json(defaultState);
  }
});

// POST endpoint to save camera state
app.post('/api/camera-state', (req, res) => {
  try {
    const cameraState = req.body;
    
    // Validate the camera state structure
    if (!cameraState.position || !cameraState.rotation) {
      return res.status(400).json({ error: 'Invalid camera state format' });
    }

    // Write to file with pretty formatting
    writeFileSync(CAMERA_STATE_FILE, JSON.stringify(cameraState, null, 2));
    
    console.log('Camera state saved:', cameraState);
    res.json({ success: true, message: 'Camera state saved successfully' });
  } catch (error) {
    console.error('Error saving camera state:', error);
    res.status(500).json({ error: 'Failed to save camera state' });
  }
});

app.listen(PORT, () => {
  console.log(`Camera state server running on http://localhost:${PORT}`);
});