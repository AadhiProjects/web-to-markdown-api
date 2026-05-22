import { Hono } from "hono"
import { convertUrl } from "./lib/convert"
import { convertFile, convertFileByUrl, validateFileExtension, validateFileSize } from "./lib/convert-file"
import { checkUrlRateLimit, checkFileRateLimit, reportActualCpu } from "./lib/rate-limit"
import { getCached, setCache } from "./lib/cache"
import landingHtml from "./pages/landing.html"

type Bindings = {
  KV: KVNamespace
  APP_DOMAIN: string
  REPLYFAST_URL: string
  USER_AGENT: string
  CF_API_TOKEN?: string
}

type Variables = {
  clientIP: string
}

const app = new Hono<{ Bindings: Bindings; Variables: Variables }>()
const ALLOWED_ORIGINS = ["https://replyfast.co.uk", "https://www.replyfast.co.uk"]

function getDomain(c: any): string {
  return c.env.APP_DOMAIN || new URL(c.req.url).origin
}

const deploymentStart = Date.now()

function checkBot(c: any): boolean {
  const userAgent = c.req.header("user-agent") || ""
  const badBots = ["googlebot", "bingbot", "baiduspider", "yandexbot", "facebookexternalhit", "twitterbot"]
  const lower = userAgent.toLowerCase()
  const malformed = ["curl", "wget", "httpx", "python-requests", "go-http-client", "scrapy", "okhttp"].filter(b => lower.includes(b))
  if (malformed.length > 0 && !lower.includes("replyfast") && !lower.includes("mozilla")) return false
  const score = c.req.header("cf-bot-management-score")
  if (score && parseInt(score) < 20) return false
  return true
}

app.use("*", async (c, next) => {
  const origin = c.req.header("origin") || ""
  if (origin && !ALLOWED_ORIGINS.includes(origin) && !origin.endsWith("replyfast.co.uk")) {
    c.header("Access-Control-Allow-Origin", "*")
  } else if (origin) {
    c.header("Access-Control-Allow-Origin", origin)
  } else {
    c.header("Access-Control-Allow-Origin", "*")
  }
  c.header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
  c.header("Access-Control-Allow-Headers", "Content-Type")
  c.header("Access-Control-Max-Age", "86400")
  c.header("X-Content-Source", "replyfast-markdown-api")
  c.header("X-Request-ID", crypto.randomUUID())

  const clientIP = c.req.header("CF-Connecting-IP") || c.req.header("X-Forwarded-For") || "unknown"
  c.set("clientIP", clientIP)

  if (c.req.method === "OPTIONS") return c.body(null, 204)

  const cl = c.req.header("content-length")
  if (cl && parseInt(cl) > 6 * 1024 * 1024) {
    return c.json({ success: false, error: "Request too large" }, 413)
  }

  if (!checkBot(c)) {
    return c.json({ success: false, error: "Access denied" }, 403)
  }

  await next()
})

async function applyUrlRateLimit(c: any): Promise<boolean> {
  const clientIP = c.get("clientIP")
  const rateLimit = await checkUrlRateLimit(c.env.KV, clientIP)
  c.header("X-RateLimit-Remaining", rateLimit.remaining.toString())
  c.header("X-RateLimit-Reset", rateLimit.resetAt)
  if (!rateLimit.allowed) {
    const msg = rateLimit.reason === "cpu_budget"
      ? "Server CPU budget reached for today. Try again tomorrow."
      : "URL rate limit exceeded (500/day). Try again tomorrow."
    if (c.req.method === "POST" || c.req.path.startsWith("/api/")) {
      c.res = c.json({ success: false, error: msg }, 429)
    } else {
      c.res = c.text(msg, 429)
    }
    return false
  }
  return true
}

async function applyFileRateLimit(c: any): Promise<boolean> {
  const clientIP = c.get("clientIP")
  const rateLimit = await checkFileRateLimit(c.env.KV, clientIP)
  c.header("X-RateLimit-Remaining", rateLimit.remaining.toString())
  c.header("X-RateLimit-Reset", rateLimit.resetAt)
  if (!rateLimit.allowed) {
    const msg = rateLimit.reason === "cpu_budget"
      ? "Server CPU budget reached for today. Try again tomorrow."
      : "File rate limit exceeded (100/day). Try again tomorrow."
    c.res = c.json({ success: false, error: msg }, 429)
    return false
  }
  return true
}

app.get("/", (c) => {
  const html = landingHtml.replace(/\{\{APP_DOMAIN\}\}/g, getDomain(c))
  return c.html(html, 200)
})

app.get("/health", (c) => {
  return c.json({
    status: "ok",
    version: "1.0",
    uptime_seconds: Math.floor((Date.now() - deploymentStart) / 1000),
    timestamp: new Date().toISOString(),
  }, 200)
})

app.get("/openapi.json", (c) => {
  const domain = getDomain(c)
  const spec = {
    openapi: "3.1.0",
    info: {
      title: "ReplyFast Markdown API",
      version: "1.0.0",
      description: "Free URL/File to Markdown conversion. Built by [ReplyFast](https://replyfast.co.uk) — AI chatbots for small businesses. No auth required.",
    },
    servers: [{ url: domain }],
    paths: {
      "/api/convert": {
        get: {
          summary: "Convert URL to Markdown",
          parameters: [{ name: "url", in: "query", required: true, schema: { type: "string", format: "uri" } }],
          responses: { "200": { description: "Successful conversion" } },
        },
      },
      "/api/upload": {
        post: {
          summary: "Upload file and convert to Markdown",
          requestBody: { content: { "multipart/form-data": { schema: { type: "object", properties: { file: { type: "string", format: "binary" } } } } } },
          responses: { "200": { description: "File converted" } },
        },
      },
      "/api/convert/file": {
        get: {
          summary: "Convert file by URL",
          parameters: [{ name: "url", in: "query", required: true, schema: { type: "string" } }],
          responses: { "200": { description: "File converted to Markdown" } },
        },
      },
      "/health": { get: { summary: "Health check", responses: { "200": { description: "OK" } } } },
    },
  }
  return c.json(spec, 200)
})

app.get("/api/convert", async (c) => {
  const url = c.req.query("url")
  if (!url) return c.json({ success: false, error: "Missing 'url' parameter" }, 400)
  if (!await applyUrlRateLimit(c)) return c.res
  const clientIP = c.get("clientIP")
  const result = await convertUrl(url, c.env, clientIP)
  if (!result.success || !result.markdown) {
    return c.json({ success: false, error: result.error || "Conversion failed" }, 400)
  }
  c.executionCtx.waitUntil(reportActualCpu(c.env.KV, clientIP, result.metadata?.time_ms || 0))
  return c.json({ success: true, markdown: result.markdown, tokens: result.tokens, metadata: result.metadata }, 200)
})

app.post("/api/convert", async (c) => {
  try {
    const body = await c.req.json() as any
    const url = body?.url
    if (!url) return c.json({ success: false, error: "Missing 'url' field" }, 400)
    if (!await applyUrlRateLimit(c)) return c.res
    const clientIP = c.get("clientIP")
    const result = await convertUrl(url, c.env, clientIP)
    if (!result.success || !result.markdown) {
      return c.json({ success: false, error: result.error || "Conversion failed" }, 400)
    }
    c.executionCtx.waitUntil(reportActualCpu(c.env.KV, clientIP, result.metadata?.time_ms || 0))
    return c.json({ success: true, markdown: result.markdown, tokens: result.tokens, metadata: result.metadata }, 200)
  } catch {
    return c.json({ success: false, error: "Invalid JSON body" }, 400)
  }
})

app.get("/api/convert/file", async (c) => {
  const url = c.req.query("url")
  if (!url) return c.json({ success: false, error: "Missing 'url' parameter" }, 400)
  if (!await applyFileRateLimit(c)) return c.res
  const extCheck = validateFileExtension(url)
  if (!extCheck.valid) return c.json({ success: false, error: extCheck.error }, 400)
  const result = await convertFileByUrl(url, c.env.KV)
  if (!result.success || !result.markdown) {
    return c.json({ success: false, error: result.error || "Conversion failed" }, 400)
  }
  c.executionCtx.waitUntil(reportActualCpu(c.env.KV, c.get("clientIP"), result.metadata?.time_ms || 0))
  return c.json({ success: true, markdown: result.markdown, tokens: result.tokens, metadata: result.metadata }, 200)
})

app.post("/api/upload", async (c) => {
  if (!await applyFileRateLimit(c)) return c.res
  try {
    const formData = await c.req.formData()
    const file = formData.get("file") as File | null
    if (!file) return c.json({ success: false, error: "No file provided. Use field name 'file'." }, 400)
    if (file.size === 0) return c.json({ success: false, error: "Empty file" }, 400)
    const sizeCheck = validateFileSize(file.size, file.name)
    if (!sizeCheck.valid) return c.json({ success: false, error: sizeCheck.error }, 413)
    const extCheck = validateFileExtension(file.name)
    if (!extCheck.valid) return c.json({ success: false, error: extCheck.error }, 400)
    const buffer = await file.arrayBuffer()
    const result = await convertFile(buffer, file.name, c.env.KV)
    if (!result.success || !result.markdown) {
      return c.json({ success: false, error: result.error || "Conversion failed" }, 400)
    }
    c.executionCtx.waitUntil(reportActualCpu(c.env.KV, c.get("clientIP"), result.metadata?.time_ms || 0))
    return c.json({ success: true, markdown: result.markdown, tokens: result.tokens, metadata: result.metadata }, 200)
  } catch (err) {
    return c.json({ success: false, error: err instanceof Error ? err.message : "Upload failed" }, 400)
  }
})

app.get("/file/*", async (c) => {
  let url = c.req.path.slice("/file/".length)
  if (!url) return c.json({ success: false, error: "Missing file URL" }, 400)
  url = decodeURIComponent(url)
  if (!url.startsWith("http://") && !url.startsWith("https://")) url = "https://" + url
  if (!await applyFileRateLimit(c)) return c.res
  const extCheck = validateFileExtension(url)
  if (!extCheck.valid) return c.json({ success: false, error: extCheck.error }, 400)
  const result = await convertFileByUrl(url, c.env.KV)
  if (!result.success || !result.markdown) {
    return c.text(result.error || "Conversion failed", 400)
  }
  c.executionCtx.waitUntil(reportActualCpu(c.env.KV, c.get("clientIP"), result.metadata?.time_ms || 0))
  c.header("Content-Type", "text/markdown; charset=utf-8")
  c.header("X-Markdown-Tokens", String(result.tokens?.markdown || 0))
  return c.text(result.markdown, 200)
})

app.get("/*", async (c) => {
  const path = c.req.path
  if (path.startsWith("/api/")) return c.json({ success: false, error: "API endpoint not found" }, 404)
  let url = path.startsWith("/") ? path.slice(1) : path
  if (!url) return c.redirect(getDomain(c), 302)
  url = decodeURIComponent(url)
  if (!url.startsWith("http://") && !url.startsWith("https://")) url = "https://" + url
  if (!await applyUrlRateLimit(c)) return c.res
  const clientIP = c.get("clientIP")
  const result = await convertUrl(url, c.env, clientIP)
  if (!result.success || !result.markdown) {
    return c.text(result.error || "Conversion failed", 400)
  }
  c.executionCtx.waitUntil(reportActualCpu(c.env.KV, clientIP, result.metadata?.time_ms || 0))
  c.header("Content-Type", "text/markdown; charset=utf-8")
  c.header("X-Markdown-Tokens", String(result.tokens?.markdown || 0))
  return c.text(result.markdown, 200)
})

export default app
