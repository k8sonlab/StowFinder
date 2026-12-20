# API reference

JSON over HTTP, all under `/api` unless noted. Send `Content-Type: application/json` for request bodies. Errors are `{ "error": "message" }` with a suitable status code; every response carries an `X-Request-Id` header that also appears in the access and audit logs.

## Access levels

| Level needed | Requests |
| --- | --- |
| none | `GET /healthz`, `GET /healthz/ready`, `GET /api/health`, `GET /api/auth/session`, `POST /api/auth/login`, `GET /api/auth/oidc/start`, `GET /api/auth/oidc/callback` |
| read | every other `GET` |
| write | `POST`, `PUT`, `PATCH`, `DELETE` on inventory data (items, categories, locations, enums, photos) |
| admin | everything under `/api/users`, `/api/settings` and `/api/backup` |

Who counts as which level depends on the login settings, see [Accounts](../README.md#login-accounts-and-settings). A missing sign-in answers `401`, too low a level `403`. Browsers send the session cookie automatically; for scripts, `POST /api/auth/login` and reuse the cookie.

## Health

| Method and path | Purpose |
| --- | --- |
| `GET /healthz` | liveness: 200 while the process runs |
| `GET /healthz/ready` | readiness: 200 when the database answers, otherwise 503 |
| `GET /api/health` | simple API health answer |

## Items

| Method and path | Purpose |
| --- | --- |
| `GET /api/items` | list items; filters `search`, `category_id`, `box_id`, `item_type` |
| `GET /api/items/:id` | one item |
| `POST /api/items` | create an item |
| `PUT /api/items/:id` | update an item |
| `PATCH /api/items/:id/quantity` | change only the quantity |
| `DELETE /api/items/:id` | delete an item |

Quantity: send `{ "source_type": "screw", "quantity": 1, "expected_quantity": 3 }`. `quantity` is a whole number from 0 to 2147483647. If the stored quantity is no longer `expected_quantity` the answer is `409` with the current value, so concurrent edits are never overwritten silently. `source_type` is one of `screw`, `nut`, `washer_bearing`, `rc_part`, `oil_paste`, `battery`, `other_item`, `cable`.

## Categories

| Method and path | Purpose |
| --- | --- |
| `GET /api/categories` | list (each has an optional `emoji`) |
| `POST /api/categories` | create (`name`, optional `emoji`) |
| `PUT /api/categories/:id` | rename or change `emoji` / `sort_order` |
| `DELETE /api/categories/:id` | delete; refused with `409` while the category still has items made with custom fields |
| `GET /api/categories/:id/fields` | the fields the category defines, in display order |
| `POST /api/categories/:id/fields` | add a field |

## Custom categories: fields and items (v2 preview)

A category can define its own fields. Every item of such a category also has a quantity and notes. Items are called `entries` in the API for now.

A field has a `type` of `text`, `dropdown`, `boolean`, `expiry`, `integer` or `decimal`; a stable `key` (made from the label, never changes when you rename it); `is_important` (shown highlighted in lists); and, for `expiry` fields, `yellow_days` and `red_days`. Dropdown fields have `options`.

| Method and path | Purpose |
| --- | --- |
| `GET /api/fields/:id` | one field with its options |
| `PUT /api/fields/:id` | change `label`, `is_important`, `sort_order`, thresholds; the type only while the field has no values (`409` with `in_use` otherwise) |
| `DELETE /api/fields/:id` | delete; with values it answers `409` and `in_use` unless `?force=true`, which deletes the values too |
| `POST /api/fields/:id/options` | add a dropdown value (`value`) |
| `PUT /api/fields/options/:optionId` | rename a value (items using it follow) or change `sort_order` |
| `DELETE /api/fields/options/:optionId` | remove a value; `409` and `in_use` while items use it unless `?force=true`, which clears it from them |
| `GET /api/entries` | list; filters `category_id`, `container_id` and `search` (notes, every field value, category, container) |
| `GET /api/entries/:id` | one item |
| `POST /api/entries` | create: `category_id`, optional `quantity`, `notes`, `container_id`, and `values` as an object keyed by field key |
| `PUT /api/entries/:id` | change what is sent; in `values` a blank value clears that field; the category cannot change |
| `PATCH /api/entries/:id/quantity` | `{ quantity, expected_quantity }`; `409` with the current quantity if it changed meanwhile |
| `DELETE /api/entries/:id` | delete |

Values are checked against the field: dropdown values must be one of the options, `expiry` is `YYYY-MM-DD`, `integer` must be whole, and unknown keys are rejected. An item's `display_name` is its important fields joined, or the category name when there are none. Backups include these tables, and older backups still restore.

## Locations (shelves and boxes)

| Method and path | Purpose |
| --- | --- |
| `GET /api/locations/shelves` | list shelves |
| `POST /api/locations/shelves` | create a shelf |
| `PUT /api/locations/shelves/:id` | rename or re-describe a shelf |
| `PUT /api/locations/shelves/:id/move-boxes` | move every box of a shelf to another shelf (`{ "shelf_id": … }` is the target); answers `{ "moved": [old and new labels] }` |
| `DELETE /api/locations/shelves/:id` | delete an empty shelf |
| `GET /api/locations/boxes` | list boxes |
| `GET /api/locations/boxes/shelf/:shelf_id` | boxes of one shelf |
| `POST /api/locations/boxes` | create a box; it gets the lowest free number on its shelf |
| `PUT /api/locations/boxes/:id` | update a box |
| `PUT /api/locations/boxes/:id/move` | move a box to another shelf (`{ "shelf_id": … }`); it takes the next free number there |
| `DELETE /api/locations/boxes/:id` | delete a box |

## Field options (enums)

The values behind the dropdowns, grouped by type such as `battery_company` or `screw_size`.

| Method and path | Purpose |
| --- | --- |
| `GET /api/enums/types` | list the types |
| `GET /api/enums/type/:enum_type` | values of one type |
| `POST /api/enums/type/:enum_type/value` | add a value (`{ "value": "Energizer" }`); this is what **New entry** in the item forms calls |
| `DELETE /api/enums/type/:enum_type/value/:value` | delete a value |

## Photos

| Method and path | Purpose |
| --- | --- |
| `GET /api/photos` | list location photos |
| `GET /api/photos/locator` | squares for finding a shelf or box on its photo |
| `GET /api/photos/by-target/:type/:id` | photos that mark a shelf or box |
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
