/**
 * A small, valid, text-based PDF with a CV in it, built here so no binary fixture is committed.
 * The API checks uploads for real PDF content (a "%PDF" header is not enough), and the worker
 * extracts the text and parses it like any other CV.
 */
export function cvPdf(
  fullName: string,
  email: string
): { name: string; mimeType: string; buffer: Buffer } {
  const lines = [
    fullName,
    `${email} | +44 20 7946 0958 | London, United Kingdom`,
    "",
    "Summary",
    "Backend engineer with 6 years of experience building REST APIs in Python.",
    "",
    "Experience",
    "Senior Software Engineer, Northwind Ltd, 2021 - 2026",
    "Built and operated FastAPI services on PostgreSQL, Docker and AWS.",
    "Software Engineer, Contoso Ltd, 2019 - 2021",
    "Wrote Python and SQL data pipelines.",
    "",
    "Education",
    "BSc Computer Science, University of Manchester, 2015 - 2018",
    "",
    "Skills",
    "Python, FastAPI, PostgreSQL, Docker, AWS, REST APIs, SQL",
  ];
  const escape = (text: string) => text.replace(/[\\()]/g, "\\$&");
  const stream =
    "BT /F1 11 Tf 14 TL 50 780 Td\n" +
    lines.map((line) => `(${escape(line)}) Tj T*`).join("\n") +
    "\nET";

  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let body = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(body));
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(body);
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  body += offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;

  const slug = fullName.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  return { name: `${slug}.pdf`, mimeType: "application/pdf", buffer: Buffer.from(body, "latin1") };
}
