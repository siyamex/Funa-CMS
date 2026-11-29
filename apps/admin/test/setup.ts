import { GlobalRegistrator } from '@happy-dom/global-registrator'

/**
 * Bun's own networking, streams, crypto and timers. The tests run the real server in this process, and
 * it needs these, not happy-dom's look-alikes. The DOM itself comes from happy-dom.
 */
const KEEP = [
  'fetch',
  'Request',
  'Response',
  'Headers',
  'FormData',
  'Blob',
  'File',
  'URL',
  'URLSearchParams',
  'ReadableStream',
  'WritableStream',
  'TransformStream',
  'AbortController',
  'AbortSignal',
  'TextEncoder',
  'TextDecoder',
  'crypto',
  'setTimeout',
  'clearTimeout',
  'setInterval',
  'clearInterval',
  'queueMicrotask',
  'structuredClone',
  'performance',
] as const

const saved = KEEP.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const)
GlobalRegistrator.register({ url: 'http://localhost:3000/admin/' })
for (const [key, descriptor] of saved) {
  if (descriptor) Object.defineProperty(globalThis, key, descriptor)
}
