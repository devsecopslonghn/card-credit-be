import { createHash } from "node:crypto";
import { simpleParser } from "mailparser";
import { Parser } from "htmlparser2";
import { extractStatement } from "./parser.js";
import { Store, DomainError } from "./store.js";

// Read text nodes only. Never load resources, append link destinations or
// concatenate adjacent table cells into a single amount.
function visibleText(html: string) {
  const hidden = new Set(["script", "style", "head", "template", "noscript"]);
  const blocks = new Set(["p", "div", "tr", "td", "th", "li", "br", "hr", "section"]);
  const parts: string[] = [];
  let depth = 0;
  const parser = new Parser({
    onopentag(name) {
      if (hidden.has(name)) depth++;
      if (!depth && blocks.has(name)) parts.push("\n");
    },
    ontext(value) {
      if (!depth) parts.push(value);
    },
    onclosetag(name) {
      if (hidden.has(name)) depth--;
      if (!depth && blocks.has(name)) parts.push("\n");
    },
  });
  parser.end(html);
  return parts.join("").trim();
}

export const MAX_IMPORT_BYTES = 8 * 1024 * 1024;
async function pdfText(data: Buffer, password?: string) {
  const { PDFParse } = await import("pdf-parse");
  const parser = new PDFParse({ data, password });
  try {
    const result = await parser.getText({ first: 15 });
    // The combined text includes page counters even on an image-only PDF.
    return result.pages.map((page) => page.text.trim()).filter(Boolean).join("\n\n");
  } finally {
    await parser.destroy();
  }
}
export async function importDocument(
  store: Store,
  data: Buffer,
  filename: string,
  origin = "Nhập thủ công",
  password?: string,
) {
  if (data.length > MAX_IMPORT_BYTES)
    throw new DomainError(413, "File vượt giới hạn 8 MB");
  let text = "",
    title = filename;
  const warnings: string[] = [];
  const ext = filename.toLowerCase().split(".").pop();
  if (ext === "pdf") {
    try {
      text = await pdfText(data, password);
      if (!text) warnings.push("PDF không có văn bản. Chưa hỗ trợ OCR cho bản quét, hãy đối chiếu file gốc và nhập tay.");
    } catch {
      throw new DomainError(
        422,
        "Không đọc được PDF. Kiểm tra mật khẩu hoặc dùng bản có văn bản; PDF scan cần nhập tay.",
      );
    }
  } else if (ext === "eml") {
    const mail = await simpleParser(data, {
      skipImageLinks: true,
      skipTextToHtml: true,
      skipHtmlToText: true,
    });
    title = mail.subject || filename;
    text = mail.text || (mail.html ? visibleText(mail.html) : "");
    const pdfs = mail.attachments.filter(
      (a) =>
        a.contentType === "application/pdf" ||
        a.filename?.toLowerCase().endsWith(".pdf"),
    );
    if (pdfs.length > 1)
      warnings.push(
        "Email có nhiều PDF. Kiểm tra từng thẻ; có thể nhập riêng từng file PDF.",
      );
    for (const a of pdfs.slice(0, 3)) {
      try {
        const attachment = await pdfText(a.content, password);
        if (attachment) text += `\n\n--- ${a.filename ?? "Sao kê PDF"} ---\n${attachment}`;
        else warnings.push("PDF đính kèm không có văn bản. Chưa hỗ trợ OCR, hãy kiểm tra và nhập tay.");
      } catch {
        warnings.push(
          `Không đọc được ${a.filename ?? "PDF đính kèm"}: có thể cần mật khẩu. Tải PDF lên cùng mật khẩu để đọc lại.`,
        );
      }
    }
  } else if (ext === "txt") text = data.toString("utf8");
  else throw new DomainError(400, "Chỉ nhận .eml, .pdf hoặc .txt");
  if (!text.trim() && !warnings.length)
    warnings.push("Không tìm thấy văn bản; hãy điền thông tin từ sao kê gốc.");
  const extracted = extractStatement(text.slice(0, 100_000));
  const fingerprint = createHash("sha256").update(data).digest("hex");
  // Including a password is deliberately not part of the fingerprint or persisted state.
  // A failed EML attachment can be re-imported as a separate PDF after unlocking.
  return store.addDraft(fingerprint, title, origin, text, extracted.candidate, [
    ...warnings,
    ...extracted.issues,
  ]);
}
