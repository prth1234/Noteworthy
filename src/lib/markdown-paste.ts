import { renderInline } from "./blocks";
import type { BlockType } from "./types";

/**
 * Lightweight markdown-to-blocks parser for paste handling.
 * Handles: headings, lists (bullet/numbered/todo), blockquotes, code fences,
 * horizontal rules, paragraphs. Returns array of block objects.
 */
export function parseMarkdownToBlocks(markdown: string): { type: BlockType; text: string; language?: string; checked?: boolean; level?: number }[] {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const blocks: { type: BlockType; text: string; language?: string; checked?: boolean; level?: number }[] = [];
  
  let inCodeBlock = false;
  let codeLang = "";
  let codeLines: string[] = [];
  let listItemBuffer: { type: "bullet" | "numbered" | "todo"; text: string; checked?: boolean }[] = [];

  const flushList = () => {
    if (listItemBuffer.length === 0) return;
    const first = listItemBuffer[0];
    if (first.type === "todo") {
      listItemBuffer.forEach(item => {
        blocks.push({ type: "todo" as BlockType, text: item.text, checked: item.checked || false });
      });
    } else if (first.type === "numbered") {
      listItemBuffer.forEach(item => {
        blocks.push({ type: "numbered" as BlockType, text: item.text });
      });
    } else {
      listItemBuffer.forEach(item => {
        blocks.push({ type: "bullet" as BlockType, text: item.text });
      });
    }
    listItemBuffer = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    
    // Code fence
    if (line.startsWith("```")) {
      if (!inCodeBlock) {
        inCodeBlock = true;
        codeLang = line.slice(3).trim() || "text";
        codeLines = [];
      } else {
        inCodeBlock = false;
        blocks.push({ type: "code", text: codeLines.join("\n"), language: codeLang });
        codeLang = "";
        codeLines = [];
      }
      continue;
    }
    
    if (inCodeBlock) {
      codeLines.push(line);
      continue;
    }

    // Horizontal rule
    if (/^---+\s*$/.test(line.trim())) {
      blocks.push({ type: "divider" as BlockType, text: "" });
      continue;
    }

    // Headings
    const headingMatch = line.match(/^(#{1,6})\s+(.*)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      blocks.push({ type: `h${level}` as BlockType, text: headingMatch[2].trim() });
      continue;
    }

    // Blockquote
    const quoteMatch = line.match(/^>\s*(.*)$/);
    if (quoteMatch) {
      blocks.push({ type: "quote" as BlockType, text: quoteMatch[1].trim() });
      continue;
    }

    // Todo list
    const todoMatch = line.match(/^[-*]\s+\[\s*([xX]?)\s*\]\s+(.*)$/);
    if (todoMatch) {
      listItemBuffer.push({ type: "todo" as "bullet" | "numbered" | "todo", text: todoMatch[2].trim(), checked: todoMatch[1].toLowerCase() === "x" });
      continue;
    }

    // Bullet list
    const bulletMatch = line.match(/^[-*]\s+(.*)$/);
    if (bulletMatch) {
      listItemBuffer.push({ type: "bullet" as "bullet" | "numbered" | "todo", text: bulletMatch[1].trim() });
      continue;
    }

    // Numbered list
    const numberedMatch = line.match(/^\d+\.\s+(.*)$/);
    if (numberedMatch) {
      listItemBuffer.push({ type: "numbered" as "bullet" | "numbered" | "todo", text: numberedMatch[1].trim() });
      continue;
    }

    // Empty line flushes list
    if (line.trim() === "") {
      flushList();
      continue;
    }

    // Paragraph
    blocks.push({ type: "paragraph" as BlockType, text: line });
  }

  // Flush any remaining list at end
  flushList();

  // If only one block and it's a paragraph with no content, return empty
  if (blocks.length === 1 && blocks[0].type === "paragraph" && blocks[0].text === "") {
    return [];
  }

  return blocks;
}