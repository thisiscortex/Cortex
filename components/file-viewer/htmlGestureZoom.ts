const GESTURE_ZOOM_SCRIPT = `<script data-cortex-html-gesture-zoom>(()=>{
const memoryStorage=()=>{
  const values=new Map();
  return {
    get length(){return values.size;},
    key:index=>[...values.keys()][Number(index)]??null,
    getItem:key=>values.has(String(key))?values.get(String(key)):null,
    setItem:(key,value)=>{values.set(String(key),String(value));},
    removeItem:key=>{values.delete(String(key));},
    clear:()=>{values.clear();}
  };
};
globalThis.__cortexPreviewLocalStorage=memoryStorage();
globalThis.__cortexPreviewSessionStorage=memoryStorage();
const root=document.documentElement,min=.5,max=3;
let zoom=1,pending=0,anchor=null;
const captureAnchor=(x,y)=>{
  const element=document.elementFromPoint(x,y);
  if(!element)return null;
  const rect=element.getBoundingClientRect();
  return {element,x,y,rx:rect.width?(x-rect.left)/rect.width:0,ry:rect.height?(y-rect.top)/rect.height:0};
};
const restoreAnchor=point=>{
  if(!point?.element?.isConnected)return;
  const rect=point.element.getBoundingClientRect();
  scrollBy(rect.left+rect.width*point.rx-point.x,rect.top+rect.height*point.ry-point.y);
};
const apply=(next,x=innerWidth/2,y=innerHeight/2)=>{
  next=Math.max(min,Math.min(max,next));
  if(Math.abs(next-zoom)<.001)return;
  zoom=next;anchor=captureAnchor(x,y);
  if(pending)return;
  pending=requestAnimationFrame(()=>{
    pending=0;
    const renderedAnchor=anchor;
    root.style.zoom=String(zoom);
    requestAnimationFrame(()=>{
      restoreAnchor(renderedAnchor);
      if(anchor===renderedAnchor)anchor=null;
    });
  });
};
addEventListener('wheel',event=>{
  if(!event.ctrlKey)return;
  event.preventDefault();
  apply(zoom*Math.exp(-event.deltaY*.002),event.clientX,event.clientY);
},{passive:false});
addEventListener('keydown',event=>{
  if(!(event.metaKey||event.ctrlKey))return;
  if(event.key==='0'){event.preventDefault();apply(1);return;}
  if(event.key==='+'||event.key==='='){event.preventDefault();apply(zoom*1.1);return;}
  if(event.key==='-'){event.preventDefault();apply(zoom/1.1);}
});
})();</script>`;

/** Add preview-only zoom controls inside the sandboxed document itself. */
export function withHtmlGestureZoom(html: string): string {
  const previewStorageScope = 'const localStorage=globalThis.__cortexPreviewLocalStorage;const sessionStorage=globalThis.__cortexPreviewSessionStorage;';
  const scoped = html.replace(/<script\b([^>]*)>/gi, (tag, attributes: string) => {
    if (/\bsrc\s*=/i.test(attributes) || /data-cortex-html-gesture-zoom/i.test(attributes)) return tag;
    return `${tag}${previewStorageScope}`;
  });
  if (/<head(?:\s[^>]*)?>/i.test(scoped)) {
    return scoped.replace(/<head(?:\s[^>]*)?>/i, (head) => `${head}${GESTURE_ZOOM_SCRIPT}`);
  }
  if (/<html(?:\s[^>]*)?>/i.test(scoped)) {
    return scoped.replace(/<html(?:\s[^>]*)?>/i, (root) => `${root}<head>${GESTURE_ZOOM_SCRIPT}</head>`);
  }
  const doctype = scoped.match(/^\s*<!doctype[^>]*>/i)?.[0];
  return doctype
    ? `${doctype}<head>${GESTURE_ZOOM_SCRIPT}</head>${scoped.slice(doctype.length)}`
    : `<head>${GESTURE_ZOOM_SCRIPT}</head>${scoped}`;
}
