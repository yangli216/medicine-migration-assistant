import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, ArrowRight, CheckCircle, MagnifyingGlass, Warning, X } from "@phosphor-icons/react";
import { SearchableSelect } from "./SearchableSelect";
import { buildStandardExcelImport, excelEditableFields } from "./standardExcel";

const PAGE_SIZE = 25;
export function ExcelImportReview({ workbook, fileName, draft, onDraftChange, onAccept, onCancel, doseForms = [] }) {
  const medicineSheets = workbook.sheets.filter((s) => s.kind === "medicine");
  const genericSheets = workbook.sheets.filter((s) => s.kind === "generic");
  const standard = medicineSheets.length > 0;
  const [config, setConfig] = useState(() => draft?.config || { sheetNames: [(medicineSheets[0] || genericSheets[0])?.name].filter(Boolean), excludeExamples: true, excludeInactive: true, herbMode: "base", herbPerMinimum: false, herbDoseForm: "" });
  const [overrides, setOverrides] = useState(() => draft?.overrides || {});
  useEffect(() => { onDraftChange?.({ config, overrides }); }, [config, overrides, onDraftChange]);
  const [filter, setFilter] = useState("errors");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [focusedKey, setFocusedKey] = useState("");
  const [editField, setEditField] = useState("默认给药方法");
  const [editValue, setEditValue] = useState("");
  const result = useMemo(() => {
    if (!standard) return null;
    try { return buildStandardExcelImport(workbook, config, overrides); }
    catch (error) { return { error: error.message, entries: [], rows: [], summary: {} }; }
  }, [workbook, config, overrides, standard]);
  const selectedGeneric = genericSheets.find((s) => config.sheetNames.includes(s.name));
  const entries = result?.entries || [];
  const counts = useMemo(() => ({ all: entries.length, errors: entries.filter((e) => !e.excluded && e.issues.some((i) => i.level === "error")).length, warnings: entries.filter((e) => !e.excluded && e.issues.some((i) => i.level === "warning")).length, compound: entries.filter((e) => !e.excluded && e.compound.compound).length, excluded: entries.filter((e) => e.excluded).length }), [entries]);
  const filtered = useMemo(() => entries.filter((e) => {
    const match = filter === "all" || (filter === "excluded" ? e.excluded : !e.excluded && (filter === "compound" ? e.compound.compound : e.issues.some((i) => i.level === (filter === "errors" ? "error" : "warning"))));
    return match && `${e.data.药品名称} ${e.sheet} ${e.raw.责任单位 || ""} ${e.rowNumber} ${e.data.完整制剂规格}`.toLowerCase().includes(query.trim().toLowerCase());
  }), [entries, filter, query]);
  const lastPage = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, lastPage);
  const visible = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const focused = entries.find((e) => e.key === focusedKey);
  function patch(key, changes) { setOverrides((current) => ({ ...current, [key]: { ...current[key], ...changes } })); }
  function chooseDose(e, value) {
    setOverrides((current) => {
      const fields = { ...current[e.key]?.fields };
      delete fields.选用制剂剂量; delete fields.选用剂量单位;
      return { ...current, [e.key]: { ...current[e.key], doseIndex: Number(value), fields } };
    });
  }
  function openEditor(e, field = "默认给药方法") { setFocusedKey(e.key); setEditField(field); setEditValue(e.data[field] || ""); }
  function accept() {
    if (standard) {
      if (!result?.rows.length || result.error || result.summary.identityDuplicates || result.summary.codeDuplicates) return;
      onAccept(result, config);
    } else if (selectedGeneric && !selectedGeneric.truncated && selectedGeneric.totalRows <= 10000) {
      onAccept({ rows: selectedGeneric.rows.map((r) => r.values), sourceKey: selectedGeneric.headers.includes("ID") ? "ID" : "", summary: { included: selectedGeneric.totalRows }, generic: true }, config);
    }
  }
  return <div className="excel-import-review">
    <div className="excel-review-heading"><div><strong>{fileName}</strong><p>选择本批药品表，先查看格式问题。原值、Excel行号和选用剂量会一起保存在来源审计中。</p></div><button className="button button--secondary button--compact" onClick={onCancel}><X size={16} />更换文件</button></div>
    <div className="excel-sheet-list" aria-label="选择Excel工作表">
      {standard ? medicineSheets.map((sheet) => <label key={sheet.name}><input type="checkbox" checked={config.sheetNames.includes(sheet.name)} onChange={(event) => { setPage(1); setConfig((c) => ({ ...c, sheetNames: event.target.checked ? [...c.sheetNames, sheet.name] : c.sheetNames.filter((n) => n !== sheet.name) })); }} /><strong>{sheet.name}</strong><span>{sheet.totalRows.toLocaleString()}行</span></label>) : <SearchableSelect value={config.sheetNames[0] || ""} ariaLabel="选择数据工作表" options={genericSheets.map((s) => ({ value: s.name, label: `${s.name}（${s.totalRows}行）` }))} onChange={(name) => setConfig((c) => ({ ...c, sheetNames: [name] }))} />}
      <small>平台、字典和原始快照作为参照，不计入本批药品。</small>
    </div>
    {!standard && !genericSheets.length && <div role="alert" className="excel-error">工作簿只有参照工作表，未找到可导入的数据表，请检查药品表头。</div>}
    {standard && <>
      <div className="excel-import-options">
        <label><input type="checkbox" checked={config.excludeExamples} onChange={(e) => setConfig((c) => ({ ...c, excludeExamples: e.target.checked }))} />排除“示例”记录</label>
        <label><input type="checkbox" checked={config.excludeInactive} onChange={(e) => setConfig((c) => ({ ...c, excludeInactive: e.target.checked }))} />排除原平台作废记录</label>
        <details><summary>草药与解析口径</summary><div className="excel-herb-options">
          <label>草药迁入内容<SearchableSelect ariaLabel="草药迁入内容" value={config.herbMode} onChange={(v) => setConfig((c) => ({ ...c, herbMode: v }))} options={[{ value: "base", label: "仅基础目录" }, { value: "product", label: "基础目录及厂家商品" }]} /></label>
          <label>草药统一剂型<SearchableSelect ariaLabel="草药统一剂型" allowCustom value={config.herbDoseForm} onChange={(v) => setConfig((c) => ({ ...c, herbDoseForm: v }))} options={doseForms.map((value) => ({ value, label: value }))} placeholder="按实际目标剂型确认" /></label>
          <label><input type="checkbox" checked={config.herbPerMinimum} onChange={(e) => setConfig((c) => ({ ...c, herbPerMinimum: e.target.checked }))} />确认草药按每1最小单位建档（非临床一次用量）</label>
          <small>草药最小单位仅从唯一对应的平台记录找回；不把kg直接当作g。仅基础模式不填写商品、厂家和价格。</small>
        </div></details>
      </div>
      {result?.error ? <div role="alert" className="excel-error">{result.error}</div> : <>
        <div className="excel-review-stats"><span>本批 <strong>{result.summary.included || 0}</strong>行</span><span>格式/必填待修正 <strong>{counts.errors}</strong>行</span><span>需核对 <strong>{counts.warnings}</strong>行</span><span>复方待核 <strong>{counts.compound}</strong>行</span><span>排除 <strong>{counts.excluded}</strong>行</span></div>
        {result.summary.identityDuplicates > 0 && <div role="alert" className="excel-error">有{result.summary.identityDuplicates}行来源唯一键重复，请先核实并取消纳入重复行。</div>}
        {result.summary.codeDuplicates > 0 && <div role="alert" className="excel-error">有{result.summary.codeDuplicates}行货品码重复，请先修正货品码或取消纳入重复记录，避免药品被错误跳过。</div>}
        <p className="excel-review-note"><Warning size={16} />复方默认选第1项，剂量和单位同步切换，完整规格保留。当前为来源格式预检；后续仍须匹配新系统字典和完整校验。</p>
        <div className="excel-review-toolbar"><div className="excel-filter-buttons">{[["errors", "待修正"], ["warnings", "需确认"], ["compound", "复方"], ["excluded", "已排除"], ["all", "全部"]].map(([value, label]) => <button key={value} className={`button button--compact ${filter === value ? "button--primary" : "button--secondary"}`} onClick={() => { setFilter(value); setPage(1); }}>{label} {counts[value]}</button>)}</div><label className="excel-review-search"><MagnifyingGlass size={16} /><input aria-label="搜索Excel药品" placeholder="药品、责任单位、规格或原行号" value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} /></label></div>
        {focused && <div className="excel-row-editor">
          <div><strong>{focused.data.药品名称} · {focused.sheet} 第{focused.rowNumber}行</strong><button className="button button--secondary button--compact" onClick={() => setFocusedKey("")}>收起</button></div>
          <p>完整规格：{focused.data.完整制剂规格 || "未提供"} · 厂家：{focused.data.生产厂家 || "未提供"} · 制剂单位：{focused.data.制剂单位 || "未提供"}</p>
          <div className="excel-row-edit-fields"><SearchableSelect ariaLabel="要修正的Excel字段" value={editField} options={excelEditableFields} onChange={(f) => { setEditField(f); setEditValue(focused.data[f] || ""); }} /><input aria-label="Excel字段修正值" value={editValue} onChange={(e) => setEditValue(e.target.value)} /><button className="button button--primary button--compact" onClick={() => patch(focused.key, { fields: { ...overrides[focused.key]?.fields, [editField]: editValue } })}>应用修正</button></div>
          <small>只修正本批解析结果，原Excel不变。重新选择复方项会同时替换剂量和单位的手动值。</small>
        </div>}
        <small className="excel-scroll-cue">左右滚动查看完整规格、单位、厂家及校验原因；所有记录均可分页查看。</small>
        <div className="excel-review-table-wrap" tabIndex="0"><table className="excel-review-table"><thead><tr><th>本批</th><th>药品与来源</th><th>完整规格 / 制剂单位 / 厂家</th><th>原始剂量与单位</th><th>开立选用剂量（成对选择）</th><th>预检问题与推导依据</th><th>修正</th></tr></thead><tbody>{visible.map((e) => <tr key={e.key} className={e.excluded ? "excel-excluded-row" : ""}>
          <td><input type="checkbox" aria-label={`纳入${e.sheet}第${e.rowNumber}行`} checked={!e.excluded} onChange={(event) => patch(e.key, { excluded: !event.target.checked })} /></td>
          <td><strong>{e.data.药品名称 || "未提供名称"}</strong><small>{e.raw.责任单位} · {e.sheet} 第{e.rowNumber}行</small></td>
          <td>{e.data.完整制剂规格 || "规格未提供"}<small>制剂单位：{e.data.制剂单位 || "未提供"} · {e.data.生产厂家 || (e.herb ? "草药基础目录" : "厂家未提供")}</small></td>
          <td>{e.data.原始制剂剂量 || "空"}<small>{e.data.原始剂量单位 || "单位为空"}</small></td>
          <td>{e.compound.compound && e.compound.options.length ? <SearchableSelect ariaLabel={`${e.data.药品名称}第${e.rowNumber}行选用剂量`} value={String(e.doseIndex)} onChange={(v) => chooseDose(e, v)} options={e.compound.options.map((o) => ({ value: String(o.index), label: `第${o.index + 1}项：${o.value || "空"} ${o.unit || "单位空"}`, disabled: !o.valid }))} /> : <strong>{e.data.选用制剂剂量 || "待修正"} {e.data.选用剂量单位}</strong>}<small>当前：{e.data.选用制剂剂量 || "空"} {e.data.选用剂量单位}</small></td>
          <td>{e.issues.map((i, n) => <button key={`${i.field}-${n}`} className={`excel-issue excel-issue--${i.level}`} onClick={() => openEditor(e, excelEditableFields.includes(i.field) ? i.field : "默认给药方法")}>{i.field}：{i.message}</button>)}{!e.issues.length && <span className="excel-ready"><CheckCircle size={15} />来源格式预检通过</span>}{e.derived.length > 0 && <details><summary>{e.derived.length}项整理依据</summary>{e.derived.map((line) => <small key={line}>{line}</small>)}</details>}</td>
          <td><button className="button button--secondary button--compact" onClick={() => openEditor(e)}>修正本行</button></td>
        </tr>)}</tbody></table>{!visible.length && <p className="excel-empty">当前筛选没有记录；可切换“全部”查看。</p>}</div>
        <div className="excel-pagination"><span>筛选 {filtered.length} / {entries.length}行 · 第{currentPage} / {lastPage}页</span><button className="button button--secondary button--compact" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>上一页</button><button className="button button--secondary button--compact" disabled={currentPage >= lastPage} onClick={() => setPage(currentPage + 1)}>下一页</button></div>
      </>}
    </>}
    <div className="screen-actions"><button className="button button--secondary" onClick={onCancel}><ArrowLeft size={16} />重新选择文件</button><button className="button button--primary" disabled={standard ? !result?.rows.length || Boolean(result?.error) || Boolean(result?.summary.identityDuplicates) || Boolean(result?.summary.codeDuplicates) : !selectedGeneric || selectedGeneric.truncated || selectedGeneric.totalRows > 10000} onClick={accept}>读取{standard ? result?.summary.included || 0 : selectedGeneric?.totalRows || 0}行并进入字段匹配<ArrowRight size={17} /></button></div>
  </div>;
}
