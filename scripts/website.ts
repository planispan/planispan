import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import type { Plugin } from "vite";
import { withContentSecurityPolicy } from "./contentSecurityPolicy.ts";
import { escapeHtml, renderInline, renderMarkdown } from "./websiteMarkdown.ts";
import { planRooms, planSvg } from "./websitePlan.ts";

/**
 * Static pages for people who search for a task ("measure a PDF plan") and do not know the app.
 * They are built from `website/` and `docs/user-guide.md` into `guide/`, next to the app, and are
 * never part of its JavaScript or its offline download.
 */
const ORIGIN = "https://planispan.github.io";
const REPOSITORY = "https://github.com/planispan/planispan";
/** Folder of the site inside the build. The service worker leaves it alone. */
export const WEBSITE_FOLDER = "guide";

const LANGUAGES = ["en", "es"] as const;
type Language = (typeof LANGUAGES)[number];

const TEXT = {
  en: {
    locale: "en",
    home: "Planispan",
    open: "Open Planispan",
    sample: "Try the sample plan",
    guides: "Guides",
    manual: "Manual",
    calculator: "Calculator",
    other: "Español",
    skip: "Skip to content",
    play: "Play",
    related: "More guides",
    ctaTitle: "Try it on your own plan",
    ctaText: "Open a PDF, or look around in a finished project first.",
    footer: "Free and open source under the MIT license.",
    code: "Source code",
    translate: "Help translate",
    download: "Desktop app",
    plan: "Ground floor plan of a house, 13.00 by 8.50 metres, with the kitchen measured",
    rooms: {} as Record<string, string>,
    demoDelete: "Delete",
    demoHint: "Click a room, or drag to measure any rectangle.",
    demoList: "Measurements",
    demoTotal: "Total",
    demoCustom: "Rectangle",
    demoUnits: "Units",
  },
  es: {
    locale: "es",
    home: "Planispan",
    open: "Abrir Planispan",
    sample: "Probar con un plano de ejemplo",
    guides: "Guías",
    manual: "Manual en inglés",
    calculator: "Calculadora",
    other: "English",
    skip: "Ir al contenido",
    play: "Ver",
    related: "Más guías",
    ctaTitle: "Pruébalo con tu plano",
    ctaText: "Abre un PDF o mira antes un proyecto terminado.",
    footer: "Gratis y de código abierto, con licencia MIT.",
    code: "Código fuente",
    translate: "Ayudar a traducir",
    download: "App de escritorio",
    plan: "Plano de la planta baja de una casa de 13,00 por 8,50 metros, con la cocina medida",
    rooms: {
      "Living / Dining": "Salón comedor",
      Kitchen: "Cocina",
      Corridor: "Pasillo",
      "Bedroom 1": "Dormitorio 1",
      Bath: "Baño",
      "Bedroom 2": "Dormitorio 2",
    } as Record<string, string>,
    demoDelete: "Borrar",
    demoHint: "Haz clic en una habitación o arrastra para medir un rectángulo.",
    demoList: "Mediciones",
    demoTotal: "Total",
    demoCustom: "Rectángulo",
    demoUnits: "Unidades",
  },
};

interface Page {
  language: Language;
  /** File name without extension; "index" is the front page of its language. */
  slug: string;
  title: string;
  description: string;
  /** Short name in lists of guides. */
  nav: string;
  /** One line under that name. */
  summary?: string;
  /** Slug of the same page in the other language. */
  translation?: string;
  updated?: string;
  /** Position in lists of guides. */
  order?: string;
  clip?: string;
  body: string;
}

export function readPage(language: Language, file: string, source: string): Page {
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(source);
  if (!match) throw new Error(`${language}/${file} has no front matter`);
  const fields = Object.fromEntries(
    match[1]!.split("\n").map((line) => {
      const at = line.indexOf(": ");
      return [line.slice(0, at), line.slice(at + 2).trim()];
    }),
  ) as Partial<Page>;
  const { title, description, nav } = fields;
  if (!title || !description || !nav) {
    throw new Error(`${language}/${file} needs a title, a description and a nav name`);
  }
  return {
    ...fields,
    title,
    description,
    nav,
    language,
    slug: file.replace(/\.md$/, ""),
    body: match[2]!,
  };
}

export interface WebsiteInput {
  /** Repository root. */
  root: string;
  /** Base path of the build, such as `/planispan/`. */
  base: string;
  /** Public address of an asset the app's build already emits, by its path in the repository. */
  asset: (path: string) => string;
}

/** A theme chosen in the app also applies here. Otherwise the style sheet follows the system. */
const THEME_SCRIPT = `try {
  const theme = localStorage.getItem("plan-measure.theme");
  if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
} catch {}`;

/** The tab follows the system, like in the app's index.html, which explains the single link. */
const ICON_SCRIPT = `(() => {
  const icon = document.querySelector('link[rel="icon"]');
  const dark = window.matchMedia?.("(prefers-color-scheme: dark)");
  if (!dark) return;
  const ring = { dark: icon.href, light: icon.dataset.light };
  const update = () => (icon.href = dark.matches ? ring.dark : ring.light);
  update();
  dark.addEventListener("change", update);
})();`;

const hash = (content: string | Uint8Array) =>
  createHash("sha256").update(content).digest("hex").slice(0, 8);

export function buildWebsite({
  root,
  base,
  asset,
}: WebsiteInput): Map<string, string | Uint8Array> {
  const files = new Map<string, string | Uint8Array>();
  const read = (path: string) => readFileSync(`${root}/${path}`, "utf8");
  const folder = `${base}${WEBSITE_FOLDER}/`;
  const emit = (name: string, extension: string, content: string | Uint8Array) => {
    const path = `${WEBSITE_FOLDER}/assets/${name}-${hash(content)}.${extension}`;
    files.set(path, content);
    return base + path;
  };

  const font = asset("src/styles/fonts/ibm-plex-sans-latin-wght-normal.woff2");
  const styles = emit(
    "site",
    "css",
    read("website/site.css").replace("__FONT__", () => font),
  );
  const script = emit("site", "js", read("website/site.js"));
  const stills = new Map(
    readdirSync(`${root}/website/stills`).map((name) => [
      name.replace(/\.webp$/, ""),
      emit(name.replace(/\.webp$/, ""), "webp", readFileSync(`${root}/website/stills/${name}`)),
    ]),
  );
  const still = (name: string) => {
    const url = stills.get(name);
    if (!url) throw new Error(`There is no still named ${name}`);
    return url;
  };

  const pages: Page[] = LANGUAGES.flatMap((language) =>
    readdirSync(`${root}/website/${language}`)
      .filter((file) => file.endsWith(".md"))
      .map((file) => readPage(language, file, read(`website/${language}/${file}`))),
  );
  pages.push({
    language: "en",
    slug: "manual",
    title: "Planispan manual: every tool, setting and export",
    description:
      "The complete Planispan manual: scales, drawing tools, classifications, Takeoff, projects, exports and keyboard shortcuts.",
    nav: "Manual",
    body: read("docs/user-guide.md")
      .replace(/^# User guide$/m, "# Planispan manual")
      .replace(/^\[Open Planispan\].*$/m, ""),
  });

  pages.sort((a, b) => Number(a.order ?? 0) - Number(b.order ?? 0));

  const pathOf = ({ language, slug }: Pick<Page, "language" | "slug">) =>
    `${folder}${language === "en" ? "" : `${language}/`}${slug === "index" ? "" : `${slug}/`}`;
  const bySlug = new Map(pages.map((page) => [`${page.language}/${page.slug}`, page]));
  const find = (language: Language, slug: string) => {
    const page = bySlug.get(`${language}/${slug}`);
    if (!page) throw new Error(`There is no page ${language}/${slug}`);
    return page;
  };
  const translationOf = (page: Page) =>
    page.translation
      ? find(page.language === "en" ? "es" : "en", page.translation)
      : page.slug === "index"
        ? find(page.language === "en" ? "es" : "en", "index")
        : undefined;

  for (const page of pages) {
    const text = TEXT[page.language];
    const number = (value: number) =>
      value.toLocaleString(text.locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const resolveLink = (href: string) => {
      if (/^(https:|#)/.test(href)) return href;
      if (href === "app") return base;
      if (href === "sample") return `${base}?sample=1`;
      if (page.slug === "manual") {
        // Written for docs/ on GitHub.
        const path = href.startsWith("../") ? href.slice(3) : `docs/${href}`;
        return `${REPOSITORY}/blob/main/${path}`;
      }
      const [slug, anchor] = href.split("#") as [string, string?];
      return pathOf(find(page.language, slug)) + (anchor ? `#${anchor}` : "");
    };
    const inline = (source: string) => renderInline(source, { resolveLink });

    const clip = (name: string, caption: string, eager = false) => {
      const video = (theme: string) => asset(`assets/guide/${name}-${theme}.mp4`);
      return `<figure class="clip"><div class="frame"><a href="${video("light")}" data-dark="${video("dark")}">
<picture><source media="(prefers-color-scheme: dark)" srcset="${still(`${name}-dark`)}"><img src="${still(`${name}-light`)}" width="1440" height="810" alt="${escapeHtml(caption)}"${eager ? ' fetchpriority="high"' : ' loading="lazy"'}></picture>
<span class="play"><span>${text.play}</span></span></a></div><figcaption>${inline(caption)}</figcaption></figure>`;
    };

    const guides = (list: Page[]) =>
      `<ul class="guides">${list
        .map(
          (guide) =>
            `<li><a href="${pathOf(guide)}"><span>${guide.nav}</span><small>${escapeHtml(guide.summary ?? "")}</small></a></li>`,
        )
        .join("")}</ul>`;
    const siblings = pages.filter(
      ({ language, slug }) =>
        language === page.language && slug !== "index" && slug !== page.slug && slug !== "manual",
    );
    const actions = `<p class="actions"><a class="button primary" href="${base}">${text.open}</a><a class="button" href="${base}?sample=1">${text.sample}</a></p>`;

    const demo = () => {
      const labels = Object.fromEntries(
        planRooms.map(({ name }) => [name, text.rooms[name] ?? name]),
      );
      const data = planRooms.map(({ poly, area }) => ({ poly, area }));
      const shown = "Kitchen";
      const kitchen = planRooms.find(({ name }) => name === shown)!;
      const row = (attributes: string, name: string, value: number, on = false) =>
        `<li><button type="button" ${attributes} aria-pressed="${on}"><span>${name}</span><span class="quantity">${number(value)} m²</span></button></li>`;
      const rows = planRooms.map((room, index) =>
        row(`data-room="${index}"`, labels[room.name]!, room.area, room.name === shown),
      );
      const plan = planSvg({ title: text.plan, labels, number, measured: [shown] });
      return `<section class="demo" data-demo="${escapeHtml(JSON.stringify(data))}">
<div class="sheet">${plan}</div>
<div class="panel"><div class="panel-head"><h2>${text.demoList}</h2><div class="units" role="group" aria-label="${text.demoUnits}"><button type="button" data-unit="m" aria-pressed="true">m²</button><button type="button" data-unit="ft" aria-pressed="false">ft²</button></div></div>
<ul class="rooms">${rows.join("")}<li><div class="drawn"><span>${text.demoCustom}</span><button type="button" aria-label="${text.demoDelete} ${text.demoCustom.toLowerCase()}">${text.demoDelete}</button><span class="quantity">${number(0)} m²</span></div></li></ul>
<p class="total"><span>${text.demoTotal}</span><output>${number(kitchen.area)} m²</output></p></div>
<p class="hint">${text.demoHint}</p>
</section>`;
    };

    const directive = (name: string, argument: string) => {
      switch (name) {
        case "actions":
          return actions;
        case "demo":
          return demo();
        case "clip": {
          const [id, ...caption] = argument.split(" ");
          return clip(id!, caption.join(" "));
        }
        case "feature": {
          const [id, title, body, link, label] = argument.split(" | ") as string[];
          return `<section class="feature"><div><h3>${inline(title!)}</h3><p>${inline(body!)}</p><p><a href="${resolveLink(link!)}">${inline(label!)}</a></p></div>${clip(id!, title!)}</section>`;
        }
        case "guides":
          return guides(siblings);
        case "calculator":
          return read(`website/calculator.${page.language}.html`);
        default:
          throw new Error(`Unknown directive ${name} in ${page.language}/${page.slug}`);
      }
    };

    const isHome = page.slug === "index";
    const url = ORIGIN + pathOf(page);
    const translation = translationOf(page);
    const other: Language = page.language === "en" ? "es" : "en";
    const alternates = translation
      ? [page, translation]
          .map(
            (version) =>
              `<link rel="alternate" hreflang="${version.language}" href="${ORIGIN}${pathOf(version)}">`,
          )
          .join("") +
        `<link rel="alternate" hreflang="x-default" href="${ORIGIN}${pathOf(page.language === "en" ? page : translation)}">`
      : "";
    const data: object[] = isHome
      ? [
          {
            "@context": "https://schema.org",
            "@type": "WebApplication",
            name: "Planispan",
            url: ORIGIN + base,
            description: page.description,
            applicationCategory: "BusinessApplication",
            operatingSystem: "Windows, macOS, Linux",
            browserRequirements: "JavaScript",
            isAccessibleForFree: true,
            offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
            license: `${REPOSITORY}/blob/main/LICENSE`,
            sameAs: REPOSITORY,
          },
        ]
      : [
          {
            "@context": "https://schema.org",
            "@type": "BreadcrumbList",
            itemListElement: [find(page.language, "index"), page].map((item, index) => ({
              "@type": "ListItem",
              position: index + 1,
              name: item.slug === "index" ? text.home : item.nav,
              item: ORIGIN + pathOf(item),
            })),
          },
        ];
    if (page.clip && page.updated) {
      data.push({
        "@context": "https://schema.org",
        "@type": "VideoObject",
        name: page.nav,
        description: page.description,
        uploadDate: page.updated,
        thumbnailUrl: ORIGIN + still(`${page.clip}-light`),
        contentUrl: ORIGIN + asset(`assets/guide/${page.clip}-light.mp4`),
      });
    }
    const current = (slug: string) => (page.slug === slug ? ' aria-current="page"' : "");
    const calculator = page.language === "en" ? "scale-calculator" : "calculadora-escalas";
    const languageLink = `<a href="${pathOf(translation ?? find(other, "index"))}" lang="${other}" hreflang="${other}">${text.other}</a>`;
    const content = renderMarkdown(page.body, {
      resolveLink,
      directive,
      quiet: page.slug === "manual",
    });
    const html = `<!doctype html>
<html lang="${page.language}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<script>${THEME_SCRIPT}</script>
<title>${escapeHtml(page.title)}</title>
<meta name="description" content="${escapeHtml(page.description)}">
<link rel="canonical" href="${url}">
${alternates}
<link rel="icon" type="image/svg+xml" sizes="any" href="${asset("assets/icons/favicon.svg")}" data-light="${base}planispan-tab-light.svg">
<script>${ICON_SCRIPT}</script>
<link rel="mask-icon" href="${base}planispan-mask.svg" color="#2c5e6b">
<link rel="apple-touch-icon" href="${base}apple-touch-icon.png">
<link rel="preload" href="${font}" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${styles}">
<script src="${script}" defer></script>
<meta name="theme-color" content="#f6f6f5" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#1e1e20" media="(prefers-color-scheme: dark)">
<meta property="og:type" content="${isHome ? "website" : "article"}">
<meta property="og:site_name" content="Planispan">
<meta property="og:locale" content="${page.language === "en" ? "en_US" : "es_ES"}">
<meta property="og:title" content="${escapeHtml(page.title)}">
<meta property="og:description" content="${escapeHtml(page.description)}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${ORIGIN}${base}planispan-social.png">
<meta property="og:image:width" content="1280">
<meta property="og:image:height" content="640">
<meta name="twitter:card" content="summary_large_image">
<script type="application/ld+json">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>
</head>
<body>
<a class="skip" href="#content">${text.skip}</a>
<header class="top"><a class="brand" href="${pathOf(find(page.language, "index"))}"${current("index")}><svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="16"/><circle class="hole" cx="16" cy="16" r="8"/></svg>Planispan</a>
<nav><a href="${pathOf(find(page.language, "index"))}#${page.language === "en" ? "guides" : "guías"}">${text.guides}</a><a href="${pathOf(find(page.language, calculator))}"${current(calculator)}>${text.calculator}</a><a href="${pathOf(find("en", "manual"))}"${current("manual")}>${text.manual}</a><a href="${REPOSITORY}">GitHub</a></nav>
<div class="top-end">${languageLink}<a class="button primary" href="${base}">${text.open.replace(" ", '<span class="wide"> ')}</span></a></div></header>
<main id="content" class="${isHome ? "home" : page.slug === "manual" ? "article manual" : "article"}">
${content}
${
  isHome
    ? ""
    : `<section class="cta"><h2>${text.ctaTitle}</h2><p>${text.ctaText}</p>${actions}</section>
<section class="more"><h2>${text.related}</h2>${guides(siblings)}</section>`
}
</main>
<footer><p>${text.footer}</p><nav><a href="${REPOSITORY}">${text.code}</a><a href="${REPOSITORY}/issues/231">${text.translate}</a><a href="${REPOSITORY}/releases">${text.download}</a>${languageLink}</nav></footer>
</body>
</html>
`;
    files.set(`${pathOf(page).slice(base.length)}index.html`, withContentSecurityPolicy(html));
  }

  const entry = (path: string, updated?: string) =>
    `<url><loc>${ORIGIN}${path}</loc>${updated ? `<lastmod>${updated}</lastmod>` : ""}</url>`;
  files.set(
    "sitemap.xml",
    `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${[entry(base), ...pages.map((page) => entry(pathOf(page), page.updated))].join("\n")}
</urlset>
`,
  );
  return files;
}

/** Adds the site to the production build, reusing the clips and the font the app already ships. */
export function website(root: string): Plugin {
  let base = "/";
  return {
    name: "planispan:website",
    apply: "build",
    configResolved(config) {
      base = config.base;
    },
    generateBundle(_, bundle) {
      const emitted = new Map(
        Object.values(bundle).flatMap((entry) =>
          entry.type === "asset"
            ? entry.originalFileNames.map((path) => [path, entry.fileName] as const)
            : [],
        ),
      );
      const asset = (path: string) => {
        const fileName = emitted.get(path);
        if (!fileName) throw new Error(`The build did not emit ${path}`);
        return base + fileName;
      };
      for (const [fileName, source] of buildWebsite({ root, base, asset })) {
        this.emitFile({ type: "asset", fileName, source });
      }
    },
  };
}
