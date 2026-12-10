import { NextResponse } from 'next/server';
import { readWebArtifact } from '@/lib/web-artifacts/registry';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'font-src data:',
  'media-src data: blob:',
  "connect-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'self'",
  'sandbox allow-scripts',
].join('; ');

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const artifact = readWebArtifact(id);
  if (!artifact) return NextResponse.json({ error: 'Unknown website preview' }, { status: 404 });
  // Dimensions only: the opaque-origin child receives no host API or credentials.
  const sizeReporter = `<script>(()=>{let last=0;const report=()=>{const body=document.body;if(!body)return;const style=getComputedStyle(body);const height=Math.ceil(Math.max(body.scrollHeight,body.getBoundingClientRect().height)+parseFloat(style.marginTop||0)+parseFloat(style.marginBottom||0));if(height!==last){last=height;parent.postMessage({type:'cortex:web-artifact-size',id:'${id}',height},'*')}};new ResizeObserver(report).observe(document.documentElement);addEventListener('load',report);report()})()</script>`;
  // ChatGPT's carousel uses CDN Lucide icons. Keep its arrows visible offline
  // without allowing remote scripts through the sandbox's existing CSP.
  const carouselIcons = '<style>.viz-carousel-controls i[data-lucide="chevron-left"],.viz-carousel-controls i[data-lucide="chevron-right"]{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;font-style:normal;font-size:24px;line-height:1}.viz-carousel-controls i[data-lucide="chevron-left"]::before{content:"‹"}.viz-carousel-controls i[data-lucide="chevron-right"]::before{content:"›"}</style>';
  // Changing a slide from its footer must reveal its beginning, not retain
  // the previous slide's scroll position; the parent reveals only its focused frame.
  const carouselScroll = `<script>document.querySelectorAll(".viz-carousel").forEach(root=>new MutationObserver(()=>{window.scrollTo({top:root.getBoundingClientRect().top+window.scrollY,left:0,behavior:"instant"});if(document.hasFocus())parent.postMessage({type:'cortex:web-artifact-slide',id:'${id}'},'*')}).observe(root,{attributes:true,attributeFilter:["data-active-variant"]}))</script>`;
  return new NextResponse(artifact.html + (new URL(req.url).searchParams.get('inline') === '1' ? carouselIcons + carouselScroll + sizeReporter : ''), { headers: {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': CSP,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store',
    'Cross-Origin-Resource-Policy': 'same-origin',
  } });
}
