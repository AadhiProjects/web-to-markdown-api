<div align="center">
  <br/>
  <a href="https://md.replyfast.co.uk">
    <img src="https://img.shields.io/badge/Try%20it-Live%20Demo-005fcc?style=for-the-badge" alt="Live Demo"/>
  </a>
  &nbsp;
  <a href="https://replyfast.co.uk">
    <img src="https://img.shields.io/badge/Powered%20by-ReplyFast-005fcc?style=for-the-badge" alt="ReplyFast"/>
  </a>
  <br/><br/>
</div>

# Web → Markdown API

> **Convert any webpage or file to clean, AI-ready Markdown. Free. No signup. Sub-2s responses.**

Built by [ReplyFast](https://replyfast.co.uk) — this API powers the knowledge base ingestion behind our AI chatbots for small businesses. Now available for anyone to use, free.

<p align="center">
  <a href="https://md.replyfast.co.uk">✨ Try the Live App</a> ·
  <a href="#-quick-start">🚀 Quick Start</a> ·
  <a href="#-features">📋 Features</a> ·
  <a href="#-api-endpoints">🔌 API Docs</a>
</p>

---

## ✨ Features

| | |
|---|---|
| ⚡ **Sub-2s responses** | Powered by Cloudflare Workers edge compute |
| 🔓 **No signup required** | No API keys, no auth, no rate-limit forms |
| 💰 **100% free** | No hidden costs, no AI bills — deterministic parsing |
| 📄 **11 file formats** | PDF, DOCX, XLS, XLSX, PPT, PPTX, CSV, JSON, TXT, MD |
| 🖥️ **URL conversion** | Fetch any public URL and get clean Markdown back |
| 🔢 **Token savings** | Response includes original vs output token comparison |
| 🌐 **Edge deployed** | Runs on Cloudflare's global network in 300+ cities |

## 🚀 Quick Start

```bash
# Convert a URL to Markdown (JSON response)
curl "https://md.replyfast.co.uk/api/convert?url=https://example.com"

# Get raw Markdown (browser-friendly)
curl "https://md.replyfast.co.uk/https://example.com"

# Upload a file
curl -F "file=@document.pdf" "https://md.replyfast.co.uk/api/upload"

# Convert a remote file by URL
curl "https://md.replyfast.co.uk/api/convert/file?url=https://example.com/report.pdf"
```

### Python

```python
import requests

resp = requests.get("https://md.replyfast.co.uk/api/convert", params={"url": "https://example.com"})
data = resp.json()
print(data["markdown"])
print(f"Saved {data['tokens']['saved']} tokens ({data['tokens']['percentage_saved']}%)")
```

## 🔌 API Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/convert?url=...` | Convert URL → Markdown (JSON) |
| `POST` | `/api/convert` | URL conversion with JSON body |
| `GET` | `/:url` | Raw Markdown output (browser-friendly) |
| `GET` | `/api/convert/file?url=...` | Remote file URL → Markdown |
| `POST` | `/api/upload` | Upload file → Markdown (multipart) |
| `GET` | `/file/:url` | Raw file conversion output |
| `GET` | `/health` | Health check |

### Response Format

```json
{
  "success": true,
  "markdown": "# Converted content...",
  "tokens": {
    "original": 1246979,
    "markdown": 7679,
    "saved": 1239300,
    "percentage_saved": 99
  },
  "metadata": {
    "tokens": 7679,
    "cached": false,
    "time_ms": 218,
    "source_url": "https://example.com/"
  }
}
```

## 📁 Supported File Formats

| Format | Max Size | Library |
|--------|----------|---------|
| 📕 PDF | 5 MB | pdfjs-dist (unpdf) |
| 📘 DOCX | 2 MB | mammoth |
| 📗 XLS / XLSX | 1 MB | SheetJS (xlsx) |
| 📙 PPT / PPTX | 2 MB | ppt-extract / JSZip |
| 📄 CSV / JSON / TXT / MD | 4 MB | Native parsing |

**Note:** Legacy `.doc` (binary) is not supported — save as `.docx` first.

## ⚙️ Technical Architecture

```
User Request → Cloudflare Workers Edge → URL Fetch / File Parse
                                         ↓
                              pdfjs-dist · mammoth · SheetJS · JSZip
                                         ↓
                              Clean Markdown → KV Cache (24h TTL)
```

- **Runtime:** Cloudflare Workers (ES Modules + nodejs_compat)
- **Framework:** Hono (lightweight, fast)
- **Caching:** KV namespace (SHA-256 content-addressed, 24h TTL)
- **Rate Limiting:** Per-IP counters (500 URL / 100 file per day) + CPU budget (1M ms/day)
- **Security:** Bot detection, CORS restriction, URL sanitization, input validation
- **Zero AI costs:** All parsing is deterministic — no Workers AI, no OpenAI, no surprises

## 📊 Rate Limits

| Type | Limit |
|------|-------|
| URL conversions | **500/day** per IP |
| File conversions | **100/day** per IP |
| CPU budget | 1M ms/day (estimated, self-correcting) |

Rate limit headers are included in every response:
- `X-RateLimit-Remaining`
- `X-RateLimit-Reset`

## 🚦 Status Codes

| Code | Meaning |
|------|---------|
| `200` | Success |
| `400` | Bad request (missing URL, invalid format) |
| `413` | File too large |
| `429` | Rate limit exceeded |
| `403` | Access denied (bot detection) |

## 🏗️ Local Development

```bash
# Install dependencies
npm install

# Run the patch script (required for pdfjs-dist)
npm run postinstall

# Start dev server
npm run dev

# Deploy
npm run deploy
```

## 📝 Environment Variables

| Variable | Description |
|----------|-------------|
| `KV` | Cloudflare KV namespace (rate limits + cache) |
| `APP_DOMAIN` | Deployed worker URL |
| `REPLYFAST_URL` | https://replyfast.co.uk |
| `USER_AGENT` | Custom UA for outgoing requests |
| `CF_API_TOKEN` | (Optional) For browser-rendering tier |

## 🛡️ Security

- **Bot detection** — scores incoming requests via Cloudflare's bot management
- **CORS restricted** — only `*.replyfast.co.uk` origins
- **URL sanitization** — blocks private IPs, metadata hosts, credential URLs
- **Request timeout** — 10s max per request
- **Content-length check** — rejects >6MB payloads upfront
- **Input validation** — per-format file size limits, extension whitelist

## 📄 License

This project is open source under the MIT License.

---

<p align="center">
  Built by <a href="https://replyfast.co.uk"><strong>ReplyFast</strong></a> — AI chatbots for small businesses<br/>
  <sub>Need clean Markdown in your chatbot? <a href="https://replyfast.co.uk">Try ReplyFast →</a></sub>
</p>
