# Desktop offline workspace — Sales, Purchases and Masters

## Activate on each desktop
1. Run Setup 22 (Sales) and Setup 23 (Purchases and Masters) after their numbered prerequisites in your existing connected database. Do not rerun optional Setup 17 to enable offline use.
2. Publish the update. Open the published app online in current Chrome or Edge, sign in, and select your company.
3. Open Sales, Purchase, Products or Masters and click **Prepare offline workspace**. Wait for success. Repeat on every desktop/browser profile and refresh regularly online.

The editor preview deliberately does not register offline page caching. Offline restart must be checked on the published site. A prepared desktop opening the home page offline goes to Sales; management navigation also opens Purchase and Masters.

## Sales and Purchases
Use prepared products, parties, units, rates, discounts and tax calculations. Save creates an immutable local receipt: Sales `OFF-…` and Purchases `OFF-P-…`. Both can print immediately and appear in **Local receipts**. These are pending receipts, not official numbered invoices.

Purchases receive sequential PI numbers after sync. Enter the supplier's original invoice number in **Reference No**; an entered purchase Bill No is copied there when Reference No is blank. Sales receive sequential RT numbers. Both retain the temporary reference.

New products must first be saved in Product Masters, then selected in the purchase. New customers/suppliers can be saved through the invoice's party dialog or Masters. New product opening stock and unconfirmed purchases are not sellable offline. Only confirmed stock minus pending local sales is available. Other counters can still create conflicts.

## Masters
Create or edit Products, Customers, Suppliers, Category, Manufacturer, Area, Account Group, Ledger and the other reference options. Changes are stored on this desktop and visible in prepared lists offline. Each record can have one pending edit; sync it before editing again. Offline changes do not overwrite live records until accepted by the server. Deleting records and editing/cancelling official invoices require internet.

## Synchronization and conflicts
Keep the app open, signed in, with the original company selected. Automatic reconnect checks and **Sync now** synchronize references and other Masters before dependent bills. Product/party IDs remain stable. Each transaction verifies identity, company access and its immutable retry identifier; invoice, stock and accounting changes commit together.

**Local receipts** shows pending and synchronized master changes as well as bills. A changed live master, duplicate code/name, stock shortfall, stale unit conversion, missing setup or access issue leaves the change blocked with its reason. Only bills using the blocked product or party wait; unrelated changes and bills continue syncing. Never recreate an uncertain record or receipt. Resolve reversible live stock/access issues and retry the same request. For a definitively rejected Master, connect and choose **Review and retry** to compare live and queued values, then explicitly approve a fresh reviewed request, or **Discard change** to keep the live record. The original request is checked first so an uncertain success cannot be posted twice. A new record needed by a pending bill cannot be discarded while it is missing online.

Online lists and reports show accepted live data, not unsynchronized local proposals. Refresh preparation after synchronization to obtain current server prices, linked reference renames and stock.

## Safety
Use a trusted desktop and the same browser profile. Do not clear site data, uninstall or sign out while changes are pending. Local storage is not an encrypted backup and device failure may lose pending work. Cloud backups contain only synchronized data. Use the independent encrypted backup routine in Tools.

First-time sign-in and session revalidation require internet. Returns, payments outside invoice settlement, online orders, spreadsheet imports, stock cleanup and live reports remain online-only. Recorded UPI values are not bank verification. Sync does not run while the app/computer is closed. Printing uses the existing A4 design.

## Owner acceptance check
Prepare online with low-value test records. Disconnect; add a supplier and product in Masters, save and print a purchase, and save a sale using previously confirmed stock. Close/reopen the published app offline, verify pending entries remain, reconnect and confirm exactly one PI purchase and one RT sale with correct stock and accounting. Verify a deliberately conflicting master is blocked without overwriting its live value. Complete this before daily offline use.
