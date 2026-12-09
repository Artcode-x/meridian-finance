require('dotenv').config();
const express = require('express');
const { createProxyMiddleware } = require('http-proxy-middleware');

const app = express();
const PORT = process.env.PORT || 3001;

// Health-check
app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: 'coingecko-proxy' });
});

// Прокси на CoinGecko
app.use(
  '/api/coingecko',
  createProxyMiddleware({
    target: 'https://api.coingecko.com/api/v3',
    changeOrigin: true,
    followRedirects: false,

    headers: {
      'Accept': 'application/json',
      'User-Agent': 'coingecko-proxy/1.0',
    },

    on: {
      proxyReq: (proxyReq, req) => {
        // ---------------------------------------------------------------
        // API-КЛЮЧ COINGECKO (закомментировано)
        // ---------------------------------------------------------------
        // Для публичных эндпоинтов (/simple/price, /coins/markets, /global)
        // ключ НЕ обязателен. Раскомментируйте, когда понадобится
        // повышенный лимит запросов или Pro-ключ.
        //
        // const apiKey = (process.env.COINGECKO_API_KEY || '').trim();
        // if (apiKey) {
        //   proxyReq.setHeader('x-cg-demo-api-key', apiKey);   // Demo-ключ
        //   // proxyReq.setHeader('x-cg-pro-api-key', apiKey); // Pro-ключ
        // }
        // ---------------------------------------------------------------
      },

      proxyRes: (proxyRes, req, res) => {
        // Не 200 — отдаём тело как есть (JSON с ошибкой CoinGecko)
        if (proxyRes.statusCode !== 200) {
          let body = '';
          proxyRes.on('data', (chunk) => (body += chunk));
          proxyRes.on('end', () => {
            res.status(proxyRes.statusCode).send(body);
          });
          return;
        }

        // Кэшируем успешные GET на минуту — меньше упираемся в лимиты
        if (req.method === 'GET') {
          res.setHeader('Cache-Control', 'public, max-age=60');
        }
      },

      error: (err, req, res) => {
        console.error('[proxy error]', err.message);
        if (!res.headersSent) {
          res.status(502).json({ error: 'proxy error', details: err.message });
        }
      },
    },
  })
);

app.listen(PORT, () => {
  console.log(`Proxy server running on http://localhost:${PORT}`);
});