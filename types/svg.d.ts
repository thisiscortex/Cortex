// SVG files imported from JS/TS resolve to React components via SVGR
// (see the webpack rule in next.config.mjs).
declare module '*.svg' {
  import type { FC, SVGProps } from 'react';
  const ReactComponent: FC<SVGProps<SVGSVGElement>>;
  export default ReactComponent;
}
