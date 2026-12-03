import { createHash } from "node:crypto";
import { simpleParser } from "mailparser";
import { convert } from "html-to-text";
import { extractStatement } from "./parser.js";
import { Store, DomainError } from "./store.js";

export const MAX_IMPORT_BYTES = 8 * 1024 * 1024;
async function pdfText(data: Buffer, password?: string) {
  const { PDFParse } = await import("pdf-parse");
  const parser = new PDFParse({ data, password });
  try {
    return (await parser.getText({ first: 15 })).text;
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
    text =
      mail.text ||
      (mail.html
        ? convert(mail.html, {
            selectors: [
              { selector: "a", options: { ignoreHref: true } },
              { selector: "img", format: "skip" },
            ],
          })
        : "");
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
        text += `\n\n--- ${a.filename ?? "Sao kê PDF"} ---\n${await pdfText(a.content, password)}`;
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
