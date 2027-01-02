import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { listPrecacheFiles, serviceWorkerSource } from "./serviceWorker";

const template = readFileSync(join(import.meta.dirname, "service-worker.js"), "utf8");

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function build(files: Record<string, string>): string {
  const folder = mkdtempSync(join(tmpdir(), "service-worker-"));
  folders.push(folder);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(folder, path, ".."), { recursive: true });
    writeFileSync(join(folder, path), content);
  }
  return folder;
}

describe("listPrecacheFiles", () => {
  it("lists the shell and its assets but not guides, pdf.js resources, source maps or the worker", () => {
    const folder = build({
      "index.html": "<html>",
      "sw.js": "worker",
      "manifest.webmanifest": "{}",
      "assets/index-abc.js": "js",
      "assets/scale-light-abc.mp4": "video",
      "assets/scale-light-hash.jpg": "poster",
      "assets/required-hash.jpg": "shell image",
      "assets/guide/measure-dark.mp4": "video",
      "assets/index-abc.js.map": "map",
      "pdfjs/1.0.0/wasm/a.wasm": "wasm",
      "guide/index.html": "page",
      "guide/assets/site-abc.js": "js",
      "sitemap.xml": "<urlset>",
    });
    expect(
      listPrecacheFiles(folder, new Set(["assets/scale-light-hash.jpg"])).map(({ path }) => path),
    ).toEqual([
      "assets/index-abc.js",
      "assets/required-hash.jpg",
      "index.html",
      "manifest.webmanifest",
    ]);
  });
});

describe("serviceWorkerSource", () => {
  const files = [
    { path: "assets/a.js", hash: "1" },
    { path: "index.html", hash: "2" },
  ];

  it("injects the precache list, the version and the pdf.js prefix", () => {
    const source = serviceWorkerSource(template, files, "pdfjs/1.0.0/");
    expect(source).toContain('"assets/a.js"');
    expect(source).toContain('"index.html"');
    expect(source).toContain('PDFJS_PREFIX = "pdfjs/1.0.0/"');
    expect(source).not.toContain("__VERSION__");
    expect(source).not.toContain("/*PRECACHE_FILES*/");
  });

  it("isolates changes to files, worker code and the PDF.js resource prefix", () => {
    const version = (list: typeof files, worker = template, prefix = "p/") =>
      /VERSION = "(\w+)"/.exec(serviceWorkerSource(worker, list, prefix))?.[1];
    expect(version(files)).not.toBe(version(files, template + "\n// updated"));
    expect(version(files)).not.toBe(version(files, template, "other/"));
    expect(version(files)).toBe(version([...files]));
    expect(version(files)).not.toBe(version([files[0]!, { path: "index.html", hash: "3" }]));
  });
});

describe("service worker installation", () => {
  const scope = "https://example.test/planispan/";
  const asset = new URL("assets/a.js", scope);
  const integrity = "sha256-ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0="; // SHA-256 of "abc"

  function worker(supportsIntegrity = true) {
    const files = listPrecacheFiles(build({ "assets/a.js": "abc", "index.html": "<html>" }));
    const source = serviceWorkerSource(template, files, "pdfjs/1/");
    const request = vi
      .fn<typeof fetch>()
      .mockImplementation(async (url) =>
        String(url) === asset.href
          ? new Response("abc", { headers: { "Content-Type": "text/javascript; charset=utf-8" } })
          : new Response("<html>"),
      );
    const put = vi.fn();
    type Install = (event: { waitUntil: (promise: Promise<void>) => void }) => void;
    let install!: Install;
    runInNewContext(source, {
      URL,
      Request: supportsIntegrity ? Request : class {},
      fetch: request,
      caches: { open: async () => ({ put }) },
      self: {
        registration: { scope },
        addEventListener(name: string, listener: Install) {
          if (name === "install") install = listener;
        },
      },
    });
    const start = () => new Promise<void>((resolve) => install({ waitUntil: resolve }));
    return { start, request, put };
  }

  it("reuses only integrity-checked assets and always reloads the shell", async () => {
    const { start, request, put } = worker();
    await start();
    expect(request).toHaveBeenCalledWith(asset, {
      cache: "force-cache",
      integrity,
      priority: "low",
    });
    expect(request).toHaveBeenCalledWith(new URL("index.html", scope), { cache: "reload" });
    expect(put).toHaveBeenCalledTimes(3); // One asset, the shell and its scope alias.
  });

  it("recovers from a stale HTTP cache entry with one fresh, checked fetch", async () => {
    const { start, request, put } = worker();
    request.mockRejectedValueOnce(new TypeError("integrity mismatch"));
    await start();
    expect(request).toHaveBeenCalledWith(asset, { cache: "reload", integrity, priority: "low" });
    expect(request).toHaveBeenCalledTimes(3);
    expect(put).toHaveBeenCalledTimes(3);
  });

  it.each([
    { status: 404, headers: { "Content-Type": "text/javascript" } },
    { status: 206, headers: { "Content-Type": "text/javascript" } },
    { status: 200, headers: { "Content-Type": "text/javascript", Vary: "*" } },
    { status: 200, headers: { "Content-Type": "text/html" } },
  ])("retries unusable HTTP cache hits with valid bytes: %o", async (init) => {
    const { start, request, put } = worker();
    request.mockResolvedValueOnce(new Response("abc", init));
    await start();
    expect(request).toHaveBeenCalledWith(asset, { cache: "reload", integrity, priority: "low" });
    expect(put).toHaveBeenCalledTimes(3);
  });

  it("never writes if the fresh asset also fails integrity", async () => {
    const { start, request, put } = worker();
    request.mockImplementation(async (url) => {
      if (String(url) === asset.href) throw new TypeError("integrity mismatch");
      return new Response("<html>");
    });
    await expect(start()).rejects.toThrow("integrity mismatch");
    expect(request).toHaveBeenCalledWith(asset, {
      cache: "force-cache",
      integrity,
      priority: "low",
    });
    expect(request).toHaveBeenCalledWith(asset, { cache: "reload", integrity, priority: "low" });
    expect(request).toHaveBeenCalledTimes(3);
    expect(put).not.toHaveBeenCalled();
  });

  it("bypasses the HTTP cache in browsers without request integrity", async () => {
    const { start, request } = worker(false);
    await start();
    expect(request).toHaveBeenCalledWith(asset, { cache: "reload" });
  });
});

describe("service worker activation", () => {
  it.each([
    ["removes the caches of other versions", null, true],
    ["keeps the precache of a version that is still installing", {}, false],
  ])("%s", async (_name, installing, removed) => {
    const scope = "https://example.test/planispan/";
    const files = listPrecacheFiles(build({ "index.html": "<html>" }));
    const source = serviceWorkerSource(template, files, "pdfjs/1/");
    const version = /VERSION = "(\w+)"/.exec(source)![1];
    const own = [
      `planispan-precache-${version}`,
      `planispan-runtime-${version}`,
      "planispan-pdfjs",
    ];
    const names = new Set([...own, "planispan-precache-other", "unrelated"]);
    type Activate = (event: { waitUntil: (promise: Promise<void>) => void }) => void;
    let activate!: Activate;
    runInNewContext(source, {
      URL,
      Request,
      caches: {
        keys: async () => [...names],
        delete: async (name: string) => names.delete(name),
        open: async () => ({ keys: async () => [] }),
      },
      self: {
        registration: { scope, installing },
        addEventListener(name: string, listener: Activate) {
          if (name === "activate") activate = listener;
        },
      },
    });
    await new Promise<void>((resolve) => activate({ waitUntil: resolve }));
    expect(names.has("planispan-precache-other")).toBe(!removed);
    expect([...own, "unrelated"].every((name) => names.has(name))).toBe(true);
  });
});

describe("service worker fetch", () => {
  it("uses only the appropriate versioned cache for offline resources", async () => {
    const scope = "https://example.test/planispan/";
    const files = listPrecacheFiles(build({ "assets/a.js": "abc", "index.html": "<html>" }));
    const source = serviceWorkerSource(template, files, "pdfjs/1/");
    const version = /VERSION = "(\w+)"/.exec(source)![1];
    const precache = `planispan-precache-${version}`;
    const runtime = `planispan-runtime-${version}`;
    const stored = new Map([
      ["assets/a.js", precache],
      ["assets/guide.mp4", runtime],
      ["pdfjs/1/wasm/a.wasm", "planispan-pdfjs"],
    ]);
    const reads: string[] = [];
    const match = async (url: string, { cacheName }: { cacheName: string }) => {
      reads.push(cacheName);
      if (cacheName === stored.get(url.slice(scope.length))) return new Response(url);
    };
    type Fetch = (event: {
      request: Request;
      respondWith: (response: Promise<Response>) => void;
    }) => void;
    let handle!: Fetch;
    runInNewContext(source, {
      URL,
      Request,
      caches: {
        match,
        open: async (cacheName: string) => ({ match: (url: string) => match(url, { cacheName }) }),
      },
      self: {
        location: new URL(scope),
        registration: { scope },
        addEventListener(name: string, listener: Fetch) {
          if (name === "fetch") handle = listener;
        },
      },
    });
    for (const [path, cacheName] of stored) {
      reads.length = 0;
      const request = new Request(new URL(path, scope));
      const response = await new Promise<Response>((resolve) =>
        handle({ request, respondWith: resolve }),
      );
      expect(await response.text()).toBe(request.url);
      expect(reads).toEqual([cacheName]);
    }
  });
});

describe("static pages in guide/", () => {
  const scope = "https://example.test/planispan/";
  type Listener = (event: object) => void;

  function worker(urls: string[]) {
    const listeners = new Map<string, Listener>();
    const skipWaiting = vi.fn(async () => undefined);
    const windows = urls.map((url, id) => ({ type: "window", id, url, postMessage: vi.fn() }));
    const self = {
      location: new URL("sw.js", scope),
      registration: { scope },
      clients: { matchAll: async () => windows },
      skipWaiting,
      addEventListener: (name: string, listener: Listener) => listeners.set(name, listener),
    };
    runInNewContext(serviceWorkerSource(template, [], "pdfjs/1/"), {
      URL,
      Request,
      fetch: async () => new Response("network"),
      caches: { match: async () => undefined },
      setTimeout,
      clearTimeout,
      self,
    });
    return { listeners, skipWaiting, windows };
  }

  it("leaves them to the network, so the app never opens under their address", () => {
    const { listeners } = worker([]);
    const respondWith = vi.fn();
    const visit = (path: string) =>
      listeners.get("fetch")!({
        request: { method: "GET", mode: "navigate", url: scope + path, headers: new Headers() },
        respondWith,
      });
    visit("guide/pdf-scale/");
    expect(respondWith).not.toHaveBeenCalled();
    visit("?sample=1");
    expect(respondWith).toHaveBeenCalledOnce();
  });

  it.each([
    ["does not count an open guide as another app window", "guide/", 1],
    ["still waits for another app window", "", 0],
  ])("%s", async (_name, path, updates) => {
    const { listeners, skipWaiting, windows } = worker([scope, scope + path]);
    await new Promise<void>((resolve) =>
      listeners.get("message")!({
        data: "planispan:update",
        source: windows[0],
        waitUntil: (work: Promise<void>) => void work.then(resolve),
      }),
    );
    expect(skipWaiting).toHaveBeenCalledTimes(updates);
  });
});
