import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { parseExcelFile } from '../src/excelImport.js';

test('imports the data sheet while preserving duplicate columns and identifiers', async () => {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('目录');
  sheet.addRow([' ', 'ID', '剂型代码', '重复', '重复']);
  sheet.addRow([1, 'XY1', 39, '甲', '乙']);
  sheet.getCell('C2').numFmt = '000';
  workbook.addWorksheet('SQL Statement').addRow(['select *']);
  const result = await parseExcelFile(await workbook.xlsx.writeBuffer());
  assert.equal(result.sourceKey, 'ID');
  assert.equal(result.rows[0]['剂型代码'], '039');
  assert.equal(result.rows[0]['重复'], '甲');
  assert.equal(result.rows[0]['重复（2）'], '乙');
});

test('requires a single data sheet', async () => {
  const workbook = new ExcelJS.Workbook();
  for (const name of ['一', '二']) { const sheet = workbook.addWorksheet(name); sheet.addRow(['ID', '名称']); sheet.addRow(['1', '药品']); }
  await assert.rejects(parseExcelFile(await workbook.xlsx.writeBuffer()), /多个数据工作表/);
});
