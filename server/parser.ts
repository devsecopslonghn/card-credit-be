import { date, money, type Candidate } from "../shared/domain.js";

const normalize = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase();
const fieldNames = {
  statementDate: "ngày sao kê",
  dueDate: "hạn trả",
  amount: "tổng tiền sao kê",
  minimum: "mức tối thiểu",
};
const labels = {
  statementDate: /(?:ngay\s+(?:lap\s+)?sao ke|statement date|closing date)/,
  dueDate:
    /(?:han thanh toan|ngay (?:den han|dao han|thanh toan cuoi)|payment due date|due date)/,
  amount:
    /(?:tong (?:so tien|du no|so du|tien)(?:\s+can)?\s*(?:thanh toan|sao ke|cuoi ky)|du no (?:cuoi ky|sao ke)|statement balance|total (?:amount due|payment due)|closing balance)/,
  minimum:
    /(?:thanh toan toi thieu|so tien toi thieu|minimum (?:payment|amount due|due))/,
};
export function parseAmount(raw: string): number | null {
  let s = raw.trim().replace(/(?:VND|VNĐ|₫|đ|\s)/gi, "");
  if (/^\d{1,3}(?:,\d{3})+\.\d{2}$/.test(s)) {
    if (!s.endsWith(".00")) return null;
    s = s.slice(0, -3);
  }
  if (/^\d{1,3}(?:\.\d{3})+,\d{2}$/.test(s)) {
    if (!s.endsWith(",00")) return null;
    s = s.slice(0, -3);
  }
  if (
    !/^\d+$/.test(s) &&
    !/^\d{1,3}(?:\.\d{3})+$/.test(s) &&
    !/^\d{1,3}(?:,\d{3})+$/.test(s)
  )
    return null;
  const n = Number(s.replace(/[.,]/g, ""));
  return money.safeParse(n).success ? n : null;
}
function parseDate(raw: string) {
  const dates = raw.match(/\b(?:\d{2}[/.-]\d{2}[/.-]\d{4}|\d{4}-\d{2}-\d{2})\b/g);
  if (dates?.length !== 1) return null;
  const match = dates[0].match(/^(\d{2})[/.-](\d{2})[/.-](\d{4})$/);
  const value = match
    ? `${match[3]}-${match[2]}-${match[1]}`
    : raw.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0];
  return value && date.safeParse(value).success ? value : null;
}
export function extractStatement(text: string): {
  candidate: Candidate;
  issues: string[];
} {
  const lines = text.normalize("NFC")
    .replace(/\r/g, "")
    .split("\n")
    .map((x) => x.trim())
    .filter(Boolean);
  const issues: string[] = [];
  const candidate: Candidate = {
    last4: null,
    statementDate: null,
    dueDate: null,
    amount: null,
    minimum: null,
  };
  for (const field of Object.keys(labels) as Array<keyof typeof labels>) {
    const values = new Set<string | number>();
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const match = normalize(line).match(labels[field]);
      if (!match || match.index === undefined) continue;
      // Match labels against a normalized copy with the same character positions.
      const tail = line
        .slice(match.index + match[0].length)
        .replace(/^[\s:|]+/, "");
      let value: string | number | null = null;
      // Only an empty label can introduce a value on the next line.
      // A malformed value must not be replaced by an unrelated transaction.
      const part = tail || lines[i + 1] || "";
      if (Object.values(labels).some((label) => label.test(normalize(part))))
        continue;
      if (field === "statementDate" || field === "dueDate")
        value = parseDate(part);
      else {
        const token = part.match(
          /^\s*(\d[\d.,]*(?:\s*(?:VND|VNĐ|₫|đ))?)\s*\|?\s*$/i,
        )?.[1];
        value = token ? parseAmount(token) : null;
      }
      if (value !== null) values.add(value);
    }
    if (values.size === 1)
      Object.assign(candidate, { [field]: [...values][0] });
    else if (values.size > 1)
      issues.push(`Có nhiều giá trị cho ${fieldNames[field]}, cần đối chiếu bản gốc.`);
  }
  const cardNumbers = new Set<string>();
  for (const line of lines) {
    for (const m of line.matchAll(/(?:[*xX•●]{2,}[\s-]*)+(\d{4})\b/g))
      cardNumbers.add(m[1]);
    const m = normalize(line).match(
      /(?:bon so cuoi|4 so cuoi|last four|ending in|card ending)\s*[:\s]*([0-9]{4})\b/,
    );
    if (m) cardNumbers.add(m[1]);
  }
  if (cardNumbers.size === 1) candidate.last4 = [...cardNumbers][0];
  else if (cardNumbers.size > 1)
    issues.push("Nguồn có nhiều số thẻ; hãy chọn đúng thẻ.");
  if (!candidate.last4) issues.push("Chưa xác định được bốn số cuối của thẻ.");
  if (candidate.amount === null) issues.push("Chưa đọc được tổng tiền sao kê.");
  if (!candidate.statementDate)
    issues.push("Chưa đọc được ngày sao kê đầy đủ.");
  if (!candidate.dueDate) issues.push("Chưa đọc được hạn trả đầy đủ.");
  if (
    candidate.statementDate &&
    candidate.dueDate &&
    candidate.dueDate < candidate.statementDate
  ) {
    candidate.dueDate = null;
    issues.push("Hạn trả đọc được trước ngày sao kê; cần kiểm tra.");
  }
  if (
    candidate.minimum !== null &&
    candidate.amount !== null &&
    candidate.minimum > candidate.amount
  ) {
    candidate.minimum = null;
    issues.push("Mức tối thiểu không hợp lệ; cần kiểm tra.");
  }
  if (/\b(?:USD|EUR|GBP)\b/i.test(text)) {
    candidate.amount = null;
    candidate.minimum = null;
    issues.push(
      "Nguồn có ngoại tệ; bản đầu chỉ hỗ trợ VND. Hãy kiểm tra số tiền.",
    );
  }
  return { candidate, issues };
}
