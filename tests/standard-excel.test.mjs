import assert from "node:assert/strict";
import test from "node:test";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { readExcelWorkbook } from "../src/excelImport.js";
import { buildStandardExcelImport, splitCompoundDose } from "../src/standardExcel.js";

const headers = ["序号", "医疗物品通用名", "物品类型", "剂型", "剂型单位", "制剂剂量", "制剂剂量单位", "剂型规格", "包装系数", "包装单位", "生产厂家", "进货价格", "零售价格", "默认给药方法", "处方药品"];
async function fixture() {
  const file = new ExcelJS.Workbook();
  const sheet = file.addWorksheet("导入目录-西药成药");
  sheet.addRow(headers);
  sheet.addRow(["12", "药品甲", "西药", "注射液", "支", "1/5", "ml/mg", "", "1", "支", "厂家甲", "10", "12", "静脉注射", "处方药"]);
  sheet.addRow(["示例", "示例药品", "西药", "片剂", "片", "5", "mg", "5mg", "1", "片", "厂家乙", "2", "2"]);
  const herb = file.addWorksheet("中药目录");
  herb.addRow(headers);
  herb.addRow(["22", "草药甲", "草药", "", "", "", "", "", "", "kg"]);
  const ref = file.addWorksheet("平台目录");
  ref.addRow(["ID", "YAOPINBM", "YAOPINMC", "YAOPINLXMC", "GUIGE", "ZUIXIAODW", "ZUOFEIBZ"]);
  ref.addRow(["XY12", "12", "药品甲", "西药", "1ml:5mg", "", "0"]);
  ref.addRow(["CY22", "22", "草药甲", "草药", "", "g", "0"]);
  file.addWorksheet("频次目录").addRows([["频次编码", "频次名称"], ["qd", "每日1次"]]);
  return readExcelWorkbook(await file.xlsx.writeBuffer());
}

test("pairs compound dose and units in order without calculating a ratio", () => {
  assert.deepEqual(splitCompoundDose("1/5", "ml/mg").options.map((o) => [o.value, o.unit]), [["1", "ml"], ["5", "mg"]]);
  assert.equal(splitCompoundDose("1／5", "ml／mg").options[1].valid, true);
  assert.equal(splitCompoundDose("1/5", "mg").options.length, 0);
  assert.equal(splitCompoundDose("1//5", "ml/g/mg").options[1].valid, false);
  assert.equal(splitCompoundDose("复方", "mg").options[0].valid, false);
  assert.equal(splitCompoundDose("l/0.3", "ml/g").options[0].valid, false);
  assert.deepEqual(splitCompoundDose("50", "μg/揿").options[0], { index: 0, value: "50", unit: "μg/揿", valid: true });
});

test("selects medicine sheets only and carries chosen dose and original evidence into import rows", async () => {
  const wb = await fixture();
  const config = { sheetNames: ["导入目录-西药成药", "平台目录", "频次目录"] };
  const first = buildStandardExcelImport(wb, config);
  assert.equal(first.rows.length, 1); // example excluded, references never become drugs
  assert.equal(first.rows[0].选用制剂剂量, "1");
  assert.equal(first.rows[0].选用剂量单位, "ml");
  assert.equal(first.rows[0].完整制剂规格, "1ml:5mg");
  assert.equal(first.rows[0]["原始·制剂剂量"], "1/5");
  assert.equal(first.suggestedMapping.dftFreq, ""); // optional blank dictionaries do not become forced tasks
  assert.equal(first.suggestedMapping.fgMedRx, "处方药品");
  const second = buildStandardExcelImport(wb, config, { "导入目录-西药成药:2": { doseIndex: 1 } });
  assert.equal(second.rows[0].选用制剂剂量, "5");
  assert.equal(second.rows[0].选用剂量单位, "mg");
  assert.equal(JSON.parse(second.rows[0]._excelDoseAudit).selectedIndex, 1);
  assert.equal(first.rows[0].选用制剂剂量, "1"); // no mutation of previous preview
});

test("herb base scope derives only a verified minimum unit and needs explicit per-unit consent", async () => {
  const wb = await fixture();
  const config = { sheetNames: ["中药目录"] };
  const base = buildStandardExcelImport(wb, config);
  assert.equal(base.rows[0].制剂单位, "g");
  assert.equal(base.rows[0].包装单位, "");
  assert.equal(base.rows[0].原包装单位, "kg");
  assert.equal(base.rows[0].选用制剂剂量, "");
  assert.ok(!base.entries[0].issues.some((i) => i.field === "进货价格"));
  assert.equal(base.suggestedMapping.dftUsage, "");
  assert.equal(base.suggestedMapping.naFac, "");
  const confirmed = buildStandardExcelImport(wb, { ...config, herbPerMinimum: true, herbDoseForm: "饮片" });
  assert.equal(confirmed.rows[0].选用制剂剂量, "1");
  assert.equal(confirmed.rows[0].选用剂量单位, "g");
  const product = buildStandardExcelImport(wb, { ...config, herbMode: "product" });
  assert.ok(product.entries[0].issues.some((i) => i.field === "进货价格"));
  const wrongMode = buildStandardExcelImport(wb, config, { "中药目录:2": { fields: { 生产厂家: "手动厂家" } } });
  assert.ok(wrongMode.entries[0].issues.some((i) => i.field === "范围" && i.level === "error"));
});

test("unprovided compound specification keeps every source component and invalid remaining parts stay visible", async () => {
  const wb = await fixture();
  const sheet = wb.sheets.find((s) => s.kind === "medicine");
  wb.sheets = wb.sheets.filter((s) => s.kind !== "reference");
  const config = { sheetNames: [sheet.name] };
  const first = buildStandardExcelImport(wb, config);
  assert.equal(first.rows[0].完整制剂规格, "1ml / 5mg");
  sheet.rows[0].values.制剂剂量 = "1/";
  const invalid = buildStandardExcelImport(wb, config);
  assert.equal(invalid.rows[0].选用制剂剂量, "1");
  assert.ok(invalid.entries[0].issues.some((i) => i.field === "原始复方剂量"));
  assert.ok(invalid.entries[0].issues.some((i) => i.field === "完整制剂规格"));
});

test("manual corrections and stable identity are revalidated; duplicate source keys stay visible", async () => {
  const wb = await fixture();
  const sheet = wb.sheets.find((s) => s.kind === "medicine");
  sheet.rows.push({ ...sheet.rows[0], number: 7 }); sheet.totalRows += 1;
  const result = buildStandardExcelImport(wb, { sheetNames: [sheet.name] }, { [`${sheet.name}:2`]: { fields: { 进货价格: "", 包装系数: "1.5" } } });
  assert.ok(result.entries[0].issues.some((i) => i.field === "进货价格"));
  assert.ok(result.entries[0].issues.some((i) => i.field === "包装系数"));
  assert.ok(result.entries[0].issues.some((i) => i.field === "来源身份" && i.level === "error"));
  const filtered = buildStandardExcelImport(wb, { sheetNames: [sheet.name] }, { [`${sheet.name}:7`]: { excluded: true } });
  assert.ok(!filtered.entries[0].issues.some((i) => i.field === "来源身份" && i.level === "error"));
});

test("repeated product codes cannot silently collapse different Excel medicines", async () => {
  const wb = await fixture();
  const sheet = wb.sheets.find((s) => s.kind === "medicine");
  sheet.rows[0].values.货品码 = "X1";
  sheet.rows[1].values.货品码 = "X1";
  const result = buildStandardExcelImport(wb, { sheetNames: [sheet.name], excludeExamples: false });
  assert.equal(result.summary.codeDuplicates, 2);
  assert.ok(result.entries.every((e) => e.issues.some((i) => i.field === "货品码")));
});

test("a customer return workbook with row-five headers preserves real Excel rows", async () => {
  const file = new ExcelJS.Workbook();
  const s = file.addWorksheet("西药成药完善");
  s.getCell("A1").value = "客户完善清单";
  s.getRow(5).values = ["药品名称", "制剂剂量", "剂量单位", "物品类型", "制剂单位", "处方属性", "进货价格（元/包装）", "是否导入"];
  s.getRow(6).values = ["测试药品", "5", "mg", "西药", "片", "处方药", "0", "否"];
  const wb = await readExcelWorkbook(await file.xlsx.writeBuffer());
  assert.equal(wb.sheets[0].kind, "medicine");
  assert.equal(wb.sheets[0].rows[0].number, 6);
  const result = buildStandardExcelImport(wb, { sheetNames: [s.name] });
  assert.equal(result.rows.length, 0);
  assert.equal(result.entries[0].data.进货价格, "0");
  assert.equal(result.entries[0].data.处方药品, "处方药");
});

test("accepts prefixed SpreadsheetML and presentation tables from a customer return file", async () => {
  const file = new ExcelJS.Workbook();
  const s = file.addWorksheet("客户完善");
  s.addTable({ name: "ClientMedicines", ref: "A5", columns: [{ name: "药品名称" }, { name: "制剂剂量" }, { name: "剂量单位" }], rows: [["x:保留原文", 5, "mg"]] });
  const zip = await JSZip.loadAsync(await file.xlsx.writeBuffer());
  for (const entry of Object.values(zip.files)) {
    if (!/^xl\/(?:workbook|styles|sharedStrings|worksheets\/[^/]+|tables\/[^/]+)\.xml$/.test(entry.name)) continue;
    const xml = (await entry.async("string")).replace(/<(\/?)([A-Za-z][\w]*)(?=[\s/>])/g, "<$1x:$2").replace('xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"', 'xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"');
    zip.file(entry.name, xml);
  }
  const wb = await readExcelWorkbook(await zip.generateAsync({ type: "nodebuffer" }));
  assert.equal(wb.sheets[0].headerRow, 5);
  assert.equal(wb.sheets[0].rows[0].values.药品名称, "x:保留原文");
  assert.equal(wb.sheets[0].rows[0].values.制剂剂量, "5");
});
