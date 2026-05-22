// Test script: send a PDF to the worker and display logs
async function main() {
  // Create a simple test PDF with unique content
  const uid = Date.now().toString(36)
  const content = `BT /F1 12 Tf 50 700 Td (Test${uid}) Tj ET`
  const pdf = [
    '%PDF-1.4\n%\xFF\xFF\xFF\xFF\n',
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n`,
    `4 0 obj\n<< /Length ${content.length} >>\nstream\n${content}\nendstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`,
    'xref\n0 6\n0000000000 65535 f \n0000000009 00000 n \n0000000058 00000 n \n0000000111 00000 n \n0000000278 00000 n \n0000000386 00000 n \n',
    'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n449\n%%EOF\n',
  ].join('')

  const blob = new Blob([Buffer.from(pdf)], { type: 'application/pdf' })
  const form = new FormData()
  form.append('file', blob, 'test.pdf')

  const res = await fetch('https://replyfast-markdown-api-production.aadhithyanannamalai.workers.dev/api/upload', {
    method: 'POST',
    body: form,
  })
  const data = await res.json()
  console.log('Result:', JSON.stringify(data, null, 2))
  console.log('Method:', data.metadata?.method)
}

main().catch(e => console.error('Error:', e.message))
