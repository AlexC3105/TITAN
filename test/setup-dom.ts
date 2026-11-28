// jsdom gaps used by the map components. Test-only.
if (typeof window !== 'undefined') {
  if (!('ResizeObserver' in window)) {
    class ResizeObserverStub {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    ;(window as unknown as { ResizeObserver: unknown }).ResizeObserver = ResizeObserverStub
    ;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = ResizeObserverStub
  }
}

// jsdom has no canvas: report "no WebGL" quietly so maps fall back to the compatibility renderer.
if (typeof HTMLCanvasElement !== 'undefined') {
  HTMLCanvasElement.prototype.getContext = (() => null) as typeof HTMLCanvasElement.prototype.getContext
}

// No test may reach Ollama or any non-loopback host. See test/networkGuard.ts.
import { installNetworkGuard } from './networkGuard'
installNetworkGuard()
