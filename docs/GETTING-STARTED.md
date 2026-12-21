# Getting started with StowFinder

This page is for everyone who uses StowFinder at home: finding things, putting things away and, if you are the one who sets it up, creating your own kinds of items. You do not need any technical knowledge. If you install or run the server, see the [installation guide](INSTALL.md) and the [full user guide](USER-GUIDE.md).

## How StowFinder thinks

Everything you own is stored **somewhere**, and StowFinder remembers where.

- A **location** is a place: a shelf, a cupboard, a room. Example: "Garage Kallax".
- A **container** is a box, drawer or tray inside a location. StowFinder numbers them for you, so the third container on shelf `S01` is `S01-B03`. That is the **Storage ID**: write it on the container.
- An **item** is the thing itself, such as a bag of M4 screws or a pack of AA batteries. It sits in one container and has a quantity and optional notes.
- Every item belongs to a **category** (Batteries, Screws, Spices…). The category decides which details you can fill in.

## Finding an item

Open StowFinder in your browser. The list on the left shows your categories (on a phone, tap **☰ Categories**). **All** shows everything.

![The home page with the category list on the left and a search box on top](assets/getting-started/home.png)

**To search**, type in the *Search items* box. The results appear a moment after you stop typing, or press Enter.

- Type several words and **every word must match** somewhere on the item: its details, its notes, its category or its container. `torch 2450` finds the item that has "torch" and "2450" anywhere.
- Put words in **"double quotes"** to look for them exactly as written, in that order: `"for the torch"`.
- Capital letters do not matter.

![Searching for torch](assets/getting-started/search.png)

The tiles under the search box show how many matches each category has. Click one, or click a category on the left, to see them.

To narrow down further, use the *Location* and *Container* boxes next to the search box.

**To see where something is**, look at the container column in the list. It tells you the Storage ID and where that container lives.

### Reading the list

![The Batteries category with a red expiry date](assets/getting-started/category.png)

- **Click a column heading** to sort by it.
- A **blue** column holds the *important* details, the ones that name the item.
- An **expiry date** turns **yellow** when it is getting close and **red** when it has passed.

## Putting things in and taking things out

### Changing how many you have

Click the **quantity**, type the new number and press Enter (or **Save**). Escape cancels. If someone else changed the same item a moment ago, StowFinder shows you the new number first so nobody's change is lost.

### Adding an item

1. Open the category the item belongs to (or **All**).
2. Click **+ Add Item**.
3. Fill in what you know. The **Container** is required, and so is any field marked with a star (see *Required* below).
4. Click **Save**.

![The Add New Item form for batteries](assets/getting-started/add-item.png)

Several things to know:

- **A dropdown does not have the value you need?** Choose **-- New entry --** at the top of the list, type the new value and press Add. Everyone can use it from now on and nothing you already typed is lost.
- **Adding many things at once?** Use **+ Add Multiple**. It gives you a table with one row per item.
- Apart from the container and the starred fields, everything is optional, so add what you know now and come back later.
- Dropdown values are always listed alphabetically.

### Moving an item

Click the **edit** button on its row and choose another **Container**. Save. To move a whole container to a different location, see below.

### Removing an item

Click the **bin** button on its row and confirm. If you simply used the last one, set the quantity to 0 instead, so you remember you need more.

## Locations and containers

Open the cog menu (top right) and choose **Manage Locations**.

- **New Location**: give it a short code such as `S01` and a description such as "Garage Kallax".
- Pick a location to add **containers** to it, rename them, or **move all its containers** to another location.
- When a Storage ID changes, StowFinder offers new labels to print.

**Location photos** (cog menu) lets you upload a photo of a wall or shelf and draw a square over each container. Later you can tap the square to see what is inside.

## Making your own kinds of items (categories and fields)

StowFinder comes with categories for screws, nuts, bearings, batteries and so on, but you can add your own: tools, spices, books, camping gear, anything. You need **write** access for this (see [who can do what](#who-can-do-what)).

Open the cog menu and choose **Categories**.

![The category screen with a Spices category and five fields](assets/getting-started/category-builder.png)

### 1. Create the category

1. Pick an **emoji** with the small button at the top. It shows up in the list on the left.
2. Type a **name**, for example `Spices`.
3. Click **Add category**.

The new category appears in the list. Select it to give it fields.

### 2. Add fields

A **field** is one detail you want to remember about every item in the category. Every item already has a quantity, a container and notes, so you only add what is special about your things. Click **Add field**, give it a label, and choose what kind of field it is:

| Kind | Use it for | Example |
| --- | --- | --- |
| **Text** | Anything you type freely | Spice name, serial number |
| **Dropdown menu** | A short list of choices you pick from | Form: Whole, Ground, Flakes |
| **True / false** | A tick box | Organic, Rechargeable |
| **Expiration date** | A date that matters | Best before |
| **Whole number** | Counts without decimals | Capacity (mAh), pages |
| **Decimal number** | Numbers with a fraction | Length in metres, weight in kg |

Things to know about each kind:

- **Dropdown menu:** add the values under the field (type a value and click **Add**). You can also add new values while you are adding an item, as described above. Click the bin next to a value to remove it.
- **Expiration date:** choose after how many days **before** the date it turns **yellow**, and when it turns **red** (`0` means on the date itself). In the screenshot, *Best before* turns yellow 60 days ahead and red on the day.
- **Important:** tick it on the fields that identify the item, such as the spice name. Important details are shown in blue and make up the item's name in lists. Pick one to three.
- **Required:** tick it on a field that must always be filled in. It gets a star in the forms and an item cannot be saved without it. Old items that never had a value can still be saved, but a value cannot be cleared once it is set.
- **Name:** every category has a **Name** field. You can rename it, move it among the other columns and make it required, but not remove it. If a category does not need a name (batteries, for example), tick **Hidden** and it disappears from the list and the forms. A required Name cannot be hidden.
- The fields start **collapsed** so the list stays short: click a field to open it, or use **Expand all** / **Collapse all**.
- To change the **order**, drag a field by its handle (⠿) or use the up and down arrows, then click **Save order**. **Cancel** puts the saved order back.
- You can rename a field at any time; the values stay. You can only change its *kind* while no item uses it.

### 3. Add items to it

Back on the home page your new category is in the list. Open it and click **+ Add Item**: the form now has exactly the fields you created.

### Changing or removing a field

- **Rename or reorder:** open the field to rename it; drag it (or use the arrows) and **Save order** to move it.
- **Delete a field that already holds values:** StowFinder asks where the values should go. You can move them into another field of the same kind, or into the item's notes so nothing is lost.

### Deleting or merging a category

Select the category and click **Delete category**.

![Choosing what happens to the items of a deleted category](assets/getting-started/delete-category.png)

StowFinder first shows how many items are in it and gives you two choices:

1. **Move the items to another category.** Pick the target. For every field of the old category, choose which field of the new one it **goes into**. Matching fields are preselected; anything you set to *Do not keep* is lost, and a red line tells you how many values that is. Quantity, notes and container always travel with the item. This is also how you **merge** two categories.
2. **Delete the items too.**

Read the summary at the bottom before you confirm. If the numbers do not add up, nothing is changed.

## The small badges at the top

Sometimes a small coloured badge appears next to the cog button.

| Badge | Meaning |
| --- | --- |
| ![RO badge](assets/getting-started/badge-ro.png) **RO** (yellow) | **Read only.** You can look at everything, but not change anything. Ask an administrator for write access if you need it. |
| ![NoAdmin badge](assets/getting-started/badge-noadmin.png) **NoAdmin** (red) | **Nobody is in charge yet.** No accounts exist, so anyone who can open the page can change everything. Click it to create the administrator account. |

If you see neither, everything is fine.

## Who can do what

| Level | What you can do |
| --- | --- |
| Read (**RO**) | Look and search |
| Write | Also add, change and delete items, locations and categories |
| Admin | Also manage accounts, settings and backups |

The person who installed StowFinder can turn on sign-in so that family members need an account. Administrators hand out the levels under the round button at the top → **Settings**.

## My account

Click the round button at the top right (it shows your initial) and choose **My account**. There you can:

- change the **name** that StowFinder shows for you,
- change your **password** (this signs you out on your other devices),
- connect your **Google account** for one-click sign-in, if it has been set up,
- **sign out**.

## Tips

- **Label your containers** with their Storage ID, for example `S01-B03`. When you are putting something away, you then only need to read the label.
- **Install it like an app on your phone.** In Chrome on Android, open the cog menu and choose **Install app**. It needs a secure (`https`) address.
- **Dark mode:** cog menu → **Auto / Light / Dark**.
- **Back up regularly.** An administrator can download one file with all your data under cog menu → **Admin** → **Backup & restore**.
- **Something looks wrong?** Search by fewer words. Every word must match, so a long search may find nothing.

## Quick answers

| I want to… | Do this |
| --- | --- |
| Find where something is | Type it in the search box |
| Fix a wrong stock count | Click the quantity, type, Save |
| Add something that is not in a dropdown | Dropdown → **-- New entry --** |
| Add 20 things quickly | **+ Add Multiple** |
| Track a new kind of thing | Cog menu → **Categories** → name + emoji → **Add category** → **Add field** |
| Merge two categories | Select one → **Delete category** → move the items to the other |
| Move a container to another location | Cog menu → **Manage Locations** |
| Understand a badge at the top | See [The small badges](#the-small-badges-at-the-top) |
