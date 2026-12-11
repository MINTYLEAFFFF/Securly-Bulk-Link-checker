import { useEffect, useRef, useState } from 'react';
import {
  Check,
  Code2,
  Columns2,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  Maximize2,
  Minimize2,
  Play,
  Trash2,
  Upload,
} from 'lucide-react';

const STORAGE_KEY = 'secret_open_html_draft_v1';

const STARTER_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Custom HTML Page</title>
  <style>
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      font-family: system-ui, -apple-system, sans-serif;
      background: #0f172a;
      color: #f8fafc;
    }
    .card {
      max-width: 520px;
      padding: 32px;
      border-radius: 14px;
      background: #1e293b;
      border: 1px solid #334155;
      text-align: center;
    }
    h1 { margin: 0 0 8px; font-size: 22px; }
    p { margin: 0; color: #94a3b8; font-size: 14px; line-height: 1.6; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Open HTML Studio</h1>
    <p>Upload any local .html file or paste HTML code here, then run it inline or click Pop Out HTML Tab to launch it in a clean tab.</p>
  </div>
</body>
</html>`;

interface OpenHtmlTabProps {
  isPopout?: boolean;
}

export function OpenHtmlTab({ isPopout = false }: OpenHtmlTabProps) {
  const [fileName, setFileName] = useState<string>('custom-page.html');
  const [htmlSource, setHtmlSource] = useState<string>(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      return saved && saved.trim() ? saved : STARTER_HTML;
    } catch {
      return STARTER_HTML;
    }
  });
  const [viewMode, setViewMode] = useState<'split' | 'preview' | 'code'>('split');
  const [runCounter, setRunCounter] = useState(0);
  const [copied, setCopied] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [blobUrl, setBlobUrl] = useState<string>('');

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const previewContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, htmlSource);
    } catch {
      // ignore quota limits
    }
  }, [htmlSource]);

  useEffect(() => {
    const blob = new Blob([htmlSource], { type: 'text/html;charset=utf-8' });
    const nextUrl = URL.createObjectURL(blob);
    setBlobUrl(nextUrl);
    return () => {
      URL.revokeObjectURL(nextUrl);
    };
  }, [htmlSource]);

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  function loadHtmlFile(file: File) {
    setFileName(file.name || 'uploaded.html');
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      setHtmlSource(text);
      setRunCounter((n) => n + 1);
    };
    reader.readAsText(file);
  }

  function handleFileInputChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) loadHtmlFile(file);
    e.target.value = '';
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) loadHtmlFile(file);
  }

  function handleDownload() {
    const blob = new Blob([htmlSource], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName.endsWith('.html') || fileName.endsWith('.htm') ? fileName : `${fileName}.html`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(htmlSource);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore clipboard errors
    }
  }

  async function toggleFullscreen() {
    const el = previewContainerRef.current;
    if (!el) return;
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await el.requestFullscreen();
    } catch {
      // ignore
    }
  }

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={handleDrop}
      className={`flex flex-col overflow-hidden rounded-xl border bg-white shadow-xs transition-colors ${
        isDragging ? 'border-blue-500 ring-2 ring-blue-500/20' : 'border-slate-200'
      } ${isPopout ? 'min-h-[calc(100vh-2rem)]' : 'min-h-[680px]'}`}
    >
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-4 py-3">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 text-white shrink-0">
            <FileCode2 className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="font-display text-sm font-bold text-slate-900">Open HTML</h2>
              <span aria-hidden="true" className="text-slate-300">·</span>
              <span className="truncate font-mono text-[11px] text-slate-600">{fileName}</span>
            </div>
            <p className="text-[11px] text-slate-500">
              Upload an .html file, drop one here, or paste HTML code to run inline or pop out.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <input
            ref={fileInputRef}
            type="file"
            accept=".html,.htm,.xhtml,text/html"
            onChange={handleFileInputChange}
            className="hidden"
          />

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-100 whitespace-nowrap"
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Upload .html</span>
          </button>

          <div className="inline-flex items-center gap-0.5 rounded-lg border border-slate-200 bg-slate-100 p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('split')}
              className={`inline-flex h-7 items-center gap-1 rounded-md px-2.5 text-[11px] font-medium ${
                viewMode === 'split'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Columns2 className="h-3 w-3" aria-hidden="true" />
              <span>Split</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('preview')}
              className={`inline-flex h-7 items-center gap-1 rounded-md px-2.5 text-[11px] font-medium ${
                viewMode === 'preview'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Play className="h-3 w-3" aria-hidden="true" />
              <span>Preview</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('code')}
              className={`inline-flex h-7 items-center gap-1 rounded-md px-2.5 text-[11px] font-medium ${
                viewMode === 'code'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Code2 className="h-3 w-3" aria-hidden="true" />
              <span>HTML Code</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setRunCounter((n) => n + 1)}
            className="inline-flex h-8 items-center gap-1 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap"
          >
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Run</span>
          </button>

          <button
            type="button"
            onClick={() => void handleCopy()}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
          >
            {copied ? (
              <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
            ) : (
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span className="hidden sm:inline">{copied ? 'Copied' : 'Copy'}</span>
          </button>

          <button
            type="button"
            onClick={handleDownload}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
            title="Download HTML file"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => setHtmlSource('')}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-red-50 hover:text-red-600"
            title="Clear HTML"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>

          {blobUrl && (
            <a
              href={blobUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
              title="Open this rendered HTML page in its own browser tab"
            >
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Pop Out HTML</span>
            </a>
          )}

          {!isPopout && (
            <a
              href="/?popout=html"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
              title="Pop out Open HTML Studio"
            >
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Pop Out Studio</span>
            </a>
          )}
        </div>
      </div>

      {/* Main Split / Editor / Preview Area */}
      <div
        className={`grid min-h-0 flex-1 ${
          viewMode === 'split' ? 'lg:grid-cols-2' : 'grid-cols-1'
        }`}
      >
        {(viewMode === 'split' || viewMode === 'code') && (
          <div className="flex min-h-[420px] flex-col border-b border-slate-200 bg-slate-950 lg:border-b-0 lg:border-r">
            <div className="flex items-center justify-between border-b border-slate-800 bg-slate-900 px-3.5 py-2 text-[11px] text-slate-400">
              <span className="font-mono">HTML Source Editor</span>
              <button
                type="button"
                onClick={() => {
                  setHtmlSource(STARTER_HTML);
                  setFileName('starter-template.html');
                }}
                className="text-slate-300 hover:text-white"
              >
                Load Starter Template
              </button>
            </div>
            <textarea
              value={htmlSource}
              onChange={(e) => setHtmlSource(e.target.value)}
              spellCheck={false}
              placeholder="Paste full HTML source here (<!doctype html>...)"
              aria-label="HTML source code"
              className="min-h-[480px] w-full flex-1 resize-none bg-slate-950 p-4 font-mono text-xs leading-relaxed text-slate-100 placeholder:text-slate-600 focus:outline-none"
            />
          </div>
        )}

        {(viewMode === 'split' || viewMode === 'preview') && (
          <div ref={previewContainerRef} className="flex min-h-[480px] flex-col bg-white">
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-100 px-3.5 py-2 text-[11px] text-slate-600">
              <span className="font-mono">Live HTML Preview</span>
              <button
                type="button"
                onClick={() => void toggleFullscreen()}
                className="inline-flex items-center gap-1 rounded px-2 py-0.5 font-medium text-slate-700 hover:bg-slate-200"
              >
                {isFullscreen ? (
                  <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{isFullscreen ? 'Exit' : 'Fullscreen'}</span>
              </button>
            </div>
            <iframe
              key={`open-html-${runCounter}`}
              srcDoc={htmlSource}
              title={`HTML Preview: ${fileName}`}
              sandbox="allow-scripts allow-forms allow-pointer-lock allow-modals allow-popups allow-downloads"
              className="h-full min-h-[500px] w-full flex-1 bg-white"
            />
          </div>
        )}
      </div>
    </div>
  );
}
