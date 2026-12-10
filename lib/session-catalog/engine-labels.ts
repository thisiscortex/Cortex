import { readProviderDisplayNames } from '@/lib/display-names';
import type { Engine } from '@/lib/engines/types';
import { readSessionCatalog } from './service';

const wrapped = new WeakMap<Engine, Engine>();

function catalogRows(engine: Engine) {
  try {
    return readSessionCatalog(engine.kind)?.rows ?? [];
  } catch {
    return [];
  }
}

/**
 * Agents and project routes read engine lists while the sidebar reads the catalog.
 * The catalog owns project names, including renames and same-name parents, so both
 * show one name. A project not cataloged yet keeps its generated name.
 */
export function withCatalogProjectLabels(engine: Engine): Engine {
  const existing = wrapped.get(engine);
  if (existing) return existing;
  const result: Engine = {
    ...engine,
    listProjects() {
      const rows = new Map(catalogRows(engine).map((row) => [row.slug, row]));
      const names = readProviderDisplayNames(engine.kind).projects;
      return engine.listProjects().map((project) => {
        const row = rows.get(project.slug);
        const derivedLabel = row?.derivedProjectLabel ?? project.derivedLabel ?? project.label;
        return { ...project, derivedLabel, label: names[project.slug] ?? row?.projectLabel ?? project.label };
      });
    },
  };
  wrapped.set(engine, result);
  return result;
}
