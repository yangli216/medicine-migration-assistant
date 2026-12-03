import { readExcelWorkbook } from "./excelImport.js";
self.onmessage = async ({ data }) => {
  try { self.postMessage({ workbook: await readExcelWorkbook(data) }); }
  catch (error) { self.postMessage({ error: error.message || String(error) }); }
};
