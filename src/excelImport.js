// Preserve text identifiers and simple zero-padded numeric codes.
function cellText(cell) {
  if (typeof cell.value === "number" && /^0+$/.test(cell.numFmt || "") && Number.isInteger(cell.value) && cell.value >= 0) {
    return String(cell.value).padStart(cell.numFmt.length, "0");
  }
  return cell.text;
}
export async function readExcelWorkbook(buffer) {
  const { default: ExcelJS } = await import('exceljs');
  const workbook = new ExcelJS.Workbook();
  // ExcelJS expects unprefixed SpreadsheetML elements. Some standards-compliant
  // exporters use x:workbook/x:worksheet; normalize those element names in a copy.
  const { default: JSZip } = await import("jszip");
  const archive = await JSZip.loadAsync(buffer);
  let adjusted = false;
  for (const entry of Object.values(archive.files)) {
    if (entry.dir || !/^xl\/(?:workbook|styles|sharedStrings|worksheets\/[^/]+|tables\/[^/]+)\.xml$/.test(entry.name)) continue;
    let xml = await entry.async("string");
    const main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
    const root = xml.match(/<(\w+):(workbook|worksheet|styleSheet|sst|table)\b/);
    if (!root) continue;
    const prefix = root[1];
    const declaration = new RegExp(`xmlns:${prefix}=["']${main}["']`);
    if (!declaration.test(xml)) continue;
    xml = xml.replace(new RegExp(`<(/?)${prefix}:`, "g"), "<$1");
    xml = xml.replace(declaration, xml.includes(`xmlns="${main}"`) || xml.includes(`xmlns='${main}'`) ? "" : `xmlns="${main}"`);
    archive.file(entry.name, xml);
    adjusted = true;
  }
  await workbook.xlsx.load(adjusted ? await archive.generateAsync({ type: "uint8array" }) : buffer, {
    // Medicine import needs cell values and number formats, not presentation tables.
    ignoreNodes: ["tableParts", "drawing", "picture", "conditionalFormatting", "dataValidations"],
  });
  const candidates = workbook.worksheets.map((sheet) => {
    let headerRow = 1;
    for (let row = 1; row <= Math.min(sheet.rowCount, 10); row += 1) {
      const values = sheet.getRow(row).values.map((v) => String(v ?? "").trim());
      if (((values.includes("医疗物品通用名") || values.includes("药品名称")) && (values.includes("制剂剂量") || values.includes("选用制剂剂量"))) || (values.includes("YAOPINBM") && values.includes("YAOPINMC"))) { headerRow = row; break; }
    }
    const header = sheet.getRow(headerRow);
    let populated = 0;
    header.eachCell((cell) => { if (cell.text.trim()) populated += 1; });
    return populated >= 2 && sheet.actualRowCount >= 2 ? { sheet, headerRow } : null;
  }).filter(Boolean);
  if (!candidates.length) throw new Error('未找到首行包含字段名且有数据的数据工作表');
  const sheets = [];
  for (const { sheet, headerRow } of candidates) {
  const header = sheet.getRow(headerRow);
  const names = [];
  const origins = {};
  const used = new Set();
  if (header.cellCount > 200) throw new Error(`工作表“${sheet.name}”超过200列，请检查表头`);
  for (let i = 1; i <= header.cellCount; i += 1) {
    const original = header.getCell(i).text.trim() || `未命名列${i}`;
    let name = original;
    let suffix = 2;
    while (used.has(name)) name = `${original}（${suffix++}）`;
    names.push(name);
    origins[name] = header.getCell(i).address.replace(/\d+$/, "");
    used.add(name);
  }
  const rows = [];
  let totalRows = 0;
  sheet.eachRow((row, number) => {
    if (number <= headerRow) return;
    const values = names.map((_, index) => cellText(row.getCell(index + 1)));
    if (!values.some((value) => value.trim())) return;
    totalRows += 1;
    if (rows.length >= 20000) return;
    const formulaWarnings = [];
    row.eachCell((cell) => {
      if (cell.formula && (cell.formula.includes("#REF!") || /\[[^\]]+\]/.test(cell.formula))) {
        formulaWarnings.push({ cell: cell.address, broken: cell.formula.includes("#REF!") });
      }
    });
    rows.push({ number, values: Object.fromEntries(names.map((name, index) => [name, values[index]])), formulaWarnings });
  });
  const standard = (used.has("医疗物品通用名") || used.has("药品名称")) && (used.has("制剂剂量") || used.has("选用制剂剂量"));
  const reference = used.has("YAOPINBM") && used.has("YAOPINMC");
  const dictionary = /目录|字典/.test(sheet.name) && !standard && !reference && names.length <= 3;
  sheets.push({ name: sheet.name, headers: names, origins, headerRow, rows, totalRows, truncated: totalRows > 20000, kind: reference || /^原始/.test(sheet.name) ? "reference" : standard ? "medicine" : dictionary ? "dictionary" : "generic" });
  }
  return { sheets };
}

export const EXCEL_BATCH_LIMIT = 10_000;

export async function parseExcelFile(buffer) {
  const workbook = await readExcelWorkbook(buffer);
  if (workbook.sheets.length > 1) throw new Error(`发现多个数据工作表（${workbook.sheets.map((s) => s.name).join("、")}），请选择需要导入的工作表`);
  const sheet = workbook.sheets[0];
  if (sheet.totalRows > EXCEL_BATCH_LIMIT) throw new Error("文件超过单批 10,000 行，请拆分后导入");
  return { rows: sheet.rows.map((r) => r.values), sheetName: sheet.name, sourceKey: sheet.headers.includes("ID") ? "ID" : "" };
}
