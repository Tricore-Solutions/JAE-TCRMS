# JAE TRMS v2.4.0

---

### Features
- **Team filter** — Training Records now includes a Team filter, and team names are shown in a consistent format
- **Custom validity** — Validity can be entered manually, such as 10 days or 22 days, when a preset option does not apply
- **Process classification options** — Critical, Difficult, Easy, and Special are now available in the Process Classification dropdown when adding a training record
- **No expiry** — The Validity field includes a No Expiry option, and the expiration date shows None
- **External viewer** — The external viewer now matches the Training Records layout and filters. Add, edit, archive, and remarks actions are not available in this view
- **Encoder archive** — Encoders can archive records from the Encoder dashboard

### Bug Fixes / UI Adjustments
- **Import validity** — After an Excel import, validity now shows the value from the file instead of "No Expiration" when a validity was provided. The expiration date remains correct
- **Reports by category** — Reports now update immediately when the category filter changes
- **Excel export** — The exported Excel file no longer includes Worker Line Status
- **Excel dates and extra columns** — Import accepts YYYY-MM-DD and MM/DD/YYYY. Export headers show the date format, the file name includes the export time, and unrecognized columns are ignored and listed in the import summary
