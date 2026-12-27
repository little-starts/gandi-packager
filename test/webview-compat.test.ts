import {describe, expect, it} from 'vitest';
import {installWebViewCompat, throwIfAborted} from '../packages/core/src/webview-compat';

describe('WebView compatibility shims', () => {
  it('throwIfAborted works with and without native AbortSignal.prototype.throwIfAborted', () => {
    const original = AbortSignal.prototype.throwIfAborted;
    try {
      delete (AbortSignal.prototype as {throwIfAborted?: unknown}).throwIfAborted;
      const active = new AbortController();
      expect(() => throwIfAborted(active.signal)).not.toThrow();
      expect(() => throwIfAborted(undefined)).not.toThrow();

      active.abort();
      expect(() => throwIfAborted(active.signal)).toThrow();

      const custom = new AbortController();
      const reason = new Error('custom-cancel');
      custom.abort(reason);
      expect(() => throwIfAborted(custom.signal)).toThrow('custom-cancel');
    } finally {
      Object.defineProperty(AbortSignal.prototype, 'throwIfAborted', {
        configurable: true,
        writable: true,
        value: original,
      });
    }
  });

  it('installWebViewCompat polyfills missing legacy WebView APIs cleanly', () => {
    const origThrowIfAborted = AbortSignal.prototype.throwIfAborted;
    const origHasOwn = Object.hasOwn;
    const origStructuredClone = globalThis.structuredClone;
    const origReplaceAll = String.prototype.replaceAll;
    const origArrayAt = Array.prototype.at;
    const origStringAt = String.prototype.at;
    const typedArrayProto = Object.getPrototypeOf(Uint8Array.prototype);
    const origTypedAt = typedArrayProto.at;

    try {
      delete (AbortSignal.prototype as {throwIfAborted?: unknown}).throwIfAborted;
      delete (Object as {hasOwn?: unknown}).hasOwn;
      delete (globalThis as {structuredClone?: unknown}).structuredClone;
      delete (String.prototype as {replaceAll?: unknown}).replaceAll;
      delete (Array.prototype as {at?: unknown}).at;
      delete (String.prototype as {at?: unknown}).at;
      delete typedArrayProto.at;

      installWebViewCompat();

      // AbortSignal.prototype.throwIfAborted
      const controller = new AbortController();
      expect(() => controller.signal.throwIfAborted()).not.toThrow();
      controller.abort(new DOMException('stopped', 'AbortError'));
      expect(() => controller.signal.throwIfAborted()).toThrow('stopped');

      // Object.hasOwn
      const nullProto = Object.create(null);
      nullProto.a = 1;
      expect(Object.hasOwn(nullProto, 'a')).toBe(true);
      expect(Object.hasOwn(nullProto, 'b')).toBe(false);

      // structuredClone (primitives, nested, binary, collections, circular)
      const cyclic: Record<string, unknown> = {
        num: 42,
        date: new Date('2026-01-01T00:00:00Z'),
        re: /abc/gi,
        bytes: new Uint8Array([1, 2, 3]),
        map: new Map([['k', {v: 1}]]),
        set: new Set(['x', 'y']),
      };
      cyclic.self = cyclic;
      const cloned = structuredClone(cyclic);
      expect(cloned).not.toBe(cyclic);
      expect(cloned.self).toBe(cloned);
      expect(cloned.num).toBe(42);
      expect((cloned.date as Date).getTime()).toBe((cyclic.date as Date).getTime());
      expect(cloned.date).not.toBe(cyclic.date);
      expect((cloned.re as RegExp).source).toBe('abc');
      expect((cloned.re as RegExp).flags).toBe('gi');
      expect(Array.from(cloned.bytes as Uint8Array)).toEqual([1, 2, 3]);
      expect(cloned.bytes).not.toBe(cyclic.bytes);
      expect(((cloned.map as Map<string, {v: number}>).get('k'))?.v).toBe(1);
      expect(Array.from(cloned.set as Set<string>)).toEqual(['x', 'y']);

      // String.prototype.replaceAll
      expect('a-b-c'.replaceAll('-', '_')).toBe('a_b_c');
      expect('a.b.c'.replaceAll('.', () => '/')).toBe('a/b/c');

      // .at()
      expect([10, 20, 30].at(-1)).toBe(30);
      expect([10, 20, 30].at(5)).toBeUndefined();
      expect('hello'.at(-2)).toBe('l');
      expect(new Uint8Array([7, 8, 9]).at(-1)).toBe(9);
    } finally {
      Object.defineProperty(AbortSignal.prototype, 'throwIfAborted', {configurable: true, writable: true, value: origThrowIfAborted});
      Object.defineProperty(Object, 'hasOwn', {configurable: true, writable: true, value: origHasOwn});
      Object.defineProperty(globalThis, 'structuredClone', {configurable: true, writable: true, value: origStructuredClone});
      Object.defineProperty(String.prototype, 'replaceAll', {configurable: true, writable: true, value: origReplaceAll});
      Object.defineProperty(Array.prototype, 'at', {configurable: true, writable: true, value: origArrayAt});
      Object.defineProperty(String.prototype, 'at', {configurable: true, writable: true, value: origStringAt});
      Object.defineProperty(typedArrayProto, 'at', {configurable: true, writable: true, value: origTypedAt});
    }
  });
});
