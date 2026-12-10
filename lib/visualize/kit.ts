import fs from 'fs';
import path from 'path';
import { createHash } from 'crypto';
import { CODEX_HOME_DIR } from '../paths';
import { fallbackBridge, fallbackCss, fallbackRuntime } from './fallback-kit';
const sources = 'blob: data: https://cdnjs.cloudflare.com https://cdn.jsdelivr.net https://esm.sh https://fonts.bunny.net https://fonts.googleapis.com https://fonts.gstatic.com https://unpkg.com';
const component = 'https://persistent.oaistatic.com/plugins/visualize/';
/** Exact installed render.py 1.0.89 _FRAME_CSP, extended only by frame-ancestors/sandbox response restrictions. */
export const FRAME_CSP = [`default-src 'none'`, `script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' ${sources} ${component}`, `style-src 'unsafe-inline' ${sources} ${component}charts/`, `img-src ${sources}`, `font-src ${sources}`, `media-src ${sources}`, 'worker-src blob:', 'connect-src blob: data:', `frame-src 'none'`, `object-src 'none'`, `base-uri 'none'`, `form-action 'none'`].join('; ');
export interface VisualizeKit { css: string; template: string; bridge: string; calendar: string; version: string; fallback: boolean; csp: string }
/** Parse only the kit's declarative CSP literals; never execute plugin Python. */
export function installedFrameCsp(render: string): string {
  const resourcesBlock = render.match(/_RESOURCE_SOURCES = " "\.join\(([\s\S]*?)\n\)/)?.[1];
  const componentSource = render.match(/_COMPONENT_SOURCE = "([^"]+)"/)?.[1];
  const cspBlock = render.match(/_FRAME_CSP = "; "\.join\(([\s\S]*?)\n\)/)?.[1];
  if (!resourcesBlock || !componentSource || !cspBlock) throw new Error('Unsupported kit CSP');
  const resources = [...resourcesBlock.matchAll(/"([^"\n]*)"/g)].map(m=>m[1]).join(' ');
  const directives = [...cspBlock.matchAll(/(?:f)?"([^"\n]*)"/g)].map(m=>m[1].replaceAll('{_RESOURCE_SOURCES}',resources).replaceAll('{_COMPONENT_SOURCE}',componentSource));
  const csp = directives.join('; ');
  // New contracts require explicit review before loading their resources.
  if (csp !== FRAME_CSP) throw new Error('Unsupported kit CSP');
  return csp;
}
function digest(data: Buffer) { return createHash('sha256').update(data).digest('hex'); }
export function loadVisualizeKit(home = CODEX_HOME_DIR): VisualizeKit {
  for (const provider of ['openai-curated-remote', 'openai-bundled', 'openai-primary-runtime']) {
    const root = path.join(home, 'plugins', 'cache', provider, 'visualize');
    let versions: string[];
    try { versions = fs.readdirSync(root).sort((a,b) => b.localeCompare(a, undefined, {numeric:true})); } catch { continue; }
    for (const version of versions) {
      try {
        const dir = path.join(root, version);
        const integrity = JSON.parse(fs.readFileSync(path.join(dir, 'integrity.json'), 'utf8')) as {files: {path:string;sha256:string}[]};
        const read = (relative: string) => {
          const entry = integrity.files.find(e => e.path === relative);
          const bytes = fs.readFileSync(path.join(dir, relative));
          if (!entry || digest(bytes) !== entry.sha256) throw new Error('Kit integrity mismatch');
          return bytes.toString('utf8');
        };
        const css = read('skills/visualize/assets/visualize.css');
        const template = read('skills/visualize/assets/visualize.html');
        const bridge = read('skills/visualize/assets/standalone-host-bridge.js');
        const calendar = read('skills/visualize/assets/calendar.js');
        // Refuse an unknown CSP/bridge version instead of silently widening capabilities.
        const render = read('skills/visualize/scripts/render.py');
        if (!render.includes('"connect-src blob: data:"') || !bridge.includes('codex-visualization-initialize')) throw new Error('Unsupported kit contract');
        const supported = new Set(['height', 'widget-state-write', 'open-external', 'follow-up', 'scroll-to']);
        for (const match of bridge.matchAll(/postToHost\(\s*"([^"]+)"/g)) {
          if (!supported.has(match[1])) throw new Error('Unsupported kit bridge message');
        }
        const csp = installedFrameCsp(render);
        return {css, template, bridge, calendar, version, fallback:false, csp};
      } catch { /* Corrupt or changed kit: try older installed version, then fallback. */ }
    }
  }
  return {css:fallbackCss, template:'<!--__INLINE_VISUALIZATION_FRAGMENT__--><script src="https://unpkg.com/lucide@0.468.0/dist/umd/lucide.min.js"></script><script>'+fallbackRuntime+'</script>', bridge:fallbackBridge, calendar:'', version:'cortex-fallback', fallback:true, csp:FRAME_CSP};
}
const json = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c');
/**
 * Pointer events over an iframe go to the frame, so the host page never sees
 * :hover there and could not reveal its "open in browser" icon. The frame
 * reports enter/leave to its parent instead; the host accepts it only from
 * this frame's own window. Inert when the page is opened on its own.
 */
export const HOVER_REPORTER = `(()=>{if(window.parent===window)return;let last=0;const send=v=>window.parent.postMessage({type:'cortex-visualize-hover',inside:v},'*');document.addEventListener('mouseover',()=>{last=Date.now();send(true)});document.addEventListener('mousemove',()=>{const now=Date.now();if(now-last>250){last=now;send(true)}});document.addEventListener('mouseout',e=>{if(!e.relatedTarget)send(false)});window.addEventListener('blur',()=>send(false))})();`;
export function assembleVisualization(fragment: string, options: { theme?: string; mode?: string; state?: unknown; fontSize?: number } = {}, kit = loadVisualizeKit()): string {
  const theme = options.theme === 'light' ? 'light' : 'dark';
  const bridge = kit.bridge.replace('mediaQuery.matches ? "dark" : "light"', JSON.stringify(theme));
  const width = options.mode === 'wide' ? 1024 : 736;
  return `<!doctype html><html data-theme="${theme}" data-visualize-standalone><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${kit.css}\n:root{color-scheme:${theme};--font-size-base:${Math.min(24,Math.max(10,options.fontSize || 14))}px}html,body{margin:0;padding:0}body{max-width:${width}px;overflow-wrap:anywhere}img,canvas,svg{max-width:100%}</style></head><body><script type="application/json" id="codex-visualization-widget-state">${json({widgetState:options.state ?? null,statePersistence:'local'})}</script><script>${HOVER_REPORTER}</script><script>${bridge}</script>${kit.template.replace('<!--__INLINE_VISUALIZATION_FRAGMENT__-->', () => `<script>${kit.calendar}</script>${fragment}`)}</body></html>`;
}
