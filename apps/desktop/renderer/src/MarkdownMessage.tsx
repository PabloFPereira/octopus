import { Children, isValidElement, useState, type ComponentPropsWithoutRef, type ReactElement } from 'react';
import Markdown, { defaultUrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Check, Copy, ExternalLink } from 'lucide-react';

function CodeBlock({ children, className }: ComponentPropsWithoutRef<'code'>) {
  const [copied, setCopied] = useState(false);
  const text = String(children).replace(/\n$/, '');
  const language = /language-([\w+-]+)/.exec(className ?? '')?.[1] ?? 'código';
  return <div className="code-block"><div className="code-toolbar"><span>{language}</span><button type="button" aria-label="Copiar bloco de código" onClick={() => { navigator.clipboard.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1600); }).catch(() => setCopied(false)); }}>{copied ? <Check size={12} /> : <Copy size={12} />}{copied ? 'Copiado' : 'Copiar'}</button></div><pre><code className={className}>{text}</code></pre></div>;
}

export function MarkdownMessage({ content }: { content: string }) {
  return <div className="markdown-message"><Markdown remarkPlugins={[remarkGfm]} skipHtml urlTransform={url => {
    const safe = defaultUrlTransform(url);
    return /^https?:\/\//i.test(safe) ? safe : '';
  }} components={{
    pre: ({ children }) => {
      const child = Children.toArray(children).find(isValidElement) as ReactElement<ComponentPropsWithoutRef<'code'>> | undefined;
      return child ? <CodeBlock className={child.props.className}>{child.props.children}</CodeBlock> : <pre>{children}</pre>;
    },
    code: ({ node, children, ...props }) => <code className="inline-code" {...props}>{children}</code>,
    a: ({ href, children }) => href ? <button type="button" className="markdown-link" title={href} onClick={() => { void window.octopus.abrirLink(href).catch(() => {}); }}>{children}<ExternalLink size={10} /></button> : <span>{children}</span>,
    img: ({ alt }) => <span className="markdown-image">{alt ? `[Imagem: ${alt}]` : '[Imagem]'}</span>,
    table: ({ children }) => <div className="markdown-table"><table>{children}</table></div>,
  }}>{content}</Markdown></div>;
}
