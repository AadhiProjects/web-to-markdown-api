import { readFileSync, writeFileSync } from "node:fs"
import { resolve, dirname } from "node:path"
import { fileURLToPath } from "node:url"

const __dirname = dirname(fileURLToPath(import.meta.url))
const pdfjsPath = resolve(__dirname, "..", "node_modules", "unpdf", "dist", "pdfjs.mjs")

function removeAllStaticBlocks(code) {
  let result = ""
  let pos = 0
  let removed = 0

  while (pos < code.length) {
    const idx = code.indexOf("static{", pos)
    if (idx === -1) {
      result += code.slice(pos)
      break
    }

    // Copy everything before "static{"
    result += code.slice(pos, idx)

    // Find the matching closing brace
    let depth = 1
    let end = idx + 7 // after 'static{'
    while (depth > 0 && end < code.length) {
      if (code[end] === "{") depth++
      else if (code[end] === "}") depth--
      end++
    }

    // Skip the entire static block
    removed++
    pos = end
  }

  return { code: result, removed }
}

try {
  let content = readFileSync(pdfjsPath, "utf-8")
  const { code, removed } = removeAllStaticBlocks(content)

  if (removed === 0) {
    console.log("patch-pdfjs: already patched or no static blocks found")
    process.exit(0)
  }

  writeFileSync(pdfjsPath, code, "utf-8")
  console.log(`patch-pdfjs: removed ${removed} problematic static blocks`)
} catch (err) {
  console.error("patch-pdfjs: failed to patch pdfjs.mjs:", err.message)
  process.exit(1)
}
