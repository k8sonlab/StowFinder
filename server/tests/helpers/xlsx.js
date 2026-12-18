import writeExcelFile from 'write-excel-file/node';

// Write { sheetName: [rowObject, ...] } to an .xlsx file, one header row per sheet.
export async function writeWorkbook(file, sheets) {
  const entries = Object.entries(sheets).map(([sheet, rows]) => {
    const headers = [...new Set(rows.flatMap(row => Object.keys(row)))];
    const data = [
      headers.map(header => ({ value: header })),
      ...rows.map(row => headers.map(header => (row[header] === undefined ? null : { value: row[header] })))
    ];
    return { sheet, data };
  });
  await writeExcelFile(entries).toFile(file);
}
