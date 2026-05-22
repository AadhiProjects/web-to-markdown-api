import { estimateTokens } from "./metadata"
import { hashContent } from "./cache"
import { getDocument } from "./pdfjs-wrapper"

// Max file sizes (actual file bytes, not multipart-encoded).
// Workers free plan has ~5MB request body limit (multipart adds ~33% overhead),
// so keep actual file sizes well under 5MB.
const MAX_FILE_SIZES: Record<string, number> = {
  pdf: 5 * 1024 * 1024,
  doc: 2 * 1024 * 1024,
  docx: 2 * 1024 * 1024,
  xls: 1024 * 1024,
  xlsx: 1024 * 1024,
  ppt: 2 * 1024 * 1024,
  pptx: 2 * 1024 * 1024,
  csv: 4 * 1024 * 1024,
  json: 4 * 1024 * 1024,
  txt: 4 * 1024 * 1024,
  md: 4 * 1024 * 1024,
}
const DEFAULT_MAX = 4 * 1024 * 1024
const ALLOWED_EXTENSIONS = new Set(["pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "csv", "json", "txt", "md"])
const FETCH_TIMEOUT = 10000

function getExtension(name: string): string {
  const clean = name.split("?")[0].split("#")[0]
  const parts = clean.split(".")
  return parts.length > 1 ? parts.pop()!.toLowerCase() : ""
}

export function validateFileExtension(filename: string): { valid: boolean; ext: string; error?: string } {
  const ext = getExtension(filename)
  if (!ext) return { valid: false, ext: "", error: "File has no extension" }
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    return { valid: false, ext, error: "Format not supported. Supported: " + Array.from(ALLOWED_EXTENSIONS).join(", ") }
  }
  return { valid: true, ext }
}

export function validateFileSize(size: number, filename: string): { valid: boolean; error?: string } {
  const ext = getExtension(filename)
  const maxSize = MAX_FILE_SIZES[ext] || DEFAULT_MAX
  if (size > maxSize) {
    const maxMB = (maxSize / 1024 / 1024).toFixed(1)
    const actualMB = (size / 1024 / 1024).toFixed(1)
    return { valid: false, error: `${ext.toUpperCase()} file too large (max ${maxMB} MB). This file is ${actualMB} MB.` }
  }
  return { valid: true }
}

async function fetchFileByUrl(url: string): Promise<ArrayBuffer> {
  const parsed = new URL(url)
  const blocked = ["localhost", "127.0.0.1", "0.0.0.0", "::1", "metadata.google.internal"]
  if (blocked.some(h => parsed.hostname.includes(h))) throw new Error("Access denied")
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT)
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { "User-Agent": "ReplyFast-Markdown/1.0 (+https://replyfast.co.uk)" },
      redirect: "follow",
    })
    if (!response.ok) throw new Error("Failed to fetch file: HTTP " + response.status)
    return await response.arrayBuffer()
  } finally {
    clearTimeout(timeoutId)
  }
}

// ── PDF extraction ─────────────────────────────────────────────────

async function tier1PdfjsExtract(buf: ArrayBuffer): Promise<string | null> {
  try {
    const data = new Uint8Array(buf)
    const doc = await getDocument({ data }).promise
    const pages: string[] = []
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i)
      const tc = await page.getTextContent()
      const text = tc.items.map((item: any) => item.str).join(" ")
      if (text.trim()) pages.push(text.trim())
    }
    await doc.destroy()
    return pages.length > 0 ? pages.join("\n\n").trim() : null
  } catch {
    return null
  }
}

function findSubarray(buf: Uint8Array, sub: Uint8Array, from = 0): number {
  for (let i = from; i <= buf.length - sub.length; i++) {
    let match = true
    for (let j = 0; j < sub.length; j++) {
      if (buf[i + j] !== sub[j]) { match = false; break }
    }
    if (match) return i
  }
  return -1
}

async function tier2RawPdfExtract(buf: ArrayBuffer): Promise<string | null> {
  try {
    const raw = new Uint8Array(buf)
    const streamKw = new TextEncoder().encode("stream")
    const endstreamKw = new TextEncoder().encode("endstream")
    const texts: string[] = []
    let pos = 0
    const processedStarts = new Set<number>()
    while (pos < raw.length) {
      const streamPos = findSubarray(raw, streamKw, pos)
      if (streamPos === -1) break
      const streamContentStart = streamPos + streamKw.length
      let dataStart = streamContentStart
      if (dataStart < raw.length && raw[dataStart] === 0x0d) dataStart++
      if (dataStart < raw.length && raw[dataStart] === 0x0a) dataStart++
      if (processedStarts.has(streamPos)) { pos = streamPos + 1; continue }
      processedStarts.add(streamPos)
      const endPos = findSubarray(raw, endstreamKw, dataStart)
      if (endPos === -1) { pos = streamPos + 1; continue }
      const streamBytes = raw.slice(dataStart, endPos)
      let trimEnd = streamBytes.length
      while (trimEnd > 0 && (streamBytes[trimEnd - 1] === 0x0a || streamBytes[trimEnd - 1] === 0x0d || streamBytes[trimEnd - 1] === 0x20 || streamBytes[trimEnd - 1] === 0x09)) trimEnd--
      const trimmed = trimEnd < streamBytes.length ? raw.slice(dataStart, dataStart + trimEnd) : streamBytes
      const flatePos = findSubarray(raw, new TextEncoder().encode("FlateDecode"), Math.max(0, streamPos - 2000))
      const isFlate = flatePos !== -1 && flatePos < streamPos
      let content: string | null = null
      if (isFlate && trimmed.length > 2) {
        try {
          const pako: any = await import("pako")
          const dec = pako.inflate(trimmed)
          content = new TextDecoder("utf-8", { fatal: false } as any).decode(dec)
        } catch {}
      }
      if (!content && !isFlate) content = new TextDecoder("utf-8", { fatal: false } as any).decode(trimmed)
      if (content?.trim()) {
        const extracted = extractTextFromContent(content)
        if (extracted) texts.push(extracted)
      }
      pos = endPos + endstreamKw.length
    }
    return texts.length > 0 ? texts.join("\n\n").trim() : null
  } catch { return null }
}

function extractTextFromContent(content: string): string | null {
  if (!/BT[\s\S]*?ET/i.test(content)) return null
  const parts: string[] = []
  const btEtRegex = /BT[\s\S]*?ET/g
  let m: RegExpExecArray | null
  while ((m = btEtRegex.exec(content)) !== null) {
    const block = m[0]
    const tjRegex = /\(((?:[^()\\]|\\.)*)\)\s*Tj/g
    let t: RegExpExecArray | null
    while ((t = tjRegex.exec(block)) !== null) parts.push(decodePdfString(t[1]))
    const tjArrayRegex = /\[([\s\S]*?)\]\s*TJ/g
    while ((t = tjArrayRegex.exec(block)) !== null) {
      const inner = t[1]
      const strRegex = /\(((?:[^()\\]|\\.)*)\)/g
      let s: RegExpExecArray | null
      while ((s = strRegex.exec(inner)) !== null) parts.push(decodePdfString(s[1]))
    }
    const hexRegex = /<([0-9A-Fa-f\s]+)>\s*Tj/g
    while ((t = hexRegex.exec(block)) !== null) {
      const hex = t[1].replace(/\s/g, "")
      let str = ""
      for (let i = 0; i < hex.length; i += 2) str += String.fromCharCode(parseInt(hex.substring(i, i + 2), 16))
      parts.push(str)
    }
  }
  return parts.length > 0 ? parts.join(" ") : null
}

function decodePdfString(s: string): string {
  return s
    .replace(/\\n/g, "\n").replace(/\\r/g, "\r").replace(/\\t/g, "\t")
    .replace(/\\([0-7]{1,3})/g, (_: string, oct: string) => String.fromCharCode(parseInt(oct, 8)))
    .replace(/\\(.)/g, "$1")
}

// ── DOCX / DOC: mammoth ─────────────────────────────────────────────

async function docxToMarkdown(buffer: ArrayBuffer): Promise<string | null> {
  try {
    const mammoth = await import("mammoth")
    const result = await mammoth.convertToHtml({ arrayBuffer: buffer })
    if (!result?.value) return null
    return htmlToBasicMarkdown(result.value)
  } catch { return null }
}

function htmlToBasicMarkdown(html: string): string {
  let md = html
  md = md.replace(/<h1[^>]*>(.*?)<\/h1>/gi, (_: string, c: string) => "# " + stripTags(c) + "\n\n")
  md = md.replace(/<h2[^>]*>(.*?)<\/h2>/gi, (_: string, c: string) => "## " + stripTags(c) + "\n\n")
  md = md.replace(/<h3[^>]*>(.*?)<\/h3>/gi, (_: string, c: string) => "### " + stripTags(c) + "\n\n")
  md = md.replace(/<p[^>]*>(.*?)<\/p>/gi, (_: string, c: string) => stripTags(c) + "\n\n")
  md = md.replace(/<li[^>]*>(.*?)<\/li>/gi, (_: string, c: string) => "- " + stripTags(c) + "\n")
  md = md.replace(/<strong[^>]*>(.*?)<\/strong>/gi, (_: string, c: string) => "**" + stripTags(c) + "**")
  md = md.replace(/<b[^>]*>(.*?)<\/b>/gi, (_: string, c: string) => "**" + stripTags(c) + "**")
  md = md.replace(/<em[^>]*>(.*?)<\/em>/gi, (_: string, c: string) => "*" + stripTags(c) + "*")
  md = md.replace(/<i[^>]*>(.*?)<\/i>/gi, (_: string, c: string) => "*" + stripTags(c) + "*")
  md = md.replace(/<br\s*\/?>/gi, "\n")
  md = md.replace(/<[^>]+>/g, "")
  md = md.replace(/\n{3,}/g, "\n\n")
  return md.trim()
}

function stripTags(text: string): string {
  return text.replace(/<[^>]+>/g, "").trim()
}

// ── XLSX / XLS: SheetJS ────────────────────────────────────────────

async function xlsxToMarkdown(buf: ArrayBuffer): Promise<string | null> {
  try {
    const XLSX = await import("xlsx")
    const data = new Uint8Array(buf)
    const workbook = XLSX.read(data, { type: "array" })
    let md = ""
    for (const sheetName of workbook.SheetNames) {
      const sheet = workbook.Sheets[sheetName]
      const csv: string = XLSX.utils.sheet_to_csv(sheet)
      if (csv.trim()) {
        md += "## " + sheetName + "\n\n```csv\n" + csv.trim() + "\n```\n\n"
      }
    }
    return md.trim() || null
  } catch { return null }
}

// ── PPTX: jszip + XML text extraction ──────────────────────────────

async function pptxToMarkdown(buf: ArrayBuffer): Promise<string | null> {
  try {
    const JSZip = await import("jszip")
    const zip = await JSZip.loadAsync(buf)
    const slideFiles = Object.keys(zip.files)
      .filter(k => /^ppt\/slides\/slide\d+\.xml$/.test(k))
      .sort()
    if (slideFiles.length === 0) return null

    const slides: string[] = []
    for (const slideFile of slideFiles) {
      const content = await zip.files[slideFile].async("string")
      const texts: string[] = []
      const regex = /<a:t[^>]*>([^<]+)<\/a:t>/g
      let m: RegExpExecArray | null
      while ((m = regex.exec(content)) !== null) {
        const t = m[1].trim()
        if (t) texts.push(t)
      }
      if (texts.length > 0) slides.push(texts.join(" "))
    }
    return slides.length > 0 ? slides.join("\n\n").trim() : null
  } catch { return null }
}

// ── PPT (binary): basic string extraction ──────────────────────────

function pptToMarkdown(buf: ArrayBuffer): string | null {
  try {
    const raw = new Uint8Array(buf)
    const decoder = new TextDecoder("utf-8", { fatal: false } as any)
    const text = decoder.decode(raw)
    const lines = text.split(/[\x00-\x08\x0b\x0c\x0e-\x1f]+/)
      .map(l => l.trim())
      .filter(l => l.length > 3 && /[a-zA-Z]{4,}/.test(l))
    return lines.length > 5 ? lines.join("\n").trim() : null
  } catch { return null }
}

// ── Text processing (CSV, JSON, TXT, MD) ──────────────────────────

function textToMarkdown(buffer: ArrayBuffer, ext: string): string | null {
  const decoder = new TextDecoder("utf-8", { fatal: false } as any)
  let text = decoder.decode(buffer).replace(/^\uFEFF/, "").trim()
  if (!text) return null
  if (ext === "json") {
    try {
      const obj = JSON.parse(text)
      return "```json\n" + JSON.stringify(obj, null, 2) + "\n```"
    } catch {
      return "```\n" + text + "\n```"
    }
  }
  if (ext === "csv") return "```csv\n" + text + "\n```"
  return text
}

// ── Token savings calculation ──────────────────────────────────────

function calcTokenSavings(originalBytes: number, markdown: string) {
  const originalTokens = Math.ceil(originalBytes / 4)
  const mdTokens = estimateTokens(markdown)
  const saved = Math.max(0, originalTokens - mdTokens)
  const percentage = originalTokens > 0 ? Math.round((saved / originalTokens) * 100) : 0
  return {
    original: originalTokens,
    markdown: mdTokens,
    saved,
    percentage_saved: percentage,
  }
}

// ── Main conversion entry point ────────────────────────────────────

export async function convertFile(
  fileBuffer: ArrayBuffer,
  filename: string,
  kv: KVNamespace,
  sourceUrl?: string
): Promise<{ success: boolean; markdown?: string; error?: string; tokens?: any; metadata?: any }> {
  const extCheck = validateFileExtension(filename)
  if (!extCheck.valid) return { success: false, error: extCheck.error }
  const fileSize = fileBuffer.byteLength
  const sizeCheck = validateFileSize(fileSize, filename)
  if (!sizeCheck.valid) return { success: false, error: sizeCheck.error }

  const ext = extCheck.ext
  const startTime = Date.now()

  // KV cache check
  const contentHash = await hashContent(fileBuffer)
  const cacheKey = "file:" + contentHash
  try {
    const cached = await kv.get(cacheKey)
    if (cached) {
      const parsed = JSON.parse(cached)
      return {
        success: true,
        markdown: parsed.markdown,
        tokens: parsed.tokens,
        metadata: { ...parsed.metadata, cached: true, time_ms: Date.now() - startTime },
      }
    }
  } catch {}

  let markdown: string | null = null
  let method = ext

  if (ext === "pdf") {
    markdown = await tier1PdfjsExtract(fileBuffer)
    if (markdown) {
      method = "unpdf"
    } else {
      markdown = await tier2RawPdfExtract(fileBuffer)
      if (markdown) method = "raw-pdf-extract"
    }
  } else if (ext === "docx" || ext === "doc") {
    markdown = await docxToMarkdown(fileBuffer)
    if (markdown) method = "mammoth"
  } else if (ext === "xlsx" || ext === "xls") {
    markdown = await xlsxToMarkdown(fileBuffer)
    if (markdown) method = "xlsx-parser"
  } else if (ext === "pptx") {
    markdown = await pptxToMarkdown(fileBuffer)
    if (markdown) method = "pptx-parser"
  } else if (ext === "ppt") {
    markdown = pptToMarkdown(fileBuffer)
    if (markdown) method = "ppt-extract"
  } else {
    markdown = textToMarkdown(fileBuffer, ext)
    if (markdown) method = "text"
  }

  if (!markdown) {
    const messages: Record<string, string> = {
      pdf: "PDF parsing failed. May use unsupported encoding or be scanned.",
      doc: "DOC parsing failed. Ensure the file is a valid Word document.",
      docx: "DOCX parsing failed. Ensure the file is a valid Word document.",
      xls: "XLS parsing failed. Ensure the file is a valid Excel workbook.",
      xlsx: "XLSX parsing failed. Ensure the file is a valid Excel workbook.",
      ppt: "PPT parsing failed. Ensure the file is a valid PowerPoint presentation.",
      pptx: "PPTX parsing failed. Ensure the file is a valid PowerPoint presentation.",
    }
    return { success: false, error: messages[ext] || "Conversion failed." }
  }

  markdown = markdown.trim()
  const tokens = calcTokenSavings(fileSize, markdown)
  const duration = Date.now() - startTime
  const metadata = {
    file_type: ext,
    file_size: fileSize,
    markdown_bytes: new TextEncoder().encode(markdown).length,
    time_ms: duration,
    cached: false,
    method,
    source_url: sourceUrl,
    filename,
  }

  try {
    await kv.put(cacheKey, JSON.stringify({ markdown, tokens, metadata }), { expirationTtl: 86400 })
  } catch {}

  return { success: true, markdown, tokens, metadata }
}

export async function convertFileByUrl(
  url: string, kv: KVNamespace
): Promise<{ success: boolean; markdown?: string; error?: string; tokens?: any; metadata?: any }> {
  const extCheck = validateFileExtension(url)
  if (!extCheck.valid) return { success: false, error: extCheck.error }
  let fileBuffer: ArrayBuffer
  try {
    fileBuffer = await fetchFileByUrl(url)
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Failed to fetch file from URL" }
  }
  const filename = url.split("/").pop() || "file." + extCheck.ext
  return convertFile(fileBuffer, filename, kv, url)
}
