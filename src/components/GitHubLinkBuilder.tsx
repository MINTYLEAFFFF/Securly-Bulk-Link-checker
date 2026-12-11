import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Code2,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  FileJson,
  FileText,
  FolderOpen,
  GitBranch,
  Globe,
  Hammer,
  Loader2,
  Maximize2,
  Minimize2,
  Play,
  RefreshCw,
  Rocket,
  Search,
  Star,
  Terminal,
  Trash2,
} from 'lucide-react';
import type {
  BuilderCodeRunResult,
  BuilderFileContentResult,
  BuilderFileKind,
  BuilderProvider,
  BuiltMirrorLink,
  GitHubBuildResult,
  RepoFileItem,
} from '../../server/githubBuilder';

const SAVED_BUILDS_KEY = 'securly_inspector_github_builds_v1';

type FileFilterKind = 'all' | BuilderFileKind;
type StageViewMode = 'preview' | 'code' | 'formatted' | 'sandbox';

interface SandboxConsoleLine {
  id: string;
  level: 'log' | 'info' | 'warn' | 'error' | 'system';
  text: string;
}

const KIND_LABELS: Record<BuilderFileKind, string> = {
  html: 'HTML',
  json: 'JSON',
  js: 'JS',
  ts: 'TS',
  cpp: 'C++',
  rust: 'Rust',
  python: 'Python',
  go: 'Go',
  java: 'Java',
  css: 'CSS',
  markdown: 'MD',
  svg: 'SVG',
  other: 'File',
};

const REMOTE_RUNNABLE_EXTS = new Set([
  'cpp',
  'cc',
  'cxx',
  'c++',
  'c',
  'h',
  'hpp',
  'hh',
  'hxx',
  'rs',
  'py',
  'go',
  'java',
]);

function readSavedBuilds(): GitHubBuildResult[] {
  try {
    const raw = window.localStorage.getItem(SAVED_BUILDS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as GitHubBuildResult[]) : [];
  } catch {
    return [];
  }
}

function extFromPath(filePath: string): string {
  const clean = filePath.split('?')[0]?.split('#')[0] ?? '';
  const base = clean.split('/').pop() ?? '';
  const idx = base.lastIndexOf('.');
  return idx === -1 ? '' : base.slice(idx + 1).toLowerCase();
}

function classifyClientKind(filePath: string): BuilderFileKind {
  const ext = extFromPath(filePath);
  if (ext === 'html' || ext === 'htm' || ext === 'xhtml') return 'html';
  if (ext === 'json' || ext === 'jsonc' || ext === 'geojson' || ext === 'map') return 'json';
  if (ext === 'js' || ext === 'mjs' || ext === 'cjs' || ext === 'jsx') return 'js';
  if (ext === 'ts' || ext === 'tsx' || ext === 'mts' || ext === 'cts') return 'ts';
  if (
    ext === 'cpp' ||
    ext === 'cc' ||
    ext === 'cxx' ||
    ext === 'c++' ||
    ext === 'c' ||
    ext === 'h' ||
    ext === 'hpp' ||
    ext === 'hh' ||
    ext === 'hxx'
  ) {
    return 'cpp';
  }
  if (ext === 'rs') return 'rust';
  if (ext === 'py') return 'python';
  if (ext === 'go') return 'go';
  if (ext === 'java') return 'java';
  if (ext === 'css' || ext === 'scss' || ext === 'less') return 'css';
  if (ext === 'md' || ext === 'markdown') return 'markdown';
  if (ext === 'svg') return 'svg';
  return 'other';
}

function languageBadge(filePath: string): string {
  const ext = extFromPath(filePath);
  if (ext === 'rs') return 'Rust';
  if (ext === 'cpp' || ext === 'cc' || ext === 'cxx' || ext === 'c++') return 'C++';
  if (ext === 'c') return 'C';
  if (ext === 'h' || ext === 'hpp' || ext === 'hh' || ext === 'hxx') return 'C / C++ Header';
  if (ext === 'ts' || ext === 'mts' || ext === 'cts') return 'TypeScript';
  if (ext === 'tsx') return 'TypeScript JSX';
  if (ext === 'js' || ext === 'mjs' || ext === 'cjs') return 'JavaScript';
  if (ext === 'jsx') return 'JavaScript JSX';
  if (ext === 'json' || ext === 'jsonc' || ext === 'geojson') return 'JSON';
  if (ext === 'html' || ext === 'htm') return 'HTML';
  if (ext === 'css' || ext === 'scss' || ext === 'less') return ext.toUpperCase();
  if (ext === 'svg') return 'SVG';
  if (ext === 'toml') return 'TOML';
  if (ext === 'yaml' || ext === 'yml') return 'YAML';
  if (ext === 'md' || ext === 'markdown') return 'Markdown';
  if (ext === 'py') return 'Python';
  if (ext === 'go') return 'Go';
  if (ext === 'java') return 'Java';
  return ext ? ext.toUpperCase() : 'Text';
}

function runButtonLabel(filePath: string, kind: BuilderFileKind): string {
  if (kind === 'html') return 'Run HTML';
  if (kind === 'json') return 'Run JSON';
  if (kind === 'ts') return 'Run TS';
  if (kind === 'js') return 'Run JS';
  if (kind === 'css') return 'Run CSS';
  if (kind === 'markdown') return 'Render MD';
  if (kind === 'svg') return 'Render SVG';
  return `Run ${languageBadge(filePath)}`;
}

function isImagePath(filePath: string): boolean {
  const ext = extFromPath(filePath);
  return ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'svg', 'ico', 'bmp'].includes(ext);
}

function toBase64UrlUtf8(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]!);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function buildSandboxSrcDoc(jsCode: string, nonce: string): string {
  const safeCode = jsCode.replace(/<\/script/gi, '<\\/script');
  return `<!doctype html>
<html>
<head><meta charset="utf-8"></head>
<body>
<script>
(function() {
  var NONCE = ${JSON.stringify(nonce)};
  function fmt(v) {
    if (typeof v === 'string') return v;
    if (v instanceof Error) return v.stack || v.message || String(v);
    try { return JSON.stringify(v, null, 2); } catch (e) { return String(v); }
  }
  function send(level, args) {
    try {
      var list = Array.prototype.slice.call(args).map(fmt);
      parent.postMessage({ __builderRunNonce: NONCE, level: level, text: list.join(' ') }, '*');
    } catch (e) {}
  }
  console.log = function() { send('log', arguments); };
  console.info = function() { send('info', arguments); };
  console.warn = function() { send('warn', arguments); };
  console.error = function() { send('error', arguments); };
  window.onerror = function(msg, _src, line, col, err) {
    send('error', [(err && err.stack) ? err.stack : (msg + ' (line ' + line + ':' + col + ')')]);
    return true;
  };
  window.onunhandledrejection = function(ev) {
    send('error', ['Unhandled rejection:', ev && ev.reason ? fmt(ev.reason) : 'unknown']);
  };
  try {
    ${safeCode}
    parent.postMessage({ __builderRunNonce: NONCE, level: 'system', text: 'Execution finished.' }, '*');
  } catch (err) {
    send('error', [err]);
  }
})();
</script>
</body>
</html>`;
}

function buildJsonRunnerSrcDoc(rawJson: string, expr: string, nonce: string): string {
  const safeJsonLiteral = JSON.stringify(rawJson).replace(/<\/script/gi, '<\\/script');
  const safeExprLiteral = JSON.stringify(expr).replace(/<\/script/gi, '<\\/script');
  return `<!doctype html>
<html>
<head><meta charset="utf-8"></head>
<body>
<script>
(function() {
  var NONCE = ${JSON.stringify(nonce)};
  function send(level, text) {
    try {
      parent.postMessage({ __builderRunNonce: NONCE, level: level, text: text }, '*');
    } catch (e) {}
  }
  try {
    var data = JSON.parse(${safeJsonLiteral});
    var kind = Array.isArray(data) ? 'Array (' + data.length + ' items)' : (data === null ? 'null' : typeof data);
    var summary = 'Parsed valid JSON -> ' + kind;
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      var keys = Object.keys(data);
      summary += ' · Top keys (' + keys.length + '): ' + keys.slice(0, 14).join(', ');
    }
    send('info', summary);
    var exprText = (${safeExprLiteral}).trim() || 'data';
    var fn = new Function('data', 'return (' + exprText + ');');
    var result = fn(data);
    send('log', typeof result === 'string' ? result : JSON.stringify(result, null, 2));
    send('system', 'JSON evaluation complete.');
  } catch (err) {
    send('error', err && err.message ? err.message : String(err));
  }
})();
</script>
</body>
</html>`;
}

function buildCssPreviewSrcDoc(cssCode: string): string {
  const escapedCss = cssCode.replace(/<\/style/gi, '<\\/style');
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
  body { font-family: system-ui, -apple-system, sans-serif; padding: 24px; margin: 0; background: #ffffff; color: #0f172a; }
  .demo-shell { max-width: 780px; margin: 0 auto; display: grid; gap: 16px; }
  .demo-row { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
</style>
<style>${escapedCss}</style>
</head>
<body>
  <div class="demo-shell container card panel box">
    <header>
      <h1>Stylesheet Live Testbed</h1>
      <p>Sample elements rendered with this repository CSS stylesheet applied.</p>
    </header>
    <div class="demo-row">
      <button type="button" class="btn button primary">Primary Action</button>
      <button type="button" class="btn secondary">Secondary</button>
      <a href="#preview" class="link">Sample Hyperlink</a>
    </div>
    <div class="demo-row">
      <input type="text" value="Sample text input" aria-label="Sample input" class="input" />
      <span class="badge tag">Badge</span>
    </div>
    <div class="card">
      <h2>Typography &amp; Surface</h2>
      <p>Paragraph text, <code>inline code()</code>, and structural layout preview.</p>
      <ul>
        <li>First list item</li>
        <li>Second list item</li>
      </ul>
    </div>
  </div>
</body>
</html>`;
}

interface MarkdownBlock {
  type: 'h1' | 'h2' | 'h3' | 'code' | 'quote' | 'li' | 'hr' | 'p';
  text: string;
}

function parseMarkdownBlocks(src: string): MarkdownBlock[] {
  const lines = src.split(/\r?\n/);
  const blocks: MarkdownBlock[] = [];
  let inCode = false;
  let codeBuf: string[] = [];

  for (const raw of lines) {
    const trimmed = raw.trim();
    if (trimmed.startsWith('```')) {
      if (inCode) {
        blocks.push({ type: 'code', text: codeBuf.join('\n') });
        codeBuf = [];
        inCode = false;
      } else {
        inCode = true;
      }
      continue;
    }
    if (inCode) {
      codeBuf.push(raw);
      continue;
    }
    if (!trimmed) continue;
    if (/^---+$|^\*\*\*+$/.test(trimmed)) {
      blocks.push({ type: 'hr', text: '' });
    } else if (trimmed.startsWith('### ')) {
      blocks.push({ type: 'h3', text: trimmed.slice(4) });
    } else if (trimmed.startsWith('## ')) {
      blocks.push({ type: 'h2', text: trimmed.slice(3) });
    } else if (trimmed.startsWith('# ')) {
      blocks.push({ type: 'h1', text: trimmed.slice(2) });
    } else if (trimmed.startsWith('> ')) {
      blocks.push({ type: 'quote', text: trimmed.slice(2) });
    } else if (/^[-*+]\s+/.test(trimmed) || /^\d+\.\s+/.test(trimmed)) {
      blocks.push({ type: 'li', text: trimmed.replace(/^[-*+]\s+|^\d+\.\s+/, '') });
    } else {
      blocks.push({ type: 'p', text: trimmed });
    }
  }
  if (inCode && codeBuf.length > 0) {
    blocks.push({ type: 'code', text: codeBuf.join('\n') });
  }
  return blocks;
}

interface GitHubLinkBuilderProps {
  onOpenInProxyBrowser?: (url: string) => void;
  onDeployRepo?: (repoUrl: string) => void;
  initialRepoUrl?: string | null;
  onConsumeInitialRepoUrl?: () => void;
}

export function GitHubLinkBuilder({
  onOpenInProxyBrowser,
  onDeployRepo,
  initialRepoUrl,
  onConsumeInitialRepoUrl,
}: GitHubLinkBuilderProps) {
  const [repoInput, setRepoInput] = useState(initialRepoUrl ?? '');
  const [building, setBuilding] = useState(false);
  const [buildError, setBuildError] = useState<string | null>(null);
  const [savedBuilds, setSavedBuilds] = useState<GitHubBuildResult[]>(() => readSavedBuilds());
  const [activeBuildId, setActiveBuildId] = useState<string | null>(
    () => readSavedBuilds()[0]?.id ?? null,
  );
  const [iframeKey, setIframeKey] = useState(0);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const [fileFilterKind, setFileFilterKind] = useState<FileFilterKind>('all');
  const [fileSearch, setFileSearch] = useState('');
  const [stageMode, setStageMode] = useState<StageViewMode>('preview');
  const [fileData, setFileData] = useState<BuilderFileContentResult | null>(null);
  const [loadingFile, setLoadingFile] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);

  const [sandboxSrcDoc, setSandboxSrcDoc] = useState<string | null>(null);
  const [sandboxRunId, setSandboxRunId] = useState(0);
  const [sandboxRunning, setSandboxRunning] = useState(false);
  const [consoleLines, setConsoleLines] = useState<SandboxConsoleLine[]>([]);
  const [jsonQueryExpr, setJsonQueryExpr] = useState('data');
  const [remoteStdin, setRemoteStdin] = useState('');
  const [remoteMeta, setRemoteMeta] = useState<{
    compiler: string;
    exitCode: number;
    durationMs: number;
  } | null>(null);

  const previewWrapRef = useRef<HTMLDivElement | null>(null);
  const sandboxIframeRef = useRef<HTMLIFrameElement | null>(null);
  const activeRunNonceRef = useRef<string | null>(null);

  useEffect(() => {
    if (!initialRepoUrl) return;
    setRepoInput(initialRepoUrl);
    onConsumeInitialRepoUrl?.();
  }, [initialRepoUrl, onConsumeInitialRepoUrl]);

  useEffect(() => {
    try {
      window.localStorage.setItem(SAVED_BUILDS_KEY, JSON.stringify(savedBuilds));
    } catch {
      // ignore storage quota issues
    }
  }, [savedBuilds]);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!sandboxIframeRef.current || event.source !== sandboxIframeRef.current.contentWindow) {
        return;
      }
      const data = event.data as
        | { __builderRunNonce?: string; level?: string; text?: string }
        | undefined;
      if (!data || !activeRunNonceRef.current || data.__builderRunNonce !== activeRunNonceRef.current) {
        return;
      }
      const level =
        data.level === 'info' ||
        data.level === 'warn' ||
        data.level === 'error' ||
        data.level === 'system'
          ? data.level
          : 'log';
      setConsoleLines((prev) => [
        ...prev.slice(-199),
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          level,
          text: typeof data.text === 'string' ? data.text : '',
        },
      ]);
      if (level === 'system' || level === 'error') {
        setSandboxRunning(false);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const activeBuild = useMemo(
    () => savedBuilds.find((b) => b.id === activeBuildId) ?? savedBuilds[0] ?? null,
    [savedBuilds, activeBuildId],
  );

  const activeProvider: BuilderProvider = activeBuild?.provider ?? 'github';
  const activeProjectPath = activeBuild
    ? activeBuild.projectPath || `${activeBuild.owner}/${activeBuild.repo}`
    : '';
  const activeKind: BuilderFileKind = activeBuild
    ? classifyClientKind(activeBuild.entryPath)
    : 'other';
  const activeExt = activeBuild ? extFromPath(activeBuild.entryPath) : '';

  const repoFiles: RepoFileItem[] = useMemo(() => {
    if (!activeBuild) return [];
    const rawList =
      activeBuild.files && activeBuild.files.length > 0
        ? activeBuild.files
        : activeBuild.entryOptions.map((p) => ({
            path: p,
            kind: classifyClientKind(p),
            ext: extFromPath(p),
          }));
    return rawList.map((f) => ({
      ...f,
      kind: classifyClientKind(f.path),
    }));
  }, [activeBuild]);

  const kindCounts = useMemo(() => {
    const counts: Record<FileFilterKind, number> = {
      all: repoFiles.length,
      html: 0,
      json: 0,
      js: 0,
      ts: 0,
      cpp: 0,
      rust: 0,
      python: 0,
      go: 0,
      java: 0,
      css: 0,
      markdown: 0,
      svg: 0,
      other: 0,
    };
    for (const f of repoFiles) {
      counts[f.kind] = (counts[f.kind] || 0) + 1;
    }
    return counts;
  }, [repoFiles]);

  const filteredRepoFiles = useMemo(() => {
    const q = fileSearch.trim().toLowerCase();
    return repoFiles.filter((f) => {
      if (fileFilterKind !== 'all' && f.kind !== fileFilterKind) return false;
      if (q && !f.path.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [repoFiles, fileFilterKind, fileSearch]);

  // Reset sensible default view mode whenever active file changes
  useEffect(() => {
    if (!activeBuild) return;
    if (activeKind === 'html' || activeKind === 'svg') {
      setStageMode('preview');
    } else if (activeKind === 'json') {
      setStageMode('formatted');
    } else if (isImagePath(activeBuild.entryPath)) {
      setStageMode('preview');
    } else {
      setStageMode('code');
    }
    setSandboxSrcDoc(null);
    setConsoleLines([]);
    setRemoteMeta(null);
    setJsonQueryExpr('data');
    setSandboxRunning(false);
    activeRunNonceRef.current = null;
  }, [activeBuild?.id, activeBuild?.entryPath, activeKind]);

  const loadActiveFileContent = useCallback(
    async (withTranspile = false): Promise<BuilderFileContentResult | null> => {
      if (!activeBuild) return null;
      setLoadingFile(true);
      setFileError(null);
      try {
        const qs = new URLSearchParams({
          provider: activeProvider,
          projectPath: activeProjectPath,
          branch: activeBuild.branch,
          path: activeBuild.entryPath,
          ...(withTranspile ? { transpile: '1' } : {}),
        });
        const res = await fetch(`/api/github-builder/file?${qs.toString()}`);
        const data = (await res.json()) as BuilderFileContentResult & { error?: string };
        if (!res.ok) {
          throw new Error(data.error || 'Failed to load file contents.');
        }
        setFileData(data);
        return data;
      } catch (err) {
        setFileError(err instanceof Error ? err.message : 'Unable to load file.');
        setFileData(null);
        return null;
      } finally {
        setLoadingFile(false);
      }
    },
    [activeBuild, activeProvider, activeProjectPath],
  );

  // Load text contents automatically whenever opening a non-HTML file or switching to code/formatted
  useEffect(() => {
    if (!activeBuild) {
      setFileData(null);
      return;
    }
    if (isImagePath(activeBuild.entryPath) && stageMode === 'preview') {
      setFileData(null);
      setFileError(null);
      return;
    }
    if (activeKind !== 'html' || stageMode === 'code') {
      void loadActiveFileContent(false);
    }
  }, [
    activeBuild?.id,
    activeBuild?.branch,
    activeBuild?.entryPath,
    activeKind,
    stageMode,
    loadActiveFileContent,
  ]);

  async function runBuild(rawUrl: string) {
    const trimmed = rawUrl.trim();
    if (!trimmed) return;
    setBuilding(true);
    setBuildError(null);
    try {
      const res = await fetch('/api/github-builder/build', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repoUrl: trimmed }),
      });
      const data = (await res.json()) as GitHubBuildResult & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Failed to build repository link.');
      }
      setSavedBuilds((prev) => {
        const filtered = prev.filter((item) => item.id !== data.id);
        return [data, ...filtered].slice(0, 60);
      });
      setActiveBuildId(data.id);
      setFileFilterKind('all');
      setFileSearch('');
      setIframeKey((k) => k + 1);
      setRepoInput('');
    } catch (err) {
      setBuildError(err instanceof Error ? err.message : 'Unable to build that repository link.');
    } finally {
      setBuilding(false);
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    void runBuild(repoInput);
  }

  function handleChangeEntryPath(build: GitHubBuildResult, nextEntry: string) {
    const provider: BuilderProvider = build.provider ?? 'github';
    const projectPath = build.projectPath || `${build.owner}/${build.repo}`;
    const encoded = nextEntry
      .split('/')
      .map(encodeURIComponent)
      .join('/');

    const nextPreviewUrl =
      provider === 'gitlab'
        ? `/api/github-builder/gl/${toBase64UrlUtf8(projectPath)}/${encodeURIComponent(build.branch)}/${encoded}`
        : `/api/github-builder/run/${encodeURIComponent(build.owner)}/${encodeURIComponent(build.repo)}/${encodeURIComponent(build.branch)}/${encoded}`;

    const nextMirrors: BuiltMirrorLink[] = build.mirrors.map((m) => {
      if (m.id === 'in-app') return { ...m, url: nextPreviewUrl };
      if (provider === 'gitlab') {
        if (m.id === 'gitlab-raw') {
          return {
            ...m,
            url: `https://gitlab.com/${projectPath}/-/raw/${build.branch}/${nextEntry}`,
          };
        }
        if (m.id === 'gl-githack') {
          return {
            ...m,
            url: `https://gl.githack.com/${projectPath}/-/raw/${build.branch}/${nextEntry}`,
          };
        }
        if (m.id === 'glcdn-githack') {
          return {
            ...m,
            url: `https://glcdn.githack.com/${projectPath}/-/raw/${build.branch}/${nextEntry}`,
          };
        }
        if (m.id === 'statically-gl') {
          return {
            ...m,
            url: `https://cdn.statically.io/gl/${projectPath}/${build.branch}/${nextEntry}`,
          };
        }
        return m;
      }

      if (m.group === 'jsdelivr') {
        return {
          ...m,
          url: `https://${m.host}/gh/${build.owner}/${build.repo}@${build.branch}/${nextEntry}`,
        };
      }
      if (m.id === 'raw-githack') {
        return {
          ...m,
          url: `https://raw.githack.com/${build.owner}/${build.repo}/${build.branch}/${nextEntry}`,
        };
      }
      if (m.id === 'rawcdn-githack') {
        return {
          ...m,
          url: `https://rawcdn.githack.com/${build.owner}/${build.repo}/${build.branch}/${nextEntry}`,
        };
      }
      if (m.id === 'statically') {
        return {
          ...m,
          url: `https://cdn.statically.io/gh/${build.owner}/${build.repo}/${build.branch}/${nextEntry}`,
        };
      }
      return m;
    });

    const updated: GitHubBuildResult = {
      ...build,
      entryPath: nextEntry,
      previewUrl: nextPreviewUrl,
      mirrors: nextMirrors,
    };

    setSavedBuilds((prev) => prev.map((item) => (item.id === build.id ? updated : item)));
    setIframeKey((k) => k + 1);
  }

  function handleDeleteBuild(id: string) {
    setSavedBuilds((prev) => {
      const next = prev.filter((b) => b.id !== id);
      if (activeBuildId === id) {
        setActiveBuildId(next[0]?.id ?? null);
      }
      return next;
    });
  }

  async function handleRunCurrentFile(customJsonExpr?: string) {
    if (!activeBuild) return;

    // 1. HTML or SVG -> Live visual execution
    if (activeKind === 'html' || activeKind === 'svg') {
      setStageMode('preview');
      setIframeKey((k) => k + 1);
      return;
    }

    setStageMode('sandbox');
    setRemoteMeta(null);
    setSandboxRunning(true);

    // 2. Compiled/Scripting languages -> Remote Sandbox (C++, C, Rust, Python, Go, Java)
    if (REMOTE_RUNNABLE_EXTS.has(activeExt)) {
      setSandboxSrcDoc(null);
      setConsoleLines([
        {
          id: `start-${Date.now()}`,
          level: 'system',
          text: `Compiling & running ${activeBuild.entryPath} (${languageBadge(activeBuild.entryPath)}) in remote sandbox...`,
        },
      ]);
      try {
        const res = await fetch('/api/github-builder/run-code', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            provider: activeProvider,
            projectPath: activeProjectPath,
            branch: activeBuild.branch,
            path: activeBuild.entryPath,
            stdin: remoteStdin,
          }),
        });
        const data = (await res.json()) as BuilderCodeRunResult & { error?: string };
        if (!res.ok) {
          throw new Error(data.error || 'Sandbox execution failed.');
        }

        setRemoteMeta({
          compiler: data.compiler,
          exitCode: data.exitCode,
          durationMs: data.durationMs,
        });

        const nextLines: SandboxConsoleLine[] = [];
        if (data.compilerMessage) {
          nextLines.push({
            id: `cmp-${Date.now()}`,
            level: data.exitCode === 0 ? 'warn' : 'error',
            text: data.compilerMessage,
          });
        }
        if (data.stdout) {
          nextLines.push({
            id: `out-${Date.now()}`,
            level: 'log',
            text: data.stdout,
          });
        }
        if (data.stderr) {
          nextLines.push({
            id: `err-${Date.now()}`,
            level: 'error',
            text: data.stderr,
          });
        }
        if (!data.stdout && !data.stderr && !data.compilerMessage) {
          nextLines.push({
            id: `empty-${Date.now()}`,
            level: 'info',
            text: '(Program produced no stdout/stderr output)',
          });
        }
        nextLines.push({
          id: `done-${Date.now()}`,
          level: data.exitCode === 0 ? 'system' : 'error',
          text: `Exited with status ${data.exitCode} in ${data.durationMs}ms (${data.compiler})`,
        });
        setConsoleLines(nextLines);
      } catch (err) {
        setConsoleLines([
          {
            id: `rerr-${Date.now()}`,
            level: 'error',
            text: err instanceof Error ? err.message : 'Unable to execute file.',
          },
        ]);
      } finally {
        setSandboxRunning(false);
      }
      return;
    }

    // 3. Ensure text content (with multi-file bundling for JS/TS)
    setConsoleLines([
      {
        id: `start-${Date.now()}`,
        level: 'system',
        text: `Preparing ${activeBuild.entryPath} (${languageBadge(activeBuild.entryPath)})...`,
      },
    ]);

    const data = await loadActiveFileContent(activeKind === 'js' || activeKind === 'ts');
    if (!data) {
      setSandboxRunning(false);
      return;
    }

    if (activeKind === 'css') {
      setSandboxSrcDoc(buildCssPreviewSrcDoc(data.content));
      setSandboxRunId((n) => n + 1);
      setSandboxRunning(false);
      return;
    }

    if (activeKind === 'markdown') {
      setSandboxSrcDoc(null);
      setSandboxRunning(false);
      return;
    }

    if (activeKind === 'json') {
      const expr = typeof customJsonExpr === 'string' ? customJsonExpr : jsonQueryExpr;
      const nonce =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      activeRunNonceRef.current = nonce;
      setSandboxSrcDoc(buildJsonRunnerSrcDoc(data.content, expr, nonce));
      setSandboxRunId((n) => n + 1);
      return;
    }

    if (activeKind === 'js' || activeKind === 'ts') {
      if (data.transpileError) {
        setConsoleLines([
          {
            id: `err-${Date.now()}`,
            level: 'error',
            text: data.transpileError,
          },
        ]);
        setSandboxRunning(false);
        return;
      }

      const codeToRun = data.transpiledJs ?? data.content;
      const nonce =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      activeRunNonceRef.current = nonce;
      setSandboxSrcDoc(buildSandboxSrcDoc(codeToRun, nonce));
      setSandboxRunId((n) => n + 1);
      return;
    }

    // Fallback analyzer run for any other config/text files (.toml, .yaml, .txt, .xml, etc.)
    const text = data.content || '';
    const lineCount = text.split(/\r?\n/).length;
    const words = text.trim() ? text.trim().split(/\s+/).length : 0;
    const previewKeys = text
      .split(/\r?\n/)
      .filter((l) => l.trim() && !l.trim().startsWith('#') && !l.trim().startsWith('//'))
      .slice(0, 12);
    setConsoleLines([
      {
        id: `other-info-${Date.now()}`,
        level: 'info',
        text: `${activeBuild.entryPath} · ${languageBadge(activeBuild.entryPath)} · ${lineCount} lines · ${words} tokens · ${formatByteSize(data.size)}`,
      },
      {
        id: `other-body-${Date.now()}`,
        level: 'log',
        text: previewKeys.length > 0 ? previewKeys.join('\n') : '(Empty file)',
      },
      {
        id: `other-done-${Date.now()}`,
        level: 'system',
        text: 'Inspection run complete.',
      },
    ]);
    setSandboxRunning(false);
  }

  async function copyText(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === id ? null : prev));
      }, 1500);
    } catch {
      // ignore clipboard errors
    }
  }

  async function copyUrl(id: string, url: string) {
    const fullUrl = url.startsWith('/') ? `${window.location.origin}${url}` : url;
    await copyText(id, fullUrl);
  }

  function downloadCurrentFile() {
    if (!activeBuild) return;
    const text =
      stageMode === 'formatted' && fileData?.formattedJson
        ? fileData.formattedJson
        : fileData?.content;
    if (typeof text !== 'string') return;
    const fileName = activeBuild.entryPath.split('/').pop() || 'file.txt';
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const blobUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(blobUrl);
  }

  async function toggleFullscreen() {
    const el = previewWrapRef.current;
    if (!el) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await el.requestFullscreen();
      }
    } catch {
      // ignore fullscreen block
    }
  }

  const displayedCodeText = useMemo(() => {
    if (!fileData) return '';
    if (stageMode === 'formatted' && fileData.formattedJson) {
      return fileData.formattedJson;
    }
    return fileData.content;
  }, [fileData, stageMode]);

  const codeLines = useMemo(() => {
    if (!displayedCodeText) return [];
    return displayedCodeText.split('\n');
  }, [displayedCodeText]);

  const markdownBlocks = useMemo(() => {
    if (activeKind !== 'markdown' || !fileData?.content) return [];
    return parseMarkdownBlocks(fileData.content);
  }, [activeKind, fileData?.content]);

  // Quick C++ / Rust / JS / TS / Python / Go symbol outline
  const codeSymbols = useMemo(() => {
    if (!fileData || activeKind === 'html' || activeKind === 'json' || codeLines.length === 0) {
      return [];
    }
    const found: Array<{ line: number; label: string }> = [];
    for (let i = 0; i < codeLines.length; i++) {
      const raw = codeLines[i] ?? '';
      const trimmed = raw.trim();
      if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*')) {
        continue;
      }
      if (activeKind === 'rust') {
        const m = /^(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(fn|struct|enum|trait|impl|mod)\s+([a-zA-Z0-9_:<>,\s]+?)(?:\(|\{|$)/.exec(
          trimmed,
        );
        if (m) found.push({ line: i + 1, label: `${m[1]} ${m[2]!.trim()}` });
      } else if (activeKind === 'cpp') {
        const m = /^(?:class|struct|namespace|enum)\s+([a-zA-Z0-9_]+)|^(?:template\s*<[^>]+>\s*)?(?:inline\s+|static\s+|virtual\s+|constexpr\s+)*(?:[\w:<>*&]+\s+)+([a-zA-Z_~][a-zA-Z0-9_:~]*)\s*\([^;]*\)\s*(?:const\s*)?\{?$/.exec(
          trimmed,
        );
        if (m) {
          const name = m[1] || m[2];
          if (name && !['if', 'for', 'while', 'switch', 'catch'].includes(name)) {
            found.push({ line: i + 1, label: name });
          }
        }
      } else if (activeKind === 'js' || activeKind === 'ts') {
        const m = /^(?:export\s+(?:default\s+)?)?(?:async\s+)?(?:function|class|interface|type|const|let)\s+([a-zA-Z0-9_$]+)/.exec(
          trimmed,
        );
        if (m) found.push({ line: i + 1, label: m[1]! });
      } else if (activeKind === 'python') {
        const m = /^(?:async\s+)?(def|class)\s+([a-zA-Z0-9_]+)/.exec(trimmed);
        if (m) found.push({ line: i + 1, label: `${m[1]} ${m[2]!}` });
      } else if (activeKind === 'go') {
        const m = /^(func|type)\s+([a-zA-Z0-9_]+)/.exec(trimmed);
        if (m) found.push({ line: i + 1, label: `${m[1]} ${m[2]!}` });
      }
      if (found.length >= 24) break;
    }
    return found;
  }, [fileData, activeKind, codeLines]);

  const showUnbuiltNotice =
    Boolean(activeBuild) &&
    activeKind === 'html' &&
    (activeBuild!.isUnbuiltSource || !activeBuild!.hasStaticEntry);

  return (
    <div className="flex min-h-[660px] flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
      {/* Top Builder Input Bar */}
      <div className="border-b border-slate-200 bg-slate-50 px-5 py-4">
        <form onSubmit={handleSubmit} className="flex flex-wrap items-center gap-2.5">
          <div className="relative min-w-[260px] flex-1">
            <Hammer
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="text"
              value={repoInput}
              onChange={(e) => setRepoInput(e.target.value)}
              placeholder="Paste GitHub or GitLab repo/file link (e.g. github.com/owner/repo, gitlab.com/group/repo, .ts, .js, .json, .cpp, .rs, .py)..."
              aria-label="GitHub or GitLab repository link to build"
              className="h-10 w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={building || !repoInput.trim()}
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {building ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                <span>Building...</span>
              </>
            ) : (
              <>
                <Hammer className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Build &amp; Open</span>
              </>
            )}
          </button>
        </form>

        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
          <span>
            Supports GitHub &amp; GitLab repos + direct files: run HTML, JSON, JS, TS, C++, C, Rust,
            Python, Go, Java, CSS, SVG &amp; Markdown live.
          </span>
          <span className="font-mono tabular-nums text-slate-400">
            {savedBuilds.length} saved {savedBuilds.length === 1 ? 'build' : 'builds'}
          </span>
        </div>

        {buildError && (
          <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-xs text-red-700">
            {buildError}
          </div>
        )}
      </div>

      {/* Main Split Workspace */}
      <div className="grid min-h-0 flex-1 lg:grid-cols-[270px_1fr]">
        {/* Saved Builds Sidebar */}
        <aside className="flex flex-col border-b border-slate-200 bg-slate-50/60 lg:border-b-0 lg:border-r">
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-2.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Saved Local Builds
            </span>
            {savedBuilds.length > 0 && (
              <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                {savedBuilds.length}
              </span>
            )}
          </div>

          <div className="max-h-60 flex-1 divide-y divide-slate-200/70 overflow-y-auto lg:max-h-[820px]">
            {savedBuilds.length === 0 ? (
              <div className="px-4 py-10 text-center text-xs text-slate-400">
                No saved builds yet. Paste any GitHub or GitLab repository or file link above to
                open and save it locally.
              </div>
            ) : (
              savedBuilds.map((item) => {
                const isActive = activeBuild?.id === item.id;
                const itemProvider = item.provider ?? 'github';
                const itemPath = item.projectPath || `${item.owner}/${item.repo}`;
                const fileCount = item.files?.length ?? item.entryOptions.length;
                return (
                  <div
                    key={item.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      setActiveBuildId(item.id);
                      setIframeKey((k) => k + 1);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setActiveBuildId(item.id);
                        setIframeKey((k) => k + 1);
                      }
                    }}
                    className={`group flex cursor-pointer items-start justify-between gap-2 px-3.5 py-3 transition-colors ${
                      isActive ? 'bg-white shadow-2xs' : 'hover:bg-white/70'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`font-mono text-[10px] font-semibold uppercase ${
                            itemProvider === 'gitlab' ? 'text-orange-600' : 'text-slate-500'
                          }`}
                        >
                          {itemProvider === 'gitlab' ? 'GL' : 'GH'}
                        </span>
                        <span aria-hidden="true" className="text-slate-300">·</span>
                        <span
                          className={`truncate text-xs font-semibold ${
                            isActive ? 'text-slate-900' : 'text-slate-700'
                          }`}
                        >
                          {item.name}
                        </span>
                      </div>
                      <div className="mt-0.5 truncate font-mono text-[10px] text-slate-500">
                        {itemPath}
                      </div>
                      <div className="mt-1 flex items-center gap-2 text-[10px] text-slate-400">
                        <span className="inline-flex items-center gap-0.5 font-mono">
                          <GitBranch className="h-2.5 w-2.5" aria-hidden="true" />
                          {item.branch}
                        </span>
                        <span>·</span>
                        <span>
                          {item.language || KIND_LABELS[classifyClientKind(item.entryPath)]}
                          {fileCount > 0 ? ` · ${fileCount} files` : ''}
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteBuild(item.id);
                      }}
                      aria-label={`Remove ${item.name}`}
                      title="Remove saved build"
                      className="rounded p-1 text-slate-400 opacity-70 transition-colors hover:bg-red-50 hover:text-red-600 group-hover:opacity-100"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </aside>

        {/* Active Build Stage */}
        <div className="flex min-w-0 flex-col bg-white">
          {!activeBuild ? (
            <div className="flex flex-1 flex-col items-center justify-center px-6 py-20 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-500">
                <Hammer className="h-5 w-5" aria-hidden="true" />
              </div>
              <h2 className="mt-4 font-display text-base font-bold text-slate-900">
                GitHub &amp; GitLab Code + Site Builder
              </h2>
              <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-500">
                Paste any public GitHub or GitLab repo or direct file link above. Browse every file,
                run JSON queries, JS, TS, C++, C, Rust, Python, Go, Java, CSS, HTML &amp; Markdown,
                or deploy the entire website.
              </p>
            </div>
          ) : (
            <div className="flex flex-1 flex-col gap-4 p-5">
              {/* Active Repo Header & Controls */}
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`font-mono text-[11px] font-semibold uppercase ${
                        activeProvider === 'gitlab' ? 'text-orange-600' : 'text-slate-500'
                      }`}
                    >
                      {activeProvider === 'gitlab' ? 'GitLab' : 'GitHub'}
                    </span>
                    <span aria-hidden="true" className="text-slate-300">·</span>
                    <h2 className="font-display text-lg font-bold tracking-tight text-slate-900">
                      {activeBuild.name}
                    </h2>
                    <span className="font-mono text-xs text-slate-500">{activeProjectPath}</span>
                    <span className="text-slate-300">·</span>
                    <span className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-600">
                      <GitBranch className="h-3 w-3" aria-hidden="true" />
                      {activeBuild.branch}
                    </span>
                    {activeBuild.stars > 0 && (
                      <>
                        <span className="text-slate-300">·</span>
                        <span className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-500 tabular-nums">
                          <Star className="h-3 w-3" aria-hidden="true" />
                          {activeBuild.stars.toLocaleString()}
                        </span>
                      </>
                    )}
                  </div>
                  {activeBuild.description && (
                    <p className="mt-1 text-xs text-slate-500">{activeBuild.description}</p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  {repoFiles.length > 1 && (
                    <select
                      aria-label="Select repository file"
                      value={activeBuild.entryPath}
                      onChange={(e) => handleChangeEntryPath(activeBuild, e.target.value)}
                      className="h-8 max-w-[240px] rounded-md border border-slate-200 bg-white px-2 font-mono text-[11px] text-slate-700 focus:border-slate-500 focus:outline-none"
                    >
                      {repoFiles.map((file) => (
                        <option key={file.path} value={file.path}>
                          {file.path}
                        </option>
                      ))}
                    </select>
                  )}

                  {onDeployRepo && (
                    <button
                      type="button"
                      onClick={() => onDeployRepo(activeBuild.repoUrl)}
                      title="Deploy full multi-file website to this server"
                      className="inline-flex h-8 items-center gap-1.5 rounded-md bg-emerald-600 px-2.5 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap shrink-0"
                    >
                      <Rocket className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Deploy Full Site</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void runBuild(activeBuild.repoUrl)}
                    disabled={building}
                    title="Re-scan repository files and refresh mirrors"
                    className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${building ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    <span>Rebuild</span>
                  </button>

                  <a
                    href={activeBuild.repoUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                  >
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{activeProvider === 'gitlab' ? 'GitLab' : 'GitHub'}</span>
                  </a>
                </div>
              </div>

              {/* Repo File Filter & Browser Bar */}
              {repoFiles.length > 0 && (
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1">
                      <span className="mr-1 inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                        <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                        Files
                      </span>
                      {(
                        [
                          { id: 'all', label: 'All' },
                          { id: 'html', label: 'HTML' },
                          { id: 'json', label: 'JSON' },
                          { id: 'js', label: 'JS' },
                          { id: 'ts', label: 'TS' },
                          { id: 'cpp', label: 'C++' },
                          { id: 'rust', label: 'Rust' },
                          { id: 'python', label: 'Python' },
                          { id: 'go', label: 'Go' },
                          { id: 'java', label: 'Java' },
                          { id: 'css', label: 'CSS' },
                          { id: 'markdown', label: 'MD' },
                          { id: 'svg', label: 'SVG' },
                          { id: 'other', label: 'Other' },
                        ] as Array<{ id: FileFilterKind; label: string }>
                      )
                        .filter((tab) => tab.id === 'all' || kindCounts[tab.id] > 0)
                        .map((tab) => {
                          const selected = fileFilterKind === tab.id;
                          return (
                            <button
                              key={tab.id}
                              type="button"
                              onClick={() => setFileFilterKind(tab.id)}
                              className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                                selected
                                  ? 'bg-slate-900 text-white'
                                  : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-100'
                              }`}
                            >
                              {tab.label}{' '}
                              <span className={selected ? 'text-slate-300' : 'text-slate-400'}>
                                {kindCounts[tab.id]}
                              </span>
                            </button>
                          );
                        })}
                    </div>

                    {repoFiles.length > 6 && (
                      <div className="relative w-full sm:w-52">
                        <Search
                          className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
                          aria-hidden="true"
                        />
                        <input
                          type="text"
                          value={fileSearch}
                          onChange={(e) => setFileSearch(e.target.value)}
                          placeholder="Filter files..."
                          aria-label="Filter repository files"
                          className="h-7 w-full rounded-md border border-slate-200 bg-white pl-7 pr-2 font-mono text-[11px] text-slate-800 placeholder:text-slate-400 focus:border-slate-500 focus:outline-none"
                        />
                      </div>
                    )}
                  </div>

                  <div className="mt-2.5 flex max-h-28 flex-wrap gap-1.5 overflow-y-auto pr-1">
                    {filteredRepoFiles.length === 0 ? (
                      <span className="text-[11px] text-slate-400">
                        No files match your filter.
                      </span>
                    ) : (
                      filteredRepoFiles.map((file) => {
                        const isOpen = activeBuild.entryPath === file.path;
                        return (
                          <button
                            key={file.path}
                            type="button"
                            onClick={() => handleChangeEntryPath(activeBuild, file.path)}
                            className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1 font-mono text-[11px] transition-colors ${
                              isOpen
                                ? 'bg-slate-900 text-white'
                                : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-100'
                            }`}
                          >
                            <span
                              className={`text-[9px] font-bold uppercase ${
                                isOpen ? 'text-emerald-300' : 'text-slate-400'
                              }`}
                            >
                              {KIND_LABELS[file.kind]}
                            </span>
                            <span className="truncate max-w-[220px]">{file.path}</span>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}

              {/* Advisory Notice for unbuilt Vite HTML pointing to TSX */}
              {showUnbuiltNotice && (
                <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>
                      This HTML imports uncompiled TypeScript/JSX modules (like src/main.tsx). Use{' '}
                      <strong>Deploy Full Site</strong> to bundle &amp; launch the entire app, or inspect
                      individual files below.
                    </span>
                  </div>
                  {onDeployRepo && (
                    <button
                      type="button"
                      onClick={() => onDeployRepo(activeBuild.repoUrl)}
                      className="rounded-md bg-amber-900 px-3 py-1 text-[11px] font-semibold text-white hover:bg-amber-950"
                    >
                      Deploy Full Website
                    </button>
                  )}
                </div>
              )}

              {/* Multi-Language Preview / Code / Universal Runner Stage */}
              <div
                ref={previewWrapRef}
                className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-slate-950"
              >
                {/* Stage Toolbar */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900 px-3 py-2 text-[11px] text-slate-300">
                  <div className="flex min-w-0 items-center gap-2">
                    {activeKind === 'html' ? (
                      <Play className="h-3.5 w-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
                    ) : activeKind === 'json' ? (
                      <FileJson className="h-3.5 w-3.5 text-amber-400 shrink-0" aria-hidden="true" />
                    ) : (
                      <FileCode2 className="h-3.5 w-3.5 text-sky-400 shrink-0" aria-hidden="true" />
                    )}
                    <span className="truncate font-mono text-[11px] font-semibold text-white">
                      {activeBuild.entryPath}
                    </span>
                    <span className="font-mono text-[10px] text-slate-400 shrink-0">
                      · {languageBadge(activeBuild.entryPath)}
                    </span>
                    {fileData && !fileData.isBinary && (
                      <span className="hidden sm:inline font-mono text-[10px] text-slate-400 shrink-0">
                        {formatByteSize(fileData.size)} · {codeLines.length} lines
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1 shrink-0">
                    {activeKind === 'html' ? (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setStageMode('preview');
                            setIframeKey((k) => k + 1);
                          }}
                          className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-[11px] font-semibold ${
                            stageMode === 'preview'
                              ? 'bg-emerald-600 text-white'
                              : 'bg-emerald-700/80 text-white hover:bg-emerald-600'
                          }`}
                        >
                          <Play className="h-3 w-3" aria-hidden="true" />
                          <span>Run HTML</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setStageMode('code')}
                          className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium ${
                            stageMode === 'code'
                              ? 'bg-slate-700 text-white'
                              : 'text-slate-300 hover:bg-slate-800'
                          }`}
                        >
                          <Code2 className="h-3 w-3" aria-hidden="true" />
                          <span>Source</span>
                        </button>
                      </>
                    ) : (
                      <>
                        {activeKind === 'json' && (
                          <button
                            type="button"
                            onClick={() => setStageMode('formatted')}
                            className={`rounded px-2 py-1 text-[11px] font-medium ${
                              stageMode === 'formatted'
                                ? 'bg-amber-600 text-white'
                                : 'text-slate-300 hover:bg-slate-800'
                            }`}
                          >
                            Formatted JSON
                          </button>
                        )}
                        {isImagePath(activeBuild.entryPath) && (
                          <button
                            type="button"
                            onClick={() => setStageMode('preview')}
                            className={`rounded px-2 py-1 text-[11px] font-medium ${
                              stageMode === 'preview'
                                ? 'bg-emerald-600 text-white'
                                : 'text-slate-300 hover:bg-slate-800'
                            }`}
                          >
                            Visual
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setStageMode('code')}
                          className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium ${
                            stageMode === 'code'
                              ? 'bg-slate-700 text-white'
                              : 'text-slate-300 hover:bg-slate-800'
                          }`}
                        >
                          <Code2 className="h-3 w-3" aria-hidden="true" />
                          <span>{activeKind === 'json' ? 'Raw' : 'Code'}</span>
                        </button>

                        {(!isImagePath(activeBuild.entryPath) || activeKind === 'svg') && (
                          <button
                            type="button"
                            onClick={() => void handleRunCurrentFile()}
                            className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-[11px] font-semibold ${
                              stageMode === 'sandbox' || (activeKind === 'svg' && stageMode === 'preview')
                                ? 'bg-emerald-600 text-white'
                                : 'bg-emerald-700/80 text-white hover:bg-emerald-600'
                            }`}
                          >
                            <Terminal className="h-3 w-3" aria-hidden="true" />
                            <span>{runButtonLabel(activeBuild.entryPath, activeKind)}</span>
                          </button>
                        )}
                      </>
                    )}

                    {fileData && !fileData.isBinary && (
                      <>
                        <button
                          type="button"
                          onClick={() => void copyText('code-copy', displayedCodeText)}
                          className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-800 hover:text-white"
                        >
                          {copiedId === 'code-copy' ? (
                            <Check className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                          ) : (
                            <Copy className="h-3 w-3" aria-hidden="true" />
                          )}
                          <span>{copiedId === 'code-copy' ? 'Copied' : 'Copy'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={downloadCurrentFile}
                          className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-800 hover:text-white"
                          title="Download file"
                        >
                          <Download className="h-3 w-3" aria-hidden="true" />
                          <span className="hidden sm:inline">Save</span>
                        </button>
                      </>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        if (stageMode === 'preview') {
                          setIframeKey((k) => k + 1);
                        } else if (stageMode === 'sandbox') {
                          void handleRunCurrentFile();
                        } else {
                          void loadActiveFileContent(false);
                        }
                      }}
                      title="Reload"
                      className="rounded px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-800 hover:text-white"
                    >
                      Reload
                    </button>

                    <button
                      type="button"
                      onClick={() => void toggleFullscreen()}
                      title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
                      className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-800 hover:text-white"
                    >
                      {isFullscreen ? (
                        <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>{isFullscreen ? 'Exit' : 'Fullscreen'}</span>
                    </button>
                  </div>
                </div>

                {/* Stage Content */}
                {activeKind === 'html' && stageMode === 'preview' ? (
                  <iframe
                    key={`${activeBuild.id}-${activeBuild.entryPath}-${iframeKey}`}
                    src={activeBuild.previewUrl}
                    title={`${activeBuild.name} built preview`}
                    sandbox="allow-scripts allow-forms allow-pointer-lock allow-modals allow-popups allow-downloads"
                    className={isFullscreen ? 'h-full w-full flex-1 bg-white' : 'h-[460px] w-full bg-white'}
                  />
                ) : isImagePath(activeBuild.entryPath) && stageMode === 'preview' ? (
                  <div className="flex h-[440px] items-center justify-center bg-slate-950 p-6">
                    <img
                      src={activeBuild.previewUrl}
                      alt={activeBuild.entryPath}
                      className="max-h-full max-w-full rounded border border-slate-800 bg-white/5 object-contain"
                    />
                  </div>
                ) : stageMode === 'sandbox' && activeKind === 'css' && sandboxSrcDoc ? (
                  <iframe
                    key={`css-${sandboxRunId}`}
                    srcDoc={sandboxSrcDoc}
                    title="CSS Live Testbed"
                    sandbox="allow-scripts"
                    className={isFullscreen ? 'h-full w-full flex-1 bg-white' : 'h-[460px] w-full bg-white'}
                  />
                ) : stageMode === 'sandbox' && activeKind === 'markdown' ? (
                  <div
                    className={`overflow-y-auto bg-white p-6 text-slate-900 ${
                      isFullscreen ? 'flex-1' : 'h-[460px]'
                    }`}
                  >
                    <article className="mx-auto max-w-3xl space-y-3">
                      {markdownBlocks.map((block, i) => {
                        if (block.type === 'h1') {
                          return (
                            <h1 key={i} className="border-b border-slate-200 pb-2 text-xl font-bold">
                              {block.text}
                            </h1>
                          );
                        }
                        if (block.type === 'h2') {
                          return (
                            <h2 key={i} className="pt-2 text-base font-bold text-slate-900">
                              {block.text}
                            </h2>
                          );
                        }
                        if (block.type === 'h3') {
                          return (
                            <h3 key={i} className="pt-1 text-sm font-semibold text-slate-800">
                              {block.text}
                            </h3>
                          );
                        }
                        if (block.type === 'hr') {
                          return <hr key={i} className="my-3 border-slate-200" />;
                        }
                        if (block.type === 'quote') {
                          return (
                            <blockquote
                              key={i}
                              className="border-l-4 border-slate-300 bg-slate-50 px-3 py-2 text-xs text-slate-700"
                            >
                              {block.text}
                            </blockquote>
                          );
                        }
                        if (block.type === 'code') {
                          return (
                            <pre
                              key={i}
                              className="overflow-x-auto rounded-lg bg-slate-950 p-3 font-mono text-xs text-slate-100"
                            >
                              {block.text}
                            </pre>
                          );
                        }
                        if (block.type === 'li') {
                          return (
                            <div key={i} className="flex gap-2 pl-2 text-xs leading-relaxed text-slate-700">
                              <span className="text-slate-400">•</span>
                              <span>{block.text}</span>
                            </div>
                          );
                        }
                        return (
                          <p key={i} className="text-xs leading-relaxed text-slate-700">
                            {block.text}
                          </p>
                        );
                      })}
                    </article>
                  </div>
                ) : stageMode === 'sandbox' ? (
                  <div
                    className={`flex flex-col bg-slate-950 ${
                      isFullscreen ? 'flex-1' : 'h-[460px]'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/60 px-3.5 py-2 text-[11px] text-slate-400">
                      <span>
                        {REMOTE_RUNNABLE_EXTS.has(activeExt)
                          ? `Remote Sandbox (${languageBadge(activeBuild.entryPath)}${remoteMeta ? ` · ${remoteMeta.compiler} · exit ${remoteMeta.exitCode} · ${remoteMeta.durationMs}ms` : ''})`
                          : activeKind === 'json'
                            ? 'Interactive JSON Sandbox Runner (data bound to parsed JSON)'
                            : activeKind === 'ts' || activeKind === 'js'
                              ? 'Multi-File Isolated Browser Sandbox (esbuild + repo imports)'
                              : `File Runner (${languageBadge(activeBuild.entryPath)})`}
                      </span>
                      <div className="flex items-center gap-2">
                        {sandboxRunning && (
                          <span className="inline-flex items-center gap-1 text-emerald-400">
                            <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                            Running
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleRunCurrentFile()}
                          disabled={sandboxRunning}
                          className="rounded bg-emerald-700 px-2 py-0.5 font-semibold text-white hover:bg-emerald-600 disabled:opacity-50"
                        >
                          Re-Run
                        </button>
                        <button
                          type="button"
                          onClick={() => setConsoleLines([])}
                          className="rounded px-2 py-0.5 text-slate-300 hover:bg-slate-800"
                        >
                          Clear
                        </button>
                      </div>
                    </div>

                    {/* Interactive JSON expression bar */}
                    {activeKind === 'json' && (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          void handleRunCurrentFile(jsonQueryExpr);
                        }}
                        className="flex items-center gap-2 border-b border-slate-800 bg-slate-900/40 px-3.5 py-2"
                      >
                        <span className="font-mono text-[11px] text-amber-300 shrink-0">
                          data =&gt;
                        </span>
                        <input
                          type="text"
                          value={jsonQueryExpr}
                          onChange={(e) => setJsonQueryExpr(e.target.value)}
                          placeholder="e.g. data, Object.keys(data), data.slice(0, 5)"
                          aria-label="JSON expression to evaluate"
                          className="h-7 flex-1 rounded border border-slate-700 bg-slate-950 px-2.5 font-mono text-xs text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
                        />
                        <button
                          type="submit"
                          className="h-7 rounded bg-amber-600 px-3 text-[11px] font-semibold text-white hover:bg-amber-500 whitespace-nowrap"
                        >
                          Eval JSON
                        </button>
                      </form>
                    )}

                    {/* Optional stdin bar for C++/C/Rust/Python/Go/Java */}
                    {REMOTE_RUNNABLE_EXTS.has(activeExt) && (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          void handleRunCurrentFile();
                        }}
                        className="flex items-center gap-2 border-b border-slate-800 bg-slate-900/40 px-3.5 py-2"
                      >
                        <span className="font-mono text-[11px] text-slate-400 shrink-0">
                          stdin:
                        </span>
                        <input
                          type="text"
                          value={remoteStdin}
                          onChange={(e) => setRemoteStdin(e.target.value)}
                          placeholder="Optional standard input (lines for cin/scanf/input)..."
                          aria-label="Program standard input"
                          className="h-7 flex-1 rounded border border-slate-700 bg-slate-950 px-2.5 font-mono text-xs text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                        />
                        <button
                          type="submit"
                          disabled={sandboxRunning}
                          className="h-7 rounded bg-emerald-600 px-3 text-[11px] font-semibold text-white hover:bg-emerald-500 disabled:opacity-50 whitespace-nowrap"
                        >
                          Run with stdin
                        </button>
                      </form>
                    )}

                    <div className="flex-1 overflow-y-auto p-3.5 font-mono text-xs leading-relaxed">
                      {consoleLines.length === 0 ? (
                        <div className="text-slate-500">
                          Click &ldquo;{runButtonLabel(activeBuild.entryPath, activeKind)}&rdquo; to
                          execute this file and inspect live output.
                        </div>
                      ) : (
                        consoleLines.map((line) => (
                          <div
                            key={line.id}
                            className={`whitespace-pre-wrap break-words border-b border-slate-900 py-1.5 ${
                              line.level === 'error'
                                ? 'text-red-400'
                                : line.level === 'warn'
                                  ? 'text-amber-300'
                                  : line.level === 'info'
                                    ? 'text-sky-300'
                                    : line.level === 'system'
                                      ? 'text-emerald-400'
                                      : 'text-slate-100'
                            }`}
                          >
                            <span className="mr-2 select-none text-[10px] uppercase text-slate-500">
                              [{line.level}]
                            </span>
                            {line.text}
                          </div>
                        ))
                      )}
                    </div>

                    {sandboxSrcDoc && (
                      <iframe
                        ref={sandboxIframeRef}
                        key={`sandbox-${sandboxRunId}`}
                        srcDoc={sandboxSrcDoc}
                        title="Isolated Execution Sandbox Frame"
                        sandbox="allow-scripts"
                        className="hidden"
                      />
                    )}
                  </div>
                ) : loadingFile ? (
                  <div className="flex h-[440px] items-center justify-center gap-2 bg-slate-950 text-xs text-slate-400">
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span>Loading {activeBuild.entryPath}...</span>
                  </div>
                ) : fileError ? (
                  <div className="flex h-[440px] flex-col items-center justify-center gap-2 bg-slate-950 px-6 text-center text-xs text-red-400">
                    <AlertTriangle className="h-5 w-5" aria-hidden="true" />
                    <p>{fileError}</p>
                    <button
                      type="button"
                      onClick={() => void loadActiveFileContent(false)}
                      className="mt-1 rounded bg-slate-800 px-3 py-1.5 text-slate-200 hover:bg-slate-700"
                    >
                      Retry
                    </button>
                  </div>
                ) : fileData?.isBinary ? (
                  <div className="flex h-[440px] flex-col items-center justify-center gap-2 bg-slate-950 px-6 text-center text-xs text-slate-400">
                    <FileText className="h-6 w-6 text-slate-500" aria-hidden="true" />
                    <p>
                      Binary file ({formatByteSize(fileData.size)}). Use the CDN or raw links below
                      to open or download it directly.
                    </p>
                  </div>
                ) : (
                  <div
                    className={`flex flex-col bg-slate-950 ${
                      isFullscreen ? 'flex-1 min-h-0' : 'h-[460px]'
                    }`}
                  >
                    {activeKind === 'json' && fileData && (
                      <div className="flex items-center justify-between border-b border-slate-800 bg-slate-900/50 px-3.5 py-1.5 text-[11px]">
                        {fileData.jsonError ? (
                          <span className="text-amber-300">
                            JSON parse warning: {fileData.jsonError}
                          </span>
                        ) : (
                          <span className="text-emerald-400">Valid JSON · Pretty-formatted</span>
                        )}
                      </div>
                    )}

                    {codeSymbols.length > 0 && (
                      <div className="flex items-center gap-2 overflow-x-auto border-b border-slate-800 bg-slate-900/40 px-3 py-1.5 text-[10px]">
                        <span className="shrink-0 font-semibold uppercase tracking-wider text-slate-500">
                          Symbols:
                        </span>
                        {codeSymbols.map((sym, idx) => (
                          <span
                            key={`${sym.line}-${sym.label}`}
                            className="shrink-0 font-mono text-slate-300"
                            title={`Line ${sym.line}`}
                          >
                            {idx > 0 && <span aria-hidden="true" className="mr-2 text-slate-600">·</span>}
                            {sym.label} <span className="text-slate-500">:{sym.line}</span>
                          </span>
                        ))}
                      </div>
                    )}

                    {fileData?.truncated && (
                      <div className="border-b border-slate-800 bg-amber-950/50 px-3.5 py-1.5 text-[11px] text-amber-300">
                        Large file preview truncated to 1.5 MB ({formatByteSize(fileData.size)} total).
                      </div>
                    )}

                    <div className="flex-1 overflow-auto font-mono text-xs leading-5 text-slate-100">
                      <table className="w-full border-collapse">
                        <tbody>
                          {codeLines.map((lineText, idx) => (
                            <tr key={idx} className="hover:bg-slate-900/70">
                              <td className="w-12 select-none border-r border-slate-800/80 px-2.5 py-0.5 text-right text-[11px] text-slate-500 tabular-nums align-top">
                                {idx + 1}
                              </td>
                              <td className="whitespace-pre px-3.5 py-0.5 align-top">
                                {lineText || ' '}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>

              {/* Built Mirror Links */}
              <div>
                <div className="mb-2.5 flex items-baseline justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                    Built Links &amp; CDN Mirrors ({activeBuild.entryPath})
                  </h3>
                  <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                    {activeBuild.mirrors.length} links
                  </span>
                </div>

                <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
                  {activeBuild.mirrors.map((mirror) => {
                    const isLocal = mirror.url.startsWith('/');
                    const displayUrl = isLocal
                      ? `${window.location.origin}${mirror.url}`
                      : mirror.url;
                    const isCopied = copiedId === mirror.id;
                    return (
                      <div
                        key={mirror.id}
                        className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 hover:bg-slate-50/80"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                            <span>{mirror.label}</span>
                            <span className="font-mono text-[10px] font-normal text-slate-400">
                              · {mirror.host}
                            </span>
                          </div>
                          <div className="mt-0.5 truncate font-mono text-[11px] text-slate-500">
                            {displayUrl}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => void copyUrl(mirror.id, mirror.url)}
                            className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                          >
                            {isCopied ? (
                              <>
                                <Check className="h-3 w-3 text-emerald-600" aria-hidden="true" />
                                <span>Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy className="h-3 w-3" aria-hidden="true" />
                                <span>Copy</span>
                              </>
                            )}
                          </button>

                          {!isLocal && onOpenInProxyBrowser && (
                            <button
                              type="button"
                              onClick={() => onOpenInProxyBrowser(mirror.url)}
                              className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                            >
                              <Globe className="h-3 w-3" aria-hidden="true" />
                              <span>Proxy</span>
                            </button>
                          )}

                          <a
                            href={mirror.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                            aria-label={`Open ${mirror.label}`}
                          >
                            <ExternalLink className="h-3 w-3" aria-hidden="true" />
                          </a>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
