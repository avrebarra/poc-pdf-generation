/**
 * poc-pdf-generation — index.js
 *
 * Dual entrypoint:
 *   CLI:  node index.js [--html "<html>"] [--url <url>] [--output out.pdf] [--format A4] [--marginmm 10]
 *   HTTP: node index.js --server  →  POST /generate-pdf
 */

'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { parseArgs } = require('util');
const puppeteer = require('puppeteer');

// ─── Constants ────────────────────────────────────────────────────────────────

const DEFAULT_FORMAT = 'A4';
const DEFAULT_MARGIN_MM = 10;
const DEFAULT_PORT = 3000;
const NETWORK_TIMEOUT_MS = 30_000;

// ─── Core PDF generation ──────────────────────────────────────────────────────

/**
 * Generates a PDF buffer from an HTML string or a URL.
 *
 * @param {object} opts
 * @param {'html'|'url'} opts.mode       - Input mode
 * @param {string}       opts.content    - Raw HTML string or URL
 * @param {string}       [opts.format]   - Puppeteer page format (default: 'A4')
 * @param {number}       [opts.marginmm] - Uniform margin in mm (default: 10)
 * @returns {Promise<Buffer>} PDF bytes
 */
async function generatePdf({ mode, content, format = DEFAULT_FORMAT, marginmm = DEFAULT_MARGIN_MM }) {
  if (!['html', 'url'].includes(mode)) {
    throw new TypeError(`Invalid mode "${mode}". Must be "html" or "url".`);
  }
  if (typeof content !== 'string' || !content.trim()) {
    throw new TypeError('content must be a non-empty string.');
  }

  const margin = `${marginmm}mm`;

  console.log(`[pdf] launching browser | mode=${mode} format=${format} margin=${margin}`);

  // Launch a fresh Chromium instance per request — simple and avoids state leaks.
  const browser = await puppeteer.launch({
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage', // avoids crashes in low-memory environments
    ],
  });

  try {
    const page = await browser.newPage();

    // Allow all external network requests so Tailwind CDN / webfonts load.
    await page.setDefaultNavigationTimeout(NETWORK_TIMEOUT_MS);
    await page.setDefaultTimeout(NETWORK_TIMEOUT_MS);

    if (mode === 'html') {
      // setContent renders the HTML string; waitUntil:'networkidle0' ensures
      // external assets (Tailwind CDN, Google Fonts, etc.) are fully loaded.
      console.log('[pdf] setting HTML content, waiting for networkidle0…');
      await page.setContent(content, { waitUntil: 'networkidle0' });
    } else {
      // URL mode: navigate to the page and wait for all network activity to stop.
      console.log(`[pdf] navigating to ${content}, waiting for networkidle0…`);
      await page.goto(content, { waitUntil: 'networkidle0' });
    }

    // Generate the PDF with background graphics (colours, images) preserved.
    console.log('[pdf] generating PDF…');
    const pdfBuffer = await page.pdf({
      format,
      printBackground: true,
      margin: { top: margin, right: margin, bottom: margin, left: margin },
    });

    console.log(`[pdf] done — ${pdfBuffer.length} bytes`);
    return pdfBuffer;
  } finally {
    // Always close the browser, even on error.
    await browser.close();
  }
}

// ─── HTTP server ──────────────────────────────────────────────────────────────

/**
 * Reads the full request body as a string.
 * @param {http.IncomingMessage} req
 * @returns {Promise<string>}
 */
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function startServer(port = DEFAULT_PORT) {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://localhost:${port}`);

    // ── Health check ─────────────────────────────────────────────────────────
    if (req.method === 'GET' && url.pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok' }));
      return;
    }

    // ── PDF generation ────────────────────────────────────────────────────────
    if (req.method === 'POST' && url.pathname === '/generate-pdf') {
      let body;
      try {
        const raw = await readBody(req);
        body = JSON.parse(raw);
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Request body must be valid JSON.' }));
        return;
      }

      const { mode, content, format, marginmm } = body;

      if (!mode || !content) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: '"mode" and "content" are required fields.' }));
        return;
      }

      try {
        const pdfBuffer = await generatePdf({ mode, content, format, marginmm });
        res.writeHead(200, {
          'Content-Type': 'application/pdf',
          'Content-Length': pdfBuffer.length,
          'Content-Disposition': 'inline; filename="output.pdf"',
        });
        res.end(pdfBuffer);
      } catch (err) {
        console.error('[server] PDF generation error:', err.message);
        const isClientError = err instanceof TypeError;
        res.writeHead(isClientError ? 400 : 500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
      return;
    }

    // ── 404 fallback ──────────────────────────────────────────────────────────
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found. Use POST /generate-pdf.' }));
  });

  server.listen(port, () => {
    console.log(`[server] listening on http://localhost:${port}`);
    console.log(`[server] POST /generate-pdf  |  GET /health`);
  });

  return server;
}

// ─── CLI entrypoint ───────────────────────────────────────────────────────────

async function runCli() {
  const { values } = parseArgs({
    options: {
      server:   { type: 'boolean', default: false },
      port:     { type: 'string' },
      html:     { type: 'string' },
      url:      { type: 'string' },
      output:   { type: 'string', default: 'output.pdf' },
      format:   { type: 'string', default: DEFAULT_FORMAT },
      marginmm: { type: 'string', default: String(DEFAULT_MARGIN_MM) },
    },
    strict: false,
  });

  // ── Server mode ───────────────────────────────────────────────────────────
  if (values.server) {
    const port = values.port ? parseInt(values.port, 10) : DEFAULT_PORT;
    startServer(port);
    return; // keep the process alive
  }

  // ── CLI PDF generation mode ───────────────────────────────────────────────
  let mode, content;

  if (values.html) {
    mode = 'html';
    content = values.html;
  } else if (values.url) {
    mode = 'url';
    content = values.url;
  } else {
    console.error('Usage:');
    console.error('  node index.js --server [--port 3000]');
    console.error('  node index.js --html "<html>...</html>" [--output out.pdf] [--format A4] [--marginmm 10]');
    console.error('  node index.js --url https://example.com  [--output out.pdf] [--format A4] [--marginmm 10]');
    process.exit(1);
  }

  const format   = values.format;
  const marginmm = parseInt(values.marginmm, 10);
  const output   = path.resolve(values.output);

  try {
    const pdfBuffer = await generatePdf({ mode, content, format, marginmm });
    fs.writeFileSync(output, pdfBuffer);
    console.log(`[cli] PDF saved to ${output}`);
  } catch (err) {
    console.error('[cli] error:', err.message);
    process.exit(1);
  }
}

// ─── Bootstrap ────────────────────────────────────────────────────────────────

runCli().catch((err) => {
  console.error('[fatal]', err);
  process.exit(1);
});
