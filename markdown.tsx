import { memo } from 'react'
import Markdown from 'react-markdown'
import gfm from 'remark-gfm'

// Some clients escape a whole Markdown response before passing it on.
export function normalizeAnswer(text: string) {
  if (
    !/^ {0,3}\\(?:#{1,6}\s|[*+-]\s|\|(?=.*\|))|\\\*\\\*|\]\\\(https?\\:/m.test(
      text,
    )
  )
    return text
  let fence = ''
  return text
    .split(/\r?\n/)
    .map((line) => {
      if (fence) {
        const close = line.trim()
        if (
          close.length >= fence.length &&
          [...close].every((c) => c === fence[0])
        )
          fence = ''
        return line
      }
      const open = line.match(/^ {0,3}(`{3,}|~{3,})/)
      if (open) {
        fence = open[1]
        return line
      }
      if (/^(?: {4}|\t)/.test(line)) return line
      return (
        line
          .replace(/(?<!\\)\\[ \t]*$/, '')
          // Only repair a leading table delimiter. Escaped pipes inside cells are literal.
          .replace(/^( {0,3})\\\|(?=.*\|)/, '$1|')
          .replace(/^(\s*)\\(?=#{1,6}\s|[*+-]\s)/, '$1')
          .replace(/\]\\\((https?)\\:/g, ']($1:')
          .replace(/`+[^`\n]*`+|\\`([^`\n]*?)\\`|\\\*\\\*/g, (part, inline) =>
            inline !== undefined
              ? '`' + inline.replace(/\\([*_])/g, '$1') + '`'
              : part.startsWith('`')
                ? part
                : '**',
          )
      )
    })
    .join('\n')
}

export const Answer = memo(function Answer({ text }: { text: string }) {
  return (
    <div className="markdown">
      <Markdown
        remarkPlugins={[gfm]}
        skipHtml
        components={{
          img: ({ alt }) => <span>{alt}</span>,
          a: ({ href, children }) =>
            href && /^https?:\/\//i.test(href) ? (
              <a
                href={href}
                title={href}
                onClick={(e) => {
                  e.preventDefault()
                  void window.nexus.openLink(href)
                }}
              >
                {children}
              </a>
            ) : (
              <span>{children}</span>
            ),
          table: ({ children }) => (
            <div className="tableScroll">
              <table>{children}</table>
            </div>
          ),
        }}
      >
        {normalizeAnswer(text)}
      </Markdown>
    </div>
  )
})
