import type { ProxyTransport } from '@mercuryworkshop/proxy-transports';
import type { Controller, Frame } from '@mercuryworkshop/scramjet-controller';
import type { HttpCachePlugin, ManagedPlugin } from '@mercuryworkshop/scramjet-utils';
import type { ProxySearchEngine, ProxyTransportKind } from '../types';

interface ScramjetGlobal {
  defaultConfig?: Record<string, unknown>;
  defaultConfigDev?: Record<string, unknown>;
}

interface ScramjetControllerGlobal {
  Controller: typeof Controller;
  config: {
    prefix: string;
    scramjetPath: string;
    injectPath: string;
    wasmPath: string;
    virtualWasmPath?: string;
  };
}

interface ScramjetUtilsGlobal {
  HttpCachePlugin: new () => HttpCachePlugin;
  UrlWatcherPlugin: new (onUrlChange: (url: string) => void) => ManagedPlugin;
  CatchEscapedLinksPlugin: new (toLocation: (url: URL) => string | URL) => ManagedPlugin;
}

interface LibcurlGlobal {
  LibcurlClient: new (opts: { wisp: string }) => ProxyTransport;
}

interface EpoxyGlobal {
  EpoxyClient: new (opts: { wisp: string }) => ProxyTransport;
}

declare global {
  interface Window {
    $scramjet?: ScramjetGlobal;
    $scramjetController?: ScramjetControllerGlobal;
    $scramjetUtils?: ScramjetUtilsGlobal;
    LibcurlTransport?: LibcurlGlobal;
    EpoxyTransport?: EpoxyGlobal;
  }
}

export interface ScramjetSession {
  controller: Controller;
  cachePlugin: HttpCachePlugin;
  wispUrl: string;
  transportKind: ProxyTransportKind;
  createFrameWithPlugins: (
    iframe: HTMLIFrameElement,
    onUrlChange: (nextUrl: string) => void,
  ) => Frame;
  switchTransport: (kind: ProxyTransportKind, wispUrl: string) => Promise<void>;
  bustCache: () => Promise<boolean>;
}

const loadedScripts = new Map<string, Promise<void>>();
let activeInitPromise: Promise<ScramjetSession> | null = null;
let cachedSession: ScramjetSession | null = null;

function loadScriptOnce(src: string): Promise<void> {
  const existing = loadedScripts.get(src);
  if (existing) return existing;

  const promise = new Promise<void>((resolve, reject) => {
    const already = document.querySelector(`script[src="${src}"]`);
    if (already) {
      resolve();
      return;
    }
    const script = document.createElement('script');
    script.src = src;
    script.async = false;
    script.onload = () => resolve();
    script.onerror = () => {
      loadedScripts.delete(src);
      reject(new Error(`Failed to load runtime script: ${src}`));
    };
    document.head.appendChild(script);
  });

  loadedScripts.set(src, promise);
  return promise;
}

export function getDefaultWispUrl(): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/wisp/`;
}

export function normalizeWispEndpoint(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return getDefaultWispUrl();
  const withScheme =
    trimmed.startsWith('ws://') || trimmed.startsWith('wss://')
      ? trimmed
      : `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${trimmed}`;
  const parsed = new URL(withScheme);
  if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') {
    throw new Error('Wisp endpoint must use ws:// or wss://');
  }
  if (!parsed.pathname || parsed.pathname === '') {
    parsed.pathname = '/';
  }
  if (!parsed.pathname.endsWith('/')) {
    parsed.pathname = `${parsed.pathname}/`;
  }
  return parsed.toString();
}

export function normalizeBrowserInput(raw: string, engine: ProxySearchEngine): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';

  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith('javascript:') ||
    lower.startsWith('data:') ||
    lower.startsWith('vbscript:')
  ) {
    throw new Error('Blocked unsafe URL scheme. Use http://, https://, or a search query.');
  }

  if (/^https?:\/\//i.test(trimmed)) {
    const parsed = new URL(trimmed);
    return parsed.toString();
  }

  // Treat bare hostnames/paths without spaces as URLs
  if (!/\s/.test(trimmed) && /^[a-z0-9-]+(\.[a-z0-9-]+)+(:[0-9]+)?(\/.*)?$/i.test(trimmed)) {
    const parsed = new URL(`https://${trimmed}`);
    return parsed.toString();
  }

  const encoded = encodeURIComponent(trimmed);
  switch (engine) {
    case 'google':
      return `https://www.google.com/search?q=${encoded}`;
    case 'startpage':
      return `https://www.startpage.com/do/search?query=${encoded}`;
    case 'bing':
      return `https://www.bing.com/search?q=${encoded}`;
    case 'duckduckgo':
    default:
      return `https://duckduckgo.com/?q=${encoded}`;
  }
}

async function createTransportInstance(
  kind: ProxyTransportKind,
  wispUrl: string,
): Promise<ProxyTransport> {
  if (kind === 'epoxy') {
    await loadScriptOnce('/transports/epoxy/index.js');
    const EpoxyCtor = window.EpoxyTransport?.EpoxyClient;
    if (!EpoxyCtor) {
      throw new Error('Epoxy transport client failed to initialize.');
    }
    return new EpoxyCtor({ wisp: wispUrl });
  }

  await loadScriptOnce('/transports/libcurl/index.js');
  const LibcurlCtor = window.LibcurlTransport?.LibcurlClient;
  if (!LibcurlCtor) {
    throw new Error('Libcurl transport client failed to initialize.');
  }
  return new LibcurlCtor({ wisp: wispUrl });
}

async function registerProxyServiceWorker(): Promise<ServiceWorker> {
  if (!('serviceWorker' in navigator)) {
    throw new Error(
      'Service Workers are unavailable in this browser context. Try opening the app in a standard browser tab.',
    );
  }

  const registration = await navigator.serviceWorker.register('/sw.js', {
    scope: '/',
    type: 'classic',
    updateViaCache: 'none',
  });

  if (navigator.serviceWorker.controller) {
    return navigator.serviceWorker.controller;
  }

  const targetSw = registration.active ?? registration.installing ?? registration.waiting;
  if (targetSw && targetSw.state !== 'activated') {
    await Promise.race([
      new Promise<void>((resolve) => {
        const onStateChange = () => {
          if (targetSw.state === 'activated') {
            targetSw.removeEventListener('statechange', onStateChange);
            resolve();
          }
        };
        targetSw.addEventListener('statechange', onStateChange);
      }),
      new Promise<void>((resolve) => setTimeout(resolve, 6000)),
    ]);
  }

  await Promise.race([
    navigator.serviceWorker.ready,
    new Promise<void>((resolve) => setTimeout(resolve, 5000)),
  ]);

  const activeSw =
    navigator.serviceWorker.controller ??
    registration.active ??
    registration.installing ??
    registration.waiting;

  if (!activeSw) {
    throw new Error('Scramjet Service Worker could not activate.');
  }

  return activeSw;
}

export async function initializeScramjetSession(options: {
  transportKind: ProxyTransportKind;
  wispUrl: string;
  onStatus?: (message: string) => void;
}): Promise<ScramjetSession> {
  if (cachedSession) {
    if (
      cachedSession.transportKind !== options.transportKind ||
      cachedSession.wispUrl !== options.wispUrl
    ) {
      await cachedSession.switchTransport(options.transportKind, options.wispUrl);
    }
    return cachedSession;
  }

  if (activeInitPromise) {
    return activeInitPromise;
  }

  activeInitPromise = (async () => {
    try {
      options.onStatus?.('Loading Scramjet engine & transport modules...');
      await loadScriptOnce('/scram/scramjet.js');
      await loadScriptOnce('/controller/controller.api.js');
      await loadScriptOnce('/scramjet-utils/scramjet-utils.js');

      options.onStatus?.('Activating Service Worker router...');
      const sw = await registerProxyServiceWorker();

      const ctrlGlobal = window.$scramjetController;
      const utilsGlobal = window.$scramjetUtils;
      if (!ctrlGlobal || !utilsGlobal) {
        throw new Error('Scramjet controller bundles did not load properly.');
      }

      ctrlGlobal.config.prefix = '/~/sj/';
      ctrlGlobal.config.scramjetPath = '/scram/scramjet.js';
      ctrlGlobal.config.wasmPath = '/scram/scramjet.wasm';
      ctrlGlobal.config.injectPath = '/controller/controller.inject.js';

      options.onStatus?.(`Connecting ${options.transportKind} transport to Wisp relay...`);
      let currentKind = options.transportKind;
      let currentWisp = options.wispUrl;
      const transport = await createTransportInstance(currentKind, currentWisp);

      const controller = new ctrlGlobal.Controller({
        serviceworker: sw,
        transport,
      });

      options.onStatus?.('Initializing WebAssembly URL rewriter...');
      await controller.wait();

      const cachePlugin = new utilsGlobal.HttpCachePlugin();

      const session: ScramjetSession = {
        controller,
        cachePlugin,
        get transportKind() {
          return currentKind;
        },
        get wispUrl() {
          return currentWisp;
        },
        createFrameWithPlugins(iframe, onUrlChange) {
          const urlWatcher = new utilsGlobal.UrlWatcherPlugin((nextUrl) => {
            onUrlChange(nextUrl);
          });
          const catchEscapedLinks = new utilsGlobal.CatchEscapedLinksPlugin(
            (escapedUrl) =>
              new URL(`/?secretGoto=${encodeURIComponent(escapedUrl.href)}`, window.location.origin),
          );
          return controller.createFrame(iframe, {
            plugins: [cachePlugin, urlWatcher, catchEscapedLinks],
          });
        },
        async switchTransport(nextKind, nextWisp) {
          const nextTransport = await createTransportInstance(nextKind, nextWisp);
          controller.setTransport(nextTransport);
          currentKind = nextKind;
          currentWisp = nextWisp;
        },
        async bustCache() {
          return await cachePlugin.bust();
        },
      };

      cachedSession = session;
      return session;
    } catch (err) {
      activeInitPromise = null;
      throw err;
    }
  })();

  return activeInitPromise;
}

export function resetScramjetSessionCache(): void {
  cachedSession = null;
  activeInitPromise = null;
}
