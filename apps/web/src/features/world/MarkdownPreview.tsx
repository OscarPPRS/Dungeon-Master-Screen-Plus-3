import Markdown from "react-markdown";
import { Link } from "react-router-dom";
import { remarkMentions } from "./mentions.js";

export default function MarkdownPreview({ campaignId, body, table = false }: { campaignId: string; body: string; table?: boolean }) {
  return <div className="world-markdown">
    <Markdown skipHtml remarkPlugins={[[remarkMentions, campaignId, table]]}
      components={{ a: ({ node: _, className, href, children }) => className === "world-chip" && href
        ? <Link className={className} to={href}>{children}</Link>
        : <a href={href}>{children}</a> }}>
      {body}
    </Markdown>
  </div>;
}
