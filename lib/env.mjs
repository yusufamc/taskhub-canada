// Netlify.env in production; process.env for local tests.
export const env = (k) => (globalThis.Netlify?.env?.get(k)) ?? process.env[k];
