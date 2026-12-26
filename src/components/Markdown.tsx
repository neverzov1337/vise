import React, { useState } from "react";
import { IconCheck, IconChevronDown, IconCopy } from "./Icons";

function renderInline(text: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const regex = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*)/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let key = 0;
  while ((match = regex.exec(text)) !== null) {
    if (match.index > last) {
      nodes.push(text.slice(last, match.index));
    }
    const token = match[0];
    if (token.startsWith("`")) {
      nodes.push(
        <code key={key++} className="md-inline-code">
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith("**")) {
      nodes.push(<strong key={key++}>{token.slice(2, -2)}</strong>);
    } else {
      nodes.push(<em key={key++}>{token.slice(1, -1)}</em>);
    }
    last = regex.lastIndex;
  }
  if (last < text.length) {
    nodes.push(text.slice(last));
  }
  return nodes;
}

const CodeBlock: React.FC<{ lang: string; code: string }> = ({ lang, code }) => {
  const [copied, setCopied] = useState(false);
  const handleCopy = () => {
    void navigator.clipboard.writeText(code).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    });
  };
  return (
    <div className="md-code-block">
      <div className="md-code-head">
        <span className="md-code-lang mono">{lang || "text"}</span>
        <button type="button" className="md-code-copy" onClick={handleCopy}>
          {copied ? <IconCheck size={16} /> : <IconCopy size={16} />}
          <span>{copied ? "Copied" : "Copy"}</span>
        </button>
      </div>
      <pre className="md-code-pre mono">
        <code>{code}</code>
      </pre>
    </div>
  );
};

export const MarkdownBody: React.FC<{ content: string; streaming?: boolean }> = React.memo(({ content, streaming }) => {
  const [showThink, setShowThink] = useState(false);

  // Extract optional Qwen3 <think>...</think> reasoning trace cleanly.
  let thinkText = "";
  let mainText = content;
  const thinkOpen = content.indexOf("<think>");
  if (thinkOpen !== -1) {
    const thinkClose = content.indexOf("</think>", thinkOpen);
    if (thinkClose !== -1) {
      thinkText = content.slice(thinkOpen + 7, thinkClose).trim();
      mainText = `${content.slice(0, thinkOpen)}${content.slice(thinkClose + 8)}`.trim();
    } else {
      thinkText = content.slice(thinkOpen + 7).trim();
      mainText = content.slice(0, thinkOpen).trim();
    }
  }

  // Split main markdown by fenced code blocks.
  const parts: Array<{ kind: "text" | "code"; body: string; lang?: string }> = [];
  const fence = /```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = fence.exec(mainText)) !== null) {
    if (m.index > last) {
      parts.push({ kind: "text", body: mainText.slice(last, m.index) });
    }
    parts.push({ kind: "code", lang: m[1], body: m[2].replace(/\n$/, "") });
    last = fence.lastIndex;
  }
  if (last < mainText.length) {
    const tail = mainText.slice(last);
    const openFence = tail.indexOf("```");
    if (openFence !== -1 && streaming) {
      if (openFence > 0) parts.push({ kind: "text", body: tail.slice(0, openFence) });
      const rest = tail.slice(openFence + 3);
      const nl = rest.indexOf("\n");
      parts.push({
        kind: "code",
        lang: nl >= 0 ? rest.slice(0, nl).trim() : "",
        body: nl >= 0 ? rest.slice(nl + 1) : rest,
      });
    } else {
      parts.push({ kind: "text", body: tail });
    }
  }

  return (
    <div className="md-root">
      {thinkText && (
        <div className="think-box">
          <button
            type="button"
            className="think-toggle"
            onClick={() => setShowThink((v) => !v)}
            aria-expanded={showThink}
          >
            <IconChevronDown size={16} className={showThink ? "is-rot" : ""} />
            <span>{streaming && !mainText ? "Thinking..." : "Thought process"}</span>
          </button>
          {showThink && <div className="think-body">{thinkText}</div>}
        </div>
      )}

      {parts.map((part, idx) => {
        if (part.kind === "code") {
          return <CodeBlock key={idx} lang={part.lang ?? ""} code={part.body} />;
        }
        const blocks = part.body.split(/\n{2,}/);
        return (
          <React.Fragment key={idx}>
            {blocks.map((block, bi) => {
              const trimmed = block.trim();
              if (!trimmed) return null;
              const lines = trimmed.split("\n");
              if (lines.every((l) => /^\s*[-*]\s+/.test(l))) {
                return (
                  <ul key={bi} className="md-list">
                    {lines.map((l, li) => (
                      <li key={li}>{renderInline(l.replace(/^\s*[-*]\s+/, ""))}</li>
                    ))}
                  </ul>
                );
              }
              if (lines.every((l) => /^\s*\d+\.\s+/.test(l))) {
                return (
                  <ol key={bi} className="md-list">
                    {lines.map((l, li) => (
                      <li key={li}>{renderInline(l.replace(/^\s*\d+\.\s+/, ""))}</li>
                    ))}
                  </ol>
                );
              }
              const h = trimmed.match(/^(#{1,3})\s+([\s\S]+)$/);
              if (h) {
                const Tag = h[1].length === 1 ? "h2" : h[1].length === 2 ? "h3" : "h4";
                return (
                  <Tag key={bi} className="md-heading">
                    {renderInline(h[2])}
                  </Tag>
                );
              }
              return (
                <p key={bi} className="md-p">
                  {lines.map((line, li) => (
                    <React.Fragment key={li}>
                      {li > 0 && <br />}
                      {renderInline(line)}
                    </React.Fragment>
                  ))}
                </p>
              );
            })}
          </React.Fragment>
        );
      })}
      {streaming && <span className="stream-caret" aria-hidden="true" />}
    </div>
  );
});
