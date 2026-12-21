import { afterEach, test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readSidebarOpen, writeSidebarOpen } from '../src/lib/sidebar-state.ts';

const originalWindow = globalThis.window;
afterEach(() => { globalThis.window = originalWindow; });

function setStorage(storage: Pick<Storage, 'getItem' | 'setItem'>) {
  globalThis.window = { localStorage: storage } as Window & typeof globalThis;
}

test('reads both saved sidebar states', () => {
  let value: string | null = '1';
  setStorage({ getItem: () => value, setItem: (_key, next) => { value = next; } });
  assert.equal(readSidebarOpen(), true);
  value = '0';
  assert.equal(readSidebarOpen(), false);
});

test('defaults open when the value is missing or unexpected', () => {
  let value: string | null = null;
  setStorage({ getItem: () => value, setItem: () => {} });
  assert.equal(readSidebarOpen(), true);
  value = 'closed';
  assert.equal(readSidebarOpen(), true);
});

test('defaults open and ignores writes when storage throws', () => {
  setStorage({
    getItem: () => { throw new Error('blocked'); },
    setItem: () => { throw new Error('blocked'); },
  });
  assert.equal(readSidebarOpen(), true);
  assert.doesNotThrow(() => writeSidebarOpen(false));
});
