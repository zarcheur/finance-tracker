# Finance Tracker releases

## 2.4.2 · Offline Expenses While Locked · 2026-12-20

- Let remembered private browsers opt into encrypted expense capture after session expiry. Sign in online to sync, then assign a wallet.
- Offer cached entry on offline login navigation. Keep the ledger, transfers and wallet information locked.

## 2.4.1 · Cross-device Sync & Privacy Improvements · 2026-12-15

- Sync theme skin and mode, display name and profile emoji across signed-in devices.
- Keep amount visibility separate for each tab and sync the option to hide balances on sign-in.
- Import existing choices without replacing saved account preferences. Retry offline edits when connected.
- Sync dashboard layout, hidden cards, wallet order, landing page and category customizations.
- Hide amounts across tabs with Privacy mode, hold to reveal and optional concealment when leaving.
- Check sync status and retry from Data & sync. Preview themes and reset individual preferences.
- Remember filters during tab changes and suggest frequent expenses from the latest 200 expenses.
- Warn about similar entries, including spelling variations. Offer Undo for six seconds after confirmed wallet and repeat entries.

## 2.4.0 · Owner security and offline privacy · 2026-12-15

- Sign in with Google or email and password through Firebase for one approved owner.
- Manage sign-in methods in Settings and confirm identity for exports, backup downloads and restores in Firebase mode.
- Review browser sessions and activity, revoke remote sessions, set auto-lock and hide balances on sign-in.
- Encrypt new offline entries and sync them only to the original ledger. Sync every device before upgrading. Older pending entries remain in the previous browser store.
- Protect saved profile names and keyword rules. Offline wallet picks use emojis and numbers.
- Preview wallet order while dragging on desktop and touch screens. Press Escape to cancel.
- Stop startup on a populated production ledger when the configured owner has no records.
- Scope records, retry keys, exports and signed backups to the owner.
- Copy a 2.3 ledger into a separate empty database with a [verified migration and rollback procedure](tools/firebase/MIGRATION.md).

## 2.3.0 · Personalized dashboard and transaction tools · 2026-12-14

- Review projected funds after open payables, repeat income or expenses, filter by amount and see a personal greeting.
- Customize Overview, compare periods and inspect daily balances, cash flow, spending and payment warnings.
- Open category and date details directly from charts. Switch between Timeline and List and recover deleted entries.
- Reorder wallets and open their individual histories. Review shorthand transfers, duplicate warnings and learned category suggestions.
- Set personal display preferences, mask amounts by tab and manage signed JSON ledger backups.

## 2.2.0 · Payables and monthly commitments · 2026-12-13

- Set aside money from one or more wallets for bills and loans. Allocations reduce available funds without recording an expense.
- Record partial payments, review payment history and reverse mistakes.
- Schedule weekly or monthly payables with an optional end date. Review upcoming payments on Home.
- Expand the available balance breakdown on Home and explore expenses with updated chart colors.

## 2.1.0 · Wallets and spending overview · 2026-12-13

- Create wallets with opening balances, maintaining amounts and low-balance alerts. Keep savings and restricted funds separate from spendable money.
- Record transfers, fees and balance corrections. Only transfer fees contribute to spending.
- Review spendable funds and monthly expenses on Home. Select a wallet or category to open its transactions.
- Enter wallet transactions and transfers offline. Peso fields add thousands separators automatically.

### First use

Existing transactions stay in history as unassigned. Create your own wallets under **Wallets → New wallet**. Enter each current balance once.
When assigning existing entries that are already reflected in your balance, leave **Already counted in opening balance** checked.

## 2.0.0 · Tracker rebuild · 2026-12-13

Introduced the single-owner tracker with natural-language entry, monthly insights, CSV export, offline entry and PostgreSQL storage.
