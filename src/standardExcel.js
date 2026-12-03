import { EXCEL_BATCH_LIMIT } from "./excelImport.js";

const text = (v) => String(v ?? "").trim();
const decimal = (v) => /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text(v)) && Number.isFinite(Number(v));
export const positiveDecimal = (v) => decimal(v) && Number(v) > 0;
const nonnegative = (v) => decimal(v) && Number(v) >= 0;
const validUnit = (v) => Boolean(text(v)) && !/[:：]/.test(text(v)) && text(v).split(/[\/／]/).every((part) => Boolean(part) && !/^[\d.]/.test(part) && !["同", "崭", "复方", "复合"].includes(part));

export function splitCompoundDose(dose, unit) {
  const amounts = text(dose).split(/[\/／]/).map(text);
  const compound = amounts.length > 1;
  const units = compound ? text(unit).split(/[\/／]/).map(text) : [text(unit)];
  if (amounts.length !== units.length) return { compound, options: [], error: `剂量有${amounts.length}项、单位有${units.length}项，不能成对拆分` };
  const options = amounts.map((value, index) => ({ index, value, unit: units[index], valid: positiveDecimal(value) && validUnit(units[index]) }));
  return { compound, options, error: options.every((o) => o.valid) ? "" : "剂量或单位含空项、文字或非法值，请选择有效项或手动修正" };
}

export const excelFieldMappings = {
  naMed: "药品名称", sdMed: "物品类型", sdDose: "剂型", unitPre: "制剂单位", dose: "选用制剂剂量", unitDose: "选用剂量单位", spec: "完整制剂规格",
  naFac: "生产厂家", naMedPro: "商品名", unitSale: "包装单位", unitSaleFactor: "包装系数", specSale: "包装规格", pricePur: "进货价格", priceSale: "零售价格",
  dftUsage: "默认给药方法", dftFreq: "默认频次", dftDoseOnce: "一次用量", sdBasMed: "基药类型", fgMedRx: "处方药品", sdProdPlac: "档次", sdStorage: "药品储藏",
  sdSpeMed: "特殊药品", sdRound: "取整策略", sdDps: "发药方式", cdAppr: "批准文号", cdBar: "条形码", cdMedPro: "货品码",
};
const canonical = [...new Set(Object.values(excelFieldMappings))];
export const excelEditableFields = ["药品名称", "物品类型", "剂型", "制剂单位", "选用制剂剂量", "选用剂量单位", "完整制剂规格", "默认给药方法", "处方药品", "包装系数", "包装单位", "生产厂家", "进货价格", "零售价格", "商品名", "货品码"];
const indexes = new WeakMap();
function referenceIndex(workbook) {
  if (indexes.has(workbook)) return indexes.get(workbook);
  const index = new Map();
  for (const sheet of workbook.sheets.filter((s) => s.kind === "reference" && !s.truncated)) for (const row of sheet.rows) {
    const key = `${text(row.values.YAOPINBM)}\0${text(row.values.YAOPINMC)}`;
    const group = index.get(key) || [];
    group.push({ ...row.values, sheetName: sheet.name, rowNumber: row.number });
    index.set(key, group);
  }
  indexes.set(workbook, index);
  return index;
}

export function buildStandardExcelImport(workbook, config = {}, overrides = {}) {
  const selected = workbook.sheets.filter((s) => (config.sheetNames || []).includes(s.name));
  const entries = [], rows = [], originalColumns = new Set(), index = referenceIndex(workbook);
  let total = 0;
  for (const sheet of selected) {
    if (["reference", "dictionary"].includes(sheet.kind)) continue;
    total += sheet.totalRows;
    if (sheet.truncated || total > EXCEL_BATCH_LIMIT) throw new Error("选中药品工作表超过单批10,000行，请缩小范围或拆分文件");
    for (const original of sheet.rows) {
      const raw = { ...original.values }, key = `${sheet.name}:${original.number}`, edit = overrides[key] || {};
      for (const [from, to] of Object.entries({ "处方属性": "处方药品", "进货价格（元/包装）": "进货价格", "零售价格（元/包装）": "零售价格", "生产厂家（商品模式）": "生产厂家", "商品名（商品模式）": "商品名", "商品包装单位": "包装单位", "商品包装系数": "包装系数", "商品包装规格": "包装规格", "默认给药方法（可空）": "默认给药方法", "默认频次（可空）": "默认频次", "一次用量（同制剂单位）": "一次用量", "批准文号（可空）": "批准文号" })) {
        if (raw[from] !== undefined && raw[to] === undefined) raw[to] = raw[from];
      }
      const issues = [], derived = [];
      const add = (field, message, level = "error") => issues.push({ field, message, level });
      const name = text(raw["医疗物品通用名"] || raw["药品名称"] || raw.DRUG_NAME), type = text(raw["物品类型"] || raw.DRUG_TYPE);
      const sequence = raw["序号"] ?? raw["原来源序号"];
      const matches = (index.get(`${text(sequence)}\0${name}`) || []).filter((p) => !text(p.YAOPINLXMC) || text(p.YAOPINLXMC) === type);
      const ref = matches.length === 1 ? matches[0] : null;
      const herb = text(edit.fields?.物品类型 ?? type) === "草药", sample = text(sequence) === "示例", voided = text(ref?.ZUOFEIBZ) === "1";
      const excluded = edit.excluded ?? (["否", "待确认"].includes(text(raw["是否导入"])) || (config.excludeExamples !== false && sample) || (config.excludeInactive !== false && voided));
      const data = Object.fromEntries(canonical.map((f) => [f, ""]));
      for (const field of canonical) data[field] = text(raw[field]);
      Object.assign(data, { 药品名称: name, 物品类型: type, 制剂单位: text(raw["剂型单位"] || raw["制剂单位"]),
        完整制剂规格: text(raw["剂型规格"] || raw["制剂规格"]), 一次用量: text(raw["一次用量（单位同制剂单位）"] || raw["一次用量"]), 批准文号: text(raw["批注文号"] || raw["批准文号"]) });
      if (!data.完整制剂规格 && text(ref?.GUIGE)) { data.完整制剂规格 = text(ref.GUIGE); derived.push(`规格取自${ref.sheetName}第${ref.rowNumber}行GUIGE`); }
      if (!data.制剂单位 && herb && text(ref?.ZUIXIAODW)) { data.制剂单位 = text(ref.ZUIXIAODW); derived.push(`最小单位取自${ref.sheetName}第${ref.rowNumber}行ZUIXIAODW`); }
      data.制剂单位 = text(edit.fields?.制剂单位 ?? data.制剂单位);
      let dose = text(raw["选用制剂剂量"] || raw["制剂剂量"]), unit = text(raw["选用剂量单位"] || raw["制剂剂量单位"] || raw["剂量单位"]);
      if (herb && config.herbPerMinimum && !dose && data.制剂单位) { dose = "1"; unit = data.制剂单位; derived.push("已按用户确认的每1最小单位建档，不是临床服用量"); }
      if (herb && !data.剂型) data.剂型 = text(config.herbDoseForm);
      const compound = splitCompoundDose(dose, unit), doseIndex = Number.isInteger(edit.doseIndex) ? edit.doseIndex : 0, choice = compound.options[doseIndex];
      if (!data.完整制剂规格 && compound.options.length && compound.options.every((option) => option.valid)) {
        data.完整制剂规格 = compound.compound ? compound.options.map((o) => `${o.value}${o.unit}`).join(" / ") : `${dose}${unit}/${data.制剂单位}`;
        derived.push("原表未提供完整规格，按原剂量和单位保留各项文字");
      }
      data.选用制剂剂量 = choice?.valid ? choice.value : "";
      data.选用剂量单位 = choice?.valid ? choice.unit : "";
      if (compound.compound && choice?.valid) derived.push(`复方选用第${doseIndex + 1}项${choice.value}${choice.unit}，完整规格保留`);
      if (data.一次用量 && !nonnegative(data.一次用量)) {
        const once = data.一次用量.match(/^(\d+(?:\.\d+)?)(.+)$/);
        if (once && once[2] === data.制剂单位) { data.一次用量 = once[1]; derived.push("一次用量移除相同制剂单位后缀"); }
      }
      if (herb && config.herbMode !== "product") {
        for (const field of ["商品名", "生产厂家", "包装单位", "包装系数", "包装规格", "进货价格", "零售价格", "批准文号", "条形码", "货品码"]) data[field] = "";
        derived.push("草药仅基础目录，原包装仅作参照");
      } else if (["无", "/", ""].includes(data.商品名)) { data.商品名 = name; derived.push("商品名占位符用通用名兜底"); }
      if (!herb && !data.货品码 && text(ref?.ID)) data.货品码 = `MDM:${text(ref.ID)}`;
      Object.assign(data, edit.fields || {});
      if (compound.compound && compound.error && positiveDecimal(data.选用制剂剂量) && validUnit(data.选用剂量单位)) add("原始复方剂量", `${compound.error}；当前仅使用已选有效项，原始其他项仍需核对`, "warning");
      if (compound.compound && !data.完整制剂规格) add("完整制剂规格", "复方原始规格不完整，请补充完整规格后再写入");
      if (herb && config.herbMode !== "product" && ["商品名", "生产厂家", "包装单位", "包装系数", "包装规格", "进货价格", "零售价格", "批准文号", "条形码", "货品码"].some((field) => text(data[field]))) add("范围", "草药仅基础模式仍有手动商品字段，请清空或改为基础及厂家商品模式");
      if (!positiveDecimal(data.选用制剂剂量)) add("选用制剂剂量", compound.error || "制剂剂量须为正数，请补充数值及对应单位");
      if (!validUnit(data.选用剂量单位)) add("选用剂量单位", "剂量单位缺失或不合法，须与选用剂量成对确认");
      else if (/[\/／]/.test(data.选用剂量单位)) add("选用剂量单位", "单一剂量配比值单位，请核实计量口径；不会只拆单位", "warning");
      for (const field of ["药品名称", "物品类型", "剂型", "制剂单位"]) if (!text(data[field])) add(field, `${field}不能为空`);
      if (!herb && !data.默认给药方法) add("默认给药方法", "当前工具要求默认给药方法；可在本行修正或后续字段匹配中配置");
      if (!data.处方药品) add("处方药品", "处方属性未确认，请填写或在字典映射明确确认；Excel批次不会按空值直接写为非处方药");
      else if (!["1", "2", "处方药", "非处方药"].includes(text(data.处方药品))) add("处方药品", "处方属性应为处方药/非处方药或目标1/2");
      if (!herb || config.herbMode === "product") {
        for (const field of ["生产厂家", "包装单位"]) if (!data[field]) add(field, `商品信息要求${field}`);
        if (!/^\d+$/.test(data.包装系数) || Number(data.包装系数) <= 0) add("包装系数", "包装系数须为正整数，不能从包装名称猜测");
        for (const field of ["进货价格", "零售价格"]) if (!nonnegative(data[field])) add(field, `${field}必须是非负数；未知价格不能填0`);
        if (nonnegative(data.进货价格) && nonnegative(data.零售价格) && Number(data.进货价格) > Number(data.零售价格)) add("零售价格", "进货价高于零售价，请核实同一包装基准", "warning");
        if (data.包装系数 === "1" && data.包装单位 !== data.制剂单位) add("包装系数", "系数1但包装单位与最小单位不同，请核实", "warning");
      }
      if (data.一次用量 && !nonnegative(data.一次用量)) add("一次用量", "一次用量须为数值，单位应与制剂单位一致");
      for (const field of ["药品名称", "完整制剂规格", "商品名", "包装规格", "生产厂家"]) if (data[field].length > 180) add(field, `${field}超过目标180字符限制`);
      for (const field of ["制剂单位", "选用剂量单位", "包装单位", "批准文号", "货品码"]) if (data[field].length > 64) add(field, `${field}超过目标64字符限制`);
      if (sample) add("范围", "序号为示例，是否属于正式范围需确认", "warning");
      if (voided) add("范围", "原平台作废标志为1，保留导入时请核实", "warning");
      if (original.formulaWarnings?.length) add("原表公式", `有${original.formulaWarnings.length}个外部或失效公式；本次只读取缓存值`, "warning");
      if (!ref) add("来源身份", "未唯一匹配平台ID，暂按工作表和原行号追溯本次，重复导入前须确认稳定来源身份", "warning");
      const row = { ...data, 来源唯一键: `${sheet.name}:${text(ref?.ID) || text(raw["原平台ID"]) || text(raw.ID) || `ROW:${original.number}`}`, 来源工作表: sheet.name, 原Excel行号: original.number,
        原始制剂剂量: text(raw["制剂剂量"]), 原始剂量单位: text(raw["制剂剂量单位"] || raw["剂量单位"]), 原包装单位: text(raw["包装单位"]),
        _excelDoseAudit: JSON.stringify({ originalDose: text(raw["制剂剂量"]), originalUnit: text(raw["制剂剂量单位"] || raw["剂量单位"]), selectedIndex: choice?.valid && edit.fields?.选用制剂剂量 === undefined && edit.fields?.选用剂量单位 === undefined ? doseIndex : null, selectedDose: data.选用制剂剂量, selectedUnit: data.选用剂量单位, manual: Boolean(edit.fields?.选用制剂剂量 !== undefined || edit.fields?.选用剂量单位 !== undefined), fullSpecification: data.完整制剂规格 }),
      };
      for (const [field, value] of Object.entries(original.values)) { const column = `原始·${field}`; originalColumns.add(column); row[column] = value; }
      const entry = { key, sheet: sheet.name, rowNumber: original.number, data: row, raw, compound, doseIndex, excluded, issues, derived, herb, sample, voided };
      entries.push(entry);
      if (!excluded) rows.push(row);
    }
  }
  const keys = new Map(), productCodes = new Map();
  for (const e of entries.filter((e) => !e.excluded)) { const group = keys.get(e.data.来源唯一键) || []; group.push(e); keys.set(e.data.来源唯一键, group); }
  for (const group of keys.values()) if (group.length > 1) for (const e of group) e.issues.push({ field: "来源身份", message: "本批来源唯一键重复，请核实并排除重复行", level: "error" });
  for (const e of entries.filter((e) => !e.excluded && text(e.data.货品码))) { const group = productCodes.get(e.data.货品码) || []; group.push(e); productCodes.set(e.data.货品码, group); }
  for (const group of productCodes.values()) if (group.length > 1) for (const e of group) e.issues.push({ field: "货品码", message: "本批货品码重复，可能导致不同药品被幂等跳过，请修正或排除重复记录", level: "error" });
  for (const row of rows) for (const column of originalColumns) row[column] ??= "";
  const technical = ["来源唯一键", "来源工作表", "原Excel行号", "原始制剂剂量", "原始剂量单位", "原包装单位", "_excelDoseAudit"];
  const origins = { 药品名称: "医疗物品通用名", 制剂单位: "剂型单位", 选用制剂剂量: "制剂剂量", 选用剂量单位: "制剂剂量单位", 完整制剂规格: "剂型规格", 批准文号: "批注文号" };
  const columnMetadata = [...canonical, ...technical, ...originalColumns].map((name) => ({ name, comment: name.startsWith("原始·") ? name.slice(3) : `${name}（Excel解析结果）`, sourceTable: selected.map((s) => s.name).join(" / "), sourceColumn: name.startsWith("原始·") ? name.slice(3) : origins[name] || name, mappingEligible: !technical.includes(name) }));
  const frequencySheet = workbook.sheets.find((s) => s.kind === "dictionary" && s.headers.includes("频次编码") && s.headers.includes("频次名称"));
  if (frequencySheet && !frequencySheet.truncated) columnMetadata.find((c) => c.name === "默认频次").sourceDictionary = {
    id: `excel:${frequencySheet.name}`, label: frequencySheet.name,
    items: frequencySheet.rows.map((r) => ({ key: text(r.values.频次编码), text: text(r.values.频次名称) })).filter((r) => r.key && r.text),
  };
  const active = entries.filter((e) => !e.excluded);
  const alwaysMapped = new Set(["naMed", "sdMed", "sdDose", "unitPre", "dose", "unitDose", "fgMedRx"]);
  const suggestedMapping = Object.fromEntries(Object.entries(excelFieldMappings).map(([target, source]) => [target,
    alwaysMapped.has(target) || rows.some((row) => text(row[source])) || (target === "dftUsage" && active.some((e) => !e.herb)) ? source : "",
  ]));
  return { entries, rows, columnMetadata, sourceKey: "来源唯一键", suggestedMapping, summary: {
    total: entries.length, included: active.length, excluded: entries.length - active.length,
    errors: active.filter((e) => e.issues.some((i) => i.level === "error")).length,
    warnings: active.filter((e) => e.issues.some((i) => i.level === "warning")).length,
    compounds: active.filter((e) => e.compound.compound).length,
    compoundSelected: active.filter((e) => e.compound.compound && positiveDecimal(e.data.选用制剂剂量) && validUnit(e.data.选用剂量单位)).length,
    identityDuplicates: active.filter((e) => (keys.get(e.data.来源唯一键)?.length || 0) > 1).length,
    codeDuplicates: active.filter((e) => text(e.data.货品码) && (productCodes.get(e.data.货品码)?.length || 0) > 1).length,
  } };
}
