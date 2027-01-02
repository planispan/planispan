import { describe, expect, it } from "vitest";
import { buildWebsite, readPage } from "./website";
import { renderMarkdown } from "./websiteMarkdown";
import { planRooms } from "./websitePlan";

const root = `${import.meta.dirname}/..`;
const base = "/planispan/";
const files = buildWebsite({ root, base, asset: (path) => `${base}assets/${path}` });
const pages = [...files].filter(([path]) => path.endsWith(".html")) as [string, string][];
const attribute = (html: string, pattern: RegExp) =>
  [...html.matchAll(pattern)].map((match) => match[1]!);

describe("renderMarkdown", () => {
  const options = { resolveLink: (href: string) => `/${href}` };

  it("renders the blocks the guides use", () => {
    expect(renderMarkdown("# Set a scale\n\nOne\ntwo\n\n1. A\n2. B\n\n- C", options)).toBe(
      '<h1 id="set-a-scale">Set a scale</h1>\n<p>One two</p>\n<ol><li>A</li><li>B</li></ol>\n<ul><li>C</li></ul>',
    );
  });

  it("escapes HTML and leaves code alone", () => {
    expect(renderMarkdown("<b> **x** `**y** <i>` [z](a?b&c)", options)).toBe(
      '<p>&lt;b&gt; <strong>x</strong> <code>**y** &lt;i&gt;</code> <a href="/a?b&amp;c">z</a></p>',
    );
  });

  it("leaves out an empty table header", () => {
    expect(renderMarkdown("| | |\n| --- | --- |\n| a | b |", options)).toBe(
      '<div class="table"><table><tbody><tr><th scope="row">a</th><td>b</td></tr></tbody></table></div>',
    );
    expect(renderMarkdown("| A | B |\n| --- | ---: |\n| a | 1 |", options)).toContain(
      '<tr><th>A</th><th class="number">B</th></tr>',
    );
  });

  it("keeps only the bold that opens a paragraph in quiet pages", () => {
    expect(renderMarkdown("**Name.** Choose **Save**.", { ...options, quiet: true })).toBe(
      "<p><strong>Name.</strong> Choose Save.</p>",
    );
    expect(renderMarkdown("Choose _Add scale_, then a_b_c.", options)).toBe(
      "<p>Choose <em>Add scale</em>, then a_b_c.</p>",
    );
  });
});

describe("readPage", () => {
  it("rejects a page without the fields a search result needs", () => {
    expect(() => readPage("en", "x.md", "# Title")).toThrow("front matter");
    expect(() => readPage("en", "x.md", "---\ntitle: A\n---\n# A")).toThrow("description");
  });
});

describe("buildWebsite", () => {
  it.each(pages)("%s has one title, one main heading and a unique address", (path, html) => {
    expect(attribute(html, /<title>([^<]+)<\/title>/g)).toHaveLength(1);
    expect(html.match(/<h1[ >]/g)).toHaveLength(1);
    const [canonical] = attribute(html, /rel="canonical" href="([^"]+)"/g);
    expect(canonical).toBe(`https://planispan.github.io${base}${path.replace("index.html", "")}`);
    const [description] = attribute(html, /name="description" content="([^"]+)"/g);
    expect(description!.length).toBeLessThanOrEqual(165);
  });

  it("links only to pages, anchors and files that exist", () => {
    const html = new Map(pages.map(([path, source]) => [base + path, source]));
    for (const [path, source] of pages) {
      for (const link of attribute(source, /(?:href|src|srcset)="([^"]+)"/g)) {
        if (/^https:/.test(link) || link.startsWith(`${base}assets/`)) continue;
        const [address, anchor] = link.replace(/&amp;/g, "&").split("#") as [string, string?];
        const target = address ? address.replace(/\/$/, "/index.html") : base + path;
        if (!address.startsWith(`${base}guide/`) && address) continue;
        const known = html.has(target) || files.has(target.slice(base.length));
        expect(known, `${path} links to ${link}`).toBe(true);
        if (anchor)
          expect(html.get(target), `${path} links to ${link}`).toContain(`id="${anchor}"`);
      }
    }
  });

  it("pairs each translation both ways", () => {
    for (const [path, source] of pages) {
      const [canonical] = attribute(source, /rel="canonical" href="([^"]+)"/g);
      for (const other of attribute(source, /hreflang="\w\w" href="([^"]+)"/g)) {
        const target = files.get(`${other.split(base)[1]}index.html`) as string;
        expect(target, `${path} → ${other}`).toContain(`href="${canonical}"`);
      }
    }
  });

  it.each(pages)("%s offers the other language in its header", (path, html) => {
    const header = html.slice(html.indexOf("<header"), html.indexOf("</header>"));
    const other = path.startsWith("guide/es/") ? "en" : "es";
    const [link] = attribute(header, new RegExp(`href="([^"]+)" lang="${other}"`, "g"));
    expect(files.has(`${link!.slice(base.length)}index.html`)).toBe(true);
  });

  // Safari puts a light square behind the dark ring, so the pages need the light one, like the app.
  it.each(pages)("%s uses the tab icon of the app", (_, html) => {
    expect(attribute(html, /<link rel="icon"[^>]* href="([^"]+)"/g)).toEqual([
      `${base}assets/assets/icons/favicon.svg`,
    ]);
    expect(html).toContain(`data-light="${base}planispan-tab-light.svg"`);
  });

  it("lists every page in the sitemap", () => {
    const sitemap = files.get("sitemap.xml") as string;
    for (const [path] of pages)
      expect(sitemap).toContain(`/${path.replace("index.html", "")}</loc>`);
  });

  it("gives the demo the areas printed on the sample plan", () => {
    const schedule = planRooms.map(({ name, area, perimeter }) => [
      name,
      area.toFixed(2),
      perimeter.toFixed(2),
    ]);
    expect(schedule).toEqual([
      ["Living / Dining", "36.04", "29.00"],
      ["Kitchen", "18.81", "18.00"],
      ["Corridor", "11.04", "20.80"],
      ["Bedroom 1", "12.48", "14.20"],
      ["Bath", "6.72", "10.60"],
      ["Bedroom 2", "9.60", "12.40"],
    ]);
  });
});
