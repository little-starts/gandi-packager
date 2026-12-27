/**
 * Lightweight runtime compatibility shims for older mobile browsers and WebViews
 * (e.g. Android WebView 80-99, iOS Safari / WKWebView < 15.4, domestic built-in kernels).
 * Never overrides native implementations when already present.
 */

function fallbackAbortReason(signal: AbortSignal): unknown {
  if ('reason' in signal && (signal as {reason?: unknown}).reason !== undefined) {
    return (signal as {reason?: unknown}).reason;
  }
  return new DOMException('The operation was aborted.', 'AbortError');
}

export function throwIfAborted(signal?: AbortSignal | null): void {
  if (!signal?.aborted) return;
  if (typeof signal.throwIfAborted === 'function') {
    signal.throwIfAborted();
    return;
  }
  throw fallbackAbortReason(signal);
}

function cloneValue(value: unknown, seen: WeakMap<object, unknown>): unknown {
  if (value === null || typeof value !== 'object') return value;
  const existing = seen.get(value);
  if (existing !== undefined) return existing;

  if (value instanceof Date) return new Date(value.getTime());
  if (value instanceof RegExp) return new RegExp(value.source, value.flags);
  if (value instanceof ArrayBuffer) return value.slice(0);

  if (ArrayBuffer.isView(value)) {
    const bufferCopy = value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength);
    if (value instanceof DataView) return new DataView(bufferCopy);
    const Ctor = value.constructor as new (buffer: ArrayBuffer) => ArrayBufferView;
    return new Ctor(bufferCopy);
  }

  if (Array.isArray(value)) {
    const copy: unknown[] = new Array(value.length);
    seen.set(value, copy);
    for (let index = 0; index < value.length; index++) {
      if (index in value) copy[index] = cloneValue(value[index], seen);
    }
    return copy;
  }

  if (value instanceof Map) {
    const copy = new Map();
    seen.set(value, copy);
    value.forEach((entryValue, entryKey) => {
      copy.set(cloneValue(entryKey, seen), cloneValue(entryValue, seen));
    });
    return copy;
  }

  if (value instanceof Set) {
    const copy = new Set();
    seen.set(value, copy);
    value.forEach(entry => {
      copy.add(cloneValue(entry, seen));
    });
    return copy;
  }

  if (typeof DOMException === 'function' && value instanceof DOMException) {
    return new DOMException(value.message, value.name);
  }

  if (value instanceof Error) {
    const copy = new Error(value.message);
    copy.name = value.name;
    if (value.stack !== undefined) copy.stack = value.stack;
    return copy;
  }

  const proto = Object.getPrototypeOf(value);
  const copy: Record<string, unknown> = proto === null ? Object.create(null) : {};
  seen.set(value, copy);
  for (const key of Object.keys(value as Record<string, unknown>)) {
    copy[key] = cloneValue((value as Record<string, unknown>)[key], seen);
  }
  return copy;
}

function fallbackStructuredClone<T>(value: T): T {
  return cloneValue(value, new WeakMap()) as T;
}

function fallbackAt<T>(this: ArrayLike<T>, index: number): T | undefined {
  let normalized = Math.trunc(index) || 0;
  if (normalized < 0) normalized += this.length;
  if (normalized < 0 || normalized >= this.length) return undefined;
  return this[normalized];
}

export function installWebViewCompat(): void {
  const scope = globalThis as Record<string, unknown>;

  if (typeof AbortSignal === 'function' && typeof AbortSignal.prototype.throwIfAborted !== 'function') {
    Object.defineProperty(AbortSignal.prototype, 'throwIfAborted', {
      configurable: true,
      writable: true,
      value: function throwIfAbortedShim(this: AbortSignal) {
        if (this.aborted) throw fallbackAbortReason(this);
      },
    });
  }

  if (typeof Object.hasOwn !== 'function') {
    Object.defineProperty(Object, 'hasOwn', {
      configurable: true,
      writable: true,
      value: function hasOwnShim(object: object, key: PropertyKey): boolean {
        if (object === null || object === undefined) {
          throw new TypeError('Cannot convert undefined or null to object');
        }
        return Object.prototype.hasOwnProperty.call(Object(object), key);
      },
    });
  }

  if (typeof scope.structuredClone !== 'function') {
    Object.defineProperty(scope, 'structuredClone', {
      configurable: true,
      writable: true,
      value: fallbackStructuredClone,
    });
  }

  if (typeof String.prototype.replaceAll !== 'function') {
    Object.defineProperty(String.prototype, 'replaceAll', {
      configurable: true,
      writable: true,
      value: function replaceAllShim(this: string, search: string | RegExp, replacement: string | ((...args: any[]) => string)): string {
        if (search instanceof RegExp) {
          if (!search.global) throw new TypeError('String.prototype.replaceAll called with a non-global RegExp argument');
          return this.replace(search, replacement as any);
        }
        const needle = String(search);
        if (typeof replacement === 'function') {
          const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          return this.replace(new RegExp(escaped, 'g'), replacement as any);
        }
        return this.split(needle).join(String(replacement));
      },
    });
  }

  if (typeof Array.prototype.at !== 'function') {
    Object.defineProperty(Array.prototype, 'at', {
      configurable: true,
      writable: true,
      value: fallbackAt,
    });
  }

  if (typeof String.prototype.at !== 'function') {
    Object.defineProperty(String.prototype, 'at', {
      configurable: true,
      writable: true,
      value: fallbackAt,
    });
  }

  const typedArrayProto = Object.getPrototypeOf(Uint8Array.prototype);
  if (typedArrayProto && typeof typedArrayProto.at !== 'function') {
    Object.defineProperty(typedArrayProto, 'at', {
      configurable: true,
      writable: true,
      value: fallbackAt,
    });
  }
}
