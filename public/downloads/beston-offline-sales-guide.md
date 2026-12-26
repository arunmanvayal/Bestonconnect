# Desktop offline Sales — Phase 1

## Activate once
1. Run Setup 22 on your existing connected Supabase database after Setup 11 and other installed prerequisites. Do not rerun optional Setup 17 merely to activate offline sales.
2. Publish the updated site.
3. Open Bestonconnect in current desktop Chrome or Edge, using your trusted browser profile, and sign in online.
4. Select the correct company, open Sales, and click **Prepare offline sales**. Keep the app online until preparation succeeds. This loads products, customers, company details, printing code and the published app's launch/Sales pages.
5. Do this separately on every counter. Refresh the offline snapshot when products, prices, customers or stock change. A browser-generated counter identifier keeps temporary receipt numbers distinct.

The Lovable editor preview intentionally does not cache pages for offline startup. Test restarting without internet on the published site only. The installed app's existing launch URL is preserved; prepared signed-in desktops opening the home page offline go to Sales.

## During an interruption
Use product search, barcode entry, existing-customer selection, quantities, rates, discounts and tax calculations as usual. **Save** stores a durable local receipt with a temporary number such as `OFF-A1B2C3D4-1001`. Print immediately or use **Local receipts** later. It is labelled as awaiting synchronization, not as an official numbered invoice.

Local stock availability subtracts all unsynchronized receipts on this desktop, including repeated product rows and free quantities. It cannot see sales on other offline counters. Purchases, new customers, product changes, official invoice edits/cancellations, returns, live reports and online orders are not offline features in Phase 1. A recorded UPI payment is not bank confirmation.

## When internet returns
Keep the app open, signed in, and on the original company. Automatic synchronization checks periodically; **Sync now** also retries. Each accepted receipt gets the next official RT number in a company-locked financial transaction. Stock, invoice and journal changes commit together. The original temporary reference remains searchable in Sales, Returns and workspace search.

If stock, company access or unit conversion changed, or a save cannot be confirmed, the receipt remains under **Local receipts** with the reason. Do not create another bill to replace an uncertain save. Select the original company, resolve the live stock or access issue, then retry the same receipt. Its saved request identity prevents duplicate postings. Pending receipt contents are immutable; Phase 1 does not provide an offline conflict-editing or discard workflow.

## Safety and limits
- Use the same browser profile. Do not clear site data, uninstall, or sign out while receipts are waiting to sync.
- Offline access needs a previously signed-in session and prepared snapshot. First-time login and expired-session revalidation need internet. Cloud writes always verify the signed-in user.
- Store the app only on a trusted, protected desktop. Local browser storage is not an encrypted backup and may be lost if the device fails or browser data is erased.
- Keep the encrypted backup routine in Tools. Pending offline receipts are not in the cloud backup until synchronized.
- Synchronization runs while the app is open, not while the computer or app is closed.
- This phase uses the existing A4 invoice design. A separate thermal printer layout is not included.
- Phase 2 (Purchases and Masters) remains a separate future phase.

## Acceptance check
With a low-value test item, prepare online, disconnect, save one sale, print its temporary receipt, close/reopen the published app offline, reconnect, and confirm the temporary receipt maps to exactly one RT invoice with the correct stock and ledger movement. Run this with your owner account before relying on offline billing for daily sales.
