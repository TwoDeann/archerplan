import { runGenerator } from "./generator.mjs";

self.onmessage = (event) => {
  const { id, input, options } = event.data || {};
  let result;
  try { result = runGenerator(input, options || {}); }
  catch (error) { result = { results: [], infeasible: [], explored: 0, complete: false, error: String(error?.message || error) }; }
  self.postMessage({ id, result });
};
