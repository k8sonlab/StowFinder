import readExcelFile from 'read-excel-file/node';

// Turn a sheet's 2D array (first row = headers) into objects keyed by header,
// skipping empty cells and blank rows so rows look like the old sheet_to_json output.
export function rowsToObjects(data) {
  if (!data || data.length === 0) return [];
  const headers = data[0].map(h => (h === null || h === undefined ? '' : String(h).trim()));
  const rows = [];
  for (const cells of data.slice(1)) {
    const row = {};
    cells.forEach((value, index) => {
      if (value !== null && value !== undefined && value !== '' && headers[index]) {
        row[headers[index]] = value;
      }
    });
    if (Object.keys(row).length > 0) rows.push(row);
  }
  return rows;
}

// Read every sheet of an .xlsx file: { SheetNames: [...], Sheets: { name: [rowObject, ...] } }
export async function readWorkbook(filePath) {
  const sheets = await readExcelFile(filePath);
  const workbook = { SheetNames: [], Sheets: {} };
  for (const { sheet, data } of sheets) {
    workbook.SheetNames.push(sheet);
    workbook.Sheets[sheet] = rowsToObjects(data);
  }
  return workbook;
}
