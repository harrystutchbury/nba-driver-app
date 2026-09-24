// Minimal runtime stand-in for the parts of the Obsidian API the index and review touch.

type Handler = (...args: unknown[]) => void;

export class Events {
  private handlers = new Map<string, Handler[]>();
  on(name: string, fn: Handler) {
    this.handlers.set(name, [...(this.handlers.get(name) ?? []), fn]);
    return { name, fn };
  }
  trigger(name: string, ...args: unknown[]) {
    for (const h of this.handlers.get(name) ?? []) h(...args);
  }
}

export class TFile {
  constructor(public path: string) {}
  get basename() {
    return this.path.split("/").pop()!.replace(/\.md$/, "");
  }
  extension = "md";
}

export const normalizePath = (p: string) => p.replace(/\/+/g, "/").replace(/^\/|\/$/g, "");
export const debounce = (fn: () => void) => fn;
export class Notice {
  constructor(public message: string) {}
}

function frontmatter(text: string): Record<string, string> | undefined {
  const m = /^---\n([\s\S]*?)\n---/.exec(text);
  if (!m) return undefined;
  return Object.fromEntries(m[1].split("\n").map((l) => [l.split(":")[0].trim(), l.slice(l.indexOf(":") + 1).trim()]));
}

export function fakeApp(files: Record<string, string>) {
  const fs = new Map(Object.entries(files));
  const vault = {
    getMarkdownFiles: () => Array.from(fs.keys()).map((p) => new TFile(p)),
    cachedRead: async (f: TFile) => fs.get(f.path)!,
    read: async (f: TFile) => fs.get(f.path)!,
    modify: async (f: TFile, d: string) => void fs.set(f.path, d),
    create: async (p: string, d: string) => (fs.set(p, d), new TFile(p)),
    createFolder: async () => {},
    process: async (f: TFile, fn: (d: string) => string) => void fs.set(f.path, fn(fs.get(f.path)!)),
    getAbstractFileByPath: (p: string) => (fs.has(p) ? new TFile(p) : null),
  };
  const metadataCache = {
    getFileCache: (f: TFile) => ({ frontmatter: frontmatter(fs.get(f.path) ?? "") }),
    getFirstLinkpathDest: (l: string) => {
      const hit = Array.from(fs.keys()).find((p) => p.endsWith(`/${l}.md`) || p === `${l}.md`);
      return hit ? new TFile(hit) : null;
    },
  };
  return { app: { vault, metadataCache } as never, fs };
}

// Classes only referenced at import time (UI); never exercised in tests.
export class PluginSettingTab {}
export class Modal {}
export class ItemView {}
export class Setting {}
export class Menu {}
export class Plugin {}
export const requestUrl = async () => ({ status: 500, text: "" });
export const setIcon = () => {};
