// @vitest-environment node
// TC-USE-02, NFR-09: the texts written in the pages themselves are under 25 words too. A value ("{…}") counts as two.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { expect, it } from 'vitest';

const root = import.meta.dirname;

/** The text of an element with the text of the elements inside it. */
function textOf(element: ts.JsxElement): string {
  return element.children
    .map((child) => {
      if (ts.isJsxText(child)) return child.text;
      if (ts.isJsxElement(child)) return textOf(child);
      if (!ts.isJsxExpression(child) || !child.expression) return '';
      return ts.isStringLiteral(child.expression) ? child.expression.text : ' value value ';
    })
    .join('');
}

function textsIn(file: string): string[] {
  const source = ts.createSourceFile(
    file,
    readFileSync(join(root, file), 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );
  const texts: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isJsxElement(node) && node.children.some((c) => ts.isJsxText(c) && c.text.trim()))
      texts.push(textOf(node));
    else if (ts.isStringLiteralLike(node)) texts.push(node.text);
    else if (ts.isTemplateExpression(node))
      texts.push(
        node.head.text +
          node.templateSpans.map((span) => `value value${span.literal.text}`).join(''),
      );
    ts.forEachChild(node, visit);
  };
  visit(source);
  // A sentence starts with a capital letter or a value; class names and codes do not.
  return texts.map((t) => t.replace(/\s+/g, ' ').trim()).filter((t) => /^([A-Z]|value)/.test(t));
}

it('TC-USE-02: every sentence of the pages is under 25 words', () => {
  const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter(
    (f) => /\.tsx?$/.test(f) && !/\.test\.|\.d\.ts$|^(mocks|test)\b/.test(f),
  );
  const sentences = files.flatMap(textsIn).flatMap((text) => text.split(/(?<=[.!?])\s+/));
  // The search finds the texts of the pages: more than the sentences of one screen.
  expect(sentences.length).toBeGreaterThan(300);
  expect(sentences.filter((s) => s.split(' ').length >= 25)).toEqual([]);
});
