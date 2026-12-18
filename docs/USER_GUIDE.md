# User guide

How to use Inventory App day to day. For installing and running it, see the [README](../README.md) and [DEPLOYMENT.md](../DEPLOYMENT.md).

## The idea

Your stock is organised as **shelves → boxes → items**.

- A **shelf** is a place, such as `S01` ("Brown Kallax").
- A **box** lives on one shelf and is numbered automatically (`S01-B01`, `S01-B02`, …). It can also have a name.
- An **item** (a screw, a battery, a cable…) is stored in exactly one box and has a quantity.

Items belong to a **category**: Screws, Nuts, Washers & Bearings, RC Parts, Oils/Pastes, Batteries, Other Items and Cables. Each category has its own fields (a screw has size, head and drive type; a battery has size, company, capacity and expiry date).

## Finding things

Open **Items**. Pick a category tab, or stay on all items.

- **Search** looks at names, notes, locations and the category-specific fields. It runs shortly after you stop typing; press Enter to search at once.
- **Shelf** and **Box** filters narrow the list to one place.
- Click a column heading to sort. Long lists are paged.
- The **Browse by category** panel shows how many items each category holds.

## Adding items

1. Press **+ Add Item**.
2. Pick the **Item Type**. The form changes to the fields of that type.
3. Fill in the fields, choose the **Storage / Box Location**, set the quantity and **Save**.

### A value is missing from a dropdown

Fields such as Size, Company, Model or Type are dropdowns of known values. If yours is not in the list, choose **`-- New entry --`** (the first choice under the blank one), type the name and press **Add** or Enter. The value is saved for everybody, selected for you, and nothing else in the form is lost, so you never have to leave a half-filled form. Cancel or Escape closes the box. If the name already exists (in any letter case) the existing value is used.

The same works in every dropdown of the **Add Multiple** form, and a value you add in one row is available in the other rows straight away. Fixed choices, such as *Washer* / *Bearing*, cannot be extended.

Values can also be added or removed under cog menu → **Field options**.

### Adding many at once

**+ Add Multiple** gives you a table: one row per item, with the same fields as the single form. Use **Add Row**, duplicate or remove rows, and save them together. Handy when you are sorting a new delivery.

## Changing quantities

Click a quantity in the item list, type the new number and press **Save** (or Enter). Escape cancels. Quantities are whole numbers from 0 up. If somebody else changed the same quantity in the meantime you are shown the current value and can decide again, so nobody's count is silently overwritten.

Click an item's edit button to change any other field, or delete it.

## Shelves and boxes

Open **Manage Locations** (cog menu).

- **New Shelf**: give it a code and, optionally, a description such as "Garage rack".
- **Add Box** on a shelf: the box gets the **lowest free number** on that shelf. If `B01` and `B03` exist the next box is `B02`; if `B01`–`B03` exist it is `B04`.
- **Move a box** to another shelf: it keeps its items and gets the next free number on the new shelf. Print the new label from the **New labels** panel.
- **Move all boxes** of a shelf to another shelf, rename a shelf, or delete a box, or delete a shelf once it is empty (moving all its boxes away leaves the shelf in place).

## Photos of your storage

Open **Location photos** (cog menu) to put your real storage on screen. Upload one photo for a place (for example the Kallax), then draw a square on the photo for each shelf or compartment and link it to that shelf. The squares then show where each shelf is. Photos are stored in the database, so they come with backups and work with several server replicas.

## Field options and categories

The cog menu also holds:

- **Field options**: the values behind the dropdowns, one card per kind of item. Add or delete values.
- **Categories**: add or delete categories.
- **Backup & restore** (administrators only), see below.

## Look and feel

- **Theme**: Auto (follows your device), Light or Dark, chosen in the cog menu.
- **On a phone** the layout adapts to the narrow screen.
- **Install as an app (Android)**: open the site in Chrome over HTTPS, cog menu → **Install app**. It gets a home-screen icon and opens full screen. Inventory data is never cached, so numbers are always current; with no connection the app says it is offline.

## Accounts and signing in

Out of the box there is no login and everybody can do everything. Administrators can change that under **Settings**:

| Level | Can |
| --- | --- |
| **Read** | look and search |
| **Write** | also add, change and delete inventory |
| **Admin** | also manage accounts and settings, download and restore backups |

- With login **off**, choose what visitors may do: Read, Write or Admin. An administrator can still sign in from the user menu (the circle next to the cog).
- With login **on**, everybody signs in first. Login can only be switched on after an administrator account exists. Sessions last 90 days from last use, so the Android app stays signed in.
- **My account** (user menu): change your password, or **link a Google account** so you can use *Sign in with Google*. Only accounts you or an administrator created can sign in; Google never creates accounts by itself.

Setting up Google sign-in is described in the [README](../README.md#sign-in-with-google).

## Backup and restore

Administrators only: cog menu → **Backup & restore**.

- **Download backup**: one JSON file with all inventory data, field options and photos. Tick **Include accounts, access levels and settings** to include accounts too (password hashes included, so keep that file secret).
- **Restore**: replaces *all* current data with the file, in one transaction. A failed restore changes nothing. Tick **Also restore accounts** to replace accounts as well; everybody is signed out afterwards.

Make a backup before big clean-ups, upgrades, and from time to time anyway.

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
| Move a box to another shelf | Manage Locations → shelf → the move icon on the box |
| See what is in the Kallax | Location photos → the square |
| Let family look but not change | Settings → login off, visitors **Read**; or accounts at **Read** level |
| Keep a safe copy | Backup & restore → Download |
