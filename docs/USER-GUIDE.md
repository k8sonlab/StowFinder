# User guide

StowFinder keeps track of small parts (screws, nuts, bearings, cables, RC parts, oils, batteries and more) and where they are stored. Everything lives in a hierarchy: **Location → Container → Items**. Each container has a **Storage ID** such as `S11-B01` (location code + container number), which you can write on a label.

New here? The [Getting started guide](GETTING-STARTED.md) is a shorter, non-technical introduction.

Open the app in a browser; on Android you can install it like an app (see [Install as an app](#install-on-android)).

## The idea

Your stock is organised as **locations → containers → items**.

- A **location** is a place, such as `S01` ("Brown Kallax"): a shelf, a cupboard, a room.
- A **container** (a box, a drawer, a tray) lives in one location and is numbered automatically (`S01-B01`, `S01-B02`, …). It can also have a name.
- An **item** (a screw, a battery, a cable…) is stored in one container and has a quantity and notes.

Items belong to a **category**. StowFinder starts with Screws, Nuts, Bearings, Washers, RC Parts, Oils/Pastes, Batteries, Other Items and Cables, and you can change them or make your own. Each category has its own **fields**: text, dropdown, yes/no, expiry date (turns yellow and then red as it nears), whole number or decimal. A field can be marked **important**, which gives its rows a blue line and puts it in the item's name.

## Finding items

The **Items** page has the categories in a list on the left (on a phone, under **☰ Categories**), each with its own emoji. **All** shows every item. Each category shows the columns that matter for that kind of part.

- **Search** across all categories by name, size, model, notes and other parameters. Results appear shortly after you stop typing; press Enter to search at once. Type several words and every word must match, each in any field, the notes, the category or the container (`torch 2450` finds an item with "torch" in its name and 2450 in a value). Put words in double quotes to match them as one phrase (`"for the"`).
- **Sort** by clicking a column heading, and page through long lists at the bottom.
- The container column shows where the item is stored; use it to go straight to the location.

## Changing quantities

Click a quantity, type the new whole number (0 or more) and press Enter or **Save**. Escape or **Cancel** discards it. If someone else changed the same item meanwhile, you are shown the current quantity to review before saving again.

## Adding and editing items

- The add button opens a form for the current category. Drop-downs (sizes, colours, companies...) can be extended on the spot with a new value.
- **+ Add Multiple** adds several items at once.
- The edit button on a row changes any field, including moving the item to another container. The trash button deletes it after confirmation.

### A value is missing from a dropdown

Fields such as Size, Company, Model or Type are dropdowns of known values. If yours is not in the list, choose **`-- New entry --`** (the first choice under the blank one), type the name and press **Add** or Enter. The value is saved for everybody, selected for you, and nothing else in the form is lost, so you never have to leave a half-filled form. Cancel or Escape closes the box. If the name already exists (in any letter case) the existing value is used.

The same works in every dropdown of the **Add Multiple** form, and a value you add in one row is available in the other rows straight away. Fixed choices, such as *Washer* / *Bearing*, cannot be extended.

The values of a dropdown can also be changed under cog menu → **Categories** (see below). Dropdown values are always listed alphabetically, ignoring capital letters.

### Adding many at once

**+ Add Multiple** gives you a table: one row per item, with the same fields as the single form. Use **Add Row**, duplicate or remove rows, and save them together. Handy when you are sorting a new delivery.

## Locations and containers

Cog menu → **Manage Locations**.

- **New Location** creates a location with a short code (for example `S11`) and an optional description.
- Select a location to rename it, delete it, or **move all its containers** to another location.
- Under **Containers** you can add, rename, move and delete the containers of the selected location. When Storage IDs change, a **New labels** panel lets you print fresh labels.

## Location photos

Cog menu → **Location photos**. Upload a photo of a wall or a shelf unit, then draw a square over each location or container. Later, tap a square to jump to what is stored there.

## Categories and fields

Cog menu → **Categories** is where you shape your inventory.

- **Add a category** with a name and an emoji, then add its fields. A field has a label, a type and, for dropdowns, a list of values (the tick button saves a value you changed). Expiry fields have the number of days when they turn yellow and red.
- **Important** fields give a row its blue line and form the item's name.
- On the Categories page the fields start collapsed; open one (or **Expand all**) to change Important, Required, its label or its dropdown values. To change the order, drag a field by its handle or use the arrows, then press **Save order** (Cancel puts the saved order back).
- **Required** fields must be filled in before an item can be saved; they are marked with a star in the forms. An existing item that never had a value can still be saved without it, but a value can't be cleared once it is set.
- Every category has a **Name** field that you can rename, move among the other columns and mark required. It is always important and cannot be removed. It can be **Hidden** (unless it is Required) for categories where items have no useful name, such as batteries: a hidden Name is left out of the list and the forms, and the stored values are kept. Container, Quantity, Notes and Actions are always there.
- Renaming a field keeps its values. Changing a field's type is only possible while no item uses it.
- **Delete a field** that holds values: choose to move the values to another field of a matching type or into the item's notes.
- **Delete or merge a category**: you see a preview with the field mapping and the number of items. Move the items into another category (matching fields are mapped, the rest go to notes), or delete them with the category. Nothing is deleted if the counts do not add up.

## Backup and restore

Cog menu → **Admin** → **Backup & restore** (administrators only; the Admin group is hidden for everybody else). **Download** gives one JSON file with all data: categories with their fields and options, items, locations, containers and location photos. Backups from StowFinder 1.x still restore: the built-in categories are rebuilt from them. Tick *Include accounts, access levels and settings* only if you want users in the file; treat such a file as secret. **Restore** replaces everything with the file's contents in a single step, so a failed restore leaves your data unchanged.

## Accounts and access

### My account

Click the round button at the top (your initial) → **My account**: set the **name** that is shown for you, change your password (this signs out your other devices), link or unlink a Google account for one-click sign-in, or sign out.

By default there is no login. Administrators can change this under the round button → **Settings**:

| Level | Can |
| --- | --- |
| Read | look at everything |
| Write | also add, change and delete inventory |
| Admin | also manage accounts, settings, backups |

Turn on **Require login** once an administrator account exists. Passwords need 10+ characters; repeated wrong passwords pause that username for 15 minutes. You can link a Google account under **My account** if Google sign-in has been set up by whoever installed the app.

If you lock yourself out, see the recovery note in the [README](../README.md#login-accounts-and-settings).

## Themes

Cog menu → **Auto / Light / Dark**.

## Install on Android

Open the site in Chrome over HTTPS, then cog menu → **Install app** (or Chrome menu → *Install app*). Only the app shell is cached; inventory data is always live, and offline shows a notice.

## Troubleshooting

| Problem | Try |
| --- | --- |
| "Offline" notice | Check the connection; data is never cached |
| Can't edit / no Backup & restore in the cog menu | Your account level is Read, or you are not an administrator |
| A quantity edit is rejected | Someone else changed it; review the new value and save again |
| Search finds nothing | Search is case-insensitive and every word must match; try fewer words or a shorter term |

## Locked out?

If login is on and nobody can sign in, run this against the database to switch it off again:

```sql
UPDATE app_settings SET value = 'false' WHERE key = 'login_enabled';
```

## Quick answers

| I want to… | Do this |
| --- | --- |
| Add a new brand or size while adding an item | Dropdown → `-- New entry --` |
| Add 20 items quickly | **+ Add Multiple** |
| Fix a wrong stock count | Click the quantity, type, Save |
| Move a container to another location | Manage Locations → location → the move icon on the container |
| See what is in the Kallax | Location photos → the square |
| Let family look but not change | round button → Settings → login off, visitors **Read**; or accounts at **Read** level |
| Keep a safe copy | Backup & restore → Download |
