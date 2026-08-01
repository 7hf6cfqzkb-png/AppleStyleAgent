/// <reference types="vitest/globals" />
// Polyfill scrollIntoView for jsdom
Element.prototype.scrollIntoView = vi.fn()
