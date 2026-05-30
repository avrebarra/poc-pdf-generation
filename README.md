# poc-pdf-generation

A minimal Node.js POC that converts HTML or any live URL to a PDF using **Puppeteer** (headless Chromium). Supports both a CLI and a tiny built-in HTTP server.

---

## Requirements

| Dependency | Version |
|---|---|
| Node.js | ≥ 18 |
| npm | ≥ 9 |

No system packages are required — Puppeteer downloads its own Chromium binary on install.

---

## Installation

```bash
npm install
```

This installs Puppeteer and downloads the bundled Chromium binary (~200 MB on first install).

---

## Usage

### HTTP Server

Start the server (default port 3000):

```bash
npm start
# or
node index.js --server
# or with a custom port
node index.js --server --port 8080
```

#### POST `/generate-pdf`

**Request body (JSON):**

| Field | Type | Required | Default | Description |
|---|---|---|---|---|
| `mode` | `"html"` \| `"url"` | yes | — | Input mode |
| `content` | `string` | yes | — | Raw HTML string or a URL |
| `format` | `string` | no | `"A4"` | Puppeteer page format (e.g. `"A3"`, `"Letter"`) |
| `marginmm` | `number` | no | `10` | Uniform page margin in mm |

**Response:** `application/pdf` binary stream, or JSON error on `400`/`500`.

#### GET `/health`

Returns `{"status":"ok"}` — useful for readiness checks.

---

### CLI

```bash
# From an HTML string
node index.js --html "<html><body><h1>Hello</h1></body></html>" --output hello.pdf

# From a URL
node index.js --url https://example.com --output example.pdf

# Custom format and margins
node index.js --url https://example.com --format Letter --marginmm 15 --output example.pdf
```

---

## Examples

### Example A — HTML with Tailwind CSS via CDN

```bash
curl -X POST http://localhost:3000/generate-pdf \
  -H "Content-Type: application/json" \
  -d '{
    "mode": "html",
    "content": "<!DOCTYPE html><html><head><script src=\"https://cdn.tailwindcss.com\"></script></head><body class=\"p-8 bg-gray-50\"><div class=\"max-w-xl mx-auto bg-white rounded-2xl shadow p-8\"><h1 class=\"text-3xl font-bold text-indigo-600\">Hello, PDF!</h1><p class=\"mt-4 text-gray-700\">This was rendered with Tailwind CSS via CDN.</p></div></body></html>"
  }' \
  --output tailwind-demo.pdf
```

### Example B — URL mode (`example.com`)

```bash
curl -X POST http://localhost:3000/generate-pdf \
  -H "Content-Type: application/json" \
  -d '{
    "mode": "url",
    "content": "https://example.com"
  }' \
  --output example-com.pdf
```

### Example C — Custom format & margin

```bash
curl -X POST http://localhost:3000/generate-pdf \
  -H "Content-Type: application/json" \
  -d '{
    "mode": "url",
    "content": "https://example.com",
    "format": "Letter",
    "marginmm": 20
  }' \
  --output example-letter.pdf
```

---

## Project Structure

```
poc-pdf-generation/
├── index.js       # CLI entrypoint + HTTP server + PDF generation core
├── package.json   # Dependencies and npm scripts
└── README.md      # This file
```

---

## How It Works

1. A fresh Chromium instance is launched via Puppeteer for **each request** (no shared state).
2. For `html` mode → `page.setContent(html, { waitUntil: 'networkidle0' })` — external assets (Tailwind CDN, Google Fonts, etc.) are fetched before the PDF snapshot is taken.
3. For `url` mode → `page.goto(url, { waitUntil: 'networkidle0' })` — the full page is rendered.
4. `page.pdf({ format, printBackground: true, margin })` produces the PDF bytes.
5. The browser is closed and the buffer is returned to the caller.

Network requests during rendering are unrestricted so CDN assets load correctly. A 30-second timeout guards against hanging pages.

---

## Error Handling

| Status | Cause |
|---|---|
| `400` | Missing / invalid `mode` or `content` field; invalid JSON body |
| `500` | Puppeteer crash, navigation timeout, or unexpected server error |
