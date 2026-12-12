import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextZoom, presets } from '../public/js/zoom.js';
import { childrenOf, deepCount, folderById, loadFolders, pathOf } from '../public/js/folders.js';

test('Zoomstufen vorwärts, rückwärts, Grenzen und Zurücksetzen', () => {
  const values = [70, 80, 85, 90, 95, 100, 105, 110, 120, 130, 150];
  assert.deepEqual(presets, [80, 90, 100, 110, 120]);
  for (const [i, value] of values.entries()) {
    assert.equal(nextZoom(value, '+'), values[i + 1] ?? 150);
    assert.equal(nextZoom(value, '='), values[i + 1] ?? 150);
    assert.equal(nextZoom(value, '-'), values[i - 1] ?? 70);
    assert.equal(nextZoom(value, '0'), 100);
    assert.equal(nextZoom(value, 'x'), value);
  }
});

test('Ordnerbaum sortiert numerisch und verwirft veraltete Zähler beim Neuladen', async t => {
  const folders = [
    { id: 'a', name: 'Archiv', count: 2 },
    { id: 'b', name: 'Band 10', parentId: 'a', count: 5 },
    { id: 'c', name: 'Band 2', parentId: 'a', count: 1 },
    { id: 'd', name: 'Kapitel', parentId: 'c', count: 4 },
  ];
  t.mock.method(globalThis, 'fetch', async () => Response.json(folders));
  await loadFolders();
  assert.deepEqual(childrenOf('a').map(f => f.id), ['c', 'b']);
  assert.deepEqual(pathOf('d').map(f => f.id), ['a', 'c', 'd']);
  assert.equal(deepCount('a'), 12);
  assert.equal(deepCount('c'), 5);
  folders.pop();
  await loadFolders();
  assert.equal(deepCount('a'), 8);
  assert.equal(folderById('d'), undefined);
  assert.equal(deepCount('d'), 0);
});
