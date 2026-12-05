# Modern House Supabase migration

The target is Supabase Auth, Postgres, Storage and Realtime for the storefront, staff web app and Electron desktop app. Keep SQLite for offline desktop work. Use the existing isolated pilot for synthetic data. Production cutover requires the owner’s explicit approval.

The owner excluded existing orders and invoices from the initial import. Preserve their Firebase records. Supabase must still handle new orders and invoices after cutover. Before switching live traffic, review any unfulfilled requests so the storefront does not strand orders received before cutover.

## Source inventory

| Area | Current source | Migration acceptance |
| --- | --- | --- |
| Staff identity | Firebase Auth, `users`, and desktop offline access | Each account maps to its original profile and role. Admin and Seller access is tested through Supabase Auth on web and desktop. Offline behavior is tested separately. |
| Catalog and storefront | `products`, `store_config`, `promotions`, `coupons`, `bundles`, `store_pages`, `store_visitors`, `store_visitor_stats` | Published content and images render. The public storefront exposes only the fields it needs. |
| Orders and stock | `requests`, `orders`, `products`, `customers` | A public checkout appears in both staff clients. Admin can delete an inbound request and Seller cannot. Approval creates one sale and adjusts stock once, including on retry or concurrent approval. Order and invoice numbers are preserved. |
| Other operations | `expenses`, `suppliers`, `drivers`, `deliveries`, `purchase_orders`, `notifications`, `repairs`, `quotations`, `contracts`, `audit_logs` | Reconcile record counts, identifiers and references. Verify the existing staff workflows, permissions and immutable audit history. |
| Files and invoice links | Firebase Storage, hosted image URLs and `invoice_shares` where present | Copy Storage objects, verify files and references, and test public invoice links without exposing the sales register. |
| Desktop sync | SQLite and `src/desktop/cloudSync.cjs` | Verify push, reconnect catch-up, missed deletions, and pending offline writes on an upgraded installation. |

## Implementation order

1. Build a new versioned schema and role policies in the test project. `supabase_schema.sql` omits current workflows and grants all authenticated users management access to inbound requests. Use the isolated pilot’s role checks as a test reference and replace its Firebase identity dependency with Supabase Auth.
2. Create synthetic Admin and Seller accounts, with a stable mapping between Supabase Auth identities and legacy staff IDs. Validate sign-in on both clients before choosing either password reset or a temporary password migration bridge for production accounts.
3. Migrate checkout, inbound orders, stock and sales as a single tested workflow. Use a Postgres transaction for approval and unique constraints for repeated checkout and approval. Give staff clients scoped Realtime subscriptions and a durable catch-up cursor.
4. Port remaining services and files. Rehearse export and import into an isolated environment and reconcile identifiers, counts, references, invoice totals and file availability. Run web and packaged desktop smoke tests with synthetic orders and staff accounts.
5. Before a production switch, rehearse how to drain desktop changes and reconcile the final delta. Define a rollback procedure that preserves orders accepted after the switch. Keep production credentials and exports outside the repository.

## Store visitor counter

Use Supabase as the source for visit recording and for both settings screens. Keep Vercel Analytics for separate traffic reporting. The isolated SQL pilot records one visit per browser and Bahrain calendar day, and staff can read aggregate counts only.

At rehearsal, import and reconcile the historical daily counts with the legacy global total. Import the legacy deduplication keys for the cutover day alongside its count, without incrementing the count for imported keys. Preserve the browser identifier already stored by the storefront so a repeat visit on the cutover day is counted once. If the historical daily counts do not reconcile to the global total, resolve the difference before switching and verify the displayed total and today's count on both clients.
