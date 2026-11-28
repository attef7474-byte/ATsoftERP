import React from 'react';

import { useF9Shortcut } from '../src/components/admin/shell/f9-shortcut';

type Rendered = { unmount(): void };
const { act, create } = require('react-test-renderer') as {
  act(callback: () => void): void;
  create(element: React.ReactElement): Rendered;
};

function Harness({ onToggle }: { onToggle: () => void }) {
  useF9Shortcut(onToggle);
  return null;
}

describe('global F9 search shortcut', () => {
  it('opens global search only when a local lookup has not handled the key', () => {
    const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const target = new EventTarget();
    const onToggle = jest.fn();
    let view: Rendered | undefined;

    Object.defineProperty(globalThis, 'window', { configurable: true, value: target });
    try {
      act(() => { view = create(React.createElement(Harness, { onToggle })); });
      const handled = Object.assign(new Event('keydown', { cancelable: true }), { key: 'F9' });
      handled.preventDefault();
      target.dispatchEvent(handled);
      expect(onToggle).not.toHaveBeenCalled();

      const open = Object.assign(new Event('keydown', { cancelable: true }), { key: 'F9' });
      target.dispatchEvent(open);
      expect(onToggle).toHaveBeenCalledTimes(1);
      expect(open.defaultPrevented).toBe(true);
    } finally {
      act(() => { view?.unmount(); });
      if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
      else Reflect.deleteProperty(globalThis, 'window');
    }
  });
});
