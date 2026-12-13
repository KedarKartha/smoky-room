// Google Apps Script for the Smoky Room game: adds each flight the game sends as a row
// in this spreadsheet. Setup steps are in SETUP.md.

const SHEET = "flights";

function doPost(e) {
  const row = JSON.parse(e.postData.contents);
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);          // two friends finishing at the same moment shouldn't collide
  try {
    const book = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = book.getSheetByName(SHEET) || book.insertSheet(SHEET);
    if (sheet.getLastRow() === 0) sheet.appendRow(Object.keys(row));
    let header = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
    const missing = Object.keys(row).filter(k => !header.includes(k));     // new fields from a newer game version
    if (missing.length) {
      sheet.getRange(1, header.length + 1, 1, missing.length).setValues([missing]);
      header = header.concat(missing);
    }
    sheet.appendRow(header.map(k => k in row ? String(row[k]).slice(0, 49000) : ""));
  } finally {
    lock.releaseLock();
  }
  return ContentService.createTextOutput("ok");
}

function doGet() {
  return ContentService.createTextOutput("The Smoky Room results sheet is working.");
}
