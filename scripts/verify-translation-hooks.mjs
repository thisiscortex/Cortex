import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import ts from 'typescript';

function functionName(node, source) {
  if (node.name?.getText) return node.name.getText(source);
  const parent = node.parent;
  if (ts.isVariableDeclaration(parent) || ts.isPropertyAssignment(parent)) return parent.name.getText(source);
  return '(callback)';
}

function hasReturn(node) {
  if (ts.isFunctionLike(node)) return false;
  if (ts.isReturnStatement(node)) return true;
  return ts.forEachChild(node, hasReturn) || false;
}

function isControlFlow(node) {
  return ts.isIfStatement(node) || ts.isConditionalExpression(node)
    || ts.isForStatement(node) || ts.isForOfStatement(node) || ts.isForInStatement(node)
    || ts.isWhileStatement(node) || ts.isDoStatement(node) || ts.isSwitchStatement(node)
    || ts.isTryStatement(node)
    || (ts.isBinaryExpression(node) && [
      ts.SyntaxKind.AmpersandAmpersandToken,
      ts.SyntaxKind.BarBarToken,
      ts.SyntaxKind.QuestionQuestionToken,
    ].includes(node.operatorToken.kind));
}

function violations(file, contents) {
  const source = ts.createSourceFile(file, contents, ts.ScriptTarget.Latest, true,
    /\.[jt]sx$/.test(file) ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found = [];
  function visit(node) {
    if (ts.isCallExpression(node) && node.expression.getText(source) === 'useTranslations') {
      const functions = [];
      let conditional = false;
      let precedingReturn = false;
      for (let parent = node.parent; parent; parent = parent.parent) {
        if (ts.isFunctionLike(parent)) {
          if (!functions.length && parent.body && ts.isBlock(parent.body)) {
            precedingReturn = parent.body.statements.some((statement) =>
              statement.end <= node.getStart(source) && hasReturn(statement));
          }
          functions.push(functionName(parent, source));
        } else if (!functions.length && isControlFlow(parent)) {
          conditional = true;
        }
      }
      const owner = functions[0] || '(module)';
      if (!/^(use[A-Z]|[A-Z])/.test(owner) || functions.length !== 1 || conditional || precedingReturn) {
        const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
        found.push(`${file}:${line} (${owner})`);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return found;
}

// Check that the guard catches each failure mode that caused production UI errors.
assert.deepEqual(violations('valid.tsx', "function Panel() { const t = useTranslations('chat'); return t('ok'); }"), []);
for (const source of [
  "function Panel() { return items.map(() => useTranslations('chat')); }",
  "function Panel() { if (ready) return null; return useTranslations('chat'); }",
  "function Panel() { return ready && useTranslations('chat'); }",
  "function label() { return useTranslations('chat'); }",
]) assert.equal(violations('invalid.tsx', source).length, 1);

const sources = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', 'app', 'components', 'lib', 'products', 'scripts'])
  .toString('utf8').split('\0').filter((file) => /\.[jt]sx?$/.test(file));
const errors = sources.flatMap((file) => {
  const contents = fs.readFileSync(file, 'utf8');
  return contents.includes('useTranslations(') ? violations(file, contents) : [];
});
assert.equal(errors.length, 0, `useTranslations must be called unconditionally in a component or custom hook:\n${errors.join('\n')}`);
console.log(`Translation hook verification passed (${sources.length} source files).`);
