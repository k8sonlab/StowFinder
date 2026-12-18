# User guide

Inventory keeps track of small parts (screws, nuts, bearings, cables, RC parts, oils, batteries and more) and where they are stored. Everything lives in a hierarchy: **Shelf → Box → Items**. Each box has a **Storage ID** such as `S11-B01` (shelf code + box number), which you can write on a label.

Open the app in a browser; on Android you can install it like an app (see [Install as an app](#install-on-android)).

## Finding items

The **Items** page has one tab per category (Screws, Nuts, Bearings, Cables, ...). Each tab shows the columns that matter for that kind of part.

- **Search** across all categories by name, size, model, notes and other parameters. Results appear shortly after you stop typing; press Enter to search at once.
- **Sort** by clicking a column heading, and page through long lists at the bottom.
- The box column shows where the item is stored; use it to go straight to the shelf.

## Changing quantities

Click a quantity, type the new whole number (0 or more) and press Enter or **Save**. Escape or **Cancel** discards it. If someone else changed the same item meanwhile, you are shown the current quantity to review before saving again.

## Adding and editing items

- The add button opens a form for the current category. Drop-downs (sizes, colours, companies...) can be extended on the spot with a new value.
- **+ Add Multiple** adds several items at once.
- The edit button on a row changes any field, including moving the item to another box. The trash button deletes it after confirmation.

## Shelves and boxes

Cog menu → **Manage Locations**.

- **New Shelf** creates a shelf with a short code (for example `S11`).
- Select a shelf to rename it, delete it, or **move all its boxes** to another shelf.
- Under **Boxes** you can add, rename, move and delete boxes of the selected shelf. When Storage IDs change, a **New labels** panel lets you print fresh labels.

## Location photos

Cog menu → **Location photos**. Upload a photo of a wall or shelf unit, then draw a square over each shelf or box. Later, tap a square to jump to what is stored there.

## Categories and field options

Cog menu → **Categories** lets you add or remove categories. **Field options** manages the drop-down values for each kind of item (head types, colours, sizes, companies...).

## Backup and restore

Cog menu → **Backup & restore** (administrators only). **Download** gives one JSON file with all data and location photos. Tick *Include accounts, access levels and settings* only if you want users in the file; treat such a file as secret. **Restore** replaces everything with the file's contents in a single step, so a failed restore leaves your data unchanged.

## Accounts and access

By default there is no login. Administrators can change this under cog menu → **Settings**:

| Level | Can |
| --- | --- |
| Read | look at everything |
| Write | also add, change and delete inventory |
| Admin | also manage accounts, settings, backups |

Turn on **Require login** once an administrator account exists. Passwords need 10+ characters; repeated wrong passwords pause that username for 15 minutes. You can link a Google account under **Settings → My account** if Google sign-in has been set up by whoever installed the app.

If you lock yourself out, see the recovery note in the [README](../README.md#login-accounts-and-settings).

## Themes

Cog menu → **Auto / Light / Dark**.

## Install on Android

Open the site in Chrome over HTTPS, then cog menu → **Install app** (or Chrome menu → *Install app*). Only the app shell is cached; inventory data is always live, and offline shows a notice.

## Troubleshooting

| Problem | Try |
| --- | --- |
| "Offline" notice | Check the connection; data is never cached |
| Can't edit / no Backup tab | Your account level is Read, or you are not an administrator |
| A quantity edit is rejected | Someone else changed it; review the new value and save again |
| Search finds nothing | Search is case-insensitive; try a shorter term or another category |
