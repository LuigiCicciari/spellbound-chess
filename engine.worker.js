/* Runs the computer opponent off the main thread so the board never freezes. */
// The version tag comes from the page that starts the worker (engine.worker.js?v=…), so cached copies refresh with each release.
const V = new URL(self.location.href).searchParams.get('v') || '1';
importScripts('rules.js?v=' + V, 'engine.js?v=' + V);
self.onmessage = (e) => {
  const { id, kind, fen, level, sanHistory, book, color } = e.data;
  try {
    if (kind === 'eval') self.postMessage({ id, value: self.SBEngine.evalFor(fen, color) });
    else self.postMessage({ id, move: self.SBEngine.chooseMove(fen, level, { sanHistory, book }) });
  } catch (err) {
    self.postMessage({ id, error: String(err) });
  }
};
