'use strict';
const path = require('node:path');
const ts = require('typescript');
const METHODS = new Set(['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS', 'HEAD']);

// Build-time wrapping gives caught 5xx coverage across API families without
// editing hundreds of route handlers. No request/response body is inspected.
function transform(source, filename, root) {
  const route = path.relative(root, filename).replaceAll(path.sep, '/').replace(/^app/, '').replace(/\/route\.ts$/, '');
  const ast = ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const edits = [];
  const exports = [];
  for (const statement of ast.statements) {
    const modifier = statement.modifiers?.find(item => item.kind === ts.SyntaxKind.ExportKeyword);
    if (!modifier) continue;
    if (ts.isFunctionDeclaration(statement) && statement.name && METHODS.has(statement.name.text)) {
      edits.push([modifier.getStart(ast), modifier.end, '']); exports.push(statement.name.text);
    } else if (ts.isVariableStatement(statement)) {
      const declarations = statement.declarationList.declarations;
      if (declarations.length === 1 && ts.isIdentifier(declarations[0].name) && METHODS.has(declarations[0].name.text)) {
        edits.push([modifier.getStart(ast), modifier.end, '']); exports.push(declarations[0].name.text);
      }
    }
  }
  if (!exports.length) return source;
  let result = source;
  for (const [start, end, text] of edits.sort((a, b) => b[0] - a[0])) result = result.slice(0, start) + text + result.slice(end);
  result += '\nimport { withObservedRoute as __cortexObservedRoute } from "@/lib/observability/server";\n';
  for (const name of exports) {
    result += `const __cortex${name} = __cortexObservedRoute(${name}, ${JSON.stringify(route)}, ${JSON.stringify(name)});\nexport { __cortex${name} as ${name} };\n`;
  }
  return result;
}
module.exports = function routeLoader(source) {
  this.cacheable?.();
  return transform(source, this.resourcePath, this.rootContext);
};
module.exports.transform = transform;
