import ReactMarkdown from 'react-markdown'
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter'
import { oneDark } from 'react-syntax-highlighter/dist/esm/styles/prism'

interface Props {
  text: string
}

export default function TextBlock({ text }: Props) {
  return (
    <div className="prose prose-sm max-w-none text-ui-body leading-relaxed">
      <ReactMarkdown
        components={{
          code({ className, children, ...props }) {
            const match = /language-(\w+)/.exec(className || '')
            const inline = !match
            return !inline ? (
              <SyntaxHighlighter style={oneDark} language={match![1]} PreTag="div" customStyle={{ borderRadius: 8, fontSize: 13 }}>
                {String(children).replace(/\n$/, '')}
              </SyntaxHighlighter>
            ) : (
              <code className="bg-black/8 dark:bg-white/10 rounded px-1 py-0.5 text-ui-code font-mono" {...props}>
                {children}
              </code>
            )
          },
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  )
}
