import fs from 'fs';
import path from 'path';
import { NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Electron starts the packaged Next server with standalone as cwd. The build
// copies only the assets this route serves; development reads node_modules.
const NODE_MODULES_ROOT = path.join(process.cwd(), 'node_modules');
const PACKAGED_ASSETS_DIR = path.join(process.cwd(), 'voice-assets');
const VAD_DIST_DIR = fs.existsSync(PACKAGED_ASSETS_DIR)
  ? PACKAGED_ASSETS_DIR : path.join(NODE_MODULES_ROOT, '@ricky0123', 'vad-web', 'dist');
const ORT_DIST_DIR = fs.existsSync(PACKAGED_ASSETS_DIR)
  ? PACKAGED_ASSETS_DIR : path.join(NODE_MODULES_ROOT, 'onnxruntime-web', 'dist');
const VAD_ASSET_PATHS: Record<string, string> = {
  'silero_vad_v5.onnx': path.join(VAD_DIST_DIR, 'silero_vad_v5.onnx'),
  'vad.worklet.bundle.min.js': path.join(VAD_DIST_DIR, 'vad.worklet.bundle.min.js'),
};

// ONNX Runtime loads the selected WASM helper by name. Restrict this route to
// its shipped runtime files; it must never become a generic node_modules file
// reader just because the renderer needs a model asset.
const ORT_ASSET = /^ort-wasm-simd-threaded\.(?:wasm|mjs)$/;

function assetPath(asset: string): string | null {
  try {
    if (asset in VAD_ASSET_PATHS) return VAD_ASSET_PATHS[asset];
    if (ORT_ASSET.test(asset)) {
      return path.join(ORT_DIST_DIR, asset);
    }
  } catch {
    // A missing packaged asset is reported as unavailable rather than leaking a
    // filesystem path or the module-resolution error to the renderer.
  }
  return null;
}

function contentType(asset: string): string {
  if (asset.endsWith('.onnx')) return 'application/octet-stream';
  if (asset.endsWith('.wasm')) return 'application/wasm';
  return 'text/javascript; charset=utf-8';
}

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ asset: string }> },
) {
  const { asset } = await params;
  const file = assetPath(asset);
  if (!file) return NextResponse.json({ error: 'Voice asset not found' }, { status: 404 });

  try {
    const data = fs.readFileSync(file);
    return new NextResponse(data, {
      headers: {
        'Content-Type': contentType(asset),
        'Cache-Control': 'public, max-age=31536000, immutable',
      },
    });
  } catch {
    return NextResponse.json({ error: 'Voice asset unavailable' }, { status: 503 });
  }
}
