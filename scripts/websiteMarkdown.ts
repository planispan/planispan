/** The Markdown used by docs/user-guide.md and website/: enough for both, with no dependency. */

export const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The anchor GitHub gives a heading, so links written for GitHub also work on the site. */
export const headingId = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .trim()
    .replace(/\s/g, "-");

export interface MarkdownOptions {
  resolveLink: (href: string) => string;
  /** Renders a `{{name argument}}` line. */
  directive?: (name: string, argument: string) => string;
  /** Keeps bold only where it opens a paragraph. The user guide also uses it for every control. */
  quiet?: boolean;
}

export function renderInline(source: string, { resolveLink, quiet }: MarkdownOptions): string {
  // Code is set aside behind private-use characters, so nothing inside it is read as Markdown.
  const code: string[] = [];
  const kept = source.replace(/`([^`]+)`/g, (_, text: string) => {
    code.push(`<code>${escapeHtml(text)}</code>`);
    return `\uE000${code.length - 1}\uE001`;
  });
  return escapeHtml(kept)
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label: string, href: string) => {
      const target = resolveLink(href.replace(/&amp;/g, "&"));
      return `<a href="${escapeHtml(target)}">${label}</a>`;
    })
    .replace(/\*\*(.+?)\*\*/g, (_, text: string, at: number) =>
      quiet && at > 0 ? text : `<strong>${text}</strong>`,
    )
    .replace(/(^|[\s(])_([^_]+)_(?=$|[\s).,:;?!])/g, "$1<em>$2</em>")
    .replace(/\uE000(\d+)\uE001/g, (_, index: string) => code[Number(index)]!);
}

const cells = (row: string) =>
  row
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((cell) => cell.trim());

/** Columns marked `---:` hold numbers. A table with an empty header is a list of names and values. */
function renderTable([head, rule, ...body]: string[][], inline: (text: string) => string): string {
  const numeric = rule!.map((cell) => cell.endsWith(":"));
  const row = (values: string[], tag: string) =>
    `<tr>${values
      .map((value, column) => {
        const name = !head![0] && column === 0 && tag === "td";
        const attributes = `${name ? ' scope="row"' : ""}${numeric[column] ? ' class="number"' : ""}`;
        const element = name ? "th" : tag;
        return `<${element}${attributes}>${inline(value)}</${element}>`;
      })
      .join("")}</tr>`;
  const header = head!.some(Boolean) ? `<thead>${row(head!, "th")}</thead>` : "";
  const rows = body.map((values) => row(values, "td")).join("");
  return `<div class="table"><table>${header}<tbody>${rows}</tbody></table></div>`;
}

export function renderMarkdown(source: string, options: MarkdownOptions): string {
  const inline = (text: string) => renderInline(text, options);
  const lines = source.split("\n");
  const html: string[] = [];
  let index = 0;
  const startsBlock = (line: string) => /^(#{1,4} |\||[-*] |\d+\. |\{\{)/.test(line);

  while (index < lines.length) {
    const line = lines[index]!;
    if (!line.trim()) {
      index++;
      continue;
    }
    const heading = /^(#{1,4}) (.+)$/.exec(line);
    if (heading) {
      const level = heading[1]!.length;
      html.push(`<h${level} id="${headingId(heading[2]!)}">${inline(heading[2]!)}</h${level}>`);
      index++;
      continue;
    }
    const directive = /^\{\{([\w-]+)(?: (.+))?\}\}$/.exec(line.trim());
    if (directive) {
      if (!options.directive) throw new Error(`Unexpected directive: ${line}`);
      html.push(options.directive(directive[1]!, directive[2] ?? ""));
      index++;
      continue;
    }
    if (line.startsWith("|")) {
      const rows: string[][] = [];
      while (lines[index]?.startsWith("|")) rows.push(cells(lines[index++]!));
      html.push(
        renderTable(rows, options.quiet ? (text) => inline(text.replaceAll("**", "")) : inline),
      );
      continue;
    }
    const marker = /^(?:([-*])|\d+\.) /.exec(line);
    if (marker) {
      const tag = marker[1] ? "ul" : "ol";
      const item = marker[1] ? /^[-*] (.*)$/ : /^\d+\. (.*)$/;
      const items: string[] = [];
      for (let match; (match = item.exec(lines[index] ?? "")); index++) items.push(match[1]!);
      html.push(`<${tag}>${items.map((text) => `<li>${inline(text)}</li>`).join("")}</${tag}>`);
      continue;
    }
    const paragraph: string[] = [];
    while (lines[index]?.trim() && (paragraph.length === 0 || !startsBlock(lines[index]!))) {
      paragraph.push(lines[index++]!.trim());
    }
    html.push(`<p>${inline(paragraph.join(" "))}</p>`);
  }
  return html.join("\n");
}
