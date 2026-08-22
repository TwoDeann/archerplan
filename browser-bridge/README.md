# ArcherPlan read-only Chrome bridge

This optional unpacked extension is the live ArcherEye path for the PC app.

1. Start ArcherPlan with `Start-ArcherPlan.cmd`.
2. In Chrome, open `chrome://extensions`, enable Developer mode, and choose **Load unpacked**.
3. Select this `browser-bridge` folder.
4. Open an ArcherEye professor profile or professor search-result page. Version 0.2 syncs the visible result automatically while ArcherPlan is running, preserving the source name format used by ArcherEye.
5. Use the extension popup only when you want to retry the sync manually, then click **Refresh data** in ArcherPlan.

The bridge executes a read-only extractor against the visible professor page or search-result card and posts only the parsed public signals (source full name, page URL, percentages or Yes/No values, workload, and review count) to the local app. It does not read cookies, passwords, local storage, or DLSU credentials.
