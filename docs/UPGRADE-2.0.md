# Upgrading from StowFinder 1.x to 2.0

StowFinder 2.0 replaces the fixed item types with **categories you define yourself**. Upgrading is automatic, but read this page first and take a backup.

## Before you upgrade

1. In the 1.x app open cog menu → **Backup & restore** and **Download** a backup. With PostgreSQL also take your normal `pg_dump`.
2. Keep that file. It is your way back: restore it into 1.x if you ever want to return.

## What happens on the first start of 2.0

- The database is migrated in place. Nothing is deleted.
- The tables are renamed: **shelves → `locations`**, **boxes → `containers`**. The rows, ids and Storage IDs (`S01-B01`) stay the same.
- Every built-in item type becomes a **category** with its own fields: Screws, Nuts, Bearings, Washers (split from the old Washers & Bearings), RC Parts, Oils/Pastes, Batteries, Cables and Other Items. Every old item becomes an item (an "entry") of its category, with the same id, quantity, notes and container. Parameters that had no matching field (the old `Other Items` parameters) are kept in an **Old Parameters** text field.
- The old item tables stay in the database for this release, but nothing reads them any more. They are still part of backups.

### Upgrading a running PostgreSQL deployment

The new version renames two tables, and a 1.x pod does not know the new names. With PostgreSQL the chart uses a rolling update, so for the moments before the old pods are replaced they answer requests with errors. For a clean switch, first upgrade to zero backend pods and wait until the old ones are gone, then upgrade to your normal values:

```bash
helm upgrade <release> oci://ghcr.io/k8sonlab/stowfinder --version <2.0 version> -f values.yaml \
  --set backend.replicaCount=0 --set backend.autoscaling.enabled=false --wait
kubectl get pods   # no backend pod may be left, wait until they are all gone
helm upgrade <release> oci://ghcr.io/k8sonlab/stowfinder --version <2.0 version> -f values.yaml
```

Turning the autoscaler off in the first step matters: with it on, the replica count you set is ignored. The second command brings it back with your normal values. If you skip this, the errors stop as soon as the new pods are ready. With several replicas starting together, only one runs the migration and the others wait for it.

## What changes in the app

| 1.x | 2.0 |
| --- | --- |
| Shelf → Box → Item | **Location → Container → Item** |
| Eight fixed categories | Any number of categories with your own fields (cog menu → **Categories**) |
| Field options screen | Dropdown values are edited in the category builder |
| Spreadsheet import | Removed. CSV import is planned after 2.0 |
| Item names | Every category has a **Name** field (can be required, reordered or hidden). Old items keep their values; an old item with no name can still be saved |
| Settings and My account on one page | **Settings** (administrators) and **My account** (everyone) under the round button; **Backup & restore** is in the cog menu's **Admin** group |

## What changes for scripts and integrations

- `/api/items/*` is gone. Use `/api/entries` (see the [API reference](./API.md)).
- `/api/enums/*` is gone. Dropdown values are options of a dropdown field (`/api/fields/:id/options`).
- `/api/locations/shelves` and `/api/locations/boxes` keep their paths and field names (`shelf_code`, `shelf_id`, `box_name`, `storage_id`); the terms in messages and screens are now location and container.
- Audit log actions `item.*` and `enum.*` no longer exist; items are `entry.*`.
- Backups are now version 4. 2.0 restores backups from 1.x and from the 2.0 betas. A 1.x backup rebuilds the built-in categories and their items on restore. A backup made by 2.0 cannot be restored into 1.x.

## Command line tool

The server image includes a small CLI for checking and repairing a database (`status`, `migrate`, `backup`, `restore`, `merge`, `cleanup`). See [Command line tool](INSTALL.md#command-line-tool).

## Trying it first

Before 2.0.0 was released, test builds were published as `2.0.0-beta.N` and `2.0.0-rc.N`. They show a **BETA** bar in the app. Pre-releases of later versions will do the same, so use a copy of your database to try them.
