import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const css = readFileSync(new URL('../src/styles/global.css', import.meta.url), 'utf8');

test('nenhuma regra estica a página com valores negativos em vw', () => {
  // Ex.: `inset: 0 -50vw` num ::before esticou a home de 1440 para 2024 px.
  assert.doesNotMatch(css, /-\s*\d+(\.\d+)?vw/);
});

test('a rede de segurança contra rolagem lateral está presente', () => {
  assert.match(css, /html, body \{ overflow-x: clip; \}/);
});

test('o trilho do carrossel rola dentro dele mesmo', () => {
  assert.match(css, /\.oferta-carrossel \{[^}]*overflow-x: auto/);
});
