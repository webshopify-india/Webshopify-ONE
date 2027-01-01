/**
 * The development server's share of the gateway (infra/gateway/default.conf.template): what the engine answers and what
 * the API does. Reading a shop's items and its stock is the engine's, changing them the API's, under the same addresses
 * (ADR-057, ADR-058).
 */
const API = 'http://127.0.0.1:3077';
const ENGINE = 'http://127.0.0.1:3090';
const READ = /^\/api\/v1\/(catalogue\/(units|tax-classes|categories|products(\/[^/?]+)?)|inventory\/(levels|low-stock|exceptions|movements|batches|expiry))(\?|$)/;

export default {
  '/api/v1/site': { target: ENGINE, secure: false, changeOrigin: false },
  '/api': {
    target: API,
    secure: false,
    changeOrigin: false,
    configure: (proxy) => {
      const web = proxy.web.bind(proxy);
      proxy.web = (req, res, options) => web(req, res, req.method === 'GET' && READ.test(req.url) ? { ...options, target: ENGINE } : options);
    },
  },
};
