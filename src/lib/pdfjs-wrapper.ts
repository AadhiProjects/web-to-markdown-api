// Wrapper to statically import the patched pdfjs module
// This ensures wrangler bundles it as a dependency
import { getDocument, GlobalWorkerOptions, version } from "unpdf/pdfjs"

// Bypass the worker check — pdfjs will use globalThis.pdfjsWorker (set by the module)
// to run WorkerMessageHandler in-process via _setupFakeWorkerGlobal
(GlobalWorkerOptions as any).workerSrc = "workaround:in-process"

export { getDocument, GlobalWorkerOptions, version }
