/** The Google Apps Script people paste into their sheet. It sends rows added since last time, every 5 minutes. */
export const sheetScript = (url: string, key: string) => `const PRISM_URL = ${JSON.stringify(url)};
const PRISM_KEY = ${JSON.stringify(key)}; // Keep this private

// Run this once. It sends the leads already here, then checks for new ones every 5 minutes.
function startPrism() {
  ScriptApp.getProjectTriggers().forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger("sendNewLeads").timeBased().everyMinutes(5).create();
  PropertiesService.getScriptProperties().deleteAllProperties();
  sendNewLeads();
}

function sendNewLeads() {
  const saved = PropertiesService.getScriptProperties();
  SpreadsheetApp.getActive().getSheets().forEach((sheet) => {
    const rows = sheet.getDataRange().getValues();
    const name = "sent" + sheet.getSheetId();
    let next = Number(saved.getProperty(name) || 1);
    if (next > rows.length) next = 1; // rows were deleted: start over, Prism skips what it has
    while (next < rows.length) {
      const batch = rows.slice(next, next + 100);
      UrlFetchApp.fetch(PRISM_URL, {
        method: "post",
        contentType: "application/json",
        headers: { Authorization: "Bearer " + PRISM_KEY },
        payload: JSON.stringify({ rows: [rows[0]].concat(batch) }),
      });
      next += batch.length;
      saved.setProperty(name, String(next));
    }
  });
}
`;
