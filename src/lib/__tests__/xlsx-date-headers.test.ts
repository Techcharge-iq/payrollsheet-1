import JSZip from "jszip";
import { DOMParser as XmlDomParser } from "@xmldom/xmldom";
import { describe, expect, it } from "vitest";
import { readRawRows } from "../payroll-excel";
import { recordsFromMatrix } from "../attendance-matrix";

// The app reads workbooks with the browser XML parser; tests run without a browser.
(globalThis as { DOMParser?: unknown }).DOMParser = XmlDomParser;

const NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const serial = (iso: string) => Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.UTC(1899, 11, 30)) / 86400000);

/** Workbook whose day headers are real Excel dates; style 1 hides the year (d-mmm), style 2 shows it. */
async function workbook(year: number, style: 1 | 2): Promise<File> {
  const text = (ref: string, value: string) => `<c r="${ref}" t="inlineStr"><is><t>${value}</t></is></c>`;
  const cols = ["C", "D", "E", "F", "G", "H", "I"];
  const header = cols.map((col, i) => `<c r="${col}1" s="${style}"><v>${serial(`${year}-12-0${i + 1}`)}</v></c>`).join("");
  const zip = new JSZip();
  zip.file("xl/workbook.xml", `<workbook xmlns="${NS}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>`);
  zip.file("xl/_rels/workbook.xml.rels", `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="x" Target="worksheets/sheet1.xml"/></Relationships>`);
  zip.file("xl/styles.xml", `<styleSheet xmlns="${NS}"><cellXfs count="3"><xf numFmtId="0"/><xf numFmtId="16"/><xf numFmtId="14"/></cellXfs></styleSheet>`);
  zip.file("xl/worksheets/sheet1.xml", `<worksheet xmlns="${NS}"><sheetData><row r="1">${text("A1", "Worker Name")}${text("B1", "Worker ID")}${header}</row><row r="2">${text("A2", "Lee Worker")}${text("B2", "EMP-12")}<c r="C2"><v>8</v></c></row></sheetData></worksheet>`);
  return new File([await zip.generateAsync({ type: "arraybuffer" })], "december.xlsx");
}

const employees = [{ id: 12, name: "Lee Worker", id_number: "EMP-12" }];
const defaults = { site: "North", foreman: "Ali" };

describe("Excel date headers", () => {
  it("imports a December sheet whose hidden Excel year is the following year", async () => {
    const rows = await readRawRows(await workbook(2027, 1));
    expect(rows[0]?.[2]).toBe("1-Dec");
    expect(recordsFromMatrix(rows, employees, "2026-12", defaults)[0]?.workDate).toBe("2026-12-01");
  });

  it("still rejects a header whose visible year is wrong", async () => {
    const rows = await readRawRows(await workbook(2027, 2));
    expect(rows[0]?.[2]).toBe("2027-12-01");
    expect(() => recordsFromMatrix(rows, employees, "2026-12", defaults)).toThrow("does not match the selected month");
  });
});
