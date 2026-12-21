# API reference

JSON over HTTP, all under `/api` unless noted. Send `Content-Type: application/json` for request bodies. Errors are `{ "error": "message" }` with a suitable status code; every response carries an `X-Request-Id` header that also appears in the access and audit logs.

## Access levels

| Level needed | Requests |
| --- | --- |
| none | `GET /healthz`, `GET /healthz/ready`, `GET /api/health`, `GET /api/auth/session`, `POST /api/auth/login`, `GET /api/auth/oidc/start`, `GET /api/auth/oidc/callback` |
| read | every other `GET` |
| write | `POST`, `PUT`, `PATCH`, `DELETE` on inventory data (items, categories, locations, containers, photos) |
| admin | everything under `/api/users`, `/api/settings` and `/api/backup` |

Who counts as which level depends on the login settings, see [Accounts](../README.md#login-accounts-and-settings). A missing sign-in answers `401`, too low a level `403`. Browsers send the session cookie automatically; for scripts, `POST /api/auth/login` and reuse the cookie.

## Health

| Method and path | Purpose |
| --- | --- |
| `GET /healthz` | liveness: 200 while the process runs |
| `GET /healthz/ready` | readiness: 200 when the database answers, otherwise 503 |
| `GET /api/health` | simple API health answer |

## Categories

| Method and path | Purpose |
| --- | --- |
| `GET /api/categories` | list (each has an optional `emoji`) |
| `POST /api/categories` | create (`name`, optional `emoji`) |
| `PUT /api/categories/:id` | rename or change `emoji` / `sort_order` |
| `DELETE /api/categories/:id` | delete; refused with `409` while the category still has items made with custom fields |
| `GET /api/categories/:id/fields` | the fields the category defines, in display order |
| `POST /api/categories/:id/fields` | add a field |

## Fields and items

A category defines its own fields. Every item also has a quantity, notes and an optional container. Items are called `entries` in the API. The 1.x item routes (`/api/items`) and the field option lists (`/api/enums`) are gone: dropdown values are the options of a dropdown field.

A field has a `type` of `text`, `dropdown`, `boolean`, `expiry`, `integer` or `decimal`; a stable `key` (made from the label, never changes when you rename it); `is_important` (shown highlighted in lists); `is_required` (an item cannot be created without a value, or have it cleared); `is_core` (the category's Name field: always important, always text, cannot be deleted); `is_hidden` (only the core Name field, and not while it is required: left out of lists and forms); and, for `expiry` fields, `yellow_days` and `red_days`. Dropdown fields have `options`.

| Method and path | Purpose |
| --- | --- |
| `GET /api/fields/:id` | one field with its options |
| `PUT /api/categories/:id/fields/order` | save the order of all the fields at once: `{ "field_ids": [...] }` lists every field of the category exactly once (`409` when the list is out of date) |
| `PUT /api/fields/:id` | change `label`, `is_important`, `is_required`, `sort_order`, thresholds; the type only while the field has no values (`409` with `in_use` otherwise) |
| `DELETE /api/fields/:id` | delete; with values it answers `409` and `in_use` unless `?force=true`, which deletes the values too |
| `POST /api/fields/:id/options` | add a dropdown value (`value`) |
| `PUT /api/fields/options/:optionId` | rename a value (items using it follow) or change `sort_order` |
| `DELETE /api/fields/options/:optionId` | remove a value; `409` and `in_use` while items use it unless `?force=true`, which clears it from them |
| `GET /api/entries` | list; filters `category_id`, `container_id` and `search` (notes, every field value, category, container; space-separated words are ANDed, each may match any of them, `"quoted text"` matches as a phrase, at most 10 terms) |
| `GET /api/entries/:id` | one item |
| `POST /api/entries` | create: `category_id`, optional `quantity`, `notes`, `container_id`, and `values` as an object keyed by field key |
| `PUT /api/entries/:id` | change what is sent; in `values` a blank value clears that field; the category cannot change |
| `PATCH /api/entries/:id/quantity` | `{ quantity, expected_quantity }`; `409` with the current quantity if it changed meanwhile |
| `DELETE /api/entries/:id` | delete |

Values are checked against the field: dropdown values must be one of the options, `expiry` is `YYYY-MM-DD`, `integer` must be whole, and unknown keys are rejected. An item's `display_name` is its important fields joined, or the category name when there are none. Backups include these tables, and 1.x backups still restore (the built-in categories are rebuilt from them).

## Locations and containers

A location (a shelf, a cupboard, a room) holds containers (boxes, drawers, trays), and a container holds items. The database tables are `locations` and `containers`; the paths below and the field names (`shelf_code`, `shelf_id`, `box_name`, `storage_id`) are unchanged from 1.x.

| Method and path | Purpose |
| --- | --- |
| `GET /api/locations/shelves` | list locations |
| `POST /api/locations/shelves` | create a location |
| `PUT /api/locations/shelves/:id` | rename or re-describe a location |
| `PUT /api/locations/shelves/:id/move-boxes` | move every container of a location to another location (`{ "shelf_id": … }` is the target); answers `{ "moved": [old and new labels] }` |
| `DELETE /api/locations/shelves/:id` | delete an empty location |
| `GET /api/locations/boxes` | list containers |
| `GET /api/locations/boxes/shelf/:shelf_id` | containers of one location |
| `GET /api/locations/shelves/:id/next-container-id?type_id=` | the ID a new container of this type would get in the location |
| `POST /api/locations/boxes` | create a container (`type_id` optional, default: the first container type); it gets the lowest free number for its type letter in its location, e.g. `S01-T03` |
| `PUT /api/locations/boxes/:id` | update a container; `type_id` changes its type and `rename_id: true` also gives it an ID with the new letter (otherwise the ID stays) |
| `PUT /api/locations/boxes/:id/move` | move a container to another location (`{ "shelf_id": … }`); it takes the next free number there |
| `DELETE /api/locations/boxes/:id` | delete a container |

## Container types

A container type is a single letter plus a name (`B` Boxes, `T` Trays ...). The letter starts the ID of new containers (`S01-T03`) and is numbered separately per letter. Every container has a type; existing containers are Boxes. Changing a letter never renames existing containers.

| Method and path | Purpose |
| --- | --- |
| `GET /api/container-types` | list types in order, with `container_count` |
| `POST /api/container-types` | add a type (`code`: one letter A-Z, `name`) |
| `PUT /api/container-types/:id` | change the letter or name |
| `PUT /api/container-types/order` | set the order (`{ "ids": [every type id] }`) |
| `DELETE /api/container-types/:id` | delete a type; refused while containers use it and for the last type |

## Photos

| Method and path | Purpose |
| --- | --- |
| `GET /api/photos` | list location photos |
| `GET /api/photos/locator` | squares for finding a location or container on its photo |
| `GET /api/photos/by-target/:type/:id` | photos that mark a location or container |
| `POST /api/photos` | upload a photo |
| `GET /api/photos/:id` | photo details with its squares |
| `GET /api/photos/:id/image` | the picture itself |
| `PUT /api/photos/:id/image` | replace the picture |
| `PUT /api/photos/:id` | rename |
| `PUT /api/photos/:id/hotspots` | save the squares |
| `DELETE /api/photos/:id` | delete |

Pictures are stored in the database, not on disk.

## Backup (admin)

| Method and path | Purpose |
| --- | --- |
| `GET /api/backup` | download everything as JSON; `?accounts=1` adds accounts, levels, Google links and access settings (password hashes included, never sessions) |
| `POST /api/backup/restore` | replace all data from a backup sent as the raw body (`Content-Type: application/octet-stream`); one transaction; `?accounts=1` also replaces accounts |

## Sign-in

| Method and path | Purpose |
| --- | --- |
| `GET /api/auth/session` | who am I, my access level and whether login is on (`login_enabled`, `anonymous_access`, `access`, `user`, `oidc`) |
| `POST /api/auth/login` | `{ "username", "password" }`; sets the session cookie |
| `POST /api/auth/logout` | ends the session |
| `PUT /api/auth/profile` | change the name shown for my account (`display_name`, up to 100 characters; empty clears it) |
| `POST /api/auth/password` | change my own password (`current_password`, `new_password`) |
| `GET /api/auth/oidc/start` | begin Google / OpenID Connect sign-in (or linking when signed in) |
| `GET /api/auth/oidc/callback` | the provider's redirect target |
| `DELETE /api/auth/oidc/link` | unlink my Google account |

## Accounts and settings (admin)

| Method and path | Purpose |
| --- | --- |
| `GET /api/users` | list accounts |
| `POST /api/users` | create an account (`username`, `password` of at least 10 characters, `role`: `read`, `write` or `admin`) |
| `PUT /api/users/:id` | change role, active flag or reset the password |
| `DELETE /api/users/:id/identity` | remove a linked Google account |
| `DELETE /api/users/:id` | delete an account |
| `GET /api/settings` | `login_enabled` and `anonymous_access` (`read`, `write` or `admin`) |
| `PUT /api/settings` | change either one |

With login on, the last active administrator cannot be deleted, disabled or demoted, and login cannot be switched on before an administrator exists.
