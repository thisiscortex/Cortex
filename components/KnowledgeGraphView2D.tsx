'use client';

import dynamic from 'next/dynamic';
import { Component, type CSSProperties, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { ENTITY_TYPE_HEX } from '@/lib/knowledge-graph/colors';
import type { GraphView, GraphViewNode } from '@/lib/knowledge-graph';
import { useTranslations } from 'next-intl';

/**
 * 2D force-directed graph with a hover label and precise canvas hit areas.
 *
 * Canvas keeps the overview smooth with hundreds of entities while a separate
 * pointer-area paint pass makes each node easier to click without overlapping
 * too much with its neighbors. The active label is drawn after the graph frame,
 * so it stays visible beside the hovered node.
 */

const ForceGraph2D = dynamic(() => import('react-force-graph-2d'), {
  ssr: false,
  loading: () => (
    <div style={{ padding: 32, textAlign: 'center', color: 'var(--cortex-text-muted)', fontSize: 13 }}>
      Loading graph…
    </div>
  ),
});

const MIN_HEIGHT = 420;
// Entity types come from the extractor as free-form strings, so anything the
// palette doesn't know about renders grey — the legend groups those under one
// "other" row rather than listing every stray type.
const FALLBACK_NODE_HEX = '#999999';
// Keep even the least-mentioned entities comfortably visible; the pointer
// paint pass below adds more invisible padding without enlarging the circles.
const NODE_REL_SIZE = 5;
const LABEL_FONT_PX = 12;
const POINTER_PADDING_PX = 3;
const DEFAULT_GRAPH_COLORS = {
  background: '#161616',
  link: 'rgba(255,255,255,0.18)',
  text: 'rgba(255,255,255,0.52)',
  textActive: '#ffffff',
  uiScale: 1,
};

class GraphErrorBoundary extends Component<{ children: ReactNode; fallbackText?: string }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    // eslint-disable-next-line no-console
    console.error('Knowledge graph failed to render:', error);
  }

  render() {
    if (this.state.failed) {
      return (
        <div style={{ padding: 16, color: 'var(--cortex-text-muted)', fontSize: 13, textAlign: 'center' }}>
          {this.props.fallbackText || 'Couldn’t render the graph on this machine.'}
        </div>
      );
    }
    return this.props.children;
  }
}

function nodeHex(type: string): string {
  return ENTITY_TYPE_HEX[type as keyof typeof ENTITY_TYPE_HEX] || FALLBACK_NODE_HEX;
}

/**
 * Legend rows for the types actually present, most common first — a static list
 * of every known entity type would mostly show colors the current graph never
 * uses. Types outside the palette all render grey, so they collapse into one
 * "other" row to avoid repeating the same swatch.
 */
function buildLegend(nodes: Array<{ type: string }>): Array<{ label: string; color: string; count: number }> {
  const known = new Map<string, number>();
  let unknown = 0;

  for (const node of nodes) {
    const type = node.type;
    if (type && type in ENTITY_TYPE_HEX) known.set(type, (known.get(type) || 0) + 1);
    else unknown += 1;
  }

  const rows = [...known.entries()]
    .map(([label, count]) => ({ label, color: nodeHex(label), count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));

  if (unknown) rows.push({ label: 'other', color: FALLBACK_NODE_HEX, count: unknown });
  return rows;
}

function readGraphColors() {
  if (typeof window === 'undefined') return DEFAULT_GRAPH_COLORS;
  const styles = window.getComputedStyle(document.documentElement);
  const background = styles.getPropertyValue('--cortex-surface-2').trim() || DEFAULT_GRAPH_COLORS.background;
  const line = styles.getPropertyValue('--cortex-line').trim();

  return {
    background,
    link: line ? `rgba(${line},0.18)` : DEFAULT_GRAPH_COLORS.link,
    text: styles.getPropertyValue('--cortex-text-muted').trim() || DEFAULT_GRAPH_COLORS.text,
    textActive: styles.getPropertyValue('--cortex-text').trim() || DEFAULT_GRAPH_COLORS.textActive,
    uiScale: Number.parseFloat(styles.getPropertyValue('--font-scale')) || DEFAULT_GRAPH_COLORS.uiScale,
  };
}

// Overlaid on the canvas (the graph fills its container, so there's no room to
// place the legend beside it) and pointer-transparent so it never steals the
// orbit/zoom drags that land on the corner.
const legendStyles: Record<string, CSSProperties> = {
  panel: {
    position: 'absolute',
    top: 10,
    left: 10,
    zIndex: 1,
    pointerEvents: 'none',
    display: 'flex',
    flexDirection: 'column',
    gap: 4,
    padding: '8px 10px',
    borderRadius: 8,
    border: '1px solid rgba(255,255,255,0.08)',
    background: 'rgba(0,0,0,0.42)',
    fontSize: 11,
    lineHeight: 1.2,
  },
  row: { display: 'flex', alignItems: 'center', gap: 7 },
  swatch: { width: 9, height: 9, borderRadius: '50%', flexShrink: 0 },
  label: { color: 'var(--cortex-text-2)' },
  count: { marginLeft: 'auto', color: 'var(--cortex-text-muted)', fontVariantNumeric: 'tabular-nums' },
};

type PositionedGraphNode = GraphViewNode & {
  x?: number;
  y?: number;
};

function nodeRadius(node: GraphViewNode): number {
  return NODE_REL_SIZE + Math.sqrt(Math.min(node.mentions, 400)) * 0.22;
}

export default function KnowledgeGraphView2D({
  data,
  onSelect,
  height = 480,
}: {
  data: GraphView;
  onSelect?: (node: { id: string; name: string }) => void;
  height?: number;
}) {
  const t = useTranslations('knowledgeGraph');
  const containerRef = useRef<HTMLDivElement | null>(null);
  const fgRef = useRef<any>(null);
  const hasAutoFitRef = useRef(false);
  const forcesConfiguredRef = useRef(false);
  const [size, setSize] = useState({ width: 800, height: Math.max(MIN_HEIGHT, height) });
  const [graphColors, setGraphColors] = useState(DEFAULT_GRAPH_COLORS);
  const [hoveredNode, setHoveredNode] = useState<PositionedGraphNode | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w) setSize((s) => ({ ...s, width: Math.max(320, Math.round(w)) }));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const updateColors = () => setGraphColors(readGraphColors());
    updateColors();

    const observer = new MutationObserver(updateColors);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style'] });
    return () => observer.disconnect();
  }, []);

  // react-force-graph-2d mutates the objects it's given (adds x/y/vx/vy),
  // so give it its own copies rather than the raw API response — otherwise a
  // second graph or the next fetch's plain data would inherit stray fields.
  const graphData = useMemo(
    () => ({
      nodes: data.nodes.map((n) => ({ ...n })),
      links: data.edges.map((e) => ({ source: e.source, target: e.target, weight: e.weight })),
    }),
    [data],
  );

  const legend = useMemo(() => buildLegend(data.nodes), [data.nodes]);
  const canvasWidth = Math.round(size.width * graphColors.uiScale);
  const canvasHeight = Math.round(size.height * graphColors.uiScale);

  useEffect(() => {
    hasAutoFitRef.current = false;
    forcesConfiguredRef.current = false;
  }, [graphData]);

  return (
    <div
      ref={containerRef}
      style={{ width: '100%', height: size.height, position: 'relative', overflow: 'hidden' }}
    >
      {data.nodes.length ? (
        <GraphErrorBoundary fallbackText={t('renderError')}>
          <div style={legendStyles.panel} aria-label={t('legendAria')}>
            {legend.map((row) => (
              <div key={row.label === 'other' ? t('legendOther') : row.label} style={legendStyles.row}>
                <span style={{ ...legendStyles.swatch, background: row.color }} aria-hidden="true" />
                <span style={legendStyles.label}>{row.label}</span>
                <span style={legendStyles.count}>{row.count}</span>
              </div>
            ))}
          </div>
          <div
            style={{
              position: 'absolute',
              inset: 0,
              width: canvasWidth,
              height: canvasHeight,
              // The app scales <body> with CSS zoom. force-graph subtracts the
              // visually zoomed DOM rect from pointer coordinates but samples
              // an unzoomed hit canvas, shifting hover/click at non-100% font
              // scales. Cancel inherited zoom for the canvas, then give it the
              // scaled dimensions so its visual size still fills the card.
              zoom: 1 / graphColors.uiScale,
            }}
          >
            <ForceGraph2D
              ref={fgRef}
              graphData={graphData}
              width={canvasWidth}
              height={canvasHeight}
              backgroundColor={graphColors.background}
              nodeId="id"
              nodeLabel={() => ''}
              nodeCanvasObject={(rawNode: any, context: CanvasRenderingContext2D, globalScale: number) => {
                const node = rawNode as PositionedGraphNode;
                if (node.x == null || node.y == null) return;
                const radius = nodeRadius(node) / globalScale;
                const active = node.id === hoveredNode?.id;

                context.beginPath();
                context.arc(node.x, node.y, radius + (active ? 1.5 / globalScale : 0), 0, 2 * Math.PI);
                context.fillStyle = nodeHex(node.type);
                context.fill();
                if (active) {
                  context.strokeStyle = graphColors.textActive;
                  context.lineWidth = 1.5 / globalScale;
                  context.stroke();
                }
              }}
              nodePointerAreaPaint={(rawNode: any, color: string, context: CanvasRenderingContext2D, globalScale: number) => {
                const node = rawNode as PositionedGraphNode;
                if (node.x == null || node.y == null) return;
                context.fillStyle = color;
                context.beginPath();
                context.arc(
                  node.x,
                  node.y,
                  (nodeRadius(node) + POINTER_PADDING_PX) / globalScale,
                  0,
                  2 * Math.PI,
                );
                context.fill();
              }}
              linkColor={() => graphColors.link}
              linkCanvasObjectMode={() => 'replace'}
              linkCanvasObject={(link: any, context: CanvasRenderingContext2D, globalScale: number) => {
                const source = link.source as PositionedGraphNode;
                const target = link.target as PositionedGraphNode;
                if (source.x == null || source.y == null || target.x == null || target.y == null) return;
                context.beginPath();
                context.moveTo(source.x, source.y);
                context.lineTo(target.x, target.y);
                context.strokeStyle = graphColors.link;
                context.lineWidth = Math.min(1.6, 0.25 + Math.log2((link.weight || 1) + 1) * 0.22) / globalScale;
                context.stroke();
              }}
              onRenderFramePost={(context: CanvasRenderingContext2D, globalScale: number) => {
                const node = hoveredNode;
                if (!node || node.x == null || node.y == null) return;
                const fontSize = LABEL_FONT_PX / globalScale;
                const paddingX = 6 / globalScale;
                const paddingY = 4 / globalScale;
                const radius = nodeRadius(node) / globalScale;
                const label = `${node.name} (${node.type}) — ${node.mentions} mentions`;
                const labelX = node.x + radius + 7 / globalScale;

                context.font = `600 ${fontSize}px system-ui, sans-serif`;
                const labelWidth = context.measureText(label).width;
                context.fillStyle = 'rgba(0,0,0,0.82)';
                context.fillRect(
                  labelX - paddingX,
                  node.y - fontSize / 2 - paddingY,
                  labelWidth + paddingX * 2,
                  fontSize + paddingY * 2,
                );
                context.strokeStyle = 'rgba(255,255,255,0.16)';
                context.lineWidth = 1 / globalScale;
                context.strokeRect(
                  labelX - paddingX,
                  node.y - fontSize / 2 - paddingY,
                  labelWidth + paddingX * 2,
                  fontSize + paddingY * 2,
                );
                context.fillStyle = graphColors.textActive;
                context.textBaseline = 'middle';
                context.fillText(label, labelX, node.y);
              }}
              cooldownTime={4000}
              enableNodeDrag
              enablePanInteraction
              enableZoomInteraction
              onEngineTick={() => {
                if (forcesConfiguredRef.current || !fgRef.current) return;
                forcesConfiguredRef.current = true;
                // The default layout packs highly connected conversation
                // entities into nearly coincident circles. More repulsion and
                // longer, softer links leave enough room for precise gestures.
                fgRef.current.d3Force('charge')?.strength(-110);
                fgRef.current.d3Force('link')?.distance(52).strength(0.22);
                fgRef.current.d3ReheatSimulation();
              }}
              onNodeHover={(node: any) => {
                setHoveredNode((current) => current?.id === node?.id ? current : (node || null));
              }}
              onNodeClick={(node: any) => onSelect?.({ id: node.id, name: node.name })}
              onEngineStop={() => {
                if (hasAutoFitRef.current) return;
                hasAutoFitRef.current = true;
                fgRef.current?.zoomToFit(500, 36);
              }}
            />
          </div>
        </GraphErrorBoundary>
      ) : (
        <div style={{ padding: 16, color: 'var(--cortex-text-muted)', fontSize: 13, textAlign: 'center' }}>
          {t('emptyGraph')}
        </div>
      )}
    </div>
  );
}
