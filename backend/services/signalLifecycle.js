// Compatibility re-export: signal orchestration historically imports lifecycle
// helpers from the services directory, while the canonical implementation is
// maintained with the deterministic engine modules.
export { updateLifecycle, splitScannerSignals } from '../engine/signalLifecycle.js';
