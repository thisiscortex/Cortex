// Client-safe: the sidebar compares these without pulling in the session readers.
function pathSegments(cwd: string): string[] {
  return cwd.split(/[\\/]+/).filter(Boolean);
}

export function projectSlugForCwd(cwd: string): string {
  return cwd.replace(/[^a-zA-Z0-9]/g, '-');
}

/** A project's generated name, the same for every provider. */
export function projectLabelForCwd(cwd: string): string {
  return pathSegments(cwd).at(-1) || cwd;
}

/**
 * Projects sharing a name gain only the parent folders that tell them apart, so
 * `a/app` and `b/app` stay distinct while every other name stays short. A project
 * with no directory, such as Codex's `Chat`, keeps its name and still counts as a
 * clash for one that has a directory.
 */
export function disambiguateProjectLabels<T extends { readonly label: string; readonly cwd?: string }>(projects: readonly T[]): T[] {
  const byLabel = new Map<string, T[]>();
  for (const project of projects) byLabel.set(project.label, [...(byLabel.get(project.label) ?? []), project]);
  return projects.map((project) => {
    const clashes = byLabel.get(project.label)!.filter((other) => other !== project);
    if (!clashes.length || !project.cwd) return project;
    const parts = pathSegments(project.cwd);
    const others = clashes.flatMap((other) => other.cwd ? [pathSegments(other.cwd)] : []);
    for (let depth = 2; depth <= parts.length; depth += 1) {
      const label = parts.slice(-depth).join('/');
      if (others.every((other) => other.slice(-depth).join('/') !== label)) return { ...project, label };
    }
    return { ...project, label: parts.join('/') || project.label };
  });
}
