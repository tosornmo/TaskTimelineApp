const policy = (directives) => Object.entries(directives).map(([name, sources]) => `${name} ${sources}`).join("; ");

const shared = {
  "default-src": "'self'",
  "img-src": "'self'",
  "font-src": "'self'",
  "connect-src": "'self'",
  "object-src": "'none'",
  "base-uri": "'self'",
  "form-action": "'self'",
  "frame-ancestors": "'none'",
};

const common = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
};

// The built app loads only its own hashed script and stylesheet files.
export const productionHeaders = {
  ...common,
  "Content-Security-Policy": policy({ ...shared, "script-src": "'self'", "style-src": "'self'" }),
};

// Vite dev injects an inline React Refresh preamble and <style> tags, so only dev allows inline code.
export const developmentHeaders = {
  ...common,
  "Content-Security-Policy": policy({ ...shared, "script-src": "'self' 'unsafe-inline'", "style-src": "'self' 'unsafe-inline'" }),
};
