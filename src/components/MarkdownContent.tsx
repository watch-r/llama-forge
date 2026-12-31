import { memo, ReactElement, ReactNode } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Check, Copy } from "lucide-react";
import Markdown, { Components } from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import remarkGfm from "remark-gfm";
import { useCopied } from "./ui";

function textOf(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (node && typeof node === "object" && "props" in node) {
    return textOf((node as ReactElement<{ children?: ReactNode }>).props.children);
  }
  return "";
}

function CodeBlock({ children }: { children?: ReactNode }) {
  const [copied, copy] = useCopied();
  const className =
    (children as ReactElement<{ className?: string }> | undefined)?.props
      ?.className ?? "";
  const lang = className.match(/language-([\w+-]+)/)?.[1] ?? "text";
  const Icon = copied ? Check : Copy;

  return (
    <div className="overflow-hidden rounded-md border border-line bg-well">
      <div className="flex h-8 items-center justify-between pr-1 pl-3 text-xs text-dim">
        <span>{lang}</span>
        <button
          type="button"
          onClick={() => copy(textOf(children).replace(/\n$/, ""))}
          className="inline-flex h-6 items-center gap-1.5 rounded px-2 hover:bg-raised hover:text-ink"
        >
          <Icon size={13} aria-hidden />
          {copied ? "Copied" : "Copy code"}
        </button>
      </div>
      <pre className="overflow-x-auto px-3 pb-3 font-mono text-sm leading-relaxed">
        {children}
      </pre>
    </div>
  );
}

function ExternalLink({ href, children }: { href?: string; children?: ReactNode }) {
  return (
    <a
      href={href}
      title={href}
      onClick={(e) => {
        e.preventDefault();
        if (href && /^(https?:|mailto:)/i.test(href)) void openUrl(href);
      }}
    >
      {children}
    </a>
  );
}

const COMPONENTS: Components = {
  pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
  a: ({ href, children }) => <ExternalLink href={href}>{children}</ExternalLink>,
  // Never load remote images: a model reply must not make network requests.
  img: ({ src, alt }) => (
    <ExternalLink href={typeof src === "string" ? src : undefined}>
      {alt || "Image link"}
    </ExternalLink>
  ),
};

export const MarkdownContent = memo(function MarkdownContent({
  content,
}: {
  content: string;
}) {
  return (
    <div className="prose-chat">
      <Markdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeHighlight]}
        components={COMPONENTS}
      >
        {content}
      </Markdown>
    </div>
  );
});
