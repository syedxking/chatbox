/* =========================================================
   src/core/services.js — service registry
   ---------------------------------------------------------
   ChatBox is bundled by esbuild into one file, but the source
   is organised as real ES modules. Feature modules (presence,
   security, theme, …) must not import the core module (that
   would create import cycles), so the core module *provides*
   its state getters and callbacks here at startup and feature
   modules call `svc()` at runtime.

   Registered by copy1.js right after its DOM constants:
     provideServices({ getCurrentUser, getUsersCache, … })
   ========================================================= */

const services = Object.create(null);

export function provideServices(partial) {
  Object.assign(services, partial);
}

/** Read the registered services. Always call at runtime, not at import time. */
export function svc() {
  return services;
}
